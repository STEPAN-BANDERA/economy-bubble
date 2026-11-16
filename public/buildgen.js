// The Build maker's generator: composes builds from the game's mechanics, the way the crafting planner composes
// crafts from mods. Pure functions over public/data/builds/mechanics-poe1.json, so the same code runs in Node
// (scripts/generate_builds.mjs, the tests) and in the browser.
//
// A build is a main skill, an ascendancy, up to five support gems, ascendancy notables, keystones and a few
// unique items. Each piece carries effects (read from its stat text by scripts/mechanics_vocabulary.py); the
// generator works out which effects reach the main skill and how much they're worth, and keeps the pieces that
// help most. The numbers are indexes for comparing builds with each other, not damage a character would show.
//
// poe.ninja is not an input here: verifyBuild() asks it afterwards whether anyone plays what was generated.
import { prepareTree, planTree, mergeEffects } from './buildtree.js';
import { SLOT_OF_CLASS, WEAPON_OF_CLASS, TWO_HANDED_CLASSES, DAMAGE_TYPES, DAMAGE_TYPE_TAGS, DAMAGE_TYPE_GROUPS, ELEMENTS, CONVERSION_ORDER }
  from './definitions.js';
import { radiusJewelChoices } from './buildradius.js';
import { prepareGear, solveGear, solveFreedSlots, withBestLinkItem, freesRareSlot, gearRequirements, compactGear, rebuildGear, wornGear, wornGearEffects, dualWields,
  holdsTwoHandedUnique, weaponsHeld, weaponShareOf, solvedWeaponFactors, REFERENCE_RARE_WEAPON, DEFAULT_GEAR_LEVEL,
  weaponFamilyOf, isTwoHandedWeapon, armourAndEnergyShieldBaseNames, itemHasArmourAndEnergyShield, wornGearItems,
  linkSlotOf, forbiddenSlots, MAIN_HAND_SUPPORTER_FLAG, itemEffects, armourPieceDefenceEffects } from './buildgear.js';
import { prepareFlaskCrafts, craftLocalOf, craftBuffOf, withCraftedFlasks, storeFlaskCrafts, withStoredFlaskCrafts,
  IMMUNITY_FLAGS } from './buildflasks.js';

// ---------- tuning (each value says what it stands for) ----------
const ENEMY_ELEMENTAL_RESISTANCE = 40; // an endgame map boss or pinnacle-lite enemy
const ENEMY_CHAOS_RESISTANCE = 25;
const BASE_CRIT_MULTIPLIER = 150;
const ATTACK_WEAPON_BASE_CRIT = 6; // a typical endgame weapon base
const MINION_BASE_CRIT = 5;
// Accuracy: an attack lands with chance 1.25 x accuracy / (accuracy + the enemy's evasion term), between 5% and 100%
// (the same formula MONSTER_ACCURACY uses against your evasion). The player's report: 3,500 to 4,000 accuracy is
// usually enough to hit an endgame boss every time, so the term is a quarter of 3,750 (that much lands every hit).
// Spells always land; so do minions (3.2x removed minion accuracy) and hits that can't be evaded (Resolute Technique).
const FULL_HIT_ACCURACY = 3750;
const ENEMY_EVASION_TERM = FULL_HIT_ACCURACY / 4;
const MIN_HIT_CHANCE = 0.05;
// A miss costs more than its hit's damage: the exert it was carrying is spent, and its leech, on-hit effects and
// ailments don't happen. So the hits that land count at the hit chance squared (our estimate): 97% loses about 6%,
// 92% about 15%. The player's report (2026-12-03): leaving 92% hit chance is bad; players cap it with gear accuracy.
const MISS_COST_EXPONENT = 2;
// Until a build has gear, nothing has bought its accuracy yet, and the squared cost misled the choices made before
// it: the skill's supports are chosen on the bare character's 1,071 (a 67% hit chance), where it made minion
// supports beat Brutality on Shield Crush, and a Tornado Shot Deadeye's notables, buffs and keystones left crit for
// Precise Technique (110 against 138) though its gear caps hit chance either way. So a build without gear counts its
// misses at their plain cost; the gear solver and everything after it (the final tree) count them squared.
function missCostExponentOf(build) {
  if (!build.gear) {
    return 1;
  }
  return MISS_COST_EXPONENT;
}
// A character's own accuracy: 2 a level (level 92) and 2 for each point of Dexterity.
const CHARACTER_ACCURACY = 2 * 92;
const ACCURACY_PER_DEXTERITY = 2;
// Intensity (Intensify, Crackling Lance, Galvanic Field): a spell gains one each cast up to 3 and loses one every half
// second of moving. A boss fight keeps a build moving, so an uncommitted build holds about half its maximum (our
// estimate). Overloaded Intensity gains a stack for 10 seconds after 6 Intensity is lost: moving alone loses that
// about once in the 10 seconds (one stack), while Nadir Mode's drain of 2 a second, made good by casting, gives one
// every 3 seconds (three). Players who rely on Intensify commit to all of it: the +1 maximum Intensity mastery, Apex
// Mode keeping Intensity up (full), Nadir Mode feeding Overloaded Intensity (a player's report, 2026-12-06).
const INTENSITY_MAXIMUM = 3;
const INTENSITY_SHARE_UNCOMMITTED = 0.5;
const OVERLOADED_STACKS_UNCOMMITTED = 1;
const OVERLOADED_STACKS_DRAINED = 3;

function intensityOf(flags, maximumAdded) {
  const maximum = INTENSITY_MAXIMUM + maximumAdded;
  if (flags.has('intensityKeptUp')) {
    return maximum;
  }
  return maximum * INTENSITY_SHARE_UNCOMMITTED;
}

function overloadedStacksOf(flags) {
  if (flags.has('intensityDrained')) {
    return OVERLOADED_STACKS_DRAINED;
  }
  return OVERLOADED_STACKS_UNCOMMITTED;
}

const STACKS_ASSUMED = 3; // "per Frenzy Charge", "per Endurance Charge": a build that cares keeps about three
// Rage (3.2x patch notes): each Rage grants 1% more Attack Damage, up to 30, and "increased Rage Effect" scales that.
// A build with a Rage source (a line flagged rageSource) hits often enough to sit near the cap in a fight, but starts
// each pack and boss at 0 and loses 10 a second once it stops hitting, so it counts 25 of the 30.
const MAX_RAGE = 30;
const RAGE_ASSUMED = 25;
// Impale (poewiki): an impaling hit stores 10% of its physical damage, dealt again on each of the next 5 hits, with at
// most 5 Impales on an enemy at once (a sixth replaces the oldest). "increased Impale Effect" scales the 10%.
const IMPALE_STORED_SHARE = 0.1;
// What a bare character has of each defence, for damage that is a share of one (Righteous Fire's base damage is 70%
// of life plus 70% of energy shield): a typical character's life with about 200 Strength (CHARACTER_LIFE and
// ATTRIBUTE_BONUS_EFFECTS) and its gear's (GEAR_LIFE, below), and no energy shield. A build's own pool against this
// is how much more its base damage is.
const REFERENCE_DEFENCE = { life: 1950, energyShield: 0, armour: 0, evasion: 0 };
const IMPALE_HITS = 5;
const MAX_IMPALES = 5;
// Damaging ailments from hits, the game's base rules: each deals this share of the damage of the hit that inflicted it
// per second, for this many seconds. Ignite takes the hit's fire damage, bleeding its physical damage, poison its
// physical and chaos damage. Only the strongest Ignite and the strongest Bleeding on an enemy deal damage; every poison
// does. Critical Strike Multiplier never reaches an ailment's damage. (Checked against Path of Building's constants,
// 2026-11-22; nothing is read from it.)
const AILMENT_RULES = {
  ignite: { damagePerSecond: 0.9, duration: 4, damageTypes: ['fire'], stacks: false },
  bleed: { damagePerSecond: 0.7, duration: 5, damageTypes: ['physical'], stacks: false },
  poison: { damagePerSecond: 0.3, duration: 2, damageTypes: ['physical', 'chaos'], stacks: true },
};
// Bleeding deals more while the enemy moves. Bosses mostly stand and hit back, so the plan counts no moving bonus
// (Aggravated bleeding is a line of its own in scripts/mechanics_statements.py).
// Crimson Dance: up to 8 bleeds on an enemy (GGG's tree text). The 8 are reached only by a build that keeps hitting the
// same enemy faster than the bleeds run out, through boss phases, movement and missed hits, and few do, so a plan
// counts 60% of the bleeds its hit rate could keep up, never more than 8. Our estimate.
const CRIMSON_DANCE_MAX_BLEEDS = 8;
const CRIMSON_DANCE_BLEEDS_KEPT = 0.6;
const MAX_SUPPORTS = 5; // a six-link
// Sockets of each slot on a rare item: a body armour or two-handed weapon has six (the only six-links), a helmet,
// gloves or boots four, a one-handed weapon or shield three, jewellery none. A unique with "Has no Sockets" (Kaom's
// Heart) or "Has 1 Socket" (some rings) has its own count.
const SLOT_SOCKETS = { body: 6, helmet: 4, gloves: 4, boots: 4, weapon: 3, offhand: 3, ring: 0, amulet: 0, belt: 0 };
const TWO_HANDED_SOCKETS = 6;
// Gems besides the main skill and its buffs that every build carries: a movement skill, a guard skill and their
// supports.
const UTILITY_GEMS = 4;
const MAX_ASCENDANCY_NOTABLES = 4; // eight ascendancy points
// Ascendancy points: eight, shared since 3.28 between the ascendancy and one bloodline (patch notes: "You can decide
// how many points to allocate to your original Ascendancy Class, and how many to allocate to your Bloodline"). An
// ascendancy notable costs two (a small passive and the notable); a bloodline notable costs the path to it.
const ASCENDANCY_POINTS = 8;
const ASCENDANCY_NOTABLE_POINTS = 2;
const MAX_KEYSTONES = 2;
const MAX_UNIQUES = 4;
const MAX_TOTEMS = 6;
// Auras, heralds and reserved self buffs reserve a share of mana (of life with Blood Magic), less by the build's
// reservation efficiency: a skill reserves its base share times 100 / (100 + efficiency). The planned pieces' lines
// count, and RESERVATION_EFFICIENCY_ASSUMED stands for what isn't planned (an Enlighten, cluster jewels, a corrupted
// implicit; rare gear can't roll it). Our estimate: 10%.
const RESERVATION_EFFICIENCY_ASSUMED = 10;
// Mana can be reserved up to all of it: whether what is left pays for the main skill is the mana upkeep's question
// (manaUpkeepOf), which the score answers. It was a fixed 90% until 2026-11-13, so builds stopped at whatever share the
// last aura that fit left. Life keeps a margin: reserved life isn't there to take hits.
const RESERVABLE_MANA_PERCENT = 100;
const RESERVABLE_LIFE_PERCENT = 90;
// What a class tree, planned before the buffs, takes them to reserve after efficiency: about an aura and a herald, or
// two auras, at the endgame efficiency (our estimate).
const RESERVATION_WHILE_BUFFS_PENDING = 60;
// Skills whose reservation is always life, whatever reserves mana (Petrified Blood: the wiki keeps its 35 in the mana
// field, but the gem reserves life to protect the lower half of it).
const LIFE_RESERVING_SKILLS = new Set(['Petrified Blood']);
// Low life is 50% of maximum life or less.
const LOW_LIFE_SHARE = 0.5;
// Petrified Blood at level 20 (its gem text): 40% of life loss from hits below half life is prevented, then 81% of
// that is lost over 4 seconds. Within the RECOVERY_SECONDS window a quarter of the delayed loss lands.
const PETRIFIED_PREVENTED = 0.4;
const PETRIFIED_DELAYED = 0.81;
const PETRIFIED_DELAY_SECONDS = 4;
// Efficiency at or under -100% would make a reservation endless; no real build gets near it.
const RESERVATION_EFFICIENCY_FLOOR = -90;
const MAX_CURSES = 1; // the curse limit without curse-limit gear or notables
// Our estimate of how much of a curse lands over a fight. Bosses take curses at full effect (3.20 removed their 33% and
// 66% less curse effect, GGG's patch notes), but a cast curse isn't up every moment: it has to be cast again as targets
// change and its duration runs out, where an aura is always on.
const CURSE_EFFECT_ASSUMED = 0.9;
// Offerings (Flesh, Bone and Spirit Offering's gem text, poewiki): each consumes a corpse for a 5 second buff on your
// minions, a second longer for each extra corpse it consumes. Kept up by casting it again whenever corpses are near,
// which on a boss means making them (Desecrate). Our estimate of the share of a fight the buff is on: a little under
// a curse's, as every recast needs a corpse as well as a cast, and few builds keep it up through every phase.
const OFFERING_UPTIME = 0.75;
// The gem that makes corpses for the Offerings (Desecrate, or Unearth): one socket, shared by every Offering.
const OFFERING_CORPSE_GEM_SOCKETS = 1;
// Buffs kept up beside the main skill: a curse, auras, heralds and defensive spells. What really limits them is the
// sockets left (socketsForBuffs), the mana and life they reserve and whether each adds MIN_GAIN_TO_KEEP; this only
// bounds the search. It was 4 until 2026-11-13, which with a curse and a guard spell left room for two auras, so
// builds stopped short of reserving the mana their skill didn't need.
const MAX_BUFFS = 6;
// Flasks: five slots, one of them the life flask, so four utility flasks (fewer when unique flasks take slots).
const UTILITY_FLASK_SLOTS = 4;
// Our estimate of the flask charges an endgame character gains a second in a fight (hits, kills and the usual
// "charges gained" crafts on the flasks); "Flasks gain N Charges every M seconds" lines add to it. A utility
// flask's buff is up for duration x charges a second / charges per use of the time, at most always.
const FLASK_CHARGES_PER_SECOND = 2;
// Two scores. The power score is the original plan: pieces chosen for their gain alone, prices never seen. The
// value score is a second plan (options.priced, once attachPrices has run) whose pieces are chosen for their gain
// over what they cost; its "value" is its power divided by the price penalty below. Our estimate of what players pay for power: a unique worth 1 Divine has to add about 3% to the
// score, 10 Divines about 10%, 100 Divines about 20%: ln(1 + Divines) x PRICE_WEIGHT.
const PRICE_WEIGHT = 0.04;
// A unique poe.ninja doesn't list is one hardly anyone sells (a chase drop, or new and rare), so it is weighed as a
// dear one. Our estimate.
const UNPRICED_DIVINES = 20;
// Damage gained per gem level at level 20: spells and damage over time scale their base damage steeply, attacks
// mostly through damage effectiveness, minions through their own level.
const DAMAGE_PER_GEM_LEVEL = { spell: 0.11, dot: 0.1, attack: 0.03, minion: 0.09 };
// Added flat damage is worth about this many points of the skill's own base damage per use.
const REFERENCE_HIT_DAMAGE = 250;
// Build strength as damage times effective health, the usual way players weigh a build: equal parts.
const SCORE_WEIGHTS = { offence: 0.5, defence: 0.5, clear: 0.15 };
// The Ascendant and Reliquarian borrow other classes' notables in weaker form and take only a couple of them;
// letting them pick the best four of two dozen would make them the answer to every skill.
const BORROWING_ASCENDANCY_NOTABLE_COUNT = 12;
const BORROWING_ASCENDANCY_MAX_NOTABLES = 2;
// What a finished character has from rare gear (and, for crit, power charges) before any of the pieces chosen
// here. The passive tree is planned for real (public/buildtree.js); without the tree data (the tests' small
// fixtures) a fixed allowance stands in for it, so the first "increased" bonus isn't overvalued either way.
const GEAR_INCREASED_DAMAGE = 60;
const GEAR_INCREASED_SPEED = 10;
const GEAR_DOT_MULTIPLIER = 10;
const GEAR_INCREASED_CRIT = 100;
const GEAR_CRIT_MULTIPLIER = 40;
// Accuracy on unsolved rare gear: the weapon's own line and some on gloves, helmet and jewellery (our estimate).
const GEAR_ACCURACY = 600;
const TREE_ALLOWANCE = { increased: 190, speed: 20, dotMultiplier: 20, critIncreased: 100, critMultiplier: 40, accuracyIncreased: 30 };
// With rare gear solved affix by affix (public/buildgear.js), the gear figures above shrink to what the solver
// doesn't fill: the weapon's own modifiers on a spell or damage-over-time build, and for crit the power charges a
// crit build keeps (about three, over 100% increased crit; nothing else models them) and the weapon's multiplier.
// The crit part was 50% and +15 at first, which cost Assassin and Deadeye most of their calibration hits. The weapon
// isn't solved, so its own accuracy line stays (our estimate).
const SOLVED_GEAR_ALLOWANCE = { increased: 30, speed: 5, dotMultiplier: 5, critIncreased: 100, critMultiplier: 25 };
// A spell build's weapon is solved too (a caster weapon, public/buildgear.js): its modifiers are the item's own lines,
// so only the power charges stay.
const SOLVED_GEAR_WITH_WEAPON_ALLOWANCE = { increased: 0, speed: 0, dotMultiplier: 0, critIncreased: 100, critMultiplier: 0 };
const SOLVED_GEAR_WEAPON_ACCURACY = 300;
// Every character ends the campaign at -60% to all resistances (fire, cold, lightning and chaos); gear makes it up.
const CAMPAIGN_RESISTANCE_PENALTY = -60;
// A level 20 active skill gem asks for about 155 of its attribute and a level 20 support about 111 (two-attribute gems
// split it, about 98 and 68 for an active one). Our estimates.
const GEM_ATTRIBUTE_REQUIREMENT = 155;
const SUPPORT_ATTRIBUTE_REQUIREMENT = 111;
const GEM_ATTRIBUTE_SHARES = { 1: [1], 2: [0.63, 0.44], 3: [0.5, 0.35, 0.35] };
// The attributes each class starts with.
const CLASS_BASE_ATTRIBUTES = {
  Marauder: { str: 32, dex: 14, int: 14 }, Duelist: { str: 23, dex: 23, int: 14 }, Ranger: { str: 14, dex: 32, int: 14 },
  Shadow: { str: 14, dex: 23, int: 23 }, Witch: { str: 14, dex: 14, int: 32 }, Templar: { str: 23, dex: 14, int: 23 },
  Scion: { str: 20, dex: 20, int: 20 },
};
// A build that can't meet a requirement can't use one of its gems or items at all. Each point short costs 1%, down to
// half the score, so the tree and gear still see the gain of each point they make up, and a plan a few points short
// pays more than a +30 Strength passive would cost it. It was 0.2% down to 0.8, and finished builds were left short
// (a Hierophant missing Strength in Path of Building, a player's report, 2026-12-06). Our estimate.
const ATTRIBUTE_SHORT_PER_POINT = 0.01;
const ATTRIBUTE_SHORT_FLOOR = 0.5;
// An attack build's damage in absolute terms (shown, not scored): the weapon base the data names for its weapon type
// (the endgame base with the most physical DPS, from the wiki), with a good rare's local modifiers (the reference rare,
// REFERENCE_RARE_WEAPON in public/buildgear.js: 170% increased physical damage, flat physical damage of about 32 on a
// one-handed weapon and half again on a staff or bow, 20% increased attack speed, 20% quality), then everything the
// offence index multiplies; and about 30 more flat attack damage from rings, amulet and gloves. With the weapon solved,
// its own damage and speed take the reference's place (solvedWeaponFactors).
const RARE_WEAPON_INCREASED_PHYSICAL = REFERENCE_RARE_WEAPON.increasedPhysical;
const WEAPON_QUALITY = REFERENCE_RARE_WEAPON.quality;
const RARE_WEAPON_FLAT_PHYSICAL = REFERENCE_RARE_WEAPON.flatPhysical;
const TWO_HANDED_FLAT_FACTOR = REFERENCE_RARE_WEAPON.twoHandedFlatFactor;
const RARE_WEAPON_ATTACK_SPEED = REFERENCE_RARE_WEAPON.attackSpeed;
const GEAR_ADDED_ATTACK_DAMAGE = 30;
// Jewels in the tree's sockets (planned with the tree, public/buildtree.js). Our estimates: a good rare jewel has
// three useful modifiers (the three that help the build most among the wiki's jewel modifiers, at most two
// prefixes and two suffixes, at their middle roll); a large cluster jewel adds 8 passives, and a build runs at most two
// of them. The game lays out an 8-passive large cluster as 2 jewel sockets, 3 notables (its type's three best for the
// build) and 3 small passives with the type's small passive (Path of Building's layout tables agree; a check, not the
// source); all 8 are allocated to reach the notables. The two sockets inside hold the build's rare jewel (largeClusterFor). It counted 4 small passives
// until 2026-11-25, when drawing the cluster on the tree showed only 3 places for them.
const RARE_JEWEL_MODS = 3;
const LARGE_CLUSTER_SMALLS = 3;
const LARGE_CLUSTER_NOTABLES = 3;
const LARGE_CLUSTER_POINTS = 8;
const LARGE_CLUSTER_INNER_SOCKETS = 2;
const MAX_LARGE_CLUSTERS = 2;
const LARGE_CLUSTER_TYPES_OFFERED = 3;
const MIN_GAIN_TO_KEEP = 0.015; // a piece that adds less than 1.5% to the score isn't worth a slot
// Ascendancy points buy nothing else, so a notable that adds anything is taken: Divine Guidance's 1.3% was refused and
// a Hierophant spent 6 of its 8 points (a player's report, 2026-12-06).
const ASCENDANCY_MIN_GAIN = 0;

const DAMAGE_TYPE_TAG_SET = new Set(DAMAGE_TYPE_TAGS);
const AILMENT_TAGS = new Set(['ignite', 'bleed', 'poison', 'ailment']);

// How often a condition holds, for a build that doesn't arrange for it on purpose.
const CONDITION_UPTIME = {
  recentKill: 0.7, onKill: 0.5, recentlyHit: 0.5, onHit: 0.4, onBlock: 0.2, recentBlock: 0.2,
  lowLife: 0.05, fullLife: 0.3, fullEnergyShield: 0.4, flask: 0.8, nearby: 0.8, rareOrUnique: 0.5, chargeState: 0.5,
  enemyChilled: 0.4, enemyFrozen: 0.15, enemyShocked: 0.4, enemyIgnited: 0.4, enemyPoisoned: 0.3,
  enemyBleeding: 0.3, enemyCursed: 0.6, enemyHindered: 0.3, enemyIntimidated: 0.3, enemyTaunted: 0.2,
  arcaneSurge: 0.6, onslaught: 0.5, fortify: 0.7, rage: 0.6, unbound: 0.3, periodic: 0.3, recentSpell: 0.9,
  recentSkill: 0.95, unencumbered: 0.2, corpse: 0.5, exposure: 0.4, phantasm: 0.4, perAura: 2,
  warcry: 0.5, chained: 0.4, pierced: 0.4, spectre: 0, other: 0.5,
  guard: 0.35, // a guard skill's buff lasts a few seconds out of a cooldown several times as long
  // Arctic Armour's "while stationary": the buff stays 2.5-4.4 seconds after you move, so most of a fight.
  stationaryLingering: 0.6,
  // Velka's Brine Ground, dropped while moving and lasting 4 seconds: the mirror of the above, the same share.
  movingLingering: 0.6,
  // "while affected by no Flasks": the generator plans flasks, so only the time they are down (1 - flask's 0.8).
  noFlask: 0.2,
  // "haven't ... recently": the complement of the plain condition's uptime above
  notRecentlyHit: 0.5, noRecentBlock: 0.8, noRecentKill: 0.3,
  masteryCount: 0, // "if you have at least 6 Life Masteries allocated": the planner doesn't count them, so no credit
  // "per Fortification above 20" (Unstoppable Hero): needs gear or passives raising maximum Fortification, which the
  // generator doesn't plan, so no credit.
  fortificationAbove20: 0,
  // "per Raised Zombie", "per Summoned Skeleton": minions the generator doesn't plan beside the main skill.
  perOwnMinion: 0,
  unleechable: 0.05, // enemies that can't be leeched from are a few special ones
  // "if you've been Stunned (while Casting) Recently": only a build built to be stunned (Cast when Stunned) has it, and
  // the generator plans none, so no credit (2026-12-06).
  stunnedRecently: 0,
  // Command of the Pit: each minion gains Unholy Might for 4 seconds at a 25% chance per spell hit. A minion hitting
  // a few times a second keeps it nearly always (0.75 to the 8th, a 10% chance of missing it over 4 seconds of two
  // hits a second), but every newly summoned minion starts without it, so a little under that: our estimate.
  minionUnholyMightOnHit: 0.85,
  // Item mods (2026-11-27): "during Soul Gain Prevention" follows a Vaal skill, which the generator doesn't plan;
  // Focus lasts 4 seconds out of a cooldown about four times as long (our estimate of its use in a fight); a
  // Pinnacle Atlas Boss is there for the fights the defence index is measured against, but not for clearing.
  soulGainPrevention: 0, focused: 0.25, pinnaclePresence: 0.5,
  // "Effect of Impales you inflict on Non-Impaled Enemies" (2026-12-04): a build that impales keeps several on the
  // enemy, so only the first impale of a fight, or after they expire, lands on an enemy with none (our estimate).
  enemyNotImpaled: 0.1,
  // "Cursed Enemies take ... while on Low Life" (Punishment): a boss spends about the last third of a fight on low life
  // (our estimate); the rest of it, it isn't (Knife in the Back's "against Enemies that are not on Low Life").
  enemyLowLife: 0.35,
  enemyNotLowLife: 0.65,
  // "if you Summoned a Golem in the past 8 seconds": the generator plans no golems.
  recentGolem: 0,

};

// How many of each slot a build plans (the generator's own limits: two jewels, two flasks).
const SLOT_COUNT = { body: 1, helmet: 1, gloves: 1, boots: 1, belt: 1, amulet: 1, ring: 2, offhand: 1, jewel: 2, flask: 2, weapon: 1 };
// Weapons a skill without weapon rules might be built around. Spells may hold anything a caster holds. There was a
// 'none' that left weapon effects out of the picture, and with it both hands empty; every build now holds a weapon
// (2026-11-25).
// Two-handed swords, axes and maces are choices of their own (2026-11-25): before, a sword build was always a
// one-hander, so the tree's two-handed lines and the larger two-handed bases never reached Boneshatter or Earthshatter.
const MELEE_WEAPON_CHOICES = ['sword', 'axe', 'mace', 'claw', 'dagger', 'staff', 'twoHandSword', 'twoHandAxe', 'twoHandMace'];
const SPELL_WEAPON_CHOICES = ['staff', 'wand', 'dagger', 'mace', 'shield'];

// Which attributes each class starts near; a skill needing another one costs passive points to reach.
const CLASS_ATTRIBUTES = {
  Marauder: ['str'], Ranger: ['dex'], Witch: ['int'], Duelist: ['str', 'dex'], Templar: ['str', 'int'],
  Shadow: ['dex', 'int'], Scion: ['str', 'dex', 'int'],
};
const OFF_ATTRIBUTE_FACTOR = 0.88;

// Support effects that the generator can't model yet: trigger set-ups need two skills, and a few supports only
// make sense with a second skill or a curse.
const SUPPORT_FLAGS_SKIPPED = new Set(['castOnCrit', 'castOnKill', 'cannotKill', 'linkDamage', 'curseOnHit', 'curseOnGround', 'generosity']);

// ---------- support rules ----------
// GGG writes a support's allowed and excluded skill types in postfix: plain entries are tested against the
// skill's types, OR/AND pop two results, NOT flips one. The expression matches when any result left is true.
export function typeExpressionMatches(expression, typeSet) {
  const stack = [];
  for (const token of expression) {
    if (token === 'OR') {
      const right = stack.pop();
      const left = stack.pop();
      stack.push(Boolean(left) || Boolean(right));
      continue;
    }
    if (token === 'AND') {
      const right = stack.pop();
      const left = stack.pop();
      stack.push(Boolean(left) && Boolean(right));
      continue;
    }
    if (token === 'NOT') {
      stack.push(!stack.pop());
      continue;
    }
    stack.push(typeSet.has(token));
  }
  for (const value of stack) {
    if (value) {
      return true;
    }
  }
  return false;
}

// 'skill' when the support works on the skill itself, 'minion' when only on the minions it creates, else null.
export function supportFits(support, typeSet, minionTypeSet, isGem) {
  if (support.gemsOnly && !isGem) {
    return null;
  }
  if (supportMatchesTypes(support, typeSet)) {
    return 'skill';
  }
  if (!support.ignoreMinionTypes && minionTypeSet.size > 0 && supportMatchesTypes(support, minionTypeSet)) {
    return 'minion';
  }
  return null;
}

export function supportMatchesTypes(support, typeSet) {
  if (support.excluded.length > 0 && typeExpressionMatches(support.excluded, typeSet)) {
    return false;
  }
  if (support.allowed.length === 0) {
    return true;
  }
  return typeExpressionMatches(support.allowed, typeSet);
}

// A skill's types once its supports have added theirs (Spell Totem makes a spell a totem skill, which in turn
// lets Multiple Totems support it). Repeats until nothing more is added.
export function typesWithSupports(skill, supports) {
  const types = new Set(skill.types);
  let changed = true;
  while (changed) {
    changed = false;
    for (const support of supports) {
      if (!supportMatchesTypes(support, types)) {
        continue;
      }
      for (const added of support.added) {
        if (!types.has(added)) {
          types.add(added);
          changed = true;
        }
      }
    }
  }
  return types;
}

// ---------- the data, prepared once ----------
// treeData (public/data/builds/tree-poe1.json) is optional: without it the tree is a fixed allowance.
// gearData: public/data/craft/gear-poe1.json when the crafting data is built (scripts/build_gear_mods.py); without it
// rare gear is the fixed figures below.
// The mechanics of a Ruthless character: the main game's (gems, uniques, flasks and the rest are the same) with
// Ruthless's own ascendancies and bloodlines, and its keystones' and notables' lines where its tree words them
// differently (public/data/builds/ruthless-poe1.json, from GGG's ruthless.json by scripts/build_mechanics.py). Plan
// it with Ruthless's tree, tree-poe1-ruthless.json. Ruthless's other rules (fewer sockets and currency, gem changes)
// aren't modelled.
export function ruthlessMechanics(mechanics, ruthless) {
  return {
    ...mechanics,
    ruthless: true,
    ascendancies: ruthless.ascendancies,
    bloodlines: ruthless.bloodlines,
    keystones: withRuthlessLines(mechanics.keystones, ruthless.keystones),
    notables: withRuthlessLines(mechanics.notables || [], ruthless.notables || []),
    anointments: withRuthlessLines(mechanics.anointments || [], ruthless.anointments || []),
  };
}

// Each main-game piece with the Ruthless piece's effects when Ruthless has one of that name; the rest as they are
// (cluster keystones and the like aren't on either tree's list the same way).
function withRuthlessLines(mainPieces, ruthlessPieces) {
  const ruthlessByName = new Map();
  for (const piece of ruthlessPieces) {
    ruthlessByName.set(piece.name, piece);
  }
  const pieces = [];
  for (const piece of mainPieces) {
    const ruthlessPiece = ruthlessByName.get(piece.name);
    if (ruthlessPiece) {
      pieces.push({ ...piece, effects: ruthlessPiece.effects });
    } else {
      pieces.push(piece);
    }
  }
  return pieces;
}

export function prepareMechanics(mechanics, treeData = null, gearData = null) {
  const supports = [];
  for (const [name, support] of Object.entries(mechanics.supports)) {
    supports.push({ name, ...support });
  }
  supports.sort((first, second) => first.name.localeCompare(second.name));
  const skills = [];
  for (const [name, skill] of Object.entries(mechanics.skills)) {
    skills.push({ name, ...skill });
  }
  skills.sort((first, second) => first.name.localeCompare(second.name));
  const ascendancies = [];
  // Bloodline notables: any ascendancy can take them, from one bloodline, paid in the same points.
  const bloodlineNotables = [];
  for (const [bloodline, entry] of Object.entries(mechanics.bloodlines || {})) {
    for (const notable of entry.notables) {
      // nodeId and pathNodeIds: the piece's node and those before it (scripts/build_mechanics.py, read_bloodlines);
      // a small passive on a notable's path is a piece of its own.
      bloodlineNotables.push({ name: notable.name, effects: notable.effects, points: notable.points, bloodline,
        nodeId: notable.nodeId || null, pathNodeIds: notable.pathNodeIds || [] });
    }
  }
  for (const [name, ascendancy] of Object.entries(mechanics.ascendancies)) {
    // smallPassives: the small ascendancy passives by node id, counted on the way to the chosen notables
    // (ascendancySmallPassiveEffects).
    ascendancies.push({ name, baseClass: ascendancy.class, notables: ascendancy.notables, smallPassives: ascendancy.smallPassives || {} });
  }
  ascendancies.sort((first, second) => first.name.localeCompare(second.name));
  const uniques = [];
  // Every worn unique, those that add nothing the generator scores too, for reading a pasted build
  // (public/pobdps.js): there a unique can matter through lines our data doesn't give it (a corrupted implicit).
  const readableUniques = [];
  // Whether a unique helmet, gloves or boots has armour and energy shield (the Armour and Energy Shield mastery's
  // condition, armourEnergyShieldGear); without gear data no base is known.
  const armourAndEnergyShieldBases = armourAndEnergyShieldBaseNames(gearData);
  for (const unique of mechanics.uniques) {
    const slot = SLOT_OF_CLASS[unique.category];
    // A jewel that works on the passives in its radius is placed with the tree (radiusJewels below), not worn.
    // A unique utility flask's lines are mostly its buff (unique.flask.effects), so it counts those too.
    const flaskBuffCount = unique.flask ? unique.flask.effects.length : 0;
    if (!slot || unique.radius) {
      continue;
    }
    const twoHanded = TWO_HANDED_CLASSES.has(unique.category);
    const effects = effectsForMainSkillSlot(unique.effects, slot, twoHanded);
    const prepared = { ...unique, effects, effectsBesideWeaponSkill: effectsNotAboutSocketed(effects), slot,
      weapon: WEAPON_OF_CLASS[unique.category] || null, twoHanded,
      armourAndEnergyShieldBase: armourAndEnergyShieldBases.has(unique.base),
      ownDefences: uniqueDefenceEffectsOf(unique) };
    readableUniques.push(prepared);
    if (unique.effects.length + flaskBuffCount === 0 || effects.length + flaskBuffCount === 0) {
      continue;
    }
    uniques.push(prepared);
  }
  attachGrantingUniques(skills, uniques);
  const keystones = [];
  for (const keystone of mechanics.keystones) {
    if (keystone.cluster || keystone.effects.length === 0) {
      continue;
    }
    keystones.push(keystone);
  }
  const buffs = buffsOf(skills, mechanics.supports || {}, uniques);
  mainSpectreMonsters = mechanics.spectres?.main || [];
  minionData = mechanics.minions || null;
  for (const monster of mechanics.spectres?.support || []) {
    buffs.push(supportSpectreBuff(monster));
  }
  knownBuffNames = new Set();
  for (const buff of buffs) {
    knownBuffNames.add(buff.name);
  }
  const flasks = [];
  for (const flask of mechanics.flasks?.utility || []) {
    flasks.push({ ...flask, kind: 'flask' });
  }
  setLifeFlask(mechanics.flasks?.life || null);
  const jewelMods = mechanics.jewels?.mods || [];
  // The eye jewels' mods for the abyssal sockets of uniques (withAbyssJewels), by base.
  const abyssJewelMods = mechanics.jewels?.abyss || {};
  const largeClusters = mechanics.jewels?.largeClusters || [];
  weaponBases = mechanics.weaponBases || null;
  typicalRollSpread = rollSpreadsOfSkills(skills);
  const tree = treeData ? prepareTree(treeData) : null;
  ascendancyGraph = tree && tree.pob ? tree.pob : null;
  // Each ascendancy keeps its own tree's graph (ascendancySmallPassiveEffects): another index prepared later (the
  // Ruthless one) mustn't change the paths of this one's builds.
  for (const ascendancy of ascendancies) {
    ascendancy.pathGraph = ascendancyGraph;
  }
  ascendancyPointsRemembered.clear();
  const timeless = timelessChoicesOf(mechanics.timeless);
  if (tree && timeless.radius) {
    tree.keystonesNearSocket = keystonesNearSockets(tree, timeless.radius);
  }
  const radiusJewels = radiusJewelChoices(mechanics.uniques, tree, mechanics.jewelRadii);
  const plainUniqueJewels = plainUniqueJewelChoices(mechanics.uniques);
  const anointments = mechanics.anointments || [];
  const runegrafts = mechanics.runegrafts || [];
  const gear = prepareGear(gearData);
  indexItemSupportGems(supports);
  return { skills, supports, ascendancies, bloodlineNotables, uniques, keystones, anointments, runegrafts, buffs, flasks, jewelMods, abyssJewelMods, largeClusters, patch: mechanics.patch,
    timeless: timeless.choices, radiusJewels, plainUniqueJewels, tree, gear, flaskCrafts: prepareFlaskCrafts(gearData),
    lifeFlaskName: mechanics.flasks?.life?.name || null, uniqueItems: uniqueItemsByName(mechanics.uniques),
    // The wiki's item mod lines by template, for reading a pasted item's own lines (public/pobdps.js).
    lineReadings: mechanics.lineReadings || {}, readableUniques,
    // The radius lines' rules by line, for reading a pasted Foulborn radius jewel (public/pobdps.js).
    radiusLineRules: mechanics.radiusLineRules || {},
    // Every cluster jewel notable by name, for reading a pasted medium or small cluster jewel.
    clusterNotables: mechanics.jewels?.notables || {},
    // The game's order of cluster notables, which places each on a pasted cluster jewel (public/pobdps.js).
    clusterNotableOrder: mechanics.jewels?.notableOrder || {} };
}

// Unique jewels with lines of their own and no radius (Apex Mode, Nadir Mode, Pure Talent): the tree tries each in a
// rare jewel's socket once the tree is finished (public/buildtree.js, withUniqueJewelsPlaced). Abyss, cluster and
// timeless jewels have their own ways in. Until 2026-12-06 none was offered, so a build could not commit to Intensify.
const PLAIN_JEWEL_BASES = new Set(['Viridian Jewel', 'Cobalt Jewel', 'Crimson Jewel', 'Prismatic Jewel']);

function plainUniqueJewelChoices(uniques) {
  const choices = [];
  for (const unique of uniques || []) {
    if (unique.category !== 'Jewel' || unique.radius || unique.timeless || !PLAIN_JEWEL_BASES.has(unique.base)) {
      continue;
    }
    if (!unique.effects || unique.effects.length === 0) {
      continue;
    }
    choices.push({ kind: 'unique', name: unique.name, baseName: unique.baseName || unique.name, effects: unique.effects });
  }
  return choices;
}

// Every unique's base and stat lines by name, radius jewels too (they aren't in index.uniques): what a Path of
// Building export writes as the item's text (public/pobexport.js).
function uniqueItemsByName(uniques) {
  const byName = new Map();
  for (const unique of uniques) {
    if (unique.text) {
      byName.set(unique.name, {
        name: unique.name, baseName: unique.baseName, base: unique.base, text: unique.text, radius: unique.radius || null,
      });
    }
  }
  return byName;
}

// Timeless jewels as jewel choices: one per keystone they can grant ("Lethal Pride: Strength of Blood"), and one
// with no keystone, for a socket whose radius holds none the build takes. Each conquers the small passives and
// notables in its Large radius (public/buildradius.js, the conquer rule), for a typical seed.
function timelessChoicesOf(timeless) {
  const choices = [];
  const radius = timeless?.radius || null;
  for (const jewel of timeless?.jewels || []) {
    const placed = { area: { inner: -1, outer: radius, around: null },
      rules: jewel.conquest ? [{ rule: 'conquer', family: jewel.family, ...jewel.conquest }] : [] };
    for (const keystone of jewel.keystones) {
      choices.push({ key: 'timeless:' + keystone.name, kind: 'timeless', jewel: jewel.name, keystone: keystone.name,
        name: jewel.name + ': ' + keystone.name, effects: keystone.effects, points: 0, ...placed });
    }
    if (jewel.conquest) {
      choices.push({ key: 'timeless:' + jewel.name, kind: 'timeless', jewel: jewel.name, keystone: null,
        name: jewel.name, effects: [], points: 0, ...placed });
    }
  }
  return { choices, radius };
}

// For each jewel socket, the tree's keystones within a timeless jewel's radius (tree units), nearest first.
function keystonesNearSockets(tree, radius) {
  const keystones = [];
  for (const node of tree.nodes.values()) {
    if (node.kind === 'keystone' && node.position) {
      keystones.push(node);
    }
  }
  const near = new Map();
  for (const socket of tree.nodes.values()) {
    if (socket.kind !== 'jewel' || !socket.position) {
      continue;
    }
    const inRadius = [];
    for (const keystone of keystones) {
      const distance = Math.hypot(keystone.position.x - socket.position.x, keystone.position.y - socket.position.y);
      if (distance <= radius) {
        inRadius.push({ id: keystone.id, distance });
      }
    }
    if (inRadius.length > 0) {
      inRadius.sort((first, second) => first.distance - second.distance);
      near.set(socket.id, inRadius.map(entry => entry.id));
    }
  }
  return near;
}

// The auras, heralds and curses a build can run beside its main skill. An aura reaches the allies around you,
// your minions too, so each of its lines is also given to the minions; a herald's buff is yours alone. A curse's
// lines count at CURSE_EFFECT_ASSUMED.
// Defensive spells kept up beside the main skill that have no reservation and no Buff type.
const SELF_BUFF_SKILLS = new Set(['Frost Shield']);

// Eternal Blessing (its gem text): the supported aura reserves nothing and has increased aura effect, it counts as a
// Blessing, only one aura from a Blessing can be on you, and your non-Blessing skills that reserve mana are disabled
// while it is. So it carries one strong aura, and anything else reserved must reserve life (Blood Magic, Petrified
// Blood). It is offered as its own buff: the aura linked to the support, two sockets.
function blessingCanSupport(skill, support) {
  const types = new Set(skill.types);
  return supportMatchesTypes(support, types);
}

function eternalBlessingAura(skill, effects, support) {
  let auraEffect = 0;
  for (const effect of support.effects) {
    if (effect.stat === 'effect:aura' && effect.kind === 'increased') {
      auraEffect += effect.value || 0;
    }
  }
  return { name: skill.name + ' (Eternal Blessing)', baseName: skill.name, kind: 'aura', reservation: 0, blessing: true,
    sockets: 2, ownAuraEffect: auraEffect, attributes: skill.attributes, supportAttributes: support.attributes || [], effects };
}

// Arrogance (its gem text): the supported skill reserves life instead of mana, at the support's reservation multiplier
// (201% at level 20, poewiki's cost_multiplier), with increased aura effect. The usual use is an aura with a flat
// reservation (Precision, Vitality, Clarity: a few hundred life) beside an Eternal Blessing aura, which allows only
// life reservations next to it. It is offered as its own buff, like Eternal Blessing: the aura linked to the support,
// two sockets.
// kind: 'aura', or 'herald' for a herald Arrogance supports (2026-12-09: a herald on life, Herald of Ice beside
// Vitality in one Arrogance group, wasn't known, so a build reserving its life that way read as reserving mana).
function arroganceAura(skill, effects, support, kind = 'aura') {
  let auraEffect = 0;
  for (const effect of support.effects) {
    if (effect.stat === 'effect:aura' && effect.kind === 'increased') {
      auraEffect += effect.value || 0;
    }
  }
  const multiplier = (support.costMultiplier || 100) / 100;
  return { name: skill.name + ' (Arrogance)', baseName: skill.name, kind,
    reservation: (skill.reservation || 0) * multiplier, reservationFlat: (skill.reservationFlat || 0) * multiplier,
    reservesLife: true, sockets: 2, ownAuraEffect: auraEffect, attributes: skill.attributes,
    supportAttributes: support.attributes || [], effects };
}

function skillReserves(skill) {
  return skill.reservation > 0 || skill.reservationFlat > 0;
}

function buffsOf(skills, supports, uniques = []) {
  const buffs = [];
  const eternalBlessing = supports['Eternal Blessing Support'] || null;
  const arrogance = supports['Arrogance Support'] || null;
  for (const skill of skills) {
    // Warcries that exert attacks, on Autoexertion (warcryBuff): their exerts count, not their buffs.
    if (!skill.main && skill.exert && skill.types.includes('Warcry')) {
      buffs.push(warcryBuff(skill));
      continue;
    }
    if (skill.main || skill.effects.length === 0) {
      continue;
    }
    const isAura = skill.tags.includes('aura');
    const isHerald = skill.tags.includes('herald');
    const isCurse = skill.tags.includes('curse');
    if ((isAura || isHerald) && skillReserves(skill)) {
      const effects = isAura ? withMinionCopies(skill.effects) : skill.effects;
      buffs.push({ name: skill.name, kind: isAura ? 'aura' : 'herald', reservation: skill.reservation || 0,
        reservationFlat: skill.reservationFlat || 0, attributes: skill.attributes, effects });
      if (isAura && eternalBlessing && blessingCanSupport(skill, eternalBlessing)) {
        buffs.push(eternalBlessingAura(skill, effects, eternalBlessing));
      }
      if (arrogance && blessingCanSupport(skill, arrogance)) {
        buffs.push(arroganceAura(skill, effects, arrogance, isAura ? 'aura' : 'herald'));
      }
      continue;
    }
    // Self buffs that aren't auras or guard skills: reserved ones (Arctic Armour, Tempest Shield, Blood and Sand) and
    // Frost Shield, a cooldown spell. Their lines are about you.
    const isReservedSelfBuff = skill.types.includes('Buff') && skill.reservation > 0 && !skill.types.includes('Guard');
    if (!isAura && !isHerald && (isReservedSelfBuff || SELF_BUFF_SKILLS.has(skill.name))) {
      buffs.push({ name: skill.name, kind: 'self', reservation: skill.reservation || 0, attributes: skill.attributes,
        effects: skill.effects, reservesLife: LIFE_RESERVING_SKILLS.has(skill.name) });
      continue;
    }
    // Offerings: their lines are about your minions, at OFFERING_UPTIME. They reserve nothing; their corpse gem
    // takes a socket (buffAllowed).
    if (skill.types.includes('Offering')) {
      buffs.push({ name: skill.name, kind: 'offering', reservation: 0, attributes: skill.attributes,
        effects: scaledEffects(skill.effects, OFFERING_UPTIME) });
      continue;
    }
    // Bane and Hexblast apply hexes but are damage skills of their own: their lines are about their own damage.
    const dealsDamage = skill.types.includes('Damage') || skill.types.includes('DamageOverTime');
    if (isCurse && !isAura && !dealsDamage) {
      buffs.push({ name: skill.name, kind: 'curse', reservation: 0, attributes: skill.attributes,
        effects: scaledEffects(skill.effects, CURSE_EFFECT_ASSUMED), isMark: skill.types.includes('Mark') });
    }
  }
  const guardian = guardianBuffOf(skills, uniques);
  if (guardian) {
    buffs.push(guardian);
  }
  const igniter = igniterBuffOf(skills);
  if (igniter) {
    buffs.push(igniter);
  }
  return withStanceVariants(buffs);
}

// ---------- stances ----------
// Blood and Sand and Flesh and Stone work by stance: a character stands in one, Blood or Sand, for all its stance
// skills (Path of Building has one Stance setting for them all). Each such buff is offered twice, "Flesh and Stone
// (Sand Stance)" and "(Blood Stance)", and the build can't hold two stances; its lines are under bloodStance and
// sandStance, which hold in the build's stance only (stanceOf). A build without a stance buff counts a stance line
// half the time (a main skill such as Lacerate, whose stance the generator doesn't choose).
const STANCES = { blood: { condition: 'bloodStance', label: 'Blood Stance' }, sand: { condition: 'sandStance', label: 'Sand Stance' } };

function hasStanceLines(effects) {
  return (effects || []).some(effect => effect.condition === STANCES.blood.condition || effect.condition === STANCES.sand.condition);
}

function withStanceVariants(buffs) {
  const offered = [];
  for (const buff of buffs) {
    if (!hasStanceLines(buff.effects)) {
      offered.push(buff);
      continue;
    }
    for (const [stance, entry] of Object.entries(STANCES)) {
      offered.push({ ...buff, name: stanceVariantName(buff.name, entry.label), baseName: buff.baseName || buff.name, stance });
    }
  }
  return offered;
}

// A stance buff's name in a stance ('blood' or 'sand'): the one rule, which public/pobdps.js reads pasted stance
// gems with too.
export function stanceBuffName(name, stance) {
  return stanceVariantName(name, STANCES[stance].label);
}

// "Flesh and Stone" in Sand Stance is "Flesh and Stone (Sand Stance)"; on Arrogance, "Flesh and Stone (Arrogance, Sand
// Stance)" (public/pobexport.js reads each bracketed part).
function stanceVariantName(name, label) {
  if (name.endsWith(')')) {
    return name.slice(0, -1) + ', ' + label + ')';
  }
  return name + ' (' + label + ')';
}

// The stance the build stands in: its stance buff's, or null without one.
export function stanceOf(build) {
  const buff = (build.buffs || []).find(entry => entry.stance);
  return buff ? buff.stance : null;
}

// A second skill that ignites (2026-12-01): a main skill that can't ignite (Righteous Fire's burning, or any skill with
// Elemental Focus) gets its "against Ignited Enemies" lines, Cinderswallow Urn and ignite-spreading gloves only from
// another skill. The poe.ninja characters running Righteous Fire with Elemental Focus all carried one, most often Fire
// Trap in a four-link (Burning Damage, Swift Affliction, Trap and Mine Damage), else Scorching Ray totems. It is
// planned like a buff: its four sockets, no reservation, and the enemy ignited IGNITER_UPTIME of the time (traps thrown
// every few seconds, each igniting; our estimate). Its own damage isn't counted. Only a build whose main skill can't
// ignite gains anything from it, so no other build takes it.
const IGNITER_SKILL = 'Fire Trap';
const IGNITER_SOCKETS = 4;
const IGNITER_UPTIME = 0.8;

function igniterBuffOf(skills) {
  const skill = skills.find(candidate => candidate.name === IGNITER_SKILL);
  if (!skill) {
    return null;
  }
  return { name: IGNITER_SKILL + ' (igniter)', baseName: IGNITER_SKILL, kind: 'igniter', reservation: 0, sockets: IGNITER_SOCKETS,
    attributes: skill.attributes, effects: [{ kind: 'flag', stat: 'igniteSource', tags: [], value: null, subject: 'self', condition: null }] };
}

// An Animated Guardian wearing Garb of the Ephemeral: the guardian ignores the Garb's +600 Strength and Intelligence
// requirement, and the Garb's "Nearby Enemies cannot deal Critical Strikes" reaches the enemies around it, which
// follow you. It is what makes Dance with Death's lucky enemy crits safe without giving up your body armour (the
// other answer is The Brass Dome, worn). One socket for the gem, no reservation; the value plan pays for the Garb
// (carriedUnique, costOf). Only the Garb's lines about others count: its own lines are the guardian's.
const GUARDIAN_SKILL = 'Animate Guardian';
const GUARDIAN_GARB = 'Garb of the Ephemeral';

function guardianBuffOf(skills, uniques) {
  const skill = skills.find(candidate => candidate.name === GUARDIAN_SKILL);
  const garb = uniques.find(candidate => candidate.name === GUARDIAN_GARB);
  if (!skill || !garb) {
    return null;
  }
  const effects = [];
  for (const effect of garb.effects) {
    if ((effect.subject || 'self') === 'enemy') {
      effects.push(effect);
    }
  }
  return { name: GUARDIAN_SKILL + ' (' + GUARDIAN_GARB + ')', baseName: GUARDIAN_SKILL, kind: 'guardian', reservation: 0,
    attributes: skill.attributes, effects, carriedUnique: garb };
}

function withMinionCopies(effects) {
  const all = [...effects];
  for (const effect of effects) {
    if ((effect.subject || 'self') === 'self') {
      all.push({ ...effect, subject: 'minion' });
    }
  }
  return all;
}

// An aura's lines about enemies ("Nearby Enemies take 10% increased Physical Damage") scaled by the increases that
// reach only them.
function withEnemyLinesScaled(effects, factor) {
  const scaled = [];
  for (const effect of effects) {
    if (effect.subject === 'enemy' && typeof effect.value === 'number') {
      scaled.push({ ...effect, value: effect.value * factor });
    } else {
      scaled.push(effect);
    }
  }
  return scaled;
}

function scaledEffects(effects, factor) {
  const scaled = [];
  for (const effect of effects) {
    if (typeof effect.value === 'number') {
      scaled.push({ ...effect, value: effect.value * factor });
    } else {
      scaled.push(effect);
    }
  }
  return scaled;
}

// The main skill sits in a six-link, which only a body armour or a two-handed weapon has; lines about socketed
// gems on any other item can't reach it.
function effectsForMainSkillSlot(effects, slot, twoHanded) {
  const sixLink = slot === 'body' || (slot === 'weapon' && twoHanded);
  const kept = [];
  for (const effect of effects) {
    const aboutSocketed = effect.socketed || effect.condition === 'socketedSkill';
    if (aboutSocketed && !sixLink) {
      continue;
    }
    if (effect.condition === 'socketedSkill') {
      kept.push({ ...effect, condition: null, socketed: true });
      continue;
    }
    kept.push(effect);
  }
  return kept;
}

// A unique's lines without those about the gems socketed in it: what it gives a skill a unique grants, which sits in
// that unique's sockets rather than this one's (a body armour's "Socketed Gems deal more damage" can't reach
// Soulwrest's Phantasms). The same array when nothing was taken out.
function effectsNotAboutSocketed(effects) {
  const kept = [];
  for (const effect of effects) {
    if (!effect.socketed) {
      kept.push(effect);
    }
  }
  return kept.length === effects.length ? effects : kept;
}

// ---------- main skills a unique gives ----------
// A skill no gem gives (scripts/build_mechanics.py, UNIQUE_MAIN_SKILLS: Soulwrest's Phantasms) names its unique in
// grantedBy. The build always wears that unique, and its supports are the gems socketed in it. Without the unique
// in the data the skill can't be built, so it stops being a main skill.
function attachGrantingUniques(skills, uniques) {
  for (const skill of skills) {
    if (!skill.grantedBy) {
      continue;
    }
    let granting = null;
    for (const unique of uniques) {
      if (unique.name === skill.grantedBy) {
        granting = unique;
      }
    }
    skill.grantingUnique = granting;
    if (granting === null) {
      skill.main = false;
    }
  }
}

// The uniques every build of this skill starts with: the one that grants it, or none.
function startingUniquesOf(skill) {
  return skill.grantingUnique ? [skill.grantingUnique] : [];
}

function isGrantingUnique(build, unique) {
  return Boolean(build.skill.grantedBy) && unique.name === build.skill.grantedBy;
}

// The uniques the build planner was told to include ("Include these items"): they are worn from the start and never
// swapped out, like the unique that grants the skill.
function isRequiredUnique(build, unique) {
  for (const required of build.requiredUniques || []) {
    if (required.name === unique.name) {
      return true;
    }
  }
  return false;
}

// A unique that stays whatever scores better: the one granting the skill, or one the planner must include.
function isKeptUnique(build, unique) {
  return isGrantingUnique(build, unique) || isRequiredUnique(build, unique);
}

// The uniques a build starts with: the one granting its skill and the required ones.
function keptUniquesOf(build) {
  const kept = [...startingUniquesOf(build.skill)];
  for (const required of build.requiredUniques || []) {
    if (!kept.some(unique => unique.name === required.name)) {
      kept.push(required);
    }
  }
  return kept;
}

// How many uniques the build may wear: the usual four, besides the one that grants its skill, and at least the
// required ones.
function uniqueLimitOf(build) {
  const granting = startingUniquesOf(build.skill).length;
  return Math.max(MAX_UNIQUES + granting, keptUniquesOf(build).length);
}

// The build with the planner's required uniques worn, or null when they can't all be worn together on this weapon
// (two body armours, a two-handed sword on an axe plan, a shield with a staff).
function withRequiredUniques(build, index, requiredNames) {
  if (!requiredNames || requiredNames.length === 0) {
    return build;
  }
  const required = [];
  for (const name of requiredNames) {
    const unique = index.uniques.find(entry => entry.name === name);
    if (!unique) {
      return null; // not a unique the mechanics know: no build can include it
    }
    required.push(unique);
  }
  let current = { ...build, requiredUniques: required, uniques: startingUniquesOf(build.skill) };
  for (const unique of required) {
    if (current.uniques.some(worn => worn.name === unique.name)) {
      continue;
    }
    if (!uniqueAllowed(current, unique)) {
      return null;
    }
    current = { ...current, uniques: [...current.uniques, unique] };
  }
  return current;
}

// ---------- a build's context: what its skill is and does ----------
// The weapons a skill can be planned with (the build planner's weapon limits pick among them).
export function weaponChoicesOf(skill) {
  return weaponChoicesFor(skill);
}

function weaponChoicesFor(skill) {
  if (skill.weapons.length > 0) {
    // "sword" covers both hands' swords; the two-handed ones the skill's weapon rule allows are choices of their own.
    return [...skill.weapons, ...(skill.twoHandedWeapons || [])];
  }
  // Some skills say what they need through their types rather than weapon rules.
  if (skill.types.includes('WandAttack')) {
    return ['wand'];
  }
  if (skill.types.includes('RequiresStaff')) {
    return ['staff'];
  }
  if (skill.types.includes('RequiresShield')) {
    return ['shield'];
  }
  if (skill.types.includes('Attack') && skill.types.includes('RangedAttack')) {
    return ['bow'];
  }
  if (skill.types.includes('Attack')) {
    if (skill.types.includes('Melee')) {
      return MELEE_WEAPON_CHOICES;
    }
    return ['bow', 'wand'];
  }
  return SPELL_WEAPON_CHOICES;
}

// A line that keeps the build's Endurance Charges: one without a number, or one worth at least ENDURANCE_SOURCE_MIN_CHANCE
// (a 1% chance, one charge).
// A timeless jewel's typical seed spreads "5% chance to gain an Endurance Charge on Kill" over its notables as a few
// hundredths of a percent each, which is no source (it gave every Lethal Pride build full charges, 2026-11-27).
const ENDURANCE_SOURCE_MIN_CHANCE = 1;
function isEnduranceSource(effect) {
  return isChargeSource(effect, 'endurance');
}

// ---------- how many charges a build keeps ----------
// A charge lasts CHARGE_DURATION_SECONDS and each new one refreshes them all, so a build keeps about as many as its
// sources bring in that time, up to its maximum (2026-12-02; any source counted as the full maximum before, so a 20%
// chance on block kept a staff Spark at four Power Charges). A source's events a second, our estimates: kills come
// at MANA_KILLS_PER_SECOND (many while mapping, none while a boss stands), blocks at half a second, crits and the
// other triggers (on hit, against chilled enemies) once a second. A source without a chance ("Gain a Frenzy Charge
// every second", a flag) or with a trigger not listed keeps the maximum; a minimum is always kept.
const CHARGE_KINDS = ['frenzy', 'power', 'endurance'];
const CHARGE_DURATION_SECONDS = 10;
// Kills: 0.5 a second, as MANA_KILLS_PER_SECOND (defined with the mana upkeep, below).
const CHARGE_EVENTS_PER_SECOND = { onKill: 0.5, onBlock: 0.5, onCrit: 1, nonCrit: 1, other: 1, onHit: 1,
  enemyChilled: 1, closeRange: 1, rareOrUnique: 1, channel: 1, flask: 1 };

function chargesGainedPerDuration(effect) {
  if (effect.kind !== 'chance' || typeof effect.value !== 'number') {
    return Infinity;
  }
  const eventsPerSecond = CHARGE_EVENTS_PER_SECOND[effect.condition || 'other'];
  if (eventsPerSecond === undefined) {
    return Infinity;
  }
  return effect.value / 100 * eventsPerSecond * CHARGE_DURATION_SECONDS;
}

function chargesKept(maximum, minimum, gained) {
  return Math.max(Math.min(minimum, maximum), Math.min(maximum, gained));
}

// The stat names, by charge kind, written out once: isChargeSource runs for every line and kind in each evaluation.
const CHARGE_STATS = {};
for (const kind of CHARGE_KINDS) {
  CHARGE_STATS[kind] = {
    maximum: kind + 'Charges',
    prefix: kind + 'Charge',
    minimum: 'minimum' + kind.charAt(0).toUpperCase() + kind.slice(1) + 'Charges',
  };
}

// The same for Frenzy and Power Charges (kind 'frenzy', 'power', 'endurance'): "chance to gain a Frenzy Charge on
// Kill", "+1 to Minimum Power Charges". An added maximum alone is no source.
function isChargeSource(effect, kind) {
  const stats = CHARGE_STATS[kind];
  if (effect.kind === 'limit' && effect.stat === stats.maximum) {
    return false;
  }
  if (!effect.stat.startsWith(stats.prefix) && effect.stat !== stats.minimum) {
    return false;
  }
  // Militant Faith's typical "+1 to Minimum Endurance Charges" share (0.07) is no source either.
  return typeof effect.value !== 'number' || effect.value >= ENDURANCE_SOURCE_MIN_CHANCE;
}

// Self-chill (2026-12-09, a player's report): The Arkhon's Tools makes the Skitterbots' auras reach you, so their
// chill does, and Winterweave reverses chill on you, so you act faster by its effect. These builds stack chill effect
// to its 30% cap (CHILL_MAX_EFFECT) unless their configuration says otherwise. Percent; 0 without it.
const SKITTERBOTS = 'Summon Skitterbots';

function selfChillActionSpeedOf(flags, buffNames, situation) {
  if (!flags.has('skitterbotAurasOnSelf') || !flags.has('chillOnYouReversed') || !buffNames.has(SKITTERBOTS)) {
    return 0;
  }
  const configured = situation && situation.perChillEffect;
  return Math.min(CHILL_MAX_EFFECT, configured || CHILL_MAX_EFFECT);
}

// Action speed as a factor on every action's rate.
function actionSpeedOf(context) {
  return 1 + (context.selfChillActionSpeed || 0) / 100;
}

const GRAND_SPECTRUM = 'Grand Spectrum';

function grandSpectrumCountOf(build) {
  let count = 0;
  for (const unique of build.uniques || []) {
    if ((unique.baseName || unique.name) === GRAND_SPECTRUM || unique.name.startsWith(GRAND_SPECTRUM + ' (')) {
      count += 1;
    }
  }
  return count;
}

// The weapon in the build's main hand. "shield" stands for a one-hander and a shield, the one-hander unnamed (the
// generator plans the shield, not the hand); a pasted build names it (shieldHand: its wand, sword or claw, 2026-12-10),
// so a wand-and-shield Kinetic Bolt reads the tree's wand lines and hits with a wand. Our own builds don't set it.
function heldWeaponOf(build) {
  if (build.weapon === 'shield' && build.shieldHand) {
    return build.shieldHand;
  }
  return build.weapon;
}

// The main skill's tags with those its supports' types add (a Trap Support makes it a trap skill). A skill's tags
// list every weapon it can be used with; the build holds only one of them, so the others go, or a sword Cyclone would
// take staff block and axe damage from the tree. contextOf adds the held weapon's tags on top; the gem level lines
// (withGemLevels) are scoped by these.
function skillTagsWithTypes(build, types) {
  const tags = new Set(build.skill.tags);
  for (const weapon of build.skill.weapons || []) {
    if (weapon !== weaponFamilyOf(heldWeaponOf(build))) {
      tags.delete(weapon);
    }
  }
  addTypeTags(types, tags);
  return tags;
}

function contextOf(build) {
  const skill = build.skill;
  const chosenSupports = [];
  for (const entry of mainSkillSupports(build)) {
    chosenSupports.push(entry.support);
  }
  const types = typesWithSupports(skill, chosenSupports);
  const tags = skillTagsWithTypes(build, types);
  if (build.weapon && build.weapon !== 'none') {
    tags.add(weaponFamilyOf(build.weapon));
    if (build.weapon === 'shield') {
      tags.add('shield');
    }
    // The named one-hander beside the shield (heldWeaponOf): its kind's lines reach the skill, as one-handed lines do.
    if (build.weapon === 'shield' && build.shieldHand) {
      tags.add(weaponFamilyOf(build.shieldHand));
      tags.add('oneHand');
    }
    // A two-handed unique (Starforge on a two-handed sword build) is held in both hands.
    if (isTwoHandedWeapon(build.weapon) || holdsTwoHandedUnique(build)) {
      tags.add('twoHand');
    } else if (build.weapon !== 'shield') {
      tags.add('oneHand');
    }
    if (dualWields(build)) {
      tags.add('dualWield');
    }
  }
  // Whether the skill's damage is its minions': decided by the skill's own types, not those its supports add. Living
  // Lightning Support adds CreatesMinion to any attack it supports, and most attacks have no Damage type, so a Barrage
  // with it was planned as a minion skill whose whole damage minion supports scaled (2026-12-10).
  const ownTypes = new Set(skill.types || []);
  const isMinion = ownTypes.has('CreatesMinion') && !ownTypes.has('Damage');
  const isDamageOverTime = types.has('DamageOverTime') || (types.has('CausesBurning') && !types.has('Damage'));
  if (isDamageOverTime) {
    tags.add('dot');
  }
  const ailment = build.ailment || null;
  if (ailment) {
    tags.add(ailment);
    tags.add('ailment');
    tags.add('dot');
  }
  if (isMinion) {
    tags.add('minion');
  }
  // The kind of minion the main skill raises ('spectre'), for the "maximum number of Raised Spectres" lines.
  const countedKind = countedMinionKindOf(skill);
  if (countedKind) {
    tags.add(countedKind);
  }
  const flags = new Set();
  let gemlessSlots = null;
  let igniteChance = 0;
  let maximumIntensityAdded = 0;
  // Lines read again once the context exists: "chance to Impale" and Rage lines (see impaleChanceOf and rageOf).
  const impaleLines = [];
  const rageLines = [];
  // Each charge kind's added maximum, its added minimum, and the charges its sources bring in a charge's duration
  // (chargesGainedPerDuration).
  const chargeMaximum = { frenzy: 0, power: 0, endurance: 0 };
  const chargeMinimum = { frenzy: 0, power: 0, endurance: 0 };
  const chargesGained = { frenzy: 0, power: 0, endurance: 0 };
  // "per Grand Spectrum" lines count the Grand Spectrums worn (three give each of them +3).
  const grandSpectrums = grandSpectrumCountOf(build);
  for (const piece of piecesOf(build)) {
    for (const effect of piece.effects) {
      // A flag about enemies ("Nearby Enemies cannot deal Critical Strikes") isn't the build's own: kept as
      // "enemy:<flag>", so it can't read as the build never critting.
      if (effect.kind === 'flag' && (effect.subject || 'self') === 'enemy') {
        flags.add('enemy:' + effect.stat);
      } else if (effect.kind === 'flag' && effect.condition && effect.condition.startsWith(GEMLESS_PREFIX)) {
        // Precursor's Release: the flag holds only while that armour piece has no gems (gemlessSlotsOf).
        gemlessSlots ??= gemlessSlotsOf(build);
        if (appliesToSubject(effect, isMinion, tags) && gemlessSlots.has(effect.condition.slice(GEMLESS_PREFIX.length))) {
          flags.add(effect.stat);
        }
      } else if (effect.kind === 'flag' && appliesToSubject(effect, isMinion, tags)) {
        flags.add(effect.stat);
      }
      if (effect.kind === 'chance' && effect.stat === 'impale') {
        impaleLines.push(effect);
      }
      // The build's own chance to ignite (Flammability's "+22.5% chance to be Ignited" on the cursed enemy among it),
      // for "against Ignited Enemies" when crits don't ignite (noCritIgnite).
      if (effect.kind === 'chance' && effect.stat === 'ignite' && (effect.subject || 'self') === 'self' && !effect.condition) {
        igniteChance += effect.value || 0;
      }
      // A chance to blind (blindedEnemyUptime). Only the build's own: a minion's or enemy's chance blinds nothing
      // for it.
      if (effect.kind === 'flat' && effect.stat === 'maximumIntensity' && !effect.condition) {
        maximumIntensityAdded += effect.value || 0;
      }
      if (effect.kind === 'chance' && effect.stat === 'blind' && (effect.subject || 'self') === 'self') {
        flags.add('blindChance');
      }
      if (effect.stat === 'rageSource' || effect.stat === 'effect:rage') {
        rageLines.push(effect);
      }
      // A support's charge lines ("Supported Skills have 30% chance to gain a Frenzy Charge when your Trap is
      // triggered", Charged Traps) are written for the supported skill, but the charges are the character's
      // (2026-12-09; they counted nothing before).
      const subject = effect.subject || 'self';
      const chargeLineIsOwn = subject === 'self' || (subject === 'supported' && effect.kind === 'chance');
      if (chargeLineIsOwn) {
        let times = effect.condition === 'perGrandSpectrum' ? grandSpectrums : 1;
        // A pasted build's situation says whether a condition holds (Screams of the Desiccated's Resonating Shrine
        // "while affected by no Flasks"); without one, as before, the line counts in full.
        if (effect.condition && build.situation && build.situation[effect.condition] !== undefined) {
          times *= build.situation[effect.condition];
        }
        for (const kind of CHARGE_KINDS) {
          if (effect.stat === CHARGE_STATS[kind].maximum && effect.kind === 'limit') {
            // A buff's "+1 to Maximum Power Charges" raised by its increased effect (a Resonating Shrine with The
            // Gull's 50%) gives whole charges: 1.5 counts as 2, as Path of Building counts it (a player's count,
            // 2026-12-09).
            const lineValue = effect.scaledBy ? Math.round(effect.value || 0) : (effect.value || 0);
            chargeMaximum[kind] += lineValue * times;
          } else if (isChargeSource(effect, kind)) {
            if (effect.stat.startsWith('minimum')) {
              chargeMinimum[kind] += (effect.value || 0) * times;
            } else {
              chargesGained[kind] += chargesGainedPerDuration(effect);
            }
          }
        }
      }
    }
  }
  const buffNames = new Set();
  for (const buff of build.buffs || []) {
    buffNames.add(buff.name);
  }
  const minionTypes = minionTypesOf(build);
  // A named spectre (the Wretched Defiler) deals its own damage types; the generic spectre physical.
  const spectreMonster = spectreMonsterOf(build);
  const converted = convertedDamage(build, skillWithSpectreDamage(build, skill), isMinion, tags, minionTypes, flags);
  const context = { skill, types, tags, isMinion, minionTypes, isDamageOverTime, ailment, flags, buffNames, spectreMonster,
    ascendancy: build.ascendancy ? build.ascendancy.name : null,
    shares: converted.shares, sharesBeforeConversion: converted.beforeConversion };
  // A planned warcry that exerts the main skill gives it the "exerted" tag: lines about exerted attacks reach it, at
  // the share exerted (effectCoverage, exertOf).
  if (plannedWarcries(build).some(buff => warcryExertsSkill(buff, context))) {
    tags.add('exerted');
  }
  context.grandSpectrums = grandSpectrums;
  // A pasted build's configuration, as conditions that hold (public/pobdps.js); null for our own builds.
  context.situation = build.situation || null;
  context.selfChillActionSpeed = selfChillActionSpeedOf(flags, buffNames, context.situation);
  context.impaleChance = impaleChanceOf(impaleLines, context);
  context.rage = rageOf(rageLines, context);
  // Frenzy and Power Charges the build keeps, like its Endurance Charges: their maximum when something gives them,
  // else 0 (2026-12-02; "per Frenzy Charge" lines counted 3 for every build before).
  // Endurance Charges likewise (as defenceTotals counts them); Masterful Form sets their maximum to the Frenzy
  // Charges' maximum.
  // Badge of the Brotherhood sets the Frenzy Charges' maximum to the Power Charges' (2026-12-09), and "Count as having
  // maximum number of Frenzy Charges" (Ralakesh's Impatience) keeps that maximum whatever the sources bring.
  const powerMaximum = BASE_POWER_CHARGES + chargeMaximum.power;
  context.frenzyMaximum = flags.has('frenzyMaxEqualsPower') ? powerMaximum : BASE_FRENZY_CHARGES + chargeMaximum.frenzy;
  const enduranceMaximum = flags.has('enduranceMaxEqualsFrenzy') ? context.frenzyMaximum : BASE_ENDURANCE_CHARGES + chargeMaximum.endurance;
  context.frenzyCharges = chargesKept(context.frenzyMaximum, chargeMinimum.frenzy, chargesGained.frenzy);
  context.powerCharges = chargesKept(powerMaximum, chargeMinimum.power, chargesGained.power);
  context.enduranceCharges = chargesKept(enduranceMaximum, chargeMinimum.endurance, chargesGained.endurance);
  if (flags.has('countAsMaximumFrenzy')) {
    context.frenzyCharges = Math.max(0, context.frenzyMaximum);
  }
  if (flags.has('countAsMaximumPower')) {
    context.powerCharges = Math.max(0, powerMaximum);
  }
  if (flags.has('countAsMaximumEndurance')) {
    context.enduranceCharges = Math.max(0, enduranceMaximum);
  }
  // A pasted build's configuration says how many charges it holds (public/pobdps.js: Path of Building's "Use Power
  // Charges" ticked means its maximum, or the count PoB is told to use): that, in place of our estimate.
  const held = context.situation ? context.situation.chargesHeld : null;
  if (held) {
    const maximumOf = { power: Math.max(0, powerMaximum), frenzy: Math.max(0, context.frenzyMaximum), endurance: Math.max(0, enduranceMaximum) };
    for (const kind of CHARGE_KINDS) {
      if (held[kind] === 'maximum') {
        context[kind + 'Charges'] = maximumOf[kind];
      } else if (typeof held[kind] === 'number') {
        context[kind + 'Charges'] = held[kind];
      }
    }
  }
  // The build's attributes, worked out when a "per 16 Intelligence" line asks (attribute lines with a condition don't
  // count towards them, so this never asks itself).
  let attributes = null;
  context.attributesNow = () => {
    attributes ??= attributesForPerAttributeLines(build);
    return attributes;
  };
  // How many spectres the build keeps (minionCountOf), for its damage and the "per Raised Spectre" lines. Worked out
  // once the rest of the context exists; while it is, "per minion" lines count 0, and none of the lines it reads
  // (gem levels, minion limits) has such a condition.
  context.minionCount = null;
  context.minionCount = minionCountOf(build, context);
  // The build's proxies (totems, mines, Mirage Archers), counted once for its damage and its "per Totem" lines.
  context.proxies = proxiesOf(build, context);
  // The warcries' exerts at an estimated attack speed; evaluateBuild counts them again at the offence's own.
  context.exert = null;
  context.exert = exertOf(build, context, null);
  context.leechesLife = leechesLife(build, context);
  context.armourEnergyShieldGear = wearsArmourAndEnergyShieldOn(build, ARMOUR_ENERGY_SHIELD_MASTERY_SLOTS);
  context.igniteChance = igniteChance;
  context.intensity = intensityOf(flags, maximumIntensityAdded);
  context.overloadedStacks = overloadedStacksOf(flags);
  context.stance = stanceOf(build);
  context.gemlessSlots = gemlessSlots ?? gemlessSlotsOf(build);
  return context;
}

// The Armour and Energy Shield mastery's "if Equipped Helmet, Gloves and Boots all have Armour and Energy Shield"
// (armourEnergyShieldGear): each slot's unique judged by its base, or the solved rare by its own. It was read as a
// condition holding half the time whatever was worn (until 2026-12-06). With the fixed gear figures (no gear data)
// there are no bases, so it never holds.
const ARMOUR_ENERGY_SHIELD_MASTERY_SLOTS = ['helmet', 'gloves', 'boots'];

function wearsArmourAndEnergyShieldOn(build, slots) {
  const rares = wornGearItems(build);
  for (const slot of slots) {
    const unique = (build.uniques || []).find(piece => piece.slot === slot);
    if (unique) {
      if (!unique.armourAndEnergyShieldBase) {
        return false;
      }
      continue;
    }
    const rare = rares.find(item => item.slot === slot);
    if (!rare || !itemHasArmourAndEnergyShield(rare)) {
      return false;
    }
  }
  return true;
}

// Whether the build leeches life with its skill: a plain life leech line ("1% of Physical Attack Damage Leeched as
// Life") that reaches it. Such a build is leeching all through a fight (LEECHING_UPTIME); one without never is.
function leechesLife(build, context) {
  if (context.isMinion) {
    return false;
  }
  for (const piece of piecesOf(build)) {
    for (const effect of piece.effects) {
      if (effect.kind !== 'flat' || effect.stat !== 'leech' || effect.condition || !(effect.value > 0)) {
        continue;
      }
      if ((effect.subject || 'self') !== 'self') {
        continue;
      }
      if (effectCoverage(effect, context) > 0) {
        return true;
      }
    }
  }
  return false;
}

// ---------- proxies: totems, mines, traps and clones ----------
// A proxy uses the build's skill with the build's stats (poewiki's Totem and Mine pages), so each one deals the skill's
// damage: the counts below multiply it.
function proxiesOf(build, context) {
  const totems = totemsOf(build, context);
  const mines = minesOf(build, context);
  return { totems: totems.count, totemsPerPlacement: totems.perPlacement, mines,
    traps: mines === null && totems.count === null ? trapsOf(build, context) : null,
    mirageArchers: mirageArchersOf(build, context) };
}

// Mirage Archer Support (poewiki): when a supported arrow hits, a Mirage Archer is summoned for 4 seconds that uses
// the skill with the character's stats, with its own less damage and less attack speed; a build that attacks all
// fight keeps it up. One at a time ("Maximum 1 Summoned Mirage Archer"); Occupying Force adds two, but they aren't
// attached to you and can't be summoned near the others, so a fight in one place keeps only some of them up: each
// beyond the first counts at EXTRA_MIRAGE_ARCHER_SHARE (our estimate).
const EXTRA_MIRAGE_ARCHER_SHARE = 0.5;

// null for a build without Mirage Archers. Otherwise how many there are, how many count, and what one deals against
// the character (share: their damage added to the character's, as a fraction of it).
function mirageArchersOf(build, context) {
  if (!context.flags.has('mirageArcher') || context.isMinion) {
    return null;
  }
  let limit = 0;
  let damageMore = 1;
  let speedMore = 1;
  for (const piece of piecesOf(build)) {
    for (const effect of piece.effects) {
      if (effect.kind === 'limit' && effect.stat === 'mirageArchers') {
        limit += (effect.value || 0) * conditionUptime(effect.condition, context, NO_CRIT_BRANCH);
      } else if (effect.subject === 'mirageArcher' && effect.kind === 'more' && effect.stat === 'damage') {
        damageMore *= 1 + (effect.value || 0) / 100;
      } else if (effect.subject === 'mirageArcher' && effect.kind === 'more' && effect.stat === 'attackSpeed') {
        speedMore *= 1 + (effect.value || 0) / 100;
      }
    }
  }
  const count = Math.max(1, limit);
  const counted = 1 + (count - 1) * EXTRA_MIRAGE_ARCHER_SHARE;
  return { count, counted, damageMore, speedMore, share: counted * damageMore * speedMore };
}

// The clones' damage on top of the character's: 1 without Mirage Archers.
function cloneDamageTimes(context) {
  const archers = context.proxies.mirageArchers;
  if (archers === null) {
    return 1;
  }
  return 1 + archers.share;
}

// Mines (poewiki's Mine page): a character throws a mine in 0.3 seconds, whatever the skill's own cast or attack
// time; throwing isn't casting or attacking, so only mine throwing speed changes it, and each additional mine thrown
// at once takes 10% more time. Up to 15 mines are out at once. Each mine uses the skill once, with the character's
// stats, when it detonates.
const MINE_BASE_THROW_TIME = 0.3;
const MINE_THROW_TIME_PER_ADDITIONAL_MINE = 0.1;
const MINE_BASE_LIMIT = 15;
// How long a mine build throws before it detonates what it has thrown (our estimate): mines are thrown, then
// detonated together in a sequence, and a boss fight leaves time for a few throws between detonations. The mines of
// one sequence are what "Each Mine applies ..." and "for each prior Mine in Detonation Sequence" count.
const MINE_SEQUENCE_SECONDS = 2;

// null for a build that throws no mines. Otherwise: mines per throw, throws per second, how many mines one
// detonation sequence holds, and, as each of them detonates, how many are near the enemy on average (itself and
// those still waiting, (n + 1) / 2) and how many went before it ((n - 1) / 2).
function minesOf(build, context) {
  // A minion skill thrown as a mine only summons from it: the minions deal the damage, at their own speed.
  if (!context.tags.has('mine') || context.isMinion) {
    return null;
  }
  let additional = 0;
  let limit = MINE_BASE_LIMIT;
  let speedIncreased = 0;
  let speedMore = 1;
  for (const piece of piecesOf(build)) {
    for (const effect of piece.effects) {
      if (!isMineLine(effect)) {
        continue;
      }
      const weight = effectWeight(effect, context, NO_CRIT_BRANCH);
      if (weight === 0) {
        continue;
      }
      const value = (effect.value || 0) * weight;
      if (effect.stat === 'additionalMines') {
        additional += value;
      } else if (effect.kind === 'limit' && effect.stat === 'mines') {
        limit += value;
      } else if (effect.stat === 'speed' && effect.kind === 'increased') {
        speedIncreased += value;
      } else if (effect.stat === 'speed' && effect.kind === 'more') {
        speedMore *= 1 + value / 100;
      }
    }
  }
  const perThrow = Math.max(1, Math.min(limit, 1 + additional));
  const throwTimeMore = 1 + MINE_THROW_TIME_PER_ADDITIONAL_MINE * (perThrow - 1);
  // How fast mines are thrown against their base: the damage's speed (throwSpeedFactor).
  const throwSpeed = Math.max(0, (1 + speedIncreased / 100) * speedMore) * actionSpeedOf(context) / throwTimeMore;
  // The game's own throws per second: what the mana is paid at and how many mines a sequence holds.
  const throwsPerSecond = throwSpeed / MINE_BASE_THROW_TIME;
  const perSequence = Math.max(1, Math.min(limit, throwsPerSecond * perThrow * MINE_SEQUENCE_SECONDS));
  return { perThrow, throwSpeed, throwsPerSecond, limit, perSequence, nearEnemy: (perSequence + 1) / 2,
    priorInSequence: (perSequence - 1) / 2 };
}

// The lines that change how mines are thrown: their number, limit and throwing speed. A speed line counts only when
// it names mines ("Mine Throwing Speed", "Trap and Mine Throwing Speed"): attack and cast speed don't throw faster.
function isMineLine(effect) {
  if (effect.stat === 'additionalMines' || (effect.kind === 'limit' && effect.stat === 'mines')) {
    return true;
  }
  if (effect.stat !== 'speed') {
    return false;
  }
  for (const tag of effect.tags || []) {
    if (tag === 'mine' || tag.split('|').includes('mine')) {
      return true;
    }
  }
  return false;
}

// Traps (poewiki's Trap page): a character throws a trap in 0.6 seconds, whatever the skill's own cast or attack
// time, and only trap throwing speed changes it. Up to 15 traps are out at once. Each trap uses the skill once, with
// the character's stats, when an enemy triggers it. A skill with a cooldown spends one use per trap, even when a
// throw holds several, and regains one use each cooldown, so its traps a second can't pass its cooldown's rate
// (stored uses, "+1 Cooldown Use", only let a burst go faster; a boss fight runs on the steady rate).
const TRAP_BASE_THROW_TIME = 0.6;
const TRAP_BASE_LIMIT = 15;

// null for a build that throws no traps (or throws them from mines or totems). Otherwise: traps per throw, the
// throwing speed against the base throw (the damage's speed, on the cast's scale as for mines), the game's throws a
// second, and cooldownShare, the share of the throwing speed's traps the cooldown lets through. The cooldown is
// measured against the skill's own bare rate: the engine gives every skill one use's damage, while a cooldown trap
// (Seismic Trap, Lightning Spire Trap) deals its damage in waves over its duration, so an 8 second cooldown against a
// 0.6 second throw would make it 13 times worse than its play. Against its bare rate, extra traps and throwing speed
// add nothing once the cooldown binds, and cooldown recovery adds what it does.
function trapsOf(build, context) {
  if (!context.tags.has('trap') || context.isMinion) {
    return null;
  }
  let additional = 0;
  let limit = TRAP_BASE_LIMIT;
  let speedIncreased = 0;
  let speedMore = 1;
  let cooldownIncreased = 0;
  let cooldownMore = 1;
  const buffNames = buffNamesOf(build);
  // Architect's Hand: "Increases and Reductions to Cast Speed also Apply to Trap Throwing Speed" (2026-12-09).
  const castSpeedThrows = context.flags.has('castSpeedAppliesToTraps');
  for (const piece of piecesOf(build)) {
    for (const effect of piece.effects) {
      // Cast speed lines, and "Attack and Cast Speed" ones (stat speed, no tags), which include it.
      const namesCastSpeed = effect.stat === 'castSpeed' || (effect.stat === 'speed' && (effect.tags || []).length === 0);
      const castSpeedLine = castSpeedThrows && namesCastSpeed && (effect.kind === 'increased' || effect.kind === 'more');
      if (!isTrapLine(effect) && !castSpeedLine) {
        continue;
      }
      if (effect.stat === 'cooldown' && buffNames.has(piece.name)) {
        continue; // a buff's own cooldown line is about that skill (buffNamesOf)
      }
      const weight = effectWeight(effect, context, NO_CRIT_BRANCH);
      if (weight === 0) {
        continue;
      }
      const value = (effect.value || 0) * weight;
      if (effect.stat === 'additionalTraps') {
        additional += value;
      } else if (effect.kind === 'limit' && effect.stat === 'traps') {
        limit += value;
      } else if ((effect.stat === 'speed' || castSpeedLine) && effect.kind === 'increased') {
        speedIncreased += value;
      } else if ((effect.stat === 'speed' || castSpeedLine) && effect.kind === 'more') {
        speedMore *= 1 + value / 100;
      } else if (effect.stat === 'cooldown' && effect.kind === 'increased') {
        cooldownIncreased += value;
      } else if (effect.stat === 'cooldown' && effect.kind === 'more') {
        cooldownMore *= 1 + value / 100;
      }
    }
  }
  const perThrow = Math.max(1, Math.min(limit, 1 + additional));
  const throwSpeed = Math.max(0, (1 + speedIncreased / 100) * speedMore) * actionSpeedOf(context);
  const throwsPerSecond = throwSpeed / TRAP_BASE_THROW_TIME;
  const cooldownShare = trapCooldownShare(build.skill.cooldown, throwsPerSecond * perThrow,
    Math.max(0, (1 + cooldownIncreased / 100) * cooldownMore));
  return { perThrow, throwSpeed, throwsPerSecond, limit, cooldownShare };
}

// The share of the traps thrown that the skill's cooldown lets through, against the bare skill's own share (see
// trapsOf): 1 without a cooldown or when the cooldown doesn't bind.
function trapCooldownShare(cooldown, trapsPerSecond, cooldownSpeed) {
  if (!(cooldown > 0) || trapsPerSecond <= 0) {
    return 1;
  }
  const usesPerSecond = cooldownSpeed / cooldown;
  const bareTrapsPerSecond = 1 / TRAP_BASE_THROW_TIME;
  const bareShare = Math.min(1, (1 / cooldown) / bareTrapsPerSecond);
  const share = Math.min(1, usesPerSecond / trapsPerSecond);
  return share / bareShare;
}

// The lines that change how traps are thrown: their number, limit, throwing speed (only when it names traps) and the
// cooldown's recovery (any line that reaches the skill: "increased Cooldown Recovery Rate" is every skill's).
function isTrapLine(effect) {
  if (effect.stat === 'additionalTraps' || (effect.kind === 'limit' && effect.stat === 'traps')) {
    return true;
  }
  if (effect.stat === 'cooldown') {
    return true;
  }
  if (effect.stat !== 'speed') {
    return false;
  }
  for (const tag of effect.tags || []) {
    if (tag === 'trap' || tag.split('|').includes('trap')) {
      return true;
    }
  }
  return false;
}

// Totems: one by default, a limit shared by every skill, and each "+N to maximum number of Summoned Totems" line
// adds to it (poewiki's Totem page). Multiple Totems' "Summon two Totems instead of one" places two at once: it
// doesn't raise the limit (its own "+2" does), so it only means fewer placements. "You cannot have more than 2
// Summoned Totems of the same type" (Cadigan's Authority) caps the main skill's. MAX_TOTEMS bounds the rest.
// count is null for a build that places no totems; a totem build's may reach 0 (Runebinder's -1 alone), and then
// it deals nothing.
function totemsOf(build, context) {
  if (!context.tags.has('totem')) {
    return { count: null, perPlacement: 1 };
  }
  let count = 1;
  let cap = MAX_TOTEMS;
  let perPlacement = 1;
  for (const piece of piecesOf(build)) {
    for (const effect of piece.effects) {
      const weight = effectWeight(effect, context, NO_CRIT_BRANCH);
      if (weight === 0) {
        continue;
      }
      if (effect.kind === 'limit' && effect.stat === 'totems') {
        count += (effect.value || 0) * weight;
      } else if (effect.kind === 'limit' && effect.stat === 'totemCap') {
        cap = Math.min(cap, effect.value || 1);
      } else if (effect.kind === 'flag' && effect.stat === 'extraTotem') {
        perPlacement = 2;
      }
    }
  }
  return { count: Math.max(0, Math.min(cap, count)), perPlacement };
}

// How many copies of the skill deal its damage at each use: the totems out, the mines of one throw, else 1 (the
// character). A mine that places a totem (Blastchain on a ballista) deals its damage through the totems.
function proxyDamageTimes(context) {
  if (context.proxies.totems !== null) {
    return context.proxies.totems;
  }
  if (context.proxies.mines !== null) {
    return context.proxies.mines.perThrow;
  }
  // A trap build's traps of one throw, as far as its cooldown lets them through (trapsOf). A damage over time of the
  // skill's own (Fire Trap's burning ground, Siphoning Trap's chill) doesn't stack from one trap to the next, as the
  // speed factor doesn't count its rate either: more traps don't deal more of it.
  if (context.proxies.traps !== null && context.isDamageOverTime && !context.ailment) {
    return 1;
  }
  if (context.proxies.traps !== null) {
    return context.proxies.traps.perThrow * context.proxies.traps.cooldownShare;
  }
  return 1;
}

// A mine build's speed factor, in place of attack or cast speed (which don't reach mines): a throw counts as one use
// of the skill at its own rate, made faster by mine throwing speed and slower by the extra mines' throw time. The
// game's 0.3 second throw is faster than most casts and attacks, but the offence index's speeds run below a real
// character's (about 1.9 bow attacks a second against 4 to 6), so measured against them the throw's own pace made
// mines win far beyond their play: Locus Mine Lightning Arrow scored 6.6 times its best plan without mines, Tornado
// Shot 11.7 (2026-12-01). On the cast's scale those are 1.0 and 1.9, and spells keep their self-cast plans either
// way. null for a build that throws no mines, or whose mines place totems (the totems' speed is the character's).
// Traps are thrown the same way (trapsOf), on the same scale.
function throwSpeedFactor(build, context) {
  if (throwsMines(context)) {
    return context.proxies.mines.throwSpeed;
  }
  if (throwsTraps(context)) {
    return context.proxies.traps.throwSpeed;
  }
  return null;
}

// Whether the skill's damage comes from mines the character throws (not from totems a mine places).
function throwsMines(context) {
  return context.proxies.mines !== null && context.proxies.totems === null;
}

// Whether the skill's damage comes from traps the character throws.
function throwsTraps(context) {
  return context.proxies.traps !== null;
}

// Whether the character throws the skill (mines or traps) instead of casting or attacking with it: then attack and
// cast speed, the weapon's own speed and dual wielding's don't reach it.
function throwsSkill(context) {
  return throwsMines(context) || throwsTraps(context);
}

// The build's chance to impale with its hits (0 to 1): the "chance to Impale" lines of its pieces that reach it,
// added up. Their "on Hit" reads as a condition, but a hit is what they need, so it holds.
function impaleChanceOf(impaleLines, context) {
  let chance = 0;
  for (const effect of impaleLines) {
    if (effectCoverage(effect, context) > 0) {
      chance += effect.value || 0;
    }
  }
  return Math.min(100, chance) / 100;
}

// The Rage a build keeps up in a fight (RAGE_ASSUMED, after "increased Rage Effect"), or 0 without a Rage source
// that reaches its skill. Only attacks gain from it, and not minions (Rage is the player's).
function rageOf(rageLines, context) {
  if (context.isMinion || !context.types.has('Attack')) {
    return 0;
  }
  let hasSource = false;
  let rageEffect = 0;
  for (const effect of rageLines) {
    if (effect.kind === 'flag' && effect.stat === 'rageSource' && effectCoverage(effect, context) > 0) {
      hasSource = true;
    }
    if (effect.kind === 'increased' && effect.stat === 'effect:rage' && appliesToSubject(effect, context.isMinion, context.tags)) {
      const uptime = effect.condition ? conditionUptime(effect.condition, context, { crit: false, critChance: 0 }) : 1;
      rageEffect += (effect.value || 0) * uptime;
    }
  }
  if (!hasSource) {
    return 0;
  }
  return Math.min(MAX_RAGE, RAGE_ASSUMED) * (1 + rageEffect / 100);
}

function addTypeTags(types, tags) {
  const typeTags = {
    Attack: 'attack', Spell: 'spell', Projectile: 'projectile', Area: 'area', SummonsTotem: 'totem', Trapped: 'trap',
    RemoteMined: 'mine', Brand: 'brand', Channel: 'channel', Slam: 'slam', Melee: 'melee', Strike: 'strike',
    Chains: 'chain', CreatesMinion: 'minion', Orb: 'orb', Retaliation: 'retaliation',
  };
  for (const [type, tag] of Object.entries(typeTags)) {
    if (types.has(type)) {
      tags.add(tag);
    }
  }
}

// The armour pieces the build can leave without gems ("if you have an Equipped Helmet with no Socketed Gems",
// condition gemless:<slot>): one with no sockets (Kaom's Heart), or one whose sockets the build's gems don't need. The
// sockets left over after the main skill's links, the buffs and the utility gems are given to the pieces in the order
// their Precursor's Release line is worth most (body armour: no elemental ailments; gloves: no extra crit damage;
// helmet: no stun; boots: action speed), never the piece holding the main skill's links (the one with the most
// sockets). A piece only half emptied still has gems, so each takes all its sockets from what is left.
const GEMLESS_PREFIX = 'gemless:';
const GEMLESS_SLOT_ORDER = ['body', 'gloves', 'helmet', 'boots'];

function gemlessSlotsOf(build) {
  const sockets = socketsOf(build);
  let total = 0;
  for (const count of Object.values(sockets)) {
    total += count;
  }
  const linkSlot = mainSkillLinkSlot(build);
  const mainSkillGems = build.skill.grantedBy ? build.skill.setupGems || 0 : 1;
  const used = mainSkillGems + linkedSupports(build).length + UTILITY_GEMS + buffSocketsUsed(build);
  let spare = total - used;
  const gemless = new Set();
  for (const slot of GEMLESS_SLOT_ORDER) {
    const count = sockets[slot] || 0;
    if (count === 0) {
      gemless.add(slot);
      continue;
    }
    if (slot !== linkSlot && count <= spare) {
      gemless.add(slot);
      spare -= count;
    }
  }
  return gemless;
}

// The build's sockets by slot: the usual count, or a unique's own. Rings add theirs to the usual none. Remembered per
// build while its weapon and pieces are the same: the link counting asks for them several times an evaluation.
const socketsByBuild = new WeakMap();
function socketsOf(build) {
  const known = socketsByBuild.get(build);
  if (known && known.weapon === build.weapon && known.uniques === build.uniques && known.notables === build.notables
    && known.keystones === build.keystones && known.tree === build.tree) {
    return known.sockets;
  }
  const sockets = workOutSockets(build);
  socketsByBuild.set(build, { weapon: build.weapon, uniques: build.uniques, notables: build.notables, keystones: build.keystones,
    tree: build.tree, sockets });
  return sockets;
}

function workOutSockets(build) {
  const twoHanded = isTwoHandedWeapon(build.weapon) || build.uniques.some(unique => unique.twoHanded);
  const sockets = { ...SLOT_SOCKETS };
  if (twoHanded) {
    sockets.weapon = TWO_HANDED_SOCKETS;
    sockets.offhand = 0;
  }
  let ringSockets = 0;
  for (const unique of build.uniques) {
    if (unique.sockets === undefined) {
      continue;
    }
    if (unique.slot === 'ring') {
      ringSockets += unique.sockets;
    } else if (unique.slot in sockets) {
      sockets[unique.slot] = unique.sockets;
    }
  }
  sockets.ring = ringSockets;
  // A slot the build can't wear (The Bringer of Rain's body armour, Dance with Death's helmet) has no sockets: until
  // 2026-12-06 a Bringer of Rain build still linked its skill in a six-link body armour.
  for (const slot of forbiddenSlots(build)) {
    sockets[slot] = 0;
  }
  // Oath of the Maji: gloves and boots kept without gems.
  for (const notable of build.notables || []) {
    for (const effect of notable.effects) {
      if (effect.kind === 'flag' && effect.stat === 'gemlessGloves') {
        sockets.gloves = 0;
      } else if (effect.kind === 'flag' && effect.stat === 'gemlessBoots') {
        sockets.boots = 0;
      }
    }
  }
  return sockets;
}

// How many socketed supports the main skill can have: five in a six-link (body armour or two-handed weapon), else one
// fewer than the most sockets any slot has (a four-link in helmet, gloves or boots: three). With a link slot
// (linkSlotOf: the gear solver put the links in gloves, a helmet, boots or a one-handed weapon) one fewer than that
// slot's sockets, and a one-handed weapon's link takes The Squire's sockets too (its supports also support the main
// hand's skill): two in the weapon and three in the shield, five.
function linkLimitOf(build) {
  const sockets = socketsOf(build);
  const linkSlot = build.skill.grantedBy ? null : linkSlotOf(build);
  if (linkSlot === null) {
    let most = 0;
    for (const count of Object.values(sockets)) {
      most = Math.max(most, count);
    }
    return Math.max(0, Math.min(MAX_SUPPORTS, most - 1));
  }
  let linked = (sockets[linkSlot] || 0) - 1;
  if (linkSlot === 'weapon' && wearsMainHandSupporter(build)) {
    linked += sockets.offhand || 0;
  }
  return Math.max(0, Math.min(MAX_SUPPORTS, linked));
}

function wearsMainHandSupporter(build) {
  return build.uniques.some(unique => unique.slot === 'offhand' && unique.effects.some(effect => effect.kind === 'flag'
    && effect.stat === MAIN_HAND_SUPPORTER_FLAG));
}

// The slot holding the main skill's links: the link slot, else the two-handed weapon, else the slot with the most
// sockets (the body armour's six-link; a helmet beside Kaom's Heart).
function mainSkillLinkSlot(build) {
  const linkSlot = linkSlotOf(build);
  if (linkSlot !== null) {
    return linkSlot;
  }
  const sockets = socketsOf(build);
  let mostSlot = null;
  for (const [slot, count] of Object.entries(sockets)) {
    if (mostSlot === null || count > sockets[mostSlot]) {
      mostSlot = slot;
    }
  }
  return mostSlot;
}

// The socketed supports that are linked to the main skill: the first ones chosen (the best), as many as its links
// hold. A Kaom's Heart on a one-handed build leaves a four-link, so only three of five chosen supports count. A
// support the link item already gives (itemSupportsOf) frees its socket for the next one: the chosen supports past
// the links, then the reserve (supportReserve, withSupportReserve).
export function linkedSupports(build) {
  const limit = linkLimitOf(build);
  const socketed = build.supports.length > limit ? build.supports.slice(0, limit) : build.supports;
  const fromItems = itemSupportsOf(build);
  if (fromItems.length === 0) {
    return socketed;
  }
  const taken = new Set(fromItems.map(entry => baseSupportName(entry.support.name)));
  const kept = socketed.filter(entry => !taken.has(baseSupportName(entry.support.name)));
  if (kept.length === socketed.length) {
    return socketed;
  }
  for (const entry of kept) {
    taken.add(baseSupportName(entry.support.name));
  }
  for (const entry of [...build.supports.slice(limit), ...(build.supportReserve || [])]) {
    if (kept.length >= socketed.length) {
      break;
    }
    const name = baseSupportName(entry.support.name);
    if (!taken.has(name)) {
      kept.push(entry);
      taken.add(name);
    }
  }
  return kept;
}

// Every support of the main skill: the socketed ones and those its link item gives.
// imbuedSupports: a pasted build's imbued supports (public/pobdps.js), which take no socket.
export function mainSkillSupports(build) {
  const fromItems = itemSupportsOf(build);
  const imbued = build.imbuedSupports || [];
  if (fromItems.length === 0 && imbued.length === 0) {
    return linkedSupports(build);
  }
  return [...linkedSupports(build), ...fromItems, ...imbued];
}

// ---------- supports from the link item (multi-link rares, 2026-12-06) ----------
// "Socketed Gems are Supported by Level 18 Faster Attacks" on the item holding the main skill's links: a rare's
// influenced mod (public/buildgear.js lets the line through from the link item only) or a unique's own line (The
// Bringer of Rain's three, Kalisa's Grace's Faster Casting) when that unique holds the links. Each counts as the
// support gem it names, at its level (supportAtItemLevel), when it supports the skill as a gem would. A support that
// would change how the skill is used (Spell Totem, Trap, a trigger) counts only when the skill already has what it adds:
// the plan decides the archetype, the gear doesn't (a totem build's Spell Totem boots free a socket). The same support
// twice counts once, at the higher level. A skill a unique grants sits in that unique: none.
// The support gems by the name a supported-by line gives them, lower case without " Support" (itemSupportGemOf).
let itemSupportGemsByName = new Map();
// A support from an item takes that level's values where the data has them per level (supportAtLevel); one without
// them, below level 20, loses this share of its numbers a level: our estimate (Faster Attacks gives 44% at 20 and
// about 40% at 16). Never above 20's, never under half.
const ITEM_SUPPORT_FULL_LEVEL = 20;
const ITEM_SUPPORT_LOSS_PER_LEVEL = 0.025;
const ITEM_SUPPORT_LEAST_SHARE = 0.5;

// The support gems a supported-by line can name ("Faster Attacks", or "Trap And Mine Damage" for "Trap and Mine Damage
// Support"), set with the index like knownBuffNames.
function indexItemSupportGems(supports) {
  itemSupportGemsByName = new Map();
  for (const support of supports) {
    if (!support.awakened) {
      itemSupportGemsByName.set(itemSupportKey(support.name), support);
    }
  }
}

function itemSupportKey(name) {
  return name.replace(/ Support$/, '').toLowerCase();
}

// The support gem a supported-by line names, or null when no gem has that name.
function itemSupportGemOf(effect) {
  if (effect.kind !== 'socketedSupport' || typeof effect.stat !== 'string') {
    return null;
  }
  return itemSupportGemsByName.get(itemSupportKey(effect.stat)) || null;
}

const scaledItemSupports = new WeakMap();
function supportAtItemLevel(support, level) {
  if (hasValuesByLevel(support)) {
    return supportAtLevel(support, level);
  }
  const share = Math.max(ITEM_SUPPORT_LEAST_SHARE,
    Math.min(1, 1 - ITEM_SUPPORT_LOSS_PER_LEVEL * (ITEM_SUPPORT_FULL_LEVEL - level)));
  if (share === 1) {
    return support;
  }
  if (!scaledItemSupports.has(support)) {
    scaledItemSupports.set(support, new Map());
  }
  const byShare = scaledItemSupports.get(support);
  if (!byShare.has(share)) {
    byShare.set(share, { ...support, effects: scaledEffects(support.effects, share) });
  }
  return byShare.get(share);
}

// The skill types that change how a skill is used (a totem, trap or mine, an aura like Blasphemy's, a skill that
// makes minions): an item's support that adds one of them supports the skill only when it is already used that way,
// since a supported-by line can't be taken out. Other added types (Multistrike's NeverExertable, Close Combat's
// Buff) are no reason to refuse it: until 2026-12-11 every added type had to be there already, so an item's
// Multistrike counted only when a Multistrike gem was socketed too (the self test).
const ITEM_SUPPORT_DELIVERY_TYPES = ['SummonsTotem', 'Trapped', 'RemoteMined', 'HasReservation', 'Aura', 'CreatesMinion'];

// Whether a support from the link item works on this skill: 'skill', 'minion' or null (as supportFits), given the
// skill's types with its socketed supports.
function itemSupportFit(build, support, types, minionTypes) {
  if (support.trigger || hasSkippedFlag(support)) {
    return null;
  }
  if (support.weapons.length > 0 && !support.weapons.includes(weaponFamilyOf(heldWeaponOf(build)))) {
    return null;
  }
  for (const added of support.added || []) {
    if (ITEM_SUPPORT_DELIVERY_TYPES.includes(added) && !types.has(added)) {
      return null;
    }
  }
  return supportFits(support, types, minionTypes, true);
}

function socketedSupportTypes(build) {
  const limit = linkLimitOf(build);
  const socketed = build.supports.length > limit ? build.supports.slice(0, limit) : build.supports;
  return typesWithSupports(build.skill, socketed.map(entry => entry.support));
}

// For the gear solver: whether a supported-by line could support this build's skill from its link item.
function itemSupportFilterFor(build) {
  if (build.skill.grantedBy) {
    return () => false;
  }
  const types = socketedSupportTypes(build);
  const minionTypes = minionTypesOf(build);
  return effect => {
    const support = itemSupportGemOf(effect);
    return Boolean(support) && itemSupportFit(build, support, types, minionTypes) !== null;
  };
}

// The supports the link item gives the main skill, as support entries (fromItem, level), remembered per build while
// what decides them is the same.
const itemSupportsByBuild = new WeakMap();
function itemSupportsOf(build) {
  const known = itemSupportsByBuild.get(build);
  if (known && known.gear === build.gear && known.uniques === build.uniques && known.supports === build.supports
    && known.skill === build.skill && known.weapon === build.weapon && known.tree === build.tree
    && known.keystones === build.keystones && known.notables === build.notables) {
    return known.entries;
  }
  const entries = workOutItemSupports(build);
  itemSupportsByBuild.set(build, { gear: build.gear, uniques: build.uniques, supports: build.supports, skill: build.skill,
    weapon: build.weapon, tree: build.tree, keystones: build.keystones, notables: build.notables, entries });
  return entries;
}

// The supported-by lines among a list of lines, remembered per list (the worn gear's lines are one list per gear set).
const supportLinesByEffects = new WeakMap();
function supportLinesOf(effects) {
  let lines = supportLinesByEffects.get(effects);
  if (lines === undefined) {
    lines = effects.filter(effect => effect.kind === 'socketedSupport');
    supportLinesByEffects.set(effects, lines);
  }
  return lines;
}

function workOutItemSupports(build) {
  if (build.skill.grantedBy) {
    return [];
  }
  const lines = [...supportLinesOf(wornGearEffects(build))];
  let uniqueSlot = null;
  for (const unique of build.uniques) {
    if (supportLinesOf(unique.effects).length === 0) {
      continue;
    }
    if (uniqueSlot === null) {
      uniqueSlot = mainSkillLinkSlot(build);
    }
    if (unique.slot === uniqueSlot) {
      for (const effect of unique.effects) {
        if (effect.kind === 'socketedSupport') {
          lines.push(effect);
        }
      }
    }
  }
  if (lines.length === 0) {
    return [];
  }
  const types = socketedSupportTypes(build);
  const minionTypes = minionTypesOf(build);
  const byName = new Map();
  for (const line of lines) {
    const support = itemSupportGemOf(line);
    if (!support) {
      continue;
    }
    const via = itemSupportFit(build, support, types, minionTypes);
    if (via === null) {
      continue;
    }
    const name = baseSupportName(support.name);
    const level = line.value || 0;
    const held = byName.get(name);
    if (!held || level > held.level) {
      byName.set(name, { support, via, level });
    }
  }
  const entries = [];
  for (const { support, via, level } of byName.values()) {
    entries.push({ ...supportEntry({ support: supportAtItemLevel(support, level), via }), fromItem: true, level });
  }
  return entries;
}

// Sockets left for buffs: all of them, less the main skill's links and the utility gems. A skill a unique grants
// takes no socket of its own, but its set-up gems do (Soulwrest: a gem that makes corpses and one that consumes them).
function socketsForBuffs(build) {
  let total = 0;
  for (const count of Object.values(socketsOf(build))) {
    total += count;
  }
  const mainSkillGems = build.skill.grantedBy ? build.skill.setupGems || 0 : 1;
  return total - (mainSkillGems + linkedSupports(build).length) - UTILITY_GEMS;
}

// The build evaluateBuild is working on and its pieces, collected once per evaluation: about a dozen of its parts
// each read every piece, and collecting them (the gear's lines, the buffs' and flasks' scaling) took over a third of
// the generator's time (profiled 2026-11-30). Only the build object evaluateBuild was given is served from it; a build
// isn't changed while it is evaluated, so the pieces are the same each time. Its attribute supply (attributeSupplyOf),
// which the accuracy, the mana, the requirements and the "per attribute" lines each read, is kept the same way.
let piecesInEvaluation = null;

// Every piece of the build that carries effects: the skill itself, supports, notables, keystones, uniques.
function piecesOf(build) {
  if (piecesInEvaluation !== null && piecesInEvaluation.build === build) {
    if (piecesInEvaluation.pieces === null) {
      piecesInEvaluation.pieces = collectPieces(build);
    }
    return piecesInEvaluation.pieces;
  }
  return collectPieces(build);
}

// ---------- lines scaled by the effect of what they describe ----------
// A line marked scaledBy (scripts/mechanics_statements.py, scaled_by) is the size of a buff or debuff that other
// lines raise: "20% increased Effect of Withered" scales every Withered line, "100% increased Elusive Effect" the
// Elusive ones, "150% increased Effect of Auras from Mines" the "Each Mine applies" ones. The increases were read
// into stats nothing used until 2026-12-04. Only lines of your own without a condition raise them.
const SCALED_FAMILIES = new Set(['withered', 'elusive', 'aurasFromMines', 'tailwind', 'scorch', 'arcticArmourBuff', 'shrineBuffs']);
const scaledLinesByEffects = new WeakMap();

function hasScaledLines(effects) {
  let known = scaledLinesByEffects.get(effects);
  if (known === undefined) {
    known = effects.some(effect => effect.scaledBy);
    scaledLinesByEffects.set(effects, known);
  }
  return known;
}

function familyIncreasesOf(pieces) {
  const increases = {};
  for (const piece of pieces) {
    for (const effect of piece.effects) {
      // "per Gale Force" and other stacks count STACKS_ASSUMED of them, as conditionUptime does.
      const stacked = effect.condition === 'perStack';
      if (effect.kind !== 'increased' || (effect.condition && !stacked) || (effect.subject || 'self') !== 'self' || !effect.stat.startsWith('effect:')) {
        continue;
      }
      const family = effect.stat.slice('effect:'.length);
      if (SCALED_FAMILIES.has(family)) {
        increases[family] = (increases[family] || 0) + (effect.value || 0) * (stacked ? STACKS_ASSUMED : 1);
      }
    }
  }
  return increases;
}

function withFamilyScales(pieces) {
  if (!pieces.some(piece => hasScaledLines(piece.effects))) {
    return pieces;
  }
  const increases = familyIncreasesOf(pieces);
  if (Object.keys(increases).length === 0) {
    return pieces;
  }
  const scaledPieces = [];
  for (const piece of pieces) {
    if (!hasScaledLines(piece.effects)) {
      scaledPieces.push(piece);
      continue;
    }
    const effects = [];
    for (const effect of piece.effects) {
      const increase = effect.scaledBy ? increases[effect.scaledBy] || 0 : 0;
      if (increase === 0 || typeof effect.value !== 'number') {
        effects.push(effect);
        continue;
      }
      const factor = Math.max(0, 1 + increase / 100);
      const scaledEffect = { ...effect, value: effect.value * factor };
      if (typeof effect.cap === 'number') {
        scaledEffect.cap = effect.cap * factor;
      }
      effects.push(scaledEffect);
    }
    scaledPieces.push({ ...piece, effects });
  }
  return scaledPieces;
}

// The small ascendancy passives a build allocates on the way to its ascendancy notables ("Critical Strike Chance and
// Multiplier", Juggernaut's armour), by node id: the nodes a pasted build allocated (build.ascendancyNodeIds, from
// public/pobdps.js), else the shortest way from the ascendancy's start to each notable, as the export allocates them
// (ascendancyNodeIdsOf). Until 2026-12-10 only the Path of Building view counted them, so our own builds read back
// with more armour or evasion than the generator gave them (the self test, scripts/self_test_builds.mjs).
const ascendancySmallPassivesRemembered = new WeakMap();
function ascendancySmallPassiveEffects(build) {
  const ascendancy = build.ascendancy;
  const smallPassives = ascendancy && ascendancy.smallPassives;
  if (!smallPassives || Object.keys(smallPassives).length === 0) {
    return [];
  }
  const graph = ascendancy.pathGraph || null;
  let ids = build.ascendancyNodeIds || null;
  if (ids === null) {
    const entry = graph && graph.ascendancies ? graph.ascendancies[ascendancy.name] : null;
    if (!entry) {
      return [];
    }
    const names = build.notables.filter(notable => !notable.bloodline && ascendancy.notables.includes(notable))
      .map(notable => notable.name);
    if (!ascendancySmallPassivesRemembered.has(graph)) {
      ascendancySmallPassivesRemembered.set(graph, new Map());
    }
    const remembered = ascendancySmallPassivesRemembered.get(graph);
    const key = ascendancy.name + '|' + names.join('|');
    if (!remembered.has(key)) {
      remembered.set(key, ascendancyNodeIdsOf(graph, entry.key, names).ids);
    }
    ids = remembered.get(key);
  }
  const effects = [];
  for (const id of ids) {
    if (smallPassives[id]) {
      effects.push(...smallPassives[id]);
      continue;
    }
    // A notable the way passes through is allocated too (a Pathfinder's way to Master Toxicist takes Nature's
    // Adrenaline): its lines count, unless it is one of the build's notables already.
    const node = graph && graph.nodes ? graph.nodes[id] : null;
    const passed = node ? ascendancy.notables.find(notable => notable.name === node[1]) : null;
    if (passed && !build.notables.includes(passed)) {
      effects.push(...passed.effects);
    }
  }
  return effects;
}

function collectPieces(build) {
  const pieces = [{ kind: 'skill', name: build.skill.name, effects: build.skill.effects, via: 'skill' }];
  for (const entry of mainSkillSupports(build)) {
    pieces.push({ kind: 'support', name: entry.support.name, effects: entry.support.effects, via: entry.via, entry });
  }
  for (const notable of build.notables) {
    pieces.push({ kind: 'notable', name: notable.name, effects: notable.effects, via: 'self' });
  }
  const smallPassives = ascendancySmallPassiveEffects(build);
  if (smallPassives.length > 0) {
    pieces.push({ kind: 'notable', name: build.ascendancy.name + '\'s small passives', effects: smallPassives, via: 'self' });
  }
  for (const keystone of build.keystones) {
    pieces.push({ kind: 'keystone', name: keystone.name, effects: keystone.effects, via: 'self' });
  }
  for (const runegraft of build.runegrafts || []) {
    pieces.push({ kind: 'runegraft', name: runegraft.name, effects: runegraft.effects, via: 'self' });
  }
  if (build.anointment && !(build.tree?.notables || []).includes(build.anointment.name)) {
    pieces.push({ kind: 'anointment', name: build.anointment.name, effects: build.anointment.effects, via: 'self' });
  }
  const skillInUniqueSockets = Boolean(build.skill.grantedBy);
  // A body armour's or two-handed weapon's "Socketed Gems ..." lines reach the main skill only while it is linked
  // there: not once the links are in gloves or a one-handed weapon (multi-link rares).
  const linkSlot = linkSlotOf(build);
  for (const unique of build.uniques) {
    let effects = unique.effects;
    if (skillInUniqueSockets && !isGrantingUnique(build, unique) && unique.effectsBesideWeaponSkill) {
      effects = unique.effectsBesideWeaponSkill;
    } else if (linkSlot !== null && unique.slot !== linkSlot && unique.effectsBesideWeaponSkill) {
      effects = unique.effectsBesideWeaponSkill;
    }
    pieces.push({ kind: 'unique', name: unique.name, effects, via: 'self', abyssalSockets: unique.abyssalSockets || 0, slot: unique.slot });
  }
  // With solved gear the fixed gear figures are off and each item brings its own defences: a unique armour piece its
  // base's, with its own local lines (uniqueDefenceEffectsOf). Without solved gear the fixed figures stand in for
  // every slot, the unique's too.
  if (build.gear) {
    for (const unique of build.uniques) {
      // A pasted unique with its own quality (defenceQuality, public/pobdps.js) has its base's defences worked out again.
      const ownDefences = unique.defenceQuality === undefined ? unique.ownDefences : uniqueDefenceEffectsOf(unique);
      if (ownDefences && ownDefences.length > 0) {
        pieces.push({ kind: 'uniqueDefences', name: unique.name + ' (its base)', effects: ownDefences, via: 'self' });
      }
    }
  }
  const reflectedRing = reflectedRingPieceOf(build);
  if (reflectedRing !== null) {
    pieces.push(reflectedRing);
  }
  // The abyss jewels in the worn uniques' abyssal sockets (withAbyssJewels); a jewel whose unique was taken off goes
  // with it.
  for (const jewel of build.abyssJewels || []) {
    if (build.uniques.some(unique => unique.name === jewel.unique)) {
      pieces.push({ kind: 'abyssJewel', name: jewel.name, effects: jewel.effects, via: 'self' });
    }
  }
  const buffTerms = (build.buffs || []).length ? buffEffectTermsOf(build) : null;
  let heraldsCounted = 0;
  for (const buff of build.buffs || []) {
    const scale = buffTerms ? buffEffectScale(buff, buffTerms) : 1;
    if (scale === 0) {
      continue; // a disabled aura (Lone Messenger) gives nothing, flags included
    }
    if (buff.kind === 'herald') {
      heraldsCounted += 1;
      if (buffTerms && buffTerms.oneHerald && heraldsCounted > 1) {
        continue;
      }
    }
    let fullScale = scale * triggeredCurseScale(build, buff);
    if (buff.kind === 'herald' && buffTerms && buffTerms.heraldMorePerReserved > 0 && !buff.reservesLife) {
      // The herald's reservation at the assumed efficiency (reservationScaleFor reads these very pieces).
      const reservedPercent = (buff.reservation || 0) * 100 / (100 + RESERVATION_EFFICIENCY_ASSUMED);
      fullScale *= 1 + buffTerms.heraldMorePerReserved * reservedPercent / 100;
    }
    let effects = fullScale === 1 ? buff.effects : scaledEffects(buff.effects, fullScale);
    if (buff.kind === 'aura' && buffTerms && buffTerms.auraOnEnemies !== 0) {
      effects = withEnemyLinesScaled(effects, 1 + buffTerms.auraOnEnemies / 100);
    }
    pieces.push({ kind: buff.kind, name: buff.name, effects, via: 'self' });
  }
  if (build.tree) {
    pieces.push({ kind: 'tree', name: 'Passive tree', effects: build.tree.effects, via: 'self' });
  }
  // What the Frenzy and Power Charges themselves give, per charge the build keeps (CHARGE_BONUS_EFFECTS).
  pieces.push({ kind: 'charges', name: 'Frenzy and Power Charges', effects: CHARGE_BONUS_EFFECTS, via: 'self' });
  // Magebane: "Dexterity provides no inherent bonus to Evasion Rating" (2026-12-05).
  const noDexterityEvasion = pieces.some(piece => hasFlagEffect(piece, 'noDexterityEvasion'));
  pieces.push({ kind: 'attributes', name: 'Attributes', via: 'self',
    effects: noDexterityEvasion ? ATTRIBUTE_BONUS_EFFECTS_WITHOUT_DEXTERITY_EVASION : ATTRIBUTE_BONUS_EFFECTS });
  const treachery = treacheryPieceOf(build, pieces);
  if (treachery) {
    pieces.push(treachery);
  }
  if (build.gear) {
    pieces.push({ kind: 'gear', name: 'Rare gear', effects: wornGearEffects(build), via: 'self' });
  }
  const uniqueFlasks = build.uniques.filter(unique => unique.flask);
  // "Utility Flasks are Disabled" (a bloodline, 2026-12-04): none of the build's utility flasks gives anything.
  const utilityFlasksDisabled = pieces.some(piece => hasFlagEffect(piece, 'noUtilityFlasks'));
  if (!utilityFlasksDisabled && ((build.flasks || []).length || uniqueFlasks.length)) {
    const terms = flaskTermsOf(pieces);
    // A crafted flask (public/buildflasks.js): its own lines change its uptime and effect, its "during Effect" lines
    // join its buff.
    // Mageblood: "Leftmost N Magic Utility Flasks constantly apply their Flask Effects to you" (2026-12-05): that many
    // of the planned flasks are always up.
    // Foulborn Mageblood: "Rightmost N ..." (2026-12-10): the last N planned flasks are always up instead.
    let constantFlasks = 0;
    let constantFlasksRightmost = 0;
    for (const piece of pieces) {
      for (const effect of piece.effects) {
        if (effect.stat === 'constantFlasks') {
          constantFlasks = Math.max(constantFlasks, effect.value || 0);
        } else if (effect.stat === 'constantFlasksRightmost') {
          constantFlasksRightmost = Math.max(constantFlasksRightmost, effect.value || 0);
        }
      }
    }
    const flaskCount = (build.flasks || []).length;
    let flaskPosition = 0;
    for (const flask of build.flasks || []) {
      const local = withPastedLocal(craftLocalOf(flask.craft), flask.pastedLocal);
      const alwaysUp = flaskPosition < constantFlasks || flaskPosition >= flaskCount - constantFlasksRightmost;
      const uptime = alwaysUp ? 1 : flaskUptime(flask, terms, local);
      flaskPosition += 1;
      // localEffect: a pasted flask's own "increased effect" lines (public/pobdps.js), beside a crafted one's.
      const scale = uptime * Math.max(0, 1 + (terms.effect + local.effect + (flask.localEffect || 0)) / 100);
      // pastedBuff: a pasted flask's own "during Effect" lines (public/pobdps.js), beside a crafted one's.
      let effects = flask.craft ? [...flask.effects, ...craftBuffOf(flask.craft)] : flask.effects;
      if (flask.pastedBuff && flask.pastedBuff.length > 0) {
        effects = [...effects, ...flask.pastedBuff];
      }
      pieces.push({ kind: 'flask', name: flask.name, effects: scaledEffects(effects, scale), via: 'self' });
    }
    // A unique utility flask's buff, for the share of a fight it is up: its own duration and charges per use
    // (scripts/build_mechanics.py, unique_flask_of) under the same flask terms as the utility flasks.
    for (const unique of uniqueFlasks) {
      const scale = flaskUptime(unique.flask, terms) * (1 + (terms.effect + (unique.localFlaskEffect || 0)) / 100);
      pieces.push({ kind: 'flask', name: unique.name, effects: flaskBuffEffects(unique.flask.effects, scale), via: 'self' });
    }
  }
  // Tinctures (a pasted build's, public/pobdps.js; the generator plans none): each one's lines, raised by its own
  // "increased effect", for the share of a fight it is kept up. Flask effect doesn't reach them, nor does "Utility
  // Flasks are Disabled".
  for (const tincture of build.tinctures || []) {
    const scale = TINCTURE_UPTIME * Math.max(0, 1 + (tincture.localEffect || 0) / 100);
    pieces.push({ kind: 'flask', name: tincture.name, effects: scaledEffects(tincture.effects, scale), via: 'self' });
  }
  return withFamilyScales(withGemLevels(build, pieces));
}

// A tincture is turned on and kept on until its mana burn stacks grow too costly, then cools down before the next
// use: our estimate is that it is up for 80% of a fight (roughNumbers: no measured sample).
const TINCTURE_UPTIME = 0.8;

// ---------- a unique armour piece's own defences ----------
// Its base type's armour, evasion and energy shield (baseDefences: poewiki's armours table) with its local lines
// (localDefences, both from scripts/build_mechanics.py) and the usual quality, as a rare's (armourPieceDefenceEffects):
// Doryani's Prototype, a Saint's Hauberk with 200% increased Armour and Energy Shield. null when the unique isn't armour.
// A pasted unique brings its own quality (defenceQuality, public/pobdps.js).
function uniqueDefenceEffectsOf(unique) {
  if (!unique.baseDefences) {
    return null;
  }
  return armourPieceDefenceEffects(unique.baseDefences, unique.localDefences || {}, unique.defenceQuality);
}

// ---------- Kalandra's Touch ----------
// "Reflects opposite Ring": Kalandra's Touch has the other ring's modifiers (flag reflectsOtherRing, scripts/
// mechanics_statements.py). The other ring is a unique (its effects as worn) or a rare (its affixes' effects); a
// second Kalandra's Touch reflects nothing. null when the build wears no Kalandra's Touch or no other ring.
function reflectedRingPieceOf(build) {
  const reflecting = build.uniques.find(unique => unique.slot === 'ring' && hasFlagEffect(unique, 'reflectsOtherRing'));
  if (!reflecting) {
    return null;
  }
  const otherUnique = build.uniques.find(unique => unique !== reflecting && unique.slot === 'ring' && !hasFlagEffect(unique, 'reflectsOtherRing'));
  if (otherUnique) {
    return { kind: 'unique', name: reflecting.name + ' (' + otherUnique.name + ')', effects: otherUnique.effects, via: 'self', slot: 'ring' };
  }
  const rareRing = build.gear ? wornGearItems(build).find(item => item.slot === 'ring') : null;
  if (rareRing) {
    return { kind: 'unique', name: reflecting.name + ' (the rare ring)', effects: itemEffects(rareRing), via: 'self', slot: 'ring' };
  }
  return null;
}

// ---------- gem levels ----------
// Every gem is at a level: the main skill at build.skill.gemLevel, a socketed support at entry.level, both at the gem's
// planned level when the build doesn't set one (20; a Greater gem's 3, an Awakened gem's 5: plannedLevel, the level
// whose values the data's effects hold). The link item's "+N to Level of Socketed Gems" and "of Socketed Support Gems"
// lines raise the supports socketed with the skill, and the red sockets' line ("Gems Socketed in Red Sockets have +2
// to Level") when the build's situation puts them there; the main skill also takes the lines that name it or its
// tags, and the supports' own "+N to Level of Supported Gems" (Empower: its level less one). A support from an item
// keeps its item's level; an imbued one is level 1 (both set as entry.level). Each gem's effects are then read at its
// level (effectsAtGemLevel: poewiki's values per level), so our builds and a pasted one go through the same steps.
// A gem at its planned level keeps its effects as they are.
function withGemLevels(build, pieces) {
  const supportEntries = pieces.filter(piece => piece.kind === 'support' && piece.entry).map(piece => piece.entry.support);
  const skillTags = skillTagsWithTypes(build, typesWithSupports(build.skill, supportEntries));
  const socketedLevels = socketedLevelsOf(build, pieces, skillTags);
  let supportedLevels = 0;
  const levelled = pieces.map(piece => {
    if (piece.kind !== 'support' || !piece.entry) {
      return piece;
    }
    const level = supportLevelOf(piece.entry, socketedLevels.support);
    const support = supportAtLevel(piece.entry.support, level);
    supportedLevels += supportedGemLevelsOf(support);
    if (support === piece.entry.support) {
      return piece;
    }
    return { ...piece, effects: support.effects };
  });
  // A skill a unique grants has the unique's level: it isn't a gem, so gem levels don't reach it.
  if (build.skill.grantedBy) {
    return levelled;
  }
  const ownLevel = build.skill.gemLevel ?? PLANNED_GEM_LEVEL;
  const skillLevel = ownLevel + socketedLevels.skill + namedSkillLevelsOf(build, pieces, skillTags) + supportedLevels;
  // The skill piece carries its level: offenceOf reads its levels from it (one count of the level lines, here).
  return levelled.map(piece => {
    if (piece.kind !== 'skill') {
      return piece;
    }
    const effects = skillLevel === PLANNED_GEM_LEVEL ? piece.effects : effectsAtGemLevel(piece.effects, skillLevel);
    return { ...piece, effects, gemLevel: skillLevel };
  });
}

// The main skill's levels against the 20 our data reads it at (withGemLevels: its own level and every level line
// that reaches it), for the damage per level; 0 for a skill a unique grants.
function skillLevelsAboveData(build) {
  const skillPiece = piecesOf(build).find(piece => piece.kind === 'skill');
  if (!skillPiece || skillPiece.gemLevel === undefined) {
    return 0;
  }
  return skillPiece.gemLevel - PLANNED_GEM_LEVEL;
}

function plannedLevelOf(support) {
  return support.plannedLevel || PLANNED_GEM_LEVEL;
}

function supportLevelOf(entry, socketedSupportLevels) {
  const ownLevel = entry.level ?? plannedLevelOf(entry.support);
  if (entry.fromItem || entry.imbued) {
    return ownLevel;
  }
  return ownLevel + socketedSupportLevels;
}

function hasValuesByLevel(support) {
  return support.effects.some(effect => effect.byLevel) || isEmpowerLike(support);
}

// Empower and Awakened Empower: "+N to Level of Supported Active Skill Gems", N being their level less one (poewiki's
// supported_active_skill_gem_level_+). A support's gem level line is always about the gem it supports.
function isEmpowerLike(support) {
  return support.effects.some(effect => effect.stat === 'gemLevel');
}

// The support's effects at a level, kept as they are at its planned level. Cached per support and level, so a build's
// pieces stay the same objects from one evaluation to the next.
const supportsByLevel = new WeakMap();

function supportAtLevel(support, level) {
  if (level === plannedLevelOf(support) || !hasValuesByLevel(support)) {
    return support;
  }
  if (!supportsByLevel.has(support)) {
    supportsByLevel.set(support, new Map());
  }
  const byLevel = supportsByLevel.get(support);
  if (!byLevel.has(level)) {
    let effects = effectsAtGemLevel(support.effects, level);
    if (isEmpowerLike(support)) {
      effects = effects.map(effect => (effect.stat === 'gemLevel' ? { ...effect, value: Math.max(0, level - 1) } : effect));
    }
    byLevel.set(level, { ...support, effects });
  }
  return byLevel.get(level);
}

function supportedGemLevelsOf(support) {
  let levels = 0;
  for (const effect of support.effects) {
    if (effect.stat === 'gemLevel') {
      levels += effect.value || 0;
    }
  }
  return levels;
}

// The link item's level lines for the gems socketed in it: { support: levels for socketed supports, skill: levels
// for the main skill }. Only the item holding the links counts (mainSkillLinkSlot): a helmet's "+2 to Level of
// Socketed Aura Gems" is for the auras socketed there. The rare gear's lines come from the link item already
// (public/buildgear.js). A line scoped to a kind of gem ("Socketed AoE Gems", or tags: "Socketed Aura Gems") reaches
// the main skill when it has that tag, and no support (support gems' tags aren't in our data); "Socketed Support
// Gems" reaches only the supports.
function socketedLevelsOf(build, pieces, skillTags) {
  const levels = { support: 0, skill: 0 };
  let linkSlot;
  for (const piece of pieces) {
    if (piece.kind !== 'unique' && piece.kind !== 'gear') {
      continue;
    }
    if (piece.kind === 'unique') {
      if (linkSlot === undefined) {
        linkSlot = mainSkillLinkSlot(build);
      }
      if (piece.slot !== linkSlot) {
        continue;
      }
    }
    for (const effect of piece.effects) {
      if (effect.stat !== 'gemLevel' || !effect.socketed || !socketedConditionHolds(build, effect)) {
        continue;
      }
      const value = effect.value || 0;
      const scopeTags = socketedScopeTagsOf(effect);
      if (scopeTags === null) {
        levels.support += value;
        levels.skill += value;
      } else if (scopeTags === 'support') {
        levels.support += value;
      } else if (scopeTags.length > 0 && scopeTags.every(tag => hasTag(skillTags, tag))) {
        levels.skill += value;
      }
    }
  }
  return levels;
}

// A socketed level line's scope: null for every gem, 'support' for support gems, else the tags a gem needs ([] when
// the scope is a kind of gem we have no tag for, which then reaches none).
function socketedScopeTagsOf(effect) {
  if (effect.skill === 'Socketed Support') {
    return 'support';
  }
  if (effect.skill) {
    const scope = /^Socketed (.+?)(?: Gems?)?$/i.exec(effect.skill);
    const tag = scope ? SOCKETED_SCOPE_TAGS[scope[1].toLowerCase()] : undefined;
    return tag === undefined ? [] : [tag];
  }
  if (effect.tags && effect.tags.length > 0) {
    return effect.tags;
  }
  return null;
}

// A socketed line's condition: only the red sockets' is known, from a pasted build's situation (socketSituationOf in
// public/pobdps.js); our own builds don't plan socket colours.
function socketedConditionHolds(build, effect) {
  if (!effect.condition) {
    return true;
  }
  if (effect.condition === 'socketedRed') {
    return Boolean(build.situation && build.situation.socketedRed >= 0.5);
  }
  return false;
}

// Lines that raise the main skill's level by name or by its tags ("+3 to Level of all Cyclone Gems", "+1 to Level of
// all Spell Skill Gems"), without a condition.
function namedSkillLevelsOf(build, pieces, skillTags) {
  let levels = 0;
  for (const piece of pieces) {
    if (piece.kind === 'skill' || piece.kind === 'support') {
      continue;
    }
    for (const effect of piece.effects) {
      if (effect.stat !== 'gemLevel' || effect.socketed || effect.condition || effect.subject === 'supported') {
        continue;
      }
      if (effect.skill) {
        if (namesSkill(effect.skill, build.skill.name)) {
          levels += effect.value || 0;
        }
        continue;
      }
      // "+1 to Level of all Skill Gems" has no tags and reaches every gem.
      const tags = effect.tags || [];
      if (tags.every(tag => hasTag(skillTags, tag))) {
        levels += effect.value || 0;
      }
    }
  }
  return levels;
}

// A unique flask's buff lines scaled by its uptime. A granted skill keeps its level (its value): only how often the
// buff is up changes, and a skill a third of the time is not a skill at a third of its level. Flags stay whole, as
// they did when these lines were read as a 'flask' condition.
function flaskBuffEffects(effects, scale) {
  const scaled = [];
  for (const effect of effects) {
    if (effect.kind === 'grants' || typeof effect.value !== 'number') {
      scaled.push(effect);
    } else {
      scaled.push({ ...effect, value: effect.value * scale });
    }
  }
  return scaled;
}

// ---------- auras that reach enemies (Runegraft of Treachery) ----------
// "Auras from your Skills which affect Allies also affect Enemies" (aurasAffectEnemies, 2026-12-01): the enemy gets
// your auras' lines too. Players take it for the runegraft's 15% reservation efficiency, beside auras whose lines
// matter little on an enemy; the engine counts what they give it, our estimate of how much each kind of line is worth
// to a boss:
// - its resistances: your hits penetrate that much less (an aura's "+N% to Fire Resistance");
// - its damage: "more" counts in full; "increased" and attack or cast speed at half, as they stack with the
//   monster's own increases; "gain N% of Physical as Extra" by the share of its hit that is physical; flat added
//   damage against REFERENCE_HIT. Together they are "more damage taken" for you;
// - armour, evasion, accuracy, critical strikes and the rest on the enemy aren't counted.
const TREACHERY_INCREASED_SHARE = 0.5;
const TREACHERY_SPEED_STATS = new Set(['attackSpeed', 'castSpeed', 'speed']);

function treacheryPieceOf(build, pieces) {
  if (!piecesHaveFlag(pieces, 'aurasAffectEnemies')) {
    return null;
  }
  const effects = [];
  let enemyDamagePercent = 0;
  for (const piece of pieces) {
    if (piece.kind !== 'aura') {
      continue;
    }
    for (const effect of piece.effects) {
      if ((effect.subject || 'self') !== 'self' || effect.condition) {
        continue;
      }
      if (effect.kind === 'resistance' && effect.stat === 'resistance') {
        effects.push({ kind: 'penetration', stat: 'resistance', tags: effect.tags || [], value: -effect.value, subject: 'self' });
        continue;
      }
      enemyDamagePercent += enemyDamageFrom(effect);
    }
  }
  if (enemyDamagePercent > 0) {
    effects.push({ kind: 'flat', stat: 'damageTakenLess', tags: [], value: -enemyDamagePercent, subject: 'self' });
  }
  if (effects.length === 0) {
    return null;
  }
  return { kind: 'treachery', name: 'Auras on enemies (Runegraft of Treachery)', effects, via: 'self' };
}

// How much more damage an enemy deals with one of your aura's lines (percent).
function enemyDamageFrom(effect) {
  if (typeof effect.value !== 'number') {
    return 0;
  }
  if (effect.stat === 'damage' && effect.kind === 'more') {
    return effect.value;
  }
  if (effect.stat === 'damage' && effect.kind === 'increased') {
    return effect.value * TREACHERY_INCREASED_SHARE;
  }
  if (effect.stat === 'damage' && effect.kind === 'extra') {
    const from = (effect.from || [])[0];
    return effect.value * (HIT_SHARES[from] ?? 0.5);
  }
  if (effect.stat === 'damage' && effect.kind === 'added') {
    return 100 * effect.value / REFERENCE_HIT;
  }
  if (TREACHERY_SPEED_STATS.has(effect.stat) && effect.kind === 'increased') {
    return effect.value * TREACHERY_INCREASED_SHARE;
  }
  return 0;
}

function piecesHaveFlag(pieces, flag) {
  for (const piece of pieces) {
    for (const effect of piece.effects || []) {
      if (effect.kind === 'flag' && effect.stat === flag) {
        return true;
      }
    }
  }
  return false;
}

// What the build's other pieces do to its auras, heralds and curses: "increased effect of Non-Curse Auras from your
// Skills", "Anger has 20% increased Aura Effect", "increased Effect of Herald Buffs on you", "increased Effect of your
// Curses". Each scales the lines of the buffs it names. Lines with a condition aren't counted (an aura's effect is
// steady or not worth planning around), nor support gem lines (the main skill's supports don't support auras).
const ALL_AURA_EFFECT_STATS = new Set(['effect:nonCurseAurasFromYourSkills', 'effect:aurasFromYourSkills']);

function buffEffectTermsOf(build) {
  const terms = { aura: 0, auraMore: 1, auraBySkill: new Map(), herald: 0, curse: 0, curseMore: 1, mark: 0, offering: 0, aurasDisabled: false,
    oneHerald: false, auraOnEnemies: 0, heraldMorePerReserved: 0 };
  const lists = [build.notables, build.keystones, build.uniques];
  if (build.tree) {
    lists.push([{ effects: build.tree.effects }]);
  }
  // The rare gear's lines too ("increased effect of Non-Curse Auras from your Skills" on an amulet, the eldritch
  // implicits' herald effect): left out until 2026-12-05, so the gear solver's aura and curse effect counted nothing.
  if (build.gear) {
    lists.push([{ effects: wornGearEffects(build) }]);
  }
  for (const list of lists) {
    for (const piece of list || []) {
      for (const effect of piece.effects) {
        addBuffEffectTerm(terms, effect);
      }
    }
  }
  return terms;
}

function addBuffEffectTerm(terms, effect) {
  // Lone Messenger: "Your Aura Skills are Disabled". The flag was read but nothing checked it, so a tree could take the
  // keystone and keep every aura.
  if (effect.kind === 'flag' && effect.stat === 'noAuras') {
    terms.aurasDisabled = true;
    return;
  }
  // "Herald Skills have 2% more Buff Effect for every 1% of Maximum Mana they Reserve" (a bloodline, 2026-12-04).
  if (effect.stat === 'heraldEffectPerReservedMana') {
    terms.heraldMorePerReserved += effect.value || 0;
    return;
  }
  // Lone Messenger: "You can only have one Herald" (a flag nothing used until 2026-12-04).
  if (effect.kind === 'flag' && effect.stat === 'oneHerald') {
    terms.oneHerald = true;
    return;
  }
  // "10% increased Effect of Non-Curse Auras from your Skills on Enemies" (Revelry; read, but used by nothing until
  // 2026-12-04): an aura's lines about enemies.
  if (effect.kind === 'increased' && effect.stat === 'effect:nonCurseAurasFromYourSkillsOnEnemies' && !effect.condition) {
    terms.auraOnEnemies += effect.value || 0;
    return;
  }
  if ((effect.subject || 'self') !== 'self' || effect.condition) {
    return;
  }
  // "20% less Effect of your Curses" (Hex Master): a multiplier of its own. It was read as a stat nothing used.
  if (effect.kind === 'more') {
    if (ALL_AURA_EFFECT_STATS.has(effect.stat) || (effect.stat === 'effect:aura' && !effect.skill)) {
      terms.auraMore *= 1 + (effect.value || 0) / 100;
    } else if (effect.stat === 'effect:curses') {
      terms.curseMore *= 1 + (effect.value || 0) / 100;
    }
    return;
  }
  if (effect.kind !== 'increased') {
    return;
  }
  const value = effect.value || 0;
  if (ALL_AURA_EFFECT_STATS.has(effect.stat) || (effect.stat === 'effect:aura' && !effect.skill)) {
    terms.aura += value;
  } else if (effect.stat === 'effect:aura') {
    terms.auraBySkill.set(effect.skill, (terms.auraBySkill.get(effect.skill) || 0) + value);
  } else if (effect.stat === 'effect:heraldBuffs') {
    terms.herald += value;
  } else if (effect.stat === 'effect:marks') {
    // "25% increased Effect of your Marks" (2026-12-04; read, but nothing used it): marks are curses, so a mark
    // takes the curse increases as well as these.
    terms.mark += value;
  } else if (effect.stat === 'effect:offerings') {
    // "20% increased effect of Offerings" (2026-12-04; read, but nothing used it).
    terms.offering += value;
  } else if (effect.stat === 'effect:curses') {
    terms.curse += value;
  }
}

function buffEffectScale(buff, terms) {
  let increased = 0;
  let more = 1;
  if (buff.kind === 'aura') {
    if (terms.aurasDisabled) {
      return 0;
    }
    increased = terms.aura + (terms.auraBySkill.get(buff.baseName || buff.name) || 0) + (buff.ownAuraEffect || 0);
    more = terms.auraMore;
  } else if (buff.kind === 'herald') {
    increased = terms.herald;
  } else if (buff.kind === 'curse') {
    increased = terms.curse + (buff.isMark ? terms.mark : 0);
    more = terms.curseMore;
  } else if (buff.kind === 'offering') {
    increased = terms.offering;
  }
  // A line naming this buff ("Herald of Ash has 20% increased Buff Effect", "Flesh Offering has 15% increased Effect",
  // the eldritch implicits; 2026-12-05): auras take theirs above.
  if (buff.kind !== 'aura') {
    increased += terms.auraBySkill.get(buff.baseName || buff.name) || 0;
  }
  return Math.max(0, 1 + increased / 100) * more;
}

// What the build's other pieces do to its flasks: duration, charges gained, effect.
function flaskTermsOf(pieces) {
  const terms = { duration: 0, charges: 0, chargesPerSecond: 0, effect: 0 };
  for (const piece of pieces) {
    for (const effect of piece.effects) {
      if ((effect.subject || 'self') !== 'self') {
        continue;
      }
      const value = effect.value || 0;
      if (effect.stat === 'flaskDuration' && effect.kind === 'increased') {
        terms.duration += value;
      } else if (effect.stat === 'flaskCharges' && effect.kind === 'increased') {
        terms.charges += value;
      } else if (effect.stat === 'flaskChargesPerSecond') {
        terms.chargesPerSecond += value;
      } else if (effect.stat === 'flaskEffect' && effect.kind === 'increased') {
        terms.effect += value;
      }
    }
  }
  return terms;
}

// The share of a fight a utility flask's buff is up. local: the flask's own crafted lines (craftLocalOf), which add
// to the build's increases: duration, charge recovery, and charges per use (a flask's own).
// A pasted flask's own duration and charge lines (pastedLocal, public/pobdps.js: "37% less Duration", "48% increased
// Charge Recovery") on top of a crafted one's.
function withPastedLocal(local, pasted) {
  if (!pasted) {
    return local;
  }
  return { ...local, duration: local.duration + (pasted.duration || 0), durationMore: local.durationMore * (pasted.durationMore || 1),
    chargeRecovery: local.chargeRecovery + (pasted.chargeRecovery || 0), chargesPerUse: local.chargesPerUse + (pasted.chargesPerUse || 0) };
}

function flaskUptime(flask, terms, local = craftLocalOf(null)) {
  const chargesPerSecond = (FLASK_CHARGES_PER_SECOND + terms.chargesPerSecond) * Math.max(0, 1 + (terms.charges + local.chargeRecovery) / 100);
  const duration = (flask.duration || 0) * Math.max(0, 1 + (terms.duration + local.duration) / 100) * local.durationMore;
  const chargesPerUse = (flask.chargesPerUse || 0) * Math.max(0, 1 + local.chargesPerUse / 100);
  if (!chargesPerUse) {
    return 0;
  }
  return Math.min(1, duration * chargesPerSecond / chargesPerUse);
}

// The share of the skill's damage of each type after conversions. Conversion moves damage along, and the
// converted damage is then scaled as its new type, which is how a physical skill becomes a fire build.
//
// As the game converts (2026-12-11): type by type in the conversion order (physical, lightning, cold, fire, chaos;
// CONVERSION_ORDER), and the conversions from one type add up, scaled down together when they pass 100%.
// beforeConversion holds each type's share at its own step, before any of it moves on: "Gain 72% of Physical Damage
// as Extra Chaos Damage" is taken from that, not from the physical left after conversion. Until then conversions
// multiplied one after the other in the order the pieces came (54% and 25% made 66%, not 79%), and the gains were
// taken from what was left, so a Tornado Shot converting 79% of its physical counted a fifth of its gains (PoB's
// breakdown of a player's build: its chaos hit 3.1 times the physical base, ours 1.4).
function convertedDamage(build, skill, isMinion, tags, minionTypes, flags) {
  const shares = {};
  for (const type of DAMAGE_TYPES) {
    shares[type] = 0;
  }
  const types = skill.damageTypes.length > 0 ? skill.damageTypes : ['physical'];
  for (const type of types) {
    shares[type] += 1 / types.length;
  }
  const conversions = [];
  for (const piece of piecesOf(build)) {
    for (const effect of piece.effects) {
      if (effect.kind !== 'conversion' || !appliesToSubject(effect, isMinion, tags)) {
        continue;
      }
      if (!minionUsesWhatEffectNames(effect, minionTypes, isMinion)) {
        continue;
      }
      conversions.push(effect);
    }
  }
  const beforeConversion = {};
  for (const source of CONVERSION_ORDER) {
    beforeConversion[source] = shares[source];
    convertOneType(shares, source, conversions);
  }
  for (const type of forbiddenDamageTypes(flags)) {
    shares[type] = 0;
    beforeConversion[type] = 0;
  }
  return { shares, beforeConversion };
}

// Moves a type's share along by every conversion from it, added up and scaled down to 100% at most.
function convertOneType(shares, source, conversions) {
  const moves = [];
  let total = 0;
  for (const effect of conversions) {
    const sources = expandDamageTags(effect.from || []);
    const targets = expandDamageTags(effect.tags || []).filter(target => target !== source);
    if (!sources.includes(source) || targets.length === 0) {
      continue;
    }
    const fraction = Math.max(0, effect.value) / 100;
    moves.push({ targets, fraction });
    total += fraction;
  }
  const amount = shares[source];
  if (total === 0 || amount === 0) {
    return;
  }
  const scale = total > 1 ? 1 / total : 1;
  for (const move of moves) {
    const moved = amount * move.fraction * scale;
    shares[source] -= moved;
    for (const target of move.targets) {
      shares[target] += moved / move.targets.length;
    }
  }
}

// The damage types not among the given ones, in the game's order.
function damageTypesOtherThan(types) {
  return DAMAGE_TYPES.filter(type => !types.includes(type));
}

// Lines that stop damage of some types: Brutality and Void Manipulation's "Supported Skills deal no Elemental
// Damage", Starforge's, Wreath of Phrecia's "deal no Chaos Damage", Dyadian Dawn's "deal no Physical Damage". Damage
// of those types, the skill's own or converted or gained as extra, is lost; it doesn't move to another type.
const DAMAGE_TYPES_STOPPED_BY_FLAG = {
  noPhysical: ['physical'],
  noElemental: ELEMENTS,
  noChaos: ['chaos'],
  // Voidforge: "Deal no Non-Elemental Damage" (2026-12-04; read, but nothing stopped the damage).
  noNonElemental: damageTypesOtherThan(ELEMENTS),
  noCold: ['cold'],
  onlyPhysical: damageTypesOtherThan(['physical']),
  onlyFire: damageTypesOtherThan(['fire']),
  onlyCold: damageTypesOtherThan(['cold']),
  onlyLightning: damageTypesOtherThan(['lightning']),
  // Replica Alberon's Warpath: "Cannot deal non-Chaos Damage".
  onlyChaos: damageTypesOtherThan(['chaos']),
};

function forbiddenDamageTypes(flags) {
  const forbidden = new Set();
  for (const [flag, types] of Object.entries(DAMAGE_TYPES_STOPPED_BY_FLAG)) {
    if (!flags.has(flag)) {
      continue;
    }
    for (const type of types) {
      forbidden.add(type);
    }
  }
  return forbidden;
}

// The part of an "extra damage" line's types the build can deal (1 when none is stopped).
function allowedShareOfTypes(effect, context) {
  const types = expandDamageTags(effect.tags || []);
  if (types.length === 0) {
    return 1;
  }
  const forbidden = forbiddenDamageTypes(context.flags);
  let allowed = 0;
  for (const type of types) {
    if (!forbidden.has(type)) {
      allowed += 1;
    }
  }
  return allowed / types.length;
}

function expandDamageTags(tags) {
  const expanded = [];
  for (const tag of tags) {
    if (tag in DAMAGE_TYPE_GROUPS) {
      expanded.push(...DAMAGE_TYPE_GROUPS[tag]);
    } else if (DAMAGE_TYPES.includes(tag)) {
      expanded.push(tag);
    }
  }
  return [...new Set(expanded)];
}

// A minion line about spells or attacks is about what the minions use, not the summoning spell: Zealotry's spell
// damage doesn't reach a zombie's slam, and Command of the Pit's Unholy Might (on hit with spells) doesn't reach it
// either. True when the effect names neither, or isn't about minions. minionTypes: minionTypesOf(build).
function minionUsesWhatEffectNames(effect, minionTypes, isMinion) {
  if (effect.subject !== 'minion' || !isMinion) {
    return true;
  }
  for (const tag of effect.tags || []) {
    if (tag !== 'spell' && tag !== 'attack') {
      continue;
    }
    const minionType = tag === 'spell' ? 'Spell' : 'Attack';
    if (!minionTypes.has(minionType)) {
      return false;
    }
  }
  return true;
}

// Raise Spectre's minion types in GGG's game files are those of every monster it can raise together: attacks,
// spells, channelled skills, totems, traps. A real spectre is one monster that either attacks or casts, so counting
// all of them gave a spectre attack supports and spell supports at once, both at full worth. The types only one kind
// of spectre has:
const SPECTRE_ATTACK_ONLY_TYPES = new Set(['Attack', 'Melee', 'MeleeSingleTarget', 'Multistrikeable', 'RangedAttack', 'Warcry']);
const SPECTRE_SPELL_ONLY_TYPES = new Set(['Spell', 'Channel']);
// Types only a few spectres have (monsters that place totems, throw traps or mines, channel or shout): planning a
// spectre around them would assume one of those few, so a spectre is planned without them.
const SPECTRE_RARE_TYPES = new Set(['SummonsTotem', 'Trapped', 'RemoteMined', 'Channel', 'Warcry']);

function isSpectreSkill(skill) {
  return (skill.id || '').startsWith('RaiseSpectre');
}

// A spectre's minion types without the rare ones and, for a kind ('attack' or 'spell'), without the other kind's.
function spectreTypesOfKind(skill, kind) {
  let leftOut = new Set();
  if (kind === 'attack') {
    leftOut = SPECTRE_SPELL_ONLY_TYPES;
  } else if (kind === 'spell') {
    leftOut = SPECTRE_ATTACK_ONLY_TYPES;
  }
  const types = new Set();
  for (const type of skill.minionTypes || []) {
    if (!leftOut.has(type) && !SPECTRE_RARE_TYPES.has(type)) {
      types.add(type);
    }
  }
  return types;
}

// Which kind of spectre the build raises: the first support on its minions that only one kind takes decides
// ('attack' or 'spell'), null while none has.
function spectreKindOf(build) {
  // A named spectre (build.spectreMonster, planSkill tries each) is its own kind.
  const named = namedSpectreOf(build);
  if (named) {
    return named.kind;
  }
  const attackTypes = spectreTypesOfKind(build.skill, 'attack');
  const spellTypes = spectreTypesOfKind(build.skill, 'spell');
  // Only the gems the links hold (linkLimitOf; not linkedSupports, whose item supports need the minions' types):
  // a Greater Spell Echo past a three-socket wand's links made the spectres casters while nothing supported them
  // (the self test, 2026-12-11).
  const limit = linkLimitOf(build);
  const socketed = build.supports.length > limit ? build.supports.slice(0, limit) : build.supports;
  for (const entry of socketed) {
    if (entry.via !== 'minion') {
      continue;
    }
    const fitsAttack = supportMatchesTypes(entry.support, attackTypes);
    const fitsSpell = supportMatchesTypes(entry.support, spellTypes);
    if (fitsAttack && !fitsSpell) {
      return 'attack';
    }
    if (fitsSpell && !fitsAttack) {
      return 'spell';
    }
  }
  return null;
}

// The types of the build's minions: the skill's, and for a spectre those of the kind its supports chose.
function minionTypesOf(build) {
  if (!isSpectreSkill(build.skill)) {
    return new Set(build.skill.minionTypes || []);
  }
  return spectreTypesOfKind(build.skill, spectreKindOf(build));
}

// ---------- how many minions the main skill keeps (2026-11-29) ----------
// Raise Spectre's maximum by gem level, from poedb's level table (https://poedb.tw/us/Raise_Spectre): 1 up to level
// 12, 2 from 13, 3 from 25; the table stops at 3 through level 30, the highest a gem gets here. Each entry is
// [the first gem level with that count, the count].
const SPECTRES_BY_GEM_LEVEL = [[1, 1], [13, 2], [25, 3]];
// The gem level a build is planned at, before the "+N to Level" lines (as DAMAGE_PER_GEM_LEVEL measures them).
const PLANNED_GEM_LEVEL = 20;
// Raise Spectre only. Raise Spectre of Transience's spectres last 30 seconds and its maximum (4 at level 1, 6 at
// level 20, 3.24 patch notes) isn't given between, so it isn't counted; nor are zombies and skeletons yet, whose
// damage the bare skill already carries. Their "per Raised Zombie" lines stay at 0, as before.
const COUNTED_MINION_SKILLS = { RaiseSpectre: 'spectre' };

// The kind of minion the main skill raises when the engine counts it ('spectre'), else null.
function countedMinionKindOf(skill) {
  return COUNTED_MINION_SKILLS[skill.id] || null;
}

// Raise Spectre's maximum at a gem level. Items give gem levels as the middle of their rolls (+(1-2) is 1.5), so
// a fractional level counts the next step at its share: 24.5 levels are half a third spectre, the chance that the
// rolls reach 25.
function spectresAtGemLevel(level) {
  const whole = Math.floor(level);
  const fraction = level - whole;
  const countAtWhole = spectreTableCount(whole);
  const countAtNext = spectreTableCount(whole + 1);
  return countAtWhole + fraction * (countAtNext - countAtWhole);
}

function spectreTableCount(level) {
  let count = 0;
  for (const [firstLevel, countFrom] of SPECTRES_BY_GEM_LEVEL) {
    if (level >= firstLevel) {
      count = countFrom;
    }
  }
  return count;
}

// How many minions of its kind the main skill keeps, with what each part adds, or null when the engine doesn't count
// them. The gem's maximum at its level (PLANNED_GEM_LEVEL plus the "+N to Level" lines that reach it), plus the
// "+N to maximum number of Raised Spectres" lines (Wraithlord's per Ghastly Eye in its own sockets, The Queen's
// Decree), times Congregation's "more maximum number of Minions", rounded down as the game rounds a minion limit.
// A fixed cap ("Maximum number of Raised Spectres is 1") wins over all of it. Support spectres (Spirit of Fortune)
// take slots out of this count: see mainMinionShare.
function minionCountOf(build, context) {
  const kind = countedMinionKindOf(build.skill);
  if (!kind) {
    return null;
  }
  let levels = 0;
  let extra = 0;
  let morePercent = 0;
  let cap = Infinity;
  for (const piece of piecesOf(build)) {
    for (const effect of piece.effects) {
      if (effect.stat === 'gemLevel') {
        // A gem level line about the minions ("+1 to Level of all Minion Skill Gems") reaches the skill as offenceOf
        // counts it.
        const weight = effectWeight(effect, context, NO_CRIT_BRANCH);
        if (weight > 0 && !build.skill.grantedBy) {
          levels += (effect.value || 0) * weight;
        }
      } else if (effect.kind === 'limit' && effect.stat === 'minions' && (effect.tags || []).includes(kind)) {
        extra += (effect.value || 0) * minionLimitTimes(effect, piece, context);
      } else if (effect.kind === 'more' && effect.stat === 'minionCount' && effectCoverage(effect, context) > 0) {
        morePercent += effect.value || 0;
      } else if (effect.stat === 'spectreCap' && kind === 'spectre') {
        cap = Math.min(cap, effect.value || 1);
      }
    }
  }
  const gemCount = spectresAtGemLevel(PLANNED_GEM_LEVEL + levels);
  const beforeMore = gemCount + extra;
  // "30% more maximum number of Minions": 7 spectres become 9.1, and the game keeps 9.
  const count = Math.min(cap, Math.floor(beforeMore * (1 + morePercent / 100) + 1e-9));
  return { kind, count: Math.max(1, count), gemLevel: PLANNED_GEM_LEVEL + levels, gemCount, extra, morePercent };
}

// ---------- named spectres (scripts/spectre_monsters.py, 2026-11-29) ----------
// The main spectres the data names, by kind: a spell spectre build raises the Wretched Defiler, whose damage is
// lightning. Set by prepareMechanics, like the buff names.
let mainSpectreMonsters = [];

// The named monster a spectre build raises (build.spectreMonster, a name), or null for the generic spectre, whose
// kind its supports decide and whose damage is physical. planSkill plans the generic spectre and each named one, and
// the score picks.
function namedSpectreOf(build) {
  if (!build.spectreMonster || !isSpectreSkill(build.skill)) {
    return null;
  }
  for (const monster of mainSpectreMonsters) {
    if (monster.name === build.spectreMonster) {
      return monster;
    }
  }
  return null;
}

function spectreMonsterOf(build) {
  return namedSpectreOf(build);
}

// The spectre monsters planSkill tries for a skill: the generic spectre (null) and each named one.
function spectreMonstersToTry(skill) {
  const names = [null];
  if (isSpectreSkill(skill)) {
    for (const monster of mainSpectreMonsters) {
      names.push(monster.name);
    }
  }
  return names;
}

// The skill as its damage is measured: a named spectre's damage types in place of the generic spectre's.
function skillWithSpectreDamage(build, skill) {
  const monster = spectreMonsterOf(build);
  if (!monster) {
    return skill;
  }
  return { ...skill, damageTypes: monster.damageTypes };
}

// A support spectre as a buff: its aura's lines reach you and your minions (like your own auras, withMinionCopies),
// it takes one spectre slot and no socket, and reserves nothing.
function supportSpectreBuff(monster) {
  return { name: monster.name, kind: 'spectre', reservation: 0, reservationFlat: 0, sockets: 0, spectreSlots: 1,
    attributes: [], effects: withMinionCopies(monster.effects), sameAuraAs: monster.sameAuraAs || null,
    source: monster.source };
}

// A support spectre needs a spectre build with a slot to spare for it: at least one spectre must stay the main one.
// Its aura and the same aura of your own ("Wrath") don't stack, so the build runs one of them.
function supportSpectreAllowed(build, buff) {
  const context = contextOf(build);
  if (!context.minionCount || context.minionCount.kind !== 'spectre') {
    return false;
  }
  if (context.minionCount.count - supportSpectreSlotsOf(build) - buff.spectreSlots < 1) {
    return false;
  }
  return !sharesAnAura(build, buff);
}

// Whether the buff and one the build already runs are the same aura: a support spectre's Wrath beside your Wrath (or
// your Wrath on Eternal Blessing, "Wrath (Eternal Blessing)").
function sharesAnAura(build, buff) {
  for (const chosen of build.buffs || []) {
    if (buff.sameAuraAs && auraBaseName(chosen) === buff.sameAuraAs) {
      return true;
    }
    if (chosen.sameAuraAs && auraBaseName(buff) === chosen.sameAuraAs) {
      return true;
    }
  }
  return false;
}

function auraBaseName(buff) {
  return buff.name.replace(/ \(.+\)$/, '');
}

// How many of the counted minions deal the main skill's damage: the count, less the slots support spectres take (a
// Spirit of Fortune raised for its aura is a spectre that isn't the main one). 1 when minions aren't counted, so the
// offence index is unchanged for every other skill.
function mainMinionsOf(build, context) {
  const counted = context.minionCount;
  if (!counted) {
    return 1;
  }
  return Math.max(1, counted.count - supportSpectreSlotsOf(build));
}

// Spectre slots taken by support spectres among the build's buffs.
function supportSpectreSlotsOf(build) {
  let slots = 0;
  for (const buff of build.buffs || []) {
    slots += buff.spectreSlots || 0;
  }
  return slots;
}

// How many times a "+N to maximum number of ..." line counts: once, or once per Ghastly Eye jewel in the item's own
// abyssal sockets (Wraithlord: "per Socketed Ghastly Eye Jewel"). Any Ghastly Eye works, even a white one, so every
// socket is taken to hold one.
function minionLimitTimes(effect, piece, context) {
  if (effect.condition === 'perSocketedGhastlyEye') {
    return piece.abyssalSockets || 0;
  }
  return conditionUptime(effect.condition, context, NO_CRIT_BRANCH);
}

// "per Raised Spectre" (perOwnMinion:spectre) and "per Minion" (perOwnMinion): the main skill's counted minions,
// when they are of the kind the line names. Other minions aren't planned beside a main skill, so they count 0.
const PER_OWN_MINION = 'perOwnMinion';
function ownMinionsCounted(condition, context) {
  const counted = context.minionCount;
  if (!counted) {
    return 0;
  }
  const wantedKind = condition.slice(PER_OWN_MINION.length + 1);
  if (wantedKind && wantedKind !== counted.kind) {
    return 0;
  }
  return counted.count;
}

// ---------- does an effect reach this build, and how fully ----------
// Whether the build has a tag. A tag written "claw|dagger" (the vocabulary's "with Claws or Daggers") is any of its
// parts.
function hasTag(tags, tag) {
  if (!tag.includes('|')) {
    return tags.has(tag);
  }
  for (const part of tag.split('|')) {
    if (tags.has(part)) {
      return true;
    }
  }
  return false;
}

function appliesToSubject(effect, isMinion, tags) {
  const subject = effect.subject || 'self';
  if (subject === 'minion') {
    return isMinion;
  }
  if (subject === 'totem') {
    return tags.has('totem');
  }
  // A Mirage Archer's own lines (its less damage and attack speed) are the clone's: mirageArchersOf counts them.
  if (subject === 'mirageArcher') {
    return false;
  }
  if ((subject === 'self' || subject === 'supported') && isMinion) {
    // Your own damage modifiers don't reach minions, and on a minion skill a support's lines about "Supported
    // Skills" speed up summoning, not the minions. Lines about minions are written with subject "minion",
    // except gem levels and a few "minion"-tagged lines.
    return (effect.tags || []).includes('minion') || effect.kind === 'flag' || (effect.stat === 'gemLevel' && subject === 'supported');
  }
  return true;
}

// 0 when the effect doesn't reach the build, else how much of it does (damage type share times how often its
// condition holds).
function effectWeight(effect, context, branch) {
  return weightFromCoverage(effect, cachedEffectCoverage(effect, context), context, branch);
}

// effectWeight for a line whose coverage is known (reachingLinesOf).
function weightFromCoverage(effect, coverage, context, branch) {
  if (coverage === 0) {
    return 0;
  }
  let uptime = conditionUptime(effect.condition, context, branch);
  // A line counted per mine or per totem with its own maximum ("up to a maximum of 100%"): no more than the maximum.
  if (effect.cap !== undefined && effect.cap !== null && effect.value) {
    uptime = Math.min(uptime, effect.cap / Math.abs(effect.value));
  }
  return coverage * uptime;
}

// The context the engine scores a build in: its skill's types and tags after supports and weapon, whether it is a
// minion or damage-over-time build, its rule flags and its damage split. The tags (public/buildtags.js) test
// pieces against it.
export function buildContext(build) {
  return contextOf(build);
}

// Whether an effect could change this build's score at all, whatever its condition: a defence of your own, a rule
// (flag), a conversion (which changes what else reaches the build), or an effect that reaches the skill. Anything
// else adds nothing, so the planner can skip it without measuring it.
export function effectCanMatter(effect, context) {
  if ((effect.subject || 'self') === 'self' && DEFENCE_STATS.has(effect.stat)) {
    return true;
  }
  if (effect.kind === 'flag' || effect.kind === 'conversion') {
    return true;
  }
  return effectReaches(effect, context);
}

// Whether an effect can reach the build at all, whatever its condition: its subject, its required tags, its scope
// tags and the skill it names fit, and its damage types are some of the build's damage. Exported for the tags
// (public/buildtags.js), which skip the pieces none of whose effects reach a build.
export function effectReaches(effect, context) {
  return cachedEffectCoverage(effect, context) > 0;
}

// effectCoverage, kept per context and effect: an evaluation weighs every line of the build in each offence probe,
// the clear speed and the defences, and a line's coverage is the same each time. A context's fields are fixed once
// contextOf returns, except its minion count and exerts, which it sets after reading some lines (and fightContextOf
// sets the exerts again): a change of either starts the context's coverage afresh. A copy of a context
// ({ ...context }) is another key, so it never reads the original's coverage.
const coverageByContext = new WeakMap();

function coverageCacheOf(context) {
  let cache = coverageByContext.get(context);
  if (cache === undefined || cache.minionCount !== context.minionCount || cache.exert !== context.exert) {
    cache = { minionCount: context.minionCount, exert: context.exert, byEffect: new Map(), reaching: null };
    coverageByContext.set(context, cache);
  }
  return cache;
}

function cachedEffectCoverage(effect, context) {
  const cache = coverageCacheOf(context);
  let coverage = cache.byEffect.get(effect);
  if (coverage === undefined) {
    coverage = effectCoverage(effect, context);
    cache.byEffect.set(effect, coverage);
  }
  return coverage;
}

// The build's lines that reach it at all, each with its coverage, in the order of its pieces: what the offence probes
// and the clear speed add up (every other line weighs 0 and is skipped). Kept with the context's coverage for the
// pieces of the evaluation under way (piecesOf), so they share one list and look nothing up line by line.
function reachingLinesOf(build, context) {
  const pieces = piecesOf(build);
  const cache = coverageCacheOf(context);
  if (cache.reaching !== null && cache.reaching.pieces === pieces) {
    return cache.reaching.lines;
  }
  const lines = [];
  for (const piece of pieces) {
    for (const effect of piece.effects) {
      const coverage = cachedEffectCoverage(effect, context);
      if (coverage > 0) {
        lines.push({ effect, coverage });
      }
    }
  }
  cache.reaching = { pieces, lines };
  return lines;
}

// How much of the build's damage an effect scales: 0 when it doesn't reach the build, 1 when it reaches all of it,
// in between when it names some of the build's damage types.
function effectCoverage(effect, context) {
  // "+1 to maximum number of Raised Zombies, Skeletons and Spectres" names several kinds; it reaches a build whose
  // counted minions are any of them (minionCountOf), not one that has all of them.
  if (effect.kind === 'limit' && effect.stat === 'minions') {
    const counted = context.minionCount;
    return counted && (effect.tags || []).includes(counted.kind) ? 1 : 0;
  }
  if (!appliesToSubject(effect, context.isMinion, context.tags)) {
    return 0;
  }
  for (const required of effect.requires || []) {
    if (!hasTag(context.tags, required)) {
      return 0;
    }
  }
  let coverage = 1;
  // "Exerted Attacks deal 30% increased Damage": the share of the build's attacks its warcries exert (exertOf); the
  // tag is there only when a planned warcry exerts the skill.
  let exertedShare = 1;
  const damageTags = [];
  for (const tag of effect.tags || []) {
    if (DAMAGE_TYPE_TAG_SET.has(tag)) {
      damageTags.push(tag);
      continue;
    }
    if (tag === 'exerted') {
      if (!context.tags.has('exerted')) {
        return 0;
      }
      exertedShare = context.exert ? context.exert.share : 0;
      if (exertedShare === 0) {
        return 0;
      }
      continue;
    }
    if (tag === 'minion' && context.isMinion) {
      continue;
    }
    if ((tag === 'spell' || tag === 'attack') && effect.subject === 'minion' && context.isMinion) {
      if (!minionUsesWhatEffectNames(effect, context.minionTypes, context.isMinion)) {
        return 0;
      }
      continue;
    }
    if (AILMENT_TAGS.has(tag) || tag === 'dot') {
      if (!context.tags.has(tag) && !(tag === 'dot' && context.isDamageOverTime)) {
        return 0;
      }
      continue;
    }
    if (!hasTag(context.tags, tag)) {
      return 0;
    }
  }
  if (effect.skill && !skillScopeMatches(effect.skill, context)) {
    return 0;
  }
  // Damage types limit how much of the damage an effect scales ("increased Cold Damage" on a half-cold skill);
  // penetration, exposure, conversion and extra damage handle their types themselves.
  // Added damage brings its own type to the hit (2026-12-10): "Adds 185 to 319 Fire Damage" on a bow hits for that
  // fire whatever the skill's own types, so it isn't limited to the fire the skill already deals (a physical Frenzy
  // dealt none, and a pasted bow's 740 flat elemental damage counted as nothing). Only a line stopping its type
  // (Brutality's "deal no Elemental Damage") holds it back, as for extra damage.
  const typeHandledElsewhere = ['penetration', 'exposure', 'resistance', 'conversion', 'extra', 'added'].includes(effect.kind);
  if (damageTags.length > 0 && effect.kind === 'added') {
    const allowed = allowedShareOfTypes(effect, context);
    if (allowed === 0) {
      return 0;
    }
    coverage *= allowed;
  }
  if (damageTags.length > 0 && !typeHandledElsewhere) {
    coverage = 0;
    for (const type of expandDamageTags(damageTags)) {
      coverage += context.shares[type];
    }
    coverage = Math.min(coverage, 1);
    if (coverage === 0) {
      return 0;
    }
  }
  return coverage * exertedShare;
}

// "while affected by Hatred" (the vocabulary's condition "affectedBy:Hatred"): when Hatred is an aura, herald or curse
// the build could run, the line holds exactly when it runs it. Another name (Elusive, an Aspect, Arcane Surge's
// riders are read elsewhere) isn't one of the build's pieces, so it keeps the generic uptime.
const AFFECTED_BY = 'affectedBy:';
let knownBuffNames = new Set();

function affectedByUptime(name, context) {
  if (!knownBuffNames.has(name)) {
    return CONDITION_UPTIME.other;
  }
  return context.buffNames && context.buffNames.has(name) ? 1 : 0;
}

// A defence under a condition that holds for a whole fight isn't discounted: the listed ones, and an aura the build
// runs.
// Spectres stay raised through a fight (a dead one comes back as an orb in the next area), so "per Raised Spectre"
// defences hold as steadily as the count.
function isConsistentCondition(condition) {
  return CONSISTENT_CONDITIONS.has(condition) || condition.startsWith(AFFECTED_BY) || condition.startsWith(PER_ATTRIBUTE)
    || condition.startsWith(EXERTED_BY)
    || condition.startsWith(PER_OWN_MINION);
}

// "per 16 Intelligence" (perAttribute:int:16): the line counts once for each 16 Intelligence the build has.
const PER_ATTRIBUTE = 'perAttribute:';
function perAttributeTimes(condition, context) {
  const [, attribute, per] = condition.split(':');
  if (!context.attributesNow) {
    return 0; // the reference character has no build to count
  }
  return Math.max(0, context.attributesNow()[attribute] || 0) / Math.max(1, Number(per));
}

// "+5 to Level of all Cyclone Gems" names its skill; transfigured versions ("Cyclone of Tumult") count too.
// A line's skill scope: a skill's name ("Arc"), or "Socketed <kind>" ("+2 to Level of Socketed AoE Gems"), which is a
// gem tag the main skill must have (2026-12-09: compared as a name, it never matched). The socketed part itself is
// the item's (effectsForMainSkillSlot).
const SOCKETED_SCOPE_TAGS = { aoe: 'area', area: 'area', duration: 'duration', aura: 'aura', projectile: 'projectile',
  spell: 'spell', attack: 'attack', minion: 'minion', trap: 'trap', mine: 'mine', totem: 'totem', cold: 'cold',
  fire: 'fire', lightning: 'lightning', chaos: 'chaos', physical: 'physical', melee: 'melee', bow: 'bow',
  movement: 'movement', curse: 'curse', herald: 'herald', warcry: 'warcry', brand: 'brand', channelling: 'channelling' };

function skillScopeMatches(effectSkill, context) {
  const socketed = /^Socketed (.+?)(?: Gems?)?$/i.exec(effectSkill);
  if (socketed) {
    const tag = SOCKETED_SCOPE_TAGS[socketed[1].toLowerCase()];
    return tag !== undefined && hasTag(context.tags, tag);
  }
  return namesSkill(effectSkill, context.skill.name);
}

function namesSkill(effectSkill, skillName) {
  const wanted = effectSkill.toLowerCase().replace(/^all /, '').replace(/ gems?$/, '').trim();
  const name = skillName.toLowerCase();
  return name === wanted || name.startsWith(wanted + ' of ');
}

// Whether the build deals damage of the element an ailment needs, or has a line letting all damage cause it.
// The elemental ailment each "against ... enemies" condition asks for.
const ELEMENTAL_AILMENT_OF_CONDITION = { enemyShocked: 'shock', enemyChilled: 'chill', enemyFrozen: 'freeze', enemyIgnited: 'ignite' };
// When the main skill can't inflict elemental ailments (Elemental Focus), what else keeps them on the enemy: lines
// that do it by themselves (shockSource, chillSource: Vessel of Vinktar, "Nearby Enemies are Chilled", the corpse
// lines), and heralds whose own hits do (Herald of Thunder's bolts shock, Herald of Ice's explosions chill and
// freeze). Our estimate: such a source keeps the ailment up half the time, short of the main skill's own hits.
const AILMENT_FROM_OTHER_SOURCE_UPTIME = 0.5;
const AILMENT_SOURCE_FLAGS = { shock: 'shockSource', chill: 'chillSource', freeze: null, ignite: null };
// A second skill that ignites (the igniter buff) keeps it up longer than a line that does it by the way.
const IGNITE_SOURCE_FLAG = 'igniteSource';
const AILMENT_SOURCE_HERALDS = { shock: ['Herald of Thunder'], chill: ['Herald of Ice'], freeze: ['Herald of Ice'], ignite: [] };

// Whether the main skill's own damage can put this elemental ailment on the enemy. Ailments come from hits, so a
// skill that only burns or deals damage over time inflicts none: the 22 poe.ninja characters with Elemental Focus
// (2026-12-01) were 18 Righteous Fire Chieftains, a Scorching Ray Luminary and 3 spectre builds, and every RF one
// carried a second skill to ignite (Fire Trap, Scorching Ray totems), while the generator counted RF's own fire as 90%
// ignite uptime. Skills that chill without a hit (NonHitChill: chilling ground) still chill. Minions hit with their
// own skills. Elemental Focus on the main skill stops all four.
// A piece that forbids one ailment ("Cannot inflict Ignite", "Cannot inflict Shock", "Cannot inflict Freeze or Chill").
const AILMENT_FORBIDDEN_BY_FLAG = { ignite: 'cannotIgnite', shock: 'cannotShock', chill: 'cannotChill', freeze: 'cannotChill' };

function skillInflictsOwnAilment(context, ailment) {
  if (context.flags.has('noElementalAilmentsFromSkill')) {
    return false;
  }
  if (AILMENT_FORBIDDEN_BY_FLAG[ailment] && context.flags.has(AILMENT_FORBIDDEN_BY_FLAG[ailment])) {
    return false;
  }
  if (context.isMinion) {
    return true;
  }
  const hits = !context.isDamageOverTime || context.types.has('Damage');
  if (hits) {
    return true;
  }
  return ailment === 'chill' && context.types.has('NonHitChill');
}

// How much of the time another source keeps the ailment on the enemy: 0 when nothing does.
function ailmentUptimeFromOtherSource(context, ailment) {
  if (ailment === 'ignite' && context.flags.has(IGNITE_SOURCE_FLAG)) {
    return IGNITER_UPTIME;
  }
  const flag = AILMENT_SOURCE_FLAGS[ailment];
  if (flag && context.flags.has(flag)) {
    return AILMENT_FROM_OTHER_SOURCE_UPTIME;
  }
  for (const herald of AILMENT_SOURCE_HERALDS[ailment] || []) {
    if (context.buffNames && context.buffNames.has(herald)) {
      return AILMENT_FROM_OTHER_SOURCE_UPTIME;
    }
  }
  return 0;
}

function causesElementalAilment(context, element, allDamageFlag) {
  if (context.flags.has(allDamageFlag)) {
    return true;
  }
  // Voidforge, Yoke of Suffering: "Your Elemental Damage can Shock" (2026-12-05).
  if (element === 'lightning' && context.flags.has('elementalDamageCanShock')) {
    return (context.shares.fire || 0) + (context.shares.cold || 0) + (context.shares.lightning || 0) > 0;
  }
  return (context.shares[element] || 0) > 0;
}

// ---------- shock and chill from your own hits ----------
// Until 2026-12-04 a shock or chill the build put on the enemy was worth nothing by itself: only lines "against Shocked
// Enemies" counted it, and "Hits always Shock" was written as 15% more damage. So the lines that raise their effect
// ("50% increased Effect of Lightning Ailments", "30% increased Effect of Non-Damaging Ailments") changed nothing.
// Now a shock is increased damage taken and a chill slows the enemy's attacks and casts, at their uptime.
// An elemental ailment's effect grows with the hit against the enemy's ailment threshold, which a pinnacle boss's is
// high enough to keep small: AILMENT_EFFECT_ON_PINNACLE is our estimate for an ordinary endgame hit, before the
// build's increases. The game caps a shock at 50% and a chill at 30% (the tree's reminder text). Both last 2 seconds.
// Crits always inflict them; otherwise the build's chance lines do, and any cold hit chills.
const AILMENT_EFFECT_ON_PINNACLE = 10;
const SHOCK_MAX_EFFECT = 50;
const CHILL_MAX_EFFECT = 30;
const ELEMENTAL_AILMENT_SECONDS = 2;
const SHOCK_EFFECT_STATS = new Set(['effect:lightningAilments', 'effect:nonDamagingAilments', 'effect:shocks', 'effect:shock']);
const CHILL_EFFECT_STATS = new Set(['effect:coldAilments', 'effect:nonDamagingAilments', 'effect:chills', 'effect:chill']);
// Chill uptime of a build whose hits carry cold damage: most of the fight when cold is a good share of the hit, about
// half when a little cold rides along (our estimates, as enemyChilled's in conditionUptime).
const CHILL_UPTIME_COLD_BUILD = 0.9;
const CHILL_UPTIME_SOME_COLD = 0.5;
const elementalAilmentTermsByPieces = new WeakMap();

// The build's own lines about its shocks and chills: chance to shock, effect increases, the least a shock does.
function elementalAilmentTermsOf(build, context) {
  const pieces = piecesOf(build);
  const cached = elementalAilmentTermsByPieces.get(pieces);
  if (cached && cached.context === context) {
    return cached.terms;
  }
  const terms = { shockChance: 0, shockIncreased: 0, shockFloor: 0, chillIncreased: 0, durationIncreased: 0 };
  let manaIncreased = 0;
  let manaShareToShock = 0;
  for (const piece of pieces) {
    for (const effect of piece.effects) {
      if (!appliesToSubject(effect, context.isMinion, context.tags)) {
        continue;
      }
      if (!(effect.requires || []).every(required => hasTag(context.tags, required))) {
        continue;
      }
      const isShockChance = (effect.kind === 'chance' && effect.stat === 'shock')
        || (effect.stat === 'ailmentChance' && (effect.tags || []).includes('shock'));
      const isShockEffect = effect.kind === 'increased' && SHOCK_EFFECT_STATS.has(effect.stat);
      const isChillEffect = effect.kind === 'increased' && CHILL_EFFECT_STATS.has(effect.stat);
      const isShockFloor = effect.stat === 'shockEffectFloor';
      const isDuration = effect.kind === 'increased' && effect.stat === 'elementalAilmentDuration';
      if (effect.kind === 'increased' && effect.stat === 'mana' && !effect.condition && (effect.subject || 'self') === 'self') {
        manaIncreased += effect.value || 0;
      }
      if (effect.stat === 'manaIncreasesToShock') {
        manaShareToShock += effect.value || 0;
      }
      if (!isShockChance && !isShockEffect && !isChillEffect && !isShockFloor && !isDuration) {
        continue;
      }
      const value = (effect.value || 0) * conditionUptime(effect.condition, context, NO_CRIT_BRANCH);
      if (isShockChance) {
        terms.shockChance += value;
      }
      if (isShockEffect) {
        terms.shockIncreased += value;
      }
      if (isChillEffect) {
        terms.chillIncreased += value;
      }
      if (isShockFloor) {
        terms.shockFloor = Math.max(terms.shockFloor, effect.value || 0);
      }
      if (isDuration) {
        terms.durationIncreased += value;
      }
    }
  }
  // "Increases and reductions to Maximum Mana also apply to Shock Effect at 30% of their value".
  terms.shockIncreased += manaIncreased * manaShareToShock / 100;
  elementalAilmentTermsByPieces.set(pieces, { context, terms });
  return terms;
}

// How much more damage the enemy takes from the build's shocks: 1 when it shocks nothing.
function shockFactorOf(build, context, branch, critChance, hitsPerSecond) {
  const terms = elementalAilmentTermsOf(build, context);
  let uptime = 0;
  if (skillInflictsOwnAilment(context, 'shock') && causesElementalAilment(context, 'lightning', 'allDamageCanShock')
      && !(context.flags.has('critOnlyAilments') && !branch.crit) && !context.flags.has('cannotShock')) {
    const chance = Math.min(1, terms.shockChance / 100 + (branch.crit ? critChance : 0));
    // "50% increased Duration of Lightning Ailments": each shock lasts longer, so fewer hits keep it up.
    const seconds = ELEMENTAL_AILMENT_SECONDS * Math.max(0, 1 + terms.durationIncreased / 100);
    uptime = 1 - Math.pow(1 - chance, hitsPerSecond * seconds);
  }
  uptime = Math.max(uptime, ailmentUptimeFromOtherSource(context, 'shock'));
  if (uptime === 0) {
    return 1;
  }
  const effect = Math.min(SHOCK_MAX_EFFECT, Math.max(terms.shockFloor,
    AILMENT_EFFECT_ON_PINNACLE * Math.max(0, 1 + terms.shockIncreased / 100)));
  return 1 + uptime * effect / 100;
}

// How much less damage the build takes from the enemy's slowed actions while its chills hold, in percent.
function chillSlowOf(build, context) {
  let uptime = 0;
  if (skillInflictsOwnAilment(context, 'chill') && causesElementalAilment(context, 'cold', 'allDamageCanChill')
      && !context.flags.has('cannotChill')) {
    uptime = (context.shares.cold || 0) > 0.3 || context.flags.has('allDamageCanChill') ? CHILL_UPTIME_COLD_BUILD : CHILL_UPTIME_SOME_COLD;
  }
  uptime = Math.max(uptime, ailmentUptimeFromOtherSource(context, 'chill'));
  if (uptime === 0) {
    return 0;
  }
  const terms = elementalAilmentTermsOf(build, context);
  const slow = Math.min(CHILL_MAX_EFFECT, AILMENT_EFFECT_ON_PINNACLE * Math.max(0, 1 + terms.chillIncreased / 100));
  return uptime * slow;
}

// Conditions that depend on what the build is, our estimates (2026-11-25; each had read as 3 stacks, "nearby" or a
// generic 50%, so builds that can't meet them took them):
//   close range: a melee hit is always there; a ranged build is close now and then.
//   enemies in close range: a boss and a few adds stand by a melee build, about one and a half on average.
//   enemies on full life: only each enemy's first hit.
//   skills that cost life: only when the main skill is paid with life (Blood Magic, Lifetap, a life-cost skill).
//   different spells cast recently: the main skill and one more (a curse, a guard, a movement spell).
//   empty sockets: one, the gem it would have held being given up.
//   your own Consecrated Ground (Bitter Heresy's Profane Ground): half the time with a way to make it, else never.
const CLOSE_RANGE_RANGED_UPTIME = 0.3;
const MELEE_ENEMIES_IN_CLOSE_RANGE = 1.5;
const RANGED_ENEMIES_IN_CLOSE_RANGE = 0.3;
const ENEMY_FULL_LIFE_UPTIME = 0.05;
const DIFFERENT_SPELLS_RECENTLY = 2;
const CONSECRATED_GROUND_UPTIME = 0.5;
const CONSECRATED_GROUND_SKILLS = ['Consecrated Path', 'Sanctify', 'Holy Relic'];
const OWN_SITUATION_CONDITIONS = {
  closeRange: context => (context.tags.has('melee') ? 1 : CLOSE_RANGE_RANGED_UPTIME),
  perEnemyInCloseRange: context => (context.tags.has('melee') ? MELEE_ENEMIES_IN_CLOSE_RANGE : RANGED_ENEMIES_IN_CLOSE_RANGE),
  enemyFullLife: () => ENEMY_FULL_LIFE_UPTIME,
  skillCostsLife: context => (skillPaidWithLife(context) || context.flags.has('skillGainsLifeCost') ? 1 : 0),
  perDifferentSpellRecently: context => (context.tags.has('spell') ? DIFFERENT_SPELLS_RECENTLY : 1),
  perEmptySocket: () => 1,
  ownConsecratedGround: context => (makesConsecratedGround(context) ? CONSECRATED_GROUND_UPTIME : 0),
  enemyBlinded: context => blindedEnemyUptime(context),
  retaliationUsed: context => (context.tags.has('retaliation') ? RETALIATION_USED_UPTIME : 0),
  // Petrified (Replica Rumi's Concoction) stops the build acting unless its action speed can't drop below base.
  actionSpeedLost: context => (context.flags.has('actionSpeedFloor') ? 0 : 1),
  warcry: context => warcryUptime(context),
  leeching: context => (context.leechesLife ? LEECHING_UPTIME : 0),
  // "if you've Shattered an Enemy Recently": a frozen enemy killed shatters, so it holds as often as the build freezes
  // (a fire build never). It read as "other", half the time for every build, until 2026-12-03.
  shattered: context => conditionUptime('enemyFrozen', context, NO_CRIT_BRANCH),
};
// "while Leeching" (Gladiator's Perseverance's 40% increased attack damage): leech instances overlap while a build
// with life leech keeps hitting, so it holds nearly the whole fight; it read as "other", half the time for every
// build, leech or none, until 2026-12-02. Our estimate.
const LEECHING_UPTIME = 0.9;
// "if you've used a Warcry Recently" and other lines under the warcry condition: a build that plans warcries uses them
// as often as their cooldowns allow (exertOf, recently). One that doesn't keeps the player's report (2026-12-02), for
// a melee build against a pinnacle boss: a Juggernaut keeps warcries up three quarters of the fight, a Berserker all
// of it (its ascendancy doubles exerts); any other build the generic share (CONDITION_UPTIME.warcry).
const WARCRY_UPTIME_OF_MELEE_ASCENDANCY = { Juggernaut: 0.75, Berserker: 1 };
function warcryUptime(context) {
  if (context.exert) {
    return context.exert.recently;
  }
  if (context.tags.has('melee') && context.ascendancy in WARCRY_UPTIME_OF_MELEE_ASCENDANCY) {
    return WARCRY_UPTIME_OF_MELEE_ASCENDANCY[context.ascendancy];
  }
  return CONDITION_UPTIME.warcry;
}

// ---------- warcries and exerted attacks (2026-12-02) ----------
// A warcry exerts the next few melee attacks the build makes (its gem: "Exerts the next 6 Melee Slam Attacks you
// perform"), and its own lines about those attacks (Intimidating Cry's double damage, Seismic Cry's area) hold for
// them. The generator plans warcries the way warcry builds run them: on Autoexertion, which uses each one as soon as
// its cooldown ends and reserves mana for each, and stops their buffs (3.25 patch notes: "Supported Warcries do not
// grant Buffs or Charges to you or Allies"), so only their exerts count.
const AUTOEXERTION_RESERVATION_PER_WARCRY = 20; // 3.28 patch notes: "Autoexertion now has a Mana Reservation of 20%"
const AUTOEXERTION_COOLDOWN_RECOVERY = 19; // its gem at level 20 (3.25 patch notes: 0-19% increased Cooldown Recovery Rate)
const AUTOEXERTION_SOCKETS = 1; // the Autoexertion gem, linked to the warcries
const MAX_WARCRIES = 5; // a six-link: Autoexertion and five warcries
const RECENTLY_SECONDS = 4; // the game's "Recently": the past four seconds
const MIN_WARCRY_COOLDOWN = 1;
// Attacks that can't be exerted: Overexertion's excluded skill types, which are the game's own rule for exerts.
const NOT_EXERTABLE_TYPES = ['Channel', 'NeverExertable', 'Triggered'];
// Until the offence has worked out the build's attack speed, exerts are counted against its base rate this much
// faster: our estimate of an endgame melee build's attack speed, about 60% increased.
const EXERT_SPEED_BEFORE_OFFENCE = 1.6;
// A warcry's own exert lines hold for the attacks it exerts: "exertedBy:Intimidating Cry".
const EXERTED_BY = 'exertedBy:';

// A warcry on Autoexertion as a buff. Its exert lines hold for the attacks it exerts (exertedBy, counted at that share
// in conditionUptime); a line under a condition of its own is left out (Rallying Cry's "per affected Ally" needs
// allies, which the generator doesn't plan).
function warcryBuff(skill) {
  const effects = [];
  for (const effect of skill.exert.effects || []) {
    if (effect.condition) {
      continue;
    }
    effects.push({ ...effect, tags: (effect.tags || []).filter(tag => tag !== 'exerted'), condition: EXERTED_BY + skill.name });
  }
  return { name: skill.name, kind: 'warcry', reservation: AUTOEXERTION_RESERVATION_PER_WARCRY, attributes: skill.attributes,
    effects, exert: { count: skill.exert.count, requires: skill.exert.requires }, cooldown: skill.cooldown || 0 };
}

// Whether a warcry exerts the main skill: a melee attack of the kind it names (Seismic Cry slams, Ancestral Cry
// strikes) that can be exerted. Minions' attacks aren't the character's.
function warcryExertsSkill(buff, context) {
  if (context.isMinion || !context.types.has('Attack')) {
    return false;
  }
  for (const type of NOT_EXERTABLE_TYPES) {
    if (context.types.has(type)) {
      return false;
    }
  }
  return buff.exert.requires.every(tag => context.tags.has(tag));
}

// A buff gem's cooldown recovery line is about that skill (Blood and Sand's 50%, Temporal Rift's 38%): it read as
// every skill's, so the warcries' cooldowns and trap throwing sped up with them until 2026-12-02 (buffNamesOf).
function buffNamesOf(build) {
  const names = new Set();
  for (const buff of build.buffs || []) {
    names.add(buff.name);
  }
  return names;
}

function plannedWarcries(build) {
  return (build.buffs || []).filter(buff => buff.kind === 'warcry');
}

// How the build's warcries exert its attacks, or null without warcries. Each warcry is used once a cooldown (sped up
// by Autoexertion and the build's cooldown recovery lines) and exerts its count of attacks, twice that with "Warcries
// Exert twice as many Attacks" (doubleExerts); against the attacks made in a cooldown, that is the share of attacks
// it exerts, at most all of them. Warcries are used independently, so an attack is exerted by at least one with
// 1 - the product of the shares left, and by shares' sum of warcries on average. recently: the share of the time a
// warcry was used in the past four seconds. attacksPerSecond: the offence's rate, or null for the estimate before it.
function exertOf(build, context, attacksPerSecond) {
  const warcries = plannedWarcries(build);
  if (warcries.length === 0) {
    return null;
  }
  const rate = attacksPerSecond ?? ownUsesPerSecond(build, context) * EXERT_SPEED_BEFORE_OFFENCE;
  const recovery = Math.max(0.1, 1 + (AUTOEXERTION_COOLDOWN_RECOVERY + warcryCooldownRecovery(build, context)) / 100);
  const exertsTimes = context.flags.has('doubleExerts') ? 2 : 1;
  const shares = {};
  let notExerted = 1;
  let perAttack = 0;
  let usesRecently = 0;
  for (const buff of warcries) {
    const ownRecovery = ownWarcryCooldownRecovery(build, context, buff.name) / 100;
    const cooldown = Math.max(MIN_WARCRY_COOLDOWN, buff.cooldown) / (recovery + ownRecovery);
    usesRecently += RECENTLY_SECONDS / cooldown;
    let share = 0;
    if (rate > 0 && warcryExertsSkill(buff, context)) {
      share = Math.min(1, buff.exert.count * exertsTimes / (rate * cooldown));
    }
    shares[buff.name] = share;
    notExerted *= 1 - share;
    perAttack += share;
  }
  return { shares, share: 1 - notExerted, perAttack, recently: Math.min(1, usesRecently), attacksPerSecond: rate };
}

// The build's "increased Cooldown Recovery Rate" lines that reach warcries: those naming warcries and those naming no
// skill kind (every skill's), each at its condition's uptime.
function warcryCooldownRecovery(build, context) {
  let increased = 0;
  const buffNames = buffNamesOf(build);
  for (const piece of piecesOf(build)) {
    if (buffNames.has(piece.name)) {
      continue; // a buff's own cooldown line is about that skill (buffNamesOf)
    }
    for (const effect of piece.effects) {
      if (effect.stat !== 'cooldown' || effect.kind !== 'increased' || (effect.subject || 'self') !== 'self') {
        continue;
      }
      const tags = effect.tags || [];
      if (tags.length > 0 && !tags.includes('warcry')) {
        continue;
      }
      // A line naming one warcry ("Seismic Cry has 20% increased Cooldown Recovery Rate") is that warcry's alone
      // (ownWarcryCooldownRecovery).
      if (effect.skill) {
        continue;
      }
      increased += (effect.value || 0) * conditionUptime(effect.condition, context, NO_CRIT_BRANCH);
    }
  }
  return increased;
}

// The lines naming this warcry's own cooldown recovery (the eldritch implicits, 2026-12-05).
function ownWarcryCooldownRecovery(build, context, warcryName) {
  let increased = 0;
  for (const piece of piecesOf(build)) {
    for (const effect of piece.effects) {
      if (effect.stat === 'cooldown' && effect.kind === 'increased' && effect.skill === warcryName) {
        increased += (effect.value || 0) * conditionUptime(effect.condition, context, NO_CRIT_BRANCH);
      }
    }
  }
  return increased;
}
// "if you've used a Retaliation Skill Recently": a retaliation skill becomes usable after you block, are hit or
// dodge, so a build whose skill is one uses it whenever it can, most of a fight but not all. Our estimate. A build
// without one never holds it: the generator plans no retaliation skill beside the main skill.
const RETALIATION_USED_UPTIME = 0.7;

// "Enemies Blinded by you": Blind lasts 4 seconds, so a line that always blinds (on hit, or an aura of blindness:
// flag blindsEnemies) keeps it on; a chance to blind on hit, at a few hits a second, keeps it most of the time
// (our estimate); a build with no way to blind gets nothing.
const BLIND_ALWAYS_UPTIME = 1;
const BLIND_CHANCE_UPTIME = 0.8;
function blindedEnemyUptime(context) {
  if (context.flags.has('blindsEnemies')) {
    return BLIND_ALWAYS_UPTIME;
  }
  if (context.flags.has('blindChance')) {
    return BLIND_CHANCE_UPTIME;
  }
  return 0;
}

function skillPaidWithLife(context) {
  const cost = context.skill.cost || {};
  // Slavedriver's Hand: "Skills which throw Traps Cost Life instead of Mana" (2026-12-10).
  const trapPaidWithLife = context.flags.has('trapsCostLife') && context.tags.has('trap');
  return cost.type === 'life' || context.flags.has('costLife') || context.flags.has('bloodMagic') || trapPaidWithLife;
}

function makesConsecratedGround(context) {
  if (context.flags.has('consecratedGroundSource')) {
    return true;
  }
  for (const name of CONSECRATED_GROUND_SKILLS) {
    if (context.skill.name === name || context.skill.name.startsWith(name + ' of ')) {
      return true;
    }
  }
  return false;
}

function conditionUptime(condition, context, branch) {
  if (!condition) {
    return 1;
  }
  // A pasted build's situation (public/pobdps.js reads its Path of Building configuration): what the player ticked
  // holds as set, in place of our estimate. Builds of our own have none.
  if (context.situation && context.situation[condition] !== undefined) {
    return context.situation[condition];
  }
  if (condition === 'socketedRed') {
    // Which socket colour the main gem sits in isn't planned: only a pasted build's situation says.
    return 0;
  }
  if (condition === 'perChillEffect') {
    // The chill's effect in percent, at the share of the time the enemy is chilled: a pinnacle boss's chill.
    return AILMENT_EFFECT_ON_PINNACLE * CONDITION_UPTIME.enemyChilled;
  }
  if (condition.startsWith(AFFECTED_BY)) {
    return affectedByUptime(condition.slice(AFFECTED_BY.length), context);
  }
  if (condition.startsWith(PER_ATTRIBUTE)) {
    return perAttributeTimes(condition, context);
  }
  if (condition === 'perStack') {
    return STACKS_ASSUMED;
  }
  if (condition === 'perGrandSpectrum') {
    return context.grandSpectrums || 0;
  }
  if (condition === 'perIntensity') {
    return context.intensity ?? INTENSITY_MAXIMUM * INTENSITY_SHARE_UNCOMMITTED;
  }
  if (condition === 'perOverloadedIntensity') {
    return context.overloadedStacks ?? OVERLOADED_STACKS_UNCOMMITTED;
  }
  // Exerts (exertOf): a warcry's own lines at the share of attacks it exerts, "if Exerted" at the share exerted by
  // any, "for each Warcry Exerting them" once per exerting warcry; nothing without warcries.
  if (condition.startsWith(EXERTED_BY)) {
    return context.exert ? context.exert.shares[condition.slice(EXERTED_BY.length)] || 0 : 0;
  }
  if (condition === 'exerted') {
    return context.exert ? context.exert.share : 0;
  }
  if (condition === 'perExertingWarcry') {
    return context.exert ? context.exert.perAttack : 0;
  }
  if (condition === 'impale') {
    return context.impaleChance || 0;
  }
  if (condition === 'perEnduranceCharge') {
    return context.enduranceCharges || 0;
  }
  if (condition === 'perFrenzyCharge') {
    return context.frenzyCharges || 0;
  }
  if (condition === 'perPowerCharge') {
    return context.powerCharges || 0;
  }
  // "per Summoned Totem", "Each Totem applies ...": the main skill's totems (proxiesOf). Counted once the context
  // exists; the lines that count them have no such condition themselves.
  if (condition === 'perTotem') {
    return context.proxies ? context.proxies.totems || 0 : 0;
  }
  // "Each Mine applies ...": the mines near the enemy as each one detonates; "for each prior Mine in Detonation
  // Sequence": those that went before it (minesOf).
  if (condition === 'perMine') {
    return context.proxies && context.proxies.mines ? context.proxies.mines.nearEnemy : 0;
  }
  if (condition === 'perPriorMine') {
    return context.proxies && context.proxies.mines ? context.proxies.mines.priorInSequence : 0;
  }
  if (condition === PER_OWN_MINION || condition.startsWith(PER_OWN_MINION + ':')) {
    return ownMinionsCounted(condition, context);
  }
  // "while you have no Energy Shield" (Broken Faith): holds for a build whose pool has none, once its defences are
  // known (evaluateBuild works them out before the offence).
  if (condition === 'noEnergyShieldPool') {
    if (!context.defence) {
      return 1;
    }
    return context.defence.energyShield > 0 ? 0 : 1;
  }
  // Unholy Might is one buff: minions that always have it (Unnatural Strength) gain nothing from a chance to gain it.
  if (condition === 'minionUnholyMightOnHit' && context.flags.has('minionsHaveUnholyMight')) {
    return 0;
  }
  if (condition === 'onCrit' || condition === 'recentCrit') {
    if (branch.crit) {
      return condition === 'recentCrit' ? 0.95 : branch.critChance;
    }
    if (condition === 'recentCrit' && context.flags.has('elementalOverload') && branch.critChance >= 0.08) {
      return 0.85; // Elemental Overload only needs an occasional crit
    }
    return 0;
  }
  if (condition === 'nonCrit') {
    return branch.crit ? 1 - branch.critChance : 1;
  }
  if (condition === 'noRecentCrit') {
    return branch.crit ? 0.05 : 1; // a crit build has always crit recently
  }
  if (condition === 'totem') {
    return context.tags.has('totem') ? 1 : 0;
  }
  if (condition === 'stationary') {
    return context.tags.has('channel') || context.tags.has('totem') ? 1 : 0.35;
  }
  if (condition === 'channel') {
    return context.tags.has('channel') ? 1 : 0;
  }
  if (condition === 'dualWield' || condition === 'shield') {
    return context.tags.has(condition) ? 1 : 0;
  }
  // The main skill puts no elemental ailment on the enemy when Elemental Focus supports it, or when it never hits
  // (Righteous Fire's and Scorching Ray's burning isn't an ignite): then only another source does.
  const elementalAilment = ELEMENTAL_AILMENT_OF_CONDITION[condition];
  if (elementalAilment && !skillInflictsOwnAilment(context, elementalAilment)) {
    return ailmentUptimeFromOtherSource(context, elementalAilment);
  }
  if (condition === 'enemyChilled' && context.shares.cold > 0.3) {
    return 0.9;
  }
  // Ignite needs fire damage and shock lightning damage (unless "All Damage can Ignite/Shock"): a build without that
  // damage leaves none of it on the enemy. It counted 40% for everyone, so a physical attack build took Fire Mastery's
  // "100% increased Damage with Hits against Ignited Enemies" (in 28% of builds, 2026-11-25).
  if (condition === 'enemyIgnited' && !causesElementalAilment(context, 'fire', 'allDamageCanIgnite')) {
    return 0;
  }
  // Oath of Summer: "Hits that would Ignite instead Scorch" (a flag nothing used until 2026-12-04). The scorch holds
  // as often as the ignite would have.
  if (condition === 'enemyIgnited' && context.flags.has('noIgniteDamage')) {
    return ailmentUptimeFromOtherSource(context, 'ignite');
  }
  if (condition === 'scorched') {
    return context.shares.fire > 0.3 ? 0.9 : CONDITION_UPTIME.enemyIgnited;
  }
  if (condition === 'enemyShocked' && !causesElementalAilment(context, 'lightning', 'allDamageCanShock')) {
    return 0;
  }
  if (condition === 'enemyShocked' && context.shares.lightning > 0.3) {
    return 0.8;
  }
  // With "Non-Critical Strikes cannot inflict Ailments", a plan that doesn't crit leaves no ailment on the enemy.
  const inflictsAilments = !(context.flags.has('critOnlyAilments') && !branch.crit);
  if (!inflictsAilments && ['enemyChilled', 'enemyShocked', 'enemyIgnited', 'enemyPoisoned', 'enemyBleeding'].includes(condition)) {
    return 0;
  }
  // Fire Mastery's "Critical Strikes do not inherently Ignite" (2026-12-04): a build that doesn't plan ignite keeps
  // it up only by chance lines, the generic share, or by another source. Without either the enemy is never ignited:
  // the mastery's own "100% increased Damage with Hits against Ignited Enemies" counted 40% for a crit Pyroclast Mine
  // that couldn't ignite at all, and Path of Building rightly left "Is the enemy Ignited?" empty (a player's report,
  // 2026-12-06).
  // With a chance line, the ignite is up as often as one of the hits in its duration ignites (HITS_PER_SECOND): with
  // Flammability's 22.5% that is most of the fight, so Path of Building's box is ticked.
  if (condition === 'enemyIgnited' && context.flags.has('noCritIgnite') && context.ailment !== 'ignite') {
    const fromChance = context.igniteChance > 0
      ? strongestAilmentUptime(Math.min(1, context.igniteChance / 100), HITS_PER_SECOND, AILMENT_RULES.ignite.duration)
      : 0;
    return Math.max(fromChance, ailmentUptimeFromOtherSource(context, 'ignite'));
  }
  // The build's stance (stanceOf): its lines hold in it and not in the other; without a stance buff, half the time.
  if (condition === STANCES.blood.condition || condition === STANCES.sand.condition) {
    if (!context.stance) {
      return CONDITION_UPTIME.other;
    }
    return STANCES[context.stance].condition === condition ? 1 : 0;
  }
  // Precursor's Release: whether the armour piece has no gems (gemlessSlotsOf).
  if (condition.startsWith(GEMLESS_PREFIX)) {
    return context.gemlessSlots && context.gemlessSlots.has(condition.slice(GEMLESS_PREFIX.length)) ? 1 : 0;
  }
  if (condition === 'enemyIgnited' && (context.shares.fire > 0.3 || context.ailment === 'ignite')) {
    return 0.9;
  }
  if (condition === 'enemyPoisoned' && context.ailment === 'poison') {
    return 1;
  }
  if (condition === 'enemyBleeding' && context.ailment === 'bleed') {
    return 1;
  }
  // Crimson Dance's bleeding cannot be Aggravated.
  if (condition === 'aggravatedBleed') {
    if (context.flags.has('crimsonDance')) {
      return 0;
    }
    return 1;
  }
  if (condition === 'lowLife' && context.flags.has('lifeCappedAtLowLife')) {
    return 1;
  }
  if (condition === 'lowLife' && context.defence && context.defence.lowLifeByReservation) {
    return 1;
  }
  // Frostmage: its added damage grows with the mana reserved, as Archmage's with the mana left (the build's own once
  // its defences are known; the reference's reserves none).
  if (condition === 'reservedMana') {
    const reserved = context.defence ? Math.max(0, (context.defence.mana || 0) - (context.defence.unreservedMana || 0)) : 0;
    return Math.min(UNRESERVED_MANA_FACTOR_MAX, reserved / UNRESERVED_MANA_REFERENCE);
  }
  if (condition === 'unreservedMana') {
    const unreserved = context.defence ? context.defence.unreservedMana : UNRESERVED_MANA_REFERENCE;
    return Math.min(UNRESERVED_MANA_FACTOR_MAX, unreserved / UNRESERVED_MANA_REFERENCE);
  }
  if (condition === 'accuracyAboveLife') {
    return accuracyAboveLifeUptime(context);
  }
  if (condition === 'armourEnergyShieldGear') {
    return context.armourEnergyShieldGear ? 1 : 0;
  }
  if (condition in OWN_SITUATION_CONDITIONS) {
    return OWN_SITUATION_CONDITIONS[condition](context);
  }
  // "while Unbound": only the Raider's Avatar of the Wilds gains Unbound Fury (unboundAvatar). It held 30% of the time
  // for every build until 2026-12-04 (the lines are on Raider nodes, so few others could take them).
  if (condition === 'unbound' && !context.flags.has('unboundAvatar')) {
    return 0;
  }
  if (condition === 'arcaneSurge' && context.tags.has('spell')) {
    return 0.7;
  }
  if (condition in CONDITION_UPTIME) {
    return CONDITION_UPTIME[condition];
  }
  return CONDITION_UPTIME.other;
}

function regeneratedLifePerSecond(life, totals, flags) {
  // "You cannot Regenerate or Recoup Life", "You have no Life Regeneration" (2026-12-04).
  if (flags.has('vaalPact') || flags.has('noLifeRegen')) {
    return 0;
  }
  const scaledRegeneration = (life * totals.lifeRegenPercent / 100 + totals.lifeRegenFlat) * totals.lifeRegenMore;
  const fixedRegeneration = life * totals.lifeRegenFixedPercent / 100;
  return scaledRegeneration + fixedRegeneration;
}

// ---------- offence ----------
function baseRate(context) {
  const skill = context.skill;
  if (context.isMinion) {
    return 1;
  }
  if (context.isDamageOverTime && !context.types.has('Damage')) {
    return 1;
  }
  const effectiveness = (skill.effectiveness || 100) / 100;
  if (context.types.has('Attack')) {
    return effectiveness * (skill.attackSpeedMultiplier || 100) / 100;
  }
  const castTime = skill.castTime && skill.castTime > 0 ? skill.castTime : 0.75;
  // A dampened rate: cast time matters, but base damage per cast mostly makes up for slow skills.
  return Math.sqrt(effectiveness * 0.75 / castTime);
}

function gemLevelGain(context) {
  if (context.isMinion) {
    return DAMAGE_PER_GEM_LEVEL.minion;
  }
  if (context.types.has('Attack')) {
    return DAMAGE_PER_GEM_LEVEL.attack;
  }
  if (context.isDamageOverTime) {
    return DAMAGE_PER_GEM_LEVEL.dot;
  }
  return DAMAGE_PER_GEM_LEVEL.spell;
}

function speedStatApplies(stat, context) {
  // A mine or trap is thrown at its own speed (minesOf and trapsOf count the throwing speed lines); attack and cast
  // speed don't reach it.
  if (throwsSkill(context)) {
    return false;
  }
  if (stat === 'speed') {
    return true;
  }
  if (context.isMinion) {
    return minionSpeedStatApplies(stat, context.minionTypes);
  }
  if (stat === 'castSpeed') {
    return context.tags.has('spell');
  }
  if (stat === 'attackSpeed') {
    return context.tags.has('attack');
  }
  return false;
}

// Minions cast faster with cast speed when they cast spells (Skeleton Mages, a spell spectre) and attack faster with
// attack speed when they attack. Minions whose types say neither keep attack speed, as before cast speed was read.
function minionSpeedStatApplies(stat, minionTypes) {
  const casts = minionTypes.has('Spell');
  if (stat === 'castSpeed') {
    return casts;
  }
  if (stat === 'attackSpeed') {
    return minionTypes.has('Attack') || !casts;
  }
  return false;
}

// The offence index of one branch (crit or not). Returns the index and each piece's contributions for the
// "why" notes.
// The base critical strike chance of the build's weapon attacks: the typical endgame base, or what a piece sets it to
// (Slayer's Overwhelm: "Base Critical Strike Chance for Attacks with Weapons is 8%", read since 2026-11 but used
// only from 2026-12-04). The weapon's own local crit lines still apply on top.
// Arcane Might: "Increases and Reductions to Spell Damage also apply to Attack Damage at that percentage of their
// value" (the tree's reminder text), for an attack build that has it (stat arcaneMight, its percentage). The spell
// lines don't reach an attack (effectCoverage), so each is weighed as the attack line it becomes.
const arcaneMightLinesByEffect = new WeakMap();

function spellIncreasesForAttacks(build, context, branch) {
  if (context.isMinion || !context.types.has('Attack')) {
    return 0;
  }
  let share = 0;
  const spellLines = [];
  for (const { effect, coverage } of reachingLinesOf(build, context)) {
    if (effect.stat === 'arcaneMight' && effect.kind === 'flat') {
      share += (effect.value || 0) * weightFromCoverage(effect, coverage, context, branch);
    }
  }
  if (share <= 0) {
    return 0;
  }
  for (const piece of piecesOf(build)) {
    for (const effect of piece.effects) {
      if (effect.kind === 'increased' && effect.stat === 'damage' && (effect.tags || []).includes('spell')) {
        spellLines.push(effect);
      }
    }
  }
  let increased = 0;
  for (const effect of spellLines) {
    let asAttack = arcaneMightLinesByEffect.get(effect);
    if (asAttack === undefined) {
      asAttack = { ...effect, tags: effect.tags.map(tag => (tag === 'spell' ? 'attack' : tag)) };
      arcaneMightLinesByEffect.set(effect, asAttack);
    }
    increased += (asAttack.value || 0) * effectWeight(asAttack, context, branch);
  }
  // A skill's own Arcane Might can exceed 100% ("150% Arcane Might"): the spell increases count that many times over.
  return increased * share / 100;
}

function attackBaseCritOf(build) {
  let base = ATTACK_WEAPON_BASE_CRIT;
  for (const piece of piecesOf(build)) {
    for (const effect of piece.effects) {
      if (effect.stat === 'baseCritAttacks' && effect.kind === 'flat' && (effect.subject || 'self') === 'self') {
        base = Math.max(base, effect.value || 0);
      }
    }
  }
  return base;
}

// parts: when given (damageOf), an object filled with the totals the index was built from, so the damage can be worked
// out in numbers from the same lines; the index itself is the same either way.
// The offence index. A skill that hits and leaves its own damage over time (Exsanguinate, Fire Trap, Essence Drain,
// Reap, Vortex: hitsAndDamagesOverTime) is scored on both since 2026-12-10, as its damage in numbers is: the damage
// over time through the skill's own view (offenceOfView, as before) and the hit through the hit's view (hitViewOf:
// crits, speed, every trap or mine dealing it, no lines for damage over time). Each part counts at its share of the
// bare skill's damage and is measured against the bare skill's own part (hitAndDotUnitsOf), so a bare build still
// scores 1 and each part grows with what scales it. Before, the index counted only the damage over time, so crits,
// cast speed and penetration did nothing for an Exsanguinate whose hit is most of its damage. parts (for the damage in
// numbers) stay the skill's own view's; the crit chance and the use speed are the hit's, since each cast is a hit.
function offenceOf(build, context, branch, parts = null) {
  const own = offenceOfView(build, context, branch, parts);
  if (!context.isDamageOverTime || !hitsAndDamagesOverTime(build, context)) {
    return own;
  }
  const hit = offenceOfView(build, hitViewOf(context), branch, null);
  const units = hitAndDotUnitsOf(build, context);
  if (units === null) {
    return own;
  }
  const value = units.dotShare * own.value / units.dot + units.hitShare * hit.value / units.hit;
  return { value: Math.max(value, 0.0001), critChance: hit.critChance, useSpeed: hit.useSpeed };
}

// The bare skill's two parts for the offence index: each view's value on the bare build (no pieces, as bareOffence
// builds it, without crits), and the shares of its damage per second the gem's own level-20 numbers give: its hit
// (the middle of its range) once per cast or cooldown, against its damage over time per second. null without both.
const hitAndDotUnitsCache = new Map();

function hitAndDotUnitsOf(build, context) {
  const key = build.skill.name + '|' + build.weapon + '|' + (build.ailment || '');
  if (hitAndDotUnitsCache.has(key)) {
    return hitAndDotUnitsCache.get(key);
  }
  const units = workOutHitAndDotUnits(build);
  hitAndDotUnitsCache.set(key, units);
  return units;
}

function workOutHitAndDotUnits(build) {
  const skill = build.skill;
  const hitPerUse = averageOfRanges(skill.baseDamage || {});
  const dotPerSecond = sumOfValues(skill.baseDotPerSecond || {});
  if (!(hitPerUse > 0) || !(dotPerSecond > 0)) {
    return null;
  }
  const castTime = skill.castTime > 0 ? skill.castTime : 0.75;
  const secondsPerUse = Math.max(castTime, skill.cooldown > 0 ? skill.cooldown : 0);
  const hitPerSecond = hitPerUse / secondsPerUse;
  const bare = { skill, ascendancy: NO_ASCENDANCY, weapon: build.weapon, ailment: build.ailment,
    supports: [], notables: [], keystones: [], uniques: [], buffs: [], flasks: [] };
  const bareContext = contextOf(bare);
  bareContext.everyHitLands = true;
  const dot = offenceOfView(bare, bareContext, NO_CRIT_BRANCH, null).value;
  const hit = offenceOfView(bare, hitViewOf(bareContext), NO_CRIT_BRANCH, null).value;
  if (!(dot > 0) || !(hit > 0)) {
    return null;
  }
  const hitShare = hitPerSecond / (hitPerSecond + dotPerSecond);
  return { hit, dot, hitShare, dotShare: 1 - hitShare };
}

function offenceOfView(build, context, branch, parts = null) {
  // A build without a planned tree gets the fixed allowance in its place.
  const allowance = build.tree ? null : TREE_ALLOWANCE;
  let solvedFigures = SOLVED_GEAR_ALLOWANCE;
  if (build.gear && wornGear(build).items.some(item => item.slot === 'weapon')) {
    solvedFigures = SOLVED_GEAR_WITH_WEAPON_ALLOWANCE;
  }
  const gearFigures = build.gear ? solvedFigures : { increased: GEAR_INCREASED_DAMAGE, speed: GEAR_INCREASED_SPEED,
    dotMultiplier: GEAR_DOT_MULTIPLIER, critIncreased: GEAR_INCREASED_CRIT, critMultiplier: GEAR_CRIT_MULTIPLIER };
  let increased = gearFigures.increased + (allowance ? allowance.increased : 0);
  let more = 1;
  let speedIncreased = gearFigures.speed + (allowance ? allowance.speed : 0);
  let speedMore = 1;
  let critIncreased = branch.crit ? gearFigures.critIncreased + (allowance ? allowance.critIncreased : 0) : 0;
  let critMore = 1;
  const attackBaseCrit = attackBaseCritOf(build);
  let baseCrit = context.isMinion ? MINION_BASE_CRIT : (context.types.has('Attack') ? attackBaseCrit : (context.skill.baseCrit || 5));
  // Instruments of Justice: "Base Spell Critical Strike Chance of Spells is equal to that of Main Hand Weapon" (a flag
  // nothing used until 2026-12-04): the reference weapon's, as for attacks.
  if (!context.isMinion && context.types.has('Spell') && context.flags.has('spellCritFromWeapon')) {
    baseCrit = attackBaseCrit;
  }
  // An attack build's solved weapons: their physical hit, speed and local crit against the reference rare.
  const weaponFactors = attackWeaponFactors(build, context);
  if (weaponFactors) {
    baseCrit = (attackBaseCrit + weaponFactors.critFlat) * (1 + weaponFactors.critIncreased / 100);
  }
  let critMultiplier = BASE_CRIT_MULTIPLIER + (branch.crit ? gearFigures.critMultiplier + (allowance ? allowance.critMultiplier : 0) : 0);
  // The main skill's levels from its own level and every level line (withGemLevels counts them once, for its lines and
  // its damage alike).
  const levels = skillLevelsAboveData(build);
  let dotMultiplier = context.isDamageOverTime || context.ailment ? gearFigures.dotMultiplier + (allowance ? allowance.dotMultiplier : 0) : 0;
  let added = 0;
  let extra = 0;
  // The same extra damage by the type it is gained as ("as Extra Fire Damage"); 'any' when the line names no type.
  const extraByType = { any: 0 };
  const impale = { effect: 0, hits: 0, extra: 0, lockoutSeconds: 0 };
  // Base damage that is a share of a defence (Righteous Fire): the build's share against a bare character's.
  let baseFromDefence = 0;
  let referenceBaseFromDefence = 0;
  const resistanceDrop = { fire: 0, cold: 0, lightning: 0, chaos: 0, physical: 0 };
  let nonCritDamageLess = 0;
  // Maligaro's Virtuosity: "Your Critical Strike Multiplier is 300%" (2026-12-05), whatever increases it.
  let critMultiplierFixed = 0;
  // "Your Hits cannot Penetrate or ignore Elemental Resistances" (a unique's, 2026-12-04).
  const penetrationBlocked = context.flags.has('noElementalPenetration');
  // A hit that builds on an ailment deals two parts, the hit and the ailment it leaves: lines about the ailment or
  // damage over time scale only the second, and penetration (which works on hits only) only the first.
  const ailmentFromHits = hitsInflictAilment(context);
  const ailmentPart = { increased: 0, more: 1, durationIncreased: 0 };
  const ailmentResistanceDrop = { fire: 0, cold: 0, lightning: 0, chaos: 0, physical: 0 };
  // For damageOf only: the resistance lowered without penetration (exposure, curses), which is all a damage over time
  // skill gets, since penetration works on hits only.
  const dropWithoutPenetration = parts === null ? null : { fire: 0, cold: 0, lightning: 0, chaos: 0, physical: 0 };
  let takenIncreased = 0;
  // Chances to deal Double and Triple Damage (percent, doubleDamageFactor) and Lucky rolls (luckyRollRatio): the luck
  // of each damage type's roll, of crits' damage alone, and of the crit chance.
  let doubleDamageChance = 0;
  let tripleDamageChance = 0;
  const luckByType = {};
  const critLuckByType = {};
  let critChanceLuck = 0;
  for (const { effect, coverage } of reachingLinesOf(build, context)) {
    const weight = weightFromCoverage(effect, coverage, context, branch);
    if (weight === 0) {
      continue;
    }
    const value = (effect.value || 0) * weight;
    // A damage over time multiplier of the ailment's damage type scales all of it, however little of the hit is that
    // type ("+10% to Fire Damage over Time Multiplier" on a half-fire hit that ignites); another type's adds nothing.
    // Lines about the ailment of its damage type scale all of it the same way ("increased Burning Damage").
    if (ailmentFromHits && effect.stat === 'dotMulti') {
      if (damageTypesReachAilment(effect, context)) {
        dotMultiplier += (effect.value || 0) * ailmentConditionUptime(effect.condition, context, branch);
      }
      continue;
    }
    if (ailmentFromHits && effect.stat === 'damage' && isAilmentOnlyEffect(effect)) {
      if (!damageTypesReachAilment(effect, context)) {
        continue;
      }
      const ailmentValue = (effect.value || 0) * ailmentConditionUptime(effect.condition, context, branch);
      if (effect.kind === 'increased') {
        ailmentPart.increased += ailmentValue;
        continue;
      }
      if (effect.kind === 'more') {
        ailmentPart.more *= 1 + ailmentValue / 100;
        continue;
      }
    }
    // "25% increased Bleeding Duration", "15% increased Poison Duration" (read, but used by nothing until 2026-12-04):
    // more poisons on the enemy at once, a bleed or ignite kept up by fewer hits (ailmentsOnEnemy).
    if (ailmentFromHits && effect.stat === 'ailmentDuration' && effect.kind === 'increased') {
      ailmentPart.durationIncreased += value;
      continue;
    }
    if (ailmentFromHits && effect.stat === 'ailmentSpeed') {
      ailmentPart.more *= 1 + value / 100;
      continue;
    }
    if (ailmentFromHits && (effect.kind === 'exposure' || (effect.kind === 'resistance' && effect.subject === 'enemy'))) {
      dropResistance(ailmentResistanceDrop, effect, value);
    }
    if (effect.kind === 'perDefence') {
      const defence = context.defence ? context.defence[effect.defence] || 0 : null;
      if (effect.as === 'base') {
        // plusBase: the skill's own base damage beside the defence's share (Dark Bargain of Trarthus's hit), the same
        // for the build and the bare character.
        const ownBase = (effect.plusBase || 0) * weight;
        referenceBaseFromDefence += value / 100 * (REFERENCE_DEFENCE[effect.defence] || 0) + ownBase;
        baseFromDefence += value / 100 * (defence ?? REFERENCE_DEFENCE[effect.defence] ?? 0) + ownBase;
      } else if (defence !== null) {
        const amount = value * defence / (effect.per || 1);
        // "3% increased Spell Critical Strike Chance per 100 Player Maximum Life" (Rathpith Globe, 2026-12-05).
        if (effect.as === 'increased' && effect.stat === 'critChance') {
          critIncreased += amount;
        } else if (effect.as === 'increased') {
          increased += amount;
        } else if (effect.as === 'added') {
          added += amount;
        }
      }
    } else if (effect.stat === 'damage' && effect.kind === 'increased') {
      increased += value;
      // For damageOf: "Enemies take 10% increased Damage" is a multiplier of its own in the game, not one of your
      // increases (the index sums them together).
      if (dropWithoutPenetration !== null && effect.subject === 'enemy') {
        takenIncreased += value;
      }
    } else if (effect.stat === 'mana' && effect.kind === 'increased' && (effect.subject || 'self') === 'self' && context.flags.has('transfigurationOfMind')) {
      increased += value * TRANSFIGURATION_SHARE;
    } else if (effect.stat === 'life' && effect.kind === 'increased' && (effect.subject || 'self') === 'self' && context.flags.has('transfigurationOfBody') && context.types.has('Attack')) {
      increased += value * TRANSFIGURATION_SHARE;
    } else if (effect.stat === 'damage' && effect.kind === 'more' && effect.as === 'doubleDamage') {
      doubleDamageChance += value;
    } else if (effect.stat === 'damage' && effect.kind === 'more' && effect.as === 'tripleDamage') {
      tripleDamageChance += value;
    } else if (effect.kind === 'lucky' && effect.stat === 'critChance') {
      critChanceLuck = Math.max(-1, Math.min(1, critChanceLuck + value / 100));
    } else if (effect.kind === 'lucky' && effect.stat === 'damage') {
      addLuck(luckByType, effect, weight, context);
    } else if (effect.kind === 'lucky' && effect.stat === 'critDamage') {
      addLuck(critLuckByType, effect, weight, context);
    } else if (effect.stat === 'damage' && effect.kind === 'more') {
      more *= 1 + value / 100;
    } else if (effect.kind === 'increased' && speedStatApplies(effect.stat, context)) {
      speedIncreased += value;
    } else if (effect.kind === 'more' && speedStatApplies(effect.stat, context)) {
      speedMore *= 1 + value / 100;
    } else if (effect.stat === 'ailmentSpeed') {
      // Faster ailments only help damage that is an ailment or burns over time.
      if (context.isDamageOverTime || context.ailment) {
        more *= 1 + value / 100;
      }
    } else if (effect.stat === 'critChance' && effect.kind === 'increased') {
      critIncreased += value;
    } else if (effect.stat === 'critChance' && effect.kind === 'more') {
      critMore *= 1 + value / 100;
    } else if (effect.stat === 'baseCrit') {
      baseCrit += value;
    } else if (effect.stat === 'critMulti' && effect.kind === 'flat') {
      critMultiplier += value;
    } else if (effect.stat === 'gemLevel') {
      // Counted once, with the gem's level (skillLevelsAboveData above).
    } else if (effect.stat === 'dotMulti') {
      dotMultiplier += value;
    } else if (effect.kind === 'added' && effect.stat === 'damage') {
      added += value;
    } else if (effect.kind === 'extra' && effect.stat === 'damage') {
      const extraAmount = value * sourceShare(effect, context) * allowedShareOfTypes(effect, context);
      extra += extraAmount;
      addExtraByType(extraByType, effect, extraAmount);
    } else if (effect.kind === 'penetration' && penetrationBlocked) {
      continue;
    } else if (effect.kind === 'penetration' || effect.kind === 'exposure' || (effect.kind === 'resistance' && effect.subject === 'enemy')) {
      dropResistance(resistanceDrop, effect, value);
      if (dropWithoutPenetration !== null && effect.kind !== 'penetration') {
        dropResistance(dropWithoutPenetration, effect, value);
      }
    } else if (effect.stat === 'effect:impale' && effect.kind === 'increased') {
      impale.effect += value;
    } else if (effect.stat === 'impaleHits') {
      impale.hits += value;
    } else if (effect.stat === 'impaleExtra') {
      impale.extra += value;
    } else if (effect.stat === 'impaleLockout') {
      impale.lockoutSeconds = Math.max(impale.lockoutSeconds, value);
    } else if (effect.stat === 'nonCritDamageLess') {
      nonCritDamageLess = Math.max(nonCritDamageLess, value);
    } else if (effect.stat === 'critMultiplierFixed') {
      critMultiplierFixed = Math.max(critMultiplierFixed, effect.value || 0);
    } else if (effect.kind === 'more' && effect.stat === 'minionCount' && !context.minionCount) {
      // Congregation on a minion skill whose count the engine doesn't model: that many more minions read as that
      // much more damage, as before minions were counted.
      more *= 1 + value / 100;
    }
  }
  // Arcane Might (the Wand mastery): increases to spell damage also apply to the wand attack at its share.
  increased += spellIncreasesForAttacks(build, context, branch);
  // Rage: 1% more Attack Damage per Rage, and with Crave the Slaughter 1% increased Attack Speed per Rage too.
  if (context.rage > 0) {
    more *= 1 + context.rage / 100;
    if (context.flags.has('rageGrantsAttackSpeed')) {
      speedIncreased += context.rage;
    }
  }
  // Enmity's Embrace: hits penetrate fire resistance by the overcapped fire resistance, up to 200%.
  if (context.flags.has('penetrationFromOvercappedFire') && context.defence && !context.isDamageOverTime) {
    resistanceDrop.fire += Math.min(200, context.defence.overcappedFire || 0);
  }
  // Choir of the Storm: "Critical Strike Chance is increased by Overcapped Lightning Resistance" (2026-12-04).
  if (context.flags.has('critFromOvercappedLightning') && context.defence) {
    critIncreased += context.defence.overcappedLightning || 0;
  }
  if (critMultiplierFixed > 0 && branch.crit) {
    critMultiplier = critMultiplierFixed;
  }
  const critChanceBeforeLuck = Math.min(1, Math.max(0, baseCrit * (1 + critIncreased / 100) * critMore / 100));
  const critChance = luckyChance(critChanceBeforeLuck, critChanceLuck, context.flags);
  let critFactor = 1;
  // Damage over time never crits, and Critical Strike Multiplier never reaches an ailment: this is the hit's part.
  // Ailments gain from crits through their own lines ("from Critical Strikes") and Perfect Agony, below.
  const hits = !(context.isDamageOverTime && !context.types.has('Damage'));
  // Lucky and double damage are about hits: the hit's damage roll, against its plain average, and the share of hits
  // dealing double or triple damage.
  let luckFactor = 1;
  let critLuckFactor = 1;
  let doubleFactor = 1;
  if (hits) {
    luckFactor = luckyDamageFactor(build, context, luckByType);
    // "Your Damage with Critical Strikes is Lucky": crits' rolls take the better of their two lucks, not both.
    if (Object.keys(critLuckByType).length > 0) {
      const critLuck = { ...luckByType };
      for (const [type, luck] of Object.entries(critLuckByType)) {
        critLuck[type] = Math.max(critLuck[type] || 0, luck);
      }
      critLuckFactor = luckyDamageFactor(build, context, critLuck) / luckFactor;
    }
    doubleFactor = doubleDamageFactor(doubleDamageChance, tripleDamageChance);
    more *= luckFactor * doubleFactor;
  }
  if (branch.crit && hits) {
    let multiplier = critMultiplier;
    if (context.flags.has('noCritDamage')) {
      multiplier = 100;
    }
    multiplier *= critLuckFactor;
    critFactor = 1 + critChance * (multiplier / 100 - 1);
    // Bifurcated spell crits (Mystical Infusion): the chance is rolled twice, either roll crits and both double the
    // extra damage, so on average 1 + 2 x chance x (multiplier - 1).
    if (context.flags.has('bifurcatedSpellCrit') && context.types.has('Spell')) {
      critFactor = 1 + 2 * critChance * (multiplier / 100 - 1);
    }
  }
  // Shade of Solaris: "Critical Strikes deal no Damage" (2026-12-04): each crit's hit is lost, whichever way the build
  // is planned.
  if (hits && context.flags.has('critsDealNoDamage')) {
    critFactor = 1 - critChance;
  }
  // "Non-Critical Strikes deal 80% less Damage" (a unique's, 2026-12-04): the non-crits' share loses that much.
  if (hits && nonCritDamageLess > 0) {
    const nonCritKept = Math.max(0, 1 - nonCritDamageLess / 100);
    const critMultiplierUsed = branch.crit && !context.flags.has('noCritDamage') ? critMultiplier / 100 : 1;
    critFactor = critChance * critMultiplierUsed + (1 - critChance) * nonCritKept;
  }
  // The weapon's own attack speed and dual wielding's don't reach mines or traps, which are thrown at their own speed.
  // Action speed (the self-chill's) speeds up every action, the character's own uses among them; throws count it in
  // minesOf and trapsOf.
  if (!throwsSkill(context)) {
    speedMore *= actionSpeedOf(context);
  }
  if (weaponFactors && !throwsSkill(context)) {
    speedMore *= weaponFactors.speed;
  }
  if (hitsWithWeapon(context) && context.tags.has('dualWield') && !throwsSkill(context)) {
    speedMore *= 1 + DUAL_WIELD_ATTACK_SPEED_MORE / 100;
  }
  // The weapon's own damage (1 for the reference rare) plus added flat damage against the reference hit: for an
  // attack, the reference rare's hit on its weapon's base, so flat damage adds less to a two-hander's bigger hit.
  const weaponDamage = weaponFactors ? weaponFactors.damage : 1;
  const referenceWeapon = hitsWithWeapon(context) ? referenceWeaponOf(heldWeaponOf(build)) : null;
  const referenceHit = referenceWeapon ? referenceWeapon.hit : REFERENCE_HIT_DAMAGE;
  const hitFactor = context.isDamageOverTime || context.isMinion ? 1 : weaponDamage + Math.min(2, added * (context.skill.effectiveness || 100) / 100 / referenceHit);
  // The weapon base's damage per second (the reference rare on it) against the reference one-handed sword's: a
  // Karui Chopper hits harder than an Imperial Staff. It was left out, and each weapon was measured against its own
  // bare skill, so every weapon base counted the same and a staff's block cost it no damage (staves took 48% of melee
  // builds, 2026-11-25).
  const weaponBaseFactor = referenceWeapon ? referenceWeapon.damagePerSecond / referenceAttackDamagePerSecond() : 1;
  // A hit that inflicts an ailment gets its damage over time multiplier in the ailment's part, below.
  const dotFactor = context.isDamageOverTime || (context.ailment && !ailmentFromHits) ? 1 + dotMultiplier / 100 : 1;
  const levelFactor = 1 + gemLevelGain(context) * levels;
  // A mine or trap build's speed is its throws against the character's own uses (throwSpeedFactor).
  const throwSpeed = throwSpeedFactor(build, context);
  let speedFactor = (1 + speedIncreased / 100) * speedMore;
  if (throwSpeed !== null) {
    speedFactor = throwSpeed;
  }
  if (context.isDamageOverTime && !context.ailment) {
    speedFactor = 1;
  }
  // Proxies: the totems or one throw's mines or traps that each use the skill, and the Mirage Archers' damage on top.
  const proxyFactor = proxyDamageTimes(context) * cloneDamageTimes(context);
  const resistanceFactor = resistanceFactorOf(context, resistanceDrop);
  let impaleFactor = 1;
  let shockFactor = 1;
  if (hits) {
    const impaleHitsPerSecond = usesPerSecondOf(build, context, (1 + speedIncreased / 100) * speedMore) * proxyFactor;
    impaleFactor = impaleFactorOf(context, impale, impaleHitsPerSecond);
    shockFactor = shockFactorOf(build, context, branch, critChance, impaleHitsPerSecond);
  }
  // The hit's own damage (its types through the enemy's resistances, impaled) plus the extra damage gained as other
  // types, each through its own resistance (hitWithExtraFactor).
  const hitTypesFactor = hitWithExtraFactor(context, resistanceFactor, impaleFactor, extraByType, resistanceDrop);
  const defenceBaseFactor = referenceBaseFromDefence > 0 ? Math.max(0.1, baseFromDefence / referenceBaseFromDefence) : 1;
  const landedFactor = hits ? Math.pow(hitChanceOf(context), missCostExponentOf(build)) : 1;
  // Counted minions (spectres) each deal the damage, so the index grows with how many attack: the bare skill keeps
  // two at gem level 20, so a build with four doubles it. Support spectres don't attack (mainMinionsOf).
  const minionFactor = mainMinionsOf(build, context);
  let value = baseRate(context) * (1 + increased / 100) * more * critFactor * hitFactor * dotFactor * levelFactor
    * speedFactor * proxyFactor * hitTypesFactor * defenceBaseFactor * landedFactor
    * weaponBaseFactor * minionFactor * shockFactor;
  let ailmentModifiers = null;
  let ailmentHitsPerSecond = 0;
  if (ailmentFromHits) {
    // The hit's damage before crits and resistances, per second: what the ailment is a share of.
    const plainHitPerSecond = baseRate(context) * (1 + increased / 100) * more * hitFactor * levelFactor * speedFactor
      * proxyFactor * (1 + extra / 100) * defenceBaseFactor * landedFactor * weaponBaseFactor * minionFactor;
    ailmentHitsPerSecond = usesPerSecondOf(build, context, (1 + speedIncreased / 100) * speedMore) * proxyFactor;
    ailmentModifiers = { increased, ailmentPart, dotMultiplier, critMultiplier, critChance, branch,
      resistanceDrop: ailmentResistanceDrop };
    value += ailmentDamagePerSecond(context, plainHitPerSecond, ailmentHitsPerSecond, ailmentModifiers) * shockFactor;
  }
  // How much faster than its base the skill is used, which is also how much faster it spends mana: a damage-over-time
  // skill's speed doesn't raise its damage, but each cast still costs.
  const useSpeed = (1 + speedIncreased / 100) * speedMore;
  if (parts !== null) {
    Object.assign(parts, {
      branch, hits, increased, more, levels, levelFactor, critChance, critChanceBeforeLuck, critChanceLuck, critMultiplier,
      critFactor, critLuckFactor, luckFactor, doubleFactor, doubleDamageChance, tripleDamageChance, dotMultiplier, dotFactor,
      baseCrit, critIncreased, critMore, takenIncreased, ailmentResistanceDrop,
      added, extra, extraByType, resistanceDrop, dropWithoutPenetration, impaleFactor, shockFactor, speedFactor,
      proxyFactor, minionFactor, weaponDamage, baseFromDefence, ailmentFromHits, ailmentModifiers, ailmentHitsPerSecond,
      useSpeed,
    });
  }
  return { value: Math.max(value, 0.0001), critChance, useSpeed };
}

// The solved weapons' factors (public/buildgear.js, solvedWeaponFactors) for the build's own attacks; null for
// spells, minions and builds whose weapons aren't solved (the reference rare stands in).
function attackWeaponFactors(build, context) {
  if (!context.types.has('Attack') || context.isMinion) {
    return null;
  }
  // A unique weapon is weighed against the reference rare on the planned weapon's base.
  return solvedWeaponFactors(build, weaponBases ? weaponBases[heldWeaponOf(build)] || null : null);
}

// ---------- ailments inflicted by hits ----------
// A hit skill planned on an ailment (the wide search's ignite, bleeding and poison variants) deals its hit and the
// ailment the hit leaves. A damage-over-time skill and minions keep their single part.
function hitsInflictAilment(context) {
  if (!context.ailment || context.isMinion) {
    return false;
  }
  if (!AILMENT_RULES[context.ailment]) {
    return false;
  }
  return !context.isDamageOverTime || context.types.has('Damage');
}

// "increased Damage with Ignite", "Damage over Time": lines that scale only the ailment's part.
function isAilmentOnlyEffect(effect) {
  for (const tag of effect.tags || []) {
    if (AILMENT_TAGS.has(tag) || tag === 'dot') {
      return true;
    }
  }
  return false;
}

// A line about the ailment's damage ("Damage over Time Multiplier", "increased Damage with Ignite") reaches it when
// it names no damage type, or names the ailment's own.
function damageTypesReachAilment(effect, context) {
  const rule = AILMENT_RULES[context.ailment];
  const damageTags = [];
  for (const tag of effect.tags || []) {
    if (DAMAGE_TYPE_TAG_SET.has(tag)) {
      damageTags.push(tag);
    }
  }
  if (damageTags.length === 0) {
    return true;
  }
  const named = expandDamageTags(damageTags);
  for (const type of rule.damageTypes) {
    if (named.includes(type)) {
      return true;
    }
  }
  return false;
}

// A line's uptime for the ailment's part. "Ailments from Critical Strikes" lines hold for every ailment when only crits
// inflict them (Perfect Agony), not for the crit share of them.
function ailmentConditionUptime(condition, context, branch) {
  if (condition === 'onCrit' && context.flags.has('critOnlyAilments') && branch.crit) {
    return 1;
  }
  return conditionUptime(condition, context, branch);
}

// How often a hit inflicts the ailment. A build planned on an ailment is taken to apply it with every hit (its
// supports and lines give the chance); with "Non-Critical Strikes cannot inflict Ailments" (Perfect Agony) only crits
// do, so a plan that doesn't crit inflicts none.
function ailmentChanceOf(context, branch, critChance) {
  if (!context.flags.has('critOnlyAilments')) {
    return 1;
  }
  if (!branch.crit) {
    return 0;
  }
  return critChance;
}

// The share of the time an enemy has the ailment when only the strongest counts: the chance that at least one hit
// within its duration inflicted it.
function strongestAilmentUptime(chance, hitsPerSecond, duration) {
  if (chance >= 1) {
    return 1;
  }
  return 1 - Math.pow(1 - chance, hitsPerSecond * duration);
}

// How many of the ailment are on the enemy at once and dealing damage: one (the strongest, while it is up), the
// bleeds Crimson Dance keeps (see CRIMSON_DANCE_BLEEDS_KEPT), or every poison the hits inflict within its duration.
function ailmentsOnEnemy(context, rule, chance, hitsPerSecond, durationIncreased = 0) {
  const duration = rule.duration * Math.max(0, 1 + durationIncreased / 100);
  const inflictedWithinDuration = hitsPerSecond * chance * duration;
  if (rule.stacks) {
    return inflictedWithinDuration;
  }
  const uptime = strongestAilmentUptime(chance, hitsPerSecond, duration);
  if (context.ailment === 'bleed' && context.flags.has('crimsonDance')) {
    const kept = Math.min(CRIMSON_DANCE_MAX_BLEEDS, inflictedWithinDuration * CRIMSON_DANCE_BLEEDS_KEPT);
    return Math.max(uptime, kept);
  }
  return uptime;
}

// The ailment's damage per second, in the same units as the hit's part: a share of the plain hit (before crits and
// resistances) that inflicted it, scaled by its own lines and damage over time multiplier, against the enemy's
// resistances to its damage types (exposure and curses lower them; penetration works on hits only). With Perfect
// Agony its damage over time multiplier is the crit multiplier instead (the keystone's "is equal to").
// throughOfType: how much of a damage type gets through; the index's share against the enemy's base resistance, unless
// damageOf asks for the absolute share (damageThroughResistance).
function ailmentDamagePerSecond(context, plainHitPerSecond, hitsPerSecond, modifiers, throughOfType = resistanceFactorOfType) {
  const rule = AILMENT_RULES[context.ailment];
  const chance = ailmentChanceOf(context, modifiers.branch, modifiers.critChance);
  if (chance <= 0 || hitsPerSecond <= 0) {
    return 0;
  }
  // Oath of Summer: the hits scorch instead of igniting, so an ignite build deals no ignite damage.
  if (context.ailment === 'ignite' && context.flags.has('noIgniteDamage')) {
    return 0;
  }
  let dotMultiplier = modifiers.dotMultiplier;
  if (context.flags.has('perfectAgony')) {
    dotMultiplier = modifiers.critMultiplier - 100;
  }
  // Infused Toxins, "All Damage from Hits can Poison" (allDamageCanPoison, read but used by nothing until 2026-12-04):
  // the poison takes every type of the hit, as All Damage can Ignite does for ignite.
  let damageTypes = rule.damageTypes;
  if (context.ailment === 'poison' && context.flags.has('allDamageCanPoison')) {
    damageTypes = DAMAGE_TYPES;
  }
  // Blackflame: "Enemies Ignited by you take Chaos Damage instead of Fire Damage from Ignite" (2026-12-04): the fire
  // share of the hit, against the enemy's chaos resistance.
  const igniteAsChaos = context.ailment === 'ignite' && context.flags.has('igniteDealsChaos');
  let typeShare = 0;
  for (const type of damageTypes) {
    const resistedAs = igniteAsChaos && type === 'fire' ? 'chaos' : type;
    typeShare += (context.shares[type] || 0) * throughOfType(resistedAs, modifiers.resistanceDrop);
  }
  if (typeShare <= 0) {
    return 0;
  }
  const ownIncreased = (1 + (modifiers.increased + modifiers.ailmentPart.increased) / 100) / (1 + modifiers.increased / 100);
  const scale = ownIncreased * modifiers.ailmentPart.more * (1 + dotMultiplier / 100) * typeShare;
  const plainHit = plainHitPerSecond / hitsPerSecond;
  const onEnemy = ailmentsOnEnemy(context, rule, chance, hitsPerSecond, modifiers.ailmentPart.durationIncreased);
  return plainHit * rule.damagePerSecond * onEnemy * scale;
}

// ---------- accuracy ----------
// Whether the skill's hits can miss: attacks of your own can, unless something makes them unevadable.
function hitsCanMiss(context) {
  if (!context.types.has('Attack') || context.isMinion) {
    return false;
  }
  if (context.flags.has('neverMiss')) {
    return false;
  }
  return true;
}

// The share of the skill's hits that land (0.05 to 1). The bare reference (bareOffence) has every hit land, the
// skill's damage as listed, so a miss is a loss against it as it is beside a spell.
function hitChanceOf(context) {
  if (!hitsCanMiss(context) || context.everyHitLands) {
    return 1;
  }
  const accuracy = context.accuracy ?? 0;
  const chance = 1.25 * accuracy / (accuracy + ENEMY_EVASION_TERM);
  return Math.min(1, Math.max(MIN_HIT_CHANCE, chance));
}

// The build's accuracy rating: the character's own (level and Dexterity), the gear's, and the accuracy lines of its
// pieces that reach the skill, as flat x (1 + increased) x more. With options.ownRatingOnly, lines that hold only
// against some enemies ("50% more Accuracy Rating at Close Range") are left out: they apply to the hit against that
// enemy, not to the character's Accuracy Rating, which is what Precise Technique compares with life (Path of
// Building's sheet doesn't count them either; a player's report, 2026-12-01).
function accuracyOf(build, context, options = {}) {
  const allowance = build.tree ? null : TREE_ALLOWANCE;
  let flat = CHARACTER_ACCURACY + ACCURACY_PER_DEXTERITY * attributeSupplyOf(build).dex;
  // A solved attack weapon's accuracy lines are the gear's own; otherwise the weapon's line is assumed.
  if (build.gear && !attackWeaponFactors(build, context)) {
    flat += SOLVED_GEAR_WEAPON_ACCURACY;
  } else if (!build.gear) {
    flat += GEAR_ACCURACY;
  }
  let increased = allowance ? allowance.accuracyIncreased : 0;
  let more = 1;
  for (const piece of piecesOf(build)) {
    for (const effect of piece.effects) {
      if (effect.stat !== 'accuracy') {
        continue;
      }
      if (options.ownRatingOnly && conditionIsAboutTheEnemy(effect.condition)) {
        continue;
      }
      const weight = effectWeight(effect, context, NO_CRIT_BRANCH);
      if (weight === 0) {
        continue;
      }
      const value = (effect.value || 0) * weight;
      if (effect.kind === 'flat') {
        flat += value;
      } else if (effect.kind === 'increased') {
        increased += value;
      } else if (effect.kind === 'more') {
        more *= 1 + value / 100;
      }
    }
  }
  return Math.max(0, flat * (1 + increased / 100) * more);
}

// Conditions about the enemy hit rather than the character: where it stands (close range) and what state it is in.
function conditionIsAboutTheEnemy(condition) {
  if (!condition) {
    return false;
  }
  if (condition === 'closeRange' || condition === 'perEnemyInCloseRange' || condition === 'rareOrUnique') {
    return true;
  }
  return condition.startsWith('enemy');
}

// Precise Technique's "if Accuracy Rating is higher than Maximum Life": holds or not once both are known; before
// that (the planner's first look at a piece) it counts as an ordinary condition. The rating is the character's own
// (context.accuracyRating), without lines that hold only against some enemies.
function accuracyAboveLifeUptime(context) {
  const rating = context.accuracyRating ?? context.accuracy;
  if (rating === undefined || !context.defence) {
    return CONDITION_UPTIME.other;
  }
  return rating > context.defence.life ? 1 : 0;
}

// What Impale adds to the hits, as a factor: each hit also deals the stored share of every Impale on the enemy. The
// Impales on an enemy you keep hitting are the impaling hits among the last few (chance x Impales each inflicts x
// hits each lasts), no more than 5. Physical damage after conversion is what is stored. With a lockout (The Impaler)
// the count is impalesUnderLockout's instead.
function impaleFactorOf(context, impale, hitsPerSecond) {
  if (!(context.impaleChance > 0) || !(context.shares.physical > 0)) {
    return 1;
  }
  const impalesPerImpalingHit = 1 + impale.extra;
  const hitsEachLasts = IMPALE_HITS + impale.hits;
  let impalesOnEnemy = Math.min(MAX_IMPALES, context.impaleChance * impalesPerImpalingHit * hitsEachLasts);
  if (impale.lockoutSeconds > 0) {
    impalesOnEnemy = impalesUnderLockout(context.impaleChance, impalesPerImpalingHit, hitsEachLasts, impale.lockoutSeconds,
      hitsPerSecond);
  }
  const storedShare = IMPALE_STORED_SHARE * (1 + impale.effect / 100);
  return 1 + context.shares.physical * storedShare * impalesOnEnemy;
}

// The Impales on the enemy, averaged over the hits, when an impaling hit locks the enemy out of Impales for some
// seconds (The Impaler). One cycle is the hits during the lockout plus the hits it takes to impale again (one over the
// chance); the burst covers the hits it lasts, at most the whole cycle. A fast hitter spends the burst in a fraction
// of a second and hits a bare enemy for the rest of the lockout; a slow one keeps most of it. The burst is still held
// to MAX_IMPALES: the tree text adds Impales per hit, not room for them. Our estimate: it leaves out the Impales' own
// time limit and assumes the build impales again as soon as the lockout ends.
function impalesUnderLockout(chance, impalesPerImpalingHit, hitsEachLasts, lockoutSeconds, hitsPerSecond) {
  const burst = Math.min(MAX_IMPALES, impalesPerImpalingHit);
  const hitsPerCycle = Math.max(0, hitsPerSecond) * lockoutSeconds + 1 / chance;
  const hitsCovered = Math.min(hitsEachLasts, hitsPerCycle);
  return burst * hitsCovered / hitsPerCycle;
}

// The share of the hit a "Gain X% of <type> Damage as Extra" line is taken from: that type at its own conversion
// step, before it converts (convertedDamage).
function sourceShare(effect, context) {
  const sources = expandDamageTags(effect.from || []);
  if (sources.length === 0) {
    return 1;
  }
  const shares = context.sharesBeforeConversion || context.shares;
  let share = 0;
  for (const source of sources) {
    share += shares[source];
  }
  return Math.min(1, share);
}

function dropResistance(resistanceDrop, effect, value) {
  const types = expandDamageTags(effect.tags || []);
  // Exposure and curses are written as negative resistances ("-20% to Cold Resistance"); penetration as positive, so
  // its sign is kept: a negative penetration is the enemy resisting more (your auras on it, treacheryPieceOf).
  const amount = effect.kind === 'penetration' ? value : Math.abs(value);
  for (const type of types) {
    resistanceDrop[type] += amount;
  }
}

// Extra damage gained as a named type ("Gain 39% of Physical Damage as Extra Fire Damage"), split evenly over the
// types a line names ("as Extra Elemental Damage"); a line naming none goes under 'any'.
function addExtraByType(extraByType, effect, amount) {
  const types = expandDamageTags(effect.tags || []);
  if (types.length === 0) {
    extraByType.any += amount;
    return;
  }
  for (const type of types) {
    extraByType[type] = (extraByType[type] || 0) + amount / types.length;
  }
}

// The hit with its extra damage, as a factor. The skill's own damage is measured against the enemy's base resistance
// to its own types (resistanceFactorOf: a fire skill isn't marked down for being fire), and impaled. Extra damage of
// another type is not the skill's own: it goes through the enemy's resistance to that type, against how much of the
// skill's own damage gets through at base resistance. So in a physical build Added Fire's extra fire meets the
// enemy's 40% fire resistance (0.6 of the physical it is gained from) and isn't impaled, since Impale stores only
// physical damage. Extra physical is impaled. A line naming no type keeps the hit's own reading.
function hitWithExtraFactor(context, resistanceFactor, impaleFactor, extraByType, resistanceDrop) {
  let factor = resistanceFactor * impaleFactor;
  factor += (extraByType.any / 100) * resistanceFactor * impaleFactor;
  const ownThroughAtBase = ownDamageThroughAtBase(context);
  for (const type of DAMAGE_TYPES) {
    const amount = extraByType[type] || 0;
    if (amount === 0) {
      continue;
    }
    let through = damageThroughResistance(type, resistanceDrop) / ownThroughAtBase;
    if (type === 'physical') {
      through *= impaleFactor;
    }
    factor += (amount / 100) * through;
  }
  return factor;
}

// The share of one damage type's damage the enemy's resistance lets through (physical: all of it).
function damageThroughResistance(type, resistanceDrop) {
  if (type === 'physical') {
    return 1;
  }
  const base = type === 'chaos' ? ENEMY_CHAOS_RESISTANCE : ENEMY_ELEMENTAL_RESISTANCE;
  const resistance = Math.max(-50, base - resistanceDrop[type]);
  return (100 - resistance) / 100;
}

// How much of the skill's own damage gets through the enemy's base resistances, its types weighed by their shares.
function ownDamageThroughAtBase(context) {
  const noDrop = { fire: 0, cold: 0, lightning: 0, chaos: 0, physical: 0 };
  let through = 0;
  let shareTotal = 0;
  for (const type of DAMAGE_TYPES) {
    const share = context.shares[type] || 0;
    through += share * damageThroughResistance(type, noDrop);
    shareTotal += share;
  }
  if (shareTotal <= 0 || through <= 0) {
    return 1;
  }
  return through / shareTotal;
}

function resistanceFactorOf(context, resistanceDrop) {
  let factor = 0;
  for (const type of DAMAGE_TYPES) {
    const share = context.shares[type];
    if (share === 0) {
      continue;
    }
    if (type === 'physical') {
      factor += share;
      continue;
    }
    factor += share * resistanceFactorOfType(type, resistanceDrop);
  }
  return factor;
}

// How much of one damage type's damage gets through the enemy's resistance, against an enemy at its base resistance.
function resistanceFactorOfType(type, resistanceDrop) {
  if (type === 'physical') {
    return 1;
  }
  const base = type === 'chaos' ? ENEMY_CHAOS_RESISTANCE : ENEMY_ELEMENTAL_RESISTANCE;
  const resistance = Math.max(-50, base - resistanceDrop[type]);
  return (100 - resistance) / (100 - base);
}

// Tries the crit and non-crit ways of building the same pieces and keeps the better one.
// The weapon bases by weapon tag (set by prepareMechanics from the mechanics file).
let weaponBases = null;

// The one-handed melee weapons a shield build may hold: its reference is the best of their bases.
const SHIELD_HAND_WEAPONS = ['sword', 'axe', 'mace', 'claw', 'dagger'];

// The reference rare (REFERENCE_RARE_WEAPON) on a weapon kind's base: its physical hit, attacks per second and their
// product. null without weapon bases or for a kind the data has no base for.
function referenceWeaponOf(weapon) {
  if (!weaponBases) {
    return null;
  }
  if (weapon === 'shield') {
    let best = null;
    for (const handWeapon of SHIELD_HAND_WEAPONS) {
      const candidate = referenceWeaponOf(handWeapon);
      if (candidate !== null && (best === null || candidate.damagePerSecond > best.damagePerSecond)) {
        best = candidate;
      }
    }
    return best;
  }
  const base = weaponBases[weapon];
  if (!base) {
    return null;
  }
  const flat = RARE_WEAPON_FLAT_PHYSICAL * (isTwoHandedWeapon(weapon) ? TWO_HANDED_FLAT_FACTOR : 1);
  const hit = ((base.physicalMin + base.physicalMax) / 2 + flat) * (1 + (RARE_WEAPON_INCREASED_PHYSICAL + WEAPON_QUALITY) / 100);
  const attacksPerSecond = base.attackSpeed * (1 + RARE_WEAPON_ATTACK_SPEED / 100);
  return { hit, attacksPerSecond, damagePerSecond: hit * attacksPerSecond };
}

// Lucky and Unlucky rolls (2026-12-11), as the game and Path of Building roll them: Lucky takes the better of two
// rolls, Unlucky the worse, Azadi Crest's extremeLuck the best or worst of three, and Runegraft of Stability's
// unexcitingLuck the middle of three. They were fixed sizes until then (40% more crit chance, 10% more damage), which
// a Deadeye's lucky 98% crit chance or a wide lightning hit got badly wrong.

// The most-to-least damage ratio of a hit of each damage type whose skill has no range of its own: the median over
// the skills' base damage (a spell's 1,000 to 1,500 is 1.5; lightning's is wider, 3). Set by prepareMechanics.
let typicalRollSpread = {};
// For a type no skill deals.
const DEFAULT_ROLL_SPREAD = 1.5;

function rollSpreadsOfSkills(skills) {
  const ratiosByType = {};
  for (const skill of skills) {
    for (const [type, range] of Object.entries(skill.baseDamage || {})) {
      if (Array.isArray(range) && range.length === 2 && range[0] > 0 && range[1] >= range[0]) {
        if (!ratiosByType[type]) {
          ratiosByType[type] = [];
        }
        ratiosByType[type].push(range[1] / range[0]);
      }
    }
  }
  const spreads = {};
  for (const [type, ratios] of Object.entries(ratiosByType)) {
    ratios.sort((first, second) => first - second);
    spreads[type] = ratios[Math.floor(ratios.length / 2)];
  }
  return spreads;
}

// The most-to-least ratio of one damage type of the build's hit: the skill's own range of it, for an attack's physical
// damage its weapon base's, otherwise the typical one.
function rollSpreadOf(build, context, type) {
  const range = (context.skill.baseDamage || {})[type];
  if (Array.isArray(range) && range.length === 2 && range[0] > 0 && range[1] >= range[0]) {
    return range[1] / range[0];
  }
  if (type === 'physical' && hitsWithWeapon(context) && weaponBases) {
    const base = weaponBases[heldWeaponOf(build)];
    if (base && base.physicalMin > 0 && base.physicalMax >= base.physicalMin) {
      return base.physicalMax / base.physicalMin;
    }
  }
  return typicalRollSpread[type] || DEFAULT_ROLL_SPREAD;
}

// How many rolls a Lucky or Unlucky roll takes the better or worse of.
function luckyRollsOf(flags) {
  return flags.has('extremeLuck') ? 3 : 2;
}

// The average of a damage roll between 1 and spread with the given luck (1 lucky on every hit, 0.25 on a quarter of
// them, negative unlucky) against the plain average. The better of n even rolls averages (1 + n x spread) / (n + 1),
// the worse (n + spread) / (n + 1); the middle of three is the plain average.
function luckyRollRatio(spread, luck, flags) {
  if (luck === 0 || flags.has('unexcitingLuck')) {
    return 1;
  }
  const rolls = luckyRollsOf(flags);
  const middle = (1 + spread) / 2;
  const better = (1 + rolls * spread) / (rolls + 1);
  const worse = (rolls + spread) / (rolls + 1);
  const rolled = luck > 0 ? better : worse;
  return 1 + Math.min(1, Math.abs(luck)) * (rolled / middle - 1);
}

// A chance (0 to 1) rolled with the given luck: lucky succeeds unless every roll fails, unlucky only if every roll
// succeeds, and the middle of three succeeds with 3p^2 - 2p^3.
export function luckyChance(chance, luck, flags) {
  if (luck === 0 || !(chance > 0)) {
    return chance;
  }
  let rolled;
  if (flags.has('unexcitingLuck')) {
    rolled = 3 * chance * chance - 2 * chance * chance * chance;
  } else if (luck > 0) {
    rolled = 1 - Math.pow(1 - chance, luckyRollsOf(flags));
  } else {
    rolled = Math.pow(chance, luckyRollsOf(flags));
  }
  return chance + Math.min(1, Math.abs(luck)) * (rolled - chance);
}

// The block chance the damage taken is worked out with (BLOCK_CONSISTENCY_POWER). Good luck adds nothing; bad luck, a
// unique's price, still counts.
export function steadyBlockChance(chance, luck, flags) {
  let counted = chance;
  if (luck < 0) {
    counted = luckyChance(chance, Math.max(-1, luck), flags);
  }
  return Math.pow(counted, BLOCK_CONSISTENCY_POWER);
}

// The hit's damage with its luck by damage type, against the plain hit: each type's share of the hit at its own
// spread.
function luckyDamageFactor(build, context, luckByType) {
  let total = 0;
  let lucky = 0;
  for (const [type, share] of Object.entries(context.shares || {})) {
    if (!(share > 0)) {
      continue;
    }
    total += share;
    lucky += share * luckyRollRatio(rollSpreadOf(build, context, type), luckByType[type] || 0, context.flags);
  }
  return total > 0 ? lucky / total : 1;
}

// A Lucky damage line's luck added to each damage type it names (all of them when it names none). Its weight counts
// the share of the hit its types are (effectCoverage); the luck is the rest of it, the share of rolls and the
// condition's uptime.
function addLuck(luckByType, effect, weight, context) {
  const namesTypes = (effect.tags || []).some(tag => DAMAGE_TYPE_TAG_SET.has(tag));
  const named = namesTypes ? expandDamageTags(effect.tags) : DAMAGE_TYPES;
  let typesShare = 1;
  if (namesTypes) {
    typesShare = Math.min(1, named.reduce((sum, type) => sum + (context.shares[type] || 0), 0));
  }
  if (!(typesShare > 0)) {
    return;
  }
  const luck = (effect.value ?? 100) / 100 * weight / typesShare;
  for (const type of named) {
    luckByType[type] = Math.max(-1, Math.min(1, (luckByType[type] || 0) + luck));
  }
}

// Chances to deal Double and Triple Damage (percent), as the game adds them: each kind's chances add up to 100%, a
// hit that deals triple damage isn't also doubled, and the hit is on average 1 + double + 2 x triple times itself.
// They were each a "more" multiplier until 2026-12-11, so two 30% chances read as 69%, not 60%, and Paradoxica's double
// damage doubled again with every other chance.
function doubleDamageFactor(doubleChance, tripleChance) {
  const triple = Math.min(100, Math.max(0, tripleChance)) / 100;
  let double = Math.min(100, Math.max(0, doubleChance)) / 100;
  double = Math.max(0, double - triple * double);
  return 1 + double + 2 * triple;
}

// Whether the skill's damage is the weapon's hit: an attack of the build's own, not a minion's or a degen.
function hitsWithWeapon(context) {
  return context.types.has('Attack') && !context.isMinion && !context.isDamageOverTime;
}

function bestOffence(build, context) {
  // Crits that deal no extra damage (Perfect Agony) still decide a crit-only ailment build, so it tries both ways.
  const critsStillMatter = context.flags.has('noCritDamage') && context.flags.has('critOnlyAilments') && hitsInflictAilment(context);
  if (context.flags.has('neverCrit') || (context.flags.has('noCritDamage') && !critsStillMatter)) {
    const plain = offenceOf(build, context, { crit: false, critChance: 0.1 });
    const elementalOverloadProbe = offenceOf(build, context, { crit: false, critChance: plain.critChance });
    return { value: elementalOverloadProbe.value, crit: false, critChance: plain.critChance,
      useSpeed: elementalOverloadProbe.useSpeed, branch: { crit: false, critChance: plain.critChance } };
  }
  const probe = offenceOf(build, context, { crit: true, critChance: 0.3 });
  const crit = offenceOf(build, context, { crit: true, critChance: probe.critChance });
  const plain = offenceOf(build, context, { crit: false, critChance: probe.critChance });
  // branch: the one the kept value was worked out on, so damageOf can work it out again in numbers.
  if (crit.value > plain.value) {
    return { value: crit.value, crit: true, critChance: crit.critChance, useSpeed: crit.useSpeed,
      branch: { crit: true, critChance: probe.critChance } };
  }
  return { value: plain.value, crit: false, critChance: plain.critChance, useSpeed: plain.useSpeed,
    branch: { crit: false, critChance: probe.critChance } };
}

// ---------- defence: effective hit points ----------
// The defence index is the build's effective HP, its pool over the share of a reference boss hit it takes, divided
// by the effective HP of a character with no defensive pieces at all (so 1 is "nothing but gear"). It is an
// estimate for comparing builds, not what Path of Building would show: every number below is our own.

// The reference hit: a pinnacle boss's big slam or spell, split by damage type, half of them attacks. poe.ninja's
// sampled top characters (Allflame, 2026-11-11) survive a median largest hit of about 13,000 (10% under 5,900), so
// 10,000 is a hit a ready build has to take.
const REFERENCE_HIT = 10000;
// Damage taken from mana before life is capped here so a pile of lines can't make life endless (the game has no cap
// that we know of; 90% leaves life ten times its size, more than any build stacks).
const MANA_BEFORE_LIFE_CAP = 90;
const FROST_SHIELD_SHARE = 0.5;
const FROST_SHIELD_GROWTH_SECONDS = 4 * 0.3;
const HIT_SHARES = { physical: 0.5, fire: 0.4 / 3, cold: 0.4 / 3, lightning: 0.4 / 3, chaos: 0.1 };
const ATTACK_SHARE = 0.5;
const MONSTER_ACCURACY = 2000; // a level 83 boss, roughly
// What every endgame character has before its build's own pieces: life at level 92 (38 + 12 a level, poewiki's Life
// page), and rare gear. Strength's life is the build's own (ATTRIBUTE_BONUS_EFFECTS); this figure held about 200
// Strength's 108 for every build before (2026-12-03). A life build wears armour or evasion bases with life on them; an
// energy shield build wears ES bases.
const CHARACTER_LIFE = 38 + 12 * 92;
const REFERENCE_STRENGTH = 216; // the reference character's (referenceHp): 108 life, which CHARACTER_LIFE held before
const GEAR_LIFE = 700; // about +90 life on each of eight rare items
const GEAR_DEFENCE_RATING = 3000; // armour and/or evasion of life bases, before any increase
const GEAR_ENERGY_SHIELD = 1600; // energy shield of ES bases with flat ES, before any increase
const GEAR_CHAOS_RESISTANCE = 20;
const MAX_RESISTANCE = 75;
const RESISTANCE_CEILING = 90;
const SHIELD_BLOCK = 25; // a shield's own chance to block
// Dual wielding's inherent bonuses (3.25: "+20% chance to Block Attack Damage and 10% more Attack Speed", up from
// +15% block, which was all the model had; the speed was missing until 2026-11-25).
const DUAL_WIELD_ATTACK_BLOCK = 20;
const DUAL_WIELD_ATTACK_SPEED_MORE = 10;
// Maximum mana: a level 92 character has 34 + 6 a level, and 1 more for each 2 intelligence. With the fixed gear
// figures, rare gear adds GEAR_MANA (a few mana rolls); solved gear adds its own lines.
const CHARACTER_MANA = 34 + 6 * 92;
const MANA_PER_INTELLIGENCE = 0.5;
const GEAR_MANA = 150;
// ---------- mana upkeep: paying for the main skill ----------
// Each use of the main skill costs its gem's level-20 cost times each linked support's cost multiplier, more or less
// by the build's cost lines and divided by its cost efficiency (cost x 100 / (100 + efficiency), GGG's 3.26 notes).
// Over a fight the build regains mana from regeneration, mana leech, mana on hit and mana on kill; what it can't
// pay for, it can't cast. So a build may reserve nearly all its mana when the rest pays for its skill, and the
// pieces that lower the cost or raise the upkeep (cost efficiency, less cost, mana regeneration, cost paid with life,
// leech of the right damage type, mana on hit) earn their place by the casting they keep going.
// Every character regenerates 1.75% of maximum mana per second (the game's base rate, as poewiki gives it).
const BASE_MANA_REGEN_PERCENT = 1.75;
// Leech recovers at most 20% of maximum mana per second (the game's cap); each 1% leeched is taken to recover
// LEECH_RATE_PER_PERCENT of the pool per second while hitting, as for life.
const MAX_MANA_LEECH_RATE = 20;
// Enemies killed per second while the mana matters: many while mapping, none while a boss stands (our estimate).
const MANA_KILLS_PER_SECOND = 0.5;
// The fight the upkeep is measured over: unreserved mana carries the first casts, regained mana the rest. A long
// boss phase (our estimate): a short one would let any big pool pass, a very long one would ignore the pool.
const UPKEEP_WINDOW_SECONDS = 20;
// Skills paid for on placement, not on every hit: a totem's skill costs nothing, and the totem is placed again when
// it expires. Totems last 8 seconds (Spell Totem, Ballista Totem, Shockwave Totem and the ballista skills say so;
// Totem duration modifiers aren't counted). Brands are cast again as they expire or move to a new target (our
// estimate).
const TOTEM_DURATION_SECONDS = 8;
const BRAND_CASTS_PER_SECOND = 0.5;
const DEFAULT_CAST_TIME = 0.75;
// A skill paid with life (Lifetap, Blood Magic, Transfusion) spends at most this share of life before what comes back
// has to keep up: life spent on casting isn't there to take the next hit (our estimate).
const LIFE_COST_BUFFER_SHARE = 0.25;
// A life sacrifice (Dark Bargain of Trarthus's half of life) may take the build down to half its life before life has
// to come back for the next one (our estimate: a sacrifice takes half at once, so the first one always fits).
const LIFE_SACRIFICE_BUFFER_SHARE = 0.5;
const DEFAULT_ATTACKS_PER_SECOND = 1.5; // a weapon the data has no base for
// With the fixed gear figures, rare gear's increased mana regeneration: an amulet and two rings with a regeneration
// roll each (our estimate). Solved gear brings its own lines instead.
const GEAR_MANA_REGEN_INCREASED = 80;
// Without a planned tree, its increased mana regeneration: a few regeneration nodes on the way (our estimate, like
// TREE_ALLOWANCE). A planned tree brings its own nodes instead.
const TREE_MANA_REGEN_INCREASED = 60;
// A build that can't pay for one use from what isn't reserved can't use its skill: its damage counts at this share,
// which is nothing to the score but still orders such builds for the search.
const UNPAYABLE_SHARE = 0.01;

// Lines that grow with unreserved mana (Archmage) are read at this much unreserved mana and scaled by the build's own.
const UNRESERVED_MANA_REFERENCE = 1000;
// No more than this many times the reference: a mana-stacked Archmage build reaches about 8000 unreserved mana.
const UNRESERVED_MANA_FACTOR_MAX = 8;
// Stacking: a build that commits early to one stat (mana for Archmage and Transfiguration of Mind, life for
// Righteous Fire, energy shield, armour or evasion for the pieces that turn them into damage, an attribute for the
// lines counted per so much of it) chooses its supports, uniques, tree and rare gear for it. Until its gear is solved,
// it is taken to have this much more of the stat, what a committed tree and gear add over a usual endgame build (our
// estimates; for an attribute, a usual build carries about 200 to 300 of each and a stacker over 1,000 of its own).
// Then the real figures decide, and the committed plan is kept only where it scores best.
const STACKING_EXTRA = { mana: 3000, life: 3000, energyShield: 5000, armour: 30000, evasion: 30000,
  strength: 1000, dexterity: 1000, intelligence: 1000 };
// The attribute each attribute commitment stacks, by the short name the engine counts attributes with.
const STACKED_ATTRIBUTE = { strength: 'str', dexterity: 'dex', intelligence: 'int' };
const STACKING_STAT_OF_ATTRIBUTE = { str: 'strength', dex: 'dexterity', int: 'intelligence' };
// A commitment is planned when it raises the plan's score by this much at the assumed extra (our estimate: below it
// the stat is a side benefit, not an archetype).
const STACKING_MIN_GAIN = 1.1;
// Transfiguration of Mind (Divine Guidance, Crown of the Pale King): increases to maximum mana also apply to damage
// at 30% of their value; Transfiguration of Body does the same with maximum life for attack damage (GGG's tree text).
const TRANSFIGURATION_SHARE = 0.3;
// Recovery counts for a short window: what comes back in the second before the next big hit.
const RECOVERY_SECONDS = 1;
// Endurance charges, for a build with a way to gain them: 3, plus any added maximum, each 4% physical damage
// reduction (the game's values; their +4% elemental resistances add nothing while resistances are capped).
const BASE_ENDURANCE_CHARGES = 3;
// Frenzy and Power Charges, for a build with a way to gain them: 3 of each, plus any added maximum. Each Frenzy Charge
// gives 4% more damage and 4% increased attack and cast speed, each Power Charge 50% increased critical strike chance
// (poewiki's Charge page, https://www.poewiki.net/wiki/Charge; the power charge value from the 3.x patch notes,
// "Power Charges now provide 50% increased Critical Strike Chance per Power Charge"). A build counts its maximum
// throughout, like its Endurance Charges: a source "on kill" keeps them while mapping, less well against a boss.
const BASE_FRENZY_CHARGES = 3;
const BASE_POWER_CHARGES = 3;
const CHARGE_BONUS_EFFECTS = [
  { kind: 'more', stat: 'damage', value: 4, condition: 'perFrenzyCharge' },
  { kind: 'increased', stat: 'speed', value: 4, condition: 'perFrenzyCharge' },
  { kind: 'increased', stat: 'critChance', value: 50, condition: 'perPowerCharge' },
];
// What the attributes give of themselves (poewiki's Attributes page): each 2 Strength 1 life and each 5 Strength 1%
// increased melee physical damage; each 5 Dexterity 1% increased evasion rating; each 5 Intelligence 1% increased
// maximum energy shield. Dexterity's accuracy (ACCURACY_PER_DEXTERITY) and Intelligence's mana
// (MANA_PER_INTELLIGENCE) are counted where accuracy and mana are. These count through "per attribute" lines
// (perAttributeTimes), so an attribute commitment's assumed extra (STACKING_EXTRA) reaches them: a Strength stacker's
// life is part of why it stacks Strength.
const ATTRIBUTE_BONUS_EFFECTS = [
  { kind: 'flat', stat: 'life', value: 1, condition: 'perAttribute:str:2' },
  { kind: 'increased', stat: 'damage', tags: ['physical', 'melee'], value: 1, condition: 'perAttribute:str:5' },
  { kind: 'increased', stat: 'evasion', value: 1, condition: 'perAttribute:dex:5' },
  { kind: 'increased', stat: 'energyShield', value: 1, condition: 'perAttribute:int:5' },
];
const ATTRIBUTE_BONUS_EFFECTS_WITHOUT_DEXTERITY_EVASION = ATTRIBUTE_BONUS_EFFECTS.filter(effect => effect.stat !== 'evasion');
const PHYSICAL_REDUCTION_PER_ENDURANCE_CHARGE = 4;
const MAX_LEECH_RATE = 20; // % of life recovered per second from leech, the game's cap
const LEECH_RATE_PER_PERCENT = 4; // % of life per second each 1% leeched recovers while hitting, our estimate

// % of life a second that leech gives back while hitting: the leech lines at their rate, sped up by the leech rate
// lines, up to the cap (MAX_LEECH_RATE, raised or lowered by the cap lines: Eternal Youth halves it).
function leechRecoveryRate(totals) {
  const rate = scaled(totals.leechRate, totals.leech * LEECH_RATE_PER_PERCENT);
  const cap = scaled(totals.leechCap, MAX_LEECH_RATE);
  return Math.min(cap, rate);
}
// Recoup returns a hit's damage evenly over 4 seconds, so it is recovery, not less damage taken: of a hit taken as the
// recovery window (RECOVERY_SECONDS) opens, the window's share of the 4 seconds is back by its end. Recovery on block
// or on hit lands at once and counts in full, so recoup counts less than the same amount of instant recovery. It
// counted as up to 50% less damage taken before (2026-12-03), which put Stasis Prison's 90% in 7% of kept builds;
// players wear it in a few builds made for it, with a large pool behind it (a player's report).
const RECOUP_SECONDS = 4;
// Recoup only helps a build that lives through the hit: it counts in full when the build's largest survivable hit
// (maxHit) is at least two reference boss hits, and at (maxHit / that) squared below it (our estimate; the same
// squared shape as READY_LIFE).
const RECOUP_SURVIVED_HITS = 2;
const HITS_PER_SECOND = 3; // for "life gained on hit"
const HITS_TAKEN_PER_SECOND = 1; // a pinnacle boss's hits at the build, for recovery on block (our estimate)
// Energy shield recharge: 33.3% of maximum energy shield a second (the game's rate), once you go unhit for 2 seconds.
// Our estimate: in a boss fight that happens about 15% of the time at the base delay; a faster start raises it.
const ES_RECHARGE_RATE = 33.3;
const ES_RECHARGE_SHARE_AT_BASE_DELAY = 0.15;
const ES_RECHARGE_SHARE_MAX = 0.5;
const WICKED_WARD_RECHARGE_LONGER = 2;
// The life flask (the best one the data has, set by prepareMechanics): its life over its duration, a second of it in
// the window, since it is drunk when a hit lands.
let lifeFlaskBase = null;
function setLifeFlask(flask) {
  if (lifeFlaskBase?.life !== flask?.life || lifeFlaskBase?.duration !== flask?.duration) {
    lifeFlaskBase = flask;
    referenceEffectiveHp = null;
  }
}

// The life the life flask gives in the second after a hit: its instant share at once, the rest over its duration
// (shortened by recovery rate), a second of that. Without crafted lines this is its life over its duration, as
// before flask crafting (2026-12-01).
function lifeFlaskInWindow(totals) {
  const local = totals.lifeFlaskLocal;
  const amount = lifeFlaskBase.life * Math.max(0, 1 + local.amountRecovered / 100) * (1 + totals.flaskRecovery / 100);
  const instantShare = Math.min(1, local.instantShare / 100);
  const duration = lifeFlaskBase.duration / Math.max(0.01, 1 + local.recoveryRate / 100);
  const overTimeInWindow = Math.min(1, 1 / duration);
  return amount * instantShare + amount * (1 - instantShare) * overTimeInWindow;
}

// Players count on defences that are always there. A defensive line under a condition (a guard skill's buff,
// "if you haven't been hit recently", "while stationary") counts at its uptime, and then at half again: being
// safe only part of the time is what kills a build. Conditions that hold for a whole boss fight aren't discounted.
const INCONSISTENT_DEFENCE_FACTOR = 0.5;
const CONSISTENT_CONDITIONS = new Set(['perStack', 'perGrandSpectrum', 'perIntensity', 'perOverloadedIntensity', 'nearby', 'rareOrUnique', 'pinnaclePresence', 'recentSkill', 'recentSpell', 'fortify',
  'enemyCursed', 'flask', 'impale', 'perEnduranceCharge', 'perFrenzyCharge', 'perPowerCharge', 'perTotem', 'perMine', 'perPriorMine',
  // Warcries on Autoexertion exert at a steady rate through a fight (exertOf).
  'exerted', 'perExertingWarcry',
  // A build with life leech is leeching all through a fight (leeching).
  'leeching',
  // A stance holds until the build changes it (stanceOf).
  'bloodStance', 'sandStance']);
// Spell suppression below the cap is a gamble on each spell: of the 50 Allflame archetypes whose top characters
// poe.ninja sampled, 28 run under 10% and 13 at 90% or more; few sit in between. So suppression counts at its
// chance squared: 100% is worth all of it, 50% a quarter.
const SUPPRESSION_CONSISTENCY_POWER = 2;
// Block counts the same way (2026-12-25): the hits that get past it land whole, which an average hides. It is Path of
// Building's "EHP calc unlucky" setting on "Unlucky" (CalcDefence.lua), where every block chance is squared and lucky
// block adds nothing. Counted at its average, More Than Skill's lucky block (75% to 94%) made toughness five times as
// high and put Gladiator first for 117 of 138 skills (docs/build-calibration.md).
const BLOCK_CONSISTENCY_POWER = 2;
// A ready character has at least about 3,000 life, or, built on energy shield, about 5,000 of it: the lowest
// medians among poe.ninja's life archetypes are 2,300 to 3,000 (Allflame and Mirage), and its energy shield
// archetypes' 10th percentile is 4,000 to 7,000. Below that a build is one-shot whatever its mitigation, so its
// effective HP is cut by the square of how far short the better of the two falls. Life and energy shield aren't
// added for this: 1,700 life with 4,000 energy shield is neither a life build nor an energy shield one.
// Foulborn Choir of the Storm: "Mana is increased by 1% per 3% Overcapped Lightning Resistance" (3.30's items; the
// wiki's mod still says 4%).
const MANA_PER_OVERCAPPED_LIGHTNING = 1 / 3;
// "Gain Maximum Life instead of Maximum Energy Shield from Equipped Armour Items": all of it (The Apostate), or half
// with "at 50% of the value" (The Covenant's vestigial line).
function esToLifeShareOf(flags) {
  return flags.has('esToLifeAtHalf') ? 0.5 : 1;
}
const READY_LIFE = 3000;
const READY_ENERGY_SHIELD = 5000;
const DEFENCE_STATS = new Set(['esPerReservedLife', 'ownResistance', 'lifeOnBlock', 'energyShieldOnBlock', 'mana', 'frostShieldPool', 'nonChaosEsBypass', 'chaosEsProtected', 'selfBurnLife', 'selfBurnEnergyShield', 'lifeTakenPerAttack', 'life', 'energyShield', 'armour', 'evasion', 'defences', 'block', 'spellBlock', 'suppress',
  'suppressPrevent', 'damageTakenLess', 'physicalReduction', 'elementalReduction', 'maxResistance', 'recoup', 'lifeRegen', 'lifeRegenFixed',
  'lifeRegenFlat', 'esRegen', 'esRegenFlat', 'leech', 'onHitRecovery', 'maxBlock', 'maxSpellBlock', 'blockedHitTaken', 'spellBlockPerOvercappedBlock', 'lifeToEnergyShield', 'lifeConvertedToEnergyShield',
  'damageTaken', 'manaToEnergyShield', 'resistance', 'shieldDefences', 'enduranceCharge', 'enduranceCharges',
  'enduranceChargeGenerator', 'minimumEnduranceCharges', 'esRecharge', 'esRechargeStart', 'flaskRecovery',
  'leechRate', 'leechCap', 'manaBeforeLife', 'armourAppliesTo', 'manaToLifeRecovery', 'primalAegisPerNotable',
  'energyShieldOnBlockFromArmour', 'flatDamageTakenFromHits', 'blockIncreased', 'frostShieldDrain']);

// Every defensive line of the build summed by what it changes. Only your own lines count; support and minion
// lines are about the skill or the minions.
function defenceTotals(build, context) {
  const totals = {
    life: { flat: 0, increased: 0, more: 1 }, energyShield: { flat: 0, increased: 0, more: 1 },
    armour: { flat: 0, increased: 0, more: 1 }, evasion: { flat: 0, increased: 0, more: 1 },
    mana: { flat: 0, increased: 0, more: 1 },
    block: 0, spellBlock: 0, suppress: 0, suppressPrevent: 50, maxBlock: 0, maxSpellBlock: 0, blockedHitTaken: 0, spellBlockPerOvercappedBlock: 0,
    physicalReduction: 0, elementalReduction: 0, maxResistance: { fire: 0, cold: 0, lightning: 0, chaos: 0 },
    chaosResistance: build.gear ? CAMPAIGN_RESISTANCE_PENALTY : GEAR_CHAOS_RESISTANCE, gearSolved: Boolean(build.gear),
    resistance: { fire: 0, cold: 0, lightning: 0 },
    // "50% less Cold Resistance" (Tempered by War) and "reduced" ones: the resistance itself is multiplied.
    ownResistance: { fire: { increased: 0, more: 1 }, cold: { increased: 0, more: 1 }, lightning: { increased: 0, more: 1 } },
    // The Ivory Tower: flat energy shield per 100 reserved life (effectiveHp adds it once the reservation is known).
    esPerReservedLife: 0,
    takenMultiplier: { physical: 1, fire: 1, cold: 1, lightning: 1, chaos: 1 },
    takenAttackMultiplier: 1, takenIncreased: { physical: 0, fire: 0, cold: 0, lightning: 0, chaos: 0 },
    lifeRegenPercent: 0, lifeRegenFlat: 0, lifeRegenMore: 1, lifeRegenFixedPercent: 0, esRegenPercent: 0, esRegenFlat: 0, leech: 0, recoup: 0, onHit: 0,
    lifeAsEnergyShield: 0, lifeConvertedToEnergyShield: 0, manaAsEnergyShield: 0, shieldDefences: 0, enduranceSource: false, enduranceMaximum: 0,
    esRecharge: { increased: 0, more: 1 }, esRechargeStart: 0, flaskRecovery: 0,
    // The life flask's crafted lines (public/buildflasks.js): amount, recovery rate and instant share.
    lifeFlaskLocal: craftLocalOf(build.lifeFlaskCraft),
    leechRate: { flat: 0, increased: 0, more: 1 }, leechCap: { flat: 0, increased: 0, more: 1 },
    selfBurnLife: 0, selfBurnEnergyShield: 0, lifeTakenPerAttack: 0, overcappedFire: 0, overcappedLightning: 0, frostShieldPool: 0, nonChaosEsBypass: 0,
    // The share of chaos damage kept on energy shield (Shavronne's Wrappings 100); the rest goes past it to life.
    chaosEsProtected: 0,
    // Frost Shield's energy shield lost each second while it grows.
    frostShieldDrain: 0,
    // "50% of Physical Damage taken as Fire Damage": shown on the card, not yet counted in the effective HP.
    takenAs: [],
    // "Recover 4% of Life when you Block": percent of the pool for each block.
    lifeOnBlock: 0, energyShieldOnBlock: 0,
    // The share of each hit taken from mana before life, in percent (Mind over Matter's 40, a helmet's while Focused).
    manaBeforeLife: 0,
    // "15% of Armour also applies to Chaos Damage taken from Hits", by damage type, in percent of the armour.
    armourAppliesTo: { fire: 0, cold: 0, lightning: 0, chaos: 0 },
    // The Agnostic: percent of mana a second sacrificed to recover life while hurt.
    manaToLifeRecovery: 0,
    // Primal Aegis: elemental damage it takes per notable allocated, and the pool that makes (primalAegisOf).
    primalAegisPerNotable: 0, primalAegis: 0,
    // Aegis Aurora: energy shield recovered on block, in percent of armour.
    energyShieldOnBlockFromArmour: 0,
    // "12% increased Chance to Block": multiplies the attack block chance (a shield's line).
    blockIncreased: 0,
    // "-150 Fire Damage taken from Hits": the flat change to each hit's part of that type (negative is less).
    flatTakenFromHits: { physical: 0, fire: 0, cold: 0, lightning: 0, chaos: 0 },
    // Dual wielding blocks attacks on its own (DUAL_WIELD_ATTACK_BLOCK).
    dualWield: context.tags.has('dualWield'),
  };
  for (const piece of piecesOf(build)) {
    for (const effect of piece.effects) {
      if (effect.stat === 'damageTakenAs' && (effect.subject || 'self') === 'self') {
        totals.takenAs.push({ from: effect.from || [], to: effect.tags || [], value: effect.value || 0, condition: effect.condition || null });
        continue;
      }
      if ((effect.subject || 'self') !== 'self' || !DEFENCE_STATS.has(effect.stat) || effect.kind === 'penetration') {
        continue;
      }
      if (effect.stat === 'enduranceCharges' && effect.kind === 'limit') {
        totals.enduranceMaximum += effect.value || 0;
        continue;
      }
      if (effect.stat.startsWith('enduranceCharge') || effect.stat === 'minimumEnduranceCharges') {
        if (isEnduranceSource(effect)) {
          totals.enduranceSource = true;
        }
        continue;
      }
      if (!(effect.requires || []).every(required => hasTag(context.tags, required))) {
        continue;
      }
      // Leech with a scope ("Physical Attack Damage Leeched as Life") recovers only from damage of that kind, the
      // way mana leech pays for skills (upkeepLinesOf): nothing for a spell.
      if (effect.stat === 'leech' && (effect.tags || []).length > 0 && effectWeight(effect, context, NO_CRIT_BRANCH) === 0) {
        continue;
      }
      let amount = (effect.value || 0) * conditionUptime(effect.condition, context, { crit: false, critChance: 0 });
      // Recoup of one damage type comes back from that type's share of the reference hit; damage of one type taken from
      // mana covers that type's share.
      if ((effect.stat === 'recoup' || effect.stat === 'manaBeforeLife') && (effect.tags || []).length > 0) {
        amount *= shareOfHit(damageTypesNamed(effect.tags));
      }
      if (effect.condition && !isConsistentCondition(effect.condition)) {
        amount *= INCONSISTENT_DEFENCE_FACTOR;
      }
      // The Apostate, The Covenant's vestigial line: the armour pieces' energy shield is life instead.
      if (effect.fromArmourItem && effect.stat === 'energyShield' && context.flags.has('esToLife')) {
        addDefenceLine(totals, { ...effect, stat: 'life' }, amount * esToLifeShareOf(context.flags));
        continue;
      }
      addDefenceLine(totals, effect, amount);
    }
  }
  totals.primalAegis = totals.primalAegisPerNotable * notablesAllocated(build);
  // The enemy's actions slowed by the build's chills (chillSlowOf): fewer hits at the build a second.
  const chillSlow = context.shares ? chillSlowOf(build, context) : 0;
  if (chillSlow > 0) {
    addDefenceLine(totals, { stat: 'damageTakenLess' }, chillSlow);
  }
  if (totals.enduranceSource) {
    // The charges the build keeps (contextOf, chargesKept); a bare context (the reference character) has none counted.
    const enduranceCharges = context.enduranceCharges ?? BASE_ENDURANCE_CHARGES + totals.enduranceMaximum;
    totals.physicalReduction += enduranceCharges * PHYSICAL_REDUCTION_PER_ENDURANCE_CHARGE;
  }
  // Tasalio: fire resistance lines also count for cold and lightning at half their value.
  if (context.flags.has('fireResistanceShared')) {
    totals.resistance.cold += totals.resistance.fire / 2;
    totals.resistance.lightning += totals.resistance.fire / 2;
  }
  if (totals.gearSolved) {
    totals.overcappedFire = CAMPAIGN_RESISTANCE_PENALTY + totals.resistance.fire - maximumResistanceOf(totals, context.flags, 'fire', true);
    totals.overcappedLightning = CAMPAIGN_RESISTANCE_PENALTY + totals.resistance.lightning - maximumResistanceOf(totals, context.flags, 'lightning', true);
  }
  totals.overcappedFire = Math.max(0, totals.overcappedFire);
  totals.overcappedLightning = Math.max(0, totals.overcappedLightning);
  // Foulborn Choir of the Storm: increased mana by the lightning resistance over the cap.
  if (context.flags.has('manaFromOvercappedLightning')) {
    totals.mana.increased += totals.overcappedLightning * MANA_PER_OVERCAPPED_LIGHTNING;
  }
  // The Formless Flame: armour increased by overcapped fire resistance.
  if (context.flags.has('armourFromOvercappedFire')) {
    totals.armour.increased += totals.overcappedFire;
  }
  return totals;
}

// Notables the build allocates, its ascendancy's and the tree's; a build without a planned tree counts
// TREE_NOTABLES_ASSUMED for the tree (our estimate: the generator's finished trees of about 110 points carry 16 to 22).
const TREE_NOTABLES_ASSUMED = 18;

function notablesAllocated(build) {
  const treeNotables = build.tree ? (build.tree.notables || []).length : TREE_NOTABLES_ASSUMED;
  return treeNotables + (build.notables || []).length;
}

// The reference hit's shares by the type it is taken as: "50% of Cold and Lightning Damage taken as Fire Damage"
// (Tempered by War) moves half of the cold and lightning shares to fire, where fire resistance meets them. Lines under a
// condition stay on the card only. A type's lines move no more than all of it (the game scales them down together when
// they add up to more); what moves isn't moved again. Until 2026-12-03 these lines were shown on the card and counted
// nowhere.
function hitSharesTaken(takenAs) {
  const shares = { ...HIT_SHARES };
  if (!takenAs || takenAs.length === 0) {
    return shares;
  }
  const movedFrom = {};
  for (const line of takenAs) {
    if (line.condition) {
      continue;
    }
    for (const type of damageTypesNamed(line.from)) {
      movedFrom[type] = (movedFrom[type] || 0) + line.value;
    }
  }
  for (const line of takenAs) {
    if (line.condition) {
      continue;
    }
    const targets = damageTypesNamed(line.to);
    for (const type of damageTypesNamed(line.from)) {
      const scale = Math.min(1, 100 / Math.max(1e-9, movedFrom[type]));
      const moved = HIT_SHARES[type] * line.value / 100 * scale;
      shares[type] -= moved;
      for (const target of targets) {
        shares[target] += moved / targets.length;
      }
    }
  }
  return shares;
}

// The share of the reference hit that is of these damage types.
function shareOfHit(types) {
  let share = 0;
  for (const type of types) {
    share += HIT_SHARES[type] || 0;
  }
  return share;
}

// The damage types a line about damage taken names; all of them when it names none.
function damageTypesNamed(tags) {
  const named = [];
  for (const tag of tags || []) {
    if (tag === 'elemental') {
      named.push(...ELEMENTS);
    } else if (HIT_SHARES[tag] !== undefined) {
      named.push(tag);
    }
  }
  return named.length ? named : Object.keys(HIT_SHARES);
}

function addDefenceLine(totals, effect, amount) {
  const stat = effect.stat;
  if (stat === 'manaBeforeLife') {
    totals.manaBeforeLife += amount;
    return;
  }
  if (stat === 'armourAppliesTo') {
    for (const type of damageTypesNamed(effect.tags)) {
      if (type !== 'physical') {
        totals.armourAppliesTo[type] += amount;
      }
    }
    return;
  }
  if (stat === 'manaToLifeRecovery') {
    totals.manaToLifeRecovery += amount;
    return;
  }
  if (stat === 'primalAegisPerNotable') {
    totals.primalAegisPerNotable += amount;
    return;
  }
  if (stat === 'blockIncreased') {
    totals.blockIncreased += amount;
    return;
  }
  if (stat === 'energyShieldOnBlockFromArmour') {
    totals.energyShieldOnBlockFromArmour += amount;
    return;
  }
  if (stat === 'flatDamageTakenFromHits') {
    for (const type of damageTypesNamed(effect.tags)) {
      totals.flatTakenFromHits[type] += amount;
    }
    return;
  }
  if (stat === 'life' || stat === 'energyShield' || stat === 'armour' || stat === 'evasion' || stat === 'mana') {
    addScaling(totals[stat], effect.kind, amount);
    return;
  }
  if (stat === 'defences') {
    for (const rating of ['armour', 'evasion', 'energyShield']) {
      addScaling(totals[rating], effect.kind, amount);
    }
    return;
  }
  if (stat === 'resistance') {
    // Elemental resistances are taken as capped by gear, so more of them only goes over the cap, which counts for
    // lines that read overcapped fire resistance; chaos resistance isn't capped by gear.
    const tags = effect.tags || [];
    if (tags.includes('chaos')) {
      totals.chaosResistance += amount;
    }
    if (effect.kind === 'resistance' && !effect.condition && (tags.includes('fire') || tags.includes('elemental'))) {
      totals.overcappedFire += amount;
    }
    if (effect.kind === 'resistance' && !effect.condition && (tags.includes('lightning') || tags.includes('elemental'))) {
      totals.overcappedLightning += amount;
    }
    // Resistance lines as they add up, for builds whose gear is solved (the solver caps them, or doesn't). A line per
    // counted minion (Bonemeld's -2% per minion) holds as steadily as the count, so it adds up too.
    const steadyCondition = !effect.condition || effect.condition.startsWith(PER_OWN_MINION);
    if (effect.kind === 'resistance' && steadyCondition) {
      for (const element of ELEMENTS) {
        if (tags.includes(element) || tags.includes('elemental')) {
          totals.resistance[element] += amount;
        }
      }
    }
    return;
  }
  if (stat === 'ownResistance') {
    for (const element of damageTypesNamed(effect.tags)) {
      if (totals.ownResistance[element] === undefined) {
        continue;
      }
      if (effect.kind === 'more') {
        totals.ownResistance[element].more *= Math.max(0, 1 + amount / 100);
      } else if (effect.kind === 'increased') {
        totals.ownResistance[element].increased += amount;
      }
    }
    return;
  }
  if (stat === 'esPerReservedLife') {
    totals.esPerReservedLife += amount;
    return;
  }
  if (stat === 'maxResistance') {
    const tags = effect.tags && effect.tags.length ? effect.tags : ['elemental'];
    for (const type of damageTypesNamed(tags)) {
      if (totals.maxResistance[type] !== undefined) {
        totals.maxResistance[type] += amount;
      }
    }
    return;
  }
  if (stat === 'damageTaken') {
    // A line about damage taken from attacks only meets the attack half of the hits.
    if ((effect.tags || []).includes('attack')) {
      if (effect.kind === 'more') {
        totals.takenAttackMultiplier *= 1 + amount / 100;
      }
      return;
    }
    for (const type of damageTypesNamed(effect.tags)) {
      if (effect.kind === 'more') {
        totals.takenMultiplier[type] *= 1 + amount / 100;
      } else {
        totals.takenIncreased[type] += amount;
      }
    }
    return;
  }
  if (stat === 'damageTakenLess') {
    // "X% less damage taken" (a negative value is more damage taken).
    for (const type of Object.keys(HIT_SHARES)) {
      totals.takenMultiplier[type] *= 1 - amount / 100;
    }
    return;
  }
  const simple = {
    block: 'block', spellBlock: 'spellBlock', suppress: 'suppress', suppressPrevent: 'suppressPrevent',
    maxBlock: 'maxBlock', maxSpellBlock: 'maxSpellBlock', blockedHitTaken: 'blockedHitTaken', spellBlockPerOvercappedBlock: 'spellBlockPerOvercappedBlock', physicalReduction: 'physicalReduction',
    elementalReduction: 'elementalReduction', lifeRegenFlat: 'lifeRegenFlat', esRegenFlat: 'esRegenFlat',
    leech: 'leech', recoup: 'recoup', onHitRecovery: 'onHit', lifeOnBlock: 'lifeOnBlock', energyShieldOnBlock: 'energyShieldOnBlock', lifeToEnergyShield: 'lifeAsEnergyShield', lifeConvertedToEnergyShield: 'lifeConvertedToEnergyShield',
    manaToEnergyShield: 'manaAsEnergyShield', shieldDefences: 'shieldDefences',
  };
  if (stat === 'esRecharge') {
    addScaling(totals.esRecharge, effect.kind, amount);
    return;
  }
  if (stat === 'esRechargeStart') {
    totals.esRechargeStart += amount;
    return;
  }
  // "increased total Recovery per second from Life Leech" (how fast the leeched life comes back) and "increased Maximum
  // total Life Recovery per second from Leech" (the cap on it): the vocabulary read neither until 2026-11-23.
  if (stat === 'leechRate' || stat === 'leechCap') {
    addScaling(totals[stat], effect.kind, amount);
    return;
  }
  if (stat === 'flaskRecovery') {
    if (effect.kind === 'increased') {
      totals.flaskRecovery += amount;
    }
    return;
  }
  if (stat === 'selfBurnLife' || stat === 'selfBurnEnergyShield' || stat === 'lifeTakenPerAttack' || stat === 'frostShieldPool' || stat === 'nonChaosEsBypass' || stat === 'chaosEsProtected' || stat === 'frostShieldDrain') {
    totals[stat] += amount;
    return;
  }
  // Life a second at a fixed share of life that no regeneration modifier scales (Time of Need: lifeRegenFixed in
  // scripts/mechanics_statements.py).
  if (stat === 'lifeRegenFixed') {
    totals.lifeRegenFixedPercent += amount;
    return;
  }
  if (stat === 'lifeRegen') {
    if (effect.kind === 'flat') {
      totals.lifeRegenPercent += amount;
    } else if (effect.kind === 'more') {
      totals.lifeRegenMore *= 1 + amount / 100;
    }
    return;
  }
  if (stat === 'esRegen') {
    if (effect.kind === 'flat') {
      totals.esRegenPercent += amount;
    }
    return;
  }
  if (simple[stat]) {
    totals[simple[stat]] += amount;
  }
}

function addScaling(scaling, kind, amount) {
  if (kind === 'flat') {
    scaling.flat += amount;
  } else if (kind === 'increased') {
    scaling.increased += amount;
  } else if (kind === 'more') {
    scaling.more *= 1 + amount / 100;
  }
}

function scaled(scaling, base) {
  return Math.max(0, (base + scaling.flat) * (1 + scaling.increased / 100) * scaling.more);
}

// The share of the reference hit that lands, for one gear choice. Mitigation (armour, resistances, damage
// reduction) and avoidance (evasion, block, suppression) both count at their expected value.
// The resistance an element sits at: the usual cap plus its maximum resistance lines, no more than 90%. With Valako
// (flag maxResSync) maximum fire resistance lines also raise cold and lightning.
// With solved gear, the resistance the build actually reaches (capped there); capOnly gives the cap itself.
function maximumResistanceOf(totals, flags, element, capOnly = false) {
  let maximum = totals.maxResistance[element];
  if (flags.has('maxResSync') && element !== 'fire') {
    maximum += totals.maxResistance.fire;
  }
  const cap = Math.min(RESISTANCE_CEILING, MAX_RESISTANCE + maximum);
  if (capOnly) {
    return cap;
  }
  const multiplier = ownResistanceMultiplierOf(totals, element);
  // Before the gear is solved, gear is taken to bring the resistance to its cap, and a multiplier then lowers it
  // (gear isn't assumed to overcap it to make up for one).
  if (!totals.gearSolved) {
    return cap * multiplier;
  }
  return Math.min(cap, (CAMPAIGN_RESISTANCE_PENALTY + totals.resistance[element]) * multiplier);
}

// "50% less Cold Resistance" (Tempered by War): what the build's own resistance to the element is multiplied by, 1
// without such lines. A resistance below zero isn't made less negative by it.
function ownResistanceMultiplierOf(totals, element) {
  const own = totals.ownResistance && totals.ownResistance[element];
  if (!own) {
    return 1;
  }
  return Math.max(0, 1 + own.increased / 100) * own.more;
}

// Righteous Fire's burn on you, per second: its share of life and energy shield, after fire resistance (damage over
// time, so no armour or other reduction).
function selfBurnPerSecond(totals, flags, life, energyShield) {
  const burned = life * totals.selfBurnLife / 100 + energyShield * totals.selfBurnEnergyShield / 100;
  if (burned <= 0) {
    return 0;
  }
  const fireTaken = (1 - maximumResistanceOf(totals, flags, 'fire') / 100) * totals.takenMultiplier.fire
    * Math.max(0, 1 + totals.takenIncreased.fire / 100);
  return burned * Math.max(0, fireTaken);
}

// Echoes of Creation's life taken on each attack (lifeTakenPerAttack, already once per exerting warcry), per second
// at the attack rate the exerts were counted at. It is physical damage but not a hit, so armour doesn't reduce it;
// the other physical damage reduction (endurance charges) and "damage taken" lines do (our understanding of the rule,
// not checked against a source).
function attackSelfDamagePerSecond(totals, life, context) {
  if (totals.lifeTakenPerAttack <= 0 || !context.exert) {
    return 0;
  }
  const physicalTaken = (1 - Math.min(90, totals.physicalReduction) / 100) * totals.takenMultiplier.physical
    * Math.max(0, 1 + totals.takenIncreased.physical / 100);
  return life * totals.lifeTakenPerAttack / 100 * context.exert.attacksPerSecond * Math.max(0, physicalTaken);
}

function shareTaken(totals, flags, armour, evasion, weapon) {
  return hitDefencesOf(totals, flags, armour, evasion, weapon).taken;
}

// The share of the reference hit taken (taken), and the parts it comes from, for the card: physical reduction,
// the chance to evade an attack, block, spell block and suppression (as chances, 0 to 1), the resistances, and the
// "more/less damage taken" lines as one multiplier over the hit's types.
function hitDefencesOf(totals, flags, armour, evasion, weapon) {
  const physicalHit = REFERENCE_HIT * HIT_SHARES.physical;
  const armourReduction = armour > 0 ? armour / (armour + 5 * physicalHit) * 100 : 0;
  // "Physical Damage Reduction is zero" (a unique's downside, 2026-12-05).
  const physicalReduction = flags.has('noPhysicalReduction') ? 0 : Math.min(90, armourReduction + totals.physicalReduction);
  const mitigated = {
    physical: 1 - physicalReduction / 100,
    chaos: flags.has('chaosInoculation') ? 0 : 1 - Math.min(MAX_RESISTANCE + totals.maxResistance.chaos, totals.chaosResistance) / 100,
  };
  for (const element of ELEMENTS) {
    let resistance = maximumResistanceOf(totals, flags, element);
    // "Lightning Resistance does not affect Lightning Damage taken" (2026-12-04).
    if (element === 'lightning' && flags.has('noLightningResistance')) {
      resistance = 0;
    }
    mitigated[element] = (1 - resistance / 100) * (1 - Math.min(90, totals.elementalReduction) / 100);
  }
  // Armour that also applies to another damage type (Unbreakable's chaos): that share of the armour against the type's
  // part of the reference hit, by the same formula as physical. Read into a stat nothing used until 2026-12-04.
  for (const [type, percent] of Object.entries(totals.armourAppliesTo)) {
    if (percent <= 0 || armour <= 0 || mitigated[type] === undefined) {
      continue;
    }
    const appliedArmour = armour * percent / 100;
    const typeHit = REFERENCE_HIT * HIT_SHARES[type];
    mitigated[type] *= 1 - Math.min(90, appliedArmour / (appliedArmour + 5 * typeHit) * 100) / 100;
  }
  // A flat change to each hit's part of a type, before mitigation (The Formless Flame's -150 fire), against the
  // reference hit's part.
  for (const [type, flat] of Object.entries(totals.flatTakenFromHits)) {
    if (flat !== 0 && mitigated[type] !== undefined) {
      mitigated[type] *= Math.max(0, 1 + flat / (REFERENCE_HIT * HIT_SHARES[type]));
    }
  }
  let hitTaken = 0;
  let takenFactor = 0;
  for (const [type, share] of Object.entries(hitSharesTaken(totals.takenAs))) {
    const factor = totals.takenMultiplier[type] * Math.max(0, 1 + totals.takenIncreased[type] / 100);
    const taken = mitigated[type] * factor;
    hitTaken += share * Math.max(0, taken);
    takenFactor += share * Math.max(0, factor);
  }
  const hitChance = flags.has('noEvasion') || evasion <= 0
    ? 1
    : Math.min(1, Math.max(0.05, 1.25 * MONSTER_ACCURACY / (MONSTER_ACCURACY + Math.pow(evasion / 5, 0.9))));
  // "Increased Defences from Equipped Shield" (Command of Steel) raises the shield's armour, evasion and energy
  // shield, not its chance to block: multiplying the block by it took a Versatile Combatant to the attack block cap and
  // spilled the rest into spell block, 65% where Path of Building has 14% (the self test, 2026-12-10). The shield's
  // own defences with it aren't counted yet (totals.shieldDefences is read, not used).
  const shieldBlock = weapon === 'shield' ? SHIELD_BLOCK : 0;
  const dualWieldBlock = totals.dualWield ? DUAL_WIELD_ATTACK_BLOCK : 0;
  // Glancing Blows: block chance doubled (before the cap), but a blocked hit still deals blockedHitTaken percent, so
  // each block prevents only the rest. block and spellBlock stay the chance to block (recovery on block counts them);
  // the damage taken uses what the blocks prevent.
  let attackBlockChance = (totals.block + shieldBlock + dualWieldBlock) * Math.max(0, 1 + totals.blockIncreased / 100);
  if (flags.has('blockDoubled')) {
    attackBlockChance *= 2;
  }
  // "No Chance to Block", "Cannot Block Attack Damage" (unique downsides, 2026-12-04).
  if (flags.has('noBlock') || flags.has('noAttackBlock')) {
    attackBlockChance = 0;
  }
  let spellBlockChance = totals.spellBlock;
  // Versatile Combatant: spell block for each 1% of attack block above the attack block cap.
  const overcappedAttackBlock = Math.max(0, attackBlockChance - (75 + totals.maxBlock));
  spellBlockChance += totals.spellBlockPerOvercappedBlock * overcappedAttackBlock;
  if (flags.has('spellBlockDoubled')) {
    spellBlockChance *= 2;
  }
  if (flags.has('noBlock')) {
    spellBlockChance = 0;
  }
  let block = Math.min(75 + totals.maxBlock, attackBlockChance) / 100;
  let spellBlock = Math.min(75 + totals.maxSpellBlock, spellBlockChance) / 100;
  // Svalinn's lucky block rolls twice and keeps the better; The Iron Fortress's unlucky spell block the worse. Lucky
  // and unlucky together cancel, as in the game; Azadi Crest and Runegraft of Stability change the rolls (luckyChance).
  const blockLuck = (flags.has('blockLucky') ? 1 : 0) - (flags.has('blockUnlucky') ? 1 : 0);
  const spellBlockLuck = blockLuck - (flags.has('spellBlockUnlucky') ? 1 : 0);
  const steadyBlock = steadyBlockChance(block, blockLuck, flags);
  const steadySpellBlock = steadyBlockChance(spellBlock, spellBlockLuck, flags);
  // The chances as the game rolls them: what the sheet shows and what recovery on block counts.
  block = luckyChance(block, blockLuck, flags);
  spellBlock = luckyChance(spellBlock, Math.max(-1, spellBlockLuck), flags);
  const blockPrevents = 1 - Math.min(100, Math.max(0, totals.blockedHitTaken)) / 100;
  // Lucky suppression (the Spell Suppression mastery) rolls twice too.
  const suppressChance = luckyChance(Math.min(100, totals.suppress) / 100, flags.has('suppressLucky') ? 1 : 0, flags);
  const suppressed = Math.pow(suppressChance, SUPPRESSION_CONSISTENCY_POWER) * Math.min(100, totals.suppressPrevent) / 100;
  const attackTaken = hitChance * (1 - steadyBlock * blockPrevents) * totals.takenAttackMultiplier;
  const spellTaken = (1 - steadySpellBlock * blockPrevents) * (1 - suppressed);
  const resistances = {};
  for (const element of ELEMENTS) {
    resistances[element] = maximumResistanceOf(totals, flags, element);
  }
  resistances.chaos = flags.has('chaosInoculation') ? 100 : Math.min(MAX_RESISTANCE + totals.maxResistance.chaos, totals.chaosResistance);
  return { taken: Math.max(0.005, hitTaken * (ATTACK_SHARE * attackTaken + (1 - ATTACK_SHARE) * spellTaken)),
    physicalReduction, evade: 1 - hitChance, block, spellBlock, suppress: suppressChance, resistances,
    takenFactor: takenFactor * (ATTACK_SHARE * totals.takenAttackMultiplier + (1 - ATTACK_SHARE)) };
}

// Effective HP for one gear choice: ('life' or 'es' gear, and how a life build's defence rating splits between
// armour and evasion).
// Life and energy shield as one pool. With part of the damage going past energy shield, energy shield takes only its
// share of each hit and life the rest: when energy shield runs out first the pool is still both, but when life runs
// out first, only life / (life's share) of damage was taken. Chaos damage goes past energy shield (the game's rule,
// unless a line keeps it there: chaosShareBypassing), and Corrupted Soul sends 50% of the non-chaos damage past it.
function pooledLifeAndEnergyShield(life, energyShield, nonChaosBypassPercent, chaosShareBypassing) {
  if (energyShield <= 0) {
    return life + energyShield;
  }
  const bypassedShare = HIT_SHARES.chaos * chaosShareBypassing
    + Math.min(1, nonChaosBypassPercent / 100) * (1 - HIT_SHARES.chaos);
  if (bypassedShare <= 0) {
    return life + energyShield;
  }
  return Math.min(life + energyShield, life / bypassedShare);
}

// The share of chaos damage that goes past energy shield to life: all of it, less the lines that keep it on energy
// shield. Chaos Inoculation makes the character immune, so nothing goes past.
function chaosShareBypassingOf(totals, flags) {
  if (flags.has('chaosInoculation')) {
    return 0;
  }
  return 1 - Math.min(100, totals.chaosEsProtected) / 100;
}

function effectiveHp(totals, flags, context, weapon, reservation, gear) {
  // Without solved gear, a closed slot takes its share of the fixed figures: a helmet about 15%, a body armour, whose
  // base defences are about twice a helmet's, about 30%.
  const gearScale = (flags.has('noHelmet') ? 0.85 : 1) * (flags.has('noBodyArmour') ? 0.7 : 1);
  const lifeGear = gear.pool === 'life' ? GEAR_LIFE * gearScale : 0; // 'solved': the items' own lines instead
  const esGear = gear.pool === 'es' ? GEAR_ENERGY_SHIELD * gearScale : 0;
  let life = flags.has('chaosInoculation') ? 1 : scaled(totals.life, CHARACTER_LIFE + lifeGear) + stackedExtra(reservation, 'life');
  // Blood Magic removes mana. Reserved life (Blood Magic's buffs, Petrified Blood) isn't there to take hits.
  const mana = flags.has('bloodMagic') ? 0 : scaled(totals.mana, reservation.baseMana + (gear.pool === 'solved' ? 0 : GEAR_MANA)) + stackedExtra(reservation, 'mana');
  const maximumLife = life;
  const lifeFlatShare = maximumLife > 0 ? (reservation.lifeFlat || 0) / maximumLife * 100 : 0;
  life *= Math.max(0.1, 1 - (reservation.life + lifeFlatShare) / 100);
  const reservedLife = maximumLife - life;
  // Reserving more than half of life keeps the character on Low Life (50% or less of maximum life) for good, so
  // "on Low Life" lines hold all the time (2026-12-09; they counted at the rare LOW_LIFE uptime whatever was reserved).
  const lowLifeByReservation = maximumLife > 0 && life / maximumLife <= LOW_LIFE_SHARE;
  life = petrifiedBloodLife(life, maximumLife, flags);
  const unreservedMana = Math.max(0, mana * (1 - reservation.mana / 100) - (reservation.manaFlat || 0));
  // The Ivory Tower: flat energy shield for each 100 life reserved, scaled by the build's increases to energy shield.
  const energyShieldScaling = { ...totals.energyShield, flat: totals.energyShield.flat + reservedLife / 100 * totals.esPerReservedLife };
  let energyShield = scaled(energyShieldScaling, esGear) + stackedExtra(reservation, 'energyShield');
  // Life converted to energy shield leaves life; life "as extra" energy shield keeps it.
  const converted = life * Math.min(100, totals.lifeConvertedToEnergyShield) / 100;
  life = Math.max(1, life - converted);
  energyShield += converted + life * totals.lifeAsEnergyShield / 100 + mana * totals.manaAsEnergyShield / 100;
  if (flags.has('noEnergyShield')) {
    energyShield = 0; // "Removes all Energy Shield" takes the converted and extra energy shield too
  }
  if (flags.has('eldritchBattery') || flags.has('esBypass')) {
    energyShield = 0; // it protects mana, or hits go past it
  }
  const ratingGear = gear.pool === 'life' ? GEAR_DEFENCE_RATING * gearScale : 0;
  let armour = scaled(totals.armour, ratingGear * gear.armourShare) + stackedExtra(reservation, 'armour');
  let evasion = scaled(totals.evasion, ratingGear * (1 - gear.armourShare)) + stackedExtra(reservation, 'evasion');
  if (flags.has('ironReflexes')) {
    armour += evasion;
    evasion = 0;
  }
  if (flags.has('noArmour')) {
    armour = 0;
  }
  // Divine Shield, Ghost Dance: energy shield isn't recovered above the armour or evasion rating, so through a fight the
  // pool holds no more than the rating (a flag nothing used until 2026-12-04).
  if (flags.has('esCappedByArmour')) {
    energyShield = Math.min(energyShield, armour);
  }
  if (flags.has('esCappedByEvasion')) {
    energyShield = Math.min(energyShield, evasion);
  }
  const chaosShareBypassing = chaosShareBypassingOf(totals, flags);
  let pool = pooledLifeAndEnergyShield(life, energyShield, totals.nonChaosEsBypass, chaosShareBypassing);
  // Primal Aegis takes elemental damage until it has taken its amount: that much more damage before life goes.
  pool += totals.primalAegis;
  // Frost Shield: its life takes part of each hit first. It is up for its duration out of a cooldown, so half of it
  // counts, and it only grows while you lose energy shield, so it counts in proportion to how much of the pool is
  // energy shield: a life build with 50 energy shield gets almost nothing (it sat in 72% of builds when any energy
  // shield got all of it).
  if (totals.frostShieldPool > 0 && energyShield > 0) {
    const energyShieldShare = energyShield / (life + energyShield);
    pool += totals.frostShieldPool * FROST_SHIELD_SHARE * energyShieldShare;
    // What growing it costs: the gem drains energy shield while the shield gains its stages, one every 0.3 seconds up
    // to four (its text), so at least FROST_SHIELD_GROWTH_SECONDS of the drain (2026-12-05).
    pool -= Math.min(energyShield, totals.frostShieldDrain * FROST_SHIELD_GROWTH_SECONDS);
  }
  // Damage taken from mana before life: Mind over Matter's 40% adds up to two thirds of life, if the mana is there
  // (auras reserving most of it leave little). Each line counts its own share (manaBeforeLife, 2026-12-04); the flag
  // is data from before, read as the keystone.
  const manaShare = Math.min(MANA_BEFORE_LIFE_CAP, totals.manaBeforeLife > 0 ? totals.manaBeforeLife : (flags.has('mindOverMatter') ? 40 : 0)) / 100;
  if (manaShare > 0) {
    pool += Math.min(life * manaShare / (1 - manaShare), unreservedMana);
  }
  // What comes back within the window.
  const hitsEnemies = !context.isMinion && !context.isDamageOverTime;
  // "Cannot Leech Life" (noLifeLeech, 2026-12-04): the build's life leech recovers nothing.
  const leechRate = hitsEnemies && !flags.has('noLifeLeech') ? leechRecoveryRate(totals) : 0;
  const lifeRegen = regeneratedLifePerSecond(life, totals, flags);
  const lifeFlask = lifeFlaskBase && !flags.has('chaosInoculation') && !flags.has('vaalPact') && !flags.has('lifeLossReserved')
    ? lifeFlaskInWindow(totals)
    : 0;
  // Dissolution of the Flesh: damage reserves life instead of taking it, so recovering life restores nothing (a line
  // unread until 2026-12-04).
  const lifeLossReserved = flags.has('lifeLossReserved');
  const lifeSustain = lifeLossReserved ? 0 : lifeRegen + life * leechRate / 100 + (hitsEnemies ? totals.onHit * HITS_PER_SECOND : 0);
  // Recovery on block: each of the boss's hits (HITS_TAKEN_PER_SECOND) blocked at the build's chance, attacks and
  // spells in their shares.
  const hit = hitDefencesOf(totals, flags, armour, evasion, weapon);
  const blocksPerSecond = HITS_TAKEN_PER_SECOND * (ATTACK_SHARE * hit.block + (1 - ATTACK_SHARE) * hit.spellBlock);
  const energyShieldFromArmour = energyShield > 0 ? Math.min(energyShield, armour * totals.energyShieldOnBlockFromArmour / 100) : 0;
  const onBlock = blocksPerSecond * ((lifeLossReserved ? 0 : life * totals.lifeOnBlock) + energyShield * totals.energyShieldOnBlock) / 100
    + blocksPerSecond * energyShieldFromArmour;
  // The Agnostic: its share of the unreserved mana each second becomes life while the build is hurt.
  const manaToLife = lifeLossReserved ? 0 : unreservedMana * totals.manaToLifeRecovery / 100;
  const recoveryPerSecond = lifeSustain + onBlock + manaToLife
    + lifeFlask + esRechargePerSecond(totals, flags, energyShield, life)
    + (flags.has('noEsRecharge') ? 0 : energyShield * totals.esRegenPercent / 100 + totals.esRegenFlat);
  // A self-burn (Righteous Fire) comes out of the recovery; burning faster than it recovers drains the pool, though
  // never below a tenth of it, which is the build only just keeping RF up.
  const netRecovery = recoveryPerSecond - selfBurnPerSecond(totals, flags, life, energyShield)
    - attackSelfDamagePerSecond(totals, life, context);
  const taken = hit.taken;
  const standingPool = life + energyShield;
  // Only the energy shield chaos damage can't go past counts toward a ready energy shield build: without Chaos
  // Inoculation or a line that keeps chaos on it, a character with 9,000 energy shield over 226 life dies to the first
  // chaos hit or poison tick (a player's report on a generated Blood Magic Hierophant, 2026-12-05).
  const chaosProofEnergyShield = energyShield * (1 - chaosShareBypassing);
  const readyShare = Math.min(1, Math.max(life / READY_LIFE, chaosProofEnergyShield / READY_ENERGY_SHIELD));
  const readiness = Math.pow(readyShare, 2);
  // Reported apart for the build planner's EHP stage: the largest hit the standing pool takes (no recovery, the
  // same life floor, the part going past energy shield) and what comes back in a second.
  const standingHitPool = pooledLifeAndEnergyShield(life, energyShield, totals.nonChaosEsBypass, chaosShareBypassing);
  const maxHit = standingHitPool / taken * readiness;
  const recouped = lifeLossReserved || flags.has('noLifeRecoup') ? 0 : recoupInWindow(totals.recoup, taken, maxHit);
  pool = Math.max((life + energyShield) * 0.1, pool + netRecovery * RECOVERY_SECONDS + recouped);
  return { ehp: pool / taken * readiness, pool: standingPool, life, energyShield,
    armour, evasion, overcappedFire: totals.overcappedFire, overcappedLightning: totals.overcappedLightning, maxHit, recovery: netRecovery, lifeSustain, mana, unreservedMana,
    hit, takenAs: totals.takenAs, lowLifeByReservation };
}

// The life recoup gives back within the recovery window: its share of a reference boss hit after the build's
// mitigation (taken), the part of RECOUP_SECONDS the window covers, and only as much as the build survives the hit
// (RECOUP_SURVIVED_HITS).
function recoupInWindow(recoupPercent, taken, maxHit) {
  if (recoupPercent <= 0) {
    return 0;
  }
  const hitTaken = REFERENCE_HIT * taken;
  const withinWindow = Math.min(1, RECOVERY_SECONDS / RECOUP_SECONDS);
  const survivedShare = Math.min(1, maxHit / (RECOUP_SURVIVED_HITS * REFERENCE_HIT));
  return Math.min(100, recoupPercent) / 100 * hitTaken * withinWindow * Math.pow(survivedShare, 2);
}

// The assumed extra of a committed stat while the build's gear isn't solved yet (STACKING_EXTRA).
function stackedExtra(reservation, stat) {
  if (!reservation.stacking || reservation.stacking.stat !== stat) {
    return 0;
  }
  return reservation.stacking.amount;
}

// Petrified Blood: life can't be recovered above low life (except by flasks), so the build fights at half its life
// or less; hits below half life lose 40% less at once, and of that, 81% is lost over 4 seconds, a quarter of it
// within the window. The part of life below half counts as that much larger.
function petrifiedBloodLife(life, maximumLife, flags) {
  let current = life;
  if (flags.has('lifeCappedAtLowLife')) {
    current = Math.min(current, maximumLife * LOW_LIFE_SHARE);
  }
  if (!flags.has('lowerHalfLifeProtected')) {
    return current;
  }
  const delayedInWindow = PETRIFIED_DELAYED * Math.min(1, RECOVERY_SECONDS / PETRIFIED_DELAY_SECONDS);
  const prevented = PETRIFIED_PREVENTED * (1 - delayedInWindow);
  const lowerHalf = Math.min(current, maximumLife * LOW_LIFE_SHARE);
  return current - lowerHalf + lowerHalf / (1 - prevented);
}

// Energy shield recharge averaged over a fight: its rate times the share of the time it runs. Recharge that is never
// interrupted runs all the time; Pain Attunement-style "recharge applies to life" recovers life at the same rate.
function esRechargePerSecond(totals, flags, energyShield, life) {
  if (flags.has('noEsRecharge')) {
    return 0;
  }
  const pool = flags.has('painAttunementEs') ? life : energyShield;
  const rate = ES_RECHARGE_RATE / 100 * pool * (1 + totals.esRecharge.increased / 100) * totals.esRecharge.more;
  let share = Math.min(ES_RECHARGE_SHARE_MAX, ES_RECHARGE_SHARE_AT_BASE_DELAY * (1 + totals.esRechargeStart / 100));
  if (flags.has('constantRecharge')) {
    share = 1;
  } else if (flags.has('rechargeKeptRecently')) {
    // Wicked Ward: a recharge that began goes on through hits instead of stopping at the next one, but it still has to
    // start, and starting is what a boss's steady hits hold back. Each recharge lasts about twice as long (our
    // estimate; it was RECENTLY_SECONDS times until 2026-12-06, which a player judged too much: a faster start is
    // usually the better pick than the keystone's less recharge rate with no interruption).
    share = Math.min(1, share * WICKED_WARD_RECHARGE_LONGER);
  }
  return rate * share;
}

const GEAR_CHOICES = [
  { pool: 'life', armourShare: 1 }, { pool: 'life', armourShare: 0 }, { pool: 'life', armourShare: 0.5 },
  { pool: 'es', armourShare: 0 },
];

// The build's effective HP with the gear that suits it best.
function bestEffectiveHp(build, context) {
  const totals = defenceTotals(build, context);
  const reserved = reservedPercentOf(build, build.buffs || []);
  // A class tree planned before the buffs takes them to reserve a typical share, of life under Blood Magic.
  if (build.pendingReservation) {
    if (context.flags.has('bloodMagic')) {
      reserved.life += build.pendingReservation;
    } else {
      reserved.mana += build.pendingReservation;
    }
  }
  const reservation = { mana: reserved.mana, life: reserved.life, manaFlat: reserved.manaFlat, lifeFlat: reserved.lifeFlat,
    baseMana: CHARACTER_MANA + attributeSupplyOf(build).int * MANA_PER_INTELLIGENCE,
    stacking: build.stacking && build.stackingPending ? { stat: build.stacking, amount: STACKING_EXTRA[build.stacking] || 0 } : null };
  let best = null;
  const choices = build.gear ? [{ pool: 'solved', armourShare: 0 }] : GEAR_CHOICES;
  for (const gear of choices) {
    const result = effectiveHp(totals, context.flags, context, build.weapon, reservation, gear);
    if (!best || result.ehp > best.ehp) {
      best = result;
    }
  }
  return best;
}

// A character with nothing defensive but gear: the 1 the index is measured from.
let referenceEffectiveHp = null;
function referenceHp() {
  if (referenceEffectiveHp === null) {
    const empty = { skill: { effects: [] }, supports: [], notables: [], keystones: [], uniques: [], buffs: [], flasks: [] };
    // The reference character keeps a typical character's Strength (REFERENCE_STRENGTH), so the defence index keeps
    // the scale it had when CHARACTER_LIFE held that Strength's life.
    const context = { flags: new Set(), tags: new Set(), isMinion: false, isDamageOverTime: false,
      attributesNow: () => ({ str: REFERENCE_STRENGTH, dex: 0, int: 0 }) };
    referenceEffectiveHp = bestEffectiveHp(empty, context).ehp;
  }
  return referenceEffectiveHp;
}

function defenceOf(build, context) {
  const best = bestEffectiveHp(build, context);
  return { index: best.ehp / referenceHp(), ehp: best.ehp, pool: best.pool, life: best.life, energyShield: best.energyShield,
    armour: best.armour, evasion: best.evasion, overcappedFire: best.overcappedFire, overcappedLightning: best.overcappedLightning, maxHit: best.maxHit, recovery: best.recovery,
    lifeSustain: best.lifeSustain, mana: best.mana, unreservedMana: best.unreservedMana, hit: best.hit, takenAs: best.takenAs,
    lowLifeByReservation: best.lowLifeByReservation };
}

// ---------- mana upkeep ----------
const NO_CRIT_BRANCH = { crit: false, critChance: 0 };

// What paying for the main skill comes to (see UPKEEP_WINDOW_SECONDS): its cost per use and what it is paid with,
// uses per second, what it spends and regains per second, and share, the part of a fight it can keep using it (1 when
// it pays for itself, less when its mana runs out, UNPAYABLE_SHARE when one use costs more than isn't reserved).
function manaUpkeepOf(build, context, defenceResult, useSpeed) {
  const upkeep = costUpkeepOf(build, context, defenceResult, useSpeed);
  if (build.upkeepWaived) {
    return upkeep;
  }
  const sacrificeShare = lifeSacrificeShareOf(build, defenceResult, upkeep.usesPerSecond);
  if (sacrificeShare >= upkeep.share) {
    return upkeep;
  }
  return { ...upkeep, share: sacrificeShare, limitedBySacrifice: true };
}

// A skill that sacrifices life as it is used (Dark Bargain of Trarthus: 50% of life every seventh cast, 50/7% a cast
// on average): the share of a fight its sacrifices keep their full size. A sacrifice takes life the build has, so it
// can spend down to LIFE_SACRIFICE_BUFFER_SHARE of its life, and then only what comes back all fight long
// (regeneration, leech, life on hit) keeps the sacrifices whole. The share scales the whole skill's damage, its own
// hit included, which undercounts a build that can't keep up (our simplification). 1 for any other skill.
function lifeSacrificeShareOf(build, defenceResult, usesPerSecond) {
  let percentPerUse = 0;
  for (const effect of build.skill.effects || []) {
    if (effect.stat === 'lifeSacrificedPerUse') {
      percentPerUse += effect.value || 0;
    }
  }
  // An item's sacrifice on each spell (Rathpith Globe's "Sacrifice 10% of your Life when you Use or Trigger a Spell
  // Skill", unread until 2026-12-05): the same rule, for a spell of the character's own.
  const ownSpell = (build.skill.types || []).includes('Spell') && !(build.skill.types || []).includes('Minion');
  for (const unique of build.uniques || []) {
    for (const effect of unique.effects || []) {
      if (effect.stat === 'lifeSacrificedPerSpell' && ownSpell) {
        percentPerUse += effect.value || 0;
      }
    }
  }
  if (percentPerUse <= 0 || usesPerSecond === 0) {
    return 1;
  }
  const sacrificedPerUse = defenceResult.life * percentPerUse / 100;
  return upkeepShare(defenceResult.life * LIFE_SACRIFICE_BUFFER_SHARE, Math.max(0, defenceResult.lifeSustain),
    sacrificedPerUse, sacrificedPerUse * usesPerSecond);
}

// The skill's own cost (mana or life) and how long the build keeps paying it (manaUpkeepOf's first part).
function costUpkeepOf(build, context, defenceResult, useSpeed) {
  const cost = build.skill.cost;
  const usesPerSecond = usesPerSecondOf(build, context, useSpeed);
  // upkeepWaived: the build is scored as if its skill cost nothing (finalizeTree, choosing the buffs to balance for).
  if (!cost || !(cost.amount > 0) || usesPerSecond === 0 || build.upkeepWaived) {
    return { costPerUse: 0, paidWith: null, usesPerSecond, spentPerSecond: 0, regainedPerSecond: 0, share: 1 };
  }
  const lines = upkeepLinesOf(build, context);
  let multiplier = 1;
  // Supports from the link item raise the cost as socketed ones do.
  for (const entry of mainSkillSupports(build)) {
    multiplier *= (entry.support.costMultiplier || 100) / 100;
  }
  // Archmage adds a share of the unreserved mana to the base cost, before the multipliers.
  const baseCost = cost.amount + defenceResult.unreservedMana * lines.costPerUnreservedMana / 100;
  const costPerUse = Math.max(0, baseCost * multiplier * (1 + lines.costIncreased / 100) * lines.costMore
    * 100 / Math.max(10, 100 + lines.costEfficiency));
  const paidWithLife = skillPaidWithLife(context);
  const spentPerSecond = costPerUse * usesPerSecond;
  let pool;
  let regainedPerSecond;
  if (paidWithLife) {
    // Life pays: a share of what isn't reserved carries the first uses (LIFE_COST_BUFFER_SHARE), then what life comes
    // back all fight long (regeneration, leech, life on hit; not the life flask or energy shield recharge, which
    // don't last a fight).
    pool = defenceResult.life * LIFE_COST_BUFFER_SHARE;
    regainedPerSecond = Math.max(0, defenceResult.lifeSustain);
  } else {
    pool = defenceResult.unreservedMana - minesReservedMana(context, costPerUse, defenceResult.unreservedMana);
    regainedPerSecond = manaRegainedPerSecond(build, context, defenceResult.mana, usesPerSecond, lines);
  }
  let share = upkeepShare(pool, regainedPerSecond, costPerUse, spentPerSecond);
  // A life cost beside the mana cost (Unlight Silhouette: "a Base Life Cost equal to 100% of Base Mana Cost") is paid
  // like a skill paid with life, and the skill is kept up as long as the scarcer of the two lasts.
  let lifeSpentPerSecond = 0;
  if (!paidWithLife && lines.lifeCostOfManaCost > 0) {
    const lifeCostPerUse = costPerUse * lines.lifeCostOfManaCost / 100;
    lifeSpentPerSecond = lifeCostPerUse * usesPerSecond;
    const lifeShare = upkeepShare(defenceResult.life * LIFE_COST_BUFFER_SHARE, Math.max(0, defenceResult.lifeSustain),
      lifeCostPerUse, lifeSpentPerSecond);
    share = Math.min(share, lifeShare);
  }
  return { costPerUse, paidWith: paidWithLife ? 'life' : 'mana', usesPerSecond, spentPerSecond, regainedPerSecond, share,
    lifeSpentPerSecond };
}

// The part of a fight a pool keeps the skill going: what it holds plus what comes back over the window, against what
// the window's uses spend; UNPAYABLE_SHARE when it can't pay for one use.
function upkeepShare(pool, regainedPerSecond, costPerUse, spentPerSecond) {
  let share = Math.min(1, (Math.max(0, pool) + regainedPerSecond * UPKEEP_WINDOW_SECONDS) / Math.max(1e-9, spentPerSecond * UPKEEP_WINDOW_SECONDS));
  // A hair's tolerance: a mine build's pool is left at exactly one use's cost (minesReservedMana), and rounding put it
  // a hundred-trillionth below.
  if (pool < costPerUse - 1e-6) {
    share = Math.min(share, UNPAYABLE_SHARE);
  }
  return share;
}

// The mana a mine build's placed mines hold back: each mine reserves while it lies on the ground (poewiki's Mine
// page; the mine supports give "a Base Reservation equal to Base Mana and Life Cost", the mine skills a reservation of
// the same size), and a full detonation sequence (minesOf) lies there at once. Each mine's reservation is taken as
// one use's cost, after the supports' multipliers. 0 for a build that throws no mines.
// The mines out are capped by the mana that holds them (2026-12-10): a mine that can't reserve isn't thrown, so a
// build short of mana detonates a shorter sequence and keeps enough unreserved for the next throw. Taking the whole
// sequence's reservation left pasted Tornado Shot and Ice Shot mine builds (82 and 139 unreserved in Path of
// Building, 26 and 19 a mine) unable to pay for one throw, at 1% of their damage.
function minesReservedMana(context, costPerUse, unreservedMana) {
  if (!throwsMines(context)) {
    return 0;
  }
  const sequenceReservation = costPerUse * context.proxies.mines.perSequence;
  const roomForMines = Math.max(0, unreservedMana - costPerUse);
  return Math.min(sequenceReservation, roomForMines);
}

// How often the main skill is paid for: attacks and casts at their rate times the build's speed, totems as they are
// placed and brands as they are cast again; a minion skill is paid for once, when its minions are summoned.
function usesPerSecondOf(build, context, useSpeed) {
  if (context.isMinion) {
    return 0;
  }
  if (context.tags.has('totem')) {
    // Each totem is placed again as it expires: the totems out, over their duration. Multiple Totems puts two down
    // per placement, so half as many placements keep the same totems out.
    const totems = Math.max(1, context.proxies.totems || 0);
    return totems / TOTEM_DURATION_SECONDS / context.proxies.totemsPerPlacement;
  }
  // A mine skill is paid for on each throw (the mines of one throw share it), on the scale casts and attacks are paid
  // on: its own rate times the throwing speed (throwSpeedFactor).
  if (throwsMines(context)) {
    return ownUsesPerSecond(build, context) * context.proxies.mines.throwSpeed;
  }
  // A trap skill likewise, on each throw, as far as its cooldown lets the throws through.
  if (throwsTraps(context)) {
    return ownUsesPerSecond(build, context) * context.proxies.traps.throwSpeed * context.proxies.traps.cooldownShare;
  }
  if (context.types.has('Brand')) {
    return BRAND_CASTS_PER_SECOND;
  }
  const speed = useSpeed > 0 ? useSpeed : 1;
  return ownUsesPerSecond(build, context) * speed;
}

// How often the character uses the skill at base speed: an attack at its weapon's rate (the planned rare's, with its
// attack speed roll) times the skill's attack speed multiplier, a spell once per cast time.
function ownUsesPerSecond(build, context) {
  if (context.types.has('Attack')) {
    const base = weaponBases && weaponBases[build.weapon];
    const weaponRate = base ? base.attackSpeed * (1 + RARE_WEAPON_ATTACK_SPEED / 100) : DEFAULT_ATTACKS_PER_SECOND;
    return weaponRate * (build.skill.attackSpeedMultiplier || 100) / 100;
  }
  const castTime = build.skill.castTime > 0 ? build.skill.castTime : DEFAULT_CAST_TIME;
  return 1 / castTime;
}

// The build's lines about costs and mana recovery, each counted as far as it reaches the skill (a line about attack
// costs doesn't lower a spell's, "Physical Attack Damage Leeched as Mana" leeches from the physical share only).
function upkeepLinesOf(build, context) {
  const lines = { costIncreased: 0, costMore: 1, costEfficiency: 0, costPerUnreservedMana: 0, lifeCostOfManaCost: 0, regenIncreased: 0,
    regenPercent: 0, regenFlat: 0, leech: 0, onHit: 0, onKill: 0, onKillPercent: 0 };
  // Without solved gear or a planned tree, their usual mana regeneration stands in (as their other fixed figures do).
  if (!build.gear) {
    lines.regenIncreased += GEAR_MANA_REGEN_INCREASED;
  }
  if (!build.tree) {
    lines.regenIncreased += TREE_MANA_REGEN_INCREASED;
  }
  for (const piece of piecesOf(build)) {
    for (const effect of piece.effects) {
      if (!UPKEEP_STATS.has(effect.stat)) {
        continue;
      }
      const weight = effectWeight(effect, context, NO_CRIT_BRANCH);
      if (weight === 0) {
        continue;
      }
      addUpkeepLine(lines, effect, (effect.value || 0) * weight);
    }
  }
  return lines;
}

const UPKEEP_STATS = new Set(['cost', 'costEfficiency', 'costPerUnreservedMana', 'lifeCostOfManaCost', 'manaRegen', 'manaRegenFlat', 'manaLeech', 'manaOnHit', 'manaOnKill', 'manaOnKillPercent']);

function addUpkeepLine(lines, effect, amount) {
  if (effect.stat === 'cost') {
    if (effect.kind === 'increased') {
      lines.costIncreased += amount;
    } else if (effect.kind === 'more') {
      lines.costMore *= Math.max(0, 1 + amount / 100);
    }
  } else if (effect.stat === 'costEfficiency' && effect.kind === 'increased') {
    lines.costEfficiency += amount;
  } else if (effect.stat === 'costPerUnreservedMana') {
    lines.costPerUnreservedMana += amount;
  } else if (effect.stat === 'lifeCostOfManaCost') {
    lines.lifeCostOfManaCost += amount;
  } else if (effect.stat === 'manaRegen') {
    if (effect.kind === 'increased') {
      lines.regenIncreased += amount;
    } else if (effect.kind === 'flat') {
      lines.regenPercent += amount;
    }
  } else if (effect.stat === 'manaRegenFlat') {
    lines.regenFlat += amount;
  } else if (effect.stat === 'manaLeech') {
    lines.leech += amount;
  } else if (effect.stat === 'manaOnHit') {
    lines.onHit += amount;
  } else if (effect.stat === 'manaOnKill') {
    lines.onKill += amount;
  } else if (effect.stat === 'manaOnKillPercent') {
    lines.onKillPercent += amount;
  }
}

// Mana regained per second: regeneration of the whole pool (reserved mana regenerates too), leech and mana on hit
// while the skill hits, and mana on kill.
function manaRegainedPerSecond(build, context, maximumMana, usesPerSecond, lines) {
  let regeneration = 0;
  if (!context.flags.has('noManaRegen')) {
    regeneration = maximumMana * (BASE_MANA_REGEN_PERCENT + lines.regenPercent) / 100
      * Math.max(0, 1 + lines.regenIncreased / 100) + lines.regenFlat;
  }
  const hits = !(context.isDamageOverTime && !context.types.has('Damage'));
  const leechRate = hits ? Math.min(MAX_MANA_LEECH_RATE, lines.leech * LEECH_RATE_PER_PERCENT) : 0;
  const leech = maximumMana * leechRate / 100;
  const onHit = hits ? lines.onHit * usesPerSecond : 0;
  const onKill = (lines.onKill + maximumMana * lines.onKillPercent / 100) * MANA_KILLS_PER_SECOND;
  return regeneration + leech + onHit + onKill;
}

// ---------- reservation ----------
// What a buff reserves is scaled by the reservation lines of the build's pieces (not the buffs themselves) that apply
// to it: those whose tags the buff has (a line naming heralds applies to heralds only) and, when a line names a skill
// ("Hatred has 50% increased Mana Reservation Efficiency"), only that skill. Lines under a condition aren't counted
// (Bubonic Trail's, Mask of the Tribunal's per attributes). Increased efficiency divides the reservation (the
// assumed share plus the lines); "40% more Mana Reservation of Aura Skills" (Supreme Ego) multiplies it.
function reservationScaleFor(build, buff) {
  let efficiency = RESERVATION_EFFICIENCY_ASSUMED;
  let multiplier = 1;
  for (const piece of piecesOf(build)) {
    if (piece.kind === 'aura' || piece.kind === 'herald' || piece.kind === 'self' || piece.kind === 'curse') {
      continue;
    }
    for (const effect of piece.effects) {
      // "20% increased Life Reservation Efficiency of Skills" (the Reservation mastery; read, but used by nothing until
      // 2026-12-04): only for a buff that reserves life.
      const lifeEfficiency = effect.stat === 'lifeReservation' && reservesLife(build, buff);
      if ((effect.stat !== 'reservation' && !lifeEfficiency) || effect.condition) {
        continue;
      }
      if (effect.kind !== 'increased' && effect.kind !== 'more') {
        continue;
      }
      if ((effect.subject || 'self') !== 'self') {
        continue;
      }
      if (effect.skill && effect.skill !== (buff.baseName || buff.name)) {
        continue;
      }
      if (!lifeEfficiency && !(effect.tags || []).every(tag => tag === buff.kind)) {
        continue;
      }
      if (effect.kind === 'increased') {
        efficiency += effect.value || 0;
      } else {
        multiplier *= 1 + (effect.value || 0) / 100;
      }
    }
  }
  return 100 / (100 + Math.max(RESERVATION_EFFICIENCY_FLOOR, efficiency)) * multiplier;
}

// What these buffs reserve, after efficiency: shares of mana and of life (mana, life, in percent) and flat amounts
// (manaFlat, lifeFlat).
function reservedPercentOf(build, buffs) {
  const reserved = { mana: 0, life: 0, manaFlat: 0, lifeFlat: 0 };
  reserved.life += lifeReservedByItems(build);
  const bloodMagic = hasBloodMagic(build);
  // Lone Messenger's "Your Aura Skills are Disabled": a disabled aura reserves nothing either (it did until
  // 2026-12-05, so the keystone cost the mana as well as the aura).
  const aurasDisabled = buffs.some(buff => buff.kind === 'aura') && buffEffectTermsOf(build).aurasDisabled;
  for (const buff of buffs) {
    if (!buffReserves(buff)) {
      continue;
    }
    if (aurasDisabled && buff.kind === 'aura') {
      continue;
    }
    const efficiencyScale = reservationScaleFor(build, buff) * autoexertionLinkReservationScale(build, buff);
    const share = (buff.reservation || 0) * efficiencyScale;
    const flat = (buff.reservationFlat || 0) * efficiencyScale;
    if (buff.reservesLife || bloodMagic) {
      reserved.life += share;
      reserved.lifeFlat += flat;
    } else {
      reserved.mana += share;
      reserved.manaFlat += flat;
    }
  }
  return reserved;
}

// Life an item reserves itself (Midnight Bargain's "Reserves 30% of Life"), in percent.
function lifeReservedByItems(build) {
  let reserved = 0;
  for (const unique of build.uniques || []) {
    for (const effect of unique.effects) {
      if (effect.stat === 'lifeReservedByItem') {
        reserved += effect.value || 0;
      }
    }
  }
  return reserved;
}

function buffReserves(buff) {
  return buff.reservation > 0 || buff.reservationFlat > 0;
}

// The reservable limits' check. Flat reservations (Clarity, Vitality, Precision reserve an amount, not a share) count
// as a share of a bare character's pool: its life (REFERENCE_DEFENCE) and its mana with gear. The score itself takes
// them from the build's own pools (effectiveHp).
function reservationFits(reserved) {
  const manaShare = reserved.mana + reserved.manaFlat / (CHARACTER_MANA + GEAR_MANA) * 100;
  const lifeShare = reserved.life + reserved.lifeFlat / REFERENCE_DEFENCE.life * 100;
  return manaShare <= RESERVABLE_MANA_PERCENT && lifeShare <= RESERVABLE_LIFE_PERCENT;
}

// ---------- utility: speed and item find ----------
// What the build planner's speed and rarity stages weigh. Neither is part of the power score. Movement speed counts
// each line at how often its condition holds (a Quicksilver Flask at its uptime); rarity and quantity are the plain
// "of Items found" lines (scripts/mechanics_vocabulary.py).
const UTILITY_STATS = { movementSpeed: 'movementSpeed', itemRarity: 'itemRarity', itemQuantity: 'itemQuantity' };

function utilityOf(build, context) {
  const totals = { movementSpeed: 0, itemRarity: 0, itemQuantity: 0 };
  const branch = { crit: false, critChance: 0 };
  for (const piece of piecesOf(build)) {
    for (const effect of piece.effects) {
      const total = UTILITY_STATS[effect.stat];
      if (!total || effect.kind !== 'increased' || (effect.subject || 'self') !== 'self') {
        continue;
      }
      const weight = effectWeight(effect, context, branch);
      if (weight === 0) {
        continue;
      }
      totals[total] += effect.value * weight;
    }
  }
  return totals;
}

// ---------- clear ----------
// "more" or "less Area of Effect" on an area skill (Concentrated Effect's 30% less) scales the area it reaches enemies
// in, so it multiplies the clear figure rather than adding to it: 30% less area hits about 30% fewer of a pack. It
// was 0.003 a point like "increased", which made Concentrated Effect cost a Cyclone about 1% of its score for 39%
// more damage (2026-12-01, a player's report).
function clearOf(build, context) {
  let total = 1;
  let areaMore = 1;
  if (context.tags.has('area')) {
    total += 0.25;
  }
  if (context.tags.has('projectile')) {
    total += 0.2;
  }
  // Kineticism: "Projectiles cannot Pierce, Fork or Chain" (a flag nothing used until 2026-12-04).
  const projectilesStop = context.flags.has('noChain') && context.tags.has('projectile');
  if (context.tags.has('chain') && !projectilesStop) {
    total += 0.2;
  }
  for (const { effect, coverage } of reachingLinesOf(build, context)) {
    if (weightFromCoverage(effect, coverage, context, { crit: false, critChance: 0 }) === 0) {
      continue;
    }
    if (projectilesStop && (effect.stat === 'chains' || effect.stat === 'pierce')) {
      continue;
    }
    if (effect.stat === 'area' && effect.kind === 'more' && context.tags.has('area')) {
      areaMore *= Math.max(0, 1 + effect.value / 100);
    } else if (effect.stat === 'area' && (effect.kind === 'increased' || effect.kind === 'more')) {
      total += 0.003 * effect.value;
    } else if (effect.stat === 'projectiles') {
      total += 0.06 * effect.value;
    } else if (effect.stat === 'chains' || effect.stat === 'pierce') {
      total += 0.08 * effect.value;
    } else if (effect.stat === 'movementSpeed') {
      total += 0.004 * effect.value;
    } else if (effect.kind === 'flag' && effect.stat === 'explodeOnKill') {
      total += 0.15; // corpses exploding through a pack, about as much as chaining
    }
  }
  return Math.max(0.5, total * areaMore);
}

// ---------- feasibility ----------
// Problems that make a build not work at all; the generator never keeps a build with one.
// Immune to what enemies' critical strikes add: no extra damage from them (The Brass Dome), or no enemy crits at all
// (Garb of the Ephemeral on an Animated Guardian).
function critImmune(flags) {
  return flags.has('noExtraCritDamage') || flags.has('enemy:neverCrit');
}

function problemsOf(build, context) {
  const problems = [];
  if (context.flags.has('noSelfDamage') && !context.tags.has('totem') && !context.isMinion) {
    problems.push('the keystone stops you dealing damage yourself, and this skill is yours');
  }
  if (context.flags.has('pureElement')) {
    let hasElement = false;
    for (const type of ELEMENTS) {
      if (context.shares[type] > 0.5) {
        hasElement = true;
      }
    }
    if (!hasElement) {
      problems.push('the keystone allows only one element, and this skill deals another kind of damage');
    }
  }
  // Unique rules (2026-12-04): spells that deal no damage on a spell build, no ignite on an ignite build.
  if (context.flags.has('noSpellDamage') && context.types.has('Spell') && !context.isMinion) {
    problems.push('a piece stops spells dealing damage, and this skill is a spell');
  }
  if (context.flags.has('cannotIgnite') && context.ailment === 'ignite') {
    problems.push('the build relies on Ignite but a piece forbids it');
  }
  // A support that stops bleeding on a bleed build (2026-12-04).
  if (context.flags.has('noBleedFromSkill') && context.ailment === 'bleed') {
    problems.push('the build relies on Bleeding but a support stops it');
  }
  // Midnight Bargain: "Cannot be used with Chaos Inoculation" (2026-12-04).
  if (context.flags.has('notWithChaosInoculation') && context.flags.has('chaosInoculation')) {
    problems.push('a unique cannot be used with Chaos Inoculation');
  }
  if ((context.flags.has('noElementalAilments') || context.flags.has('noElementalAilmentsFromSkill')) && context.ailment === 'ignite') {
    problems.push('the build relies on Ignite but a piece forbids it');
  }
  // Dance with Death makes enemies' critical strikes lucky: without immunity to extra crit damage a boss's crit can
  // take a full life pool, so the keystone is only worth taking beside it (mechanics_statements.py says why).
  if (context.flags.has('critTakenLucky') && !critImmune(context.flags)) {
    problems.push('a keystone makes enemies\' critical strikes lucky, and nothing stops them (The Brass Dome, or an Animated Guardian in Garb of the Ephemeral)');
  }
  if (context.flags.has('noHelmet')) {
    for (const unique of build.uniques) {
      if (unique.slot === 'helmet') {
        problems.push(`a keystone forbids helmets, so ${unique.name} can't be worn`);
      }
    }
  }
  if (context.flags.has('noBodyArmour')) {
    for (const unique of build.uniques) {
      if (unique.slot === 'body') {
        problems.push(`a piece forbids body armour, so ${unique.name} can't be worn`);
      }
    }
  }
  let weaponUniques = 0;
  for (const unique of build.uniques) {
    if (unique.slot === 'weapon') {
      weaponUniques += 1;
      const heldWithShield = build.weapon === 'shield' && !unique.twoHanded;
      if (build.weapon !== 'none' && !heldWithShield && unique.weapon && !uniqueFitsWeapon(unique, build.weapon)) {
        problems.push(`${unique.name} is a ${unique.category}, not the ${build.weapon} the build uses`);
      }
    }
    if (unique.slot === 'offhand' && unique.category === 'Shield' && build.weapon && isTwoHandedWeapon(build.weapon)) {
      problems.push(`${unique.name} needs a free off-hand`);
    }
    if (unique.slot === 'offhand' && unique.category === 'Quiver' && build.weapon !== 'bow') {
      problems.push(`${unique.name} is a quiver, for bow builds`);
    }
  }
  for (const entry of build.supports) {
    if (entry.support.weapons.length > 0 && !entry.support.weapons.includes(weaponFamilyOf(heldWeaponOf(build)))) {
      problems.push(`${entry.support.name} works only with ${entry.support.weapons.join(' or ')}`);
    }
  }
  return problems;
}

function attributeFactor(build) {
  if (build.gear) {
    const short = attributeShortOf(build);
    const missing = Math.max(0, short.str) + Math.max(0, short.dex) + Math.max(0, short.int);
    return Math.max(ATTRIBUTE_SHORT_FLOOR, 1 - missing * ATTRIBUTE_SHORT_PER_POINT);
  }
  const classAttributes = CLASS_ATTRIBUTES[build.ascendancy.baseClass] || [];
  for (const attribute of build.skill.attributes) {
    if (!classAttributes.includes(attribute)) {
      return OFF_ATTRIBUTE_FACTOR;
    }
  }
  return 1;
}

// ---------- gear needs (public/buildgear.js) ----------
// What a build is short of with its gear so far: resistance to its cap for each element, and attribute points for
// its requirements.
export function gearNeedsOf(build) {
  const context = contextOf(build);
  const totals = defenceTotals(build, context);
  const resistanceShort = {};
  for (const element of ELEMENTS) {
    const cap = maximumResistanceOf(totals, context.flags, element, true);
    resistanceShort[element] = cap - (CAMPAIGN_RESISTANCE_PENALTY + totals.resistance[element]);
  }
  return { resistanceShort, attributeShort: attributeShortOf(build) };
}

// The hooks the gear solver uses: the score, the shortfalls, and whether an affix can change this build at all
// (its context taken once per solve: the skill, supports and weapon decide it).
function gearEngine(scoreOf) {
  return {
    evaluate: scoreOf,
    needsOf: gearNeedsOf,
    affixFilterFor: build => {
      const context = contextOf(build);
      const supportMayFit = itemSupportFilterFor(build);
      return affix => affix.effects.some(effect => effect.local || effectCanMatter(effect, context)
        || (effect.kind === 'socketedSupport' && supportMayFit(effect)));
    },
  };
}

// The attributes the build has: its class's, then every flat line (tree, pieces, gear) and "increased" lines.
function attributeSupplyOf(build) {
  if (piecesInEvaluation !== null && piecesInEvaluation.build === build) {
    if (piecesInEvaluation.attributeSupply === null) {
      piecesInEvaluation.attributeSupply = collectAttributeSupply(build);
    }
    return piecesInEvaluation.attributeSupply;
  }
  return collectAttributeSupply(build);
}

function collectAttributeSupply(build) {
  // The reference character (referenceHp) has no ascendancy: it gets the plain 20 of each.
  const baseClass = build.ascendancy ? build.ascendancy.baseClass : null;
  const base = CLASS_BASE_ATTRIBUTES[baseClass] || { str: 20, dex: 20, int: 20 };
  const flat = { ...base };
  const increased = { str: 0, dex: 0, int: 0 };
  const statOf = { strength: ['str'], dexterity: ['dex'], intelligence: ['int'], attributes: ['str', 'dex', 'int'] };
  for (const piece of piecesOf(build)) {
    for (const effect of piece.effects) {
      const attributes = statOf[effect.stat];
      if (!attributes || (effect.subject || 'self') !== 'self' || effect.condition) {
        continue;
      }
      for (const attribute of attributes) {
        if (effect.kind === 'flat') {
          flat[attribute] += effect.value || 0;
        } else if (effect.kind === 'increased') {
          increased[attribute] += effect.value || 0;
        }
      }
    }
  }
  const supply = {};
  for (const attribute of ['str', 'dex', 'int']) {
    supply[attribute] = flat[attribute] * (1 + increased[attribute] / 100);
  }
  return supply;
}

// The attributes "per 80 Strength" lines count: the build's own, plus the assumed extra of an attribute commitment
// whose gear isn't solved yet (STACKING_EXTRA). Only these lines see the extra: counted for accuracy too, the extra
// Dexterity let about 100 attack skills drop Additional Accuracy and commit to Dexterity with no piece that uses it
// (2026-12-03).
function attributesForPerAttributeLines(build) {
  // A copy: the supply is kept for the rest of the evaluation (attributeSupplyOf), and the extra is for these lines only.
  const supply = { ...attributeSupplyOf(build) };
  if (build.stacking && build.stackingPending && STACKED_ATTRIBUTE[build.stacking]) {
    supply[STACKED_ATTRIBUTE[build.stacking]] += STACKING_EXTRA[build.stacking];
  }
  return supply;
}

// The highest requirement of each attribute among the build's gems (level 20), uniques and item bases.
function attributeRequirementsOf(build) {
  const requirements = { str: 0, dex: 0, int: 0 };
  const raise = (attribute, amount) => {
    requirements[attribute] = Math.max(requirements[attribute], amount);
  };
  const gems = [
    ...[build.skill, ...(build.buffs || [])].map(gem => ({ gem, requirement: GEM_ATTRIBUTE_REQUIREMENT })),
    ...linkedSupports(build).map(entry => ({ gem: entry.support, requirement: SUPPORT_ATTRIBUTE_REQUIREMENT })),
    ...(build.buffs || []).filter(buff => buff.supportAttributes).map(buff => ({ gem: { attributes: buff.supportAttributes }, requirement: SUPPORT_ATTRIBUTE_REQUIREMENT })),
  ];
  for (const { gem, requirement } of gems) {
    const attributes = gem.attributes || [];
    const shares = GEM_ATTRIBUTE_SHARES[attributes.length] || [];
    attributes.forEach((attribute, position) => raise(attribute, requirement * (shares[position] || 0)));
  }
  for (const unique of build.uniques) {
    for (const [attribute, amount] of Object.entries(unique.requirements || {})) {
      raise(attribute, amount || 0);
    }
  }
  if (build.gear) {
    for (const [attribute, amount] of Object.entries(gearRequirements(wornGear(build)))) {
      raise(attribute, amount);
    }
  }
  return requirements;
}

export function attributeDetailOf(build) {
  return { supply: attributeSupplyOf(build), requirements: attributeRequirementsOf(build) };
}

function attributeShortOf(build) {
  const supply = attributeSupplyOf(build);
  const requirements = attributeRequirementsOf(build);
  const short = {};
  for (const attribute of ['str', 'dex', 'int']) {
    short[attribute] = Math.ceil(requirements[attribute] - supply[attribute]);
  }
  return short;
}

// ---------- scoring ----------
// Raw damage can't be compared between a minion skill, a spell and an attack (their bases mean different
// things), so a build's offence is measured against its own bare skill: how far its pieces scale it.
const bareOffenceCache = new Map();

// An attack's baseline is the best of its weapons bare (the weapon base's damage now counts), so a staff's lower
// damage shows against a two-handed axe's; any other skill is measured against itself with the build's weapon.
function bareOffence(build) {
  const weaponCounts = build.skill.types.includes('Attack') && weaponBases !== null;
  const key = build.skill.name + '|' + (weaponCounts ? 'best weapon' : build.weapon) + '|' + (build.ailment || '');
  if (bareOffenceCache.has(key)) {
    return bareOffenceCache.get(key);
  }
  let value = 0;
  const weapons = weaponCounts ? weaponChoicesFor(build.skill) : [build.weapon];
  for (const weapon of weapons) {
    value = Math.max(value, bareOffenceWith(build, weapon));
  }
  bareOffenceCache.set(key, value);
  return value;
}

function bareOffenceWith(build, weapon) {
  const bare = { skill: build.skill, ascendancy: NO_ASCENDANCY, weapon, ailment: build.ailment,
    supports: [], notables: [], keystones: [], uniques: [], buffs: [], flasks: [] };
  const bareContext = contextOf(bare);
  bareContext.everyHitLands = true;
  return bestOffence(bare, bareContext).value;
}

// The reference rare one-handed sword's damage per second: the unit of weaponBaseFactor (any constant would do, as
// the baseline carries it too; this keeps the factor near 1).
function referenceAttackDamagePerSecond() {
  const sword = referenceWeaponOf('sword');
  return sword ? sword.damagePerSecond : 1;
}

// The DPS a ready build needs against a pinnacle boss: 100,000 in total (hits, their ailments, damage over time and
// minions together, after the boss's resistances), a player's rule (the user, 2026-12-10): below it a build isn't a
// valid endgame build. Like READY_LIFE it isn't a wall: the score takes (DPS / floor) squared below it, so the
// planner first adds damage, and a build that can't reach it falls behind those that can.
const READY_DPS = 100000;

// The build's damage in numbers, worked out once for both pages (2026-12-10): the evaluation keeps it
// (evaluation.damage), damageOf returns it, and the Path of Building view and the generator's cards show the same
// figure. totalDps is the damage as built (the hit or damage over time, the ailment its hits inflict, or its
// minions'), against a pinnacle boss; upkeepShare, the share of uses its mana pays for, stands beside it, and
// sustainedDps (the two multiplied) is what the DPS floor reads. Both null when there is no figure.
function damageInNumbersOf(build, context, defenceResult, offence, upkeep) {
  const parts = {};
  offenceOf(build, context, offence.branch, parts);
  const damage = damageFromParts(build, context, parts, upkeep.share, offence.branch);
  damage.ehp = defenceResult.ehp;
  damage.life = defenceResult.life;
  if (damage.totalDps === null || !Number.isFinite(damage.totalDps)) {
    damage.totalDps = null;
    damage.sustainedDps = null;
  } else {
    damage.sustainedDps = damage.totalDps * upkeep.share;
  }
  return damage;
}

// 1 at READY_DPS or above (or without a figure), (DPS / READY_DPS) squared below it.
function dpsReadinessOf(dps) {
  if (dps === null || dps >= READY_DPS) {
    return 1;
  }
  return Math.pow(Math.max(dps, 0) / READY_DPS, 2);
}

export function evaluateBuild(build) {
  const outerEvaluation = piecesInEvaluation;
  piecesInEvaluation = { build, pieces: null, attributeSupply: null };
  try {
    return evaluateBuildPieces(build);
  } finally {
    piecesInEvaluation = outerEvaluation;
  }
}

// The context a build is scored in, with what the offence reads besides its pieces: defences first, as lines that
// turn a defence into damage (perDefence: Righteous Fire, Ephemeral Edge, Dreamfeather) read the build's own life,
// energy shield, armour and evasion; then its accuracy; then its warcries' exerts at the offence's own attack speed
// (exertOf: exerts change damage, never speed, so one speed probe settles them).
function fightContextOf(build) {
  const context = contextOf(build);
  const defenceResult = defenceOf(build, context);
  context.defence = { life: defenceResult.life, energyShield: defenceResult.energyShield, armour: defenceResult.armour,
    evasion: defenceResult.evasion, overcappedFire: defenceResult.overcappedFire, overcappedLightning: defenceResult.overcappedLightning, mana: defenceResult.mana,
    unreservedMana: defenceResult.unreservedMana, lowLifeByReservation: defenceResult.lowLifeByReservation };
  context.accuracy = accuracyOf(build, context);
  context.accuracyRating = accuracyOf(build, context, { ownRatingOnly: true });
  if (!context.exert) {
    return { context, defenceResult };
  }
  const useSpeed = offenceOf(build, context, NO_CRIT_BRANCH).useSpeed;
  context.exert = exertOf(build, context, usesPerSecondOf(build, context, useSpeed));
  // The defences again at that rate: Echoes of Creation's life taken on each attack follows it.
  const settled = defenceOf(build, context);
  context.defence = { life: settled.life, energyShield: settled.energyShield, armour: settled.armour,
    evasion: settled.evasion, overcappedFire: settled.overcappedFire, overcappedLightning: settled.overcappedLightning, mana: settled.mana,
    unreservedMana: settled.unreservedMana, lowLifeByReservation: settled.lowLifeByReservation };
  return { context, defenceResult: settled };
}

function evaluateBuildPieces(build) {
  const { context, defenceResult } = fightContextOf(build);
  const offence = bestOffence(build, context);
  // The skill is used only as often as the build can pay for it.
  const upkeep = manaUpkeepOf(build, context, defenceResult, offence.useSpeed);
  offence.value *= upkeep.share;
  const damage = damageInNumbersOf(build, context, defenceResult, offence, upkeep);
  const dps = damage.totalDps;
  const dpsReadiness = dpsReadinessOf(damage.sustainedDps);
  const scaling = offence.value / bareOffence(build);
  const defence = defenceResult.index;
  const clear = clearOf(build, context);
  const problems = problemsOf(build, context);
  const attributes = attributeFactor(build);
  const score = Math.pow(scaling, SCORE_WEIGHTS.offence) * Math.pow(defence, SCORE_WEIGHTS.defence)
    * Math.pow(clear, SCORE_WEIGHTS.clear) * attributes * dpsReadiness;
  const utility = utilityOf(build, context);
  return { score: problems.length > 0 ? 0 : score, offence: offence.value, scaling, defence, ehp: defenceResult.ehp, pool: defenceResult.pool, life: defenceResult.life, dps, dpsReadiness,
    sustainedDps: damage.sustainedDps, damage,
    energyShield: defenceResult.energyShield, clear, crit: offence.crit,
    critChance: offence.critChance, accuracy: context.accuracy, accuracyRating: context.accuracyRating, hitChance: hitChanceOf(context), problems, tags: [...context.tags].sort(), shares: context.shares,
    attributes, maxHit: defenceResult.maxHit, recovery: defenceResult.recovery, sheet: defenceSheetOf(defenceResult),
    mana: defenceResult.mana, unreservedMana: defenceResult.unreservedMana, upkeep,
    movementSpeed: utility.movementSpeed, itemRarity: utility.itemRarity, itemQuantity: utility.itemQuantity };
}

// ---------- damage in numbers ----------
// The power score compares a build with its own bare skill, so its offence is an index without units. damageOf works
// the same build's damage out in numbers, from the same lines the index sums (offenceOf's parts), the way the game
// does: the skill's base damage (a spell's own, an attack's weapon hit plus its added damage), times the increases
// summed, times each "more" multiplied, times the average crit, times the share of hits that land, through the
// enemy's resistances (lowered by penetration, exposure and curses), times the debuffs on it (shock, impale), times
// the uses per second, the totems or mines that each use it and the counted minions; then the ailment the hits leave.
// The share of uses the build's mana pays for (upkeepShare) is reported beside it, not multiplied in: Path of
// Building's DPS doesn't count it either, and a reading that misses a reservation line would otherwise leave a build
// almost no damage. The power score doesn't read any of it (it stays the index, which calibration is measured on), and
// nothing here changes an evaluation.
//
// Returns { kind: 'hit' | 'dot' | 'minion' | null, reason (when there is no figure), enemy, base, stages: [{ key, label, factor,
// value, note }], hitDps, ailment, ailmentDps, sheetDps, totalDps, critChance, critMultiplier, hitChance,
// usesPerSecond, upkeepShare, ehp, life }. Each stage's value is the running figure after it; factor is what it
// multiplied by (null for the base and the ailment, which add).
// The enemy the figure is worked out against: Path of Building's default enemy, a Guardian or Pinnacle boss with 50%
// elemental and 30% chaos resistance (its ConfigOptions.lua, enemyIsBoss), so the two figures meet. Curses and
// exposure lower a resistance down to -200% (its ResistFloor); penetration is taken off after that, with no floor
// (CalcOffence.lua). The index keeps its own map boss (40% and 25%, floor -50%), which calibration was measured
// against.
export const DAMAGE_ENEMY = { name: 'a Pinnacle boss', elemental: 50, chaos: 30, floor: -200 };
const NO_PENETRATION = { fire: 0, cold: 0, lightning: 0, chaos: 0, physical: 0 };

export function damageOf(build) {
  const outerEvaluation = piecesInEvaluation;
  piecesInEvaluation = { build, pieces: null, attributeSupply: null };
  try {
    const { context, defenceResult } = fightContextOf(build);
    const offence = bestOffence(build, context);
    const upkeep = manaUpkeepOf(build, context, defenceResult, offence.useSpeed);
    return damageInNumbersOf(build, context, defenceResult, offence, upkeep);
  } finally {
    piecesInEvaluation = outerEvaluation;
  }
}

function damageFromParts(build, context, parts, sustainShare, branch) {
  const result = {
    kind: null, reason: null, enemy: DAMAGE_ENEMY, base: null, stages: [], hitDps: 0, ailment: null, ailmentDps: 0,
    sheetDps: null, totalDps: null, critChance: parts.critChance, critMultiplier: parts.critMultiplier,
    hitChance: hitChanceOf(context), usesPerSecond: null, upkeepShare: sustainShare,
    charges: { power: context.powerCharges, frenzy: context.frenzyCharges, endurance: context.enduranceCharges },
    crit: { base: parts.baseCrit, increased: parts.critIncreased, more: parts.critMore },
    // Chances to deal Double and Triple Damage (percent, before the 100% cap) and the hit's factor from them, and the
    // factor from Lucky rolls; both are in the "more" stage.
    doubleDamage: { double: parts.doubleDamageChance || 0, triple: parts.tripleDamageChance || 0, factor: parts.doubleFactor || 1 },
    luck: { damage: parts.luckFactor || 1, critDamage: parts.critLuckFactor || 1, critChanceBeforeLuck: parts.critChanceBeforeLuck },
  };
  if (context.isMinion) {
    const minionBase = minionHitBase(build, context, parts);
    if (minionBase === null) {
      result.reason = 'our data has no monster for ' + build.skill.name + '\'s minions';
      return result;
    }
    return minionDamageInNumbers(result, build, context, parts, minionBase);
  }
  const dotBase = ownDamageOverTimeBase(build, context, parts);
  if (dotBase !== null && hitsAndDamagesOverTime(build, context)) {
    return hitAndDamageOverTimeInNumbers(result, build, context, parts, dotBase, branch);
  }
  if (dotBase !== null) {
    return damageOverTimeInNumbers(result, context, parts, dotBase);
  }
  const hitBase = ownHitBase(build, context, parts);
  if (hitBase === null) {
    result.reason = 'our data has no base damage for ' + build.skill.name;
    return result;
  }
  return hitDamageInNumbers(result, build, context, parts, hitBase);
}

// ---------- skills that hit and leave their own damage over time (2026-12-10) ----------
// Exsanguinate, Fire Trap, Essence Drain, Reap, Vortex and the like hit and then deal damage over time of their own
// (the wiki gives both: baseDamage and baseDotPerSecond). The figure used to take only the damage over time, so a
// pasted Exsanguinate dealt 1.3 million where Path of Building's hits alone deal 1.3 billion. Both count now: the hit
// through the hit's own rules (crits, speed, every trap or totem dealing it, penetration) and the damage over time
// through its own (no crits, the damage over time multiplier, one instance whatever the speed), added together. The
// offence index scores both parts too (offenceOf).
function hitsAndDamagesOverTime(build, context) {
  return Boolean(build.skill.baseDamage) && context.types.has('Damage') && !context.ailment;
}

// The same context seen as a hit: not damage over time, so lines for damage over time ("increased Damage over Time",
// Swift Affliction's more) don't scale the hit, and the hit's own (crits, speed, every proxy dealing it) do. A copy,
// so the coverage it reads is kept apart from the original's.
// Kept per context (the index asks for it on every probe, and the coverage cache is per context), and made again
// when the context's minion count or exerts change, which the context sets after reading some lines.
const hitViewCache = new WeakMap();

function hitViewOf(context) {
  const kept = hitViewCache.get(context);
  if (kept && kept.minionCount === context.minionCount && kept.exert === context.exert) {
    return kept.view;
  }
  const tags = new Set(context.tags);
  tags.delete('dot');
  const view = { ...context, isDamageOverTime: false, tags };
  hitViewCache.set(context, { view, minionCount: context.minionCount, exert: context.exert });
  return view;
}

function hitAndDamageOverTimeInNumbers(result, build, context, dotParts, dotBase, branch) {
  const overTime = damageOverTimeInNumbers({ ...result, stages: [] }, context, dotParts, dotBase);
  const hitContext = hitViewOf(context);
  const hitParts = {};
  offenceOf(build, hitContext, branch || NO_CRIT_BRANCH, hitParts);
  const hitBase = ownHitBase(build, hitContext, hitParts);
  if (hitBase === null) {
    return overTime;
  }
  result.critChance = hitParts.critChance;
  result.critMultiplier = hitParts.critMultiplier;
  result.crit = { base: hitParts.baseCrit, increased: hitParts.critIncreased, more: hitParts.critMore };
  hitDamageInNumbers(result, build, hitContext, hitParts, hitBase);
  const overTimeDps = overTime.totalDps || 0;
  result.ownDot = { base: overTime.base, stages: overTime.stages, dps: overTimeDps, sheetDps: overTime.sheetDps };
  if (overTimeDps > 0) {
    result.totalDps += overTimeDps;
    result.sheetDps += overTime.sheetDps || 0;
    result.stages.push({ key: 'ownDot', label: 'The skill\'s own damage over time', factor: null, value: result.totalDps,
      note: 'per second, through resistances (its own stages under ownDot)', added: overTimeDps });
  }
  return result;
}

// The base damage per second of a skill whose damage is its own damage over time (Essence Drain's, Righteous Fire's):
// the gem's level-20 base, or the share of a defence it deals (perDefence lines, read into parts.baseFromDefence).
// null for a skill whose damage is its hits.
function ownDamageOverTimeBase(build, context, parts) {
  if (!context.isDamageOverTime || parts.ailmentFromHits) {
    return null;
  }
  if (parts.baseFromDefence > 0) {
    return { perUse: parts.baseFromDefence, source: 'defence', byType: null };
  }
  const byType = build.skill.baseDotPerSecond;
  if (!byType) {
    return null;
  }
  const level = gemLevelOf(parts, build.skill);
  const atLevel = valueAtGemLevel(build.skill.baseDotByLevel, level, sumOfValues(byType), sumOfValues);
  return { perUse: atLevel.value, source: 'skill', byType, level: atLevel.level };
}

// The gem's level for its own damage: its own level (build.skill.gemLevel, 20 when the build doesn't set one) and the
// level lines that reach it (parts.levels holds both, at their uptime). A build that sets its gem's level (a pasted
// build's level 1 gem) goes down the table to level 1; otherwise lines only raise it from 20.
const DATA_BASE_LEVEL = 20;

function gemLevelOf(parts, skill) {
  const levels = parts.levels || 0;
  if (skill && skill.gemLevel !== undefined && skill.gemLevel !== null) {
    return Math.max(1, DATA_BASE_LEVEL + levels);
  }
  return DATA_BASE_LEVEL + Math.max(0, levels);
}

// A skill's damage at a gem level, from its per-level table (every level 1 to 40 the wiki lists): between two levels
// the line between them (level lines can count at an uptime), past the last listed level its last step's growth
// kept up, below the first listed level the first. { value, level: the level used, or null without a table }.
function valueAtGemLevel(byLevel, level, levelTwentyValue, valueOf) {
  if (!byLevel || level === DATA_BASE_LEVEL) {
    return { value: levelTwentyValue, level: byLevel ? DATA_BASE_LEVEL : null };
  }
  const table = new Map([[DATA_BASE_LEVEL, levelTwentyValue]]);
  for (const [key, entry] of Object.entries(byLevel)) {
    table.set(Number(key), valueOf(entry));
  }
  const levels = [...table.keys()].sort((first, second) => first - second);
  const first = levels[0];
  const last = levels[levels.length - 1];
  if (level <= first) {
    return { value: table.get(first), level: first };
  }
  if (level >= last) {
    const before = table.get(levels[levels.length - 2]) || table.get(last);
    const growth = before > 0 ? table.get(last) / before : 1;
    return { value: table.get(last) * Math.pow(growth, level - last), level };
  }
  const lower = Math.floor(level);
  const upper = Math.ceil(level);
  const lowerValue = table.get(lower) ?? table.get(DATA_BASE_LEVEL);
  const upperValue = table.get(upper) ?? lowerValue;
  return { value: lowerValue + (upperValue - lowerValue) * (level - lower), level };
}

// The base damage of one use of a hit skill, before any modifier: a spell's level-20 hit (the middle of its range)
// plus the flat damage added to it at the skill's effectiveness; an attack's weapon hit (the reference rare on the
// build's weapon base, or the solved weapon) plus its own and the build's added damage, at its effectiveness. Without
// solved gear, the rings, amulet and gloves add their usual flat damage (GEAR_ADDED_ATTACK_DAMAGE). null when the
// skill's damage isn't in our data.
function ownHitBase(build, context, parts) {
  const effectiveness = (context.skill.effectiveness || 100) / 100;
  if (hitsWithWeapon(context)) {
    const reference = referenceWeaponOf(heldWeaponOf(build));
    if (reference === null) {
      return null;
    }
    const weaponHit = reference.hit * parts.weaponDamage;
    const skillAdded = averageOfRanges(build.skill.attackAddedDamage);
    const gearAdded = build.gear ? 0 : GEAR_ADDED_ATTACK_DAMAGE;
    const added = parts.added + skillAdded + gearAdded;
    return { perUse: (weaponHit + added) * effectiveness, source: 'weapon', weaponHit, added, effectiveness };
  }
  if (!build.skill.baseDamage && build.skill.baseDamagePerCharge) {
    return perChargeHitBase(build, context, parts, effectiveness);
  }
  const byType = build.skill.baseDamage;
  const corpse = corpseExplosionDamage(build, context);
  if (!byType && corpse === 0) {
    return null;
  }
  let skillHit = 0;
  let level = null;
  if (byType) {
    const atLevel = valueAtGemLevel(build.skill.baseDamageByLevel, gemLevelOf(parts, build.skill), averageOfRanges(byType), averageOfRanges);
    skillHit = atLevel.value;
    level = atLevel.level;
  }
  return { perUse: skillHit + corpse + parts.added * effectiveness, source: 'skill', skillHit, corpse, added: parts.added,
    effectiveness, level };
}

// A corpse explosion's share of the corpse's life (Detonate Dead: 7.9% as fire on top of its own hit, the Scavenging
// gem 29.5% and nothing else), for skills that destroy the corpse. The corpse is a normal map monster at
// MAP_MONSTER_LEVEL (the game's monster life table, poewiki.net's monster_base_stats): builds that raise bigger
// corpses deal more (our estimate). 0 for other skills or without the minion data.
function corpseExplosionDamage(build, context) {
  const shares = build.skill.corpseLifeShare;
  if (!shares || !context.types.has('DestroysCorpse') || minionData === null) {
    return 0;
  }
  const corpseLife = valueAtListLevel(minionData.monsterLifeByLevel, MAP_MONSTER_LEVEL) || 0;
  let share = 0;
  for (const value of Object.values(shares)) {
    share += value;
  }
  return corpseLife * share;
}

// Discharge's hit: a base per charge it removes, of each kind (lightning per Power, fire per Endurance, cold per
// Frenzy Charge), times the charges the build keeps. Each use is counted with all of them, as Path of Building
// counts it; a build that spends its charges deals that only as often as it gains them back.
function perChargeHitBase(build, context, parts, effectiveness) {
  const chargesOfKind = { power: context.powerCharges || 0, frenzy: context.frenzyCharges || 0, endurance: context.enduranceCharges || 0 };
  const valueOf = perCharge => {
    let total = 0;
    for (const entry of Object.values(perCharge)) {
      total += (entry.range[0] + entry.range[1]) / 2 * chargesOfKind[entry.charge];
    }
    return total;
  };
  const atLevel = valueAtGemLevel(build.skill.baseDamagePerChargeByLevel, gemLevelOf(parts, build.skill),
    valueOf(build.skill.baseDamagePerCharge), valueOf);
  return { perUse: atLevel.value + parts.added * effectiveness, source: 'skill', skillHit: atLevel.value, added: parts.added,
    effectiveness, level: atLevel.level, charges: chargesOfKind };
}

function hitDamageInNumbers(result, build, context, parts, base) {
  result.kind = 'hit';
  result.base = base;
  const stages = new DamageStages(base.perUse, base.source === 'weapon' ? 'Weapon hit with added damage' : skillBaseLabel('Skill hit with added damage', base));
  const ownIncreased = parts.increased - parts.takenIncreased;
  stages.multiply('increased', 'Increased damage', 1 + ownIncreased / 100, roundTo(ownIncreased, 1) + '% increased, summed');
  multiplyMoreStages(stages, parts);
  stages.multiply('levels', 'Gem levels', levelStageFactor(base, parts), plusSign(parts.levels) + ' levels past 20');
  stages.multiply('extra', 'Gained as extra', 1 + parts.extra / 100, roundTo(parts.extra, 1) + '% of the hit as extra damage');
  const sheetHit = stages.value;
  const enemy = enemyDropsOf(parts.dropWithoutPenetration, parts.resistanceDrop);
  stages.multiply('crit', 'Critical strikes', parts.critFactor, critNote(parts));
  stages.multiply('accuracy', 'Hits that land', result.hitChance, roundTo(result.hitChance * 100, 1) + '% hit chance');
  const through = enemyThroughOf(context, enemy, parts.extraByType, parts.extra);
  stages.multiply('resistance', 'Enemy resistances', through, resistanceNote(context, enemy));
  stages.multiply('debuffs', 'Damage taken and debuffs', takenFactorOf(parts) * parts.shockFactor * parts.impaleFactor, debuffNote(parts));
  const averageHit = stages.value;
  const uses = realUsesOf(build, context, parts);
  result.usesPerSecond = uses.perSecond;
  stages.multiply('speed', 'Uses per second', uses.perSecond, roundTo(uses.perSecond, 2) + ' a second' + uses.note);
  stages.multiply('proxies', 'Totems, mines, traps and clones', uses.copies, 'each deals the hit');
  result.hitDps = stages.value;
  result.averageHit = averageHit;
  // Before the enemy's resistances and debuffs, as Path of Building's sheet and poe.ninja show a skill's DPS.
  const landedHit = sheetHit * parts.critFactor * result.hitChance;
  result.sheetDps = landedHit * uses.perSecond * uses.copies;
  addAilmentFromHits(result, stages, context, parts, sheetHit * result.hitChance, uses.perSecond * uses.copies);
  result.stages = stages.list;
  result.totalDps = stages.value;
  return result;
}

// The ailment the hits inflict (ignite, bleeding, poison), added as its own stage: a share of the plain hit (before
// crits and resistances) that inflicted it. Nothing for hits that inflict none.
function addAilmentFromHits(result, stages, context, parts, plainLandedHit, hitsPerSecond) {
  if (!parts.ailmentFromHits || !parts.ailmentModifiers) {
    return;
  }
  const plainHitPerSecond = plainLandedHit * hitsPerSecond;
  // Ailments are damage over time: their resistance is lowered by curses and exposure only.
  const ailmentThrough = (type, drop) => realThroughOf(type, drop, NO_PENETRATION);
  const ailmentDps = ailmentDamagePerSecond(context, plainHitPerSecond, hitsPerSecond, parts.ailmentModifiers,
    ailmentThrough) * takenFactorOf(parts) * parts.shockFactor;
  result.ailment = context.ailment;
  result.ailmentDps = ailmentDps;
  stages.add('ailment', ailmentNameOf(context.ailment) + ' from the hits', ailmentDps, 'per second, through resistances');
}

// ---------- minions' damage in numbers (scripts/minion_monsters.py, 2026-12-10) ----------
// A minion's hit is the game's monster damage at its level times its monster's damage multiplier and its attack's
// damage effectiveness (poewiki.net's monster_base_stats, monsters and skill_levels tables); an animated weapon's is
// the weapon's hit instead. Each minion hits once per its attack time, made faster by the build's minion speed lines,
// and the build keeps as many as its gem allows (or, for minions that expire, as many as its uses raise in their
// duration). The build's minion lines (increased and more damage, crits) are the offence index's own (parts).
// Monster figures are the game's; the counts where a gem has no limit, and the generic spectre and dominated
// monster, are our estimates (scripts/minion_monsters.py says why).

// The minion data (public/data/builds/mechanics-poe1.json's "minions"); set by prepareMechanics, null without it.
let minionData = null;
// A normal map monster's level in the endgame: the corpse a corpse explosion destroys.
const MAP_MONSTER_LEVEL = 83;
// A monster without an attack time in the data attacks this often (the game's usual 1.5 seconds; our estimate).
const DEFAULT_MONSTER_ATTACK_TIME = 1.5;

function minionFiguresOf(skill) {
  if (minionData === null || !minionData.skills) {
    return null;
  }
  return minionData.skills[skill.id] || null;
}

// A value from a list indexed by level: at a fractional level the line between the two levels around it, outside
// the listed levels the nearest one. null without a list or a value.
function valueAtListLevel(list, level) {
  if (!list) {
    return null;
  }
  let lowest = null;
  let highest = null;
  for (let index = 0; index < list.length; index++) {
    if (list[index] === null || list[index] === undefined) {
      continue;
    }
    if (lowest === null) {
      lowest = index;
    }
    highest = index;
  }
  if (lowest === null) {
    return null;
  }
  const clamped = Math.min(highest, Math.max(lowest, level));
  const lowerValue = listedValueAtOrBelow(list, Math.floor(clamped));
  const upperValue = listedValueAtOrAbove(list, Math.ceil(clamped));
  return lowerValue + (upperValue - lowerValue) * (clamped - Math.floor(clamped));
}

function listedValueAtOrBelow(list, level) {
  for (let index = level; index >= 0; index--) {
    if (list[index] !== null && list[index] !== undefined) {
      return list[index];
    }
  }
  return listedValueAtOrAbove(list, level);
}

function listedValueAtOrAbove(list, level) {
  for (let index = level; index < list.length; index++) {
    if (list[index] !== null && list[index] !== undefined) {
      return list[index];
    }
  }
  return listedValueAtOrBelow(list, level);
}

// The monster a minion skill raises: a named spectre's own (build.spectreMonster), else the skill's monster, else
// the generic one the data gives (a spectre, a dominated monster).
function minionMonsterOf(build, figures) {
  if (figures.namedMonsters && build.spectreMonster && figures.namedMonsters[build.spectreMonster]) {
    return figures.namedMonsters[build.spectreMonster];
  }
  if (figures.monster) {
    return figures.monster;
  }
  return figures.genericMonster || null;
}

// The minions' level: the gem's level stat at its level, a generic monster's own level, or the usual 70.
function minionLevelOf(figures, monster, gemLevel) {
  const fromGem = valueAtListLevel(figures.levelByGemLevel, gemLevel);
  if (fromGem !== null) {
    return fromGem;
  }
  if (monster && monster.level) {
    return monster.level;
  }
  return figures.defaultLevel || 70;
}

// The base of one minion's hit and how often it hits; null when the data has no monster for the skill.
function minionHitBase(build, context, parts) {
  const figures = minionFiguresOf(build.skill);
  if (figures === null) {
    return null;
  }
  const gemLevel = gemLevelOf(parts, build.skill);
  const monster = minionMonsterOf(build, figures);
  const level = minionLevelOf(figures, monster, gemLevel);
  if (figures.damage === 'weapon' || figures.damage === 'ownWeapon') {
    return weaponMinionHitBase(build, parts, figures, gemLevel, level);
  }
  if (!monster || !monster.damageMultiplier || minionData === null) {
    return null;
  }
  const monsterDamage = valueAtListLevel(minionData.monsterDamageByLevel, level);
  if (monsterDamage === null) {
    return null;
  }
  const effectiveness = (figures.attackEffectiveness || 100) / 100;
  const attackTime = monster.attackTime > 0 ? monster.attackTime : DEFAULT_MONSTER_ATTACK_TIME;
  return { perHit: monsterDamage * monster.damageMultiplier * effectiveness, attacksPerSecond: 1 / attackTime,
    source: 'monster', monsterName: monster.name || 'a monster', level, monsterDamage,
    damageMultiplier: monster.damageMultiplier, effectiveness, figures, gemLevel };
}

// An animated weapon's hit: our reference rare of the weapon kind (or of the build's own weapon, for Holy Strike
// and the clones, with its solved weapon's damage), plus the gem's added damage; it attacks at the weapon's speed.
function weaponMinionHitBase(build, parts, figures, gemLevel, level) {
  let weaponKind = figures.weaponKind || heldWeaponOf(build);
  if (figures.damage === 'ownWeapon') {
    weaponKind = heldWeaponOf(build);
  }
  let reference = referenceWeaponOf(weaponKind);
  if (reference === null) {
    reference = referenceWeaponOf('sword');
  }
  if (reference === null) {
    return null;
  }
  const weaponDamage = figures.damage === 'ownWeapon' ? parts.weaponDamage || 1 : 1;
  const added = valueAtListLevel(figures.addedDamageByLevel, gemLevel) || 0;
  return { perHit: reference.hit * weaponDamage + added, attacksPerSecond: reference.attacksPerSecond,
    source: 'weapon', monsterName: 'an animated ' + weaponKind, level, added, figures, gemLevel };
}

// How many of the minions the build keeps: Raise Spectre's count is the engine's own (minionCountOf, with the
// spectre lines); otherwise the gem's limit at its level, or for minions that expire, as many as the build's uses
// raise in their duration (its cast rate, or its cooldown), up to the limit.
function minionsKeptOf(build, context, figures, gemLevel) {
  if (context.minionCount) {
    return { count: mainMinionsOf(build, context), note: 'the spectres the build keeps' };
  }
  let limit = figures.limitFixed;
  if (limit === undefined) {
    limit = valueAtListLevel(figures.limitByLevel, gemLevel);
  }
  if (limit === null || limit === undefined || limit <= 0) {
    limit = 1;
  }
  const duration = valueAtListLevel(figures.durationSecondsByLevel, gemLevel);
  let perUse = figures.perUseFixed;
  if (perUse === undefined) {
    perUse = valueAtListLevel(figures.perUseByLevel, gemLevel);
  }
  if (!duration || !perUse) {
    return { count: limit, note: 'the gem\'s limit' };
  }
  let usesPerSecond = ownUsesPerSecond(build, context);
  if (build.skill.cooldown > 0) {
    usesPerSecond = Math.min(usesPerSecond, 1 / build.skill.cooldown);
  }
  const raised = perUse * usesPerSecond * duration;
  if (raised >= limit) {
    return { count: limit, note: 'the gem\'s limit' };
  }
  return { count: raised, note: roundTo(usesPerSecond, 2) + ' uses a second, ' + perUse + ' each, lasting '
    + roundTo(duration, 1) + ' seconds' };
}

function minionDamageInNumbers(result, build, context, parts, base) {
  result.kind = 'minion';
  result.base = base;
  const label = base.source === 'weapon'
    ? 'Animated weapon hit (' + base.monsterName + ')'
    : 'Minion hit (' + base.monsterName + ', level ' + roundTo(base.level, 1) + ')';
  const stages = new DamageStages(base.perHit, label);
  const ownIncreased = parts.increased - parts.takenIncreased;
  stages.multiply('increased', 'Increased damage', 1 + ownIncreased / 100, roundTo(ownIncreased, 1) + '% increased, summed');
  multiplyMoreStages(stages, parts);
  stages.multiply('extra', 'Gained as extra', 1 + parts.extra / 100, roundTo(parts.extra, 1) + '% of the hit as extra damage');
  const sheetHit = stages.value;
  stages.multiply('crit', 'Critical strikes', parts.critFactor, critNote(parts));
  const enemy = enemyDropsOf(parts.dropWithoutPenetration, parts.resistanceDrop);
  const through = enemyThroughOf(context, enemy, parts.extraByType, parts.extra);
  stages.multiply('resistance', 'Enemy resistances', through, resistanceNote(context, enemy));
  stages.multiply('debuffs', 'Damage taken and debuffs', takenFactorOf(parts) * parts.shockFactor * parts.impaleFactor, debuffNote(parts));
  result.averageHit = stages.value;
  const attacksPerSecond = base.attacksPerSecond * parts.speedFactor;
  result.usesPerSecond = attacksPerSecond;
  stages.multiply('speed', 'Hits per second', attacksPerSecond, roundTo(attacksPerSecond, 2) + ' a second, each minion');
  const kept = minionsKeptOf(build, context, base.figures, base.gemLevel);
  result.minions = kept.count;
  stages.multiply('minions', 'Minions', kept.count, roundTo(kept.count, 1) + ': ' + kept.note);
  result.hitDps = stages.value;
  result.sheetDps = sheetHit * parts.critFactor * attacksPerSecond * kept.count;
  addAilmentFromHits(result, stages, context, parts, sheetHit, attacksPerSecond * kept.count);
  result.stages = stages.list;
  result.totalDps = stages.value;
  return result;
}

function damageOverTimeInNumbers(result, context, parts, base) {
  result.kind = 'dot';
  result.base = base;
  const label = base.source === 'defence' ? 'Base damage per second from your defences' : 'Skill damage per second';
  const stages = new DamageStages(base.perUse, skillBaseLabel(label, base));
  const ownIncreased = parts.increased - parts.takenIncreased;
  stages.multiply('increased', 'Increased damage', 1 + ownIncreased / 100, roundTo(ownIncreased, 1) + '% increased, summed');
  stages.multiply('more', 'More damage', parts.more, 'each "more" multiplied');
  stages.multiply('levels', 'Gem levels', levelStageFactor(base, parts), plusSign(parts.levels) + ' levels past 20');
  stages.multiply('dotMultiplier', 'Damage over time multiplier', parts.dotFactor, '+' + roundTo(parts.dotMultiplier, 1) + '%');
  result.sheetDps = stages.value * parts.proxyFactor;
  const enemy = enemyDropsOf(parts.dropWithoutPenetration, null);
  stages.multiply('resistance', 'Enemy resistances', ownThroughOf(context, enemy), resistanceNote(context, enemy) + '; penetration doesn\'t reach damage over time');
  stages.multiply('debuffs', 'Damage taken and debuffs', takenFactorOf(parts) * parts.shockFactor, debuffNote(parts));
  stages.multiply('proxies', 'Totems, mines, traps and clones', parts.proxyFactor, 'each deals it');
  result.stages = stages.list;
  result.totalDps = stages.value;
  return result;
}

// A base read at the gem's own level (its per-level table) already holds its levels: no level stage for it; without
// a table the index's estimate per level (DAMAGE_PER_GEM_LEVEL) stands in.
function levelStageFactor(base, parts) {
  return base.level !== null && base.level !== undefined ? 1 : parts.levelFactor;
}

function skillBaseLabel(label, base) {
  let text = label;
  if (base.level !== null && base.level !== undefined) {
    text += ', gem level ' + roundTo(base.level, 1);
  }
  if (base.charges) {
    text += ', removing ' + base.charges.power + ' power, ' + base.charges.frenzy + ' frenzy and ' + base.charges.endurance + ' endurance charges';
  }
  return text;
}

// A hit's "more" stages: the "more" lines, then the chances to deal Double and Triple Damage and the Lucky or
// Unlucky rolls (2026-12-11), which offenceOfView keeps in parts.more but are rules of their own, shown apart so the
// figure says where they come in.
function multiplyMoreStages(stages, parts) {
  const doubleFactor = parts.doubleFactor || 1;
  const luckFactor = parts.luckFactor || 1;
  stages.multiply('more', 'More damage', parts.more / (doubleFactor * luckFactor), 'each "more" multiplied');
  stages.multiply('doubleDamage', 'Double and triple damage', doubleFactor, doubleDamageNote(parts));
  stages.multiply('lucky', 'Lucky rolls', luckFactor, luckFactor > 1 ? 'the better of two damage rolls' : 'the worse of two damage rolls');
}

function doubleDamageNote(parts) {
  const notes = [];
  if (parts.doubleDamageChance > 0) {
    notes.push(roundTo(Math.min(100, parts.doubleDamageChance), 1) + '% chance to deal double damage');
  }
  if (parts.tripleDamageChance > 0) {
    notes.push(roundTo(Math.min(100, parts.tripleDamageChance), 1) + '% chance to deal triple damage');
  }
  return notes.join(', ') + ' (chances added up, at most 100%)';
}

function critNote(parts) {
  let note = roundTo(parts.critChance * 100, 1) + '% chance';
  if (parts.critChanceLuck > 0 && parts.critChanceBeforeLuck !== undefined && parts.critChance !== parts.critChanceBeforeLuck) {
    note += ' (lucky: ' + roundTo(parts.critChanceBeforeLuck * 100, 1) + '% rolled twice)';
  }
  note += ', ' + Math.round(parts.critMultiplier) + '% multiplier';
  if (parts.critLuckFactor > 1) {
    note += ', crits\' damage lucky';
  }
  return note;
}

// The running figure and the stages that made it. A stage whose factor is 1 is left out, so the list shows only what
// changes the damage.
class DamageStages {
  constructor(base, label) {
    this.value = base;
    this.list = [{ key: 'base', label, factor: null, value: base, note: '' }];
  }

  multiply(key, label, factor, note) {
    if (!Number.isFinite(factor) || Math.abs(factor - 1) < 0.0005) {
      return;
    }
    this.value *= factor;
    this.list.push({ key, label, factor, value: this.value, note });
  }

  add(key, label, amount, note) {
    if (!(amount > 0)) {
      return;
    }
    this.value += amount;
    this.list.push({ key, label, factor: null, value: this.value, note, added: amount });
  }
}

// The skill's real uses per second and the copies that deal each use. A character's own use is its cast or attack
// rate times its speed. A mine or trap is thrown at its own rate (minesOf, trapsOf: throws per second from the base
// throw time), which the index measures on a damped scale instead (throwSpeedFactor); here the real rate counts, and
// a trap skill's cooldown lets through what it really does, not its share against the bare skill.
function realUsesOf(build, context, parts) {
  const clones = cloneDamageTimes(context);
  if (throwsTraps(context)) {
    const traps = context.proxies.traps;
    const cooldown = build.skill.cooldown;
    const bareShare = cooldown > 0 ? Math.min(1, (1 / cooldown) * TRAP_BASE_THROW_TIME) : 1;
    const cooldownShare = Math.min(1, traps.cooldownShare * bareShare);
    return { perSecond: traps.throwsPerSecond, copies: traps.perThrow * cooldownShare * clones,
      note: ' (throws: ' + traps.perThrow + ' traps each)' };
  }
  if (throwsMines(context)) {
    const mines = context.proxies.mines;
    return { perSecond: mines.throwsPerSecond, copies: mines.perThrow * clones, note: ' (throws: ' + mines.perThrow + ' mines each)' };
  }
  return { perSecond: ownUsesPerSecond(build, context) * parts.speedFactor, copies: parts.proxyFactor, note: '' };
}

// What lowers the enemy's resistances, split as the game applies it: curses and exposure (lowered, then floored) and
// penetration (taken off the hit after the floor). totalDrop holds both (the index's resistanceDrop); null for damage
// over time, which penetration doesn't reach.
function enemyDropsOf(dropWithoutPenetration, totalDrop) {
  const penetration = {};
  for (const type of DAMAGE_TYPES) {
    penetration[type] = totalDrop ? Math.max(0, (totalDrop[type] || 0) - (dropWithoutPenetration[type] || 0)) : 0;
  }
  return { lowered: dropWithoutPenetration, penetration };
}

function enemyBaseResistance(type) {
  return type === 'chaos' ? DAMAGE_ENEMY.chaos : DAMAGE_ENEMY.elemental;
}

// The enemy's resistance to a type after curses and exposure (floored at -200%), then penetration.
function enemyResistanceAfter(type, lowered, penetration) {
  const afterCurses = Math.max(DAMAGE_ENEMY.floor, enemyBaseResistance(type) - (lowered[type] || 0));
  return afterCurses - (penetration[type] || 0);
}

// The share of one damage type's damage that gets through (physical: all of it; armour isn't counted).
function realThroughOf(type, lowered, penetration) {
  if (type === 'physical') {
    return 1;
  }
  return 1 - enemyResistanceAfter(type, lowered, penetration) / 100;
}

// The share of the hit that gets through the enemy's resistances, the extra damage gained as other types included,
// each type at its own resistance: (own hit at its types' shares + the extra of each type) / (1 + all extra).
function enemyThroughOf(context, enemy, extraByType, extra) {
  const ownThrough = ownThroughOf(context, enemy);
  let total = ownThrough * (1 + (extraByType.any || 0) / 100);
  for (const type of DAMAGE_TYPES) {
    const amount = extraByType[type] || 0;
    if (amount !== 0) {
      total += amount / 100 * realThroughOf(type, enemy.lowered, enemy.penetration);
    }
  }
  return total / (1 + extra / 100);
}

// The share of the skill's own damage that gets through, its types weighed by their shares after conversion.
function ownThroughOf(context, enemy) {
  let through = 0;
  let shareTotal = 0;
  for (const type of DAMAGE_TYPES) {
    const share = context.shares[type] || 0;
    through += share * realThroughOf(type, enemy.lowered, enemy.penetration);
    shareTotal += share;
  }
  if (shareTotal <= 0) {
    return 1;
  }
  return through / shareTotal;
}

// "cold 50% → -60% → -85%" for each type the skill deals: the enemy's resistance, after curses and exposure, after
// penetration.
function resistanceNote(context, enemy) {
  const notes = [];
  for (const type of DAMAGE_TYPES) {
    if (!(context.shares[type] > 0) || type === 'physical') {
      continue;
    }
    const base = enemyBaseResistance(type);
    const afterCurses = Math.max(DAMAGE_ENEMY.floor, base - (enemy.lowered[type] || 0));
    let note = type + ' ' + base + '% → ' + Math.round(afterCurses) + '%';
    if ((enemy.penetration[type] || 0) > 0) {
      note += ' → ' + Math.round(afterCurses - enemy.penetration[type]) + '% with penetration';
    }
    notes.push(note);
  }
  return notes.length > 0 ? notes.join(', ') : 'physical damage, which the enemy doesn\'t resist';
}

// "Enemies take N% increased Damage": a multiplier of its own (it was summed with the increases in parts.increased).
function takenFactorOf(parts) {
  return Math.max(0, 1 + (parts.takenIncreased || 0) / 100);
}

function debuffNote(parts) {
  const notes = [];
  if ((parts.takenIncreased || 0) > 0.05) {
    notes.push(roundTo(parts.takenIncreased, 1) + '% increased damage taken');
  }
  if (parts.shockFactor > 1.0005) {
    notes.push('shock ' + Math.round((parts.shockFactor - 1) * 100) + '% more taken');
  }
  if (parts.impaleFactor > 1.0005) {
    notes.push('impale ' + Math.round((parts.impaleFactor - 1) * 100) + '% added');
  }
  return notes.join(', ');
}

function ailmentNameOf(ailment) {
  const names = { ignite: 'Ignite', bleed: 'Bleeding', poison: 'Poison' };
  return names[ailment] || ailment;
}

// ---------- gem levels ----------
// A gem's effects at a level other than the 20 our data reads them at: an effect whose value changes with level
// carries it per level ("byLevel", index = level 1 to 40, from each level's text on poewiki; scripts/
// build_mechanics.py). A level the wiki has no figure for takes the nearest one below it, else above it; past 40 the
// level 40 figure. Effects without a table stay as they are. For the Path of Building view (public/pobdps.js), whose
// gems have their own levels; the generator plans every gem at 20.
const LAST_TABLE_LEVEL = 40;

export function effectsAtGemLevel(effects, level) {
  const wanted = Math.min(LAST_TABLE_LEVEL, Math.max(1, Math.round(level)));
  return effects.map(effect => {
    if (!effect.byLevel) {
      return effect;
    }
    const value = nearestLevelValue(effect.byLevel, wanted);
    if (value === null) {
      return effect;
    }
    return { ...effect, value };
  });
}

function nearestLevelValue(byLevel, level) {
  for (let below = level; below >= 1; below -= 1) {
    if (byLevel[below] !== null && byLevel[below] !== undefined) {
      return byLevel[below];
    }
  }
  for (let above = level + 1; above <= LAST_TABLE_LEVEL; above += 1) {
    if (byLevel[above] !== null && byLevel[above] !== undefined) {
      return byLevel[above];
    }
  }
  return null;
}

function averageOfRanges(byType) {
  let total = 0;
  for (const range of Object.values(byType || {})) {
    total += (range[0] + range[1]) / 2;
  }
  return total;
}

function sumOfValues(byType) {
  let total = 0;
  for (const value of Object.values(byType)) {
    total += value;
  }
  return total;
}

function plusSign(value) {
  return (value >= 0 ? '+' : '') + roundTo(value, 1);
}

// The card's defence numbers, rounded, from the gear choice the effective HP was measured with: life, energy
// shield, armour, evasion and the chance to evade an attack, physical damage reduction against the reference hit,
// block, spell block and suppression (percent), the resistances, "damage taken" lines as one percent (negative is
// less taken), and the "taken as" lines (which the effective HP doesn't count yet).
function defenceSheetOf(defence) {
  const hit = defence.hit;
  if (!hit) {
    return null;
  }
  const percent = share => Math.round(share * 100);
  const resistances = {};
  for (const [type, value] of Object.entries(hit.resistances)) {
    resistances[type] = Math.round(value);
  }
  const sheet = {
    life: Math.round(defence.life), energyShield: Math.round(defence.energyShield),
    armour: Math.round(defence.armour), evasion: Math.round(defence.evasion), evade: percent(hit.evade),
    physicalReduction: Math.round(hit.physicalReduction), block: percent(hit.block), spellBlock: percent(hit.spellBlock),
    suppress: percent(hit.suppress), resistances, damageTaken: Math.round((hit.takenFactor - 1) * 100),
  };
  if (defence.takenAs && defence.takenAs.length > 0) {
    sheet.takenAs = defence.takenAs.map(line => ({ from: line.from, to: line.to, value: roundTo(line.value, 1) }));
  }
  return sheet;
}

// The power score's weights, for the build planner's stages (public/buildstages.js), whose defaults reproduce it.
export const POWER_SCORE_WEIGHTS = SCORE_WEIGHTS;

// ---------- prices ----------
// Gives each unique its price in Divines (null when poe.ninja doesn't list it). Without this call the generator
// plans without prices.
export function attachPrices(index, chaosByName, divineChaos) {
  index.priced = true;
  for (const unique of index.uniques) {
    // A version of a unique ("Skin of the Lords (Iron Reflexes)") is priced as the item, which is what poe.ninja lists.
    let chaos = chaosByName[unique.name];
    if (typeof chaos !== 'number' && unique.baseName) {
      chaos = chaosByName[unique.baseName];
    }
    unique.price = typeof chaos === 'number' ? chaos / divineChaos : null;
  }
}

// The build's uniques' cost in Divines, an unpriced unique counted at UNPRICED_DIVINES. null when no prices
// were given.
// The uniques a build pays for: those it wears and those its buffs carry (the Animated Guardian's Garb).
function pricedUniquesOf(build) {
  const priced = [...build.uniques];
  for (const buff of build.buffs || []) {
    if (buff.carriedUnique) {
      priced.push(buff.carriedUnique);
    }
  }
  return priced;
}

export function costOf(build) {
  let total = 0;
  let anyPriced = false;
  for (const unique of pricedUniquesOf(build)) {
    if (unique.price === undefined) {
      continue;
    }
    anyPriced = true;
    total += unique.price === null ? UNPRICED_DIVINES : unique.price;
  }
  return anyPriced ? total : null;
}

// The power score: what the original plan chooses by and what every build reports.
function powerScore(build) {
  return evaluateBuild(build).score;
}

// The value score: the power over what the build's uniques cost. Each unique is weighed on its own, since a build
// doesn't buy its uniques as one item.
export function valueScore(build) {
  const score = evaluateBuild(build).score;
  return score / pricePenalty(build);
}

// What the value plan divides power by: per unique, 1 + PRICE_WEIGHT x ln(1 + its price in Divines).
export function pricePenalty(build) {
  let penalty = 1;
  for (const unique of pricedUniquesOf(build)) {
    if (unique.price === undefined) {
      continue;
    }
    const divines = unique.price === null ? UNPRICED_DIVINES : unique.price;
    penalty *= priceFactor(divines);
  }
  return penalty;
}

// What one bought piece costs the value score: 1 + PRICE_WEIGHT x ln(1 + its price in Divines). The card weighs an
// anointment's oils the same way (public/buildideas.js).
export function priceFactor(divines) {
  return 1 + PRICE_WEIGHT * Math.log(1 + divines);
}

// The value version of a score: the build planner's stage score over the same price penalty. For the power score
// this is valueScore.
function pricedScoreOf(scoreOf) {
  if (scoreOf === powerScore) {
    return valueScore;
  }
  return build => scoreOf(build) / pricePenalty(build);
}

// ---------- composing a build ----------
function emptyBuild(skill, ascendancy, weapon, ailment) {
  return { skill, ascendancy, weapon, ailment, supports: [], notables: [], keystones: [], uniques: startingUniquesOf(skill),
    buffs: [], flasks: [] };
}

function withPiece(build, field, piece) {
  const copy = { ...build, [field]: [...build[field], piece] };
  return copy;
}

function supportCandidates(build, index) {
  const chosen = [];
  for (const entry of build.supports) {
    chosen.push(entry.support);
  }
  const types = typesWithSupports(build.skill, chosen);
  const minionTypes = minionTypesOf(build);
  // A support the link item gives isn't socketed as well.
  const fromItems = new Set(itemSupportsOf(build).map(entry => baseSupportName(entry.support.name)));
  const candidates = [];
  for (const support of index.supports) {
    if (support.awakened) {
      continue;
    }
    let alreadyChosen = false;
    for (const entry of build.supports) {
      if (entry.support.name === support.name || baseSupportName(entry.support.name) === baseSupportName(support.name)) {
        alreadyChosen = true;
      }
    }
    if (alreadyChosen || support.trigger || hasSkippedFlag(support) || fromItems.has(baseSupportName(support.name))) {
      continue;
    }
    if (build.forbiddenAddedTypes && addsAnyType(support, build.forbiddenAddedTypes)) {
      continue;
    }
    if (support.weapons.length > 0 && !support.weapons.includes(weaponFamilyOf(heldWeaponOf(build)))) {
      continue;
    }
    const fit = supportFits(support, types, minionTypes, true);
    if (fit === null) {
      continue;
    }
    candidates.push({ support, via: fit });
  }
  return candidates;
}

// Whether a support adds one of these skill types (Spell Totem adds SummonsTotem). The build planner's playstyle
// limit forbids the supports that would change how the skill is delivered.
function addsAnyType(support, types) {
  for (const type of support.added || []) {
    if (types.includes(type)) {
      return true;
    }
  }
  return false;
}

// "Greater Multiple Projectiles Support" and "Greater Multiple Projectiles" variants count as one gem.
function baseSupportName(name) {
  return name.replace(/^(Greater|Lesser|Awakened) /, '').replace(/ Support$/, '');
}

function hasSkippedFlag(support) {
  for (const effect of support.effects) {
    if (effect.kind === 'flag' && SUPPORT_FLAGS_SKIPPED.has(effect.stat)) {
      return true;
    }
  }
  return false;
}

// A support that only reaches the minions has its "supported" effects apply to them.
function supportEntry(candidate) {
  if (candidate.via !== 'minion') {
    return { support: candidate.support, via: 'skill' };
  }
  const minionEffects = [];
  for (const effect of candidate.support.effects) {
    minionEffects.push({ ...effect, subject: effect.subject === 'supported' || !effect.subject ? 'minion' : effect.subject });
  }
  return { support: { ...candidate.support, effects: minionEffects }, via: 'minion' };
}

// Adds the best candidate of one kind while it improves the score enough. Returns the improved build.
// minimumGain: the share a piece must add to be kept (MIN_GAIN_TO_KEEP); ascendancy points have no other use, so
// their notables are kept for any gain (ASCENDANCY_MIN_GAIN).
function addBest(build, field, candidates, limit, makeEntry, isAllowed, scoreOf = powerScore, minimumGain = MIN_GAIN_TO_KEEP) {
  let current = build;
  let currentScore = scoreOf(current);
  while (current[field].length < limit) {
    let bestBuild = null;
    let bestScore = currentScore;
    const pool = typeof candidates === 'function' ? candidates(current) : candidates;
    for (const candidate of pool) {
      if (isAllowed && !isAllowed(current, candidate)) {
        continue;
      }
      if (alreadyIn(current[field], candidate)) {
        continue;
      }
      const trial = withPiece(current, field, makeEntry(candidate));
      const trialScore = scoreOf(trial);
      if (trialScore > bestScore) {
        bestScore = trialScore;
        bestBuild = trial;
      }
    }
    if (bestBuild === null || bestScore < currentScore * (1 + minimumGain)) {
      break;
    }
    current = bestBuild;
    currentScore = bestScore;
  }
  return current;
}

function alreadyIn(chosen, candidate) {
  const candidateName = candidate.support ? candidate.support.name : candidate.name;
  for (const entry of chosen) {
    const name = entry.support ? entry.support.name : entry.name;
    if (name === candidateName) {
      return true;
    }
  }
  return false;
}

function uniqueAllowed(build, unique) {
  let used = 0;
  if (!keepsReservationFit(build, 'uniques', unique)) {
    return false;
  }
  if (!keepsBuffSocketsFit(build, unique)) {
    return false;
  }
  // Wraithlord's "You cannot have Non-Spectre Minions": only a spectre build can wear it.
  if (hasFlagEffect(unique, 'spectreMinionsOnly') && !isSpectreSkill(build.skill)) {
    return false;
  }
  // A version that grants a keystone the build already has adds nothing for it.
  if (unique.baseName && unique.variant && keystonesHeldBy(build).has(unique.variant)) {
    return false;
  }
  for (const chosen of build.uniques) {
    // One of an item, whichever version of it (Skin of the Lords comes in one version per keystone).
    if ((chosen.baseName || chosen.name) === (unique.baseName || unique.name)) {
      return false;
    }
    if (chosen.slot === unique.slot) {
      used += 1;
    }
  }
  let slotCount = SLOT_COUNT[unique.slot] || 1;
  if (unique.slot === 'weapon') {
    slotCount = weaponsHeld(build);
  }
  if (used >= slotCount) {
    return false;
  }
  // Dual wielding holds no shield: a one-handed weapon and a shield is the "shield" plan.
  if (unique.category === 'Shield' && dualWields(build)) {
    return false;
  }
  // A two-handed weapon takes both hands, so it goes with no other weapon.
  if (unique.slot === 'weapon') {
    for (const chosen of build.uniques) {
      if (chosen.slot === 'weapon' && (chosen.twoHanded || unique.twoHanded)) {
        return false;
      }
    }
  }
  // Hands: a two-handed weapon leaves no room for a shield or quiver, and the other way round.
  for (const chosen of build.uniques) {
    if (chosen.twoHanded && unique.slot === 'offhand' && unique.category !== 'Quiver') {
      return false;
    }
    if (unique.twoHanded && chosen.slot === 'offhand' && chosen.category !== 'Quiver') {
      return false;
    }
  }
  if (unique.slot === 'weapon') {
    // A weapon unique has to be the weapon the build was planned around; "none" means no weapon matters.
    if (build.weapon === 'none') {
      return false;
    }
    if (build.weapon === 'shield') {
      return !unique.twoHanded;
    }
    return uniqueFitsWeapon(unique, build.weapon);
  }
  if (unique.category === 'Quiver' && build.weapon !== 'bow') {
    return false;
  }
  if (unique.category === 'Shield' && isTwoHandedWeapon(build.weapon)) {
    return false;
  }
  return true;
}

// Whether a piece carries a rule flag ("spectreMinionsOnly").
function hasFlagEffect(piece, flagName) {
  for (const effect of piece.effects || []) {
    if (effect.kind === 'flag' && effect.stat === flagName) {
      return true;
    }
  }
  return false;
}

// A unique weapon fits the planned weapon kind when it is of its family and held the same way: Starforge on a
// two-handed sword build, Paradoxica on a one-handed one. Two-handed melee weapons were planned as one-handers until
// 2026-11-25, and a two-handed unique then made the build two-handed.
function uniqueFitsWeapon(unique, weapon) {
  if (unique.weapon !== weaponFamilyOf(weapon)) {
    return false;
  }
  return Boolean(unique.twoHanded) === isTwoHandedWeapon(weapon);
}

// Every flask slot is filled (2026-12-01): a player never leaves one empty, and cards showed a single utility flask
// when the others added less than MIN_GAIN_TO_KEEP. The slots left are filled with the flasks that score best, even
// when they add little; a flask that would make the build a problem (score 0) isn't taken. A build holding The
// Traitor (Brutal Restraint's keystone: "Flasks Gain 4 Charges per empty Flask Slot every 5 seconds") keeps its slots
// empty on purpose, so it is left as it is.
function withFlaskSlotsFilled(build, index, scoreOf) {
  if (holdsTheTraitor(build)) {
    return build;
  }
  let current = build;
  while (true) {
    let best = null;
    let bestScore = 0;
    for (const flask of index.flasks) {
      if (!flaskAllowed(current, flask) || alreadyIn(current.flasks, flask)) {
        continue;
      }
      const trial = withPiece(current, 'flasks', flask);
      const score = scoreOf(trial);
      if (score > bestScore) {
        best = trial;
        bestScore = score;
      }
    }
    if (best === null) {
      return current;
    }
    current = best;
  }
}

function holdsTheTraitor(build) {
  return (build.tree?.keystones || []).includes('The Traitor');
}

// Utility flasks in the flask slots unique flasks leave.
function flaskAllowed(build, flask) {
  let uniqueFlasks = 0;
  for (const unique of build.uniques) {
    if (unique.slot === 'flask') {
      uniqueFlasks += 1;
    }
  }
  return (build.flasks || []).length + uniqueFlasks < UTILITY_FLASK_SLOTS;
}

// The curses a build can apply: one, and one more for each "You can apply an additional Curse" (Whispers of Doom, the
// Occultist's) among its pieces. That flag was read but never counted.
export function curseLimitOf(build) {
  let limit = MAX_CURSES;
  const lists = [build.notables, build.keystones, build.uniques];
  if (build.tree) {
    lists.push([{ effects: build.tree.effects }]);
  }
  for (const list of lists) {
    for (const piece of list || []) {
      for (const effect of piece.effects) {
        if (effect.kind === 'flag' && effect.stat === 'extraCurse') {
          limit += 1;
        }
      }
    }
  }
  return limit;
}

// Auras, heralds and reserved buffs that fit in the pools after efficiency (RESERVABLE_MANA_PERCENT and
// RESERVABLE_LIFE_PERCENT), and the curses curseLimitOf allows.
function buffAllowed(build, buff) {
  let curses = 0;
  for (const chosen of build.buffs) {
    if (chosen.kind === 'curse') {
      curses += 1;
    }
  }
  // One stance for the whole build: Flesh and Stone in Sand Stance can't sit beside Blood and Sand in Blood Stance.
  if (buff.stance && (build.buffs || []).some(chosen => chosen.stance && chosen.stance !== buff.stance)) {
    return false;
  }
  // A support spectre is raised with the main skill's gem, and its aura can't sit beside the same aura of yours.
  if (buff.kind === 'spectre' && !supportSpectreAllowed(build, buff)) {
    return false;
  }
  if (sharesAnAura(build, buff)) {
    return false;
  }
  // Up to five warcries on Autoexertion beside at most MAX_BUFFS other buffs.
  const chosenWarcries = plannedWarcries(build).length;
  if (buff.kind === 'warcry' && chosenWarcries >= warcryLimitOf(build)) {
    return false;
  }
  if (buff.kind !== 'warcry' && (build.buffs || []).length - chosenWarcries >= MAX_BUFFS) {
    return false;
  }
  // Each buff takes a socket, an aura linked to Eternal Blessing or Arrogance two, a support spectre none.
  let sockets = buff.sockets ?? 1;
  let hasOffering = buff.kind === 'offering';
  let hasWarcry = buff.kind === 'warcry';
  for (const chosen of build.buffs || []) {
    sockets += chosen.sockets ?? 1;
    if (chosen.kind === 'offering') {
      hasOffering = true;
    }
    if (chosen.kind === 'warcry') {
      hasWarcry = true;
    }
  }
  // Offerings need corpses: one gem that makes them, however many Offerings use them.
  if (hasOffering) {
    sockets += OFFERING_CORPSE_GEM_SOCKETS;
  }
  // Warcries are linked to one Autoexertion gem, and Enlighten when it takes the group's sixth link.
  if (hasWarcry) {
    sockets += AUTOEXERTION_SOCKETS + autoexertionLinkSockets(build);
  }
  if (sockets > socketsForBuffs(build)) {
    return false;
  }
  if (buff.kind === 'curse') {
    return curses < curseLimitOf(build);
  }
  if (buff.kind === 'herald' && build.buffs.some(chosen => chosen.kind === 'herald') && buffEffectTermsOf(build).oneHerald) {
    return false;
  }
  if (!blessingRulesHold(build, buff)) {
    return false;
  }
  if (!buffReserves(buff)) {
    return true;
  }
  return reservationFits(reservedPercentOf(build, [...build.buffs, buff]));
}

// Whether the composer would let this buff join the build (sockets, reservation, curse and Blessing rules).
export function canAddBuff(build, buff) {
  return buffAllowed(build, buff);
}

// One Blessing aura, never beside the same aura reserved, and while it is on, only buffs that reserve life.
function blessingRulesHold(build, buff) {
  const chosen = build.buffs || [];
  const baseName = buff.baseName || buff.name;
  for (const other of chosen) {
    if ((other.baseName || other.name) === baseName) {
      return false;
    }
  }
  const blessingChosen = chosen.some(other => other.blessing);
  if (buff.blessing) {
    if (blessingChosen) {
      return false;
    }
    return chosen.every(other => !buffReserves(other) || reservesLife(build, other));
  }
  if (blessingChosen && buffReserves(buff)) {
    return reservesLife(build, buff);
  }
  return true;
}

// Whether a buff's reservation comes out of life: Petrified Blood's always, everything's with Blood Magic.
function reservesLife(build, buff) {
  return Boolean(buff.reservesLife) || hasBloodMagic(build);
}

// Blood Magic from a keystone, a unique, a notable or the tree (a cheap look, without the whole context).
function hasBloodMagic(build) {
  const lists = [build.keystones, build.uniques, build.notables];
  if (build.tree) {
    lists.push([build.tree]);
  }
  for (const list of lists) {
    for (const piece of list || []) {
      for (const effect of piece.effects || []) {
        if (effect.kind === 'flag' && effect.stat === 'bloodMagic') {
          return true;
        }
      }
    }
  }
  return false;
}

function keystoneAllowed(build, keystone) {
  if (keystonesHeldBy(build).has(keystone.name)) {
    return false;
  }
  return keepsReservationFit(build, 'keystones', keystone);
}

// Pieces are added after the buffs are chosen, and some change what the buffs reserve: Supreme Ego (40% more aura
// reservation) and Blood Magic (everything reserved moves to life, whose limit is lower). A piece that would push
// buffs that fit over the reservable limits is refused; a build already over them (none should be) is left alone.
// A unique with its own sockets (The Grey Spire has none) changes the sockets the chosen buffs sit in. One that
// leaves them too few sockets, or the warcries too few links, is refused (2026-12-02); a build already short of them
// is left alone.
function keepsBuffSocketsFit(build, unique) {
  if (unique.sockets === undefined || (build.buffs || []).length === 0) {
    return true;
  }
  if (!buffSocketsFit(build)) {
    return true;
  }
  return buffSocketsFit({ ...build, uniques: [...build.uniques, unique] });
}

function buffSocketsFit(build) {
  return buffSocketsUsed(build) <= socketsForBuffs(build) && plannedWarcries(build).length <= warcryLimitOf(build);
}

function keepsReservationFit(build, field, piece) {
  const buffs = build.buffs || [];
  if (!buffs.some(buffReserves)) {
    return true;
  }
  if (!reservationFits(reservedPercentOf(build, buffs))) {
    return true;
  }
  const withPiece = { ...build, [field]: [...(build[field] || []), piece] };
  return reservationFits(reservedPercentOf(withPiece, buffs));
}

// The keystones a build has from its keystone pieces and from versions of uniques that grant one ("Skin of the Lords
// (Iron Reflexes)"). A keystone held twice does nothing more, so neither the composer nor the tree takes it again.
export function keystonesHeldBy(build) {
  const held = new Set();
  for (const chosen of build.keystones || []) {
    held.add(chosen.name);
  }
  for (const unique of build.uniques || []) {
    if (unique.baseName && unique.variant) {
      held.add(unique.variant);
    }
  }
  return held;
}

// Uniques worth trying for a skill: those with at least one effect that reaches it.
function relevantUniques(skillBuild, index) {
  const context = contextOf(skillBuild);
  const relevant = [];
  for (const unique of index.uniques) {
    let reaches = false;
    const flaskBuff = unique.flask ? unique.flask.effects : [];
    for (const effect of [...unique.effects, ...flaskBuff]) {
      if (effectWeight(effect, context, { crit: true, critChance: 0.5 }) > 0 && effect.kind !== 'flag') {
        reaches = true;
        break;
      }
    }
    if (reaches) {
      relevant.push(unique);
    }
  }
  return relevant;
}

const UNIQUE_SHORTLIST = 24;
const KEYSTONE_SHORTLIST = 10;
const WEAPONS_KEPT = 2;

// The weapon plans composed for each ascendancy: the best WEAPONS_KEPT, and the best of each weapon group besides
// (one hand, with or without a shield; a staff; a two-handed sword, axe or mace; a bow). A plan has no tree yet, and
// what lifts a staff or a two-handed weapon is mostly on the tree (staff block, two-handed lines): Heavy Strike planned
// bare put one-handed axes and swords first, and with Juggernaut's tree a staff scored 72.2, a two-handed sword 60.4
// and one-handed swords 63.1 (2026-11-25).
const WEAPON_GROUPS = { staff: 'staff', bow: 'bow', twoHandSword: 'twoHandMelee', twoHandAxe: 'twoHandMelee', twoHandMace: 'twoHandMelee' };

// The group a plan is kept for: its weapon group, and for a spectre the monster it raises, so a named spectre's plan
// reaches the ascendancies even when the generic spectre leads before the tree.
function planGroupOf(plan) {
  return weaponGroupOf(plan.weapon) + '/' + (plan.spectreMonster || '');
}

function weaponGroupOf(weapon) {
  return WEAPON_GROUPS[weapon] || 'oneHand';
}

function keptWeaponPlans(plans) {
  const kept = plans.slice(0, WEAPONS_KEPT);
  const groups = new Set(kept.map(plan => planGroupOf(plan)));
  for (const plan of plans) {
    const group = planGroupOf(plan);
    if (!groups.has(group)) {
      groups.add(group);
      kept.push(plan);
    }
  }
  return kept;
}
const NO_ASCENDANCY = { name: 'none', baseClass: null, notables: [] };

// Stage one, once per skill: for each weapon it could use, the supports that suit it best (before any
// ascendancy; supports decide what the skill is: a totem, a trap...), and shortlists of the uniques and
// keystones that help that set-up on their own. The best two weapons go on to stage two.
// The build planner's hard limits come in options: options.weapons keeps only those weapons, options.seedSupports
// puts supports in first (Spell Totem for a totem build) that the plan must keep, and options.scoreOf scores by the
// planner's stage weights instead of the power score. Without them this is the generator's plan.
// One plan of planSkill: a weapon (and for a spectre, a monster) with its best supports, or null when it can't be
// planned or scores nothing.
function plannedSupportsFor(skill, index, options, weapon, spectreMonster, scoreOf) {
  let build = withRequiredUniques(emptyBuild(skill, NO_ASCENDANCY, weapon, options.ailment || null), index, options.requiredUniques);
  if (build === null) {
    return null;
  }
  if (spectreMonster) {
    build.spectreMonster = spectreMonster;
  }
  if (options.forbiddenAddedTypes) {
    build.forbiddenAddedTypes = options.forbiddenAddedTypes;
  }
  build = seededSupports(build, index, options.seedSupports || []);
  if (build === null) {
    return null;
  }
  build = addBest(build, 'supports', current => supportCandidates(current, index), MAX_SUPPORTS, supportEntry, null, scoreOf);
  const score = scoreOf(build);
  if (score <= 0) {
    return null;
  }
  return { weapon, spectreMonster: spectreMonster || null, build, score };
}

export function planSkill(skill, index, options = {}) {
  const scoreOf = options.scoreOf || powerScore;
  const plans = [];
  for (const weapon of weaponChoicesFor(skill)) {
    if (options.weapons && !options.weapons.includes(weapon)) {
      continue;
    }
    for (const spectreMonster of spectreMonstersToTry(skill)) {
      const plan = plannedSupportsFor(skill, index, options, weapon, spectreMonster, scoreOf);
      if (plan) {
        plans.push(plan);
      }
    }
  }
  plans.sort((first, second) => second.score - first.score);
  const kept = keptWeaponPlans(plans);
  if (kept.length > 0 && !options.noStacking) {
    const stacked = stackingPlanFor(kept[0], skill, index, options, scoreOf);
    if (stacked) {
      kept.push(stacked);
    }
  }
  for (const plan of kept) {
    plan.uniques = withIgniterShortlist(plan.build, index, shortlist(plan.build, relevantUniques(plan.build, index), UNIQUE_SHORTLIST, 'uniques', uniqueAllowed, scoreOf), scoreOf);
    plan.keystones = shortlist(plan.build, index.keystones, KEYSTONE_SHORTLIST, 'keystones', keystoneAllowed, scoreOf);
    if (index.priced) {
      // The value plan's uniques: the same candidates, shortlisted for their gain over their price. Supports and
      // keystones come before any unique, so their shortlists are the same for both plans.
      plan.pricedUniques = shortlist(plan.build, relevantUniques(plan.build, index), UNIQUE_SHORTLIST, 'uniques', uniqueAllowed, pricedScoreOf(scoreOf));
    }
  }
  return { skill, plans: kept, seedSupports: options.seedSupports || [] };
}

// The stats this build's possible pieces turn into damage: a support, unique, keystone or ascendancy notable whose
// lines read a defence (perDefence), grow with unreserved mana (Archmage), count per so much of an attribute
// (perAttribute), or carry Transfiguration of Mind (mana) or of Body (life, for attacks).
function stackableStatsFor(build, index) {
  const stats = new Set();
  const isAttack = build.skill.types.includes('Attack');
  const lists = [[build.skill], supportCandidates(build, index).map(candidate => candidate.support), relevantUniques(build, index),
    index.keystones, index.bloodlineNotables || []];
  for (const ascendancy of index.ascendancies) {
    lists.push(ascendancy.notables);
  }
  for (const list of lists) {
    for (const piece of list) {
      for (const stat of payoffStatsOf(piece, isAttack)) {
        stats.add(stat);
      }
    }
  }
  return stats;
}

// The stats one piece turns into damage (stackableStatsFor).
function payoffStatsOf(piece, isAttack) {
  const stats = new Set();
  for (const effect of piece.effects || []) {
    if (effect.kind === 'perDefence' && STACKING_EXTRA[effect.defence] !== undefined) {
      stats.add(effect.defence);
    } else if (effect.condition === 'unreservedMana' || (effect.kind === 'flag' && effect.stat === 'transfigurationOfMind')) {
      stats.add('mana');
    } else if (effect.kind === 'flag' && effect.stat === 'transfigurationOfBody' && isAttack) {
      stats.add('life');
    } else if (isAttributePayoff(effect)) {
      // "Adds 1 to 80 Chaos Damage to Attacks per 80 Strength" (Replica Alberon's Warpath): the attribute.
      stats.add(STACKING_STAT_OF_ATTRIBUTE[effect.condition.split(':')[1]]);
    }
  }
  return stats;
}

// A committed plan wears the unique that turns its stat into damage best (Replica Alberon's Warpath for Strength,
// Ephemeral Edge for energy shield, Replica Dreamfeather for armour), kept through the composition like a required
// unique: its supports are then chosen beside it, and the commitment's gain counts what it makes of the stat. Until
// 2026-12-03 only the supports were chosen for the stat, so a commitment whose payoff is a unique never gained enough
// to be planned (none committed to armour, evasion or energy shield but Forbidden Rite's three). The unique chosen is
// the one that makes the stat worth most (the score with the extra over the score without it), and only one that
// makes it worth more than before and raises the score: picked by score alone, Crown of the Inward Eye, strong with or
// without stacked mana, rode along in 138 mana plans (2026-12-03). Unchanged when no unique qualifies.
function withStackingPayoff(build, stat, index, scoreOf) {
  const isAttack = build.skill.types.includes('Attack');
  const baseScore = scoreOf(build);
  const baseWorth = stackedStatWorth(build, scoreOf);
  let best = null;
  let bestWorth = baseWorth;
  for (const unique of relevantUniques(build, index)) {
    if (!payoffStatsOf(unique, isAttack).has(stat) || !uniqueAllowed(build, unique)) {
      continue;
    }
    const trial = { ...build, uniques: [...build.uniques, unique] };
    const worth = stackedStatWorth(trial, scoreOf);
    if (worth > bestWorth * STACKING_PAYOFF_MIN_RISE && scoreOf(trial) > baseScore) {
      best = unique;
      bestWorth = worth;
    }
  }
  if (best === null) {
    return build;
  }
  return { ...build, uniques: [...build.uniques, best], requiredUniques: [...(build.requiredUniques || []), best] };
}

// A line that turns an attribute into damage or speed ("per 80 Strength"): what makes stacking that attribute an
// archetype. Defensive lines per attribute (Magebane's suppression) don't offer the commitment.
const ATTRIBUTE_PAYOFF_STATS = new Set(['damage', 'critChance', 'attackSpeed', 'castSpeed', 'speed']);
function isAttributePayoff(effect) {
  if (!(effect.condition || '').startsWith(PER_ATTRIBUTE) || !((effect.value || 0) > 0)) {
    return false;
  }
  if ((effect.subject || 'self') !== 'self' || !ATTRIBUTE_PAYOFF_STATS.has(effect.stat)) {
    return false;
  }
  return Boolean(STACKING_STAT_OF_ATTRIBUTE[effect.condition.split(':')[1]]);
}

// What the committed stat's assumed extra is worth to a build: its score with the extra over its score without.
function stackedStatWorth(build, scoreOf) {
  const without = scoreOf({ ...build, stackingPending: false });
  return without > 0 ? scoreOf(build) / without : 1;
}
// A payoff unique must make the stat worth this much more than the build without it does (1%: anything less is
// rounding, not a piece that uses the stat).
const STACKING_PAYOFF_MIN_RISE = 1.01;

// The plan committed to the stacked stat that gains most from the commitment, or null when none gains
// STACKING_MIN_GAIN, both over the plain plan and from the stat itself. Its supports are chosen with the stat assumed (STACKING_EXTRA); the gain is measured against the
// plain plan given the same extra, so it counts what the committed pieces make of the stat.
function stackingPlanFor(plain, skill, index, options, scoreOf) {
  let best = null;
  for (const stat of stackableStatsFor(plain.build, index)) {
    let build = withRequiredUniques(emptyBuild(skill, NO_ASCENDANCY, plain.weapon, options.ailment || null), index, options.requiredUniques);
    if (build === null) {
      continue;
    }
    build = { ...build, stacking: stat, stackingPending: true };
    if (plain.spectreMonster) {
      build.spectreMonster = plain.spectreMonster;
    }
    if (options.forbiddenAddedTypes) {
      build.forbiddenAddedTypes = options.forbiddenAddedTypes;
    }
    build = seededSupports(build, index, options.seedSupports || []);
    if (build === null) {
      continue;
    }
    build = withStackingPayoff(build, stat, index, scoreOf);
    build = addBest(build, 'supports', current => supportCandidates(current, index), MAX_SUPPORTS, supportEntry, null, scoreOf);
    const score = scoreOf(build);
    const plainWithExtra = scoreOf({ ...plain.build, stacking: stat, stackingPending: true });
    // The committed pieces must beat the plain plan at the same extra, and the extra must be what pays them: a payoff
    // unique that is strong without the stat (Crown of the Inward Eye's Transfiguration of Mind reads increases to
    // mana, not mana itself) committed 152 more skills to mana when only the first was asked (2026-12-03).
    const committedWithoutExtra = scoreOf({ ...build, stackingPending: false });
    const gainOverPlain = plainWithExtra > 0 ? score / plainWithExtra : 0;
    const gainFromStat = committedWithoutExtra > 0 ? score / committedWithoutExtra : Infinity;
    const gain = Math.min(gainOverPlain, gainFromStat);
    if (gain >= STACKING_MIN_GAIN && (best === null || gain > best.gain)) {
      best = { weapon: plain.weapon, spectreMonster: plain.spectreMonster || null, build, score, gain, stacking: stat };
    }
  }
  return best;
}

// The build with the named supports socketed first, or null when one of them doesn't fit this skill and weapon
// (a totem build whose skill no totem support can carry).
function seededSupports(build, index, names) {
  let current = build;
  for (const name of names) {
    const candidates = supportCandidates(current, index);
    let found = null;
    for (const candidate of candidates) {
      if (candidate.support.name === name) {
        found = candidate;
      }
    }
    if (found === null) {
      return null;
    }
    current = withPiece(current, 'supports', supportEntry(found));
  }
  return current;
}

// The candidates that improve the build on their own, best first.
function shortlist(build, candidates, size, field, isAllowed, scoreOf = powerScore) {
  const baseScore = scoreOf(build);
  const scored = [];
  for (const candidate of candidates) {
    if (!isAllowed(build, candidate)) {
      continue;
    }
    const score = scoreOf(withPiece(build, field, candidate));
    if (score > baseScore) {
      scored.push({ candidate, gain: score / baseScore });
    }
  }
  scored.sort((first, second) => second.gain - first.gain);
  const kept = [];
  for (const entry of scored.slice(0, size)) {
    kept.push(entry.candidate);
  }
  return kept;
}

// Stage two, for each ascendancy: its notables, then keystones and uniques from the shortlists, then the
// supports once more now that the rest of the build is known. options.priced makes the value plan (prices must have
// been attached); otherwise it is the power plan, which never sees a price.
// options.scoreOf scores by the build planner's stage weights instead of the power score (the value plan divides
// it by the price penalty the same way). options.wide is the planner's wide search: the uniques are shortlisted
// again from all of them against this ascendancy's build, and the tree measures every node instead of skipping
// those whose tags can't reach the build.
export function composeForAscendancy(skillPlan, ascendancy, index, options = {}) {
  const priced = Boolean(options.priced && index.priced);
  const powerOf = options.scoreOf || powerScore;
  const scoreOf = priced ? pricedScoreOf(powerOf) : powerOf;
  let best = null;
  let bestChoice = -1;
  for (const plan of skillPlan.plans) {
    for (const seedBuffs of seedBuffChoices(plan.build, index)) {
      const build = composePlan(skillPlan, plan, seedBuffs, ascendancy, index, options);
      const choice = scoreOf(build);
      if (best === null || choice > bestChoice) {
        best = build;
        bestChoice = choice;
      }
    }
  }
  // The evaluation is always the build's power; the value plan's prices only decided which pieces were chosen.
  return { build: best, evaluation: best ? evaluateBuild(best) : null };
}

// One plan composed for an ascendancy, from the given buffs: notables, buffs, uniques, flasks, gear, then the supports
// again, the buffs rebalanced and the anointment.
function composePlan(skillPlan, plan, seedBuffs, ascendancy, index, options) {
  const priced = Boolean(options.priced && index.priced);
  const powerOf = options.scoreOf || powerScore;
  const scoreOf = priced ? pricedScoreOf(powerOf) : powerOf;
  let build = { ...plan.build, ascendancy, notables: [], keystones: [], uniques: keptUniquesOf(plan.build), buffs: seedBuffs, flasks: [] };
  if (index.tree) {
    // The tree follows the class (it decides where the tree starts), so one tree per class serves all three
    // of its ascendancies while they are compared; finalizeTree() plans it again for the finished build.
    build.tree = classTree(plan, ascendancy.baseClass, index, options);
  }
  build = addBest(build, 'notables', notableCandidates(build, index), ASCENDANCY_POINTS, notable => notable, notableAllowed, scoreOf,
    ASCENDANCY_MIN_GAIN);
  if (!index.tree) {
    build = addBest(build, 'keystones', plan.keystones, MAX_KEYSTONES, keystone => keystone, keystoneAllowed, scoreOf);
  }
  build = addBestBuffs(build, index, scoreOf);
  let uniques = priced ? plan.pricedUniques : plan.uniques;
  if (options.wide) {
    uniques = shortlist(build, index.uniques, UNIQUE_SHORTLIST, 'uniques', uniqueAllowed, scoreOf);
  }
  build = addBest(build, 'uniques', uniques, uniqueLimitOf(build), unique => unique, uniqueAllowed, scoreOf);
  build = addBest(build, 'flasks', index.flasks, UTILITY_FLASK_SLOTS, flask => flask, flaskAllowed, scoreOf);
  build = withFlaskSlotsFilled(build, index, scoreOf);
  build = withAbyssJewels(build, index, scoreOf);
  // A stacking commitment's assumed extra ends here: the gear is solved for the stat, and the real figures decide.
  if (build.stackingPending) {
    build = { ...build, stackingPending: false };
  }
  if (index.gear) {
    const gearLevel = options.gearLevel || DEFAULT_GEAR_LEVEL;
    build = withSupportReserve(build, index, scoreOf);
    // The uniques are settled against the default links first, then the links may move (multi-link rares).
    build = solveGear(build, index.gear, gearEngine(scoreOf), gearLevel, false);
    build = dropUniquesRaresBeat(build, index, scoreOf, gearLevel, false);
    build = withBestLinkItem(build, index.gear, gearEngine(scoreOf));
    build = withMainHandSupporter(build, index, scoreOf, gearLevel);
    // Rare gear may have replaced a unique with sockets; the jewels follow what is worn.
    build = withAbyssJewels(build, index, scoreOf);
  }
  // Its uniques are fixed by now, so the price penalty is the same for every support set: power decides.
  build = refineSupports(build, index, powerOf, skillPlan.seedSupports || []);
  build = betterWithSupportsFirst(build, index, scoreOf, powerOf, skillPlan.seedSupports || []);
  build = withAccuracyFromGear(build, index, scoreOf, powerOf, skillPlan.seedSupports || [], options);
  build = rebalancedBuffs(build, index, scoreOf);
  build = withWarcryPackage(build, index, scoreOf, powerOf, options);
  build = withBestAnointment(build, index, scoreOf);
  return build;
}

// ---------- the warcry package (2026-12-02) ----------
// Warcries pay off together: Overexertion and Echoes of Creation add their damage once per warcry exerting the attack,
// and Infernal, Battlemage's and Ancestral Cry add nothing else the generator counts. Chosen one piece at a time, a
// second warcry adds little without them and they add little beside one warcry, so the greedy steps stop at one or
// two (a Boneshatter Juggernaut took Intimidating Cry alone). So the composer also tries the package at once, the
// way warcry builds are made: every warcry that exerts the skill on Autoexertion (those exerting most attacks per
// cooldown first, up to five), Overexertion on the skill, and with and without Echoes of Creation in the helmet; then
// drops a warcry whose removal scores higher and fills the buffs again around the rest. A trial is kept only when it
// beats the build.
const WARCRY_PACKAGE_SUPPORT = 'Overexertion Support';
const WARCRY_PACKAGE_UNIQUE = 'Echoes of Creation';

function withWarcryPackage(build, index, scoreOf, powerOf, options) {
  const context = contextOf(build);
  const warcries = (index.buffs || []).filter(buff => buff.kind === 'warcry' && warcryExertsSkill(buff, context));
  if (warcries.length === 0) {
    return build;
  }
  const exertsPerSecond = buff => buff.exert.count / Math.max(MIN_WARCRY_COOLDOWN, buff.cooldown);
  warcries.sort((first, second) => exertsPerSecond(second) - exertsPerSecond(first));
  let best = build;
  let bestScore = scoreOf(build);
  const trials = [];
  for (const withEchoes of [false, true]) {
    trials.push(warcryPackageTrial(build, index, warcries, withEchoes, scoreOf, powerOf, options));
  }
  trials.push(fixedWarcryPackageTrial(build, index, scoreOf, powerOf, options));
  for (const trial of trials) {
    if (trial === null) {
      continue;
    }
    const score = scoreOf(trial);
    if (score > bestScore) {
      best = trial;
      bestScore = score;
    }
  }
  return best;
}

// The player's package (2026-12-02, a player's report of how the classic warcry builds run): four warcries on
// Autoexertion, Battlemage's Cry triggering the build's curse, Intimidating Cry for its double damage, Seismic Cry and
// Infernal Cry, with the group's sixth link the curse, Enlighten or nothing, whichever scores best. Kept whole (no
// warcry is dropped); then Overexertion and Echoes of Creation, each kept when it scores higher.
const FIXED_WARCRY_PACKAGE = ["Battlemage's Cry", 'Intimidating Cry', 'Seismic Cry', 'Infernal Cry'];
const AUTOEXERTION_LINKS = ['curse', 'enlighten', null];

function fixedWarcryPackageTrial(build, index, scoreOf, powerOf, options) {
  const warcries = FIXED_WARCRY_PACKAGE.map(name => (index.buffs || []).find(buff => buff.kind === 'warcry' && buff.name === name));
  if (warcries.some(warcry => !warcry)) {
    return null;
  }
  let packed = { ...build, autoexertionLink: null, buffs: (build.buffs || []).filter(buff => buff.kind !== 'warcry' && !buffReserves(buff)) };
  for (const warcry of warcries) {
    if (!buffAllowed(packed, warcry)) {
      return null;
    }
    packed = { ...packed, buffs: [...packed.buffs, warcry] };
  }
  let best = null;
  let bestScore = -Infinity;
  for (const link of AUTOEXERTION_LINKS) {
    const linked = withAutoexertionLink(packed, link);
    if (linked === null) {
      continue;
    }
    let filled = addBestBuffs(linked, index, scoreOf);
    if (link === 'curse' && !filled.buffs.some(buff => buff.kind === 'curse')) {
      filled = { ...filled, autoexertionLink: null }; // no curse to trigger: a five-link
    }
    const score = scoreOf(filled);
    if (score > bestScore) {
      best = filled;
      bestScore = score;
    }
  }
  if (best === null) {
    return null;
  }
  const withSupport = withPackageSupport(best, index, powerOf);
  if (scoreOf(withSupport) > bestScore) {
    best = withSupport;
    bestScore = scoreOf(withSupport);
  }
  const withUnique = withPackageUnique(best, index, scoreOf, options);
  if (withUnique !== null && scoreOf(withUnique) > bestScore) {
    best = withUnique;
  }
  return best;
}

// The Autoexertion group's sixth link: 'curse' (Battlemage's Cry triggers the build's curse; the curse is linked
// there, so it needs a curse to be planned, which addBestBuffs may still add), 'enlighten' (one more socket, the
// warcries' reservation at its multiplier), or null (a five-link). null when Enlighten doesn't fit the sockets.
function withAutoexertionLink(build, link) {
  const linked = { ...build, autoexertionLink: link };
  if (plannedWarcries(linked).length > warcryLimitOf(linked)) {
    return null;
  }
  if (link === 'enlighten' && buffSocketsUsed(linked) > socketsForBuffs(linked)) {
    return null;
  }
  return linked;
}

// The warcries the Autoexertion group holds: its links less Autoexertion and the curse or Enlighten linked to it, at
// most five. The group is linked in one item, the one with the most sockets after the main skill's (warcryGroupSockets).
function warcryLimitOf(build) {
  const linkGems = build.autoexertionLink ? 1 : 0;
  return Math.max(0, Math.min(MAX_WARCRIES, warcryGroupSockets(build) - AUTOEXERTION_SOCKETS - linkGems));
}

// The most linked sockets one item has for the Autoexertion group: the main skill's links take the item with the most
// (linkLimitOf), the group the next. A skill a unique grants takes no item. Ring sockets aren't linked to each other.
// Only the sockets were counted until 2026-12-02, so a Juggernaut with The Grey Spire (no sockets) linked five
// gems in a four-socket helmet.
function warcryGroupSockets(build) {
  // With a link slot (multi-link rares) the main skill's item is that one, and The Squire's sockets are its too.
  const linkSlot = build.skill.grantedBy ? null : linkSlotOf(build);
  const counts = [];
  for (const [slot, count] of Object.entries(socketsOf(build))) {
    if (slot === 'ring' || slot === linkSlot) {
      continue;
    }
    if (linkSlot === 'weapon' && slot === 'offhand' && wearsMainHandSupporter(build)) {
      continue;
    }
    counts.push(count);
  }
  counts.sort((first, second) => second - first);
  if (!build.skill.grantedBy && linkSlot === null) {
    counts.shift();
  }
  return counts.length > 0 ? counts[0] : 0;
}

// Enlighten at gem level 3 (its highest without corruption): a 92% Cost and Reservation Multiplier (poewiki's level
// table, read 2026-12-02), on the warcries it supports.
const ENLIGHTEN_RESERVATION_MULTIPLIER = 0.92;
const ENLIGHTEN_SOCKETS = 1;

function autoexertionLinkReservationScale(build, buff) {
  return buff.kind === 'warcry' && build.autoexertionLink === 'enlighten' ? ENLIGHTEN_RESERVATION_MULTIPLIER : 1;
}

function autoexertionLinkSockets(build) {
  return build.autoexertionLink === 'enlighten' ? ENLIGHTEN_SOCKETS : 0;
}

// A curse Battlemage's Cry triggers ("Exerted Attacks Trigger a Supported Spell with their first Melee Hit") is cast
// again on the exerted hits all through a fight, so it counts at full effect, not at the cast curse's
// CURSE_EFFECT_ASSUMED (its lines were scaled by that in buffsOf).
function triggeredCurseScale(build, buff) {
  if (buff.kind !== 'curse' || build.autoexertionLink !== 'curse') {
    return 1;
  }
  if (!plannedWarcries(build).some(warcry => warcry.name === "Battlemage's Cry")) {
    return 1;
  }
  return 1 / CURSE_EFFECT_ASSUMED;
}

// The sockets the buffs take, as buffAllowed counts them.
function buffSocketsUsed(build) {
  let sockets = 0;
  let hasOffering = false;
  let hasWarcry = false;
  for (const chosen of build.buffs || []) {
    sockets += chosen.sockets ?? 1;
    hasOffering ||= chosen.kind === 'offering';
    hasWarcry ||= chosen.kind === 'warcry';
  }
  if (hasOffering) {
    sockets += OFFERING_CORPSE_GEM_SOCKETS;
  }
  if (hasWarcry) {
    sockets += AUTOEXERTION_SOCKETS + autoexertionLinkSockets(build);
  }
  return sockets;
}

// One package trial, or null when its pieces can't be worn: Echoes of Creation in place of the helmet (the rare gear
// solved again around it), the warcries before the buffs that reserve, Overexertion, then the weak warcries out and
// the buffs filled again.
function warcryPackageTrial(build, index, warcries, withEchoes, scoreOf, powerOf, options) {
  let trial = build;
  if (withEchoes) {
    trial = withPackageUnique(trial, index, scoreOf, options);
    if (trial === null) {
      return null;
    }
  }
  let packed = { ...trial, buffs: (trial.buffs || []).filter(buff => buff.kind !== 'warcry' && !buffReserves(buff)) };
  for (const warcry of warcries) {
    if (plannedWarcries(packed).length >= MAX_WARCRIES) {
      break;
    }
    if (buffAllowed(packed, warcry)) {
      packed = { ...packed, buffs: [...packed.buffs, warcry] };
    }
  }
  if (plannedWarcries(packed).length === 0) {
    return null;
  }
  packed = withPackageSupport(packed, index, powerOf);
  packed = withoutWeakWarcries(packed, scoreOf);
  return addBestBuffs(packed, index, scoreOf);
}

function withPackageUnique(build, index, scoreOf, options) {
  const unique = index.uniques.find(entry => entry.name === WARCRY_PACKAGE_UNIQUE);
  if (!unique || build.uniques.some(entry => entry.name === unique.name)) {
    return unique ? build : null;
  }
  const freed = { ...build, uniques: build.uniques.filter(entry => entry.slot !== unique.slot || isKeptUnique(build, entry)) };
  if (!uniqueAllowed(freed, unique)) {
    return null;
  }
  const withUnique = { ...freed, uniques: [...freed.uniques, unique] };
  if (!index.gear) {
    return withUnique;
  }
  return solveGear({ ...withUnique, gear: undefined }, index.gear, gearEngine(scoreOf), options.gearLevel || DEFAULT_GEAR_LEVEL);
}

// Overexertion on the skill, in place of the support picked last, then the other supports refined around it (it goes
// first, so refineSupports, which drops the two picked last, keeps it).
function withPackageSupport(build, index, powerOf) {
  if (build.supports.some(entry => entry.support.name === WARCRY_PACKAGE_SUPPORT)) {
    return build;
  }
  const trimmed = { ...build, supports: build.supports.slice(0, Math.max(0, build.supports.length - 1)) };
  const candidate = supportCandidates(trimmed, index).find(entry => (entry.support || entry).name === WARCRY_PACKAGE_SUPPORT);
  if (!candidate) {
    return build;
  }
  const withSupport = { ...trimmed, supports: [supportEntry(candidate), ...trimmed.supports] };
  return refineSupports(withSupport, index, powerOf, [withSupport.supports[0]]);
}

// Each warcry taken out in turn, from the last added; kept out when the build scores higher without it.
function withoutWeakWarcries(build, scoreOf) {
  let current = build;
  let currentScore = scoreOf(current);
  for (const warcry of [...plannedWarcries(build)].reverse()) {
    const trial = { ...current, buffs: current.buffs.filter(buff => buff !== warcry) };
    const score = scoreOf(trial);
    if (score > currentScore) {
      current = trial;
      currentScore = score;
    }
  }
  return current;
}

// A skill that can't ignite is also composed with the igniter (seedBuffChoices), and some uniques pay off only then
// (Cinderswallow Urn against ignited enemies): the shortlist gets those that improve the build with the igniter too.
function withIgniterShortlist(build, index, uniques, scoreOf) {
  const seeds = seedBuffChoices(build, index);
  if (seeds.length < 2) {
    return uniques;
  }
  const withIgniter = { ...build, buffs: seeds[1] };
  const extra = shortlist(withIgniter, relevantUniques(withIgniter, index), UNIQUE_SHORTLIST, 'uniques', uniqueAllowed, scoreOf);
  const merged = [...uniques];
  for (const unique of extra) {
    if (!merged.includes(unique)) {
      merged.push(unique);
    }
  }
  return merged;
}

// ---------- runegrafts ----------
// A runegraft replaces the option of one allocated mastery with its own lines (any mastery, one of each runegraft;
// poedb, 2026-12-01). On the finished tree they are added one at a time where they raise the score most, each trial
// taking the mastery option's lines away and adding the runegraft's, while that gains MIN_GAIN_TO_KEEP. Only a
// mastery whose option can be taken away exactly (its lines are numbers, not flags) takes one. Their price isn't
// counted.
function withBestRunegrafts(build, index, scoreOf) {
  const runegrafts = index.runegrafts || [];
  if (runegrafts.length === 0 || !build.tree || !index.tree) {
    return build;
  }
  const matters = effectMattersFor(build);
  const usable = runegrafts.filter(runegraft => runegraft.effects.some(matters));
  let current = { ...build, runegrafts: [] };
  let currentScore = scoreOf(current);
  while (true) {
    const best = bestRunegraftStep(current, usable, index, scoreOf, currentScore);
    if (best === null || best.score < currentScore * (1 + MIN_GAIN_TO_KEEP)) {
      return current;
    }
    current = best.build;
    currentScore = best.score;
  }
}

// The best single runegraft to add, on a mastery that has none yet: { build, score }, or null when none raises the
// score.
function bestRunegraftStep(current, usable, index, scoreOf, currentScore) {
  const usedMasteries = new Set();
  const usedNames = new Set();
  for (const entry of current.runegrafts) {
    usedMasteries.add(entry.masteryId);
    usedNames.add(entry.name);
  }
  let best = null;
  for (const mastery of current.tree.masteries || []) {
    if (usedMasteries.has(mastery.id)) {
      continue;
    }
    for (const runegraft of usable) {
      if (usedNames.has(runegraft.name)) {
        continue;
      }
      const entry = runegraftEntry(index, runegraft, mastery);
      if (entry === null) {
        break; // this mastery's option can't be taken away exactly
      }
      const trial = { ...current, runegrafts: [...current.runegrafts, entry] };
      const score = scoreOf(trial);
      if (score > currentScore && (best === null || score > best.score)) {
        best = { build: trial, score };
      }
    }
  }
  return best;
}

// A runegraft on a mastery: its lines, with the mastery option's lines taken away; null when the option has a line
// that can't be taken away (a flag or rule).
function runegraftEntry(index, runegraft, mastery) {
  const treeMastery = index.tree.masteries.find(entry => entry.id === mastery.id);
  const option = treeMastery ? treeMastery.options.find(entry => entry.text === mastery.text) : null;
  if (!option) {
    return null;
  }
  const removed = inverseEffects(option.effects);
  if (removed === null) {
    return null;
  }
  return { name: runegraft.name, masteryId: mastery.id, mastery: mastery.name, effects: [...runegraft.effects, ...removed] };
}

// Lines that undo the given lines: an added amount taken away, a "more" divided back out; null when one can't be.
const ADDITIVE_KINDS = new Set(['increased', 'flat', 'chance', 'extra', 'level']);
function inverseEffects(effects) {
  const inverse = [];
  for (const effect of effects) {
    if (effect.kind === 'minor') {
      continue;
    }
    if (typeof effect.value !== 'number') {
      return null;
    }
    if (ADDITIVE_KINDS.has(effect.kind)) {
      inverse.push({ ...effect, value: -effect.value });
    } else if (effect.kind === 'more' && effect.value > -100) {
      inverse.push({ ...effect, value: 100 * (1 / (1 + effect.value / 100) - 1) });
    } else {
      return null;
    }
  }
  return inverse;
}

// The buffs a plan is composed from: none, and when the main skill can't ignite, the igniter first as well. Alone it
// adds nothing (no piece cares yet whether the enemy is ignited), so added one buff at a time it was never taken;
// composed from the start, the pieces that pay off against ignited enemies are chosen beside it, and the better of
// the two builds is kept.
function seedBuffChoices(build, index) {
  const choices = [[]];
  const igniter = (index.buffs || []).find(buff => buff.kind === 'igniter');
  if (igniter && !skillInflictsOwnAilment(contextOf(build), 'ignite')) {
    choices.push([igniter]);
  }
  return choices;
}

// The amulet's anointment (2026-11-30): the notable that raises the score most, of those an amulet can be anointed
// with (a recipe of three oils in the game files: tree notables and the blighted ones only an anointment gives), left
// out those the tree has allocated (anointing one of them gives nothing more). Every build wears an amulet, rare or
// unique, so every build has one. The oils' price isn't counted here: the card prices them on the Currency Exchange
// (public/buildideas.js) and suggests the best anointment for its price beside this one.
function withBestAnointment(build, index, scoreOf) {
  const { without, gains } = anointmentGains(build, index, scoreOf);
  if (gains.length === 0) {
    return without;
  }
  return { ...build, anointment: gains[0].notable };
}

// Every anointment that raises the build's score, best first: { notable, gain } (gain 0.05 is 5% more score).
function anointmentGains(build, index, scoreOf) {
  const without = { ...build, anointment: null };
  const candidates = index.anointments || [];
  if (candidates.length === 0) {
    return { without, gains: [] };
  }
  const baseScore = scoreOf(without);
  const allocated = new Set(build.tree?.notables || []);
  const matters = effectMattersFor(build);
  const gains = [];
  for (const notable of candidates) {
    if (allocated.has(notable.name) || !notable.effects.some(matters)) {
      continue;
    }
    const score = scoreOf({ ...build, anointment: notable });
    if (baseScore > 0 && score > baseScore) {
      gains.push({ notable, gain: score / baseScore - 1 });
    }
  }
  gains.sort((first, second) => second.gain - first.gain);
  return { without, gains };
}

// The finished build's best anointments for its card, as [name, gain in percent], best first: the card prices their
// oils and suggests the best for the price and a cheap one (ANOINT_OPTIONS_KEPT, gains under 0.1% left out).
const ANOINT_OPTIONS_KEPT = 16;
export function anointmentOptions(build, index, scoreOf = powerScore) {
  const options = [];
  for (const entry of anointmentGains(build, index, scoreOf).gains.slice(0, ANOINT_OPTIONS_KEPT)) {
    const percent = roundTo(100 * entry.gain, 1);
    if (percent >= 0.1) {
      options.push([entry.notable.name, percent]);
    }
  }
  return options;
}

// The uniques were chosen against the fixed gear figures, so a unique can win its slot over a figure that a solved
// rare item beats (a spell shield with +1 to spell gems and spell damage against Rathpith Globe). Each unique whose
// slot a rare item can fill is taken out in turn and only the freed slot filled (solveFreedSlots, quick); the best
// change is kept, until none helps, and a build that lost a unique has its gear solved in full once more.
function dropUniquesRaresBeat(build, index, scoreOf, gearLevel, searchLinks = true) {
  const engine = gearEngine(scoreOf);
  let current = build;
  let currentScore = scoreOf(current);
  let improved = true;
  while (improved) {
    improved = false;
    let bestTrial = null;
    let bestTrialScore = currentScore;
    for (const unique of current.uniques) {
      if (!freesRareSlot(current, unique) || isKeptUnique(current, unique)) {
        continue;
      }
      const without = { ...current, uniques: current.uniques.filter(other => other !== unique) };
      const trial = solveFreedSlots(without, index.gear, engine);
      const trialScore = scoreOf(trial);
      if (trialScore > bestTrialScore) {
        bestTrial = trial;
        bestTrialScore = trialScore;
      }
    }
    if (bestTrial !== null) {
      current = bestTrial;
      currentScore = bestTrialScore;
      improved = true;
    }
  }
  if (current === build) {
    return build;
  }
  const resolved = solveGear({ ...current, gear: undefined }, index.gear, engine, gearLevel, searchLinks);
  return scoreOf(resolved) >= currentScore ? resolved : current;
}

// The next supports after the chosen ones (supportReserve, SUPPORT_RESERVE_SIZE of them): when the link item gives a
// support the build has socketed (Elder gloves' Faster Attacks), the socket goes to the next one (linkedSupports), so
// the gear solver sees what such an item is worth. Ranked in place of the last chosen support.
const SUPPORT_RESERVE_SIZE = 3;

function withSupportReserve(build, index, scoreOf) {
  if (build.supports.length === 0 || build.skill.grantedBy) {
    return build;
  }
  const trimmed = { ...build, supports: build.supports.slice(0, -1) };
  const candidates = supportCandidates(build, index).map(supportEntry);
  const reserve = shortlist(trimmed, candidates, SUPPORT_RESERVE_SIZE, 'supports', () => true, scoreOf);
  return reserve.length > 0 ? { ...build, supportReserve: reserve } : build;
}

// A one-handed weapon with a shield can link its skill in the weapon and The Squire: two supports in the weapon, three
// in the shield, and the weapon's supported-by mods (a Shaper and Elder one-hander rolls five). The uniques were
// chosen against the fixed gear figures, where that link is only the six-link's equal, so with the gear solved each
// such shield is tried in the shield slot when the build has room for a unique there; it is kept if it scores higher.
function withMainHandSupporter(build, index, scoreOf, gearLevel) {
  if (build.weapon !== 'shield' || holdsTwoHandedUnique(build) || build.skill.grantedBy) {
    return build;
  }
  if (build.uniques.some(unique => unique.slot === 'offhand') || build.uniques.length >= uniqueLimitOf(build)) {
    return build;
  }
  let best = build;
  let bestScore = scoreOf(build);
  for (const unique of index.uniques) {
    if (unique.slot !== 'offhand' || !unique.effects.some(effect => effect.kind === 'flag' && effect.stat === MAIN_HAND_SUPPORTER_FLAG)) {
      continue;
    }
    if (!uniqueAllowed(build, unique)) {
      continue;
    }
    const trial = solveGear({ ...build, uniques: [...build.uniques, unique], gear: undefined }, index.gear, gearEngine(scoreOf), gearLevel);
    const trialScore = scoreOf(trial);
    if (trialScore > bestScore) {
      best = trial;
      bestScore = trialScore;
    }
  }
  return best;
}

// The buffs, greedily, twice: from all of them, and without the Eternal Blessing auras. A Blessing aura is often the
// best single buff, but it shuts out every other buff reserving mana, so a set of reserved auras can beat it.
function addBestBuffs(build, index, scoreOf) {
  const withBlessing = addBest(build, 'buffs', index.buffs, MAX_BUFFS + MAX_WARCRIES, buff => buff, buffAllowed, scoreOf);
  if (!withBlessing.buffs.some(buff => buff.blessing)) {
    return withBlessing;
  }
  const unblessed = index.buffs.filter(buff => !buff.blessing);
  const withoutBlessing = addBest(build, 'buffs', unblessed, MAX_BUFFS + MAX_WARCRIES, buff => buff, buffAllowed, scoreOf);
  return scoreOf(withoutBlessing) > scoreOf(withBlessing) ? withoutBlessing : withBlessing;
}

// The buffs were chosen early, against a build without its uniques, gear and supports' final set: an Eternal Blessing
// aura could win then and shut out the reserved auras that the finished build, paying for its skill, has mana for.
// So they are chosen once more from nothing on the finished build, and the better set kept.
function rebalancedBuffs(build, index, scoreOf) {
  const trial = addBestBuffs({ ...build, buffs: [] }, index, scoreOf);
  return scoreOf(trial) > scoreOf(build) ? trial : build;
}

// The buffs were chosen before the supports were refined, so a support that wants unreserved mana (Archmage) loses to
// the auras already reserving it. The other order is tried too: the reserved buffs out, the supports refined with the
// whole pool, then the buffs chosen again, and the better build kept.
function betterWithSupportsFirst(build, index, scoreOf, powerOf, seedSupports) {
  const reservedBuffs = build.buffs.filter(buff => buffReserves(buff));
  if (reservedBuffs.length === 0) {
    return build;
  }
  let trial = { ...build, buffs: build.buffs.filter(buff => !buffReserves(buff)) };
  trial = refineSupports(trial, index, powerOf, seedSupports);
  trial = addBestBuffs(trial, index, scoreOf);
  return scoreOf(trial) > scoreOf(build) ? trial : build;
}

function classTree(plan, baseClass, index, options = {}) {
  plan.trees ??= new Map();
  if (!plan.trees.has(baseClass)) {
    // The class tree is planned before the buffs are chosen, so it is told they will reserve a typical share; else
    // Blood Magic looks like free life and Mind over Matter like a full pool of mana.
    const pending = { ...plan.build, ascendancy: NO_ASCENDANCY, pendingReservation: RESERVATION_WHILE_BUFFS_PENDING };
    plan.trees.set(baseClass, planTreeFor(pending, baseClass, index, treeOptionsOf(options)));
  }
  return plan.trees.get(baseClass);
}

// The planner options the tree needs: its score and whether the search is wide.
function treeOptionsOf(options) {
  const treeOptions = {};
  if (options.scoreOf) {
    treeOptions.scoreOf = options.scoreOf;
  }
  if (options.wide) {
    treeOptions.wide = true;
  }
  return treeOptions;
}

// The tree the build's own pieces call for, from its class's start. options.scoreOf and options.wide as for
// composeForAscendancy; the other options go to the tree planner.
function planTreeFor(build, baseClass, index, options = {}) {
  const { scoreOf, wide, ...plannerOptions } = options;
  const scoreFunction = scoreOf || powerScore;
  const matters = wide ? () => true : effectMattersFor(build);
  const evaluate = effects => scoreFunction({ ...build, tree: { effects } });
  const jewels = jewelChoicesFor(index, evaluate);
  const forbiddenKeystones = keystoneNodesNamed(index.tree, keystonesHeldBy(build));
  const tree = planTree(index.tree, baseClass, evaluate, matters, { ...plannerOptions, jewels, forbiddenKeystones });
  // The tree is scored without the reservable limits, so it can take a keystone that pushes the build's buffs over
  // them: Supreme Ego (more aura reservation) or Blood Magic (everything reserved moves to life, whose limit is
  // lower). Such a tree is planned again without those keystones.
  if (!tree) {
    return tree;
  }
  const breaking = reservationKeystonesIn(index.tree, tree);
  if (breaking.size === 0 || !(build.buffs || []).some(buffReserves)) {
    return tree;
  }
  if (reservationFits(reservedPercentOf({ ...build, tree }, build.buffs))) {
    return tree;
  }
  for (const id of breaking) {
    forbiddenKeystones.add(id);
  }
  return planTree(index.tree, baseClass, evaluate, matters, { ...plannerOptions, jewels, forbiddenKeystones });
}

// The keystones a planned tree took that change what buffs reserve (a reservation line or Blood Magic's flag).
function reservationKeystonesIn(passiveTree, planned) {
  const ids = new Set();
  for (const id of planned.nodes || []) {
    const node = passiveTree.nodes.get(id);
    if (!node || node.kind !== 'keystone') {
      continue;
    }
    if (node.effects.some(effect => effect.stat === 'reservation' || effect.stat === 'bloodMagic')) {
      ids.add(id);
    }
  }
  return ids;
}

// The tree's keystone nodes with these names: a keystone the build already holds (keystonesHeldBy).
function keystoneNodesNamed(tree, names) {
  const ids = new Set();
  if (names.size === 0) {
    return ids;
  }
  for (const [id, node] of tree.nodes) {
    if (node.kind === 'keystone' && names.has(node.name)) {
      ids.add(id);
    }
  }
  return ids;
}

// What the tree's sockets can hold for this build: its rare jewel and its best large cluster jewels.
function jewelChoicesFor(index, evaluate) {
  const base = evaluate([]);
  if (!(base > 0)) {
    return null;
  }
  const rare = bestRareJewel(index.jewelMods || [], evaluate);
  const clusters = [];
  for (const type of index.largeClusters || []) {
    const cluster = largeClusterFor(type, evaluate, rare);
    if (cluster) {
      clusters.push(cluster);
    }
  }
  clusters.sort((first, second) => second.gain - first.gain);
  // designRare: the rare jewel designed again against the finished tree (public/buildtree.js, withRareJewelsRedesigned).
  return { rare, designRare: evaluateJewel => bestRareJewel(index.jewelMods || [], evaluateJewel),
    clusters: clusters.slice(0, LARGE_CLUSTER_TYPES_OFFERED), maxClusters: MAX_LARGE_CLUSTERS,
    timeless: bestTimelessChoices(index.timeless || [], evaluate, base),
    uniques: index.plainUniqueJewels || [],
    radius: radiusChoicesFor(index.radiusJewels || [], index.tree, evaluate, base) };
}

// The radius jewels worth trying in this build's sockets (public/buildradius.js). Each is scored exactly at a socket,
// so the list is kept short: a jewel whose rules change passives (a transform, Might of the Meek, Unnatural
// Instinct) or allocate them (Intuitive Leap, Thread of Hope) is always tried; one whose rules only add stats (The
// Light of Meaning, Transcendent Flesh) when those stats help this build; of the items that come in many versions,
// the few best: Impossible Escape's keystones by the keystone and the notables round it, The Light of Meaning's lines
// by the line.
const RADIUS_VERSIONS_OFFERED = 3;
const PASSIVES_ASSUMED_IN_RADIUS = 8; // to weigh an "also grant" line before a socket is known (our estimate)
const STRUCTURAL_RADIUS_RULES = new Set(['transform', 'retag', 'scale', 'nothing', 'unallocated', 'free']);

// A radius jewel that can slow the player (Transcendent Spirit: "2% reduced Movement Speed per 10 Dexterity on
// Unallocated Passives in Radius") isn't offered. The power score doesn't count speed, so a Tectonic Slam Juggernaut
// gave up 8% movement speed for its 600 accuracy (2026-12-02); players take accuracy from gear and Precision
// instead (the player's report). A minion's speed (Quickening Covenant) isn't the player's.
function lowersOwnMovementSpeed(choice) {
  for (const rule of choice.rules) {
    for (const effect of rule.effects || []) {
      if (effect.stat === 'movementSpeed' && (effect.subject || 'self') === 'self' && (effect.value || 0) < 0) {
        return true;
      }
    }
  }
  return false;
}

function radiusChoicesFor(choices, tree, evaluate, base) {
  const offered = [];
  const versionsOf = new Map();
  for (const choice of choices) {
    const worth = radiusChoiceWorth(choice, tree, evaluate, base);
    if (worth === null) {
      continue;
    }
    const versionsDifferInWorth = Boolean(choice.area.around) || choice.rules.some(rule => rule.rule === 'also');
    if (choice.baseName === choice.name || !versionsDifferInWorth) {
      offered.push(choice); // Thread of Hope's rings differ in where they reach, which only a socket tells
      continue;
    }
    if (!versionsOf.has(choice.baseName)) {
      versionsOf.set(choice.baseName, []);
    }
    versionsOf.get(choice.baseName).push({ choice, worth });
  }
  for (const versions of versionsOf.values()) {
    versions.sort((first, second) => second.worth - first.worth);
    for (const entry of versions.slice(0, RADIUS_VERSIONS_OFFERED)) {
      offered.push(entry.choice);
    }
  }
  return offered;
}

// A rough worth of a radius jewel for this build before any socket is known, or null when it can't help: its own
// lines and the stats its rules add (at PASSIVES_ASSUMED_IN_RADIUS passives), and for a free-allocation jewel round a
// keystone, the notables round it. Not the keystone: the jewel never allocates it (a player's report, 2026-12-06; its
// lines had counted in each version's worth).
function radiusChoiceWorth(choice, tree, evaluate, base) {
  if (lowersOwnMovementSpeed(choice)) {
    return null;
  }
  const added = [...choice.effects];
  let structural = false;
  for (const rule of choice.rules) {
    if (STRUCTURAL_RADIUS_RULES.has(rule.rule)) {
      structural = true;
    }
    if (rule.rule === 'also' || rule.rule === 'alsoFromResistance') {
      for (const effect of rule.effects) {
        added.push({ ...effect, value: (effect.value || 0) * PASSIVES_ASSUMED_IN_RADIUS });
      }
    } else if (rule.rule === 'perAttribute' || rule.rule === 'threshold') {
      added.push(...rule.effects);
    }
  }
  if (choice.area.around && tree) {
    for (const id of radiusAreaNotables(tree, choice)) {
      added.push(...tree.nodes.get(id).effects);
    }
  }
  const worth = evaluate(added) / base - 1;
  if (worth > 0 || (structural && !choice.area.around)) {
    return worth;
  }
  return null;
}

function radiusAreaNotables(tree, choice) {
  const centre = tree.nodes.get(choice.area.around);
  const ids = [];
  for (const node of tree.nodes.values()) {
    if (node.kind !== 'notable' || !node.position || !centre.position || node.id === choice.area.around) {
      continue;
    }
    if (Math.hypot(node.position.x - centre.position.x, node.position.y - centre.position.y) <= choice.area.outer) {
      ids.push(node.id);
    }
  }
  return ids;
}

// The timeless keystones that help this build on their own, best first (the planner then weighs each against the
// points it costs to reach a socket and a keystone it can conquer, and what the jewel does to the passives round
// it), and the jewels without a keystone whose conquered passives could help at all: what a conquered small passive
// and notable may gain, before a socket says what they replace.
const TIMELESS_CHOICES_OFFERED = 3;

function bestTimelessChoices(choices, evaluate, base) {
  const helpful = [];
  const withoutKeystone = [];
  for (const choice of choices) {
    if (choice.keystone === null) {
      if (evaluate(conquestGains(choice)) / base - 1 > 0) {
        withoutKeystone.push(choice);
      }
      continue;
    }
    const gain = evaluate(choice.effects) / base - 1;
    if (gain > 0) {
      helpful.push({ choice, gain });
    }
  }
  helpful.sort((first, second) => second.gain - first.gain);
  return [...helpful.slice(0, TIMELESS_CHOICES_OFFERED).map(entry => entry.choice), ...withoutKeystone];
}

function conquestGains(choice) {
  const gains = [];
  for (const rule of choice.rules) {
    if (rule.rule === 'conquer') {
      gains.push(...rule.smallAttribute.effects, ...rule.small.effects, ...rule.notable.addition, ...rule.notable.replacement);
    }
  }
  return gains;
}

// The rare jewel: the modifiers that raise the score most, one at a time.
// ---------- abyss jewels in the abyssal sockets of uniques (2026-11-29) ----------
// An abyss jewel rolls up to four mods, two prefixes and two suffixes, from its base's pool (scripts/build_mechanics.py,
// one tier below the best, the generator's gear level).
const ABYSS_JEWEL_MODS = 4;
const ABYSS_JEWEL_SIDE_LIMIT = 2;

// The eye jewel that suits the build: a minion build's Ghastly Eye (the one whose mods are about minions, and the one
// Wraithlord counts), a caster's Hypnotic Eye, a melee attacker's Murderous Eye, a ranged attacker's Searching Eye.
function abyssJewelBaseFor(context) {
  if (context.isMinion) {
    return 'Ghastly Eye Jewel';
  }
  if (context.types.has('Attack')) {
    return context.tags.has('melee') ? 'Murderous Eye Jewel' : 'Searching Eye Jewel';
  }
  return 'Hypnotic Eye Jewel';
}

// The abyssal sockets of the worn uniques, each with how strongly a jewel in it works: Darkness Enthroned's
// "increased Effect of Socketed Abyss Jewels" reaches the jewel in its own socket only.
function abyssalSocketsOf(build) {
  const sockets = [];
  for (const unique of build.uniques) {
    const count = unique.abyssalSockets || 0;
    if (count === 0) {
      continue;
    }
    let increasedEffect = 0;
    for (const effect of unique.effects) {
      if (effect.stat === 'effect:socketedAbyssJewels' && effect.kind === 'increased') {
        increasedEffect += effect.value || 0;
      }
    }
    sockets.push({ unique: unique.name, count, scale: 1 + increasedEffect / 100 });
  }
  return sockets;
}

// The build with an abyss jewel planned for every abyssal socket of its uniques: one jewel design, its mods chosen one
// at a time for what they add to the whole build (the same jewel in every socket, at each socket's effect), like a
// rare tree jewel (bestRareJewel). A build with no such socket has none.
function withAbyssJewels(build, index, scoreOf) {
  const sockets = abyssalSocketsOf(build);
  if (sockets.length === 0) {
    if ((build.abyssJewels || []).length === 0) {
      return build;
    }
    return { ...build, abyssJewels: [] };
  }
  const base = abyssJewelBaseFor(contextOf(build));
  const mods = (index.abyssJewelMods || {})[base] || [];
  const plain = { ...build, abyssJewels: [] };
  const evaluate = effects => scoreOf({ ...plain, abyssJewels: abyssJewelsIn(sockets, base, 'evaluated', effects) });
  const chosen = bestAbyssJewelMods(mods, evaluate);
  if (chosen.length === 0) {
    return plain;
  }
  return { ...plain, abyssJewels: designedAbyssJewels(sockets, base, chosen) };
}

// The jewels of one design (its base and chosen mods) for the given sockets, named and with their mods' text.
function designedAbyssJewels(sockets, base, chosen) {
  const name = base + ': ' + chosen.map(mod => mod.text.replace(/\n/g, ', ')).join('; ');
  const jewels = abyssJewelsIn(sockets, base, name, mergeEffects(chosen.map(mod => mod.effects)));
  for (const jewel of jewels) {
    jewel.mods = chosen.map(mod => mod.text);
  }
  return jewels;
}

// One entry per unique with sockets: the jewel's effects times its number of sockets, at the socket's effect.
function abyssJewelsIn(sockets, base, name, effects) {
  const jewels = [];
  for (const socket of sockets) {
    jewels.push({ unique: socket.unique, base, name, count: socket.count,
      effects: scaledEffects(effects, socket.count * socket.scale) });
  }
  return jewels;
}

// The mods of one abyss jewel: each step adds the mod that raises the score most, two of a side at most, never two
// of one stat, until none helps.
function bestAbyssJewelMods(mods, evaluate) {
  const chosen = [];
  const sides = { p: 0, s: 0 };
  let current = evaluate([]);
  while (chosen.length < ABYSS_JEWEL_MODS) {
    let best = null;
    for (const mod of mods) {
      if (chosen.includes(mod) || sides[mod.side] >= ABYSS_JEWEL_SIDE_LIMIT || sharesAStat(mod, chosen)) {
        continue;
      }
      const score = evaluate(mergeEffects([...chosen.map(entry => entry.effects), mod.effects]));
      if (score > current && (best === null || score > best.score)) {
        best = { mod, score };
      }
    }
    if (best === null) {
      break;
    }
    chosen.push(best.mod);
    sides[best.mod.side] += 1;
    current = best.score;
  }
  return chosen;
}

// Abyss jewels stored by their mods' text (compactBuild) back as jewels, or [] when a mod is no longer in the data.
function rebuildAbyssJewels(build, stored, index) {
  const sockets = abyssalSocketsOf(build);
  if (sockets.length === 0 || !stored) {
    return [];
  }
  const mods = (index.abyssJewelMods || {})[stored.base] || [];
  const chosen = [];
  for (const text of stored.mods) {
    const mod = mods.find(candidate => candidate.text === text);
    if (!mod) {
      return [];
    }
    chosen.push(mod);
  }
  return designedAbyssJewels(sockets, stored.base, chosen);
}

function bestRareJewel(mods, evaluate) {
  const chosen = [];
  const sides = { p: 0, s: 0 };
  let current = evaluate([]);
  while (chosen.length < RARE_JEWEL_MODS) {
    let best = null;
    for (const mod of mods) {
      if (chosen.includes(mod) || sides[mod.side] >= 2 || sharesAStat(mod, chosen)) {
        continue;
      }
      const score = evaluate(mergeEffects([...chosen.map(entry => entry.effects), mod.effects]));
      if (score > current && (best === null || score > best.score)) {
        best = { mod, score };
      }
    }
    if (best === null) {
      break;
    }
    chosen.push(best.mod);
    sides[best.mod.side] += 1;
    current = best.score;
  }
  if (!chosen.length) {
    return null;
  }
  // lines: each mod's stat lines as the item shows them (the Path of Building export writes them).
  return { key: 'rare', kind: 'rare', name: 'Rare jewel: ' + chosen.map(mod => mod.text.replace(/\n/g, ', ')).join('; '),
    lines: chosen.flatMap(mod => mod.text.split('\n')), effects: mergeEffects(chosen.map(mod => mod.effects)), points: 0 };
}

// A jewel can't roll two modifiers of one kind: two that change the same stat ("increased maximum Life" and a
// hybrid with it) are one too many.
function sharesAStat(mod, chosen) {
  const statKey = effect => effect.kind + ' ' + effect.stat + ' ' + (effect.tags || []).join('+') + ' ' + (effect.subject || 'self');
  const taken = new Set();
  for (const other of chosen) {
    for (const effect of other.effects) {
      taken.add(statKey(effect));
    }
  }
  return mod.effects.some(effect => taken.has(statKey(effect)));
}

// A large cluster jewel of one type: its small passive on the small passives taken, its best notables, and the
// build's rare jewel in each of its two jewel sockets (2026-12-02; they were left empty). The sockets are among the
// cluster's 8 passives, so their jewels cost no point; the game lets a build wear the same rare jewel twice.
function largeClusterFor(type, evaluate, rare = null) {
  const smalls = scaledEffects(type.small || [], LARGE_CLUSTER_SMALLS);
  const chosen = [];
  let current = evaluate(smalls);
  while (chosen.length < LARGE_CLUSTER_NOTABLES) {
    let best = null;
    for (const notable of type.notables) {
      if (chosen.includes(notable)) {
        continue;
      }
      const score = evaluate(mergeEffects([smalls, ...chosen.map(entry => entry.effects), notable.effects]));
      if (score > current && (best === null || score > best.score)) {
        best = { notable, score };
      }
    }
    if (best === null) {
      break;
    }
    chosen.push(best.notable);
    current = best.score;
  }
  const innerJewels = rare ? Array(LARGE_CLUSTER_INNER_SOCKETS).fill(rare) : [];
  const effects = mergeEffects([smalls, ...chosen.map(entry => entry.effects), ...innerJewels.map(jewel => jewel.effects)]);
  const withInner = innerJewels.length > 0 ? evaluate(effects) : current;
  const base = evaluate([]);
  if (!(withInner > base)) {
    return null;
  }
  const choice = { key: 'cluster:' + type.name, kind: 'cluster',
    name: 'Large Cluster Jewel (' + type.name + '): ' + chosen.map(notable => notable.name).join(', '),
    // For drawing the cluster's passives on the tree (public/buildtreeview.js).
    clusterType: type.name, notables: chosen.map(notable => notable.name), smallEffects: type.small || [],
    effects, points: LARGE_CLUSTER_POINTS, gain: withInner / base - 1 };
  if (innerJewels.length > 0) {
    // The rare jewel's lines, one entry per inner socket (the Path of Building export socket them).
    choice.innerJewels = innerJewels.map(jewel => ({ name: jewel.name, lines: jewel.lines }));
  }
  return choice;
}

// ---------- gear presets ----------
// A finished build at another gear preset (budget: three tiers below the best affixes, where the generator plans
// one below). Its tree, the long part, stays: for each weapon tried (options.weapons; its own by default) only the
// passives, masteries and jewels that serve the old weapon and not the new one go (a staff build's staff block), and
// the points they free are planned again from what is left (public/buildtree.js, options.seed). The uniques that
// still fit the weapon stay, supports it can't use go, and the rare gear is solved at the preset. The best-scoring
// weapon's build is returned; null without gear data, a tree or any weapon that works. A build whose block was
// cheap only at the generator's preset can swap its staff for an axe here.
// options.onlyListed tries options.weapons alone, without the build's own weapon (to compare one weapon).
export function gearPresetVariant(build, index, preset, options = {}) {
  if (!index.gear || !index.tree || !build.tree) {
    return null;
  }
  const scoreOf = options.scoreOf || powerScore;
  const engine = gearEngine(scoreOf);
  const weapons = options.onlyListed ? [] : [build.weapon];
  for (const weapon of options.weapons || []) {
    if (!weapons.includes(weapon)) {
      weapons.push(weapon);
    }
  }
  let best = null;
  let bestScore = -Infinity;
  for (const weapon of weapons) {
    let candidate = withWeaponSwapped(build, weapon, index, scoreOf);
    if (candidate === null) {
      continue;
    }
    if (weapon !== build.weapon) {
      candidate = { ...candidate, tree: reseededTree(build, candidate, index, options) };
    }
    candidate = solveGear({ ...candidate, gear: undefined }, index.gear, engine, preset, false);
    candidate = dropUniquesRaresBeat(candidate, index, scoreOf, preset, false);
    candidate = withBestLinkItem(candidate, index.gear, engine);
    const score = scoreOf(candidate);
    if (score > bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  return best;
}

// The build holding another weapon: the uniques that still fit it (in order, each against those kept before it),
// the supports it can still use (refilled when one had to go), no solved gear. null when a unique that must stay
// (the one granting the skill) doesn't fit.
function withWeaponSwapped(build, weapon, index, scoreOf) {
  if (weapon === build.weapon) {
    return { ...build };
  }
  let current = { ...build, weapon, uniques: [], gear: undefined };
  for (const unique of build.uniques) {
    if (uniqueAllowed(current, unique)) {
      current = { ...current, uniques: [...current.uniques, unique] };
    } else if (isKeptUnique(build, unique)) {
      return null;
    }
  }
  const family = weaponFamilyOf(weapon);
  const supports = current.supports.filter(entry => entry.support.weapons.length === 0 || entry.support.weapons.includes(family));
  if (supports.length < current.supports.length) {
    current = refineSupports({ ...current, supports }, index, scoreOf);
  }
  return current;
}

// The old build's tree planned again for the new one: what served only the old weapon taken out, the rest kept as
// the seed, the freed points planned with the new build's own scoring.
function reseededTree(oldBuild, newBuild, index, options) {
  const oldContext = contextOf(oldBuild);
  const newContext = contextOf({ ...newBuild, tree: null });
  const servesOldWeaponOnly = effects => (effects || []).some(effect => effectReaches(effect, oldContext) && !effectReaches(effect, newContext));
  const oldTree = oldBuild.tree;
  const nodes = oldTree.nodes.filter(id => {
    const node = index.tree.nodes.get(id);
    return node && !servesOldWeaponOnly(node.effects);
  });
  const masteries = [];
  for (const taken of oldTree.masteries || []) {
    const mastery = index.tree.masteries.find(entry => entry.id === taken.id);
    const option = mastery ? mastery.options.find(entry => entry.text === taken.text) : null;
    if (option && !servesOldWeaponOnly(option.effects)) {
      masteries.push(taken);
    }
  }
  const jewels = (oldTree.jewels || []).filter(entry => !(entry.kind === 'cluster' && servesOldWeaponOnly(entry.smallEffects)));
  const seed = { nodes, masteries, jewels };
  return planTreeFor({ ...newBuild, tree: null }, newBuild.ascendancy.baseClass, index, { ...treeOptionsOf(options), seed });
}

// Plans the finished build's tree again with everything else in place: what the generator stores and what the
// page shows when a card is opened, so both always agree.
// options.scoreOf and options.wide as for composeForAscendancy.
export function finalizeTree(build, index, options = {}) {
  if (!index.tree) {
    return withFlasksCrafted(build, index, options.scoreOf || powerScore);
  }
  // Runegrafts sit on the old tree's masteries: the new tree chooses its own (withBestRunegrafts).
  const withoutTree = { ...build, tree: null, runegrafts: [] };
  const planned = { ...withoutTree, tree: firstTreeOf(withoutTree, index, options) };
  const scoreOf = options.scoreOf || powerScore;
  // The trees for other buffs are planned from the class start. Growing them from this one (reseededTree) was three
  // times quicker but couldn't free the points the new buffs need: Fireball Deadeye fell from 285 to 166 and the
  // calibration from 48 to 47 of 138 (2026-11-30), so it was taken back.
  const treeOptions = { ...treeOptionsOf(options), tryWithoutKeystones: true };
  const replan = withBuffs => ({ ...withBuffs, tree: planTreeFor({ ...withBuffs, tree: null }, build.ascendancy.baseClass, index, treeOptions) });
  let best = planned;
  // The tree can lower the skill's cost or raise its mana upkeep, which leaves mana for another aura: the buffs are
  // chosen again, and when they changed the tree is planned once more for them.
  const rebalanced = rebalancedBuffs(planned, index, scoreOf);
  if (rebalanced !== planned) {
    best = betterReplannedOf(rebalanced, replan(rebalanced), scoreOf);
  }
  // Balancing the other way: the buffs the build would run if its skill cost nothing, with a tree planned for them,
  // which then buys the cost efficiency and mana regeneration that pay for the skill beside them. An aura that
  // starves the skill on its own can be worth it with the tree behind it.
  const ambitious = addBestBuffs({ ...planned, buffs: [], upkeepWaived: true }, index, scoreOf);
  if (!sameBuffs(ambitious.buffs, best.buffs)) {
    best = betterReplannedOf(best, replan({ ...ambitious, upkeepWaived: false }), scoreOf);
  }
  // Dance with Death is refused without immunity to enemy crits, and the guardian that gives it is worth nothing on
  // its own, so neither would be found one at a time: a crit build tries the guardian and a tree planned beside it.
  const guarded = withGuardian(best, index);
  if (guarded) {
    best = betterReplannedOf(best, replan(guarded), scoreOf);
  }
  // A build that already has a tree keeps it when planning again finds nothing better. The greedy planner can miss a
  // tree it kept before: the rebalanced buffs above may keep the tree planned for the old buffs because it scores
  // higher than the one planned for them, and planning again from scratch can't find its way back to it.
  if (build.tree) {
    best = betterOf(build, best, scoreOf);
  }
  // The gear was solved beside the class tree; the finished tree can want other affixes (accuracy the class tree
  // didn't need, life the tree now multiplies), so it is solved again and kept when it scores higher: a Tectonic Slam
  // Juggernaut went from 222.0 to 272.1, while a Fireball Elementalist's solved again scored 2.5% lower and kept its
  // gear (2026-12-03).
  if (index.gear && best.gear && !options.keepGear) {
    const regeared = solveGear({ ...best, gear: undefined }, index.gear, gearEngine(scoreOf), best.gear.level || options.gearLevel || DEFAULT_GEAR_LEVEL);
    best = betterReplannedOf(best, regeared, scoreOf);
  }
  // Points left in the ascendancy are spent on the finished build: the notables were chosen beside the class tree,
  // before the buffs and the gear, when a notable could add nothing that now adds something.
  best = withAscendancyFilled(best, index, scoreOf);
  // The anointment is chosen again for the finished tree: the one chosen beside the class tree may now be allocated.
  // The flask slots are filled again too, in case the finished tree has no The Traitor where the class tree had it.
  // Runegrafts go on the finished tree's masteries.
  // Last, the flasks are crafted for the finished build (public/buildflasks.js).
  const grafted = withBestRunegrafts(best, index, scoreOf);
  const filled = withFlaskSlotsFilled(withBestAnointment(grafted, index, scoreOf), index, scoreOf);
  return withFlasksCrafted(withReservationKept(filled), index, scoreOf);
}

// The last guard on the reservable limits: a finished build whose buffs reserve more than it has drops the last of
// them that reserve until they fit. Most steps of finalizeTree check the limits (betterReplannedOf), but the first
// tree, the kept old tree, the anointment and the runegrafts can each take away reservation efficiency the buffs were
// chosen with: a Blood Magic Pyroclast Mine Hierophant was stored reserving 93.2% of its life (2026-12-05).
function withReservationKept(build) {
  let buffs = [...(build.buffs || [])];
  while (!buffsStillFit({ ...build, buffs })) {
    const last = buffs.map(buffReserves).lastIndexOf(true);
    if (last < 0) {
      break;
    }
    buffs = [...buffs.slice(0, last), ...buffs.slice(last + 1)];
  }
  if (buffs.length === (build.buffs || []).length) {
    return build;
  }
  return { ...build, buffs };
}

function withAscendancyFilled(build, index, scoreOf) {
  return addBest(build, 'notables', notableCandidates(build, index), ASCENDANCY_POINTS, notable => notable, notableAllowed, scoreOf,
    ASCENDANCY_MIN_GAIN);
}

// The build's flasks crafted (public/buildflasks.js), after the ailments its other pieces already make it immune to.
// Crafting comes after every flask choice: the flasks are compared plain, and the crafts suit those that were kept.
function withFlasksCrafted(build, index, scoreOf) {
  if (!index.flaskCrafts) {
    return build;
  }
  return withCraftedFlasks(build, index.flaskCrafts, scoreOf, ailmentImmunitiesOf(build));
}

function ailmentImmunitiesOf(build) {
  const covered = new Set();
  for (const piece of piecesOf(build)) {
    if (piece.kind === 'flask') {
      continue;
    }
    for (const effect of piece.effects) {
      // A conditional immunity ("Cannot be Chilled while Burning") still needs the flask.
      if (effect.kind === 'flag' && (effect.subject || 'self') === 'self' && !effect.condition && IMMUNITY_FLAGS[effect.stat]) {
        covered.add(IMMUNITY_FLAGS[effect.stat]);
      }
    }
  }
  return covered;
}

// The build with the Animated Guardian among its buffs (taking the last buff's place when the sockets are full), or
// null: not a crit build, already immune, or no guardian in the data.
// The finished build's first tree. options.reseedFrom (a finished build of the same skill and ascendancy, the value
// plan's power plan) grows it from that build's tree, keeping what still serves this one; otherwise it is planned from
// the class start, trying each keystone it took away once.
function firstTreeOf(withoutTree, index, options) {
  if (options.reseedFrom && options.reseedFrom.tree) {
    return reseededTree(options.reseedFrom, withoutTree, index, options);
  }
  const treeOptions = { ...treeOptionsOf(options), tryWithoutKeystones: true };
  return planTreeFor(withoutTree, withoutTree.ascendancy.baseClass, index, treeOptions);
}

function withGuardian(build, index) {
  const guardian = (index.buffs || []).find(buff => buff.kind === 'guardian');
  if (!guardian || (build.buffs || []).some(buff => buff.kind === 'guardian')) {
    return null;
  }
  const context = contextOf(build);
  if (critImmune(context.flags) || !evaluateBuild(build).critChance) {
    return null;
  }
  let buffs = [...(build.buffs || [])];
  while (buffs.length > 0 && !buffAllowed({ ...build, buffs }, guardian)) {
    buffs = buffs.slice(0, -1);
  }
  if (!buffAllowed({ ...build, buffs }, guardian)) {
    return null;
  }
  return { ...build, buffs: [...buffs, guardian] };
}

function betterOf(first, second, scoreOf) {
  return scoreOf(second) > scoreOf(first) ? second : first;
}

// betterOf for a build whose tree was planned again for its buffs (finalizeTree's replan). The buffs were chosen
// beside another tree, and the new one can leave out the reservation efficiency they relied on: a Stormblast Mine
// Hierophant's Determination on Arrogance reserved 91.4% of life with it (2026-12-02). Such a build isn't taken.
function betterReplannedOf(first, second, scoreOf) {
  if (!buffsStillFit(second)) {
    return first;
  }
  return betterOf(first, second, scoreOf);
}

function buffsStillFit(build) {
  const buffs = build.buffs || [];
  if (!buffs.some(buffReserves)) {
    return true;
  }
  return reservationFits(reservedPercentOf(build, buffs));
}

function sameBuffs(first, second) {
  const names = buffs => buffs.map(buff => buff.name).sort().join('|');
  return names(first || []) === names(second || []);
}

// Whether an effect can change this build's score at all: it reaches the skill, or it defends the character, or it
// helps clear. The tree planner skips the rest without measuring them.
export function effectMattersFor(build) {
  const context = contextOf(build);
  const branch = { crit: true, critChance: 0.5 };
  return effect => {
    if ((effect.subject || 'self') === 'self' && DEFENCE_STATS.has(effect.stat)) {
      return true;
    }
    if (effect.kind === 'flag') {
      return true;
    }
    return effectWeight(effect, context, branch) > 0;
  };
}

// What an ascendancy or bloodline notable costs in ascendancy points. A borrowing ascendancy's notables (Ascendant,
// Reliquarian) cost four, so its eight points still buy two of them.
function notablePoints(notable, ascendancy) {
  if (notable.bloodline) {
    return notable.points || ASCENDANCY_NOTABLE_POINTS;
  }
  return ASCENDANCY_POINTS / notableLimitOf(ascendancy);
}

// The notables a build can take: its ascendancy's and every bloodline's, the cheaper first, so a tie goes to the piece
// that costs fewer points (a bloodline's path node alone over the notable past it that adds nothing more: Precursor's
// Release was taken for its path's 15% increased Defences, 2026-12-06).
function notableCandidates(build, index) {
  const bloodline = [...(index.bloodlineNotables || [])];
  bloodline.sort((first, second) => (first.points || ASCENDANCY_NOTABLE_POINTS) - (second.points || ASCENDANCY_NOTABLE_POINTS));
  return [...build.ascendancy.notables, ...bloodline];
}

// Within the eight points, and bloodline notables from one bloodline only. With the tree's ascendancy nodes known
// (index.tree.pob) the points are what the notables cost on the real tree: the nodes joining them to their start,
// counted as the Path of Building export allocates them (ascendancyNodeIdsOf). Without them, two points a notable.
// Slayer's Endless Hunger lies past Brutal Fervour, so four notables at two each had allocated ten (a player's
// report, 2026-12-01).
function notableAllowed(build, candidate) {
  // Toad's Price's "Utility Flasks are Disabled": the notables are chosen before the flasks, when it costs nothing, and
  // every finished build carries utility flasks (the Nameless bloodline's path took it once any gain was enough,
  // 2026-12-06).
  if (hasFlagEffect(candidate, 'noUtilityFlasks')) {
    return false;
  }
  for (const chosen of build.notables) {
    if (candidate.bloodline && chosen.bloodline && chosen.bloodline !== candidate.bloodline) {
      return false;
    }
    if (onPathOf(chosen, candidate) || onPathOf(candidate, chosen)) {
      return false;
    }
  }
  const notables = [...build.notables, candidate];
  const treePoints = ascendancyTreePoints(build.ascendancy, notables);
  if (treePoints !== null) {
    return treePoints <= ASCENDANCY_POINTS;
  }
  let points = 0;
  for (const notable of notables) {
    points += notablePoints(notable, build.ascendancy);
  }
  return points <= ASCENDANCY_POINTS;
}

// A bloodline piece that lies on the path to another: the other already counts its effects.
function onPathOf(piece, other) {
  return Boolean(piece.nodeId) && (other.pathNodeIds || []).includes(piece.nodeId);
}

// How a notable is found on the tree: by its node when it has one (a bloodline's small passives share names).
function ascendancyNodeKeyOf(notable) {
  return notable.nodeId || notable.name;
}

// ---------- ascendancy points on the real tree ----------
// The tree's ascendancy and bloodline nodes (tree.pob, set by prepareMechanics): [group key, name, neighbours,
// start flag] by node id, with each ascendancy's and bloodline's key.
let ascendancyGraph = null;
const ascendancyPointsRemembered = new Map();

// The points a set of ascendancy and bloodline notables costs on the real tree, or null when the tree doesn't know
// the ascendancy or one of the notables (the old two-a-notable count then decides).
function ascendancyTreePoints(ascendancy, notables) {
  if (!ascendancyGraph || !ascendancyGraph.ascendancies[ascendancy.name]) {
    return null;
  }
  const ascendancyNames = notables.filter(notable => !notable.bloodline).map(notable => notable.name);
  const bloodlineNotables = notables.filter(notable => notable.bloodline);
  const rememberKey = ascendancy.name + '|' + ascendancyNames.join('|') + '|'
    + bloodlineNotables.map(notable => notable.bloodline + ':' + ascendancyNodeKeyOf(notable)).join('|');
  if (ascendancyPointsRemembered.has(rememberKey)) {
    return ascendancyPointsRemembered.get(rememberKey);
  }
  let points = 0;
  const ascendancyNodes = ascendancyNodeIdsOf(ascendancyGraph, ascendancyGraph.ascendancies[ascendancy.name].key, ascendancyNames);
  if (ascendancyNodes.missing.length > 0) {
    ascendancyPointsRemembered.set(rememberKey, null);
    return null;
  }
  points += ascendancyNodes.points;
  if (bloodlineNotables.length > 0) {
    const bloodline = ascendancyGraph.bloodlines ? ascendancyGraph.bloodlines[bloodlineNotables[0].bloodline] : null;
    if (!bloodline) {
      ascendancyPointsRemembered.set(rememberKey, null);
      return null;
    }
    const bloodlineNodes = ascendancyNodeIdsOf(ascendancyGraph, bloodline.key, bloodlineNotables.map(ascendancyNodeKeyOf));
    if (bloodlineNodes.missing.length > 0) {
      ascendancyPointsRemembered.set(rememberKey, null);
      return null;
    }
    points += bloodlineNodes.points;
  }
  ascendancyPointsRemembered.set(rememberKey, points);
  return points;
}

// The nodes that join the named notables (or node ids) of one ascendancy or bloodline (its group key) to its start, each notable
// in turn by the fewest nodes from what is already joined: { ids (the start included), points (the nodes past the
// start), missing (names the group doesn't have), start (null when the group has none) }. The Path of Building
// export allocates the same nodes (public/pobexport.js).
export function ascendancyNodeIdsOf(graph, key, names) {
  const nodesOfKey = new Map();
  let start = null;
  for (const [id, node] of Object.entries(graph.nodes)) {
    if (node[0] !== key) {
      continue;
    }
    nodesOfKey.set(id, node);
    if (node[3] === 1) {
      start = id;
    }
  }
  if (start === null) {
    return { ids: [], points: 0, missing: [...names], start: null };
  }
  const allocated = new Set([start]);
  const missing = [];
  for (const name of names) {
    let targetId = null;
    for (const [id, node] of nodesOfKey) {
      if (id === name || node[1] === name) {
        targetId = id;
        break;
      }
    }
    if (targetId === null) {
      missing.push(name);
      continue;
    }
    for (const id of shortestAscendancyPath(nodesOfKey, allocated, targetId)) {
      allocated.add(id);
    }
  }
  return { ids: [...allocated], points: allocated.size - 1, missing, start };
}

// The nodes from the joined set to the target, the target included (breadth first over the group's nodes).
function shortestAscendancyPath(nodesOfKey, allocated, target) {
  if (allocated.has(target)) {
    return [];
  }
  const cameFrom = new Map();
  let frontier = [...allocated];
  const seen = new Set(allocated);
  while (frontier.length > 0) {
    const next = [];
    for (const id of frontier) {
      for (const neighbour of nodesOfKey.get(id)[2]) {
        if (seen.has(neighbour) || !nodesOfKey.has(neighbour)) {
          continue;
        }
        seen.add(neighbour);
        cameFrom.set(neighbour, id);
        if (neighbour === target) {
          const path = [];
          let step = target;
          while (!allocated.has(step)) {
            path.push(step);
            step = cameFrom.get(step);
          }
          return path;
        }
        next.push(neighbour);
      }
    }
    frontier = next;
  }
  return [target];
}

// The bloodline a build's notables come from, or null.
export function bloodlineOf(build) {
  const chosen = build.notables.find(notable => notable.bloodline);
  return chosen ? chosen.bloodline : null;
}

function notableLimitOf(ascendancy) {
  if (ascendancy.notables.length > BORROWING_ASCENDANCY_NOTABLE_COUNT) {
    return BORROWING_ASCENDANCY_MAX_NOTABLES;
  }
  return MAX_ASCENDANCY_NOTABLES;
}

// A support that adds accuracy (Additional Accuracy) is chosen before the gear is solved, while the build still misses,
// and the solved gear then has no reason to carry accuracy. Rings, gloves and helmets roll it, so each such support
// is tried out: the link refilled with the best other support and the gear solved again, which adds the accuracy the
// support gave if it is worth it there. A Tectonic Slam Juggernaut went from 226.6 with the support to 296.3 with
// Pulverise in its place and 900 accuracy on three items, both at 100% hit chance (2026-12-03).
function withAccuracyFromGear(build, index, scoreOf, powerOf, seedSupports, options) {
  if (!index.gear || !build.gear) {
    return build;
  }
  let best = build;
  let bestScore = scoreOf(build);
  for (const entry of build.supports) {
    if (seedSupports.includes(entry.support.name)) {
      continue;
    }
    if (!entry.support.effects.some(effect => effect.stat === 'accuracy' && (effect.value || 0) > 0)) {
      continue;
    }
    const without = { ...best, supports: best.supports.filter(other => other.support.name !== entry.support.name) };
    const candidates = current => supportCandidates(current, index).filter(candidate => candidate.support.name !== entry.support.name);
    const refilled = addBest(without, 'supports', candidates, MAX_SUPPORTS, supportEntry, null, powerOf);
    const resolved = solveGear({ ...refilled, gear: undefined }, index.gear, gearEngine(scoreOf), options.gearLevel || DEFAULT_GEAR_LEVEL);
    const score = scoreOf(resolved);
    if (score > bestScore) {
      best = resolved;
      bestScore = score;
    }
  }
  return best;
}

// Drops the two supports picked last and refills, keeping whichever set scores higher. Seeded supports (the
// planner's playstyle limit) come first and are never among the two dropped.
function refineSupports(build, index, scoreOf = powerScore, seedSupports = []) {
  if (build.supports.length < 3 || build.supports.length - 2 < seedSupports.length) {
    return build;
  }
  const trimmed = { ...build, supports: build.supports.slice(0, build.supports.length - 2) };
  const refilled = addBest(trimmed, 'supports', current => supportCandidates(current, index), MAX_SUPPORTS, supportEntry, null, scoreOf);
  if (scoreOf(refilled) > scoreOf(build)) {
    return refilled;
  }
  return build;
}

// ---------- a build stored by name ----------
// What scripts/generate_builds.mjs keeps of a build, and what the build planner sends from its worker: names only.
// The page looks the pieces up in the mechanics file and works out with the same engine why each is there, when a
// card is opened.
// The mana share a page shows beside the DPS: below 99% of uses paid for (the Path of Building view's rule too).
export const MANA_SHARE_SHOWN_BELOW = 0.99;

// The note both pages put beside the DPS when the mana doesn't pay for every use (the generator's cards and the Path
// of Building view): the one wording, so the two say the same thing about the same build. null when it pays.
export function manaShareNote(share) {
  if (share === null || share === undefined || share >= MANA_SHARE_SHOWN_BELOW) {
    return null;
  }
  return 'Mana: as we read the build, it pays for ' + Math.round(share * 100) + '% of its uses. Not counted in the DPS '
    + '(Path of Building doesn\'t count it either), but the damage floor in the score is: about '
    + Math.round(share * 100) + '% of this DPS is what it keeps up. If the build casts freely, a reservation or cost line '
    + 'is among what we don\'t read.';
}

export function compactBuild(build, evaluation) {
  const supports = [];
  for (const entry of linkedSupports(build)) {
    supports.push(entry.support.name);
  }
  const names = list => list.map(piece => piece.name);
  const reserved = reservedPercentOf(build, build.buffs || []);
  const stored = {
    ascendancy: build.ascendancy.name, baseClass: build.ascendancy.baseClass, skill: build.skill.name,
    weapon: build.weapon, spectreMonster: build.spectreMonster || undefined, score: roundTo(evaluation.score, 3), scaling: roundTo(evaluation.scaling, 2),
    defence: roundTo(evaluation.defence, 3), ehp: Math.round(evaluation.ehp), dps: evaluation.dps ? Math.round(evaluation.dps) : null,
    // The share of uses the mana pays for, beside the DPS as both pages show it; left out when it pays for nearly all.
    manaShare: evaluation.dps && evaluation.upkeep.share < MANA_SHARE_SHOWN_BELOW ? roundTo(evaluation.upkeep.share, 2) : undefined,
    clear: roundTo(evaluation.clear, 3), crit: evaluation.crit,
    supports, notables: names(build.notables), bloodline: bloodlineOf(build), keystones: names(build.keystones), uniques: names(build.uniques),
    buffs: names(build.buffs || []), flasks: names(build.flasks || []), anointment: build.anointment ? build.anointment.name : undefined,
    autoexertionLink: build.autoexertionLink || undefined,
    // The shares of mana and of life its buffs reserve, after reservation efficiency.
    reserved: roundTo(reserved.mana, 1),
    reservedLife: roundTo(reserved.life, 1),
  };
  // And the flat amounts (Precision, Vitality, Clarity), when there are any.
  if (reserved.manaFlat > 0) {
    stored.reservedManaFlat = Math.round(reserved.manaFlat);
  }
  if (reserved.lifeFlat > 0) {
    stored.reservedLifeFlat = Math.round(reserved.lifeFlat);
  }
  if (build.gear) {
    stored.gear = compactGear(wornGear(build));
  }
  // The flasks' crafted affixes as ids (public/buildflasks.js); the cards bring back the text from the flask data.
  const flaskCrafts = storeFlaskCrafts(build);
  if (flaskCrafts) {
    stored.flaskCrafts = flaskCrafts;
  }
  // The abyss jewels' design (the same in every socket): its base and mods' text.
  const jewel = (build.abyssJewels || []).find(entry => build.uniques.some(unique => unique.name === entry.unique));
  if (jewel) {
    stored.abyssJewel = { base: jewel.base, mods: jewel.mods };
  }
  if (evaluation.sheet) {
    stored.sheet = evaluation.sheet;
  }
  // Paying for the main skill (manaUpkeepOf): a use's cost and what pays it, mana spent and regained per second, and
  // the share of a fight it keeps casting.
  const upkeep = evaluation.upkeep;
  if (upkeep && upkeep.costPerUse > 0) {
    stored.upkeep = { cost: Math.round(upkeep.costPerUse), paidWith: upkeep.paidWith, spent: Math.round(upkeep.spentPerSecond),
      regained: Math.round(upkeep.regainedPerSecond), share: roundTo(upkeep.share, 2) };
  }
  if (build.stacking) {
    stored.stacking = build.stacking;
  }
  const cost = costOf(build);
  if (cost !== null) {
    stored.cost = roundTo(cost, 1);
  }
  if (build.tree) {
    // The tree's own node list isn't stored: the page plans it again (finalizeTree) when a card is opened.
    stored.keystones = [...build.tree.keystones];
    stored.treeNotables = [...build.tree.notables];
    stored.treePoints = build.tree.points;
    stored.treeMasteries = masteryLines(build.tree.masteries);
    stored.treeJewels = (build.tree.jewels || []).map(jewel => jewel.name);
  }
  if ((build.runegrafts || []).length > 0) {
    stored.runegrafts = build.runegrafts.map(entry => ({ name: entry.name, mastery: entry.mastery }));
  }
  return stored;
}

function roundTo(value, places) {
  const factor = Math.pow(10, places);
  return Math.round(value * factor) / factor;
}

// Each chosen mastery as "Life Mastery: +50 to maximum Life", its lines joined when an option has several.
function masteryLines(masteries) {
  const lines = [];
  for (const mastery of masteries) {
    lines.push(mastery.name + ': ' + mastery.text.split('\n').join('; '));
  }
  return lines;
}

// ---------- moves for the build planner's stage agents (public/buildstages.js) ----------
// Every build one change away from this one: one piece of a field removed, swapped for a candidate, or a candidate
// added where there is room, within the same rules the composer follows (slots, hands, reservation, one curse,
// supports that still fit). lists.uniques are the unique candidates (the plan's shortlist); notables come from the
// build's ascendancy, auras and flasks from the index. Supports named in locked (the playstyle limit) never move.
// The tree stays as it is: it is planned again after the agents are done.
export function moveCandidates(build, index, lists = {}, locked = []) {
  const moves = [];
  const fields = [
    { field: 'supports', limit: MAX_SUPPORTS },
    { field: 'notables', limit: ASCENDANCY_POINTS, candidates: () => notableCandidates(build, index), isAllowed: notableAllowed },
    { field: 'uniques', limit: uniqueLimitOf(build), candidates: () => lists.uniques || [], isAllowed: uniqueAllowed },
    { field: 'buffs', limit: MAX_BUFFS + MAX_WARCRIES, candidates: () => index.buffs, isAllowed: buffAllowed },
    { field: 'flasks', limit: UTILITY_FLASK_SLOTS, candidates: () => index.flasks, isAllowed: flaskAllowed },
  ];
  for (const spec of fields) {
    addMovesOfField(moves, build, index, spec, locked);
  }
  return moves;
}

function nameOfEntry(entry) {
  return entry.support ? entry.support.name : entry.name;
}

function addMovesOfField(moves, build, index, spec, locked) {
  const field = spec.field;
  const chosen = build[field] || [];
  for (let position = 0; position < chosen.length; position += 1) {
    const removedName = nameOfEntry(chosen[position]);
    if (field === 'supports' && locked.includes(removedName)) {
      continue;
    }
    // The unique that grants the main skill stays (without it there is no skill), and so does a required one.
    if (field === 'uniques' && isKeptUnique(build, chosen[position])) {
      continue;
    }
    const without = { ...build, [field]: [...chosen.slice(0, position), ...chosen.slice(position + 1)] };
    if (field !== 'supports' || supportsAllFit(without, index)) {
      moves.push({ field, removed: removedName, added: null, build: without });
    }
    for (const trial of trialsWithOneMore(without, index, spec)) {
      if (trial.name === removedName) {
        continue;
      }
      if (field === 'supports' && !supportsAllFit(trial.build, index)) {
        continue;
      }
      moves.push({ field, removed: removedName, added: trial.name, build: trial.build });
    }
  }
  if (chosen.length < spec.limit) {
    for (const trial of trialsWithOneMore(build, index, spec)) {
      moves.push({ field, removed: null, added: trial.name, build: trial.build });
    }
  }
}

// The builds with one more piece in the field, each a candidate the rules allow.
function trialsWithOneMore(build, index, spec) {
  const trials = [];
  if (spec.field === 'supports') {
    for (const candidate of supportCandidates(build, index)) {
      trials.push({ name: candidate.support.name, build: withPiece(build, 'supports', supportEntry(candidate)) });
    }
    return trials;
  }
  for (const candidate of spec.candidates()) {
    if (spec.isAllowed && !spec.isAllowed(build, candidate)) {
      continue;
    }
    if (alreadyIn(build[spec.field], candidate)) {
      continue;
    }
    trials.push({ name: candidate.name, build: withPiece(build, spec.field, candidate) });
  }
  return trials;
}

// Whether every support still fits once the others are in place: taking out Spell Totem leaves Multiple Totems with
// nothing to support.
function supportsAllFit(build, index) {
  for (let position = 0; position < build.supports.length; position += 1) {
    const others = [];
    for (let other = 0; other < build.supports.length; other += 1) {
      if (other !== position) {
        others.push(build.supports[other].support);
      }
    }
    const support = findByName(index.supports, build.supports[position].support.name);
    if (!support) {
      return false;
    }
    const types = typesWithSupports(build.skill, others);
    if (supportFits(support, types, new Set(build.skill.minionTypes), true) === null) {
      return false;
    }
  }
  return true;
}

// One build for a skill and ascendancy (both stages), for a single question.
export function bestBuildFor(skill, ascendancy, index, options = {}) {
  return composeForAscendancy(planSkill(skill, index, options), ascendancy, index, options);
}

// A build stored by name (scripts/generate_builds.mjs) back as pieces the engine can evaluate. Returns null
// when the mechanics file no longer has one of its pieces.
// options.scoreOf and options.wide as for composeForAscendancy: the build planner's cards plan their tree by their
// own stage weights.
export function rebuildFromNames(stored, index, options = {}) {
  // A value plan whose tree the generator grew from its power plan's (treeFrom 'power') is rebuilt the same way, so
  // the page shows the tree the generator scored.
  if (stored.treeFrom === 'power' && stored.powerPlan && !options.reseedFrom && !options.plannedTree) {
    const powerBuild = rebuildFromNames(stored.powerPlan, index, options);
    if (powerBuild) {
      return rebuildFromNames({ ...stored, powerPlan: null }, index, { ...options, reseedFrom: powerBuild });
    }
  }
  const skill = findByName(index.skills, stored.skill);
  const ascendancy = findByName(index.ascendancies, stored.ascendancy);
  if (!skill || !ascendancy) {
    return null;
  }
  const build = emptyBuild(skill, ascendancy, stored.weapon, stored.ailment || null);
  if (stored.weapon === 'shield' && stored.shieldHand) {
    build.shieldHand = stored.shieldHand;
  }
  if (stored.spectreMonster) {
    build.spectreMonster = stored.spectreMonster;
  }
  if (stored.stacking) {
    build.stacking = stored.stacking; // the commitment it was planned with; its assumed extra is over
  }
  for (const name of stored.supports) {
    const support = findByName(index.supports, name);
    if (!support) {
      return null;
    }
    const chosen = [];
    for (const entry of build.supports) {
      chosen.push(entry.support);
    }
    const via = supportFits(support, typesWithSupports(skill, chosen), new Set(skill.minionTypes), true) || 'skill';
    build.supports.push(supportEntry({ support, via }));
  }
  if (stored.gear && index.gear) {
    build.gear = rebuildGear(stored.gear, index.gear);
  }
  for (const name of stored.notables) {
    const notable = findByName(ascendancy.notables, name) || findByName(index.bloodlineNotables || [], name);
    if (notable) {
      build.notables.push(notable);
    }
  }
  for (const name of stored.keystones) {
    const keystone = findByName(index.keystones, name);
    if (keystone) {
      build.keystones.push(keystone);
    }
  }
  for (const name of stored.uniques) {
    const unique = findByName(index.uniques, name);
    // The unique that grants the skill is already there (emptyBuild).
    if (unique && !alreadyIn(build.uniques, unique)) {
      build.uniques.push(unique);
    }
  }
  for (const name of stored.buffs || []) {
    const buff = findByName(index.buffs, name);
    if (buff) {
      build.buffs.push(buff);
    }
  }
  for (const name of stored.flasks || []) {
    const flask = findByName(index.flasks, name);
    if (flask) {
      build.flasks.push(flask);
    }
  }
  build.abyssJewels = rebuildAbyssJewels(build, stored.abyssJewel, index);
  if (stored.autoexertionLink) {
    build.autoexertionLink = stored.autoexertionLink;
  }
  if (stored.anointment) {
    build.anointment = findByName(index.anointments || [], stored.anointment);
  }
  // Keystones come with the tree when there is one; the stored names are only for showing.
  if (index.tree) {
    build.keystones = [];
    if (options.plannedTree) {
      return withPlannedTree(build, index, options.plannedTree);
    }
    // The stored gear was solved on the finished tree already (finalizeTree), and the card shows it: it is kept,
    // unless the caller is the generator finishing a build (keepGear: false, scripts/generate_builds.mjs).
    return finalizeTree(build, index, { keepGear: true, ...options });
  }
  // Without a tree the build isn't planned again: its flasks keep the crafts it was stored with.
  return withStoredFlaskCrafts(build, stored.flaskCrafts || null, index.flaskCrafts);
}

// The tree and buffs finalizeTree chose for a rebuilt build, as plain data a worker can send (public/build-worker.js
// plans them off the page's thread, which takes seconds). Given back as options.plannedTree, they make the same build
// without planning again.
export function plannedTreeOf(build) {
  const buffs = [];
  for (const buff of build.buffs) {
    buffs.push(buff.name);
  }
  const flasks = (build.flasks || []).map(flask => flask.name);
  const runegrafts = (build.runegrafts || []).map(entry => ({ name: entry.name, masteryId: entry.masteryId }));
  return { tree: build.tree, buffs, anointment: build.anointment ? build.anointment.name : null, flasks, runegrafts,
    flaskCrafts: storeFlaskCrafts(build) };
}

function withPlannedTree(build, index, plannedTree) {
  const buffs = [];
  for (const name of plannedTree.buffs) {
    const buff = findByName(index.buffs, name);
    if (buff) {
      buffs.push(buff);
    }
  }
  const anointment = plannedTree.anointment ? findByName(index.anointments || [], plannedTree.anointment) : build.anointment;
  // The flasks finalizeTree filled the slots with (withFlaskSlotsFilled); an older hand-over without them keeps the
  // build's own.
  let flasks = build.flasks;
  if (plannedTree.flasks) {
    flasks = plannedTree.flasks.map(name => findByName(index.flasks, name)).filter(Boolean);
  }
  const runegrafts = [];
  for (const graft of plannedTree.runegrafts || []) {
    const runegraft = findByName(index.runegrafts || [], graft.name);
    const mastery = (plannedTree.tree.masteries || []).find(entry => entry.id === graft.masteryId);
    const entry = runegraft && mastery ? runegraftEntry(index, runegraft, mastery) : null;
    if (entry) {
      runegrafts.push(entry);
    }
  }
  const planned = { ...build, buffs, tree: plannedTree.tree, anointment: anointment || null, flasks, runegrafts };
  // The flasks' crafts as finalizeTree chose them (an older hand-over without them leaves the flasks plain).
  return withStoredFlaskCrafts(planned, plannedTree.flaskCrafts || null, index.flaskCrafts);
}

function findByName(list, name) {
  for (const entry of list) {
    if (entry.name === name) {
      return entry;
    }
  }
  return null;
}

// ---------- why each piece is there ----------
// The gain each piece brings: the score with it, divided by the score without it.
export function pieceGains(build) {
  const full = evaluateBuild(build).score;
  const gains = [];
  for (const field of ['supports', 'notables', 'keystones', 'uniques', 'buffs', 'flasks']) {
    for (let position = 0; position < (build[field] || []).length; position += 1) {
      const without = { ...build, [field]: build[field].filter((_, other) => other !== position) };
      const withoutScore = evaluateBuild(without).score;
      const piece = build[field][position];
      const name = field === 'supports' ? piece.support.name : piece.name;
      const effects = field === 'supports' ? piece.support.effects : piece.effects;
      gains.push({ field, name, gain: withoutScore > 0 ? full / withoutScore - 1 : 1, effects: usefulEffects(build, effects) });
    }
  }
  if (build.tree) {
    const withoutTreeScore = evaluateBuild({ ...build, tree: { effects: [] } }).score;
    gains.push({ field: 'tree', name: `Passive tree (${build.tree.points} points)`,
      gain: withoutTreeScore > 0 ? full / withoutTreeScore - 1 : 1, effects: [], keystones: build.tree.keystones, notables: build.tree.notables,
      masteries: build.tree.masteries || [] });
  }
  return gains;
}

// ---------- what the plan takes to be true in a fight ----------
// The situation the plan scored the build in, for Path of Building's Configuration tab (public/pobexport.js): the
// charges it keeps, its Rage, its warcries' exerts, whether it crits, and how often each condition its lines ask for holds
// (conditionUptime), with the build's own crit branch. Only conditions of lines that reach the build are listed,
// plus the few that describe the build itself (melee at close range, a totem out, channelling), which the export
// sets whether or not a line asks.
const CONDITIONS_ALWAYS_REPORTED = ['closeRange', 'totem', 'channel'];

export function assumedConditionsOf(build) {
  const evaluation = evaluateBuild(build);
  const { context } = fightContextOf(build);
  const branch = { crit: evaluation.crit, critChance: evaluation.critChance };
  const conditions = new Set(CONDITIONS_ALWAYS_REPORTED);
  for (const piece of collectPieces(build)) {
    for (const effect of piece.effects || []) {
      if (effect.condition && effectCanMatter(effect, context)) {
        conditions.add(effect.condition);
      }
    }
  }
  const uptimes = {};
  for (const condition of conditions) {
    uptimes[condition] = conditionUptime(condition, context, branch);
  }
  return {
    uptimes,
    charges: { frenzy: context.frenzyCharges, power: context.powerCharges, endurance: context.enduranceCharges },
    // The Rage kept, before "increased Rage Effect" (context.rage counts its effect): what PoB's Rage input means.
    rage: context.rage > 0 ? Math.min(MAX_RAGE, RAGE_ASSUMED) : 0,
    exert: context.exert,
    // The stance the build stands in (stanceOf): Path of Building's Stance must match it.
    stance: context.stance,
    crit: evaluation.crit,
    isMinion: context.isMinion,
    tags: [...context.tags],
  };
}

function usefulEffects(build, effects) {
  const context = contextOf(build);
  const branch = { crit: true, critChance: 0.5 };
  const useful = [];
  for (const effect of effects) {
    if (effect.kind === 'flag' || effectWeight(effect, context, branch) > 0) {
      useful.push(effect);
    }
  }
  return useful;
}

// Our own short wording of an effect, for the cards.
export function describeEffect(effect) {
  // A Mirage Archer's own lines: the clone's, not the character's.
  if (effect.subject === 'mirageArcher') {
    return 'Mirage Archer: ' + describeEffect({ ...effect, subject: 'self' });
  }
  const value = effect.value === undefined || effect.value === null ? '' : formatNumber(Math.abs(effect.value));
  const scope = describeScope(effect);
  const condition = effect.condition ? ` (${describeCondition(effect.condition)})` : '';
  const negative = effect.value < 0;
  // A chance to deal Double or Triple Damage reads as that much more damage, but the card says what it is.
  if (effect.kind === 'more' && effect.as === 'doubleDamage') {
    return `${value}% chance to deal double damage${scope}${condition}`;
  }
  if (effect.kind === 'more' && effect.as === 'tripleDamage') {
    return `${value}% chance to deal triple damage${scope}${condition}`;
  }
  if (effect.kind === 'more') {
    return `${value}% ${negative ? 'less' : 'more'} ${describeStat(effect.stat)}${scope}${condition}`;
  }
  // Lucky and Unlucky rolls (value: the share of rolls, 100 for all of them).
  if (effect.kind === 'lucky') {
    const what = LUCKY_WORDS[effect.stat] || describeStat(effect.stat);
    const share = Math.abs(effect.value ?? 100) === 100 ? '' : ` on ${value}% of hits`;
    return `${what}${scope} is ${negative ? 'unlucky' : 'lucky'}${share}${condition}`;
  }
  if (effect.kind === 'increased') {
    return `${value}% ${negative ? 'reduced' : 'increased'} ${describeStat(effect.stat)}${scope}${condition}`;
  }
  if (effect.kind === 'level') {
    return `+${value} to the level of${scope || ' all'} gems${condition}`;
  }
  if (effect.kind === 'penetration') {
    return `penetrates ${value}%${scope} resistance${condition}`;
  }
  if (effect.kind === 'exposure' || (effect.kind === 'resistance' && effect.subject === 'enemy')) {
    return `enemies get -${value}%${scope} resistance${condition}`;
  }
  if (effect.kind === 'added') {
    return `adds about ${value}${scope} damage${condition}`;
  }
  if (effect.kind === 'conversion') {
    return `converts ${value}% of ${(effect.from || []).join('/')} damage to${scope}${condition}`;
  }
  if (effect.kind === 'extra') {
    return `${value}% of ${(effect.from || ['its']).join('/')} damage added as extra${scope}${condition}`;
  }
  if (effect.kind === 'limit') {
    return `+${value} maximum ${describeStat(effect.stat)}${condition}`;
  }
  if (effect.kind === 'flag') {
    return describeFlag(effect.stat);
  }
  if (effect.kind === 'socketedSupport') {
    return `gems in it are supported by ${effect.stat}`;
  }
  if (effect.kind === 'chance') {
    return `${value}% chance to ${describeStat(effect.stat)}${condition}`;
  }
  return `${value ? (negative ? '-' : '+') + value + ' ' : ''}${describeStat(effect.stat)}${scope}${condition}`;
}

function formatNumber(number) {
  if (Number.isInteger(number)) {
    return String(number);
  }
  return number.toFixed(1).replace(/\.0$/, '');
}

function describeScope(effect) {
  if (!effect.tags || effect.tags.length === 0) {
    return '';
  }
  return ' (' + effect.tags.join(', ') + ')';
}

const STAT_WORDS = {
  damage: 'damage', castSpeed: 'cast speed', attackSpeed: 'attack speed', speed: 'attack and cast speed',
  critChance: 'critical strike chance', critMulti: 'critical strike multiplier', baseCrit: 'base critical strike chance',
  dotMulti: 'damage over time multiplier', ailmentSpeed: 'ailment damage speed', area: 'area of effect',
  life: 'maximum life', energyShield: 'energy shield', armour: 'armour', evasion: 'evasion', block: 'block chance',
  spellBlock: 'spell block chance', suppress: 'spell suppression', damageTakenLess: 'less damage taken',
  maxResistance: 'maximum resistances', totems: 'totems', totemCap: 'totems of one type', mines: 'remote mines',
  additionalMines: 'mines thrown at once', mirageArchers: 'Mirage Archers', minions: 'minions', projectiles: 'projectiles',
  chains: 'chains', pierce: 'pierces', lifeRegen: 'life regeneration', leech: 'leech', recoup: 'life recoup',
  physicalReduction: 'physical damage reduction', elementalReduction: 'elemental damage reduction',
  gemLevel: 'gem levels', resistance: 'resistances', accuracy: 'accuracy rating', movementSpeed: 'movement speed', duration: 'skill duration',
};

function describeStat(stat) {
  if (STAT_WORDS[stat]) {
    return STAT_WORDS[stat];
  }
  if (stat.startsWith('effect:')) {
    return 'effect of ' + stat.slice(7).replace(/([A-Z])/g, ' $1').toLowerCase();
  }
  return stat.replace(/([A-Z])/g, ' $1').toLowerCase();
}

const CONDITION_WORDS = {
  perStack: 'per charge or stack', perIntensity: 'per Intensity', perOverloadedIntensity: 'per Overloaded Intensity', impale: 'when you impale', perEnduranceCharge: 'per endurance charge', perFrenzyCharge: 'per frenzy charge', perPowerCharge: 'per power charge', perTotem: 'per totem', perMine: 'per mine near the enemy', perPriorMine: 'per earlier mine in the detonation', fortificationAbove20: 'per Fortification above 20',
  recentKill: 'after a recent kill', onKill: 'on kill', recentCrit: 'after a recent crit',
  accuracyAboveLife: 'while accuracy is higher than maximum life',
  onCrit: 'on critical strikes', nonCrit: 'with non-critical strikes', lowLife: 'on low life', fullLife: 'on full life', leeching: 'while leeching', shattered: 'after shattering an enemy',
  flask: 'during a flask', rareOrUnique: 'against rare and unique enemies', enemyShocked: 'against shocked enemies',
  enemyChilled: 'against chilled enemies', enemyIgnited: 'against ignited enemies', arcaneSurge: 'with Arcane Surge',
  enemyBlinded: 'against blinded enemies', movingLingering: 'after moving', noFlask: 'with no flask up',
  totem: 'with a totem out', channel: 'while channelling', nearby: 'near enemies', periodic: 'some of the time',
  frenzyCharges: 'per frenzy charge', powerCharges: 'per power charge', enduranceCharges: 'per endurance charge',
  other: 'under a condition', stunnedRecently: 'after being stunned', bloodStance: 'in Blood Stance', sandStance: 'in Sand Stance', armourEnergyShieldGear: 'with armour and energy shield on helmet, gloves and boots',
};

function describeCondition(condition) {
  if (condition.startsWith(AFFECTED_BY)) {
    return 'while affected by ' + condition.slice(AFFECTED_BY.length);
  }
  return CONDITION_WORDS[condition] || condition.replace(/([A-Z])/g, ' $1').toLowerCase();
}

const FLAG_WORDS = {
  suppressLucky: 'spell suppression chance is lucky', blockLucky: 'block chance is lucky', blockUnlucky: 'block chance is unlucky',
  spellBlockUnlucky: 'spell block chance is unlucky', extremeLuck: 'lucky and unlucky take the best or worst of three rolls',
  unexcitingLuck: 'lucky and unlucky take the middle of three rolls instead',
  elementalOverload: 'big elemental damage boost after any crit, but crits do no extra damage',
  noCritDamage: 'critical strikes deal no extra damage', neverCrit: 'never crits', neverMiss: 'attacks never miss',
  chaosInoculation: 'immune to chaos damage, life fixed at 1', mindOverMatter: 'part of the damage taken comes from mana',
  pureElement: 'only one element can deal damage', noSelfDamage: 'you deal no damage yourself; totems and minions do',
  battlemage: 'weapon damage adds to spells', scalesWithMana: 'damage grows with maximum mana',
  lifeCappedAtLowLife: 'life stays at low life (Petrified Blood)', lowerHalfLifeProtected: 'hits below half life lose less at once',
  transfigurationOfMind: 'increased maximum mana also raises damage', transfigurationOfBody: 'increased maximum life also raises attack damage',
  extraTotem: 'places two totems at once', mirageArcher: 'summons a Mirage Archer that uses the skill', bloodMagic: 'skills cost life instead of mana', skillGainsLifeCost: 'skills cost life as well as mana', eldritchBattery: 'energy shield pays for mana costs',
  ghostReaver: 'leech energy shield instead of life', zealotsOath: 'life regeneration goes to energy shield',
  ironReflexes: 'evasion becomes armour', acrobatics: 'spell dodge instead of suppression', vaalPact: 'faster leech, no other life recovery',
  crimsonDance: 'bleeds stack up to 8 times', perfectAgony: 'ailments use the crit multiplier',
};

// What a Lucky line rolls, in words.
const LUCKY_WORDS = { critChance: 'critical strike chance', damage: 'damage with hits', critDamage: 'damage with critical strikes' };

function describeFlag(flag) {
  return FLAG_WORDS[flag] || flag.replace(/([A-Z])/g, ' $1').toLowerCase();
}

// ---------- poe.ninja as the reviewer ----------
// The bands a generated build falls in, by how many characters play its ascendancy and main skill.
export const PLAYER_BANDS = [
  { id: 'untested', label: 'Nobody plays it', max: 0 },
  { id: 'experimental', label: 'A handful try it', max: 9 },
  { id: 'niche', label: 'Working niche', max: 200 },
  { id: 'established', label: 'Established', max: 1000 },
  { id: 'meta', label: 'Meta', max: Infinity },
];

export function bandOf(players) {
  for (const band of PLAYER_BANDS) {
    if (players <= band.max) {
      return band;
    }
  }
  return PLAYER_BANDS[PLAYER_BANDS.length - 1];
}

export function verifyBuild(ascendancyName, skillName, populations) {
  const players = populations?.[ascendancyName]?.[skillName] ?? 0;
  return { players, band: bandOf(players) };
}

// ---------- for the revisit panel (public/buildrevisit.js) ----------
// The gear solver's hooks for a score function (the power score when none is given).
export function gearEngineFor(scoreOf = powerScore) {
  return gearEngine(scoreOf);
}

// Whether a unique can join the build as it stands: its slot has room, the hands allow it, the weapon fits.
export function canAddUnique(build, unique) {
  return uniqueAllowed(build, unique);
}

// Whether this unique can't be swapped out: it gives the build its main skill (Soulwrest), or the build planner was told
// to include it.
export function grantsMainSkill(build, unique) {
  return isKeptUnique(build, unique);
}

// The Divines a unique poe.ninja doesn't list is counted at, wherever a price is needed.
export const UNPRICED_UNIQUE_DIVINES = UNPRICED_DIVINES;

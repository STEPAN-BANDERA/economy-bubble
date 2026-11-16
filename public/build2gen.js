// The Build maker (PoE 2)'s engine: what a Path of Exile 2 build deals and survives, worked out from its pieces, and the
// planner that picks the pieces. Pure functions over public/data/builds/mechanics-poe2.json, tree-poe2.json and
// public/data/craft/gear-poe2.json (scripts/build_poe2_builds.py), run in a Web Worker and in Node.
//
// It is separate from PoE 1's engine (buildgen.js) because the rules differ: conversion happens before every damage
// modifier, a critical hit is a bonus on top of the hit, poison doesn't stack by itself, buffs cost Spirit, a skill
// can't hold two supports of one category. What the games share is shared: the tree planner (buildtree.js), the support
// type rules (buildgen.js) and the tree's drawing (buildtreeview.js).
//
// Nothing here knows prices or what is popular. Text the reader couldn't read whole counts for nothing, and a piece
// whose text hides something is never picked by itself. Formulas are poe2wiki.net's; docs/build-maker-poe2.md lists
// them with their pages and says what is left out.

import { DAMAGE_TYPES, DAMAGE_TYPE_GROUPS, ITEM_CLASSES_POE2, CHARGE_KINDS_POE2 } from './definitions.js';
import { prepareTree, planTree, mergeEffects } from './buildtree.js';
import { supportFits, supportMatchesTypes, typesWithSupports } from './buildgen.js';
import { supplyOf, spendAll, shareWithOneToSpend, rageOf } from './build2resources.js';

// ---------- the rules, in numbers ----------
const LIFE_AT_LEVEL_1 = 28;
const LIFE_PER_LEVEL = 12;
const LIFE_PER_STRENGTH = 2;
const MANA_AT_LEVEL_1 = 34;
const MANA_PER_LEVEL = 4;
const MANA_PER_INTELLIGENCE = 2;
const ACCURACY_PER_LEVEL = 6;
const ACCURACY_PER_DEXTERITY = 6;
const LOW_MANA = 0.35;
const LOW_LIFE = 0.35; // Low Life is 35% of maximum life or less (poe2wiki.net/wiki/Low_Life)
const MANA_REGENERATION = 4; // percent of maximum mana a second
const ENERGY_SHIELD_RECHARGE = 12.5; // percent of maximum a second, once it starts
const QUEST_SPIRIT = 100;
const ENDGAME_RESISTANCE_PENALTY = -60; // elemental only
const BASE_MAX_RESISTANCE = 75;
const HARD_MAX_RESISTANCE = 90;
const BASE_MAX_BLOCK = 50;
const MAX_DAMAGE_REDUCTION = 90;
const BASE_CRIT_BONUS = 100;
const DEFLECTED_SHARE = 40; // percent of a deflected hit prevented
const POISON = { share: 20, seconds: 4 };
// An aggravated bleed deals as much again. A moving target's does too, but a boss isn't counted on to move (poe2wiki.net/wiki/Bleeding).
const BLEED = { share: 30, seconds: 8 };
// The most one kind of damage over time is counted for: the game keeps it as damage a minute in 31 bits. In PoE 2 a player's test found an
// ignite above it to deal nothing at all, so a build near it gets a warning (docs/build-maker-poe2.md, "Bleeding").
const MOST_DAMAGE_OVER_TIME = (2 ** 31 - 1) / 60;
const NEAR_THE_CAP = 0.8;
const BLEED_SOURCES = new Set(['bleedByElemental', 'bleedByFire', 'bleedByCold']);
const SHORT_BLEED = { ...BLEED, seconds: 1 }; // Crimson Assault
// Ignite: only the strongest one deals damage. Its chance is the Flammability on the boss: each hit adds 20% for as much fire
// damage as the ailment threshold, for 8 seconds (poe2wiki.net/wiki/Ignite and /wiki/Flammability).
const IGNITE = { share: 20, seconds: 5 };
const FLAMMABILITY = { chance: 20, seconds: 8 };
// Chill: a hit's cold damage as a share of the ailment threshold is its slow, and one under 30% is dropped (poe2wiki.net/wiki/Chill).
const CHILL = { least: 0.3, seconds: 8 };
// Armour broken to nothing stays so for 15 seconds, and hits deal 25% more physical damage (poe2wiki.net/wiki/Fully_Broken_Armour).
const BROKEN_ARMOUR = { seconds: 15, more: 25 };
const BLIND = { seconds: 4, less: 20 }; // of the boss's accuracy and evasion
const MAIM = { seconds: 4, less: 15 }; // of its evasion
const WITHER = { seconds: 4, each: 5, most: 10 }; // percent more damage over time for each stack
const WITHER_BUILDS_UP = 0.9; // the first seconds of the fight have fewer stacks
export const SUPPORT_SOCKETS = 5;

// ---------- what the plans assume ----------
// The boss the damage is worked out against. The game files don't say what a pinnacle boss resists; these are the same
// figures PoE 1's plans use, so they rank builds rather than predict a kill time.
export const BOSS = { elemental: 50, chaos: 30 };
// Curses and exposure do half as much to a unique enemy (poe2wiki.net/wiki/Curse and /wiki/Exposure).
const DEBUFF_SHARE_ON_BOSS = 0.5;
const EXPOSURE = 30; // off every elemental resistance, where the text gives no other number
const EXPOSURE_SECONDS = 8;
// Shock: 25% chance for a hit as large as the ailment threshold, 20% more damage taken for 8 seconds, 100% at the most
// (poe2wiki.net/wiki/Shock). That page counts the damage after resistances, the Ailment page before them: after is the lower.
const SHOCK = { chance: 25, magnitude: 20, highest: 100, seconds: 8 };
// A curse lands this long after it is cast, so the fight's first seconds go without it.
const CURSE_DELAY = 1.5;
// An aura around you (a curse through Blasphemy) or around a banner reaches the boss, or you, for this much of the fight: judged.
const IN_AURA_SHARE = 0.75;
// The hit defences are measured with: this many times a level 82 monster's own damage, dealt as each type in turn.
const REFERENCE_HIT_FACTOR = 5;
const HIT_TYPE_WEIGHTS = { physical: 0.35, fire: 0.15, cold: 0.15, lightning: 0.15, chaos: 0.2 };
// Evading, deflecting and blocking fail sometimes, and one failure is what kills: they count for half their average.
const AVOIDANCE_TRUST = 0.5;
// Of a crossbow's shots, the most that can cost no bolt: with all of them free it would never reload.
const MOST_KEPT_BOLTS = 95;
// How often each condition that is the fight's own holds: judged, as no source says. Those the skill or the build's figures
// decide are in skillUptimes and figureUptimes. A condition in none of the three never counts.
const FULL_LIFE_SHARE = 0.3;
const ENEMIES_TO_SURROUND = 5; // within 3 metres (poe2wiki.net/wiki/Surrounded): not in a fight with one, unless something lowers it to that
const CONDITION_UPTIME = {
  rareOrUnique: 1, fullLife: FULL_LIFE_SHARE, notFullLife: 1 - FULL_LIFE_SHARE, notRecentlyHit: 0.4, recentlyHit: 0.4, recentKill: 0, flask: 0.3, lifeFlask: 0.3,
  fullEnergyShield: 0.2, enemyLowLife: 0.3,
  // 45% of the boss's life is an Open Weakness (poe2wiki.net/wiki/Open_Weakness), and 25% more damage leaves it sooner: 0.36 / (0.55 + 0.36) of the time.
  openWeakness: 0.4,
};
// The share of the fight spent walking, with a skill that can be used on the move ("UsableWhileMoving" in the game files).
const MOVING_SHARE = 0.3;
const RECENTLY_SECONDS = 4; // poe2wiki.net/wiki/Recently
const LONG_AGO_SECONDS = 8; // "in the past 8 seconds"
// Energy shield goes before life, so it is there about half the fight; all of it with one point of life.
const ENERGY_SHIELD_SHARE = 0.5;

// "Any attribute" passives most trees pick up on the way, for the first pass, which has no tree yet.
const EXPECTED_TREE_ATTRIBUTES = 100;
// The score's price for a rule of thumb broken: each attribute point short of a requirement, each point of elemental
// resistance short of its maximum.
const REQUIREMENT_SCALE = 40;
const RESISTANCE_SHORTAGE_FACTOR = 0.995;
// The boss fight the mana pool and the flask's charges must last for. Nothing dies in it, so the flask gets no charges back.
// An estimate, and meant as the longest a sound build takes: one that needs more lacks damage, so nothing that builds up over a
// long fight (Attrition's cull needs 31 seconds) is counted either.
export const FIGHT_SECONDS = 30;
const BOSS_POWER = 20; // every unique monster's (poe2wiki.net/wiki/Power)
// Leech: the strongest one alone recovers, for a second, and a hit counts up to this much damage (poe2wiki.net/wiki/Leech).
// Judged: minions walk to the boss, dodge nothing and are gone for seconds when they die; totems stay where they were put when the
// boss moves on. This much of the fight they attack.
const PROXY_UPTIME = 0.75;
const LEECH_HIT_LIMIT = 40000;
// "Damage from Hits is taken from your nearest Totem's Life before you": it stands within reach, and alive, half the time (judged).
const PROXY_TAKES_IT = 0.5;

const ELEMENTS = DAMAGE_TYPE_GROUPS.elemental;
const TYPE_COUNT = DAMAGE_TYPES.length;
const PHYSICAL = DAMAGE_TYPES.indexOf('physical');
const CHAOS = DAMAGE_TYPES.indexOf('chaos');
const FIRE = DAMAGE_TYPES.indexOf('fire');
const COLD = DAMAGE_TYPES.indexOf('cold');
const LIGHTNING = DAMAGE_TYPES.indexOf('lightning');

// ---------- the sheet: every number a piece can change ----------
// A build's figures live in one array of numbers, so trying a piece is a copy and a few additions. "sum" fields add up,
// "product" fields multiply. Fields marked per type have one place for each damage type.
const FIELDS = [];
const SLOT = {};

// "Gain 20% of Fire Damage as Extra Cold Damage" and conversion have a row for each type they take from.
const EXTRA_FROM = DAMAGE_TYPES.map(type => 'extraFrom ' + type);
const CONVERT_FROM = DAMAGE_TYPES.map(type => 'convertFrom ' + type);

// "Increased Evasion Rating from Equipped Body Armour": a place for each defence of each worn piece.
const WORN_PIECES = ['body', 'helmet', 'gloves', 'boots'];
const WORN_DEFENCES = { armour: 'Armour', evasion: 'Evasion', energyShield: 'EnergyShield' };

// Endurance, Frenzy and Power Charges and the three Infusions: each has a place for every one of these.
const CHARGE_KINDS = Object.keys(CHARGE_KINDS_POE2);
const INFUSIONS = CHARGE_KINDS.filter(kind => CHARGE_KINDS_POE2[kind].infusion);
const PLAIN_CHARGES = CHARGE_KINDS.filter(kind => !CHARGE_KINDS_POE2[kind].infusion);
const CHARGE_STATS = ['chargeMaximum', 'chargeExtra', 'chargeOnCrit', 'chargeOnHit', 'chargeKept', 'chargeDoubled', 'chargeSpentByUse', 'chargeNotGained',
  'chargeNotSpent', 'chargeCountedMore', 'chargePerSecond'];

function chargeField(stat, kind) {
  return stat + ' ' + kind;
}

function wornDefenceField(stat, piece) {
  return stat + ' from ' + piece;
}

function addField(name, isProduct, perType) {
  SLOT[name] = FIELDS.length;
  const places = perType ? TYPE_COUNT : 1;
  for (let place = 0; place < places; place += 1) {
    FIELDS.push(isProduct);
  }
}

for (const name of ['incDamage', 'addedDamage', 'extraOfAll', 'convertAll', ...EXTRA_FROM, ...CONVERT_FROM,
  'penetration', 'resistance', 'resistanceGone', 'maxResistance', 'armourApplies', 'breakOfDamage', 'brokenTakes']) {
  addField(name, false, true);
}
addField('moreDamage', true, true);
addField('moreTaken', true, true); // damage you take
addField('manaBeforeLife', false, true);
addField('thrownShare', false, true); // damage added from the thrown weapon
addField('recoup', false, true);
// "15% of Physical Damage taken as Fire": a field for each type it becomes, with a place for each type it was.
for (const type of DAMAGE_TYPES) {
  addField('takenAs ' + type, false, true);
}
for (const name of ['incSpeed', 'incCritChance', 'flatCritChance', 'incCritBonus', 'flatCritBonus', 'gemLevel', 'poisonChance', 'bleedChance',
  'incPoison', 'incBleed', 'incIgnite', 'incCritPoison', 'incCritBleed', 'incCritIgnite', 'critBonusSet', 'noCritReroll', 'poisonStacks', 'poisonSpeed', 'bleedSpeed', 'igniteSpeed', 'incPoisonDuration', 'incBleedDuration', 'incIgniteDuration',
  'flammability', 'noIgnite', 'noChill', 'igniteByCold', 'igniteByChaos', 'noDamageOverTime', 'breakArmour', 'breakAmount', 'breakDuration', 'brokenEffect', 'noBreak',
  'blindChance', 'blindEffect', 'maimChance', 'witherChance', 'witherStacks', 'witherMagnitude', 'witherChaosHits', 'elementalRemoved', 'chaosRemoved', 'alwaysHits', 'incCooldown', 'incArea',
  'flatLife', 'incLife', 'flatEnergyShield', 'incEnergyShield', 'flatMana', 'incMana', 'flatArmour', 'incArmour', 'flatEvasion', 'incEvasion',
  'flatAccuracy', 'incAccuracy', 'strength', 'dexterity', 'intelligence', 'anyAttribute', 'incStrength', 'incDexterity', 'incIntelligence',
  'flatBlock', 'incBlock', 'maxBlock', 'deflectionOfEvasion', 'deflectionOfArmour', 'incDeflection', 'deflectedDamage', 'physicalReduction',
  'evasionToElemental', 'flatRegen', 'percentRegen', 'incRegen', 'incManaRegen', 'flatSpirit', 'incSpirit', 'sceptreSpirit', 'incSceptreSpirit', 'spiritEfficiency', 'minionEfficiency', 'companionEfficiency', 'companions', 'companionLife', 'incCompanionLife', 'companionBeforeLife', 'companionDamage', 'companionDamageToYou', 'totems', 'incEnergy', 'moveSpeed',
  'spellBaseCrit', 'blockedTaken', 'excessHitToCrit', 'doublePoisons', 'critIgnoresElemental', 'incCost', 'costEfficiency',
  'noCrit', 'inevitableCrits', 'lifeToEnergyShield', 'manaToEnergyShield', 'lifeConvertedToEnergyShield', 'lifeIsOne', 'chaosImmune', 'evasionToArmour', 'onlyFire', 'energyShieldToMana', 'reloadSpeed', 'finalBoltBleeds', 'bleedByElemental', 'bleedByFire', 'bleedByCold', 'aggravatedBleeding', 'aggravateChance', 'aggravateOnCrit', 'shortBleeding', 'bolts', 'incBolts', 'keptBolts', 'instantReload', 'energyShieldAsArmour', 'evasionAsArmour',
  'fireResistanceToOthers', 'fireMaximumToOthers', 'doubleInherent', 'halfStrengthLife', 'doubleChaosResistance', 'evadeUnlucky', 'deflectLucky', 'noRecharge', 'lifeRecharges', 'defendArmour',
  'evadeLimit', 'reductionLimit', 'lifeReserved', 'lifeLeech', 'manaLeech', 'incLifeLeech', 'incManaLeech', 'lifeLeechElemental', 'leechChaos',
  'incFlaskMana', 'incFlaskLife', 'lifeFlaskCharges', 'manaFlaskCharges', 'incManaFlaskUse', 'incLifeFlaskUse', 'lifeFlaskRate', 'manaFlaskRate', 'noFlaskLife', 'onlyRegeneratedMana',
  // Prices of uniques: what they take away or make a use cost.
  'noElemental', 'noEvasion', 'noBlock', 'noLifeRegen', 'energyShieldLost', 'castSeconds', 'costOfLife', 'manaCostAsLife', 'igniteIsChaos', 'bleedIsFire', 'ringBonus', 'ring2Bonus',
  'shieldOfStrength', 'noInherentIntelligence', 'blockMaximumToResistances', 'armourOfFire', 'shieldOfCold', 'evasionOfLightning', 'armourToEvasion', 'swappedAilments',
  'incShockChance', 'incShockMagnitude', 'incShockDuration', 'noShock', 'noBleed', 'shockByAllDamage', 'twoShocks', 'enemyTakes', 'incExposure', 'exposureAdded', 'exposure',
  'exposureOnShock', 'incCurse', 'extraCurse', 'curseActivation', 'curseDelayTimes', 'noCurseDelay',
  'bannerGlory', 'bannerGloryPerSecond', 'bannerMagnitude', 'bannerDuration',
  // Gear rules: what a worn item gives, changed (withGearRules). 'gearRules' counts them, so most builds skip that step.
  'gearRules', 'shieldDefences', 'focusEnergyShield', 'bodyArmourMore', 'smallPiecesEvasion', 'bodyEvasion', 'lifeOfBodyEnergyShield', 'jewelleryBonus',
  'moreFissures', 'fissureLimit', 'fissureAftershocks', 'warcryFissures', 'comboExtra', 'finalTwice', 'finalBoosted', 'projectiles', 'trapRearm', 'extraTraps', 'bladeLimit', 'jaggedDuration', 'detonationTime', 'otherStrikesSpeed',
  'grantsForge', 'grantsTempest', 'grantsConduit', 'conduitArcs', 'strikeEchoes', 'grantsBlackguardBlades', 'deflectsFirst', 'bloodSoaked',
  'shieldBaseBlock', 'normalBody', 'grantsFireSpellOnHit', 'ignitesNearby', 'noCritDamage',
  // Aftershocks, Ancestral Boosts and Warcries (someAttacks).
  'aftershock', 'boostsPerSecond', 'boostedShare', 'doubleBoost', 'warcryExtra', 'warcrySpeed', 'warcryCooldown', 'warcryPower', 'warcryNoCooldown', 'allEmpowered',
  'noWarcries',
  // Charges, Infusions and Rage (resourcesOf).
  'valourRegeneration', 'darknessRegeneration', 'darknessSpent', 'darknessEffect',
  // Ascendancy rules (withOwnRules, and where each figure is worked out). 'ownRules' counts the first kind.
  'ownRules', 'bondedAugments', 'runeTattoos', 'gainsJade', 'unholyMight', 'incUnholyMight', 'attributePassivesChange', 'noGearSpirit', 'ringSlot', 'jewelSlot', 'revealsWeakness', 'luckyPhysical', 'fewerToSurround', 'purpleFlames', 'sealCastTimes', 'remnantEffect', 'costsLifeInstead', 'physicalPerLifeCost',
  'weaponAccuracyAsDamage', 'manaLost', 'manaRegenOfLife', 'noManaRegen', 'costOfMana', 'manaSpent', 'costsLifeToo', 'shieldBypass', 'endlessCurses', 'totalCrit', 'echoChance',
  'repeatChance', 'hitDamageAgain', 'timeTaken', 'defenceWard', 'wardTakesAll', 'grantsElementalExpression', 'grantsElementalStorm', 'demonForm', 'endlessDemonflame', 'grantsHollowResonance',
  'incRecharge', 'rechargeStart', 'rechargeDelay', 'recoupSpeed', 'lifeOnHit', 'manaBeforeLifeWhenHigher', 'runicWard', 'incRunicWard', 'lifeToRunicWard', 'incRunicWardRegen',
  'rageMaximum', 'rageOnHit', 'rageRegeneration', 'rageRegenerationShare', 'rageEffect', 'rageSpent', 'rageNotSpent', 'noRageEffect',
  'frenzyBecomesPower', 'enduranceBecomesFrenzy', 'powerBecomesEndurance', 'lightningBecomesCold', 'coldBecomesFire', 'fireBecomesLightning',
  'anotherInfusion', 'powerFromInfusion', 'chargeRegulation', 'chargesNotSpent', 'infusionsNotSpent',
  ...CHARGE_STATS.flatMap(stat => CHARGE_KINDS.map(kind => chargeField(stat, kind)))]) {
  addField(name, false, false);
}
for (const piece of WORN_PIECES) {
  for (const stat of Object.keys(WORN_DEFENCES)) {
    addField(wornDefenceField(stat, piece), false, false);
  }
}
for (const name of ['moreSpeed', 'moreCompanionLife', 'moreCritChance', 'moreCritBonus', 'morePoison', 'moreBleed', 'moreIgnite', 'moreLife', 'moreEnergyShield', 'moreMana',
  'moreArmour', 'moreEvasion', 'moreAccuracy', 'moreSpirit', 'moreManaRegen', 'moreCost', 'morePoisonDuration', 'moreBleedDuration', 'moreIgniteDuration', 'moreFlammability', 'moreBreak', 'moreAttributes',
  'moreReservation', 'moreDarknessEffect', 'moreLifeLeech', 'moreShockChance', 'moreShockMagnitude', 'moreRageMaximum', 'moreEnergy', 'moreReload', 'maximumPhysical', 'moreRecharge', 'moreWorstTaken', 'moreDetonationTime', 'moreDetonationDamage']) {
  addField(name, true, false);
}

function emptySheet() {
  const sheet = new Float64Array(FIELDS.length);
  for (let place = 0; place < FIELDS.length; place += 1) {
    sheet[place] = FIELDS[place] ? 1 : 0;
  }
  sheet.late = [];
  return sheet;
}

// A sheet's late effects are those that hang on charges or Rage: how much of the fight they hold is known only once the rest
// of the sheet is (withLateEffects).
function copyOfSheet(sheet) {
  const copy = sheet.slice();
  copy.late = sheet.late.slice();
  return copy;
}

function change(sheet, place, value) {
  if (FIELDS[place]) {
    sheet[place] *= Math.max(0, 1 + value / 100);
    return;
  }
  sheet[place] += value;
}

// ---------- which effects reach the skill ----------
const HIT_TYPE_WORDS = new Set([...DAMAGE_TYPES, 'elemental']);
// Words in a line that hold for every plan here: hits against one enemy.
const ALWAYS_TRUE_TAGS = new Set(['hit']);

// What the lines are compared with: the skill's tags, its weapon's and the hands it takes.
export function contextOf(skill, weaponClass, offhandClass, addedTags = []) {
  const tags = new Set([...skill.tags, ...addedTags]);
  const weapon = ITEM_CLASSES_POE2[weaponClass];
  if (weapon) {
    tags.add(weapon.tag);
    tags.add(weapon.hands === 2 ? 'twoHand' : 'oneHand');
    if (skill.tags.includes('melee')) {
      tags.add('meleeWeapon');
    }
  }
  if (skill.form) {
    tags.add(skill.form); // "Bear Skills"
  }
  for (const attribute of Object.keys(skill.requires || {})) {
    tags.add('requires ' + attribute); // "Skills with a Strength requirement"
  }
  if (!tags.has('channel')) {
    tags.add('nonChannelling');
  }
  if (offhandClass) {
    if (ITEM_CLASSES_POE2[offhandClass].attack) { // two-handers too, with Giant's Blood
      tags.add('dualWield');
    }
    tags.add(ITEM_CLASSES_POE2[offhandClass].tag);
  }
  return { tags, uptimes: skillUptimes(skill, weaponClass), amounts: {}, noBonusFor: skill.noBonusFor || [], ofMinions: Boolean(skill.minion), ofCompanions: Boolean(skill.pack) };
}

// The conditions the skill and the weapon decide.
// Minions and totems deal the damage in the character's place.
function actsByProxy(skill) {
  return Boolean(skill.minion || skill.totem);
}

const CHAMPION_SECONDS = 8; // Champion of Sarn and of Theopolis, each time their stance is entered

function skillUptimes(skill, weaponClass) {
  const types = new Set(skill.types || []);
  if (actsByProxy(skill)) {
    // The character itself neither attacks nor casts, a curse aside. A line "per Totem" counts for the one every build can have.
    return { stationary: 1 - MOVING_SHARE, totem: skill.totem ? 1 : 0, perTotem: skill.totem ? 1 : 0, martialWeapon: ITEM_CLASSES_POE2[weaponClass]?.attack ? 1 : 0 };
  }
  return {
    channel: skill.tags.includes('channel') ? 1 : 0,
    shapeshifted: types.has('Shapeshift') ? 1 : 0,
    recentAttack: skill.attack ? 1 : 0,
    recentSpell: skill.attack ? 0 : 1,
    moving: types.has('UsableWhileMoving') ? MOVING_SHARE : 0,
    stationary: 1 - MOVING_SHARE,
    martialWeapon: ITEM_CLASSES_POE2[weaponClass]?.attack ? 1 : 0,
    enteredBlood: skill.stance ? Math.min(1, CHAMPION_SECONDS / (skill.stance.seconds + skill.stance.enterSeconds)) : 0,
    enteredSand: 0,
  };
}

function typesIn(tags) {
  const types = [];
  for (const tag of tags) {
    if (tag === 'elemental') {
      types.push(...ELEMENTS);
    } else if (DAMAGE_TYPES.includes(tag)) {
      types.push(tag);
    }
  }
  return types;
}

// True when the context has every scope the effect names, apart from damage types (which say what it changes).
function scopesHold(effect, context) {
  for (const tag of effect.tags || []) {
    if (!HIT_TYPE_WORDS.has(tag) && !ALWAYS_TRUE_TAGS.has(tag) && !context.tags.has(tag)) {
      return false;
    }
  }
  for (const tag of effect.requires || []) {
    if (!context.tags.has(tag)) {
      return false;
    }
  }
  return true;
}

function typeScopesHold(effect, context) {
  for (const tag of effect.tags || []) {
    if (tag === 'elemental') {
      if (!ELEMENTS.some(element => context.tags.has(element))) {
        return false;
      }
    } else if (DAMAGE_TYPES.includes(tag) && !context.tags.has(tag)) {
      return false;
    }
  }
  return true;
}

function uptimeOf(condition, context) {
  if (!condition) {
    return 1;
  }
  if (condition.startsWith(SCALING)) {
    return scalingSteps(condition, context.amounts);
  }
  return CONDITION_UPTIME[condition] ?? context.uptimes[condition] ?? 0;
}

// Conditions about charges, Infusions and Rage: resourcesOf answers them.
const LATE_CONDITION = /^(?:per:(?:rage|rageHeld|blades|charges \w+):|(?:spent|spentLately|spentRecently|gainedRecently|has|empowered):|empowered$|boosted$|banner$|opening$|jagged$|bladeNear$|fiveBladesNear$|maximumRage$|belowMaximumRage$)/;

function isLate(effect) {
  return Boolean(effect.condition) && LATE_CONDITION.test(effect.condition);
}

function lateUptime(condition, resources) {
  if (condition.startsWith(SCALING)) {
    return scalingSteps(condition, resources.amounts);
  }
  return resources.shares[condition] ?? 0;
}

// A line that grows with something the build has ("per:life:100" is "per 100 maximum Life", "per:dex:20:12" has a cap at 12
// steps): the whole steps the build has of it. scripts/mechanics_poe2.py (SCALING_AMOUNTS) gives the names.
const SCALING = 'per:';

function scalingSteps(condition, amounts) {
  const [, name, step, most] = condition.split(':');
  const steps = Math.max(0, Math.floor((amounts[name] ?? 0) / Number(step)));
  return most ? Math.min(steps, Number(most)) : steps;
}

// ---------- effects onto the sheet ----------
const PLAIN_INCREASED = {
  critChance: 'incCritChance', critBonus: 'incCritBonus', critMulti: 'incCritBonus', cooldown: 'incCooldown', area: 'incArea', life: 'incLife',
  energyShield: 'incEnergyShield', mana: 'incMana', armour: 'incArmour', evasion: 'incEvasion', accuracy: 'incAccuracy', block: 'incBlock',
  deflection: 'incDeflection', lifeRegen: 'incRegen', manaRegen: 'incManaRegen', spirit: 'incSpirit', sceptreSpirit: 'incSceptreSpirit', spiritEfficiency: 'spiritEfficiency', companionEfficiency: 'companionEfficiency', companionLife: 'incCompanionLife',
  esRecharge: 'incRecharge', esRechargeStart: 'rechargeStart', recoupSpeed: 'recoupSpeed', runicWard: 'incRunicWard', runicWardRegen: 'incRunicWardRegen',
  movementSpeed: 'moveSpeed', cost: 'incCost', costEfficiency: 'costEfficiency', strength: 'incStrength', dexterity: 'incDexterity', intelligence: 'incIntelligence',
  leech: 'incLifeLeech', manaLeech: 'incManaLeech', flaskMana: 'incFlaskMana', flaskLife: 'incFlaskLife', manaFlaskChargesUsed: 'incManaFlaskUse', lifeFlaskChargesUsed: 'incLifeFlaskUse', flaskLifeRate: 'lifeFlaskRate', flaskManaRate: 'manaFlaskRate',
  reloadSpeed: 'reloadSpeed', bolts: 'incBolts', shieldDefences: 'shieldDefences', focusEnergyShield: 'focusEnergyShield',
  enemyTakes: 'enemyTakes', shockChance: 'incShockChance', shockMagnitude: 'incShockMagnitude', shockDuration: 'incShockDuration', elementalAilmentDuration: 'incShockDuration',
  energy: 'incEnergy', exposureEffect: 'incExposure', 'effect:exposure': 'incExposure', curseMagnitude: 'incCurse', remnantEffect: 'remnantEffect', rageEffect: 'rageEffect',
  warcrySpeed: 'warcrySpeed', warcryCooldown: 'warcryCooldown', warcryPower: 'warcryPower',
  darknessEffect: 'darknessEffect', unholyMight: 'incUnholyMight',
  curseActivation: 'curseActivation', bannerGlory: 'bannerGlory', bannerMagnitude: 'bannerMagnitude', bannerDuration: 'bannerDuration',
  jaggedDuration: 'jaggedDuration', detonationTime: 'detonationTime',
  flammability: 'flammability', breakAmount: 'breakAmount', breakDuration: 'breakDuration', brokenEffect: 'brokenEffect', blindEffect: 'blindEffect', witherMagnitude: 'witherMagnitude',
};
const PLAIN_MORE = {
  detonationTime: 'moreDetonationTime', detonationDamage: 'moreDetonationDamage',
  companionLife: 'moreCompanionLife',
  critChance: 'moreCritChance', critBonus: 'moreCritBonus', life: 'moreLife', energyShield: 'moreEnergyShield', mana: 'moreMana',
  armour: 'moreArmour', evasion: 'moreEvasion', accuracy: 'moreAccuracy', spirit: 'moreSpirit', flammability: 'moreFlammability', breakAmount: 'moreBreak',
  esRecharge: 'moreRecharge', darknessEffect: 'moreDarknessEffect', manaRegen: 'moreManaRegen', cost: 'moreCost', poisonDuration: 'morePoisonDuration', attributes: 'moreAttributes', reservation: 'moreReservation',
  worstTaken: 'moreWorstTaken', maximumPhysical: 'maximumPhysical', leech: 'moreLifeLeech', shockChance: 'moreShockChance', shockMagnitude: 'moreShockMagnitude', rageMaximum: 'moreRageMaximum', energy: 'moreEnergy', reloadSpeed: 'moreReload',
};
const PLAIN_FLAT = {
  companions: 'companions', companionLife: 'companionLife', companionBeforeLife: 'companionBeforeLife',
  critChance: 'flatCritChance', baseCrit: 'flatCritChance', critBonus: 'flatCritBonus', life: 'flatLife', energyShield: 'flatEnergyShield',
  mana: 'flatMana', armour: 'flatArmour', evasion: 'flatEvasion', accuracy: 'flatAccuracy', strength: 'strength', dexterity: 'dexterity',
  intelligence: 'intelligence', anyAttribute: 'anyAttribute', block: 'flatBlock', maxBlock: 'maxBlock', spirit: 'flatSpirit', sceptreSpirit: 'sceptreSpirit',
  deflectionOfEvasion: 'deflectionOfEvasion', deflectionOfArmour: 'deflectionOfArmour', deflectedDamage: 'deflectedDamage',
  physicalReduction: 'physicalReduction', evasionToElemental: 'evasionToElemental', lifeRegenFlat: 'flatRegen', lifeRegenPercent: 'percentRegen',
  poisonStacks: 'poisonStacks', spellBaseCrit: 'spellBaseCrit', blockedTaken: 'blockedTaken', excessHitToCrit: 'excessHitToCrit',
  leechPhysical: 'lifeLeech', manaLeechPhysical: 'manaLeech', manaFlaskCharges: 'manaFlaskCharges', lifeFlaskCharges: 'lifeFlaskCharges',
  energyShieldAsArmour: 'energyShieldAsArmour', fireResistanceToOthers: 'fireResistanceToOthers', defendArmour: 'defendArmour', evadeLimit: 'evadeLimit',
  reductionLimit: 'reductionLimit', lifeReservedByItem: 'lifeReserved', bodyArmourMore: 'bodyArmourMore', smallPiecesEvasion: 'smallPiecesEvasion',
  bodyEvasion: 'bodyEvasion', lifeOfBodyEnergyShield: 'lifeOfBodyEnergyShield', jewelleryBonus: 'jewelleryBonus', ringBonus: 'ringBonus', ring2Bonus: 'ring2Bonus', energyShieldLost: 'energyShieldLost', castSeconds: 'castSeconds',
  shieldOfStrength: 'shieldOfStrength', costOfLife: 'costOfLife', manaCostAsLife: 'manaCostAsLife', shieldBaseBlock: 'shieldBaseBlock',
  bolts: 'bolts', keptBolts: 'keptBolts', instantReload: 'instantReload', aggravateChance: 'aggravateChance', critBonusSet: 'critBonusSet',
  exposureAdded: 'exposureAdded', elementalRemoved: 'elementalRemoved', chaosRemoved: 'chaosRemoved', lifeToEnergyShield: 'lifeToEnergyShield', manaToEnergyShield: 'manaToEnergyShield',
  lifeConvertedToEnergyShield: 'lifeConvertedToEnergyShield',
  rageMaximum: 'rageMaximum', rageOnHit: 'rageOnHit', rageRegeneration: 'rageRegeneration', rageRegenerationShare: 'rageRegenerationShare',
  rageSpent: 'rageSpent', rageNotSpent: 'rageNotSpent',
  valourRegeneration: 'valourRegeneration', darknessRegeneration: 'darknessRegeneration', darknessSpent: 'darknessSpent', unholyMight: 'unholyMight',
  weaponAccuracyAsDamage: 'weaponAccuracyAsDamage', manaLost: 'manaLost', manaRegenOfLife: 'manaRegenOfLife', costOfMana: 'costOfMana', manaSpent: 'manaSpent',
  shieldBypass: 'shieldBypass', totalCrit: 'totalCrit', echoChance: 'echoChance', repeatChance: 'repeatChance', hitDamageAgain: 'hitDamageAgain', timeTaken: 'timeTaken',
  rechargeDelay: 'rechargeDelay', onHitRecovery: 'lifeOnHit', runicWard: 'runicWard', lifeToRunicWard: 'lifeToRunicWard',
  projectiles: 'projectiles', bladeLimit: 'bladeLimit',
  moreFissures: 'moreFissures', fissureLimit: 'fissureLimit', fissureAftershocks: 'fissureAftershocks', comboExtra: 'comboExtra', otherStrikesSpeed: 'otherStrikesSpeed',
  deflectsFirst: 'deflectsFirst', defenceWard: 'defenceWard', fewerToSurround: 'fewerToSurround', purpleFlames: 'purpleFlames', sealCastTimes: 'sealCastTimes', physicalPerLifeCost: 'physicalPerLifeCost',
  trapRearm: 'trapRearm', extraTraps: 'extraTraps',
  aftershock: 'aftershock', boostsPerSecond: 'boostsPerSecond', boostedShare: 'boostedShare', warcryExtra: 'warcryExtra',
  bannerGloryPerSecond: 'bannerGloryPerSecond', curseDelayTimes: 'curseDelayTimes',
  breakArmour: 'breakArmour', blindChance: 'blindChance', maimChance: 'maimChance', witherChance: 'witherChance', witherStacks: 'witherStacks',
};
const FLAGS = { warcryFissures: 'warcryFissures', finalTwice: 'finalTwice', finalBoosted: 'finalBoosted', grantsForge: 'grantsForge', grantsTempest: 'grantsTempest', grantsConduit: 'grantsConduit', conduitArcs: 'conduitArcs', strikeEchoes: 'strikeEchoes',
  grantsBlackguardBlades: 'grantsBlackguardBlades', bloodSoaked: 'bloodSoaked', companionDamageToYou: 'companionDamageToYou', inevitableCrits: 'inevitableCrits', noCrit: 'noCrit', neverCrit: 'noCrit', lifeIsOne: 'lifeIsOne', chaosImmune: 'chaosImmune', evasionToArmour: 'evasionToArmour',
  noElemental: 'noElemental', noEvasion: 'noEvasion', noBlock: 'noBlock', noLifeRegen: 'noLifeRegen', noFlaskLife: 'noFlaskLife', onlyRegeneratedMana: 'onlyRegeneratedMana',
  noInherentIntelligence: 'noInherentIntelligence', blockMaximumToResistances: 'blockMaximumToResistances', armourOfFire: 'armourOfFire', shieldOfCold: 'shieldOfCold',
  evasionOfLightning: 'evasionOfLightning', armourToEvasion: 'armourToEvasion', swappedAilments: 'swappedAilments', igniteIsChaos: 'igniteIsChaos', bleedIsFire: 'bleedIsFire', onlyFire: 'onlyFire', energyShieldToMana: 'energyShieldToMana', doublePoisons: 'doublePoisons', critIgnoresElemental: 'critIgnoresElemental',
  lifeLeechElemental: 'lifeLeechElemental', leechChaos: 'leechChaos', evasionAsArmour: 'evasionAsArmour', fireMaximumToOthers: 'fireMaximumToOthers', doubleInherent: 'doubleInherent', halfStrengthLife: 'halfStrengthLife', evadeUnlucky: 'evadeUnlucky',
  manaBeforeLifeWhenHigher: 'manaBeforeLifeWhenHigher', noEsRecharge: 'noRecharge',
  deflectLucky: 'deflectLucky', noRecharge: 'noRecharge', lifeRecharges: 'lifeRecharges', normalBody: 'normalBody', grantsFireSpellOnHit: 'grantsFireSpellOnHit', ignitesNearby: 'ignitesNearby', noCritDamage: 'noCritDamage',
  doubleBoost: 'doubleBoost', warcryNoCooldown: 'warcryNoCooldown', allEmpowered: 'allEmpowered', noWarcries: 'noWarcries',
  extraCurse: 'extraCurse', noCurseDelay: 'noCurseDelay',
  bondedAugments: 'bondedAugments', runeTattoos: 'runeTattoos', gainsJade: 'gainsJade', attributePassivesChange: 'attributePassivesChange', noGearSpirit: 'noGearSpirit', ringSlot: 'ringSlot', jewelSlot: 'jewelSlot',
  revealsWeakness: 'revealsWeakness', luckyPhysical: 'luckyPhysical', noManaRegen: 'noManaRegen', costsLifeToo: 'costsLifeToo', costsLifeInstead: 'costsLifeInstead', endlessCurses: 'endlessCurses',
  wardTakesAll: 'wardTakesAll', grantsElementalExpression: 'grantsElementalExpression', grantsElementalStorm: 'grantsElementalStorm', demonForm: 'demonForm', endlessDemonflame: 'endlessDemonflame', grantsHollowResonance: 'grantsHollowResonance',
  noCritReroll: 'noCritReroll', finalBoltBleeds: 'finalBoltBleeds', bleedByElemental: 'bleedByElemental', bleedByFire: 'bleedByFire', bleedByCold: 'bleedByCold',
  aggravatedBleeding: 'aggravatedBleeding', aggravateOnCrit: 'aggravateOnCrit', shortBleeding: 'shortBleeding',
  noIgnite: 'noIgnite', noChill: 'noChill', igniteByCold: 'igniteByCold', igniteByChaos: 'igniteByChaos', noDamageOverTime: 'noDamageOverTime', noBreak: 'noBreak', witherChaosHits: 'witherChaosHits',
  doubleChaosResistance: 'doubleChaosResistance', noShock: 'noShock', alwaysHits: 'alwaysHits', noBleed: 'noBleed', shockByAllDamage: 'shockByAllDamage', twoShocks: 'twoShocks', exposure: 'exposure', exposureOnShock: 'exposureOnShock',
  noRageEffect: 'noRageEffect', frenzyBecomesPower: 'frenzyBecomesPower', enduranceBecomesFrenzy: 'enduranceBecomesFrenzy', powerBecomesEndurance: 'powerBecomesEndurance',
  lightningBecomesCold: 'lightningBecomesCold', coldBecomesFire: 'coldBecomesFire', fireBecomesLightning: 'fireBecomesLightning', anotherInfusion: 'anotherInfusion',
  powerFromInfusion: 'powerFromInfusion', chargeRegulation: 'chargeRegulation', chargesNotSpent: 'chargesNotSpent', infusionsNotSpent: 'infusionsNotSpent' };
const GEAR_RULES = new Set(['shieldDefences', 'focusEnergyShield', 'bodyArmourMore', 'smallPiecesEvasion', 'bodyEvasion', 'lifeOfBodyEnergyShield',
  'jewelleryBonus', 'ringBonus', 'ring2Bonus', 'shieldBaseBlock', 'normalBody', 'slotDefence', 'noGearSpirit']);
const OWN_RULES = new Set(['companionDamageToYou', 'maximumPhysical', 'valourRegeneration', 'gainsJade', 'unholyMight', 'attributePassivesChange', 'bondedAugments', 'runeTattoos']);

// The places an effect changes and by how much: [[place, value]], empty when it does nothing for this skill.
function changesOf(effect, context) {
  if (isLate(effect)) {
    return [];
  }
  return changesFor(effect, context, () => uptimeOf(effect.condition, context));
}

// Minions get nothing from the character's own damage, speed or critical hits, only from lines about minions and from the supports
// of their gem (poe2wiki.net/wiki/Minion). These are the stats that go by whose they are; the rest stays the character's.
const OF_THE_ATTACKER = new Set(['damage', 'attackSpeed', 'castSpeed', 'speed', 'critChance', 'critBonus', 'critMulti', 'baseCrit', 'baseCritAttacks',
  'spellBaseCrit', 'accuracy', 'cooldown', 'area', 'ailmentMagnitude', 'damagingAilmentDuration', 'damagingAilmentSpeed', 'flammability', 'noIgnite', 'noChill', 'breakArmour', 'breakOfDamage', 'breakAmount', 'noBreak',
  'blindChance', 'maimChance', 'witherChance', 'poison', 'poisonDuration', 'poisonStacks', 'enemyTakes',
  'critAilmentMagnitude', 'critBonusSet', 'noCritReroll', 'doublePoisons', 'bleed', 'noBleed', 'finalBoltBleeds', 'bleedByElemental', 'bleedByFire', 'bleedByCold', 'aggravatedBleeding', 'aggravateChance', 'aggravateOnCrit', 'shortBleeding', 'ignite', 'shock', 'shockChance', 'shockMagnitude', 'shockDuration', 'elementalAilmentDuration', 'noShock',
  'shockByAllDamage', 'twoShocks', 'exposure', 'exposureOnShock', 'inevitableCrits', 'noCrit', 'neverCrit', 'critIgnoresElemental', 'excessHitToCrit', 'onlyFire', 'noElemental', 'castSeconds', 'igniteIsChaos', 'bleedIsFire', 'swappedAilments',
  'leech', 'manaLeech', 'leechPhysical', 'manaLeechPhysical', 'lifeLeechElemental', 'leechChaos', 'rageOnHit', 'chargeOnHit', 'chargeOnCrit']);

// Whether the effect is for whoever deals the build's damage, or for the character while minions deal it.
function reachesItsOwner(effect, context) {
  if (!context.ofMinions) {
    return !effect.subject || effect.subject === 'self' || effect.subject === 'supported';
  }
  if (effect.stat === 'gemLevel' && (effect.tags || []).some(tag => tag !== 'minion')) {
    return false; // "Level of all Melee Skills": the gem makes minions, only they strike
  }
  const isOfAttacker = OF_THE_ATTACKER.has(effect.stat) || effect.kind === 'penetration';
  if (isOfAttacker) {
    return effect.subject === 'minion' || effect.subject === 'ally' || (effect.subject === 'companion' && context.ofCompanions) || (!effect.subject && (effect.tags || []).includes('minion'));
  }
  return !effect.subject || effect.subject === 'self';
}

// What a companion's lines change for the character: its life takes hits first, and its damage can count for you too (Inspiring Ally).
function changesByCompanion(effect, uptime) {
  if (effect.kind === 'increased' && effect.stat === 'life') {
    return [[SLOT.incCompanionLife, effect.value * uptime()]];
  }
  if (effect.kind === 'increased' && effect.stat === 'damage' && (effect.tags || []).length === 0) {
    return [[SLOT.companionDamage, effect.value * uptime()]];
  }
  return [];
}

function changesFor(effect, context, uptime) {
  if (effect.subject === 'companion' && !(context.ofCompanions && OF_THE_ATTACKER.has(effect.stat))) {
    return changesByCompanion(effect, uptime);
  }
  if (!reachesItsOwner(effect, context)) {
    return [];
  }
  if (CHARGE_STATS.includes(effect.stat)) {
    // Its tags are kinds of charge, not of skill.
    const holds = scopesHold({ requires: effect.requires }, context);
    return holds ? effect.tags.map(kind => [SLOT[chargeField(effect.stat, kind)], effect.value * uptime()]) : [];
  }
  if (AILMENT_LISTS[effect.stat]) {
    // Its tags are ailments.
    const fields = AILMENT_LISTS[effect.stat][effect.kind];
    return scopesHold({ requires: effect.requires }, context) ? effect.tags.map(name => [SLOT[fields[name]], effect.value * uptime()]) : [];
  }
  if (effect.stat === 'slotDefence') {
    // Its tags are the defence and the piece, not kinds of skill.
    const [stat, piece] = effect.tags;
    return [[SLOT[wornDefenceField(stat, piece)], (effect.value ?? 0) * uptime()]];
  }
  if (!scopesHold(effect.stat === 'ailmentMagnitude' || effect.stat === 'critAilmentMagnitude' ? withoutAilmentTags(effect) : effect, context)) {
    return [];
  }
  if (effect.stat === 'brokenTakes') {
    return perType('brokenTakes', typesIn(effect.tags), 1);
  }
  if (effect.kind === 'flag') {
    return FLAGS[effect.stat] && !effect.condition ? [[SLOT[FLAGS[effect.stat]], 1]] : [];
  }
  const value = (effect.value ?? 0) * uptime();
  if (value === 0 || !Number.isFinite(value)) {
    return [];
  }
  return numberChanges(effect, value, context);
}

function numberChanges(effect, value, context) {
  if (effect.stat === 'damage') {
    return damageChanges(effect, reachesTheHit(effect, context) ? value : 0);
  }
  if (effect.stat === 'resistance' && effect.kind === 'resistance') {
    return perType('resistance', typesOrAll(effect), value);
  }
  if (effect.stat === 'damageTaken') {
    if ((effect.tags || []).includes('projectile')) {
      return []; // how many of a boss's hits are projectiles no source says
    }
    return perType('moreTaken', typesOrAll(effect), value); // "increased" is counted as "more": two of them together would come to a little less
  }
  if (effect.stat === 'manaBeforeLife' || effect.stat === 'recoup' || effect.stat === 'thrownShare') {
    return perType(effect.stat, typesOrAll(effect), value);
  }
  if (effect.stat === 'damageTakenAs') {
    return effect.tags.flatMap(type => perType('takenAs ' + type, typesIn(effect.from), value));
  }
  if (effect.stat === 'damageTakenLess') {
    return typeScopesHold(effect, context) ? perType('moreTaken', DAMAGE_TYPES, -value * PROXY_TAKES_IT) : [];
  }
  if (effect.stat === 'resistanceGone') {
    return perType('resistanceGone', typesIn(effect.tags), value);
  }
  if (effect.stat === 'maxResistance') {
    return perType('maxResistance', typesOrAll(effect), value);
  }
  if (effect.stat === 'resistance' && effect.kind === 'penetration') {
    return perType('penetration', typesOrAll(effect), value);
  }
  if (effect.stat === 'breakOfDamage') {
    return perType('breakOfDamage', typesIn(effect.tags), value);
  }
  if (effect.stat === 'armourToElemental') {
    return perType('armourApplies', ELEMENTS, value);
  }
  if (effect.stat === 'armourAppliesTo') {
    return perType('armourApplies', typesIn(effect.tags || []), value);
  }
  if (effect.stat === 'attributes' && effect.kind === 'flat') {
    return [[SLOT.strength, value], [SLOT.dexterity, value], [SLOT.intelligence, value]];
  }
  if (effect.stat === 'attributes' && effect.kind === 'increased') {
    return [[SLOT.incStrength, value], [SLOT.incDexterity, value], [SLOT.incIntelligence, value]];
  }
  if (effect.stat === 'ailmentMagnitude') {
    return ailmentChanges(effect, value);
  }
  if (effect.stat === 'critAilmentMagnitude') {
    return effect.tags.map(ailment => [SLOT[CRIT_AILMENT_SLOTS[ailment]], value]);
  }
  if (effect.kind === 'chance') {
    return chanceChanges(effect, value);
  }
  if (!typeScopesHold(effect, context)) {
    return [];
  }
  return plainChanges(effect, value, context);
}

// An arrow that explodes hits as a projectile and then, in another part, as an area; only one of them is counted ("noBonusFor"). A
// grenade's explosion is both at once and takes the bonuses of both.
function reachesTheHit(effect, context) {
  return !(effect.tags || []).some(tag => context.noBonusFor.includes(tag));
}

function typesOrAll(effect) {
  const types = typesIn(effect.tags || []);
  return types.length > 0 ? types : DAMAGE_TYPES;
}

function perType(field, types, value) {
  return types.map(type => [SLOT[field] + DAMAGE_TYPES.indexOf(type), value]);
}

// "of an ailment" damage lines are left out: in PoE 2 an ailment is scaled by its hit and its magnitude only.
const AILMENT_TAGS = new Set(['ailment', 'poison', 'bleed', 'ignite']);

function damageChanges(effect, value) {
  for (const tag of effect.tags || []) {
    if (AILMENT_TAGS.has(tag)) {
      return [];
    }
  }
  const types = typesOrAll(effect);
  if (effect.kind === 'increased') {
    return perType('incDamage', types, value);
  }
  if (effect.kind === 'more') {
    return perType('moreDamage', types, value);
  }
  if (effect.kind === 'added') {
    return perType('addedDamage', types, value);
  }
  if (effect.kind === 'conversion') {
    return conversionChanges(effect, types, value);
  }
  if (effect.kind === 'extra') {
    return extraChanges(effect, value);
  }
  return [];
}

// The types an effect takes its damage from; "elemental" is all three. Empty: every type.
function sourcesOf(effect) {
  return typesIn(effect.from || []);
}

function conversionChanges(effect, types, value) {
  const sources = sourcesOf(effect);
  if (sources.length === 0) {
    return perType('convertAll', types, value);
  }
  return sources.flatMap(source => perType(CONVERT_FROM[DAMAGE_TYPES.indexOf(source)], types, value));
}

function extraChanges(effect, value) {
  const types = typesIn(effect.tags || []);
  if (types.length === 0) {
    return [];
  }
  // "as Extra Damage of a random Element" is split between the elements.
  const share = value / types.length;
  const sources = sourcesOf(effect);
  if (sources.length === 0) {
    return perType('extraOfAll', types, share);
  }
  return sources.flatMap(source => perType(EXTRA_FROM[DAMAGE_TYPES.indexOf(source)], types, share));
}

const CRIT_AILMENT_SLOTS = { poison: 'incCritPoison', bleed: 'incCritBleed', ignite: 'incCritIgnite' };
const AILMENT_MAGNITUDES = { increased: { poison: 'incPoison', bleed: 'incBleed', ignite: 'incIgnite' }, more: { poison: 'morePoison', bleed: 'moreBleed', ignite: 'moreIgnite' } };
const AILMENT_LISTS = {
  damagingAilmentDuration: { increased: { poison: 'incPoisonDuration', bleed: 'incBleedDuration', ignite: 'incIgniteDuration' },
    more: { poison: 'morePoisonDuration', bleed: 'moreBleedDuration', ignite: 'moreIgniteDuration' } },
  damagingAilmentSpeed: { increased: { poison: 'poisonSpeed', bleed: 'bleedSpeed', ignite: 'igniteSpeed' } },
};

// "Magnitude of Poison you inflict": the ailment is what the line changes, not a kind of skill it needs.
function withoutAilmentTags(effect) {
  return { ...effect, tags: (effect.tags || []).filter(tag => !AILMENT_TAGS.has(tag)) };
}

function ailmentChanges(effect, value) {
  const tags = effect.tags || [];
  const fields = AILMENT_MAGNITUDES[effect.kind];
  const named = Object.keys(fields).filter(name => tags.includes(name));
  return (named.length > 0 ? named : Object.keys(fields)).map(name => [SLOT[fields[name]], value]);
}

function chanceChanges(effect, value) {
  if (effect.stat === 'poison') {
    return [[SLOT.poisonChance, value]];
  }
  if (effect.stat === 'bleed') {
    return [[SLOT.bleedChance, value]];
  }
  return [];
}

function plainChanges(effect, value, context) {
  if (effect.kind === 'limit' && effect.stat === 'totems') {
    return [[SLOT.totems, value]];
  }
  if (effect.kind === 'level' && effect.stat === 'gemLevel') {
    return [[SLOT.gemLevel, value]];
  }
  const speedKind = speedApplies(effect.stat, context);
  if (speedKind !== null) {
    if (!speedKind) {
      return [];
    }
    return [[effect.kind === 'more' ? SLOT.moreSpeed : SLOT.incSpeed, value]];
  }
  let name = null;
  if (effect.kind === 'increased' && effect.stat === 'reservation' && (effect.tags || []).includes('minion')) {
    name = 'minionEfficiency';
  } else if (effect.kind === 'increased') {
    name = PLAIN_INCREASED[effect.stat];
  } else if (effect.kind === 'more') {
    name = PLAIN_MORE[effect.stat];
  } else if (effect.kind === 'flat') {
    name = PLAIN_FLAT[effect.stat];
  }
  return name ? [[SLOT[name], value]] : [];
}

// null when the stat isn't a speed; else whether that speed is the skill's.
function speedApplies(stat, context) {
  if (stat === 'speed') {
    return true;
  }
  if (stat === 'attackSpeed') {
    return context.tags.has('attack');
  }
  if (stat === 'castSpeed') {
    return context.tags.has('spell');
  }
  return null;
}

function addEffects(sheet, effects, context) {
  for (const effect of effects) {
    if (GEAR_RULES.has(effect.stat)) {
      sheet[SLOT.gearRules] += 1;
    }
    if (OWN_RULES.has(effect.stat)) {
      sheet[SLOT.ownRules] += 1;
    }
    if (isLate(effect)) {
      sheet.late.push(effect);
      continue;
    }
    for (const [place, value] of changesOf(effect, context)) {
      change(sheet, place, value);
    }
  }
}

// Whether a line does anything the engine counts for this build: the page greys the others.
export function effectCounts(effect, context) {
  if (isLate(effect)) {
    return context.resources ? changesFor(effect, context, () => lateUptime(effect.condition, context.resources)).length > 0 : false;
  }
  return changesOf(effect, context).length > 0;
}

// Whether a line could count: what hangs on charges may start to with the next piece.
function mayCount(effect, context) {
  return isLate(effect) ? changesFor(effect, context, () => 1).length > 0 : changesOf(effect, context).length > 0;
}

// ---------- items ----------
const DEFENCE_STATS = ['armour', 'evasion', 'energyShield'];

function averageOf(range) {
  return (range[0] + range[1]) / 2;
}

// A rare weapon's own figures: its base with quality and its local lines.
// Half the width of the physical roll, as a share of its average: what "Lucky" can win.
function physicalSpread(weapon) {
  const range = weapon.damage.physical;
  return range ? (range[1] - range[0]) / (range[1] + range[0]) : 0;
}

// "Accuracy Rating on the Weapon": its own lines.
function accuracyOf(effects) {
  return effects.reduce((total, effect) => total + (effect.kind === 'flat' && effect.stat === 'accuracy' ? effect.value : 0), 0);
}

export function rareWeaponFigures(base, localEffects, quality) {
  const damage = {};
  for (const type of DAMAGE_TYPES) {
    damage[type] = base.weapon.damage[type] ? averageOf(base.weapon.damage[type]) : 0;
  }
  let increasedPhysical = 0;
  let increasedSpeed = 0;
  let increasedCrit = 0;
  let crit = base.weapon.crit;
  let critBonus = 0;
  for (const effect of localEffects) {
    if (effect.kind === 'increased' && effect.stat === 'damage') {
      increasedPhysical += effect.value;
    } else if (effect.kind === 'added') {
      for (const type of typesIn(effect.tags)) {
        damage[type] += effect.value;
      }
    } else if (effect.stat === 'attackSpeed') {
      increasedSpeed += effect.value;
    } else if (effect.stat === 'critChance' && effect.kind === 'increased') {
      increasedCrit += effect.value;
    } else if (effect.stat === 'critChance') {
      crit += effect.value;
    } else if (effect.stat === 'critBonus') {
      critBonus += effect.value;
    }
  }
  damage.physical *= (1 + quality / 100) * (1 + increasedPhysical / 100);
  // The weapon's own attack speed shortens reloading too (poe2wiki.net/wiki/Attack_speed).
  return { damage, physicalSpread: physicalSpread(base.weapon), accuracy: 0, speed: base.weapon.speed * (1 + increasedSpeed / 100), crit: crit * (1 + increasedCrit / 100), critBonus,
    reload: base.weapon.reload && base.weapon.reload / (1 + increasedSpeed / 100) };
}

function uniqueWeaponFigures(unique) {
  const damage = {};
  for (const type of DAMAGE_TYPES) {
    damage[type] = unique.weapon.damage[type] ? averageOf(unique.weapon.damage[type]) : 0;
  }
  return { damage, physicalSpread: physicalSpread(unique.weapon), accuracy: accuracyOf(unique.e), speed: unique.weapon.speed, crit: unique.weapon.crit, critBonus: 0, reload: unique.weapon.reload };
}

// Two weapons as one: the average of what each hit with them has. Hits alternate between the hands or come from both at once
// (a skill's "dualWield" says how many), and a skill that uses both takes their average speed (poe2wiki.net/wiki/Dual_wielding).
function weaponsTogether(main, second) {
  if (!main || !second) {
    return main;
  }
  const mean = field => ((main[field] ?? 0) + (second[field] ?? 0)) / 2;
  const damage = {};
  for (const type of DAMAGE_TYPES) {
    damage[type] = (main.damage[type] + second.damage[type]) / 2;
  }
  return { damage, physicalSpread: mean('physicalSpread'), accuracy: mean('accuracy'), speed: mean('speed'), crit: mean('crit'), critBonus: mean('critBonus') };
}

// The accuracy on a weapon counts for that weapon alone, though the sheet adds up both: what a hit goes without, on average.
function otherHandsAccuracy(build) {
  const held = [build.gear?.weapon, build.gear?.offhand].filter(item => item?.weapon);
  return held.length < 2 ? 0 : held.reduce((total, item) => total + accuracyOf(item.effects || []), 0) / 2;
}

export function weaponOf(gear) {
  return weaponsTogether(gear.weapon?.weapon || null, gear.offhand?.weapon || null);
}

// What the skill does with a second weapon, or null without one: {hits, damage, speed}.
function dualWielding(build) {
  return build.offhandClass && ITEM_CLASSES_POE2[build.offhandClass].attack ? build.skill.dualWield || {} : null;
}

// An armour piece's defences as flat amounts for the character.
// An armour piece's defences: its base with its local lines. Quality multiplies (poe2wiki.net/wiki/Quality).
export function armourEffects(defences, localEffects, quality) {
  const effects = [];
  for (const stat of DEFENCE_STATS) {
    let flat = defences[stat] || 0;
    let increased = 0;
    for (const effect of localEffects) {
      if (effect.stat === stat) {
        if (effect.kind === 'flat') {
          flat += effect.value;
        } else {
          increased += effect.value;
        }
      }
    }
    if (flat > 0) {
      effects.push({ kind: 'flat', stat, value: flat * (1 + increased / 100) * (1 + quality / 100) });
    }
  }
  if (defences.block) {
    effects.push({ kind: 'flat', stat: 'block', value: defences.block * blockFactor(localEffects) });
  }
  return effects;
}

function blockFactor(localEffects) {
  let increased = 0;
  for (const effect of localEffects) {
    if (effect.stat === 'block') {
      increased += effect.value;
    }
  }
  return 1 + increased / 100;
}

// What the gear rules need to know of an armour piece: its own defences, and what it would give without modifiers.
function itemDefences(defences, localEffects, quality, plainEffects) {
  const own = { armour: 0, evasion: 0, energyShield: 0 };
  for (const effect of armourEffects(defences, localEffects, quality)) {
    if (effect.stat !== 'block') {
      own[effect.stat] = effect.value;
    }
  }
  return { ...own, baseBlock: defences.block || 0, blockFactor: blockFactor(localEffects), plain: plainEffects };
}

// ---------- gear rules ----------
const SMALL_PIECES = ['helmet', 'gloves', 'boots'];
const JEWELLERY_WITH_BONUS = ['ring', 'ring2', 'ring3', 'amulet'];

// The sheet with the lines that change what one worn item gives: they can't be added up before the items are known.
function withGearRules(original, build) {
  if (original[SLOT.gearRules] === 0) {
    return original;
  }
  const sheet = copyOfSheet(original);
  const { gear } = build;
  bodyRules(sheet, gear.body, build.context);
  offhandRules(sheet, gear.offhand, build.offhandClass);
  if (sheet[SLOT.noGearSpirit] > 0) {
    for (const item of Object.values(gear)) {
      addShare(sheet, (item?.effects || []).filter(effect => effect.stat === 'spirit' || effect.stat === 'sceptreSpirit'), -1, build.context);
    }
  }
  wornDefenceRules(sheet, gear);
  for (const slot of SMALL_PIECES) {
    sheet[SLOT.flatEvasion] += (gear[slot]?.own?.evasion || 0) * original[SLOT.smallPiecesEvasion] / 100;
  }
  for (const [slot, field] of [['ring', 'ringBonus'], ['ring2', 'ring2Bonus']]) {
    if (original[SLOT[field]] > 0) {
      addShare(sheet, gear[slot]?.effects || [], original[SLOT[field]] / 100, build.context);
    }
  }
  if (original[SLOT.jewelleryBonus] > 0) {
    for (const slot of JEWELLERY_WITH_BONUS) {
      addShare(sheet, gear[slot]?.effects || [], original[SLOT.jewelleryBonus] / 100, build.context);
    }
  }
  return sheet;
}

function addShare(sheet, effects, share, context) {
  for (const effect of effects) {
    for (const [place, value] of changesOf(effect, context)) {
      change(sheet, place, value * share);
    }
  }
}

function bodyRules(sheet, body, context) {
  if (!body) {
    return;
  }
  let own = body.own || {};
  if (sheet[SLOT.normalBody] > 0 && body.own) {
    addShare(sheet, body.effects, -1, context);
    addShare(sheet, own.plain, 1, context);
    own = plainDefences(own.plain);
  }
  sheet[SLOT.flatArmour] += (own.armour || 0) * sheet[SLOT.bodyArmourMore] / 100;
  sheet[SLOT.flatEvasion] += (own.evasion || 0) * sheet[SLOT.bodyEvasion] / 100;
  sheet[SLOT.flatLife] += (own.energyShield || 0) * sheet[SLOT.lifeOfBodyEnergyShield] / 100;
}

function plainDefences(effects) {
  const own = {};
  for (const stat of DEFENCE_STATS) {
    own[stat] = effects.find(effect => effect.kind === 'flat' && effect.stat === stat)?.value || 0;
  }
  return own;
}

function wornDefenceRules(sheet, gear) {
  for (const piece of WORN_PIECES) {
    for (const stat of Object.keys(WORN_DEFENCES)) {
      addItemIncrease(sheet, stat, gear[piece]?.own?.[stat] || 0, sheet[SLOT[wornDefenceField(stat, piece)]]);
    }
  }
}

// "Increased from Equipped Shield" adds to the other increases of that defence, for the item's own amount only.
function addItemIncrease(sheet, stat, amount, increase) {
  const name = WORN_DEFENCES[stat];
  sheet[SLOT['flat' + name]] += amount * increase / 100 / Math.max(0.1, 1 + sheet[SLOT['inc' + name]] / 100);
}

function offhandRules(sheet, offhand, offhandClass) {
  if (!offhand?.own) {
    return;
  }
  const isFocus = offhandClass === 'Focus';
  for (const stat of Object.keys(WORN_DEFENCES)) {
    const rule = isFocus && stat === 'energyShield' ? 'focusEnergyShield' : 'shieldDefences';
    if (!isFocus || rule === 'focusEnergyShield') {
      addItemIncrease(sheet, stat, offhand.own[stat], sheet[SLOT[rule]]);
    }
  }
  if (sheet[SLOT.shieldBaseBlock] > 0 && offhand.own.baseBlock > 0) {
    sheet[SLOT.flatBlock] += (sheet[SLOT.shieldBaseBlock] - offhand.own.baseBlock) * offhand.own.blockFactor;
  }
}

// Two affixes of one item can carry the same stat: a staff's "more Spell Damage" and its "more Spell Damage and Mana" are
// one stat in the game's data, and one stat's values add up before they multiply anything.
export function withSameStatsAdded(effects) {
  const added = [];
  for (const effect of effects) {
    const same = effect.kind === 'more' ? added.find(other => isSameStat(other, effect)) : undefined;
    if (same) {
      same.value += effect.value;
    } else {
      added.push({ ...effect });
    }
  }
  return added;
}

function isSameStat(effect, other) {
  return JSON.stringify({ ...effect, value: 0 }) === JSON.stringify({ ...other, value: 0 });
}

// A rare: {slot, class, kind, base, affixes, level} -> the effects it gives the character, and its weapon figures.
// `augments` are what its sockets hold.
function rareItem(gear, slot, classId, kind, base, affixes, level, augments = []) {
  const local = [];
  const rolled = [];
  for (const roll of [...affixes.map(affix => affix.at[level]), ...augments]) {
    local.push(...(roll.l || []));
    rolled.push(...(roll.e || []));
  }
  const effects = [...(gear.ofClass?.[classId] || []), ...(base.e || []), ...withSameStatsAdded(rolled)];
  const item = { slot, class: classId, kind, base, affixes, level, augments, effects, weapon: null };
  if (base.weapon) {
    item.weapon = { ...rareWeaponFigures(base, local, gear.quality), accuracy: accuracyOf(effects) };
  }
  if (base.defences) {
    item.effects = [...effects, ...armourEffects(base.defences, local, gear.quality)];
    item.own = itemDefences(base.defences, local, gear.quality, [...(base.e || []), ...armourEffects(base.defences, [], gear.quality)]);
  }
  return item;
}

export function uniqueAsItem(unique, slot, augments = []) {
  const effects = [...unique.e, ...augments.flatMap(augment => augment.e || [])];
  let own = null;
  if (unique.defences) {
    const defences = armourEffects(unique.defences, [], 0);
    effects.push(...defences);
    own = itemDefences(unique.defences, [], 0, defences);
  }
  return { slot, class: unique.class, unique, augments, effects, own, weapon: unique.weapon ? uniqueWeaponFigures(unique) : null };
}

// ---------- runes, soul cores and idols ----------
// The gear a starting character can count on holds only what drops while levelling (`from` in the data, build_poe2_builds.py).
const AUGMENT_RANKS = ['starter', 'endgame', 'best'];
// Runic Meridians' own sockets, for Runes only.
const RUNE_TATTOOS = [{ slot: 'helmet', class: 'Helmet', sockets: 1 }, { slot: 'body', class: 'Body Armour', sockets: 2 },
  { slot: 'gloves', class: 'Gloves', sockets: 1 }, { slot: 'boots', class: 'Boots', sockets: 1 }];

export function withAugments(item, augments, gear) {
  if (item.unique) {
    return uniqueAsItem(item.unique, item.slot, augments);
  }
  return rareItem(gear, item.slot, item.class, item.kind, item.base, item.affixes, item.level, augments);
}

// What two augments of a build can't share: one with a limit of its own fits once, and all Ancient Augments (and all Aldur's
// Legacies) have one place between them.
function limitKey(augment) {
  return augment.limit === 'one' ? augment.name : augment.limit;
}

function limitsUsed(augments) {
  return new Set(augments.filter(augment => augment.limit).map(limitKey));
}

function augmentsWorn(build, exceptSlot) {
  const worn = [];
  for (const [slot, item] of Object.entries(build.gear)) {
    if (item && slot !== exceptSlot) {
      worn.push(...(item.augments || []));
    }
  }
  return worn;
}

function augmentsFor(classId, build, index, options) {
  if (build.leavesSocketsEmpty) {
    return []; // filled early, they plug holes the rest of the gear would have closed at less cost
  }
  const rank = AUGMENT_RANKS.indexOf(options.gearLevel.id);
  return (index.gear?.augments?.[classId] || []).filter(augment => AUGMENT_RANKS.indexOf(augment.from) <= rank && !options.banned.has(augment.name));
}

// Fills so many sockets one at a time with what raises the score most. {augments, score}
function bestAugments(choices, sockets, taken, startScore, scoreOfAugments) {
  const augments = [];
  let score = startScore;
  while (augments.length < sockets) {
    const used = new Set([...taken, ...limitsUsed(augments)]);
    let best = null;
    for (const augment of choices) {
      if (augment.limit && used.has(limitKey(augment))) {
        continue;
      }
      const tried = scoreOfAugments([...augments, augment]);
      if (tried > score && (best === null || tried > best.score)) {
        best = { augment, score: tried };
      }
    }
    if (best === null) {
      break;
    }
    augments.push(best.augment);
    score = best.score;
  }
  return { augments, score };
}

// The item with its sockets filled: {item, score}. A unique's own figures are final here, so an augment that changes them isn't used in one.
function withFilledSockets(build, index, item, options, scoreOfItem) {
  const sockets = index.gear?.sockets?.[item.class] ?? 0;
  const bare = withAugments(item, [], index.gear);
  const bareScore = scoreOfItem(bare);
  if (sockets === 0) {
    return { item: bare, score: bareScore };
  }
  const choices = augmentsFor(item.class, build, index, options).filter(augment => !item.unique || !augment.l);
  const taken = limitsUsed([...augmentsWorn(build, item.slot), ...tattoosOf(build)]);
  const { augments, score } = bestAugments(choices, sockets, taken, bareScore, tried => scoreOfItem(withAugments(item, tried, index.gear)));
  return { item: withAugments(item, augments, index.gear), score };
}

// The sockets once more for the finished build: they were filled one item at a time while the others still changed.
function refillSockets(build, index, options) {
  for (const [slot, item] of Object.entries(build.gear)) {
    if (item && (item.augments || []).length > 0) {
      const scoreOfItem = slotScorer(build, slot);
      const filled = withFilledSockets(build, index, item, options, scoreOfItem);
      if (filled.score > scoreOfItem(item)) {
        putOn(build, slot, filled.item);
      }
    }
  }
  chooseTattoos(build, index, options);
}

function tattoosOf(build) {
  const isTaken = (build.ascendancyTree?.effects || []).some(effect => effect.stat === 'runeTattoos');
  return isTaken ? (build.tattoos || []).map(tattoo => tattoo.augment) : [];
}

function ascendancyHas(index, ascendancy, stats) {
  const nodes = Object.values(index.treeData.ascendancies[ascendancy.id].nodes);
  return nodes.some(node => (node.e || []).some(effect => stats.includes(effect.stat)));
}

// The Runes for Runic Meridians' sockets. They are chosen before the passive is taken as well, or nothing would show it is worth taking.
// A Rune that changes the armour it sits in has none here.
function chooseTattoos(build, index, options) {
  if (!index.gear?.augments || !ascendancyHas(index, build.ascendancy, ['runeTattoos'])) {
    return;
  }
  const trial = { ...build, tattoos: [] };
  const base = sheetWithout(trial);
  if (base[SLOT.runeTattoos] === 0) {
    addEffects(base, [{ kind: 'flag', stat: 'runeTattoos' }], build.context);
  }
  let score = figuresOf(base, trial).score;
  for (const place of RUNE_TATTOOS) {
    const choices = augmentsFor(place.class, build, index, options).filter(augment => augment.rune && !augment.l);
    const held = trial.tattoos;
    const withThese = augments => [...held, ...augments.map(augment => ({ slot: place.slot, augment }))];
    const taken = limitsUsed([...augmentsWorn(build, null), ...held.map(tattoo => tattoo.augment)]);
    const found = bestAugments(choices, place.sockets, taken, score, augments => figuresOf(base, { ...trial, tattoos: withThese(augments) }).score);
    trial.tattoos = withThese(found.augments);
    score = found.score;
  }
  build.tattoos = trial.tattoos;
}

// Wisdom of the Maji (the Bonded lines of worn Runes and Idols) and Runic Meridians.
function addAugmentRules(sheet, build) {
  const worn = augmentsWorn(build, null);
  if (sheet[SLOT.runeTattoos] > 0) {
    const tattooed = (build.tattoos || []).map(tattoo => tattoo.augment);
    addEffects(sheet, tattooed.flatMap(augment => augment.e), build.context);
    worn.push(...tattooed);
  }
  if (sheet[SLOT.bondedAugments] > 0) {
    addEffects(sheet, worn.flatMap(augment => augment.bonded?.e || []), build.context);
  }
}

// ---------- ascendancy rules ----------
const VALOUR = { most: 40, each: 1 }; // 1% more Armour and Evasion Rating a point (poe2wiki.net/wiki/Valour)
const JADE = { most: 10, each: 1, perSecond: 1 }; // 1% less physical damage taken a stack (the game's own tooltip)

// What fills up at a steady rate and stays: how much of it there is on average in a fight that starts with none.
export function averageFilled(perSecond, most, seconds = FIGHT_SECONDS) {
  if (perSecond <= 0) {
    return 0;
  }
  const filling = most / perSecond;
  return filling >= seconds ? perSecond * seconds / 2 : most * (1 - filling / seconds / 2);
}

// Rules an ascendancy adds that act on the whole sheet (scripts/mechanics_poe2.py, ASCENDANCY_LINES).
function withOwnRules(original, build) {
  if (original[SLOT.ownRules] === 0) {
    return original;
  }
  const sheet = copyOfSheet(original);
  if (sheet[SLOT.companionDamageToYou] > 0 && !build.skill.minion) {
    for (let type = 0; type < TYPE_COUNT; type += 1) {
      sheet[SLOT.incDamage + type] += sheet[SLOT.companionDamage];
    }
  }
  const valour = averageFilled(sheet[SLOT.valourRegeneration], VALOUR.most) * VALOUR.each;
  sheet[SLOT.moreArmour] *= 1 + valour / 100;
  sheet[SLOT.moreEvasion] *= 1 + valour / 100;
  if (sheet[SLOT.gainsJade] > 0) {
    sheet[SLOT.physicalReduction] += averageFilled(JADE.perSecond, JADE.most) * JADE.each;
  }
  if (sheet[SLOT.unholyMight] > 0) {
    sheet[SLOT.extraOfAll + CHAOS] += sheet[SLOT.unholyMight] * Math.max(0, 1 + sheet[SLOT.incUnholyMight] / 100);
  }
  addAugmentRules(sheet, build);
  // Heft: only the top of the roll is raised, so the average gains the share of it that the top makes.
  const topShare = (1 + (build.skill.attack ? build.weapon?.physicalSpread ?? 0 : 0)) / 2;
  change(sheet, SLOT.moreDamage + PHYSICAL, 100 * (sheet[SLOT.maximumPhysical] - 1) * topShare);
  if (sheet[SLOT.attributePassivesChange] > 0) {
    changeAttributePassives(sheet, build);
  }
  return sheet;
}

// Traveller's Wisdom: the "+5 to any Attribute" passives that no requirement needs give 5% of something else, all of them the same.
const PASSIVE_POINTS = 5;
const PASSIVE_CHOICES = {
  damage: DAMAGE_TYPES.map((type, place) => SLOT.incDamage + place),
  defences: [SLOT.incArmour, SLOT.incEvasion, SLOT.incEnergyShield],
  costEfficiency: [SLOT.costEfficiency],
};

function changeAttributePassives(sheet, build) {
  const places = PASSIVE_CHOICES[build.anyAttribute];
  if (!places) {
    return;
  }
  const { spare } = attributesOf(sheet, build);
  for (const place of places) {
    sheet[place] += Math.floor(spare / PASSIVE_POINTS) * PASSIVE_POINTS;
  }
}

// ---------- the figures of a build ----------
function clamp(value, low, high) {
  return Math.min(high, Math.max(low, value));
}

function scaled(sheet, flat, increased, more) {
  return Math.max(0, flat * (1 + sheet[SLOT[increased]] / 100) * (more ? sheet[SLOT[more]] : 1));
}

// Every 5 points of an attribute allow one support of its colour (poe2wiki.net/wiki/Support_gem). Only the planned skill's supports are known.
const ATTRIBUTE_A_SUPPORT = 5;
const ATTRIBUTE_OF_COLOUR = { red: 'str', green: 'dex', blue: 'int' };

function supportsNeed(supports) {
  const needed = { str: 0, dex: 0, int: 0 };
  for (const support of supports) {
    if (ATTRIBUTE_OF_COLOUR[support.colour]) {
      needed[ATTRIBUTE_OF_COLOUR[support.colour]] += ATTRIBUTE_A_SUPPORT;
    }
  }
  return needed;
}

function attributesOf(sheet, build) {
  const { classData, requirements } = build;
  const own = { str: classData.str + sheet[SLOT.strength], dex: classData.dex + sheet[SLOT.dexterity], int: classData.int + sheet[SLOT.intelligence] };
  const more = sheet[SLOT.moreAttributes];
  const factor = { str: (1 + sheet[SLOT.incStrength] / 100) * more, dex: (1 + sheet[SLOT.incDexterity] / 100) * more,
    int: (1 + sheet[SLOT.incIntelligence] / 100) * more };
  const chosen = { str: 0, dex: 0, int: 0 };
  const ofSupports = supportsNeed(build.supports);
  let free = sheet[SLOT.anyAttribute] + (build.tree === null ? EXPECTED_TREE_ATTRIBUTES : 0);
  let missing = 0;
  // The "any attribute" passives go to what the gear and the gem ask for first.
  for (const name of ATTRIBUTE_NAMES) {
    const short = Math.max(0, Math.max(requirements[name] || 0, ofSupports[name]) / factor[name] - own[name]);
    const given = Math.min(free, short);
    chosen[name] = given;
    free -= given;
    missing += short - given;
  }
  if (build.anyAttribute in chosen) {
    chosen[build.anyAttribute] += free;
  }
  return { spare: free, str: (own.str + chosen.str) * factor.str, dex: (own.dex + chosen.dex) * factor.dex, int: (own.int + chosen.int) * factor.int, chosen, missing };
}

const ATTRIBUTE_NAMES = ['str', 'dex', 'int'];

// The most of each attribute the gem and the gear ask for.
function requirementsOf(build, exceptSlot = null) {
  const needed = { ...(build.skill.requires || {}) };
  for (const [slot, item] of Object.entries(build.gear)) {
    if (item && slot !== exceptSlot) {
      raiseRequirements(needed, item);
    }
  }
  for (const helper of build.helpers || []) {
    raiseTo(needed, helper.requires || {});
  }
  if (build.trigger) {
    raiseTo(needed, build.trigger.gem.requires);
    raiseTo(needed, build.trigger.spell.requires || {});
  }
  for (const curse of build.curses || []) {
    raiseTo(needed, curse.requires || {});
  }
  return needed;
}

function raiseRequirements(needed, item) {
  return raiseTo(needed, (item.unique || item.base).requires || {});
}

function raiseTo(needed, own) {
  for (const [name, value] of Object.entries(own)) {
    needed[name] = Math.max(needed[name] || 0, value);
  }
  return needed;
}

function levelFigures(skill, gemLevel) {
  const levels = Object.keys(skill.levels).map(Number);
  const wanted = clamp(Math.floor(gemLevel), Math.min(...levels), Math.max(...levels));
  let best = null;
  for (const level of levels) {
    if (level <= wanted && (best === null || level > best)) {
      best = level;
    }
  }
  return skill.levels[best];
}

// The better of two even rolls is two thirds up the range instead of half: a sixth of its width more, which is a third of half of it. The damage
// added to a weapon rolls too, but by how much isn't kept, so it is left as it is.
function luckyFactor(spread) {
  return 1 + spread / 3;
}

// The hit before any increase: the weapon's or the spell's own damage and the damage added to it, after conversion and
// "gained as extra" (PoE 2 does both before every modifier, so each part is then scaled as the type it became).
function baseHit(sheet, build, figures, weapon, chargedShare = 0) {
  const base = new Float64Array(TYPE_COUNT);
  for (let type = 0; type < TYPE_COUNT; type += 1) {
    let added = sheet[SLOT.addedDamage + type];
    const isLucky = type === PHYSICAL && sheet[SLOT.luckyPhysical] > 0;
    if (build.skill.attack) {
      if (type === PHYSICAL) {
        added += (weapon?.accuracy ?? 0) * sheet[SLOT.weaponAccuracyAsDamage] / 100;
      }
      added += (weapon?.damage[DAMAGE_TYPES[type]] ?? 0) * sheet[SLOT.thrownShare + type] / 100; // the thrown one is as good as the one in hand
      const ofWeapon = (weapon ? weapon.damage[DAMAGE_TYPES[type]] : 0) * (isLucky ? luckyFactor(weapon?.physicalSpread ?? 0) : 1);
      base[type] = (ofWeapon + added) * (figures.mult / 100);
    } else {
      const range = figures.base?.[DAMAGE_TYPES[type]];
      const lucky = isLucky && range ? luckyFactor((range[1] - range[0]) / (range[1] + range[0])) : 1;
      base[type] = spellBase(build.skill, figures, DAMAGE_TYPES[type], chargedShare) * lucky + (figures.base ? added : 0);
    }
  }
  return withConversion(sheet, base);
}

// A spell's own damage of a type in an average use: an infused use may deal other damage, given as shares of the plain hit's.
function spellBase(skill, figures, type, chargedShare) {
  const own = figures.base?.[type];
  const plain = own ? averageOf(own) : 0;
  const charged = skill.spends?.base;
  if (!charged || chargedShare === 0) {
    return plain;
  }
  let whole = 0;
  for (const range of Object.values(figures.base || {})) {
    whole += averageOf(range);
  }
  return plain * (1 - chargedShare) + whole * (charged[type] ?? 0) * chargedShare;
}

// First every "gained as extra" is added to the hit, then what the hit became is converted, each type by its own lines
// and by those that name no type.
function withConversion(sheet, base) {
  const total = base.reduce((sum, value) => sum + value, 0);
  const result = new Float64Array(TYPE_COUNT);
  for (let from = 0; from < TYPE_COUNT; from += 1) {
    let gained = base[from] + total * sheet[SLOT.extraOfAll + from] / 100;
    for (let source = 0; source < TYPE_COUNT; source += 1) {
      gained += base[source] * sheet[SLOT[EXTRA_FROM[source]] + from] / 100;
    }
    spreadConverted(sheet, result, from, gained);
  }
  return result;
}

function spreadConverted(sheet, result, from, amount) {
  const own = SLOT[CONVERT_FROM[from]];
  let converted = 0;
  for (let to = 0; to < TYPE_COUNT; to += 1) {
    converted += sheet[own + to] + sheet[SLOT.convertAll + to];
  }
  const scale = converted > 100 ? 1 / converted : 1 / 100; // more than 100% is shared out in proportion
  let left = 1;
  for (let to = 0; to < TYPE_COUNT; to += 1) {
    const share = (sheet[own + to] + sheet[SLOT.convertAll + to]) * scale;
    result[to] += amount * share;
    left -= share;
  }
  result[from] += amount * Math.max(0, left);
}

function typeMultiplier(sheet, type) {
  if (sheet[SLOT.noElemental] > 0 && ELEMENTS.includes(DAMAGE_TYPES[type])) {
    return 0;
  }
  if (sheet[SLOT.onlyFire] > 0 && DAMAGE_TYPES[type] !== 'fire') {
    return 0;
  }
  return Math.max(0, 1 + sheet[SLOT.incDamage + type] / 100) * sheet[SLOT.moreDamage + type];
}

// ---------- what the boss suffers ----------
function curseUptime(sheet, curse) {
  if (curse.aura) {
    return IN_AURA_SHARE;
  }
  const delay = sheet[SLOT.noCurseDelay] > 0 ? 0 : CURSE_DELAY * (1 + sheet[SLOT.curseDelayTimes]) / Math.max(0.1, 1 + sheet[SLOT.curseActivation] / 100);
  return 1 - (delay + curse.castTime) / FIGHT_SECONDS;
}

// How long one cast lasts: the whole fight with "Curses you inflict have infinite Duration".
function curseSeconds(sheet, curse) {
  return sheet[SLOT.endlessCurses] > 0 ? FIGHT_SECONDS : curse.duration;
}

function curseTime(sheet, build) {
  return castCurses(build).reduce((total, curse) => total + curse.castTime / curseSeconds(sheet, curse), 0);
}

// What the weapon in hand grants, a unique's or its base's: {grants: the skills, setUp, unleash}.
function grantedByWeapon(build) {
  const { weapon } = build.gear;
  return weapon?.unique ?? weapon?.base ?? {};
}

function weaponGrants(build, skillName) {
  return Boolean(grantedByWeapon(build).grants?.includes(skillName));
}

// The share of the time that goes into putting down what the skill is used through (Solar Orb) or stands in (Sigil of Power), again
// whenever it ends.
function setUpTime(sheet, build) {
  const { stance } = build.skill;
  const entering = stance && sheet[SLOT.bloodSoaked] === 0 ? stance.enterSeconds / (stance.enterSeconds + stance.seconds) : 0;
  return [build.skill.setUp, grantedByWeapon(build).setUp].reduce((total, setUp) => total + (setUp ? setUp.castTime / setUp.seconds : 0), entering);
}

// Unleash (the skill of a Roaring Staff): a spell without a cooldown repeats, once the last one's cooldown is over. How often a second.
function unleashesPerSecond(sheet, build) {
  const { unleash } = grantedByWeapon(build);
  const { skill } = build;
  if (!unleash || skill.attack || skill.cooldown || !REPEATABLE_TYPES.some(type => skill.types.includes(type))) {
    return 0;
  }
  const cooldown = (unleash.cooldown + unleash.castTimes * skill.castTime) / Math.max(0.1, 1 + sheet[SLOT.incCooldown] / 100);
  return 1 / (cooldown + unleash.castTime);
}

// The Unleash support: a Seal comes every so many of the spell's cast times and each makes one use repeat, for half the damage. How many uses' worth a
// second, with no more Seals broken than there are casts to break them.
const SEAL_DAMAGE = 0.5;

function sealedRepeats(sheet, build, uses) {
  const castTimes = sheet[SLOT.sealCastTimes];
  return castTimes > 0 ? SEAL_DAMAGE * Math.min(uses, 1 / (castTimes * build.skill.castTime)) : 0;
}

const REPEATABLE_TYPES = ['Unleashable', 'Multicastable'];

function castCurses(build) {
  return (build.curses || []).filter(curse => !curse.aura);
}

// Spirit the curses made into auras reserve, before the character's efficiency.
function curseSpirit(build) {
  return (build.curses || []).reduce((total, curse) => total + (curse.aura ? curse.spirit : 0), 0);
}

// What the curses take off the boss, averaged over the fight: {armour, resistances: one for each damage type}.
function cursesOnBoss(sheet, curses = []) {
  const lowered = { armour: 0, resistances: new Float64Array(TYPE_COUNT), removed: { elemental: sheet[SLOT.elementalRemoved] / 100, chaos: sheet[SLOT.chaosRemoved] / 100 } };
  for (const curse of curses) {
    const strength = DEBUFF_SHARE_ON_BOSS * curseUptime(sheet, curse) * Math.max(0, 1 + sheet[SLOT.incCurse] / 100) * (1 - (curse.less ?? 0) / 100);
    lowered.armour += (curse.armour ?? 0) * strength;
    for (const [name, value] of Object.entries(curse.resistance || {})) {
      lowered.resistances[DAMAGE_TYPES.indexOf(name)] += value * strength;
    }
  }
  return lowered;
}

// Exposure doesn't stack: points off each elemental resistance while it is there `share` of the time.
function exposureOnBoss(sheet, share) {
  return share * DEBUFF_SHARE_ON_BOSS * (EXPOSURE + sheet[SLOT.exposureAdded]) * Math.max(0, 1 + sheet[SLOT.incExposure] / 100);
}

function withExposure(lowered, points) {
  const resistances = lowered.resistances.slice();
  for (const element of ELEMENTS) {
    resistances[DAMAGE_TYPES.indexOf(element)] += points;
  }
  return { ...lowered, resistances };
}

// How often the hits shock the boss: {chance: of one hit, uptime, exposureUptime, more: the average extra damage taken, a share}.
function shockOnBoss(sheet, source, hitsPerSecond, monster) {
  if (sheet[SLOT.noShock] > 0 || source <= 0 || hitsPerSecond <= 0) {
    return { chance: 0, uptime: 0, exposureUptime: 0, more: 0 };
  }
  const raw = SHOCK.chance * source / monster.ailmentThreshold * Math.max(0, 1 + sheet[SLOT.incShockChance] / 100) * sheet[SLOT.moreShockChance];
  const chance = clamp(raw, 0, 100) / 100;
  const hits = hitsPerSecond * SHOCK.seconds * Math.max(0.1, 1 + sheet[SLOT.incShockDuration] / 100);
  const none = Math.pow(1 - chance, hits);
  const magnitude = Math.min(SHOCK.highest, SHOCK.magnitude * Math.max(0, 1 + sheet[SLOT.incShockMagnitude] / 100) * sheet[SLOT.moreShockMagnitude]);
  let shocks = 1 - none;
  if (sheet[SLOT.twoShocks] > 0 && hits > 1) {
    const exactlyOne = Math.min(1 - none, hits * chance * Math.pow(1 - chance, hits - 1));
    shocks += 1 - none - exactlyOne;
  }
  return { chance: 100 * chance, uptime: 1 - none, exposureUptime: 1 - Math.pow(1 - chance, hitsPerSecond * EXPOSURE_SECONDS),
    more: shocks * magnitude / 100 };
}

// The boss's resistance to a type, as a share. Curses and exposure can take it below nothing; penetration can't.
function resistanceLeft(type, lowered, penetration = 0) {
  const left = (type === CHAOS ? BOSS.chaos : BOSS.elemental) - lowered.resistances[type];
  // While "Enemies in your Presence have no Elemental Resistances" holds, there is nothing left to lower either.
  const there = 1 - Math.min(1, type === CHAOS ? lowered.removed.chaos : lowered.removed.elemental);
  return there * (left > 0 ? Math.max(0, left - penetration) : left) / 100;
}

// The share of a hit of this type the boss takes.
function bossTakes(sheet, type, hit, monster, crit, lowered) {
  if (type === PHYSICAL) {
    const armour = Math.max(0, monster.armour - lowered.armour);
    return 1 - Math.min(MAX_DAMAGE_REDUCTION / 100, armour / (armour + 10 * Math.max(1, hit)));
  }
  const left = resistanceLeft(type, lowered, sheet[SLOT.penetration + type]);
  if (sheet[SLOT.critIgnoresElemental] > 0 && type !== CHAOS && left > 0) {
    const critShare = (crit.chance / 100) * (1 + crit.bonus / 100) / crit.multiplier;
    return 1 - left * (1 - critShare);
  }
  return 1 - left;
}

// A failed roll is rolled again with half the bonus gone, a second failure crits with none left (poe2wiki.net/wiki/Critical_hit).
function inevitableCrits(chance, bonus) {
  const share = chance / 100;
  const kept = bonus * (share + (1 - share) * share / 2);
  return { chance: 100, bonus: kept, multiplier: 1 + kept / 100 };
}

function critFigures(sheet, build, weapon, excessHit) {
  if (sheet[SLOT.noCrit] > 0) {
    return { chance: 0, bonus: 0, multiplier: 1 };
  }
  let base = build.skill.crit ?? weapon?.crit ?? 0;
  if (!build.skill.attack && sheet[SLOT.spellBaseCrit] > 0) {
    base = sheet[SLOT.spellBaseCrit];
  }
  const added = sheet[SLOT.flatCritChance] + excessHit * sheet[SLOT.excessHitToCrit] / 100;
  const chance = clamp((base + added) * (1 + sheet[SLOT.incCritChance] / 100) * sheet[SLOT.moreCritChance] + sheet[SLOT.totalCrit], 0, 100);
  const flatBonus = BASE_CRIT_BONUS + sheet[SLOT.flatCritBonus] + (weapon?.critBonus ?? 0);
  let bonus = Math.max(0, flatBonus * (1 + sheet[SLOT.incCritBonus] / 100) * sheet[SLOT.moreCritBonus]);
  if (sheet[SLOT.critBonusSet] > 0) {
    bonus = sheet[SLOT.critBonusSet];
  }
  if (sheet[SLOT.noCritDamage] > 0) {
    bonus = 0;
  }
  if (sheet[SLOT.inevitableCrits] > 0 && sheet[SLOT.noCritReroll] === 0) {
    return inevitableCrits(chance, bonus);
  }
  return { chance, bonus, multiplier: 1 + (chance / 100) * (bonus / 100) };
}

// A crossbow's clip and the time to load it, or null for a skill without one: {bolts, shots: with those that cost no bolt, seconds,
// perUse: seconds of loading for each use}. Attack speed and reload speed add up (poe2wiki.net/wiki/Reload).
function reloadOf(sheet, build, weapon) {
  const { clip } = build.skill;
  if (!clip || !weapon?.reload) {
    return null;
  }
  const kept = Math.min(MOST_KEPT_BOLTS, sheet[SLOT.keptBolts]) / 100;
  const faster = Math.max(0.1, 1 + (sheet[SLOT.incSpeed] + sheet[SLOT.reloadSpeed]) / 100) * sheet[SLOT.moreSpeed] * sheet[SLOT.moreReload]
    * (clip.reloadSpeed ?? 100) / 100;
  const seconds = weapon.reload / faster * (1 - Math.min(100, sheet[SLOT.instantReload]) / 100);
  if (clip.burst) {
    // Every bolt is loaded by itself, and a use fires them all. More of them in the clip change neither.
    return { bolts: clip.bolts, shots: 1, seconds, perUse: clip.bolts * (1 - kept) * seconds, loadedPerUse: clip.bolts * (1 - kept) };
  }
  const bolts = Math.max(1, Math.floor((clip.bolts + sheet[SLOT.bolts]) * (1 + sheet[SLOT.incBolts] / 100)));
  const shots = bolts / (1 - kept);
  return { bolts, shots, seconds, perUse: seconds / shots, loadedPerUse: 1 - kept };
}

// A skill whose last strike in a row is a Final Strike is planned as the average of its strikes ("finalStrike" in the data: how many, and the last one's
// damage and time over the average; "ownDamage" is the part of it an Ancestral Boost repeats). {time, damage}: what pieces that change only some of the strikes make of the average use.
function strikesChanged(sheet, skill, boosted = 0) {
  if (!skill.finalStrike) {
    return { time: 1, damage: 1 };
  }
  const { strikes, damage, time, ownDamage } = skill.finalStrike;
  const finals = sheet[SLOT.finalTwice] > 0 ? 2 : 1;
  const increased = 100 + sheet[SLOT.incSpeed];
  const others = (strikes - time) * increased / (increased + sheet[SLOT.otherStrikesSpeed]);
  const ofBoost = sheet[SLOT.finalBoosted] > 0 ? BOOSTED_MORE.strike * (sheet[SLOT.doubleBoost] > 0 ? 2 : 1) * (1 - boosted) : 0;
  const made = strikes - 1 + finals;
  return { time: (others + finals * time) / made, damage: (strikes - damage + finals * (damage + ofBoost * (ownDamage ?? damage))) / made };
}

// {rate: uses a second while the skill is all the character does, most: the uses a second its cooldown or its lasting effect
// allows}. The time the curse and the helpers take comes off in resourcesOf.
function usesPerSecond(sheet, build, weapon) {
  const speed = build.skill.fixedSpeed ? 1 : Math.max(0.1, 1 + sheet[SLOT.incSpeed] / 100) * sheet[SLOT.moreSpeed];
  let rate = 0;
  if (build.skill.attack) {
    const ownSpeed = build.skill.attackTime ? 1 / build.skill.attackTime : null;
    rate = (ownSpeed ?? weapon?.speed ?? 1) * ((build.skill.speed ?? 100) / 100) * speed * (1 + (dualWielding(build)?.speed ?? 0) / 100) / strikesChanged(sheet, build.skill).time;
  } else {
    rate = 1 / (Math.max(0.1, build.skill.castTime || 1) / speed + sheet[SLOT.castSeconds]); // "to Total Cast Time": added after the speed
  }
  if (build.skill.extraTime) {
    rate = 1 / (1 / rate + build.skill.extraTime); // speed doesn't shorten it
  }
  if (build.skill.releaseSeconds) {
    rate = 1 / (1 / rate + build.skill.releaseSeconds / gatheredMore(sheet, build.skill)); // no source says speed shortens it: counted as fixed
  }
  const reload = reloadOf(sheet, build, weapon);
  if (reload) {
    rate = 1 / (1 / rate + reload.perUse);
  }
  let most = build.skill.mostPerSecond ?? Infinity;
  if (build.skill.cooldown) {
    most = (1 + sheet[SLOT.incCooldown] / 100) / build.skill.cooldown;
  }
  if (build.skill.lasting) {
    most = Math.min(most, 1 / build.skill.lasting.seconds); // it can't be doubled: used again only when it ends
  }
  return { rate, most };
}

// ---------- charges, Infusions and Rage ----------
const RAGE_MAXIMUM = 30;
const RAGE_GAINS_A_SECOND = 2; // on-hit gains share a cooldown of half a second
const RAGE_FOR_ENDURANCE = 15; // a Bear's Endurance Charge
const REGULATION_SECONDS = 10; // Charge Regulation consumes one of each this often
// A skill that needs charges leaves time for other attacks, which set off the mark. How many a second: judged.
const OTHER_ATTACKS = 1;
const LATE_ROUNDS = 3;

// What Resonance and Elemental Equilibrium turn a kind into, each once.
const CHARGE_SWAPS = { frenzy: ['frenzyBecomesPower', 'power'], endurance: ['enduranceBecomesFrenzy', 'frenzy'], power: ['powerBecomesEndurance', 'endurance'],
  lightningInfusion: ['lightningBecomesCold', 'coldInfusion'], coldInfusion: ['coldBecomesFire', 'fireInfusion'],
  fireInfusion: ['fireBecomesLightning', 'lightningInfusion'] };

function kindGained(sheet, kind) {
  const [flag, other] = CHARGE_SWAPS[kind];
  return sheet[SLOT[flag]] > 0 ? other : kind;
}

function chargeValue(sheet, stat, kind) {
  return sheet[SLOT[chargeField(stat, kind)]];
}

// How often a helper is used: its cooldown, or how long what it leaves behind takes to give its charge.
function helperPeriod(sheet, build, helper, rates) {
  const cooldown = (helper.cooldown || 0) / Math.max(0.1, 1 + sheet[SLOT.incCooldown] / 100);
  let waiting = helper.seconds || 0;
  if (helper.trigger === 'crit') {
    waiting = 1 / Math.max(0.01, rates.crit * Math.max(rates.hits, build.skill.spends?.needs ? OTHER_ATTACKS : 0));
  } else if (helper.trigger === 'spells') {
    waiting = Math.min(helper.seconds, helper.count / (rates.uses + 1 / helper.each)); // a bolt by itself every few seconds, another for each spell
  } else if (helper.trigger === 'damage') {
    waiting = helper.thresholds * build.monster.ailmentThreshold / Math.max(1, build.context.dps ?? 0);
    if (waiting > helper.seconds) {
      return { period: helper.seconds + helper.castTime, gives: false };
    }
  }
  const { spends } = build.skill;
  if (spends && spends.kind === helper.gives) {
    // No use in more than the skill can spend.
    waiting = Math.max(waiting, atCharges(spends.time, spends.one ? 1 : helper.amount) / rates.rate, 1 / rates.most - helper.castTime);
  }
  return { period: Math.max(cooldown, waiting + helper.castTime), gives: true };
}

// ---------- aftershocks, Ancestral Boosts and Warcries ----------
// An Aftershock deals the hit's damage again in the same area a moment later (poe2wiki.net/wiki/Aftershock). By then the boss may have
// moved: the share that lands is judged.
const AFTERSHOCK_LANDS = 0.75;
// A boosted slam or spell deals 30% more. A boosted strike is repeated by two spirits for half its damage each, which turn to other
// enemies first (poe2wiki.net/wiki/Ancestral_Boost): one of the two is counted.
const BOOSTED_MORE = { slam: 0.3, spell: 0.3, strike: 0.5 };

function boostOf({ skill }) {
  const tag = Object.keys(BOOSTED_MORE).find(name => skill.tags.includes(name));
  return tag && !actsByProxy(skill) ? BOOSTED_MORE[tag] : 0;
}

function boostedShareOf(sheet, build, uses) {
  if (boostOf(build) === 0 || uses <= 0) {
    return 0;
  }
  return Math.min(1, sheet[SLOT.boostedShare] / 100 + sheet[SLOT.boostsPerSecond] / uses);
}

function moreFromSomeAttacks(sheet, build, boosted) {
  const boost = boosted * boostOf(build) * (sheet[SLOT.doubleBoost] > 0 ? 2 : 1);
  const aftershocks = actsByProxy(build.skill) ? 0 : Math.max(0, sheet[SLOT.aftershock]) / 100; // "Slam Skills you use yourself"
  return (1 + boost) * (1 + AFTERSHOCK_LANDS * aftershocks * (build.skill.aftershockDamage ?? 1));
}

// A Warcry as a helper: {period, castTime, empowers}, how many attacks each empowers. It is shouted again when its attacks are used
// up and its cooldown is over.
function warcryUse(sheet, helper, rates) {
  const power = Math.min(helper.mostPower, BOSS_POWER * (1 + sheet[SLOT.warcryPower] / 100));
  const empowers = sheet[SLOT.noWarcries] > 0 ? 0 : Math.floor(power / helper.perPower) + sheet[SLOT.warcryExtra];
  const castTime = helper.castTime / Math.max(0.1, 1 + sheet[SLOT.warcrySpeed] / 100);
  const cooldown = sheet[SLOT.warcryNoCooldown] > 0 ? 0 : helper.cooldown / Math.max(0.1, 1 + (sheet[SLOT.incCooldown] + sheet[SLOT.warcryCooldown]) / 100);
  return { period: Math.max(cooldown, empowers / Math.max(0.01, rates.uses) + castTime), castTime, empowers };
}

// ---------- skills that make other attacks stronger: Barrage, Ice-Tipped Arrows, Mantra of Destruction, Charged Staff, Shock and Awe ----------
// Whether it helps this skill, held in the same hands. One that would eat the charges the skill itself spends is no help.
function readiesFor({ page, readies, weapons }, skill, weaponClass) {
  const isKind = readies.helps === 'repeatable' ? Boolean(skill.repeatable) : skill.tags.includes(readies.helps);
  return page !== skill.page && skill.attack && !skill.form && !actsByProxy(skill) && isKind && !skill.types.includes(readies.not) && weapons.includes(weaponClass)
    && !(readies.charge && skill.spends?.kind === readies.charge);
}

// What one use gives and how often it comes: {period, empowers, repeats, charges, share, rates}, or null when what it needs never comes.
function readiedUse(sheet, build, helper, rates, gains) {
  const { readies } = helper;
  const cooling = seconds => seconds / Math.max(0.1, 1 + sheet[SLOT.incCooldown] / 100);
  const uses = Math.max(0.01, rates.uses);
  const supply = readies.charge ? gains[readies.charge].reduce((total, gain) => total + gain.perSecond * gain.amount, 0) : 0;
  if (readies.repeats) {
    return repeatingUse(sheet, helper, { cooling, uses, supply, rates });
  }
  if (readies.combo) {
    const combo = Math.max(0.01, Math.min(rates.uses, rates.hits)) * (1 + sheet[SLOT.comboExtra] / 100);
    return { period: readies.combo / combo + helper.castTime, empowers: 1 };
  }
  if (readies.empowers) {
    const ready = 1 / cooling(helper.cooldown) + supply; // "can be bypassed by expending a Frenzy Charge"
    const period = Math.max(1 / ready, readies.empowers / uses + helper.castTime);
    return { period, empowers: readies.empowers, charges: Math.min(1, supply * period), rates: [Math.min(uses, readies.empowers / period)] };
  }
  if (readies.secondsPerCharge) {
    return chargedUse(sheet, helper, uses, supply);
  }
  return gloriousUse(build, helper, rates);
}

// Barrage: the cooldown grows with the attack time of what it repeats.
function repeatingUse(sheet, { readies, cooldown, castTime }, { cooling, uses, supply, rates }) {
  const attackTime = 1 / Math.max(0.01, Math.min(rates.rate, rates.most));
  const period = Math.max(cooling(cooldown + Math.min(readies.longest, readies.ofAttackTime / 100 * attackTime)), 1 / uses, castTime);
  const charges = Math.min(mostCharges(sheet, readies.charge), supply * period);
  return { period, empowers: 1, charges, repeats: (readies.repeats + readies.perCharge * charges) * (1 - readies.less / 100) / period };
}

// Charged Staff: used when every charge is there. It lasts so long for each of them.
function chargedUse(sheet, { readies, castTime }, uses, supply) {
  const charges = mostCharges(sheet, readies.charge);
  if (charges <= 0 || supply <= 0) {
    return null;
  }
  const lasts = readies.secondsPerCharge * charges;
  const period = Math.max(lasts, charges / supply + castTime);
  return { period, charges, share: charges * lasts / period, rates: [uses * lasts / period] };
}

// Shock and Awe: Glory comes from Shocks on the boss, while it isn't running. Its bolts have a cooldown of a tenth of a second.
const BOLTS_PER_SECOND = 10;

function gloriousUse(build, { readies, castTime }, rates) {
  const glory = (build.context.shocksPerSecond ?? 0) * readies.gloryPerShock;
  if (glory <= 0) {
    return null;
  }
  const period = readies.seconds + readies.glory / glory + castTime;
  const share = readies.seconds / period;
  return { period, share, rates: [share * Math.min(BOLTS_PER_SECOND, rates.hits)] };
}

// The share of the attacks each Warcry empowers, and any of them.
function empoweredShares(sheet, helpers, uses) {
  const shares = {};
  let none = sheet[SLOT.allEmpowered] > 0 ? 0 : 1;
  for (const helper of helpers) {
    if (helper.empowers > 0) {
      const share = uses > 0 ? Math.min(1, helper.empowers / helper.period / uses) : 0;
      shares['empowered:' + helper.name] = share;
      none *= 1 - share;
    } else if (helper.share) {
      shares['empowered:' + helper.name] = helper.share; // a buff on every attack, not an empowered one
    }
  }
  shares.empowered = 1 - none;
  return shares;
}

// ---------- second attacks that hit by themselves: Tempest Bell and Molten Fissures beside another skill ----------
// The boss stays by the bell, or over the fissures, for this share of their time: judged, as for Aftershocks.
const STAYS_BY = 0.75;

function swingTime(sheet, build, helper) {
  return 1 / usesPerSecond(sheet, { ...build, skill: { attack: true, ...helper.swing } }, build.weapon).rate;
}

// {period, castTime, rates: how often each of its hits lands, a second}.
function strikingUse(sheet, build, helper, rates) {
  const castTime = swingTime(sheet, build, helper);
  if (helper.trap) {
    return { castTime, ...trapUse(sheet, helper) };
  }
  return helper.bell ? { castTime, ...bellUse(sheet, helper, rates) } : { castTime, ...fissuresUse(sheet, helper) };
}

// Another trap thrown whenever it is ready again. A cloud is thrown when the last one ends, and what is worked out for it is a second of it.
function trapUse(sheet, { cooldown, keeps }) {
  const ready = cooldown / Math.max(0.1, 1 + sheet[SLOT.incCooldown] / 100);
  const period = Math.max(ready, keeps ?? 0);
  return { period, rates: [keeps ? Math.min(1, keeps / period) : 1 / period] };
}

// A Strike that hits gives one Combo, however many times it hits. The next bell comes when there is Combo for it and the last one is gone.
function bellUse(sheet, { bell, cooldown }, rates) {
  const hits = Math.max(0.01, rates.hits);
  const combo = Math.max(0.01, Math.min(rates.uses, hits)) * (1 + sheet[SLOT.comboExtra] / 100);
  const standing = Math.min(bell.seconds, bell.hits / hits);
  const period = Math.max(bell.combo / combo, standing, cooldown);
  return { period, rates: [1 / period, STAYS_BY * standing * Math.min(hits, 1 / bell.every) / period] };
}

// As many as are to be kept are made at once, and again when they run out, over a fight.
function fissuresUse(sheet, { fissures }) {
  const casts = Math.ceil(FIGHT_SECONDS / fissures.seconds) * fissures.kept;
  const standing = Math.min(fissures.limit + sheet[SLOT.fissureLimit], fissures.kept * (1 + sheet[SLOT.moreFissures] / 100));
  return { period: FIGHT_SECONDS / casts, rates: [casts / FIGHT_SECONDS], standing };
}

// Whether the helper works beside this skill: held in the same hands, and set off by its kind of attack.
export function strikesBeside(helper, skill, weaponClass) {
  if (helper.readies) {
    return readiesFor(helper, skill, weaponClass);
  }
  return helper.page !== skill.page && skill.attack && !skill.form && skill.tags.includes(helper.setOffBy) && helper.weapons.includes(weaponClass);
}

// What each of its hits deals: [damage], with the build's passives and gear and no supports.
function helperHitsOf(build) {
  const measured = {};
  for (const helper of build.helpers || []) {
    if (helper.hits) {
      const supports = helper.trap ? build.supports.filter(support => supportsTrap(support, helper.hits[0])) : [];
      measured[helper.name] = helper.hits.map(hit => grantedUse(build, hit, supports).dealt);
    }
  }
  return measured;
}

function addHelperHits(sheet, damage, build, helpers) {
  for (const { name, rates, standing } of helpers) {
    const dealt = build.helperHits?.[name];
    if (!rates || !dealt) {
      continue;
    }
    const [first, second] = rates;
    const others = second ?? (standing ?? 0) * STAYS_BY * (damage.uses + aftershocksByThemselves(sheet, helpers));
    const dps = (first * dealt[0] + others * (dealt[1] ?? 0)) * (1 + damage.shock.more);
    damage.granted.push({ name, rate: first + others, dps });
    damage.dps += dps;
  }
}

// Everything that gives charges: {kind: [{perSecond, amount}]}, and the time and mana the helpers take.
function chargeGains(sheet, build, rates) {
  const gains = Object.fromEntries(CHARGE_KINDS.map(kind => [kind, []]));
  const give = (kind, perSecond, amount) => gains[kindGained(sheet, kind)].push({ perSecond, amount });
  let time = 0;
  let mana = 0;
  const helpers = [];
  for (const helper of build.helpers || []) {
    if (helper.readies) {
      continue; // below, once it is known what charges there are
    }
    if (helper.perPower) {
      const { period, castTime, empowers } = warcryUse(sheet, helper, rates);
      time += castTime / period;
      mana += helper.cost / period;
      helpers.push({ name: helper.name, period, empowers });
      continue;
    }
    if (helper.sets) {
      const period = swingTime(sheet, build, helper) / helper.share;
      time += helper.share;
      mana += helper.cost / period;
      helpers.push({ name: helper.name, period, isSetter: true });
      continue;
    }
    if (helper.hits) {
      const { period, castTime, rates: hitRates, standing } = strikingUse(sheet, build, helper, rates);
      time += castTime / period;
      mana += helper.cost / period;
      helpers.push({ name: helper.name, period, rates: hitRates, standing });
      continue;
    }
    const { period, gives } = helperPeriod(sheet, build, helper, rates);
    time += helper.castTime / period;
    mana += helper.cost / period;
    helpers.push({ name: helper.name, period });
    if (gives && helper.gives) {
      give(helper.gives, 1 / period, helper.amount);
      if (sheet[SLOT.anotherInfusion] > 0 && INFUSIONS.includes(helper.gives)) {
        for (const other of INFUSIONS.filter(kind => kind !== helper.gives)) {
          give(other, 0.5 / period, helper.amount); // one of the two others, at random
        }
      }
    }
  }
  const { spends } = build.skill;
  if (spends?.opener) {
    give(spends.kind, 1 / FIGHT_SECONDS, mostCharges(sheet, spends.kind)); // once a fight, all it can hold
    time += spends.opener.seconds / FIGHT_SECONDS;
  }
  for (const kind of CHARGE_KINDS) {
    const perHit = (chargeValue(sheet, 'chargeOnHit', kind) + chargeValue(sheet, 'chargeOnCrit', kind) * rates.crit) / 100;
    if (chargeValue(sheet, 'chargePerSecond', kind) > 0) {
      give(kind, chargeValue(sheet, 'chargePerSecond', kind), 1);
    }
    if (perHit > 0 && kindGained(sheet, kind) !== spends?.notGained) {
      give(kind, rates.hits * Math.min(1, perHit), 1);
    }
  }
  const taken = {};
  for (const helper of (build.helpers || []).filter(one => one.readies)) {
    const use = readiedUse(sheet, build, helper, rates, gains);
    if (use === null) {
      continue; // what it needs never comes
    }
    time += helper.castTime / use.period;
    mana += helper.cost / use.period;
    helpers.push({ name: helper.name, ...use });
    if (use.charges > 0) {
      taken[helper.readies.charge] = (taken[helper.readies.charge] ?? 0) + 1 / use.period;
    }
  }
  return { gains, give, time, mana, helpers, taken };
}

function supplyOfKind(sheet, kind, gains) {
  if (chargeValue(sheet, 'chargeNotGained', kind) > 0) {
    return { perSecond: 0, atOnce: 0 };
  }
  return supplyOf(gains, mostCharges(sheet, kind), chargeValue(sheet, 'chargeExtra', kind));
}

function mostCharges(sheet, kind) {
  return Math.max(0, CHARGE_KINDS_POE2[kind].maximum + chargeValue(sheet, 'chargeMaximum', kind));
}

function isSpent(sheet, kind) {
  const none = INFUSIONS.includes(kind) ? sheet[SLOT.infusionsNotSpent] : sheet[SLOT.chargesNotSpent];
  return none === 0 && chargeValue(sheet, 'chargeNotSpent', kind) === 0;
}

// A figure given for 0, 1, 2... charges, between and past the ones listed.
function atCharges(values, count) {
  if (!values) {
    return 1;
  }
  const low = Math.min(Math.floor(count), values.length - 2);
  return values[low] + (values[low + 1] - values[low]) * (count - low);
}

function hitsWithCharges(sheet, spends, spent) {
  if (!spends || spent === 0) {
    return atCharges(spends?.hits, 0);
  }
  const counted = spent + chargeValue(sheet, 'chargeCountedMore', spends.kind);
  const doubled = clamp(chargeValue(sheet, 'chargeDoubled', spends.kind) / 100, 0, 1);
  return (1 - doubled) * atCharges(spends.hits, counted) + doubled * atCharges(spends.hits, 2 * counted);
}

// How the main skill spends its own kind of charge: uses with charges, uses without, and how many each has.
function ownSpending(sheet, build, supply, rate, freeTime) {
  const { spends } = build.skill;
  if (!spends || !isSpent(sheet, spends.kind)) {
    return { spent: 0, perSecond: 0, others: spends?.needs ? 0 : rate * freeTime };
  }
  const timeOf = spent => atCharges(spends.time, spent) / rate;
  return spendAll(supply, { most: spends.one ? 1 : mostCharges(sheet, spends.kind), keep: chargeValue(sheet, 'chargeKept', spends.kind) / 100,
    needs: spends.needs, freeTime, timeOf });
}

// ---------- banners ----------
// 100 Glory puts one down for 10 seconds. An attack hit gives the enemy's Power as Glory, half of it on a unique, and goes on giving
// it while the banner stands (poe2wiki.net/wiki/War_Banner and /wiki/Glory).
const BANNER = { glory: 100, each: BOSS_POWER / 2, seconds: 10, castTime: 0.5 };

function bannerSeconds(sheet) {
  return BANNER.seconds * Math.max(0.1, 1 + sheet[SLOT.bannerDuration] / 100);
}

// The share of the fight a banner stands and you stand by it, with what makes its aura stronger.
function bannerShare(sheet, build, hits) {
  if (build.isOpening) {
    return Math.max(0, 1 + sheet[SLOT.bannerMagnitude] / 100); // put down just before
  }
  const fromHits = build.skill.attack && !actsByProxy(build.skill) ? hits * BANNER.each * Math.max(0, 1 + sheet[SLOT.bannerGlory] / 100) : 0;
  const perSecond = fromHits + sheet[SLOT.bannerGloryPerSecond];
  if (perSecond <= 0) {
    return 0;
  }
  const gathering = BANNER.glory / perSecond;
  const standing = Math.min(1, bannerSeconds(sheet) / gathering) * Math.max(0, 1 - gathering / FIGHT_SECONDS); // none until the first is paid for
  return standing * IN_AURA_SHARE * Math.max(0, 1 + sheet[SLOT.bannerMagnitude] / 100);
}

// Everything about one round: rates are the hits, crits and uses of the round before.
function resourcesOf(sheet, build, { rate, most }, rates) {
  const { skill } = build;
  const { gains, give, time, mana, helpers, taken } = chargeGains(sheet, build, rates);
  const banners = build.buffs.filter(buff => buff.banner).length * BANNER.castTime / bannerSeconds(sheet);
  const unleashing = unleashesPerSecond(sheet, build) * (grantedByWeapon(build).unleash?.castTime ?? 0);
  const freeTime = Math.min(clamp(1 - time - curseTime(sheet, build) - sheet[SLOT.timeTaken] / 100 - setUpTime(sheet, build) - unleashing - banners, 0.05, 1), most / rate);
  const supplies = {};
  const events = {}; // times a second that a charge of the kind is spent
  let own = { spent: 0, perSecond: 0, others: rate * freeTime };
  const spendKind = kind => {
    supplies[kind] = supplyOfKind(sheet, kind, gains[kind]);
    events[kind] = taken[kind] ?? 0; // by the skills that make others stronger
    if (skill.spends?.kind === kind) {
      own = ownSpending(sheet, build, supplies[kind], rate, freeTime);
      events[kind] = own.perSecond;
    } else if (chargeValue(sheet, 'chargeSpentByUse', kind) > 0 && isSpent(sheet, kind)) {
      events[kind] = rate * freeTime * shareWithOneToSpend(supplies[kind], rate * freeTime, chargeValue(sheet, 'chargeKept', kind) / 100);
    }
  };
  INFUSIONS.forEach(spendKind);
  if (sheet[SLOT.powerFromInfusion] > 0) {
    give('power', INFUSIONS.reduce((total, kind) => total + events[kind], 0), 1);
  }
  const uses = own.perSecond + own.others;
  const rage = rageFigures(sheet, build, rates, uses, give);
  PLAIN_CHARGES.forEach(spendKind);
  const darkness = darknessFigures(sheet, uses);
  const known = { sheet, supplies, events, gains, uses: own.perSecond + own.others, rage, darkness };
  const blades = bladesStanding(sheet, build, known.uses, helpers);
  const shares = { ...lateShares(known), ...empoweredShares(sheet, helpers, known.uses), boosted: boostedShareOf(sheet, build, known.uses), banner: bannerShare(sheet, build, rates.hits),
    opening: build.isOpening ? 1 : 0, jagged: jaggedGroundUptime(sheet, build, known), ...bladesNear(blades) };
  return { own, uses: known.uses, repeats: helpers.reduce((total, helper) => total + (helper.repeats ?? 0), 0), helpers, mana, rage, darkness, supplies, events, shares, amounts: { ...lateAmounts(known), blades } };
}

// Darkness (poe2wiki.net/wiki/Darkness): attacks from Stealth spend it for 3% more damage a point. A boss sees through Stealth at once, so only the
// support that spends 30 of it "to count as Attacking from Stealth" makes any here. {spentShare: of the uses, more: percent, on those}.
const DARKNESS_EACH = 3;

function darknessFigures(sheet, uses) {
  const each = sheet[SLOT.darknessSpent];
  const gained = sheet[SLOT.valourRegeneration] > 0 ? 0 : sheet[SLOT.darknessRegeneration];
  if (each <= 0 || gained <= 0 || uses <= 0) {
    return { spentShare: 0, more: 0 };
  }
  return { spentShare: Math.min(1, gained / (each * uses)), more: each * DARKNESS_EACH * Math.max(0, 1 + sheet[SLOT.darknessEffect] / 100) * sheet[SLOT.moreDarknessEffect] };
}

// Rage as the first use of a fight finds it: the maximum, less what that use spends.
function fullRage(most, each) {
  const isPaid = each > 0 && most >= each;
  return { average: isPaid ? most - each : most, spentShare: isPaid ? 1 : 0, atMost: isPaid ? 0 : 1 };
}

function rageFigures(sheet, build, rates, uses, give) {
  const { skill } = build;
  const most = (RAGE_MAXIMUM + sheet[SLOT.rageMaximum]) * sheet[SLOT.moreRageMaximum];
  const onHit = skill.attack ? Math.min(RAGE_GAINS_A_SECOND, rates.hits) * sheet[SLOT.rageOnHit] : 0;
  // Valour, Darkness and Rage share one place: with either of the others kept, no Rage is counted.
  const isTaken = sheet[SLOT.valourRegeneration] > 0 || darknessFigures(sheet, uses).spentShare > 0;
  const gained = isTaken ? 0 : onHit + sheet[SLOT.rageRegeneration] + most * sheet[SLOT.rageRegenerationShare] / 100;
  const each = sheet[SLOT.rageSpent] * (1 - clamp(sheet[SLOT.rageNotSpent], 0, 100) / 100) + (skill.rageUse?.points ?? 0);
  const isFull = build.isOpening && !isTaken && (gained > 0 || skill.spends.opener.rage);
  const rage = isFull ? fullRage(most, each) : rageOf({ most, gained, spendWanted: each * uses, seconds: FIGHT_SECONDS });
  if (skill.form === 'bear' && rage.spentShare > 0) {
    give('endurance', rage.spentShare * each * uses / RAGE_FOR_ENDURANCE, 1);
  }
  return { ...rage, most, gained, effect: sheet[SLOT.noRageEffect] > 0 ? 0 : rage.average * Math.max(0, 1 + sheet[SLOT.rageEffect] / 100) };
}

// The share of the fight each condition about charges and Rage holds.
function lateShares({ sheet, supplies, events, gains, uses, rage, darkness }) {
  const shares = { 'spent:darkness': darkness.spentShare, 'spent:rage': rage.spentShare, maximumRage: rage.atMost, belowMaximumRage: 1 - rage.atMost };
  let anyInfusionSpent = 0;
  for (const kind of CHARGE_KINDS) {
    const regulated = sheet[SLOT.chargeRegulation] > 0 && PLAIN_CHARGES.includes(kind) ? Math.min(1 / REGULATION_SECONDS, supplies[kind].perSecond) : 0;
    const spending = events[kind] + regulated;
    const gaining = gains[kind].reduce((total, gain) => total + gain.perSecond, 0);
    shares['spent:' + kind] = uses > 0 ? Math.min(1, events[kind] / uses) : 0;
    shares['spentLately:' + kind] = Math.min(1, spending * LONG_AGO_SECONDS);
    shares['spentRecently:' + kind] = Math.min(1, spending * RECENTLY_SECONDS);
    shares['gainedRecently:' + kind] = supplies[kind].perSecond > 0 ? Math.min(1, gaining * RECENTLY_SECONDS) : 0;
    // Charges the skill spends are gone as soon as they come.
    shares['has:' + kind] = events[kind] > 0 || supplies[kind].perSecond <= 0 ? 0 : Math.min(1, gaining * CHARGE_KINDS_POE2[kind].seconds);
    anyInfusionSpent += INFUSIONS.includes(kind) ? spending : 0;
  }
  shares['spentRecently:infusion'] = Math.min(1, anyInfusionSpent * RECENTLY_SECONDS);
  shares['has:charge'] = Math.max(...PLAIN_CHARGES.map(kind => shares['has:' + kind]));
  shares['has:infusion'] = Math.max(...INFUSIONS.map(kind => shares['has:' + kind]));
  return shares;
}

function lateAmounts({ sheet, supplies, events, gains, rage }) {
  const amounts = { rage: rage.effect, rageHeld: rage.average };
  for (const kind of PLAIN_CHARGES) {
    const isKept = events[kind] === 0 && gains[kind].some(gain => gain.perSecond * CHARGE_KINDS_POE2[kind].seconds >= 1);
    amounts['charges ' + kind] = isKept && supplies[kind].perSecond > 0 ? mostCharges(sheet, kind) : 0;
  }
  return amounts;
}

// "40% more Skill Speed when consuming": only some uses are that much shorter.
function speedOverUses(value, share) {
  return 100 * (1 / (1 - share + share / Math.max(0.1, 1 + value / 100)) - 1);
}

// Into the Breach: each purple flame held gives 7% of damage as extra chaos damage, and the flames have 50% more effect at gem level 20
// (poe2wiki.net/wiki/Into_the_Breach). Picking them up while you fight a boss isn't counted, only what is held at the start.
const FLAME = { each: 7, levelEffect: 50 };

function flameDamage(sheet) {
  return sheet[SLOT.purpleFlames] * FLAME.each * (1 + (FLAME.levelEffect + sheet[SLOT.remnantEffect]) / 100);
}

function withLateEffects(sheet, build, resources) {
  const changed = copyOfSheet(sheet);
  if (build.isOpening) {
    change(changed, SLOT.extraOfAll + CHAOS, flameDamage(sheet));
  }
  for (const effect of sheet.late) {
    const share = lateUptime(effect.condition, resources);
    let uptime = share;
    if (effect.stat === 'speed' && effect.kind === 'more' && effect.condition.startsWith('spent:')) {
      uptime = speedOverUses(effect.value, share) / effect.value;
    }
    for (const [place, value] of changesFor(effect, build.context, () => uptime)) {
      change(changed, place, value);
    }
  }
  if (build.skill.attack && resources.rage.effect > 0) {
    for (let type = 0; type < TYPE_COUNT; type += 1) {
      change(changed, SLOT.moreDamage + type, resources.rage.effect); // 1% more attack damage for each point
    }
  }
  for (let type = 0; type < TYPE_COUNT; type += 1) {
    change(changed, SLOT.moreDamage + type, resources.darkness.more * resources.darkness.spentShare);
  }
  return changed;
}

function usesResources(sheet, build) {
  return Boolean(build.skill.spends || build.skill.rageUse) || sheet[SLOT.darknessSpent] > 0 || (build.helpers || []).length > 0 || sheet.late.length > 0
    || sheet[SLOT.boostsPerSecond] > 0 || sheet[SLOT.boostedShare] > 0 || sheet[SLOT.rageOnHit] > 0 || sheet[SLOT.rageRegeneration] > 0 || sheet[SLOT.rageRegenerationShare] > 0;
}

// The sheet with what charges, Infusions and Rage add, and the uses they leave: {sheet, resources}. What they give raises the
// hits that give them, so it is worked out a few times over, from none.
function withResources(plain, build) {
  const weapon = build.skill.attack ? build.weapon : null;
  const { skill } = build;
  let sheet = plain;
  let rates = null;
  let resources = null;
  const isInvolved = usesResources(plain, build);
  for (let round = 0; round < (isInvolved ? LATE_ROUNDS : 1); round += 1) {
    const speed = usesPerSecond(sheet, build, weapon);
    const rate = Math.min(speed.rate, speed.most);
    if (isInvolved) {
      const accuracy = hitChance(sheet, build, attributesOf(sheet, build), build.monster);
      const uses = resources ? resources.uses : rate;
      const hits = resources ? hitsOfUses(build, resources, sheet) : hitsOfUses(build, { uses: rate, own: { spent: 0, perSecond: 0, others: rate } }, sheet);
      const landing = actsByProxy(skill) ? 0 : skill.spends?.strikes && resources ? Math.min(hits, resources.uses * 2) : hits; // strikes a fraction of a second apart
      rates = { ...speed, uses, hits: landing * accuracy.chance, crit: critFigures(sheet, build, weapon, accuracy.excess).chance / 100 };
    } else {
      rates = { ...speed, uses: rate, hits: 0, crit: 0 };
    }
    resources = resourcesOf(sheet, build, speed, rates);
    if (isInvolved) {
      sheet = withLateEffects(plain, build, resources);
    }
  }
  if (isInvolved) {
    resources = resourcesOf(sheet, build, usesPerSecond(sheet, build, weapon), rates);
  }
  return { sheet, resources };
}

function totemsOut(sheet) {
  return 1 + sheet[SLOT.totems]; // every totem skill says "Limit 1 Totem"
}

// The minions that the Spirit left by the buffs pays for: {count, share, attacking}. The planner is told of the part of one more
// that is already paid for (share), so that a step towards it isn't worth nothing; what is shown counts whole minions.
function minionsOut(sheet, build) {
  const factor = reservationFactor(sheet);
  let left = spiritOf(sheet);
  const factors = { reservationFactor: factor, companionFactor: companionFactor(sheet) };
  for (const buff of build.buffs) {
    left -= spiritCost(buff, factors);
  }
  left -= Math.ceil(curseSpirit(build) * factor);
  const ofSupports = build.supports.reduce((product, support) => product * (support.reservationMultiplier ?? 100) / 100, 1);
  const each = Math.max(1, Math.ceil(build.skill.spirit * ofSupports * (build.skill.pack ? companionFactor(sheet) : factor / Math.max(0.1, 1 + sheet[SLOT.minionEfficiency] / 100))));
  const share = Math.max(0, left) / each;
  if (build.skill.pack) {
    const { pack } = build.skill; // one pack, however much Spirit is left
    const count = share >= 1 ? pack : 0;
    return { count, share: Math.min(1, share) * pack, each, attacking: count * PROXY_UPTIME };
  }
  return { count: Math.floor(share), share, each, attacking: Math.floor(share) * PROXY_UPTIME };
}

// Now and Again: a spell may be cast once more in the same use, which takes 5% longer (poe2wiki.net/wiki/Repeat), or come down on the same place again
// (Echo, in the game's tooltip of Cascadable). One that repeats doesn't echo.
const REPEAT_TAKES = 0.05;

function repeatedUses(sheet, skill) {
  const repeats = skill.repeatable ? clamp(sheet[SLOT.repeatChance], 0, 100) / 100 : 0;
  const echoes = skill.types?.includes('Cascadable') ? clamp(sheet[SLOT.echoChance], 0, 100) / 100 : 0;
  return (1 + repeats + (1 - repeats) * echoes) / (1 + REPEAT_TAKES * repeats);
}

// Cyclone's blood waves, as a share of what its spins deal. Attack speed brings them faster, the weapon's own doesn't.
function bloodWaves(sheet, build, weapon) {
  const { blood, stance } = build.skill;
  if (!blood || (!stance && sheet[SLOT.bloodSoaked] === 0)) {
    return 0;
  }
  const wavesPerSpin = 1 / (blood.every * (weapon?.speed ?? 1) * (build.skill.speed ?? 100) / 100);
  return wavesPerSpin * blood.mult / build.skill.levels[20].mult;
}

// How many hits' worth of damage a second the uses give on one enemy (scripts/build_poe2_builds.py, hit_figures).
function hitsOfUses(build, resources, sheet) {
  const { skill } = build;
  const { own } = resources;
  let uses = own.perSecond * hitsWithCharges(sheet, skill.spends, own.spent) + (own.others + (resources.repeats ?? 0)) * hitsWithCharges(sheet, skill.spends, 0);
  if (skill.rageUse && resources.rage) {
    uses *= 1 + resources.rage.spentShare * (skill.rageUse.hits - 1);
  }
  if (skill.lasting) {
    return uses * skill.lasting.seconds * skill.lasting.hits;
  }
  uses += sealedRepeats(sheet, build, uses);
  uses += unleashesPerSecond(sheet, build) * (grantedByWeapon(build).unleash?.repeats ?? 0);
  uses *= dualWielding(build)?.hits ?? 1;
  uses *= build.isTriggered ? 1 : repeatedUses(sheet, skill);
  uses *= moreFromSomeAttacks(sheet, build, resources.shares?.boosted ?? 0);
  uses *= strikesChanged(sheet, skill, resources.shares?.boosted ?? 0).damage;
  uses *= moreProjectiles(sheet, skill);
  uses *= explosionsPerThrow(sheet, skill);
  if (skill.minion) {
    uses *= minionsOut(sheet, build).attacking;
  }
  if (skill.totem) {
    uses *= totemsOut(sheet) * PROXY_UPTIME;
  }
  return (uses + (skill.freeRepeats ?? 0)) * (skill.shareOfUse ?? 1) + moltenAftershocks(sheet, build, resources);
}

// ---------- traps ----------
// How often traps go off for one throw: each extra one, and those that rearm once more. Several under one boss go off one after the other
// (poe2db.tw/us/Traps); no source says whether a rearmed trap can rearm again, so it isn't counted.
function explosionsPerThrow(sheet, { trap }) {
  return trap ? (1 + sheet[SLOT.extraTraps]) * (1 + clamp(sheet[SLOT.trapRearm], 0, 100) / 100) : 1;
}

// ---------- extra projectiles ----------
// How many times the damage of a use, for the skills where one more projectile hits the same enemy (MORE_PROJECTILES in scripts/build_poe2_builds.py).
function moreProjectiles(sheet, { moreProjectiles: rule }) {
  const extra = sheet[SLOT.projectiles];
  if (!rule || extra <= 0) {
    return 1;
  }
  if (rule.as === 'gathers') { // each Ember is stronger than the one before
    return (1 + rule.each / 100 * (rule.of + extra - 1) / 2) / (1 + rule.each / 100 * (rule.of - 1) / 2);
  }
  return (rule.of + extra) / rule.of;
}

// More Embers share the seconds they hover.
function gatheredMore(sheet, { moreProjectiles: rule }) {
  return rule?.as === 'gathers' ? (rule.of + Math.max(0, sheet[SLOT.projectiles])) / rule.of : 1;
}

// ---------- Jagged Ground ----------
function detonationFactor(sheet) {
  return Math.max(0.1, 1 + sheet[SLOT.detonationTime] / 100) * sheet[SLOT.moreDetonationTime];
}

// "Detonations from supported Skills deal 35% more Damage": the whole hit of a grenade, but only the Aftershock of Earthquake (eruptions).
function ofDetonation(sheet, skill) {
  return skill.types?.includes('DetonatesAfterTime') && !skill.jagged ? sheet[SLOT.moreDetonationDamage] : 1;
}

// How long one patch lies there: until it erupts, or its duration.
function jaggedSeconds(sheet, { seconds, limit }) {
  return seconds * (limit ? detonationFactor(sheet) : Math.max(0.1, 1 + sheet[SLOT.jaggedDuration] / 100));
}

// The share of the time the boss stands on Jagged Ground the skill leaves.
function jaggedGroundUptime(sheet, { skill }, { uses, rage }) {
  const { jagged } = skill;
  if (!jagged) {
    return 0;
  }
  const made = uses * (jagged.byRage ? rage.spentShare : 1);
  return jagged.lands * Math.min(1, made * jaggedSeconds(sheet, jagged));
}

// Earthquake's Jagged Ground erupts by itself, and no more is made while the most patches lie there. What that adds, over the damage of the uses'
// own hits. Those later hits aren't counted among the hits a second, so nothing gained "on Hit" and no ailment comes of them.
function eruptions(sheet, { skill }, { uses }) {
  const { jagged } = skill;
  if (!jagged?.strength || uses <= 0) {
    return 0;
  }
  const leaving = Math.min(1, jagged.limit / jaggedSeconds(sheet, jagged) / uses);
  const slams = 1 + AFTERSHOCK_LANDS * Math.max(0, sheet[SLOT.aftershock]) / 100 * (skill.aftershockDamage ?? 1);
  return leaving * jagged.strength * jagged.lands * sheet[SLOT.moreDetonationDamage] / slams;
}

// ---------- Buried Blades ----------
function bladesOfOthers(helpers) {
  return helpers.filter(helper => helper.isSetter).reduce((total, helper) => total + 1 / helper.period, 0);
}

// How many of the build's Buried Blades stand there, on average. Those that a skill explodes gather and go: half of them.
function bladesStanding(sheet, { skill }, uses, helpers) {
  const { blades } = skill;
  if (!blades) {
    return 0;
  }
  const most = blades.limit + sheet[SLOT.bladeLimit];
  if (!blades.release) {
    return Math.min(most, uses * blades.perUse * blades.seconds);
  }
  const plunges = uses / (blades.release + 1);
  const left = bladesOfOthers(helpers) * Math.min(blades.seconds, 1 / Math.max(0.01, plunges));
  return Math.min(most, blades.perUse + left) / 2;
}

function bladesNear(count) {
  return { bladeNear: Math.min(1, count), fiveBladesNear: count >= FIVE_BLADES ? 1 : 0 };
}

const FIVE_BLADES = 5;

// Blade Plunge: the eruption of its own blade and the explosion of all, over the damage of its plunges. Held one attack time longer the blades are
// primed; the better way of the two is counted. As above, these aren't counted among the hits a second.
function bladeExplosions(sheet, { skill }, { uses, helpers = [] }) {
  const { blades } = skill;
  if (!blades?.release || uses <= 0) {
    return 0;
  }
  const damageWith = (attackTimes, more) => {
    const perSecond = uses / attackTimes;
    const room = blades.limit + sheet[SLOT.bladeLimit] - blades.perUse;
    const left = Math.min(room, bladesOfOthers(helpers) * Math.min(blades.seconds, 1 / perSecond));
    return perSecond * (1 + blades.near * blades.eruption + more * blades.explosion * (blades.near + blades.lands * left));
  };
  const best = Math.max(damageWith(blades.release, 1), damageWith(blades.release + 1, blades.primed));
  return best / (uses / blades.release) - 1;
}

// The skill's own Molten Fissures that Aftershock by themselves (Cataclysm), at a Warcry (Kaom's Roar) or at another Slam, in hits a second.
function moltenAftershocks(sheet, build, { uses, helpers = [] }) {
  const { molten } = build.skill;
  if (!molten) {
    return 0;
  }
  const perSecond = aftershocksByThemselves(sheet, helpers);
  if (perSecond === 0) {
    return 0;
  }
  const made = uses * (build.skill.shareOfUse ?? 1) * (1 + sheet[SLOT.moreFissures] / 100);
  const standing = Math.min(molten.limit + sheet[SLOT.fissureLimit], made * molten.seconds);
  return standing * perSecond * molten.lands * build.skill.aftershockDamage * (dualWielding(build)?.hits ?? 1);
}

function aftershocksByThemselves(sheet, helpers) {
  const shouts = sheet[SLOT.warcryFissures] > 0 ? helpers.filter(helper => helper.empowers !== undefined) : [];
  return sheet[SLOT.fissureAftershocks] + [...shouts, ...helpers.filter(helper => helper.isSetter)].reduce((total, helper) => total + 1 / helper.period, 0);
}

// "Inherent bonuses gained from Attributes are doubled".
function inherentFactor(sheet) {
  return sheet[SLOT.doubleInherent] > 0 ? 2 : 1;
}

// The boss's evasion with what Blind and Maim take off it.
function hitChance(sheet, build, attributes, monster, debuffs = null) {
  if (!build.skill.attack) {
    return { accuracy: 0, chance: 1, excess: 0 };
  }
  const flat = ACCURACY_PER_LEVEL * build.level - otherHandsAccuracy(build) + ACCURACY_PER_DEXTERITY * inherentFactor(sheet) * attributes.dex + sheet[SLOT.flatAccuracy];
  const accuracy = scaled(sheet, flat, 'incAccuracy', 'moreAccuracy');
  const chance = (1.25 * accuracy) / (accuracy + 0.3 * monster.evasion * (debuffs?.evasionLeft ?? 1));
  return { accuracy, chance: sheet[SLOT.alwaysHits] > 0 ? 1 : clamp(chance, 0.05, 1), excess: 100 * Math.max(0, chance - 1) };
}

// One ailment on the boss: a share of the hit as damage every second, as many at once as the limit and the hits allow.
// A critical hit's is stronger, by the hit and by what counts "with Critical Hits": {increased, more} in onCrit.
// Where one runs at a time the strongest does, so a critical hit's isn't replaced by the weaker ones after it.
function ailmentDps(sheet, rule, options) {
  const { sourceHit, crit, onCrit, chance, hitsPerSecond, increased, more, stacks, taken, speed, duration = 1, isCloud = false } = options;
  const faster = 1 + speed / 100;
  const hitsInTime = hitsPerSecond * rule.seconds * duration / faster; // the same damage in less time
  const critShare = crit.chance / 100;
  const strengthOf = (hitMultiplier, addedIncrease, times) => hitMultiplier * Math.max(0, 1 + (increased + addedIncrease) / 100) * times;
  const usual = strengthOf(1, 0, more);
  const critical = strengthOf(1 + crit.bonus / 100, onCrit.increased, onCrit.more);
  let running; // the strength of all that run at once
  if (isCloud) {
    running = Math.min(1, hitsInTime) * ((1 - critShare) * usual + critShare * critical); // whether a cloud's poison is critical is taken as rolled once a cloud
  } else if (stacks > 1) {
    running = Math.min(stacks, hitsInTime * chance / 100) * ((1 - critShare) * usual + critShare * critical);
  } else {
    const anyShare = shareOverFight(chance / 100, hitsInTime, hitsPerSecond);
    const criticalShare = shareOverFight(chance / 100 * critShare, hitsInTime, hitsPerSecond);
    running = criticalShare * critical + (anyShare - criticalShare) * usual;
  }
  return sourceHit * (rule.share / 100) * running * faster * taken;
}

function durationOf(sheet, increased, more) {
  return Math.max(0.1, 1 + sheet[SLOT[increased]] / 100) * sheet[SLOT[more]];
}

// "Deals damage 10% faster" ends the ailment that much sooner too.
function fasterOf(sheet, speed) {
  return 1 + sheet[SLOT[speed]] / 100;
}

// Bleeding: the damage it is made of, before what the enemy takes off, and only the strongest one deals damage: {dps, uptime}.
function bleedFigures(sheet, build, hit, crit, hitsPerSecond, lowered) {
  const byElements = sheet[SLOT.bleedByElemental] > 0;
  let source = hit[PHYSICAL];
  if (byElements || sheet[SLOT.bleedByFire] > 0) {
    source += hit[FIRE];
  }
  if (byElements || sheet[SLOT.bleedByCold] > 0) {
    source += hit[COLD];
  }
  if (byElements) {
    source += hit[LIGHTNING];
  }
  if (build.skill.poisonOnly || sheet[SLOT.noBleed] > 0 || source <= 0) {
    return { dps: 0, uptime: 0, chance: 0 };
  }
  const reload = sheet[SLOT.finalBoltBleeds] > 0 ? reloadOf(sheet, build, build.weapon) : null;
  const ofFinalBolt = reload ? 1 / reload.shots : 0;
  const chance = 1 - (1 - clamp(sheet[SLOT.bleedChance], 0, 100) / 100) * (1 - ofFinalBolt);
  const aggravated = sheet[SLOT.aggravatedBleeding] > 0 ? 1 : clamp(sheet[SLOT.aggravateChance], 0, 100) / 100;
  const aggravatedOnCrit = sheet[SLOT.aggravateOnCrit] > 0 ? 1 : aggravated;
  const rule = sheet[SLOT.shortBleeding] > 0 ? SHORT_BLEED : BLEED;
  const duration = durationOf(sheet, 'incBleedDuration', 'moreBleedDuration');
  const dps = ailmentDps(sheet, rule, { sourceHit: source, crit, chance: 100 * chance, hitsPerSecond, duration, increased: sheet[SLOT.incBleed],
    onCrit: { increased: sheet[SLOT.incCritBleed], more: sheet[SLOT.moreBleed] * (1 + aggravatedOnCrit) }, more: sheet[SLOT.moreBleed] * (1 + aggravated), speed: sheet[SLOT.bleedSpeed], stacks: 1,
    taken: sheet[SLOT.bleedIsFire] > 0 ? 1 - resistanceLeft(FIRE, lowered) : 1 });
  return { dps, chance, uptime: shareOverFight(chance, hitsPerSecond * rule.seconds * duration / fasterOf(sheet, 'bleedSpeed'), hitsPerSecond) };
}

// Ignite: its chance and how strong it is come from the same damage. The average hit's ignite is counted, though the strongest of
// several is the one that burns.
function igniteFigures(sheet, hit, crit, hitsPerSecond, monster, lowered) {
  const isSwapped = sheet[SLOT.swappedAilments] > 0; // The Three Dragons: cold ignites, fire shocks and lightning freezes
  const source = isSwapped ? hit[COLD] : (hit[FIRE] + (sheet[SLOT.igniteByCold] > 0 ? hit[COLD] : 0) + (sheet[SLOT.igniteByChaos] > 0 ? hit[CHAOS] : 0));
  if (sheet[SLOT.noIgnite] > 0 || source <= 0 || hitsPerSecond <= 0) {
    return { dps: 0, uptime: 0 };
  }
  const each = FLAMMABILITY.chance * source * crit.multiplier / monster.ailmentThreshold * Math.max(0, 1 + sheet[SLOT.flammability] / 100) * sheet[SLOT.moreFlammability];
  const chance = Math.min(100, each * Math.max(1, hitsPerSecond * FLAMMABILITY.seconds));
  const duration = durationOf(sheet, 'incIgniteDuration', 'moreIgniteDuration');
  const dps = ailmentDps(sheet, IGNITE, { sourceHit: source, crit, chance, hitsPerSecond, duration, increased: sheet[SLOT.incIgnite], more: sheet[SLOT.moreIgnite],
    onCrit: { increased: sheet[SLOT.incCritIgnite], more: sheet[SLOT.moreIgnite] },
    speed: sheet[SLOT.igniteSpeed], stacks: 1, taken: 1 - resistanceLeft(sheet[SLOT.igniteIsChaos] > 0 ? CHAOS : FIRE, lowered) });
  return { dps, uptime: shareOverFight(chance / 100, hitsPerSecond * IGNITE.seconds * duration / fasterOf(sheet, 'igniteSpeed'), hitsPerSecond) };
}

// The share of the fight the boss has Fully Broken Armour: broken bit by bit, then gone for 15 seconds, then from the start again.
function brokenArmourShare(sheet, takenByBoss, crit, hitsPerSecond, monster) {
  if (sheet[SLOT.noBreak] > 0 || hitsPerSecond <= 0) {
    return 0;
  }
  let each = sheet[SLOT.breakArmour];
  for (let type = 0; type < TYPE_COUNT; type += 1) {
    each += takenByBoss[DAMAGE_TYPES[type]] * crit.multiplier * sheet[SLOT.breakOfDamage + type] / 100;
  }
  each *= Math.max(0, 1 + sheet[SLOT.breakAmount] / 100) * sheet[SLOT.moreBreak];
  const breaking = monster.armour / (each * hitsPerSecond);
  const broken = BROKEN_ARMOUR.seconds * Math.max(0.1, 1 + sheet[SLOT.breakDuration] / 100);
  return each > 0 && breaking < FIGHT_SECONDS ? broken / (broken + breaking) : 0;
}

// Percent more damage of each type a hit deals while the armour is broken: physical, and what a passive adds to it.
function brokenMore(sheet) {
  const more = BROKEN_ARMOUR.more * Math.max(0, 1 + sheet[SLOT.brokenEffect] / 100);
  return DAMAGE_TYPES.map((name, type) => (type === PHYSICAL || sheet[SLOT.brokenTakes + type] > 0 ? more : 0));
}

function witheredStacks(sheet, hitsPerSecond) {
  const fromHits = hitsPerSecond * clamp(sheet[SLOT.witherChance], 0, 100) / 100 * WITHER.seconds;
  return WITHER_BUILDS_UP * Math.min(WITHER.most, fromHits + sheet[SLOT.witherStacks]);
}

// Blind and Maim: {blinded, maimed} as shares of the fight, and what they leave of the boss's evasion and accuracy.
function sightAndSpeed(sheet, build, hitsPerSecond) {
  const blinded = shareWithOne(clamp(sheet[SLOT.blindChance], 0, 100) / 100, hitsPerSecond * BLIND.seconds);
  const maimed = shareWithOne(clamp(sheet[SLOT.maimChance], 0, 100) / 100, hitsPerSecond * MAIM.seconds);
  const blindTakes = blinded * BLIND.less / 100 * Math.max(0, 1 + sheet[SLOT.blindEffect] / 100);
  return { blinded, maimed, evasionLeft: clamp(1 - blindTakes - maimed * MAIM.less / 100, 0, 1), accuracyLeft: clamp(1 - blindTakes, 0, 1) };
}

function chillUptime(sheet, takenByBoss, crit, hitsPerSecond, monster) {
  if (sheet[SLOT.noChill] > 0 || sheet[SLOT.swappedAilments] > 0) {
    return 0;
  }
  const ofHit = takenByBoss.cold / monster.ailmentThreshold;
  let chance = 0;
  if (ofHit >= CHILL.least) {
    chance = 1;
  } else if (ofHit * (1 + crit.bonus / 100) >= CHILL.least) {
    chance = crit.chance / 100;
  }
  return shareWithOne(chance, hitsPerSecond * CHILL.seconds);
}

// The share of the skill's mana cost that is paid from life, beside or instead of mana.
function lifeShareOfCost(sheet) {
  return (sheet[SLOT.costsLifeToo] > 0 ? 1 : 0) + (sheet[SLOT.costsLifeInstead] > 0 ? 1 : 0) + sheet[SLOT.manaCostAsLife] / 100;
}

function lifeCostOfUse(sheet, figures) {
  return lifeShareOfCost(sheet) * manaPerSecond(sheet, { cost: figures.cost }, 1);
}

// Atalui's Bloodletting: 2% of damage as extra physical damage for every 20 Life a use costs, up to 40%.
const BLOODLETTING = { life: 20, most: 40 };

function withPaidDamage(sheet, figures) {
  if (sheet[SLOT.physicalPerLifeCost] === 0) {
    return sheet;
  }
  const changed = copyOfSheet(sheet);
  const steps = Math.floor(lifeCostOfUse(sheet, figures) / BLOODLETTING.life);
  change(changed, SLOT.extraOfAll + PHYSICAL, Math.min(BLOODLETTING.most, steps * sheet[SLOT.physicalPerLifeCost]));
  return changed;
}

function damageFigures(plainSheet, build, attributes, monster, resources) {
  const weapon = build.skill.attack ? build.weapon : null;
  const gemLevel = build.gemLevel + plainSheet[SLOT.gemLevel];
  const figures = levelFigures(build.skill, gemLevel);
  const sheet = withPaidDamage(plainSheet, figures);
  const { uses } = resources;
  const hit = baseHit(sheet, build, figures, weapon, uses > 0 ? resources.own.perSecond / uses : 0);
  const hitsMade = hitsOfUses(build, resources, sheet);
  const sight = sightAndSpeed(sheet, build, hitsMade * hitChance(sheet, build, attributes, monster).chance);
  const accuracy = hitChance(sheet, build, attributes, monster, sight);
  const crit = critFigures(sheet, build, weapon, accuracy.excess);
  const byType = {};
  let hitTotal = 0;
  let physicalAndChaos = 0;
  for (let type = 0; type < TYPE_COUNT; type += 1) {
    hit[type] *= typeMultiplier(sheet, type) * (1 + (dualWielding(build)?.damage ?? 0) / 100) * ofDetonation(sheet, build.skill);
    hitTotal += hit[type];
    byType[DAMAGE_TYPES[type]] = hit[type];
    if (type === PHYSICAL || type === CHAOS) {
      physicalAndChaos += hit[type];
    }
  }
  const hitsPerSecond = hitsMade * accuracy.chance;
  const poisonOnly = Boolean(build.skill.poisonOnly);
  const debuffs = debuffsOnBoss(sheet, build, { hit, crit, monster, hitsPerSecond: poisonOnly ? 0 : hitsPerSecond });
  const { lowered, shock } = debuffs;
  const shocked = 1 + shock.more;
  const withArmour = takenBy(sheet, hit, crit, monster, lowered);
  const armourBroken = poisonOnly ? 0 : brokenArmourShare(sheet, withArmour.takenByBoss, crit, hitsPerSecond, monster);
  const withered = witheredStacks(sheet, poisonOnly ? 0 : hitsPerSecond);
  const witheredMore = withered * WITHER.each / 100 * Math.max(0, 1 + sheet[SLOT.witherMagnitude] / 100);
  const { takenByBoss, hitOnBoss } = armourBroken > 0 || sheet[SLOT.witherChaosHits] > 0
    ? takenWithDebuffs(sheet, { hit, crit, monster, lowered, armourBroken, witheredMore, shocked }) : withArmour;
  const ofSpins = poisonOnly ? 0 : hitOnBoss * crit.multiplier * hitsPerSecond * (1 + sheet[SLOT.hitDamageAgain] / 100);
  const hitDps = ofSpins * (1 + bloodWaves(sheet, build, weapon) + eruptions(sheet, build, resources) + bladeExplosions(sheet, build, resources));
  const overTime = sheet[SLOT.noDamageOverTime] > 0 ? 0 : 1 + witheredMore / shocked; // all of these add up to one "increased damage taken"
  const ignite = igniteFigures(sheet, hit, crit, poisonOnly ? 0 : hitsPerSecond, monster, lowered);
  const igniteDps = overTime * ignite.dps;
  const poisonDuration = durationOf(sheet, 'incPoisonDuration', 'morePoisonDuration');
  const poisonDps = overTime * ailmentDps(sheet, POISON, {
    sourceHit: physicalAndChaos, crit, onCrit: { increased: sheet[SLOT.incCritPoison], more: sheet[SLOT.morePoison] }, chance: clamp(poisonOnly ? 100 : sheet[SLOT.poisonChance], 0, 100), hitsPerSecond,
    increased: sheet[SLOT.incPoison], more: sheet[SLOT.morePoison], duration: poisonDuration, speed: sheet[SLOT.poisonSpeed],
    isCloud: Boolean(build.skill.onePoison), stacks: (1 + sheet[SLOT.poisonStacks]) * (sheet[SLOT.doublePoisons] > 0 ? 2 : 1), taken: 1 - resistanceLeft(CHAOS, lowered),
  });
  const bleed = bleedFigures(sheet, build, hit, crit, hitsPerSecond, lowered);
  const bleedDps = overTime * bleed.dps;
  const dotDps = overTime * skillDotDps(sheet, figures, lowered);
  const poisonHits = poisonOnly ? 1 : clamp(sheet[SLOT.poisonChance], 0, 100) / 100;
  const poisonUptime = physicalAndChaos > 0 ? shareWithOne(poisonHits, hitsPerSecond * POISON.seconds * poisonDuration / fasterOf(sheet, 'poisonSpeed')) : 0;
  const lasting = {};
  for (const [name, dps] of Object.entries({ igniteDps, poisonDps, bleedDps, dotDps })) {
    lasting[name] = Math.min(MOST_DAMAGE_OVER_TIME, shocked * dps);
  }
  const lastingDps = lasting.igniteDps + lasting.poisonDps + lasting.bleedDps + lasting.dotDps;
  const attackers = build.skill.totem ? totemsOut(sheet) : 1;
  const manaCost = sheet[SLOT.costsLifeInstead] > 0 ? 0 : manaPerSecond(sheet, figures, uses * attackers);
  const curseCost = castCurses(build).reduce((total, curse) => total + curse.cost / curseSeconds(sheet, curse), 0);
  const helpersCost = resources.mana;
  const chilled = chillUptime(sheet, takenByBoss, crit, poisonOnly ? 0 : hitsPerSecond, monster);
  return { reload: reloadOf(sheet, build, build.weapon), dps: shocked * hitDps + lastingDps, ...lasting, ignitedUptime: ignite.uptime, chilledUptime: chilled,
    armourBroken, withered, sight, hitDps: shocked * hitDps, shock, poisonUptime, bleedUptime: bleed.uptime, bleedChance: bleed.chance, exposure: debuffs.exposure, exposureUptime: debuffs.exposureUptime, hit: hitTotal, byType, crit, uses, hitsPerSecond, gemLevel,
    accuracy: accuracy.accuracy, hitChance: accuracy.chance * 100, manaPerSecond: manaCost + curseCost + helpersCost + sheet[SLOT.manaSpent],
    leech: poisonOnly || actsByProxy(build.skill) ? { life: 0, mana: 0 } : leechPerSecond(sheet, takenByBoss, hitOnBoss, crit, hitsPerSecond, monster) };
}

// How much of the time at least one of the last `hits` hits had an effect each has this chance for. Less than one hit in the
// effect's duration means it has run out before the next.
// The same over a whole fight, which starts with no hits behind it: the count grows from the first hit to `hits`, the ones an ailment lasts.
// This matters where few hits do it: a rare critical hit's bleeding comes late in the fight.
export function shareOverFight(chance, hits, hitsPerSecond) {
  const missed = 1 - chance;
  if (hits <= 1 || missed <= 0) {
    return shareWithOne(chance, hits);
  }
  if (missed >= 1) {
    return 0;
  }
  const inFight = hitsPerSecond * FIGHT_SECONDS;
  const growing = Math.min(hits - 1, inFight);
  const reached = 1 + growing;
  const whileGrowing = growing - (missed - Math.pow(missed, reached)) / -Math.log(missed); // the sum of 1 - missed^count on the way there
  return (whileGrowing + (inFight - growing) * shareWithOne(chance, reached)) / inFight;
}

function shareWithOne(chance, hits) {
  if (hits < 1) {
    return chance * hits;
  }
  return 1 - Math.pow(1 - chance, hits);
}

// How much of each type of an average hit the boss takes, and the whole of it.
function takenBy(sheet, hit, crit, monster, lowered) {
  const takenByBoss = {};
  let hitOnBoss = 0;
  for (let type = 0; type < TYPE_COUNT; type += 1) {
    const taken = hit[type] * bossTakes(sheet, type, hit[type] * crit.multiplier, monster, crit, lowered);
    takenByBoss[DAMAGE_TYPES[type]] = taken;
    hitOnBoss += taken;
  }
  return { takenByBoss, hitOnBoss };
}

// The same with the boss's armour broken for a share of the fight, and Withered where it raises Chaos hits. What a hit is raised by
// adds to the shock's, which multiplies the whole later.
function takenWithDebuffs(sheet, { hit, crit, monster, lowered, armourBroken, witheredMore, shocked }) {
  const more = brokenMore(sheet);
  const broken = takenBy(sheet, hit, crit, { ...monster, armour: 0 }, lowered);
  const whole = takenBy(sheet, hit, crit, monster, lowered);
  const takenByBoss = {};
  let hitOnBoss = 0;
  for (let type = 0; type < TYPE_COUNT; type += 1) {
    const name = DAMAGE_TYPES[type];
    const ofWither = type === CHAOS && sheet[SLOT.witherChaosHits] > 0 ? witheredMore / shocked : 0;
    takenByBoss[name] = (1 - armourBroken) * whole.takenByBoss[name] * (1 + ofWither)
      + armourBroken * broken.takenByBoss[name] * (1 + ofWither + more[type] / 100 / shocked);
    hitOnBoss += takenByBoss[name];
  }
  return { takenByBoss, hitOnBoss };
}

// The curses, exposure and shock together. The shocks are worked out before the exposure they bring, so its help with
// further shocks isn't counted.
function debuffsOnBoss(sheet, build, { hit, crit, monster, hitsPerSecond }) {
  const always = sheet[SLOT.exposure] > 0 ? 1 : 0;
  let exposure = exposureOnBoss(sheet, always);
  const cursed = cursesOnBoss(sheet, build.curses);
  let lowered = exposure > 0 ? withExposure(cursed, exposure) : cursed;
  let shock = { chance: 0, uptime: 0, exposureUptime: 0, more: 0 };
  const shocksWith = sheet[SLOT.swappedAilments] > 0 ? 'fire' : 'lightning';
  if (hitsPerSecond > 0 && (hit[DAMAGE_TYPES.indexOf(shocksWith)] > 0 || sheet[SLOT.shockByAllDamage] > 0)) {
    const { takenByBoss, hitOnBoss } = takenBy(sheet, hit, crit, monster, lowered);
    const source = (sheet[SLOT.shockByAllDamage] > 0 ? hitOnBoss : takenByBoss[shocksWith]) * crit.multiplier;
    shock = shockOnBoss(sheet, source, hitsPerSecond, monster);
  }
  shock = { ...shock, more: shock.more + sheet[SLOT.enemyTakes] / 100 }; // Yoke of Suffering: more "increased Damage taken", one sum with shock's
  if (!always && sheet[SLOT.exposureOnShock] > 0 && shock.exposureUptime > 0) {
    exposure = exposureOnBoss(sheet, shock.exposureUptime);
    lowered = withExposure(cursed, exposure);
  }
  let exposureUptime = always;
  if (!always && sheet[SLOT.exposureOnShock] > 0) {
    exposureUptime = shock.exposureUptime;
  }
  return { lowered, shock, exposure, exposureUptime };
}

// Life and mana leeched a second: one average hit's leech while hits land at least once a second, since only the strongest
// leech recovers at a time.
function leechPerSecond(sheet, takenByBoss, hitOnBoss, crit, hitsPerSecond, monster) {
  const counted = Math.min(1, LEECH_HIT_LIMIT / Math.max(1, hitOnBoss * crit.multiplier));
  const passed = crit.multiplier * counted * Math.min(1, hitsPerSecond) * (1 - monster.leechResistance / 100);
  const manaSource = takenByBoss.physical + (sheet[SLOT.leechChaos] > 0 ? takenByBoss.chaos : 0);
  const elemental = takenByBoss.fire + takenByBoss.cold + takenByBoss.lightning;
  const lifeSource = manaSource + (sheet[SLOT.lifeLeechElemental] > 0 ? elemental : 0);
  return {
    life: lifeSource * passed * sheet[SLOT.lifeLeech] / 100 * Math.max(0, 1 + sheet[SLOT.incLifeLeech] / 100) * sheet[SLOT.moreLifeLeech],
    mana: manaSource * passed * sheet[SLOT.manaLeech] / 100 * Math.max(0, 1 + sheet[SLOT.incManaLeech] / 100),
  };
}

function manaPerSecond(sheet, figures, uses) {
  const multiplier = sheet[SLOT.moreCost] * Math.max(0, 1 + sheet[SLOT.incCost] / 100) / (1 + sheet[SLOT.costEfficiency] / 100);
  return multiplier * ((figures.costPerSecond ?? 0) + (figures.cost ?? 0) * uses);
}

// "Deals N Chaos damage per second": one area or debuff on the boss, all the time.
function skillDotDps(sheet, figures, lowered) {
  let total = 0;
  for (const [name, perSecond] of Object.entries(figures.dot || {})) {
    const type = DAMAGE_TYPES.indexOf(name);
    let taken = 1;
    if (type !== PHYSICAL) {
      taken = 1 - resistanceLeft(type, lowered);
    }
    total += perSecond * typeMultiplier(sheet, type) * taken;
  }
  return total;
}

function resistancesOf(sheet) {
  const resistances = {};
  for (let type = 0; type < TYPE_COUNT; type += 1) {
    const name = DAMAGE_TYPES[type];
    if (name === 'physical') {
      continue;
    }
    const penalty = ELEMENTS.includes(name) ? ENDGAME_RESISTANCE_PENALTY : 0;
    let addedMaximum = sheet[SLOT.maxResistance + type] + (sheet[SLOT.blockMaximumToResistances] > 0 ? sheet[SLOT.maxBlock] : 0);
    let total = penalty + sheet[SLOT.resistance + type];
    if (name === 'cold' || name === 'lightning') {
      addedMaximum += sheet[SLOT.fireMaximumToOthers] > 0 ? sheet[SLOT.maxResistance + FIRE] : 0;
      total += sheet[SLOT.resistance + FIRE] * sheet[SLOT.fireResistanceToOthers] / 100;
    }
    if (name === 'chaos' && sheet[SLOT.doubleChaosResistance] > 0) {
      total *= 2;
    }
    if (sheet[SLOT.resistanceGone + type] > 0) {
      total = 0;
    }
    const maximum = Math.min(HARD_MAX_RESISTANCE, BASE_MAX_RESISTANCE + addedMaximum);
    resistances[name] = { value: Math.min(maximum, total), total, maximum };
  }
  return resistances;
}

// Skin of the Loyal: a resistance above its maximum still counts here, all of it.
function increasedByResistances(plainSheet) {
  const rules = [['armourOfFire', 'fire', 'incArmour'], ['shieldOfCold', 'cold', 'incEnergyShield'], ['evasionOfLightning', 'lightning', 'incEvasion']]
    .filter(([rule]) => plainSheet[SLOT[rule]] > 0);
  if (rules.length === 0) {
    return plainSheet;
  }
  const sheet = copyOfSheet(plainSheet);
  const resistances = resistancesOf(plainSheet);
  for (const [, element, increased] of rules) {
    sheet[SLOT[increased]] += Math.max(0, resistances[element].total);
  }
  return sheet;
}

function poolsOf(plainSheet, build, attributes) {
  const sheet = increasedByResistances(plainSheet);
  const levels = build.level - 1;
  const lifePerStrength = LIFE_PER_STRENGTH * inherentFactor(sheet) * (sheet[SLOT.halfStrengthLife] > 0 ? 0.5 : 1); // Giant's Blood
  const wholeLife = LIFE_AT_LEVEL_1 + LIFE_PER_LEVEL * levels + lifePerStrength * attributes.str + sheet[SLOT.flatLife];
  const life = wholeLife * (1 - clamp(sheet[SLOT.lifeConvertedToEnergyShield], 0, 100) / 100);
  const ownMana = MANA_AT_LEVEL_1 + MANA_PER_LEVEL * levels + (sheet[SLOT.noInherentIntelligence] > 0 ? 0 : MANA_PER_INTELLIGENCE * inherentFactor(sheet) * attributes.int) + sheet[SLOT.flatMana];
  // Converting a defence moves its base amount, before any increase (poe2wiki.net/wiki/Eldritch_Battery and /wiki/Iron_Reflexes);
  // "Gain 10% of maximum Life as Extra" is taken of the base amount too, as Path of Building does it.
  const manaTakesShield = sheet[SLOT.energyShieldToMana] > 0;
  const armourTakesEvasion = sheet[SLOT.evasionToArmour] > 0;
  const gainedShield = (wholeLife * sheet[SLOT.lifeToEnergyShield] + ownMana * sheet[SLOT.manaToEnergyShield]) / 100 + wholeLife - life;
  const mana = ownMana + (manaTakesShield ? sheet[SLOT.flatEnergyShield] : 0);
  const energyShield = (manaTakesShield ? 0 : sheet[SLOT.flatEnergyShield]) + gainedShield;
  const armourLeaves = sheet[SLOT.armourToEvasion] > 0;
  const evasion = sheet[SLOT.flatEvasion] + (armourLeaves ? sheet[SLOT.flatArmour] : 0);
  const armour = (armourLeaves ? 0 : sheet[SLOT.flatArmour]) + (armourTakesEvasion ? sheet[SLOT.flatEvasion] : 0);
  const pools = {
    life: sheet[SLOT.lifeIsOne] > 0 ? 1 : Math.max(1, scaled(sheet, life, 'incLife', 'moreLife')),
    mana: scaled(sheet, mana, 'incMana', 'moreMana'),
    energyShield: scaled(sheet, energyShield, 'incEnergyShield', 'moreEnergyShield'),
    armour: scaled(sheet, armour, 'incArmour', 'moreArmour'),
    evasion: armourTakesEvasion ? 0 : scaled(sheet, evasion, 'incEvasion', 'moreEvasion'),
  };
  if (sheet[SLOT.shieldOfStrength] > 0) {
    pools.energyShield = attributes.str * sheet[SLOT.shieldOfStrength] / 100; // Geofri's Sanctuary: nothing else adds to it
  }
  pools.runicWard = (sheet[SLOT.runicWard] + pools.life * sheet[SLOT.lifeToRunicWard] / 100) * (1 + sheet[SLOT.incRunicWard] / 100);
  pools.maximumLife = pools.life;
  pools.life = Math.max(1, pools.life * (1 - clamp(sheet[SLOT.lifeReserved], 0, 99) / 100)); // reserved life takes no damage
  return pools;
}

// How often a hit is evaded, blocked or deflected, and how much of the average hit that leaves.
function avoidanceOf(sheet, pools, monster) {
  let evade = 1 - clamp((1.25 * monster.accuracy) / (monster.accuracy + 0.3 * pools.evasion), 0.05, 1);
  if (sheet[SLOT.evadeUnlucky] > 0) {
    evade *= evade;
  }
  if (sheet[SLOT.noEvasion] > 0) {
    evade = 0;
  }
  if (sheet[SLOT.evadeLimit] > 0) {
    evade = Math.min(evade, sheet[SLOT.evadeLimit] / 100);
  }
  const rating = (pools.evasion * sheet[SLOT.deflectionOfEvasion] + pools.armour * sheet[SLOT.deflectionOfArmour]) / 100
    * (1 + sheet[SLOT.incDeflection] / 100);
  let deflect = clamp((1 - monster.accuracy / (monster.accuracy + 0.12 * rating)) * 1.5, 0, 0.95);
  if (sheet[SLOT.deflectLucky] > 0) {
    deflect = 1 - (1 - deflect) * (1 - deflect);
  }
  const highestBlock = sheet[SLOT.noBlock] > 0 ? 0 : BASE_MAX_BLOCK + sheet[SLOT.maxBlock];
  const block = clamp(sheet[SLOT.flatBlock] * (1 + sheet[SLOT.incBlock] / 100), 0, highestBlock) / 100;
  deflect = 1 - (1 - deflect) * (1 - clamp(sheet[SLOT.deflectsFirst] / 100, 0, 1));
  const deflected = clamp((DEFLECTED_SHARE + sheet[SLOT.deflectedDamage]) / 100, 0, 1);
  const blockStops = 1 - clamp(sheet[SLOT.blockedTaken], 0, 100) / 100;
  const taken = (1 - evade) * (1 - block * blockStops) * (1 - deflect * deflected);
  return { evade: evade * 100, block: block * 100, deflect: deflect * 100, taken: 1 - AVOIDANCE_TRUST * (1 - taken) };
}

function reductionFrom(rating, hit) {
  return rating / (rating + 10 * hit);
}

// Sorcery Ward (poe2wiki.net/wiki/Sorcery_Ward): a barrier of 30% of Armour and Evasion Rating, 5000 at most, that comes back 6 seconds after it was
// last hit. Half of it counts: a boss hits more often than that.
const WARD = { most: 5000, trust: 0.5 };

function wardOf(sheet, pools) {
  return WARD.trust * Math.min(WARD.most, (pools.armour + pools.evasion) * sheet[SLOT.defenceWard] / 100);
}

// How much of a hit of one type gets through armour and resistance: "hit" is its size before them, which armour works against.
function shareThrough(sheet, pools, resistances, type, hit) {
  const name = DAMAGE_TYPES[type];
  const defend = 1 + sheet[SLOT.defendArmour] / 100; // "Defend with 200% of Armour"
  let through = 1;
  if (name === 'physical') {
    const rating = pools.armour + (sheet[SLOT.evasionAsArmour] > 0 ? pools.evasion : 0) + pools.energyShield * sheet[SLOT.energyShieldAsArmour] / 100;
    const limit = sheet[SLOT.reductionLimit] > 0 ? sheet[SLOT.reductionLimit] : MAX_DAMAGE_REDUCTION;
    through = 1 - Math.min(limit / 100, reductionFrom(rating * defend, hit) + sheet[SLOT.physicalReduction] / 100);
  } else if (name !== 'chaos' || sheet[SLOT.chaosImmune] === 0) {
    const elementalFromEvasion = name === 'chaos' ? 0 : pools.evasion * sheet[SLOT.evasionToElemental] / 100;
    const rating = pools.armour * defend * sheet[SLOT.armourApplies + type] / 100 + elementalFromEvasion;
    through = (1 - resistances[name].value / 100) * (1 - Math.min(MAX_DAMAGE_REDUCTION / 100, reductionFrom(rating, hit)));
  } else {
    through = 0;
  }
  return through * sheet[SLOT.moreTaken + type];
}

// A hit of one type after "taken as" and mitigation: {taken: the share that gets through, chaos: how much of that is chaos damage}.
// Each portion is reduced as what it has become.
function takenOfHit(sheet, pools, resistances, type, hit) {
  let left = 1;
  let taken = 0;
  let chaosTaken = 0;
  for (let becomes = 0; becomes < TYPE_COUNT; becomes += 1) {
    const moved = becomes === type ? 0 : clamp(sheet[SLOT['takenAs ' + DAMAGE_TYPES[becomes]] + type] / 100, 0, left);
    if (moved > 0) {
      const through = moved * shareThrough(sheet, pools, resistances, becomes, hit * moved);
      taken += through;
      chaosTaken += becomes === CHAOS ? through : 0;
      left -= moved;
    }
  }
  const through = left > 0 ? left * shareThrough(sheet, pools, resistances, type, hit * left) : 0;
  taken += through;
  chaosTaken += type === CHAOS ? through : 0;
  return { taken, chaos: taken > 0 ? chaosTaken / taken : 0 };
}

// Mana that takes damage before life (poe2wiki.net/wiki/Mind_Over_Matter). The skill spends it too: half of it is there when a hit comes
// (judged), and as much less as the mana falls short of what the skill costs.
const MANA_THERE = 0.5;
const MOST_TO_COMPANION = 0.9;

function lifeWithMana(sheet, pools, type, manaThere) {
  const mana = pools.mana * manaThere;
  const always = sheet[SLOT.manaBeforeLifeWhenHigher] > 0 && mana > pools.life ? 100 : 0;
  const share = clamp(sheet[SLOT.manaBeforeLife + type] + always, 0, 100) / 100;
  return share >= 1 ? pools.life + mana : Math.min(pools.life / (1 - share), pools.life + mana);
}

// What a hit of one type has to get through. Runic Ward comes after life (poe2wiki.net/wiki/Runic_Ward).
function poolAgainst(sheet, pools, type, chaosShare, manaThere) {
  const life = lifeWithMana(sheet, pools, type, manaThere) + pools.runicWard;
  let pool = life + pools.energyShield / (1 + chaosShare); // chaos damage takes twice as much energy shield as it deals
  if (sheet[SLOT.shieldBypass] > 0) {
    pool = Math.min(pool, life * 100 / sheet[SLOT.shieldBypass]); // what goes past the shield has only life to take it
  }
  if (sheet[SLOT.defenceWard] > 0 && (ELEMENTS.includes(DAMAGE_TYPES[type]) || sheet[SLOT.wardTakesAll] > 0)) {
    pool += wardOf(sheet, pools);
  }
  return poolWithCompanion(sheet, pool);
}

// "10% of Damage from Hits is taken from your Companion's Life before you", while it is near and no more than one companion has life for: the damage
// that goes to it doesn't reach the character's own pool.
function poolWithCompanion(sheet, pool) {
  if (sheet[SLOT.companionBeforeLife] === 0 || sheet[SLOT.companionLife] === 0) {
    return pool;
  }
  const share = Math.min(MOST_TO_COMPANION, sheet[SLOT.companionBeforeLife] * IN_AURA_SHARE / 100);
  const life = scaled(sheet, sheet[SLOT.companionLife], 'incCompanionLife', 'moreCompanionLife');
  return Math.min(pool / (1 - share), pool + life);
}

// {byType: how much damage of each type the build can take in all, average: of the usual mix, recoup: percent of that mix's damage recouped}.
function toughnessOf(sheet, pools, resistances, avoidance, referenceHit, manaPaid) {
  const byType = {};
  let weighted = 0;
  let recoup = 0;
  for (let type = 0; type < TYPE_COUNT; type += 1) {
    const name = DAMAGE_TYPES[type];
    const { taken, chaos } = takenOfHit(sheet, pools, resistances, type, referenceHit);
    const survived = taken <= 0 ? Infinity : poolAgainst(sheet, pools, type, chaos, MANA_THERE * manaPaid) / (taken * avoidance.taken);
    byType[name] = survived;
    weighted += HIT_TYPE_WEIGHTS[name] / survived;
    recoup += HIT_TYPE_WEIGHTS[name] * sheet[SLOT.recoup + type];
  }
  return { byType, average: 1 / weighted, recoup };
}

// The largest single hit of each type a build at its best (full pools, nothing evaded, blocked or deflected) lives through. Armour does less
// against a larger hit, so it is found by trying. For the page; planning has no use for it.
const LARGEST_HIT_TRIED = 1e6;
const TRIES = 40;

export function largestHits({ sheet, pools, resistances }) {
  const hits = {};
  for (let type = 0; type < TYPE_COUNT; type += 1) {
    let survived = 0;
    let deadly = LARGEST_HIT_TRIED;
    for (let tried = 0; tried < TRIES; tried += 1) {
      const hit = (survived + deadly) / 2;
      const { taken, chaos } = takenOfHit(sheet, pools, resistances, type, hit);
      if (hit * taken * sheet[SLOT.moreWorstTaken] <= poolAgainst(sheet, pools, type, chaos, 1)) {
        survived = hit;
      } else {
        deadly = hit;
      }
    }
    hits[DAMAGE_TYPES[type]] = survived > 0.99 * LARGEST_HIT_TRIED ? Infinity : survived;
  }
  return hits;
}

// Life and energy shield that come back each second, as a share of the pool. The recharge waits for a pause in the hits,
// so a third of it counts with the usual delay of 4 seconds. Pauses twice as long are that much rarer again: a third of a third with 8
// seconds, and more than a third with a shorter delay.
const RECHARGE_TRUST = 1 / 3;
const RECHARGE_DELAY = 4;

function rechargeShare(sheet) {
  const delay = Math.max(0, RECHARGE_DELAY + sheet[SLOT.rechargeDelay]) / Math.max(0.1, 1 + sheet[SLOT.rechargeStart] / 100);
  return Math.pow(RECHARGE_TRUST, delay / RECHARGE_DELAY);
}

// Recoup gives a share of a hit back over 8 seconds (poe2wiki.net/wiki/Recoup). Only what comes in the first second counts: the next hit doesn't
// wait. And it helps those who live through the hit: in full from two reference hits' worth of toughness (a player's judgement, as in PoE 1).
const RECOUP_SECONDS = 8;
const RECOUP_WORTH_FROM = 2;

function recoupPerSecond(sheet, pools, toughness, referenceHit) {
  if (toughness.recoup <= 0 || toughness.average === Infinity) {
    return 0;
  }
  const hits = toughness.average / referenceHit; // how many it takes
  const lost = (pools.life + pools.energyShield) / Math.max(1, hits);
  const lives = Math.min(1, Math.pow(hits / RECOUP_WORTH_FROM, 2));
  return lost * Math.min(100, toughness.recoup) / 100 / RECOUP_SECONDS * (1 + sheet[SLOT.recoupSpeed] / 100) * lives;
}

const RUNIC_WARD_REGENERATION = 5; // percent of its maximum a second
const HIGHEST_RECOVERY_BONUS = 0.5;

const WORST_RECOVERY = -0.5; // a life that is paid away faster than it comes back

function recoveryOf(sheet, pools, { leech, spent, flask: lifeFlask, onHit, recoup }) {
  const regen = sheet[SLOT.noLifeRegen] > 0 ? 0 : (sheet[SLOT.flatRegen] + pools.life * sheet[SLOT.percentRegen] / 100) * (1 + sheet[SLOT.incRegen] / 100);
  let recharging = sheet[SLOT.noRecharge] > 0 ? 0 : pools.energyShield;
  if (sheet[SLOT.lifeRecharges] > 0) {
    recharging = pools.life;
  }
  const recharge = recharging * ENERGY_SHIELD_RECHARGE / 100 * Math.max(0, 1 + sheet[SLOT.incRecharge] / 100) * sheet[SLOT.moreRecharge];
  const recharges = rechargeShare(sheet);
  const ward = pools.runicWard * RUNIC_WARD_REGENERATION / 100 * (1 + sheet[SLOT.incRunicWardRegen] / 100);
  const flask = flaskLife(sheet, pools, lifeFlask);
  const lost = spent + pools.energyShield * sheet[SLOT.energyShieldLost] / 100;
  const share = (regen + leech + onHit + recoup + ward + flask - lost + recharge * recharges) / Math.max(1, pools.life + pools.energyShield);
  return { regen, recharge, rechargeShare: recharges, onHit, recoup, ward, flask, flaskRate: flask > 0 ? lifeOfFlask(sheet, lifeFlask) / lifeFlask.seconds : 0, leech, spent: lost, bonus: clamp(share, WORST_RECOVERY, HIGHEST_RECOVERY_BONUS) };
}

// Demon Form (poe2wiki.net/wiki/Demon_Form): a Demonflame a second, ten at most, each losing you 18.5 life a second at gem level 20. A player lets
// the ten burn up before the fight and stays in the form for as long as regeneration, leech and flasks keep them off Low Life. Lower than that
// the next hit kills, so the form is left there (judged; the game itself only ends it at 1 life). It isn't entered a second time in a fight.
const DEMON_FORM = { lifePerFlame: 18.5, most: 10 };
const NO_DEMON_FORM = { share: 0, flames: 0 };

// {share: of the fight in the form, flames: Demonflame on average over the whole fight, in tens}. Without a maximum it goes on growing from ten.
// The flasks of a fight are drunk when needed, the build-up before it included, no faster than one flask pours.
function demonFormHeld(pools, recovery, most) {
  const above = pools.life - LOW_LIFE * pools.maximumLife;
  let flasks = recovery.flask * FIGHT_SECONDS;
  let left = above;
  const drink = net => {
    const drunk = clamp(above - left + net, 0, Math.min(recovery.flaskRate, flasks));
    flasks -= drunk;
    return drunk;
  };
  for (let flames = 1; flames <= DEMON_FORM.most; flames += 1) {
    const net = DEMON_FORM.lifePerFlame * flames - recovery.regen; // nothing to leech from yet
    left = Math.min(above, left - net + drink(net));
  }
  const gained = recovery.regen + recovery.leech - recovery.spent;
  let seconds = 0;
  let total = 0;
  for (let second = 0; second < FIGHT_SECONDS && left > 0; second += 1) {
    const flames = Math.min(most, DEMON_FORM.most + second);
    const spent = DEMON_FORM.lifePerFlame * flames - gained;
    const net = spent - drink(spent);
    const part = net > 0 ? Math.min(1, left / net) : 1;
    seconds += part;
    total += flames * part;
    left = part < 1 ? 0 : Math.min(above, left - net);
  }
  return { share: seconds / FIGHT_SECONDS, flames: total / FIGHT_SECONDS / DEMON_FORM.most };
}

// The form as the build could hold it, whether it has it or not (the planner tries the passive on these), and the life a second it costs one that has it.
function demonFormOf(sheet, build, pools, recovery) {
  const { skill } = build;
  if (skill.attack || skill.form || actsByProxy(skill) || pools.life <= 1) { // an attack ends it, and Chaos Inoculation rules it out
    return { capped: NO_DEMON_FORM, endless: NO_DEMON_FORM, lost: 0 };
  }
  const capped = demonFormHeld(pools, recovery, DEMON_FORM.most);
  const endless = demonFormHeld(pools, recovery, Infinity);
  const own = sheet[SLOT.endlessDemonflame] > 0 ? endless : capped;
  return { capped, endless, lost: sheet[SLOT.demonForm] > 0 ? DEMON_FORM.lifePerFlame * DEMON_FORM.most * own.flames : 0 };
}

// All Demonflame add up before they multiply, so what comes beyond the ten counts for less than its own line would give.
function demonFormUptimes({ sheet, demonForm }) {
  const { capped, endless } = demonForm;
  const perTen = 0.3;
  return { demonForm: sheet[SLOT.endlessDemonflame] > 0 ? endless.share : capped.share, demonflame: capped.flames,
    demonflameBeyond: (endless.flames - capped.flames) / (1 + perTen * capped.flames) };
}

// Mana Tempest: 1% of maximum Mana a second, and 30% more of what has been spent in the storm so far with every second in it. On average over the
// fight, for the time you stand in it.
function tempestDrain(build, pools, spentPerSecond) {
  let drained = 0;
  for (const { drain, seconds, castTime } of (build.helpers || []).filter(helper => helper.drain)) {
    const perStorm = drain.ofMana * pools.mana * drain.kept + drain.ofSpent * spentPerSecond * drain.kept * drain.kept / 2;
    drained += IN_AURA_SHARE * perStorm / (seconds + castTime);
  }
  return drained;
}

function spiritOf(sheet) {
  const ofSceptre = sheet[SLOT.sceptreSpirit] * Math.max(0, 1 + sheet[SLOT.incSceptreSpirit] / 100);
  return Math.floor(scaled(sheet, QUEST_SPIRIT + ofSceptre + sheet[SLOT.flatSpirit], 'incSpirit', 'moreSpirit'));
}

// What a buff's Spirit cost is multiplied by: "increased Reservation Efficiency" and "less Reservation".
function reservationFactor(sheet) {
  return sheet[SLOT.moreReservation] / Math.max(0.1, 1 + sheet[SLOT.spiritEfficiency] / 100);
}

// The same for a companion, whose skill is a minion's too.
function companionFactor(sheet) {
  return sheet[SLOT.moreReservation] / Math.max(0.1, 1 + (sheet[SLOT.spiritEfficiency] + sheet[SLOT.minionEfficiency] + sheet[SLOT.companionEfficiency]) / 100);
}

export function spiritCost(buff, figures) {
  return Math.ceil(buff.spirit * (buff.companion ? figures.companionFactor : figures.reservationFactor));
}

// How damage and defence are weighed: the plan's "focus", the share of damage (0.5 is even).
export const DEFAULT_FOCUS = 0.5;

function scoreOf(dps, toughness, focus) {
  return Math.pow(Math.max(1, dps), focus) * Math.pow(Math.max(1, toughness), 1 - focus);
}

// What the score loses for a plan the player would have to patch up: gear they can't put on, resistances short of their
// maximum, a skill they can't pay for.
function readiness(attributes, resistances) {
  let factor = 1 / (1 + attributes.missing / REQUIREMENT_SCALE);
  for (const element of ELEMENTS) {
    // A lowered maximum (Rune of the Prism) doesn't make a build ready: it is measured from the usual 75% all the same.
    const short = Math.max(0, Math.max(BASE_MAX_RESISTANCE, resistances[element].maximum) - resistances[element].value);
    factor *= Math.pow(RESISTANCE_SHORTAGE_FACTOR, short);
  }
  return factor;
}

// The mana a build has to spend each second of the fight, and the share of the skill's uses that pays for. A skill that
// can't be paid for isn't used: the damage falls with it.
function manaSupply(sheet, damage, pools, flask) {
  const inherent = sheet[SLOT.noManaRegen] > 0 ? 0 : pools.mana * MANA_REGENERATION / 100;
  const regen = (inherent + pools.maximumLife * sheet[SLOT.manaRegenOfLife] / 100) * (1 + sheet[SLOT.incManaRegen] / 100) * sheet[SLOT.moreManaRegen]
    - pools.mana * sheet[SLOT.manaLost] / 100;
  const usable = sheet[SLOT.unholyMight] > 0 ? 1 - LOW_MANA : 1; // it is gone on Low Mana
  const supply = { regen, leech: sheet[SLOT.onlyRegeneratedMana] > 0 ? 0 : damage.leech.mana, flask: flaskMana(sheet, flask), pool: pools.mana * usable / FIGHT_SECONDS };
  const total = Math.max(0, supply.regen + supply.leech + supply.flask + supply.pool);
  const paid = damage.manaPerSecond <= 0 ? 1 : clamp(total / damage.manaPerSecond, 0, 1);
  return { ...supply, total, paid };
}

// How often the mana flask is used in the fight.
// Uses in the fight, one after another. Nothing dies in it, so only the charges it starts with and those that come by themselves count.
function flaskUses(flask, chargesPerSecond, incUse, incRate) {
  const charges = flask.charges + (chargesPerSecond + (flask.chargesPerSecond ?? 0)) * FIGHT_SECONDS;
  const perUse = flask.perUse * Math.max(0.1, 1 + incUse / 100);
  return Math.min(Math.floor(charges / perUse), FIGHT_SECONDS / flask.seconds * Math.max(0.1, 1 + incRate / 100));
}

function manaFlaskUses(sheet, flask) {
  return flaskUses(flask, sheet[SLOT.manaFlaskCharges], sheet[SLOT.incManaFlaskUse], sheet[SLOT.manaFlaskRate]);
}

function lifeOfFlask(sheet, flask) {
  return flask.life * Math.max(0, 1 + sheet[SLOT.incFlaskLife] / 100);
}

// Life a second from the life flask. It is drunk on Low Life, so a use gives back at most the life missing there, and energy shield nothing.
function flaskLife(sheet, pools, flask) {
  if (!flask || sheet[SLOT.noFlaskLife] > 0) {
    return 0;
  }
  const amount = lifeOfFlask(sheet, flask);
  return flaskUses(flask, sheet[SLOT.lifeFlaskCharges], sheet[SLOT.incLifeFlaskUse], sheet[SLOT.lifeFlaskRate]) * Math.min(amount, pools.life * (1 - LOW_LIFE)) / FIGHT_SECONDS;
}

function flaskMana(sheet, flask) {
  if (!flask || sheet[SLOT.onlyRegeneratedMana] > 0) {
    return 0;
  }
  return manaFlaskUses(sheet, flask) * flask.mana * Math.max(0, 1 + sheet[SLOT.incFlaskMana] / 100) / FIGHT_SECONDS;
}

// A flask is magic at best: one prefix and one suffix, each changing the flask itself.
function withFlaskModifiers(flask, affixes, levelId) {
  const changed = { ...flask, affixes: affixes.map(affix => ({ side: affix.side, text: affix.at[levelId].x })) };
  for (const affix of affixes) {
    const { amount = 0, moreWhenLow = 0, rate = 0, perUse = 0, charges = 0, chargesPerSecond = 0, instant = false } = affix.at[levelId].f;
    for (const pool of ['life', 'mana']) {
      if (changed[pool]) {
        changed[pool] *= (1 + amount / 100) * (1 + moreWhenLow / 100); // both flasks are drunk when their pool is low
      }
    }
    changed.seconds = instant ? 0 : changed.seconds / (1 + rate / 100);
    changed.perUse *= 1 + perUse / 100;
    changed.charges *= 1 + charges / 100;
    changed.chargesPerSecond = (changed.chargesPerSecond ?? 0) + chargesPerSecond;
  }
  return changed;
}

// The pair of modifiers that gives back most over the fight; amountOf works out what a flask gives.
function bestFlask(flask, modifiers, levelId, amountOf) {
  const offered = side => [null, ...modifiers.filter(affix => affix.side === side && affix.at[levelId])];
  let best = { flask: withFlaskModifiers(flask, [], levelId), amount: amountOf(flask) };
  for (const prefix of offered('p')) {
    for (const suffix of offered('s')) {
      const tried = withFlaskModifiers(flask, [prefix, suffix].filter(affix => affix !== null), levelId);
      const amount = amountOf(tried);
      if (amount > best.amount) {
        best = { flask: tried, amount };
      }
    }
  }
  return best.flask;
}

function chooseFlasks(build, index, options) {
  const { lifeFlask, manaFlask, flaskModifiers } = index.mechanics;
  if (!flaskModifiers || options.gearLevel.prefixes === 0) {
    return;
  }
  const { sheet, pools } = evaluateBuild(build);
  build.lifeFlask = bestFlask(lifeFlask, flaskModifiers.life, options.gearLevel.id, flask => flaskLife(sheet, pools, flask));
  build.manaFlask = bestFlask(manaFlask, flaskModifiers.mana, options.gearLevel.id, flask => flaskMana(sheet, flask));
}

// ---------- a spell set off by a trigger gem ----------
// The gem gains Energy when a hit crits or shocks, by the enemy's Power; a crit's share is its damage over the ailment threshold, at
// most all of it. The socketed spell goes off once a hundredth of its cast time in milliseconds is reached, and what a hit gives
// beyond that is lost (poe2wiki.net/wiki/Energy; the game files' 1 Energy per 10 ms of cast time).
const ENERGY_PER_CAST_SECOND = 100;
const MOST_INVOCATIONS = 5; // 0.2 seconds between two (poe2wiki.net/wiki/Invocation)

// What one use of the triggered spell deals and costs: the build's own passives, gear and buffs, no supports. Conditions on charges
// and Rage are left out of it.
function triggeredUse(build) {
  const { gem, spell } = build.trigger;
  const caster = { ...build, skill: spell, supports: gem.e ? [gem] : [], helpers: [], trigger: null, weapon: null, isTriggered: true };
  caster.context = { ...contextOf(spell, build.weaponClass, build.offhandClass), uptimes: build.context.uptimes, amounts: build.context.amounts };
  const sheet = withOwnRules(withGearRules(sheetWithout(caster), caster), caster);
  const oneUse = { uses: 1, own: { spent: 0, perSecond: 0, others: 1 }, mana: 0 };
  const damage = damageFigures(sheet, caster, attributesOf(sheet, caster), build.monster, oneUse);
  const mana = gem.isFree ? 0 : manaPerSecond(sheet, levelFigures(spell, damage.gemLevel), 1);
  return { gem, spell, dealt: damage.dps / (1 + damage.shock.more) * (1 + gem.damage / 100), mana };
}

// What feeds the gem: how often a second, and how much Energy each time as a share of the boss's Power. A hit's share grows with its
// damage and stops at the whole Power (the wiki's Energy page, version 1.0.0).
function energyEvents(gem, damage, monster) {
  if (gem.on === 'shock') {
    return { rate: damage.hitsPerSecond * damage.shock.chance / 100, share: gem.energy };
  }
  const averageHit = damage.hitsPerSecond > 0 ? damage.hitDps / (1 + damage.shock.more) / damage.hitsPerSecond : 0;
  if (gem.on === 'crit') {
    const crit = averageHit / damage.crit.multiplier * (1 + damage.crit.bonus / 100);
    return { rate: damage.hitsPerSecond * damage.crit.chance / 100, share: Math.min(1, gem.energy * crit / monster.ailmentThreshold) };
  }
  return { rate: damage.hitsPerSecond, share: Math.min(1, gem.energy * averageHit / monster.ailmentThreshold) };
}

// A gem a passive grants works only with that passive, and one fed by melee hits only with a melee attack.
function triggerWorks(gem, sheet, skill) {
  if (gem.on === 'cast') {
    return !skill.attack && !skill.tags.includes('channel') && !actsByProxy(skill);
  }
  return (!gem.needs || sheet[SLOT[gem.needs]] > 0) && (gem.on !== 'meleeHit' || (skill.attack && skill.types.includes('Melee')));
}

function triggersPerSecond(sheet, damage, build) {
  const { gem, spell } = build.trigger;
  if (!triggerWorks(gem, sheet, build.skill) || (gem.granted && !weaponGrants(build, gem.name))) {
    return 0;
  }
  if (gem.on === 'cast') {
    // An Invocation keeps what is left over, and gives Energy for the base cast time.
    const gained = damage.uses * build.skill.castTime * gem.energy * (1 + (gem.increased + sheet[SLOT.incEnergy]) / 100) * sheet[SLOT.moreEnergy];
    return Math.min(MOST_INVOCATIONS, gained / (spell.castTime * ENERGY_PER_CAST_SECOND));
  }
  const { rate, share } = energyEvents(gem, damage, build.monster);
  const energy = BOSS_POWER * share * (1 + (gem.increased + sheet[SLOT.incEnergy]) / 100) * sheet[SLOT.moreEnergy];
  return energy > 0 ? rate / Math.ceil(spell.castTime * ENERGY_PER_CAST_SECOND / energy) : 0;
}

function addTriggered(sheet, damage, build) {
  const rate = triggersPerSecond(sheet, damage, build);
  const dps = rate * build.trigger.dealt * (1 + damage.shock.more);
  damage.triggered = { rate, dps };
  damage.dps += dps;
  damage.manaPerSecond += rate * build.trigger.mana;
}

// ---------- hits an ascendancy's skill or a support deals by itself (scripts/build_poe2_builds.py, GRANTED_HITS and SUPPORT_HITS) ----------
// What one of each part deals, with the build's own passives, gear and buffs and no supports: [{hit, parts: [{when, dealt, mana}]}].
function measuredHits(build, index) {
  const effects = Object.values(index.treeData.ascendancies[build.ascendancy.id].nodes).flatMap(node => node.e || []);
  return hitsGrantedBy(effects, build.skill, index)
    .map(hit => ({ hit, parts: hit.parts.map(part => ({ when: part.when, ...grantedUse(build, part.skill) })) }));
}

// The hits these passives give a build with the skill.
export function hitsGrantedBy(effects, skill, index) {
  return (index.mechanics.grantedHits || []).filter(hit => effects.some(effect => effect.stat === hit.needs) && isSetOffBy(hit, skill));
}

// The hits the build's supports add, measured the same way: [{hit, parts}].
function measuredSupportHits(build) {
  if (actsByProxy(build.skill)) {
    return [];
  }
  const own = build.skill.attack ? 'attack' : 'spell';
  return build.supports.filter(support => support.hit).map(({ hit }) => ({
    hit, parts: hit.parts.filter(part => !part.when || part.when === own).map(part => ({ when: null, seconds: part.seconds, ...grantedUse(build, part.skill) })),
  }));
}

function isSetOffBy(hit, skill) {
  if (actsByProxy(skill)) {
    return false;
  }
  if (hit.on === 'strike' || hit.on === 'slam') {
    return skill.attack && skill.tags.includes(hit.on);
  }
  if (hit.on === 'projectile') {
    return skill.attack && skill.types.includes('Projectile') && !skill.types.includes('ProjectilesNotFromUser');
  }
  return hit.on === 'spellCrit' ? !skill.attack : skill.attack && skill.types.includes('Melee');
}

function grantedUse(build, skill, supports = []) {
  const user = { ...build, skill, supports, supportHits: [], grantedHits: [], helpers: [], trigger: null, weapon: skill.attack ? weaponOfGranted(build, skill) : null, isTriggered: true };
  user.context = { ...contextOf(skill, build.weaponClass, build.offhandClass), uptimes: build.context.uptimes, amounts: build.context.amounts };
  const sheet = withOwnRules(withGearRules(sheetWithout(user), user), user);
  const oneUse = { uses: 1, own: { spent: 0, perSecond: 0, others: 1 }, mana: 0 };
  const damage = damageFigures(sheet, user, attributesOf(sheet, user), build.monster, oneUse);
  return { dealt: damage.dps / (1 + damage.shock.more), mana: manaPerSecond(sheet, levelFigures(skill, damage.gemLevel), 1) };
}

// "Deals Attack damage which is not based on your Weapon": the skill's own damage stands in its place.
function weaponOfGranted(build, skill) {
  return skill.ownDamage ? { damage: { physical: 0, fire: 0, cold: 0, lightning: 0, chaos: 0, ...skill.ownDamage }, crit: skill.crit, speed: 1 } : build.weapon;
}

// Which part goes off: one of three as often as its attribute's share of all three, or the one of the main hit's highest element.
function shareOfPart(hit, part, attributes, damage) {
  if (hit.by === 'attributes') {
    return attributes[part.when] / Math.max(1, attributes.str + attributes.dex + attributes.int);
  }
  if (hit.by === 'element') {
    const highest = Math.max(...ELEMENTS.map(element => damage.byType[element]));
    return highest > 0 && ELEMENTS.find(element => damage.byType[element] === highest) === part.when ? 1 : 0;
  }
  return 1;
}

// How often what sets the hit off happens.
const SET_OFF_BY_USE = ['strike', 'slam', 'projectile'];

function eventsPerSecond(hit, damage, build) {
  const hits = damage.hitsPerSecond * (hit.chance ?? 100) / 100;
  if (SET_OFF_BY_USE.includes(hit.on)) {
    return damage.uses;
  }
  if (hit.on === 'hit') {
    return hits;
  }
  if (hit.on === 'lightningHit') {
    return damage.byType.lightning > 0 ? hits : 0;
  }
  if (hit.on === 'ignitedHit') {
    return hits * Math.max(damage.ignitedUptime, build.context.uptimes.enemyIgnited ?? 0);
  }
  if (hit.on === 'shock') {
    return hits * damage.shock.chance / 100;
  }
  if (hit.on === 'bleed') {
    return hits * damage.bleedChance;
  }
  return hits * damage.crit.chance / 100;
}

// How many hits one second brings: each use's, no more than its limit of summoned things can make, or the pulses of the one that lasts.
function grantedHitsPerSecond(hit, rate, seconds) {
  if (hit.pulse) {
    return hit.hits * Math.min(1, rate * hit.pulse.seconds) / hit.pulse.every;
  }
  return hit.limit && seconds ? Math.min(rate * hit.hits, hit.limit / seconds) : rate * hit.hits;
}

// What a mirage that repeats the attack adds: one hit, also for a use that hits many times (Eviscerate), as no source says it repeats them all.
function oneHitOf(damage) {
  const hitsMade = damage.hitsPerSecond / Math.max(0.01, damage.hitChance / 100);
  return damage.hitDps / Math.max(damage.uses, hitsMade) / (1 + damage.shock.more);
}

function addGrantedHits(sheet, damage, build, attributes) {
  damage.granted = [];
  for (const { hit, parts } of [...(build.grantedHits || []), ...(build.supportHits || [])]) {
    const events = eventsPerSecond(hit, damage, build);
    if ((hit.needs && sheet[SLOT[hit.needs]] === 0) || events <= 0 || (parts.length === 0 && !hit.echoes)) {
      continue;
    }
    const waiting = (hit.every ?? 0) + hit.cooldown / Math.max(0.1, 1 + sheet[SLOT.incCooldown] / 100);
    const ready = (hit.share ?? 1) / (waiting + 1 / events); // the first event once it is ready again
    const rate = hit.most ? Math.min(ready, hit.most / hit.hits) : ready;
    let dealt = hit.echoes ? oneHitOf(damage) : 0;
    for (const part of parts) {
      const share = shareOfPart(hit, part, attributes, damage);
      dealt += share * part.dealt;
      damage.manaPerSecond += rate * share * part.mana;
    }
    const dps = grantedHitsPerSecond(hit, rate, parts[0]?.seconds) * dealt * (1 + damage.shock.more);
    damage.granted.push({ name: hit.name, rate, dps });
    damage.dps += dps;
  }
}

// The best use of a skill that waits for charges, which can be the whole fight: the first with an opener, else an average one.
// {charges, seconds, damage, perFight}, perFight counting every use. Null for other skills.
function burstOf(sheet, build, { own }, damage) {
  const { skill } = build;
  if (!skill.spends?.needs || own.perSecond <= 0) {
    return null;
  }
  const { rate } = usesPerSecond(sheet, build, skill.attack ? build.weapon : null);
  const charges = skill.spends.opener ? Math.max(own.spent, mostCharges(sheet, skill.spends.kind)) : own.spent;
  const stronger = hitsWithCharges(sheet, skill.spends, charges) / hitsWithCharges(sheet, skill.spends, own.spent);
  return { charges, seconds: atCharges(skill.spends.time, charges) / rate, damage: stronger * damage.dps / own.perSecond, perFight: own.perSecond * FIGHT_SECONDS };
}

// The first use after an opener is made with everything ready: full Rage, the banner down. It is worked out apart, and what it has over an
// average use of the fight is added to the fight's damage.
function addOpening(ruled, build, attributes, resources, damage) {
  const { own } = resources;
  if (!build.skill.spends?.opener || build.ignoresOpening || own.perSecond <= 0 || damage.dps <= 0) {
    return;
  }
  const ready = { ...build, isOpening: true };
  const opening = withResources(ruled, ready);
  const readyDamage = damageFigures(opening.sheet, ready, attributes, build.monster, opening.resources);
  damage.burst = burstOf(opening.sheet, ready, opening.resources, readyDamage);
  if (!damage.burst) {
    return;
  }
  const gained = Math.max(0, readyDamage.dps / opening.resources.own.perSecond - damage.dps / own.perSecond) / FIGHT_SECONDS;
  const factor = 1 + gained / damage.dps;
  damage.burst.perFight = own.perSecond * FIGHT_SECONDS;
  damage.dps *= factor;
  damage.hitDps *= factor;
}

function figuresOf(plainSheet, build) {
  const { monster } = build;
  const ruled = withOwnRules(withGearRules(plainSheet, build), build);
  const { sheet, resources } = withResources(ruled, build);
  const attributes = attributesOf(sheet, build);
  const damage = damageFigures(sheet, build, attributes, monster, resources);
  damage.burst = burstOf(sheet, build, resources, damage);
  addOpening(ruled, build, attributes, resources, damage);
  if (build.trigger?.dealt > 0) {
    addTriggered(sheet, damage, build);
  }
  addGrantedHits(sheet, damage, build, attributes);
  addHelperHits(sheet, damage, build, resources.helpers);
  const pools = poolsOf(sheet, build, attributes);
  const costFactor = manaPerSecond(sheet, { cost: 1 }, 1);
  damage.manaPerSecond += costFactor * damage.uses * pools.mana * sheet[SLOT.costOfMana] / 100;
  const skillCost = levelFigures(build.skill, damage.gemLevel);
  const lifeSpent = lifeShareOfCost(sheet) * manaPerSecond(sheet, skillCost, damage.uses) + costFactor * damage.uses * pools.maximumLife * sheet[SLOT.costOfLife] / 100;
  const resistances = resistancesOf(sheet);
  const avoidance = avoidanceOf(sheet, pools, { ...monster, accuracy: monster.accuracy * damage.sight.accuracyLeft });
  damage.manaPerSecond += tempestDrain(build, pools, damage.manaPerSecond + lifeSpent);
  const mana = manaSupply(sheet, damage, pools, build.manaFlask);
  const referenceHit = monster.damage * REFERENCE_HIT_FACTOR;
  const toughness = toughnessOf(sheet, pools, resistances, avoidance, referenceHit, mana.paid);
  const sources = { leech: damage.leech.life, spent: lifeSpent, flask: build.lifeFlask, recoup: recoupPerSecond(sheet, pools, toughness, referenceHit),
    onHit: build.skill.attack && !actsByProxy(build.skill) ? sheet[SLOT.lifeOnHit] * damage.hitsPerSecond : 0 };
  const beforeForm = recoveryOf(sheet, pools, sources);
  const demonForm = demonFormOf(sheet, build, pools, beforeForm);
  const recovery = demonForm.lost > 0 ? recoveryOf(sheet, pools, { ...sources, spent: lifeSpent + demonForm.lost }) : beforeForm;
  const survival = toughness.average * (1 + recovery.bonus);
  const isAffordable = sheet[SLOT.costsLifeInstead] === 0 || lifeCostOfUse(sheet, skillCost) < pools.life; // a cost you haven't the life for is a skill you can't use
  damage.sustained = isAffordable ? damage.dps * mana.paid : 0;
  if (build.skill.minion) {
    damage.minions = minionsOut(sheet, build);
  }
  if (build.skill.totem) {
    damage.totems = totemsOut(sheet);
  }
  const planned = damage.minions?.count > 0 ? damage.sustained * damage.minions.share / damage.minions.count : damage.sustained;
  const score = scoreOf(planned, survival, build.focus) * readiness(attributes, resistances);
  return { sheet, attributes, damage, resources, demonForm, pools, resistances, avoidance, toughness, recovery, survival, spirit: spiritOf(sheet), reservationFactor: reservationFactor(sheet), companionFactor: companionFactor(sheet), mana,
    moveSpeed: sheet[SLOT.moveSpeed], chaosImmune: sheet[SLOT.chaosImmune] > 0, score };
}

// ---------- a build and its pieces ----------
// {skill, weaponClass, offhandClass, classData, ascendancy, supports, buffs, gear: {slot: item}, jewel, tree, ascendancyTree, ...}
const ALL_PARTS = ['skill', 'supports', 'buffs', 'helpers', 'gear', 'tree', 'ascendancyTree', 'quests'];

// What a support gives the minion or totem of its gem: its damage counts, its life and resistances aren't the character's.
const OF_THE_GEM = new Set(['companionBeforeLife', 'gemLevel', 'cost', 'costEfficiency', 'totems']);

function ofProxy(effect, skill) {
  if (OF_THE_GEM.has(effect.stat)) {
    return effect;
  }
  if (OF_THE_ATTACKER.has(effect.stat) || effect.kind === 'penetration') {
    return skill.minion ? { ...effect, subject: 'minion' } : effect;
  }
  if (skill.pack && effect.stat === 'life') {
    return { ...effect, stat: 'companionLife' };
  }
  return { ...effect, subject: 'other' };
}

function supportEffects(supports, skill) {
  const effects = [];
  for (const support of supports) {
    effects.push(...(actsByProxy(skill) ? support.e.map(effect => ofProxy(effect, skill)) : support.e));
    if (support.costMultiplier) {
      effects.push({ kind: 'more', stat: 'cost', value: support.costMultiplier - 100 });
    }
  }
  return effects;
}

function effectsOfPart(build, part, exceptSlot) {
  if (part === 'skill') {
    return build.skill.e || [];
  }
  if (part === 'supports') {
    return supportEffects(build.supports, build.skill);
  }
  if (part === 'buffs') {
    return build.buffs.flatMap(piece => piece.e);
  }
  if (part === 'helpers') {
    return (build.helpers || []).flatMap(piece => piece.e || []);
  }
  if (part === 'gear') {
    const effects = [];
    for (const [slot, item] of Object.entries(build.gear)) {
      if (item && slot !== exceptSlot) {
        effects.push(...item.effects);
      }
    }
    return effects;
  }
  return build[part]?.effects || [];
}

// The sheet of the build without one part (or one gear slot): what candidates for it are tried on.
function sheetWithout(build, leftOut = null, exceptSlot = null) {
  const sheet = emptySheet();
  for (const part of ALL_PARTS) {
    if (part !== leftOut) {
      addEffects(sheet, effectsOfPart(build, part, exceptSlot), build.context);
    }
  }
  return sheet;
}

function scoreWith(base, effects, build) {
  const sheet = copyOfSheet(base);
  addEffects(sheet, effects, build.context);
  return figuresOf(sheet, build).score;
}

// ---------- what the build keeps up ----------
// The conditions the build's own figures decide, as shares of the fight.
const FIGURE_CONDITIONS = new Set(['companionNear', 'allyNear', 'surrounded', 'recentHit', 'recentCrit', 'noRecentCrit', 'recentMeleeHit', 'recentProjectileHit', 'recentShock', 'recentSpell', 'leeching',
  'hasEnergyShield', 'noEnergyShield', 'openWeaknessNear', 'markConsumed', 'mostSupports:blue', 'manaFlask', 'enemyShocked', 'enemyPoisoned', 'enemyBleeding', 'enemyCursed', 'enemyExposed', 'enemyElementalAilment', 'enemyAilment',
  'enemyIgnited', 'enemyChilled', 'enemyArmourBroken', 'enemyBlinded', 'enemyMaimed', 'sigil', 'recentReload', 'boltsReloaded', 'demonForm', 'demonflame', 'demonflameBeyond']);

// Sigil of Power gains a Stage for every half of the maximum Mana spent in it, at most one a second and four in all, and is put down
// again when it ends: the Stages there on average, of the four its line counts, while you stand in it.
const SIGIL = { stages: 4, manaShare: 0.5, leastSeconds: 1, seconds: 11.9 };

function sigilUptime({ damage, pools, mana }) {
  const spent = damage.manaPerSecond * mana.paid;
  if (spent <= 0) {
    return 0;
  }
  const each = Math.max(SIGIL.leastSeconds, SIGIL.manaShare * pools.mana / spent);
  let average = 0;
  for (let stage = 1; stage <= SIGIL.stages; stage += 1) {
    average += Math.max(0, 1 - stage * each / SIGIL.seconds);
  }
  return IN_AURA_SHARE * average / SIGIL.stages;
}

// {recentReload: how much of the time the last reload is recent, boltsReloaded: bolts loaded a second (Fresh Clip's lines count them)}.
function reloadUptimes({ reload, uses }) {
  if (!reload || uses <= 0) {
    return { recentReload: 0, boltsReloaded: 0 };
  }
  return { recentReload: Math.min(1, RECENTLY_SECONDS * uses / reload.shots), boltsReloaded: uses * reload.loadedPerUse };
}

// Critical Weakness lasts 8 seconds (poe2wiki.net/wiki/Critical_Weakness), and a crit sets the Mark off. Casting one every 8 seconds takes half a
// second, and one is late now and then: 0.85, judged.
const CRITICAL_WEAKNESS_SECONDS = 8;
const MARK_TRUST = 0.85;

const SUPPORT_COLOURS = ['red', 'green', 'blue'];

function supportsOfColour(build, colour) {
  return build.supports.filter(support => support.colour === colour).length;
}

// "Most numerous" among the main skill's supports: the others' gems aren't planned. A tie counts for each.
function isMostCommon(build, colour) {
  const count = supportsOfColour(build, colour);
  return count > 0 && SUPPORT_COLOURS.every(other => supportsOfColour(build, other) <= count);
}

function figureUptimes(build, figures, manaFlaskShare) {
  const { damage, pools } = figures;
  const { tags } = build.context;
  const hits = actsByProxy(build.skill) ? 0 : damage.hitsPerSecond; // "if you've Hit Recently": the character, not its minions or totems
  const hitLongAgo = Math.min(1, hits * LONG_AGO_SECONDS);
  const recentCrit = shareWithOne(damage.crit.chance / 100, hits * RECENTLY_SECONDS);
  let hasEnergyShield = pools.energyShield > 0 ? ENERGY_SHIELD_SHARE : 0;
  if (hasEnergyShield > 0 && pools.life <= 1) {
    hasEnergyShield = 1;
  }
  const castsNothing = build.skill.attack || actsByProxy(build.skill);
  let recentSpell = castsNothing ? 0 : 1;
  if (castsNothing) {
    recentSpell = Math.min(1, castCurses(build).reduce((total, curse) => total + RECENTLY_SECONDS / curseSeconds(figures.sheet, curse), 0));
  }
  const shocked = damage.shock.uptime;
  const ignited = 1 - (1 - damage.ignitedUptime) * (1 - (build.skill.setUp?.ignites ?? 0)) * (1 - (figures.sheet[SLOT.ignitesNearby] > 0 ? IN_AURA_SHARE : 0));
  const noElemental = (1 - shocked) * (1 - ignited) * (1 - damage.chilledUptime);
  return {
    recentHit: Math.min(1, hits * RECENTLY_SECONDS), recentCrit, noRecentCrit: 1 - recentCrit, recentSpell,
    surrounded: ENEMIES_TO_SURROUND - figures.sheet[SLOT.fewerToSurround] <= 1 ? 1 : 0,
    recentMeleeHit: tags.has('melee') ? hitLongAgo : 0,
    recentProjectileHit: build.skill.attack && tags.has('projectile') ? hitLongAgo : 0,
    recentShock: shareWithOne(damage.shock.chance / 100, hits * RECENTLY_SECONDS),
    leeching: damage.leech.life > 0 ? Math.min(1, hits) * (1 - FULL_LIFE_SHARE) : 0, // a leech lasts a second and ends at full life
    hasEnergyShield, noEnergyShield: pools.energyShield > 0 ? 0 : 1, manaFlask: manaFlaskShare,
    openWeaknessNear: figures.sheet[SLOT.revealsWeakness] > 0 ? CONDITION_UPTIME.openWeakness * IN_AURA_SHARE : 0,
    ...demonFormUptimes(figures),
    companionNear: figures.sheet[SLOT.companions] > 0 ? IN_AURA_SHARE : 0,
    allyNear: figures.sheet[SLOT.companions] > 0 || build.skill.minion ? IN_AURA_SHARE : 0,
    markConsumed: MARK_TRUST * shareWithOne(damage.crit.chance / 100, hits * CRITICAL_WEAKNESS_SECONDS), 'mostSupports:blue': isMostCommon(build, 'blue') ? 1 : 0, sigil: sigilUptime(figures), ...reloadUptimes(damage),
    enemyShocked: shocked, enemyPoisoned: damage.poisonUptime, enemyBleeding: damage.bleedUptime,
    enemyCursed: Math.max(0, ...(build.curses || []).map(curse => curseUptime(figures.sheet, curse))), ...heraldUptimes(build), enemyExposed: damage.exposureUptime,
    enemyIgnited: ignited, enemyChilled: damage.chilledUptime, enemyArmourBroken: damage.armourBroken,
    enemyBlinded: damage.sight.blinded, enemyMaimed: damage.sight.maimed,
    enemyElementalAilment: 1 - noElemental,
    enemyAilment: 1 - noElemental * (1 - damage.poisonUptime) * (1 - damage.bleedUptime),
  };
}

// What "per 100 maximum Life" and the like count: the build's own amounts, by the names SCALING_AMOUNTS gives them.
function scalingAmounts(build, figures) {
  const { attributes, pools, resistances } = figures;
  const amounts = { life: pools.maximumLife, mana: pools.mana, energyShield: pools.energyShield, spirit: figures.spirit, level: build.level,
    str: attributes.str, dex: attributes.dex, int: attributes.int, lowestAttribute: Math.min(attributes.str, attributes.dex, attributes.int),
    block: figures.avoidance.block, chaosResistance: resistances.chaos.value, fireResistance: resistances.fire.value,
    coldResistance: resistances.cold.value,
    minions: IN_AURA_SHARE * Math.max(figures.sheet[SLOT.companions], figures.damage.minions?.count ?? 0), 'item armour+evasion offhand': 0 };
  for (const colour of SUPPORT_COLOURS) {
    amounts['supports ' + colour] = supportsOfColour(build, colour);
  }
  for (const slot of [...WORN_PIECES, 'offhand']) {
    const own = build.gear[slot]?.own || {};
    for (const stat of DEFENCE_STATS) {
      amounts['item ' + stat + ' ' + slot] = own[stat] || 0;
      amounts['item ' + stat] = (amounts['item ' + stat] || 0) + (own[stat] || 0);
    }
  }
  amounts['item armour+evasion offhand'] = amounts['item armour offhand'] + amounts['item evasion offhand'];
  return amounts;
}

function largestAmountChange(next, before) {
  return Math.max(...Object.entries(next).map(([name, amount]) => Math.abs(amount - (before[name] ?? 0)) / Math.max(1, Math.abs(amount))));
}

const AFFECTED_BY = 'affectedBy:';

function heraldUptimes(build) {
  const heralds = build.buffs.filter(buff => buff.tags?.includes('herald'));
  const uptimes = Object.fromEntries(heralds.map(buff => [AFFECTED_BY + buff.name, 1]));
  return { ...uptimes, [AFFECTED_BY + 'Herald']: heralds.length > 0 ? 1 : 0 };
}

function isFigureCondition(condition) {
  return Boolean(condition) && (FIGURE_CONDITIONS.has(condition) || condition.startsWith(AFFECTED_BY) || condition.startsWith(SCALING));
}

function dependsOnFigures(build) {
  return ALL_PARTS.some(part => effectsOfPart(build, part).some(effect => isFigureCondition(effect.condition)));
}

function waitsForDamage(build) {
  return (build.helpers || []).some(helper => helper.trigger === 'damage' || helper.readies?.glory);
}

// What a build keeps up changes its figures, and those what it keeps up: worked out again until they agree, starting from
// nothing kept up, so nothing holds only because it was assumed.
const SETTLING_ROUNDS = 5;
const SETTLED = 0.002;

function settledFigures(build) {
  const judged = { ...build, requirements: requirementsOf(build), context: contextOf(build.skill, build.weaponClass, build.offhandClass, build.addedTags) };
  const { uptimes, amounts } = judged.context;
  uptimes.recentSpell = 0;
  let sheet = sheetWithout(judged);
  let figures = figuresOf(sheet, judged);
  const measureTrigger = () => {
    if (judged.trigger) {
      judged.trigger = triggeredUse(judged);
    }
    if (judged.grantedHits?.length > 0) {
      judged.grantedHits = judged.grantedHits.map(({ hit }) => ({ hit, parts: hit.parts.map(part => ({ when: part.when, ...grantedUse(judged, part.skill) })) }));
    }
    judged.supportHits = measuredSupportHits(judged);
    judged.helperHits = helperHitsOf(judged);
    if (Object.keys(judged.helperHits).length > 0 || judged.trigger || judged.grantedHits?.length > 0 || judged.supportHits.length > 0) {
      figures = figuresOf(sheet, judged);
    }
  };
  measureTrigger();
  for (let round = 0; round < SETTLING_ROUNDS; round += 1) {
    const next = figureUptimes(judged, figures, manaFlaskShareOf(sheet, build.manaFlask));
    const change = Math.max(...Object.entries(next).map(([name, share]) => Math.abs(share - (uptimes[name] ?? 0))));
    const nextAmounts = scalingAmounts(judged, figures);
    const amountChange = largestAmountChange(nextAmounts, amounts);
    Object.assign(uptimes, next);
    Object.assign(amounts, nextAmounts);
    judged.context.dps = figures.damage.sustained;
    judged.context.shocksPerSecond = figures.damage.hitsPerSecond * figures.damage.shock.chance / 100;
    if (Math.max(change, amountChange) < SETTLED || !(dependsOnFigures(judged) || waitsForDamage(judged))) {
      break;
    }
    sheet = sheetWithout(judged);
    figures = figuresOf(sheet, judged);
  }
  measureTrigger(); // once more, with what the build keeps up
  judged.context.resources = figures.resources;
  figures.keptUp = keptUp(judged);
  return { figures, context: judged.context, trigger: judged.trigger, grantedHits: judged.grantedHits, supportHits: judged.supportHits, helperHits: judged.helperHits };
}

// The conditions the build's counted lines stand on, and the share of the fight each holds: {condition: share}.
function keptUp(build) {
  const shares = {};
  for (const part of ALL_PARTS) {
    for (const effect of effectsOfPart(build, part)) {
      if (effect.condition && !effect.condition.startsWith(SCALING) && effectCounts(effect, build.context)) {
        shares[effect.condition] = isLate(effect) ? lateUptime(effect.condition, build.context.resources) : uptimeOf(effect.condition, build.context);
      }
    }
  }
  return shares;
}

function manaFlaskShareOf(sheet, flask) {
  return flask ? Math.min(1, manaFlaskUses(sheet, flask) * LONG_AGO_SECONDS / FIGHT_SECONDS) : 0;
}

export function evaluateBuild(build) {
  return settledFigures(build).figures;
}

// The next pieces are tried with what the build keeps up now.
function settle(build) {
  const settled = settledFigures(build);
  build.context = settled.context;
  build.trigger = settled.trigger ?? null;
  build.grantedHits = settled.grantedHits;
  build.supportHits = settled.supportHits;
  build.helperHits = settled.helperHits;
}

// ---------- the data, prepared once ----------
export function prepareMechanics2(mechanics, treeData, gear) {
  return { mechanics, treeData, gear, monster: mechanics.monster, trees: new Map(), ascendancyTrees: new Map(),
    classes: new Map(mechanics.classes.map(entry => [entry.name, entry])),
    skills: new Map(mechanics.skills.map(skill => [skill.name, skill])),
    uniques: new Map(mechanics.uniques.map(unique => [unique.name, unique])) };
}

// The shared tree planner (public/buildtree.js) measures an effect by its number, so a rule without one ("Elemental Damage also
// Contributes to Bleeding Magnitude") counts for nothing there unless a keystone has it. Here such a rule gets the number 1.
function withRulesCounted(nodes) {
  const counted = {};
  for (const [id, node] of Object.entries(nodes)) {
    const hasRule = (node.e || []).some(effect => effect.kind === 'flag');
    counted[id] = hasRule ? { ...node, e: node.e.map(effect => (effect.kind === 'flag' ? { ...effect, value: 1 } : effect)) } : node;
  }
  return counted;
}

// The class's own tree: a few passives near its start read differently for it.
export function treeOfClass(index, className, ignoresRules = false) {
  const key = className + (ignoresRules ? '|numbers only' : '');
  if (!index.trees.has(key)) {
    const nodes = { ...index.treeData.nodes };
    for (const [id, swapped] of Object.entries(index.treeData.swaps[className] || {})) {
      nodes[id] = { ...nodes[id], ...swapped, e: swapped.e, u: swapped.u };
    }
    index.trees.set(key, prepareTree({ ...index.treeData, nodes: ignoresRules ? nodes : withRulesCounted(nodes) }));
  }
  return index.trees.get(key);
}

export function ascendancyTreeOf(index, ascendancyId, ignoresRules = false) {
  const key = ascendancyId + (ignoresRules ? '|numbers only' : '');
  if (!index.ascendancyTrees.has(key)) {
    const data = index.treeData.ascendancies[ascendancyId];
    index.ascendancyTrees.set(key, prepareTree({
      budget: index.treeData.ascendancyBudget, starts: { [ascendancyId]: data.start }, nodes: ignoresRules ? data.nodes : withRulesCounted(data.nodes), groups: data.groups,
      orbitRadii: index.treeData.orbitRadii }));
  }
  return index.ascendancyTrees.get(key);
}

// Every class and ascendancy pair: [{className, id, name}].
export function ascendanciesOf(index) {
  const list = [];
  for (const entry of index.mechanics.classes) {
    for (const ascendancy of entry.ascendancies) {
      list.push({ className: entry.name, id: ascendancy.id, name: ascendancy.name });
    }
  }
  return list;
}

// The weapon classes a skill can be used with. A spell takes a wand or a staff, whose lines are made for spells.
export function weaponChoices2(skill) {
  if (skill.minion) {
    return ['Sceptre'];
  }
  if (!skill.attack) {
    return skill.weaponBase ? skill.weapons : ['Wand', 'Staff'];
  }
  if (skill.weapons) {
    return skill.weapons.filter(classId => ITEM_CLASSES_POE2[classId].attack);
  }
  return [];
}

const SHIELD_CLASSES = ['TowerShield', 'CrestShield', 'Targe', 'Buckler'];

// The off hands tried beside a weapon class.
function offhandChoices(skill, weaponClass) {
  if (weaponClass === 'Bow') {
    return ['Quiver'];
  }
  if (ITEM_CLASSES_POE2[weaponClass].hands === 2) {
    return [];
  }
  if (ITEM_CLASSES_POE2[weaponClass].dualWield && skill.dualWield) {
    return [...SHIELD_CLASSES, weaponClass];
  }
  return skill.attack ? SHIELD_CLASSES : ['Focus', ...SHIELD_CLASSES];
}

// ---------- supports ----------
// A support of a minion's gem must fit the gem or what the minions do, and nothing it excludes may be true of the gem.
function supportsMinion(support, skill) {
  const reach = support.ignoresMinions ? skill.types : [...skill.types, ...skill.minionTypes];
  return supportMatchesTypes({ allowed: support.allowed, excluded: [] }, new Set(reach))
    && supportMatchesTypes({ allowed: [], excluded: support.excluded }, new Set(skill.types));
}

export function supportAllowed(support, build, chosen, options) {
  if (options.banned.has(support.name) || (support.lineage && !options.lineage)) {
    return false;
  }
  if (support.hiddenCost || support.spirit) {
    return false; // its text hides a price, or it takes Spirit the buffs use
  }
  if ((support.weapons && build.skill.attack && !support.weapons.includes(build.weaponClass)) || !hasUsesFor(support, build.skill)) {
    return false;
  }
  for (const other of chosen) {
    if (other.families.some(family => support.families.includes(family))) {
      return false; // one support of a category per skill
    }
  }
  if (build.skill.minion) {
    return supportsMinion(support, build.skill);
  }
  return supportFits(support, typesWithSupports(build.skill, chosen), new Set(), true) === 'skill';
}

const LEAST_SUPPORT_GAIN = 1.005;

// The five supports that raise the score most, added one at a time, then each tried again against the rest.
// A support is weighed with the conditions as they were without it, and may end one it lives on: Immolate's damage is against
// ignited enemies, and with it the skill can't ignite. Each one is weighed again in the settled build, and a support that does
// nothing there is left out while the sockets are filled anew.
function supportsThatHold(build, index, options) {
  const banned = new Set(options.banned);
  for (;;) {
    const supports = chooseSupports(build, index, { ...options, banned });
    const { score } = evaluateBuild({ ...build, supports });
    const idle = supports.filter(support => evaluateBuild({ ...build, supports: supports.filter(one => one !== support) }).score * LEAST_SUPPORT_GAIN >= score);
    if (idle.length === 0) {
      return supports;
    }
    for (const support of idle) {
      banned.add(support.name);
    }
  }
}

function chooseSupports(build, index, options) {
  const base = sheetWithout(build, 'supports');
  const candidates = index.mechanics.supports.filter(support => support.e.length > 0 || support.hit);
  const measured = new Map(); // a hit a support adds takes nothing from the other supports, so once is enough
  const hitsOf = support => {
    if (!measured.has(support.name)) {
      measured.set(support.name, measuredSupportHits({ ...build, supports: [support] }));
    }
    return measured.get(support.name);
  };
  const scoreOfSet = chosen => scoreWith(base, supportEffects(chosen, build.skill), { ...build, supports: chosen, supportHits: chosen.flatMap(hitsOf) });
  const chosen = [];
  const addBest = () => {
    const current = scoreOfSet(chosen);
    let best = null;
    let bestScore = current * LEAST_SUPPORT_GAIN;
    for (const support of candidates) {
      if (!supportAllowed(support, build, chosen, options)) {
        continue;
      }
      const score = scoreOfSet([...chosen, support]);
      if (score > bestScore) {
        best = support;
        bestScore = score;
      }
    }
    if (best !== null) {
      chosen.push(best);
    }
    return best !== null;
  };
  while (chosen.length < SUPPORT_SOCKETS && addBest()) {
    // addBest puts the next support in
  }
  for (let place = 0; place < chosen.length; place += 1) {
    chosen.splice(0, 1);
    addBest();
  }
  return chosen;
}

// ---------- the curse ----------
const LEAST_CURSE_GAIN = 1.01;

// The curses, and the level of each, that raise the score most: a lower level asks for less Intelligence. An enemy can hold one, and
// one more for each line that says so. Fewer when none is worth its cast time (or its Spirit, as an aura), mana and attributes.
function chooseCurses(build, index, options) {
  const base = sheetWithout(build);
  const scoreOfCurses = curses => {
    const trial = { ...build, curses };
    trial.requirements = requirementsOf(trial);
    return scoreWith(base, [], trial);
  };
  const auraFits = curses => {
    const factor = reservationFactor(base);
    const taken = build.buffs.reduce((total, buff) => total + Math.ceil(buff.spirit * factor), 0) + (build.trigger ? Math.ceil(build.trigger.gem.spirit * factor) : 0);
    return !build.skill.minion && taken + Math.ceil(curseSpirit({ curses }) * factor) <= spiritOf(base);
  };
  const candidates = curseCandidates(index, options);
  let chosen = [];
  let score = scoreOfCurses(chosen);
  for (let place = 0; place < 1 + base[SLOT.extraCurse]; place += 1) {
    let best = null;
    let bestScore = score * LEAST_CURSE_GAIN;
    for (const curse of candidates) {
      const curses = [...chosen, curse];
      if (chosen.some(one => one.name === curse.name) || (curse.aura && !auraFits(curses))) {
        continue;
      }
      const trialScore = scoreOfCurses(curses);
      if (trialScore > bestScore) {
        best = curse;
        bestScore = trialScore;
      }
    }
    if (best === null) {
      break;
    }
    chosen = [...chosen, best];
    score = bestScore;
  }
  return chosen;
}

// Every curse as a cast, and as an aura through Blasphemy.
function curseCandidates(index, options) {
  const allowed = index.mechanics.curses.filter(curse => !options.banned.has(curse.name));
  const aura = index.mechanics.curseAura;
  if (!aura || options.banned.has(aura.name)) {
    return allowed;
  }
  return [...allowed, ...allowed.map(curse => ({ ...curse, aura: aura.name, spirit: aura.spirit, less: aura.less, castTime: 0,
    requires: raiseTo({ ...curse.requires }, aura.requires || {}) }))];
}

// A curse as an aura and the buffs want the same Spirit: the aura first, or the buffs first and the curse with what they leave.
function shareSpirit(build, index, options) {
  const curseFirst = { ...build, buffs: chooseBuffs(build, index, options) };
  const buffsFirst = { ...build, curses: castCurses(build) };
  buffsFirst.buffs = chooseBuffs(buffsFirst, index, options);
  setCurse(buffsFirst, index, options);
  setCurse(curseFirst, index, options);
  const better = evaluateBuild(buffsFirst).score > evaluateBuild(curseFirst).score ? buffsFirst : curseFirst;
  build.buffs = better.buffs;
  build.curses = better.curses;
  build.requirements = better.requirements;
}

function setCurse(build, index, options) {
  build.curses = chooseCurses(build, index, options);
  build.requirements = requirementsOf(build);
}

// ---------- helpers: second skills used for the charges they give ----------
const LEAST_TRIGGER_GAIN = 1.02;
const SPELLS_TRIED = 4; // the ones that deal most for their cast time, evaluated whole
const MOST_HELPERS = 2;
const MOST_TRAPS_BESIDE = 4; // a skill gem each
const LEAST_HELPER_GAIN = 1.01;

// Whether there is still room for it: the other traps of a trap build don't take the place of the rest.
function hasRoomFor(helper, chosen) {
  const alike = chosen.filter(one => Boolean(one.trap) === Boolean(helper.trap)).length;
  return alike < (helper.trap ? MOST_TRAPS_BESIDE : MOST_HELPERS);
}

// The supports of the main trap are put in the others as well, where they fit.
function supportsTrap(support, skill) {
  return hasUsesFor(support, skill) && (support.weapons ?? ['TrapTool']).includes('TrapTool') && supportFits(support, new Set(skill.types), new Set(), true) === 'skill';
}

// "-1 Cooldown use" takes the only one of some traps, which then can't be thrown.
function hasUsesFor(support, skill) {
  return (skill.uses ?? 1) > support.e.filter(effect => effect.stat === 'usesTaken').reduce((total, effect) => total + effect.value, 0);
}

// A spell ends an animal form, and a mark or an orb is one.
function helperAllowed(helper, build, options) {
  if (helper.perPower) {
    const { tags, form } = build.skill;
    return !options.banned.has(helper.name) && !actsByProxy(build.skill) && tags.includes(helper.empowers) && (helper.form ?? null) === (form ?? null);
  }
  if (helper.sets) {
    return !options.banned.has(helper.name) && helper.sets === build.skill.page;
  }
  if (helper.readies && !options.withReadied) {
    return false;
  }
  if (helper.hits || helper.readies) {
    return !options.banned.has(helper.name) && !actsByProxy(build.skill) && strikesBeside(helper, build.skill, build.weaponClass);
  }
  if (helper.supports === 'spell' && (build.skill.attack || weaponGrants(build, helper.page))) {
    return false; // no use, or already there
  }
  return !options.banned.has(helper.name) && !actsByProxy(build.skill) && !build.skill.form && !(helper.trigger === 'spells' && build.skill.attack);
}

function chooseHelpers(build, index, options) {
  const base = sheetWithout(build, 'helpers');
  const measured = {}; // several versions of one gem hit alike
  const scoreOfHelpers = helpers => {
    const trial = { ...build, helpers };
    for (const helper of helpers.filter(one => one.hits && !measured[one.name])) {
      Object.assign(measured, helperHitsOf({ ...build, helpers: [helper] }));
    }
    trial.helperHits = measured;
    trial.requirements = requirementsOf(trial);
    return scoreWith(base, effectsOfPart(trial, 'helpers'), trial);
  };
  let chosen = [];
  let score = scoreOfHelpers(chosen);
  for (;;) {
    let best = null;
    let bestScore = score * LEAST_HELPER_GAIN;
    for (const helper of index.mechanics.helpers || []) {
      if (chosen.some(one => one.page === helper.page) || !hasRoomFor(helper, chosen) || !helperAllowed(helper, build, options)) {
        continue;
      }
      const tried = scoreOfHelpers([...chosen, helper]);
      if (tried > bestScore) {
        best = helper;
        bestScore = tried;
      }
    }
    if (best === null) {
      break;
    }
    chosen = [...chosen, best];
    score = bestScore;
  }
  return chosen;
}

// The first plans of a skill that spends charges already have what gives them: without any, nothing about it can be compared.
function startingHelpers(build, index, options) {
  const { spends } = build.skill;
  const giving = spends ? (index.mechanics.helpers || []).filter(helper => helper.gives === spends.kind && helperAllowed(helper, build, options)) : [];
  return giving.filter((helper, place) => giving.findIndex(other => other.page === helper.page) === place); // a gem once, though it may be offered in versions
}

function setHelpers(build, index, options) {
  build.helpers = options.keepHelpers ? startingHelpers(build, index, options) : chooseHelpers(build, index, options);
  build.requirements = requirementsOf(build);
}

// ---------- Spirit buffs ----------
// A spell that a trigger gem can set off, with figures that a single use has.
function canBeTriggered(spell, options) {
  return !spell.attack && !spell.weaponBase && !actsByProxy(spell) && spell.types.includes('Triggerable') && spell.castTime > 0 && Boolean(spell.levels[20].base)
    && !spell.spends?.needs && !spell.lasting && !spell.freeRepeats && !spell.situational && !options.banned.has(spell.name);
}

// The spells a gem can set off that deal most for their cast time.
function likelySpells(build, gem, index, options) {
  const perCastTime = spell => triggeredUse({ ...build, trigger: { gem, spell } }).dealt / spell.castTime;
  const spells = index.mechanics.skills.filter(skill => skill !== build.skill && canBeTriggered(skill, options)
    && (!gem.spellType || skill.types.includes(gem.spellType)));
  return spells.map(spell => [perCastTime(spell), spell]).sort((one, other) => other[0] - one[0]).slice(0, SPELLS_TRIED).map(([, spell]) => spell);
}

// The passive that grants a trigger gem does nothing until a spell is in it, so the ascendancy is also planned with one in place.
function tryGrantedTrigger(build, index, options) {
  const effects = Object.values(index.treeData.ascendancies[build.ascendancy.id].nodes).flatMap(node => node.e || []);
  for (const gem of index.mechanics.triggers || []) {
    if (!gem.needs || options.banned.has(gem.name) || !effects.some(effect => effect.stat === gem.needs) || !build.skill.types.includes('Melee')) {
      continue;
    }
    const [spell] = likelySpells(build, gem, index, options);
    if (!spell) {
      continue;
    }
    const committed = { ...build, trigger: { gem, spell } };
    committed.trigger = triggeredUse(committed);
    committed.requirements = requirementsOf(committed);
    committed.ascendancyTree = ascendancyPlan(committed, index, options);
    if (evaluateBuild(committed).score > evaluateBuild(build).score) {
      Object.assign(build, { trigger: committed.trigger, requirements: committed.requirements, ascendancyTree: committed.ascendancyTree });
    }
  }
}

// Trigger gem and spell with the buffs that the Spirit left still pays for: {trigger, buffs}, or null when buffs alone do more (unless
// the player asked for one: options.useTrigger) or nothing would feed the gem.
// The gear with the weapon on the base that grants the skill, or null when it can't be.
function gearGranting(build, name, index, options) {
  if (weaponGrants(build, name)) {
    return build.gear;
  }
  const { weapon } = build.gear;
  const base = (index.mechanics.grantingBases?.[build.weaponClass] || []).find(one => one.grants.includes(name) && !options.banned.has(one.name));
  if (!base || !weapon || weapon.unique || build.skill.weaponBase) {
    return null;
  }
  return { ...build.gear, weapon: onBase(weapon, base, index.gear) };
}

function chooseTrigger(build, index, options) {
  if (actsByProxy(build.skill)) {
    return null;
  }
  const without = { ...build, trigger: null };
  without.buffs = chooseBuffs(without, index, options);
  let best = null;
  const figuresWithout = evaluateBuild(without);
  let bestScore = options.useTrigger ? 0 : figuresWithout.score * LEAST_TRIGGER_GAIN;
  const sheet = sheetWithout(without);
  for (const gem of index.mechanics.triggers || []) {
    const gear = gem.granted ? gearGranting(build, gem.name, index, options) : build.gear;
    if (options.banned.has(gem.name) || gear === null || !triggerWorks(gem, sheet, build.skill) || spiritCost(gem, figuresWithout) > figuresWithout.spirit) {
      continue;
    }
    const likely = likelySpells(build, gem, index, options);
    if (likely.length === 0) {
      continue;
    }
    const buffs = chooseBuffs({ ...build, gear, trigger: { gem, spell: likely[0], dealt: 0, mana: 0 } }, index, options);
    for (const spell of likely) {
      const trial = { ...build, gear, buffs, trigger: { gem, spell } };
      const { score, damage } = evaluateBuild(trial);
      if (score > bestScore && damage.triggered?.dps > 0) {
        best = { trigger: { gem, spell }, buffs, gear };
        bestScore = score;
      }
    }
  }
  return best;
}

function setTrigger(build, index, options) {
  const best = chooseTrigger(build, index, options);
  build.trigger = best ? best.trigger : null;
  if (best) {
    build.buffs = best.buffs;
    build.gear = best.gear;
  }
  build.requirements = requirementsOf(build);
}

function chooseBuffs(build, index, options) {
  const base = sheetWithout(build, 'buffs');
  const figures = figuresOf(base, build);
  let spirit = figures.spirit - (build.trigger ? spiritCost(build.trigger.gem, figures) : 0) - Math.ceil(curseSpirit(build) * figures.reservationFactor);
  const chosen = build.grantedBuff ? [build.grantedBuff] : [];
  const scoreOfBuffs = buffs => scoreWith(base, buffs.flatMap(piece => piece.e), { ...build, buffs });
  let score = scoreOfBuffs(chosen);
  const candidates = index.mechanics.buffs.filter(buff => buff.e.length > 0 && buff.name !== build.grantedBuff?.name && buff.name !== build.skill.name && !options.banned.has(buff.name));
  for (;;) {
    let best = null;
    let bestPerSpirit = 0;
    for (const buff of candidates) {
      const cost = spiritCost(buff, figures);
      if (chosen.includes(buff) || cost > spirit) {
        continue;
      }
      const gain = scoreOfBuffs([...chosen, buff]) / score - 1;
      if (gain > 0.005 && gain / cost > bestPerSpirit) {
        best = buff;
        bestPerSpirit = gain / cost;
      }
    }
    if (best === null) {
      return chosen;
    }
    chosen.push(best);
    spirit -= spiritCost(best, figures);
    score = scoreOfBuffs(chosen);
  }
}

// ---------- rare gear ----------
export const GEAR_LEVELS2 = [
  { id: 'starter', label: 'Starting out', prefixes: 2, suffixes: 2, note: 'item level 55, four good modifiers' },
  { id: 'endgame', label: 'Endgame', prefixes: 3, suffixes: 2, note: 'item level 75, five good modifiers' },
  { id: 'best', label: 'Best in slot', prefixes: 3, suffixes: 3, note: 'item level 82, six top modifiers' },
];

function gearLevelOf(id) {
  return GEAR_LEVELS2.find(level => level.id === id) || GEAR_LEVELS2[1];
}

const ARMOUR_SLOTS = [['body', 'Body Armour'], ['helmet', 'Helmet'], ['gloves', 'Gloves'], ['boots', 'Boots']];
const JEWELLERY_SLOTS = [['amulet', 'Amulet'], ['ring', 'Ring'], ['ring2', 'Ring'], ['ring3', 'Ring'], ['belt', 'Belt']];
export const GEAR_SLOTS2 = ['weapon', 'offhand', 'helmet', 'body', 'gloves', 'boots', 'amulet', 'ring', 'ring2', 'belt', 'ring3', 'phylactery'];
// Slots only an ascendancy opens (settleOpenedSlots fills and empties them): Unfurled Finger's third ring, and the Crystalline Phylactery's jewel,
// which gives twice what it says.
const OPENED_SLOTS = { ring3: 'ringSlot', phylactery: 'jewelSlot' };
const PHYLACTERY_EFFECT = 2;

// Every kind of rare that can go in the slot: [{class, kind, base}].
function itemKindsFor(build, gear, slot, offhandClass) {
  const kinds = [];
  const armourClass = ARMOUR_SLOTS.find(([name]) => name === slot);
  if (armourClass) {
    for (const [kind, base] of Object.entries(gear.bases.armour[slot] || {})) {
      kinds.push({ class: armourClass[1], kind, base });
    }
    return kinds;
  }
  const jewelleryClass = JEWELLERY_SLOTS.find(([name]) => name === slot);
  if (jewelleryClass) {
    for (const base of gear.bases.jewellery[slot.startsWith('ring') ? 'ring' : slot]) {
      kinds.push({ class: jewelleryClass[1], kind: '', base });
    }
    return kinds;
  }
  if (slot === 'weapon' && build.skill.weaponBase) {
    return [{ class: build.weaponClass, kind: '', base: build.skill.weaponBase }];
  }
  if (slot === 'weapon') {
    const bases = gear.bases.weapons[build.weaponClass] || [{ name: ITEM_CLASSES_POE2[build.weaponClass].label }];
    return bases.map(base => ({ class: build.weaponClass, kind: '', base }));
  }
  if (ITEM_CLASSES_POE2[offhandClass]?.dualWield) {
    return (gear.bases.weapons[offhandClass] || []).map(base => ({ class: offhandClass, kind: '', base }));
  }
  if (offhandClass === 'Quiver') {
    return [{ class: 'Quiver', kind: '', base: { name: 'Quiver' } }];
  }
  for (const [kind, base] of Object.entries(gear.bases.offhands[offhandClass] || {})) {
    kinds.push({ class: offhandClass, kind, base });
  }
  return kinds;
}

// The affixes that raise the score most, one at a time, within the level's prefixes and suffixes and one per group.
function fillAffixes(kind, slot, gear, level, scoreOfItem, augments = []) {
  const pool = (gear.pools[kind.class]?.[kind.kind] || []).filter(affix => affix.at[level.id]);
  const chosen = [];
  let item = rareItem(gear, slot, kind.class, kind.kind, kind.base, chosen, level.id, augments);
  let score = scoreOfItem(item);
  const open = { p: level.prefixes, s: level.suffixes };
  while (open.p + open.s > 0) {
    let best = null;
    for (const affix of pool) {
      if (open[affix.side] === 0 || chosen.some(other => other.groups.some(group => affix.groups.includes(group)))) {
        continue;
      }
      const candidate = rareItem(gear, slot, kind.class, kind.kind, kind.base, [...chosen, affix], level.id, augments);
      const candidateScore = scoreOfItem(candidate);
      if (candidateScore > score && (best === null || candidateScore > best.score)) {
        best = { affix, item: candidate, score: candidateScore };
      }
    }
    if (best === null) {
      break;
    }
    chosen.push(best.affix);
    open[best.affix.side] -= 1;
    item = best.item;
    score = best.score;
  }
  return { item, score };
}

function slotScorer(build, slot) {
  const base = sheetWithout(build, null, slot);
  const others = requirementsOf(build, slot);
  const holdsWeapon = (slot === 'weapon' || slot === 'offhand') && build.skill.attack;
  const trial = { ...build, gear: { ...build.gear } }; // one copy for every candidate: this runs thousands of times
  return item => {
    trial.requirements = raiseRequirements({ ...others }, item);
    trial.gear[slot] = item;
    trial.weapon = holdsWeapon ? weaponOf(trial.gear) : build.weapon;
    return scoreWith(base, item.effects, trial);
  };
}

function putOn(build, slot, item) {
  build.gear[slot] = item;
  build.weapon = weaponOf(build.gear);
  build.requirements = requirementsOf(build);
}

// The same rare on another base: caster weapons and sceptres differ only in the skill they grant.
function onBase(item, base, gear) {
  return rareItem(gear, item.slot, item.class, item.kind, base, item.affixes, item.level, item.augments);
}

const LEAST_BASE_GAIN = 1.005;

function onBestGrantingBase(build, index, options, filled, scoreOfItem) {
  let best = filled;
  if (build.skill.weaponBase) {
    return best;
  }
  for (const base of index.mechanics.grantingBases?.[filled.item.class] || []) {
    if (options.banned.has(base.name)) {
      continue;
    }
    const item = onBase(filled.item, base, index.gear);
    const score = scoreOfItem(item);
    if (score > best.score * LEAST_BASE_GAIN) {
      best = { item, score };
    }
  }
  return best;
}

// Lament, Portent and Absent Amulets lack an affix or two and grant a persistent buff that reserves no Spirit. Each is tried with every buff
// it can have, with the Spirit that buff would have taken spent on others.
const LEAST_AMULET_GAIN = 1.01;

function tryGrantingAmulets(build, index, options) {
  if (!index.gear || options.gearLevel.id === 'starter' || build.gear.amulet?.unique) {
    return;
  }
  let best = null;
  let bestScore = evaluateBuild(build).score * LEAST_AMULET_GAIN;
  for (const amulet of index.mechanics.grantingBases?.Amulet || []) {
    if (options.banned.has(amulet.name)) {
      continue;
    }
    const level = { ...options.gearLevel, prefixes: options.gearLevel.prefixes - (amulet.fewer.p ?? 0), suffixes: options.gearLevel.suffixes - (amulet.fewer.s ?? 0) };
    const plain = { name: amulet.name, requires: amulet.requires };
    const { item } = fillAffixes({ class: 'Amulet', kind: '', base: plain }, 'amulet', index.gear, level, slotScorer(build, 'amulet'));
    for (const granted of grantedChoices(build, index, options, amulet)) {
      const base = { ...plain, text: ['Grants Skill: Level 20 ' + granted.piece.name], grants: [granted.piece.name] };
      const trial = { ...build, trigger: granted.trigger ?? build.trigger, gear: { ...build.gear, amulet: onBase(item, base, index.gear) } };
      trial.grantedBuff = granted.trigger ? null : granted.piece;
      trial.requirements = requirementsOf(trial);
      trial.buffs = chooseBuffs(trial, index, options);
      const { score } = evaluateBuild(trial);
      if (score > bestScore) {
        best = trial;
        bestScore = score;
      }
    }
  }
  if (best !== null) {
    Object.assign(build, { trigger: best.trigger, gear: best.gear, grantedBuff: best.grantedBuff, buffs: best.buffs, requirements: best.requirements });
  }
}

// [{piece: the buff or trigger gem without its Spirit, trigger}]
function grantedChoices(build, index, options, amulet) {
  const free = piece => ({ ...piece, spirit: 0, fromItem: amulet.name });
  const choices = index.mechanics.buffs.filter(buff => buff.spirit === amulet.spirit && buff.e.length > 0 && !options.banned.has(buff.name)).map(buff => ({ piece: free(buff) }));
  if (actsByProxy(build.skill)) {
    return choices;
  }
  for (const gem of index.mechanics.triggers || []) {
    if (gem.spirit !== amulet.spirit || options.banned.has(gem.name) || (build.trigger && build.trigger.gem.name !== gem.name)) {
      continue; // one trigger gem at a time is counted
    }
    const spell = build.trigger?.spell ?? likelySpells(build, gem, index, options)[0];
    if (spell) {
      choices.push({ piece: free(gem), trigger: { ...triggeredUse({ ...build, trigger: { gem, spell } }), gem: free(gem) } });
    }
  }
  return choices;
}

// Fills the sockets, then chooses the modifiers again around what they hold: a Rune can take over a resistance.
function settleSockets(build, index, slot, options, filled, scoreOfItem) {
  const socketed = withFilledSockets(build, index, filled.item, options, scoreOfItem);
  const { augments } = socketed.item;
  if (augments.length === 0) {
    return socketed;
  }
  const { item } = socketed;
  const again = fillAffixes({ class: item.class, kind: item.kind, base: item.base }, slot, index.gear, options.gearLevel, scoreOfItem, augments);
  return again.score > socketed.score ? again : socketed;
}

function solveSlot(build, index, slot, options) {
  const held = build.gear[slot];
  if (held?.unique) {
    putOn(build, slot, withFilledSockets(build, index, held, options, slotScorer(build, slot)).item);
    return;
  }
  if (OPENED_SLOTS[slot] && !held) {
    return;
  }
  if (slot === 'phylactery') {
    putOn(build, slot, phylacteryJewel(build, index, options) ?? held);
    return;
  }
  const scoreOfItem = slotScorer(build, slot);
  let best = null;
  for (const kind of itemKindsFor(build, index.gear, slot, build.offhandClass)) {
    const filled = fillAffixes(kind, slot, index.gear, options.gearLevel, scoreOfItem);
    if (best === null || filled.score > best.score) {
      best = filled;
    }
  }
  if (best !== null && slot === 'weapon') {
    best = onBestGrantingBase(build, index, options, best, scoreOfItem);
  }
  if (best !== null) {
    best = settleSockets(build, index, slot, options, best, scoreOfItem);
  }
  if (best !== null) {
    if (slot === 'amulet') {
      build.grantedBuff = null;
    }
    const mustBeNormal = slot === 'body' && asksForNormalBody(build.ascendancyTree?.effects || []);
    putOn(build, slot, mustBeNormal ? withoutModifiers(best.item) : best.item);
  }
}

function solveGear2(build, index, options, slots = GEAR_SLOTS2) {
  if (!index.gear) {
    return;
  }
  for (const slot of slots) {
    if (slot !== 'offhand' || build.offhandClass) {
      solveSlot(build, index, slot, options);
    }
  }
}

// The off hand class that suits the build best, tried with the rest of the gear on.
function chooseOffhand(build, index, options) {
  const choices = offhandChoices(build.skill, build.weaponClass);
  if (!index.gear || choices.length === 0) {
    return;
  }
  let best = null;
  for (const classId of choices) {
    setOffhand(build, classId);
    delete build.gear.offhand;
    build.weapon = weaponOf(build.gear);
    solveSlot(build, index, 'offhand', options);
    const { score } = evaluateBuild(build);
    if (best === null || score > best.score) {
      best = { classId, item: build.gear.offhand, score };
    }
  }
  setOffhand(build, best.classId);
  putOn(build, 'offhand', best.item);
}

function setOffhand(build, classId) {
  build.offhandClass = classId;
  build.context = contextOf(build.skill, build.weaponClass, classId, build.addedTags);
}

// A rare jewel for the tree's sockets: two prefixes and two suffixes, whichever colour gives most.
const JEWEL_AFFIXES = { prefixes: 2, suffixes: 2 };

// Potent Liquid Ferocity puts a crafted modifier on a rare jewel, as a suffix "(40-60)% increased Effect of Prefixes" or the reverse, in place of one
// of its four (poe2wiki.net/wiki/Potent_Liquid_Ferocity). Only one crafted modifier an item, so never with Potent Liquid Contempt's extra one.
const ADDS_UP = new Set(['increased', 'flat', 'added', 'chance', 'level', 'penetration', 'resistance']);
const FEROCITY = { effect: 50, levels: ['best'], sides: [{ boosted: 'p', crafted: 's', named: 'Prefixes' }, { boosted: 's', crafted: 'p', named: 'Suffixes' }] };

// The affix with its values raised, rounded down as the game shows whole numbers.
function boostedAffix(affix, levelId, percent) {
  const roll = affix.at[levelId];
  if (!roll) {
    return affix;
  }
  const raised = new Map();
  const effects = (roll.e || []).map(effect => {
    if (typeof effect.value !== 'number') {
      return effect;
    }
    const value = Math.trunc(effect.value * (1 + percent / 100));
    raised.set(String(Math.abs(effect.value)), String(Math.abs(value)));
    return { ...effect, value };
  });
  const text = roll.x.replace(/\d+(?:\.\d+)?/g, number => raised.get(String(Number(number))) ?? number);
  return { ...affix, at: { ...affix.at, [levelId]: { ...roll, x: text, e: effects } } };
}

function withRaisedJewels(gear, levelId, percent) {
  const pools = Object.fromEntries(Object.entries(gear.pools.Jewel).map(([kind, pool]) => [kind, pool.map(affix => boostedAffix(affix, levelId, percent))]));
  return { ...gear, pools: { ...gear.pools, Jewel: pools } };
}

// The best jewel of a kind with Ferocity's modifier on it.
function ferocityJewel({ kind, base }, side, gear, level, scoreOfItem) {
  const pool = gear.pools.Jewel[kind].map(affix => (affix.side === side.boosted ? boostedAffix(affix, level.id, FEROCITY.effect) : affix));
  const boostedGear = { ...gear, pools: { ...gear.pools, Jewel: { [kind]: pool } } };
  const open = side.crafted === 's' ? { ...level, suffixes: level.suffixes - 1 } : { ...level, prefixes: level.prefixes - 1 };
  const filled = fillAffixes({ class: 'Jewel', kind, base }, 'jewel', boostedGear, open, scoreOfItem);
  const crafted = { side: side.crafted, groups: ['Crafted'], isCrafted: true, at: { [level.id]: { x: FEROCITY.effect + '% increased Effect of ' + side.named, e: [] } } };
  return { item: { ...filled.item, affixes: [...filled.item.affixes, crafted] }, score: filled.score };
}

// The jewel chosen again for the finished tree, counted in every socket at once: seven jewels with magnitude "with Critical Hits" can carry a
// build that one wouldn't. The tree was planned with the first choice, which stays unless the new one scores more.
function refitJewels(build, index, options) {
  const sockets = (build.tree?.jewels || []).filter(jewel => jewel.kind === 'rare').length;
  if (sockets === 0 || !build.jewel || build.jewel.effects.some(effect => !ADDS_UP.has(effect.kind))) {
    return;
  }
  const timesSockets = (effects, sign) => effects.map(effect => (typeof effect.value === 'number' ? { ...effect, value: effect.value * sockets * sign } : effect));
  const bare = mergeEffects([build.tree.effects, timesSockets(build.jewel.effects, -1)]);
  const base = sheetWithout(build, 'tree');
  const scoreOfEffects = effects => scoreWith(base, mergeEffects([bare, timesSockets(effects, 1)]), build);
  const jewel = bestJewel(build, index, options, item => scoreOfEffects(item.effects));
  if (jewel === null || scoreOfEffects(jewel.effects) <= scoreOfEffects(build.jewel.effects)) {
    return;
  }
  build.jewel = jewel;
  build.tree = { ...build.tree, effects: mergeEffects([bare, timesSockets(jewel.effects, 1)]) };
}

// ---------- a jewel for each socket ----------
// Unique jewels whose whole text can be worked out. The Grand Spectrums multiply each other: each gives its line once for every one of them socketed
// (poe2wiki.net/wiki/Grand_Spectrum), three at most. A Prism of Belief raises the skill it names: the one bought for the build names the build's.
const GRAND_SPECTRUM = { name: 'Grand Spectrum', most: 3 };
const SINGLE_JEWELS = ['Prism of Belief'];
const THE_ADORNED = { name: 'The Adorned', effect: 75, affixes: { prefixes: 1, suffixes: 1 } }; // its middle roll; for magic jewels only, corrupted ones

function uniqueJewels(index, options, name) {
  if (!options.uniques || options.banned.has(name)) {
    return [];
  }
  return index.mechanics.uniques.filter(unique => unique.slot === 'jewel' && unique.name === name);
}

function uniqueJewelItem(unique, times = 1) {
  const effects = unique.e.map(({ condition, ...effect }) => ({ ...effect, value: effect.value * times }));
  return { slot: 'jewel', class: 'Jewel', unique, effects };
}

// Every way to pick so many of the list, repeats allowed: Grand Spectrums of the same colour can be worn together.
function picksOf(list, count) {
  if (count === 0) {
    return [[]];
  }
  return list.flatMap((first, place) => picksOf(list.slice(place), count - 1).map(rest => [first, ...rest]));
}

// The jewels of the finished tree, each socket's chosen with the others in place: past a point a second kind of modifier gives more than one more of
// the first. Then the unique jewels are tried in the sockets that give least. {items: one a socket, score}
function jewelsForSockets(build, index, options, bare) {
  const base = sheetWithout(build, 'tree');
  addEffects(base, bare, build.context);
  const scoreOf = items => scoreWith(base, items.flatMap(item => item?.effects || []), build);
  const count = build.tree.jewels.length;
  const improved = (items, adorned) => {
    const chosen = [...items];
    for (let place = 0; place < count; place += 1) {
      if (chosen[place]?.unique) {
        continue;
      }
      const others = chosen.filter((item, position) => position !== place);
      const found = bestJewel(build, index, options, item => scoreOf([...others, item]), adorned);
      if (found !== null && scoreOf([...others, found]) > scoreOf(chosen)) {
        chosen[place] = found;
      }
    }
    return chosen;
  };
  let best = { items: improved(build.tree.jewels.map(() => build.jewel), null) };
  best.score = scoreOf(best.items);
  const keepBetter = items => {
    const score = scoreOf(items);
    if (score > best.score * LEAST_UNIQUE_GAIN) {
      best = { items, score };
    }
  };
  for (const unique of SINGLE_JEWELS.flatMap(name => uniqueJewels(index, options, name))) {
    const named = { ...unique, text: unique.text.map(line => line.replace('of all Skills', 'of all ' + build.skill.name + ' Skills')) };
    keepBetter(withLeastReplaced(best.items, [uniqueJewelItem(named)], scoreOf));
  }
  const spectrums = uniqueJewels(index, options, GRAND_SPECTRUM.name);
  if (count >= GRAND_SPECTRUM.most) {
    const sets = picksOf(spectrums, GRAND_SPECTRUM.most).map(set => set.map(unique => uniqueJewelItem(unique, GRAND_SPECTRUM.most)));
    const before = best.items;
    for (const set of sets) {
      keepBetter(withLeastReplaced(before, set, scoreOf));
    }
  }
  for (const unique of uniqueJewels(index, options, THE_ADORNED.name)) {
    const empty = build.tree.jewels.map((jewel, place) => (place === 0 ? { ...uniqueJewelItem(unique), effects: [] } : null));
    keepBetter(improved(empty, THE_ADORNED));
  }
  return best;
}

// The new jewels in place of the ones whose loss costs least; a unique already chosen stays.
function withLeastReplaced(items, added, scoreOf) {
  const places = items.map((item, place) => place).filter(place => !items[place]?.unique);
  const scoreWithoutIt = new Map(places.map(place => [place, scoreOf(items.filter((item, position) => position !== place))]));
  places.sort((one, other) => scoreWithoutIt.get(other) - scoreWithoutIt.get(one));
  const result = [...items];
  if (places.length < added.length) {
    return result;
  }
  added.forEach((item, position) => {
    result[places[position]] = item;
  });
  return result;
}

function effectsOfPassives(build, index, options) {
  const tree = treeOfClass(index, build.classData.name, options.ignoresRules);
  return mergeEffects(build.tree.nodes.map(id => tree.nodes.get(id).effects || []));
}

export function fillEachSocket(build, index, options) {
  if (!build.jewel || !(build.tree?.jewels || []).length) {
    return;
  }
  const bare = effectsOfPassives(build, index, options);
  const { items } = jewelsForSockets(build, index, options, bare);
  build.tree = { ...build.tree, jewels: build.tree.jewels.map((jewel, place) => ({ ...jewel, item: items[place] })),
    effects: mergeEffects([bare, ...items.map(item => item?.effects || [])]) };
}

function timesEffect(effects, factor) {
  return effects.map(effect => (effect.value === undefined ? effect : { ...effect, value: effect.value * factor }));
}

function phylacteryJewel(build, index, options) {
  const base = sheetWithout(build, null, 'phylactery');
  const jewel = bestJewel(build, index, options, item => scoreWith(base, timesEffect(item.effects, PHYLACTERY_EFFECT), build));
  return jewel && { ...jewel, slot: 'phylactery', effects: timesEffect(jewel.effects, PHYLACTERY_EFFECT) };
}

// With The Adorned on the tree: a magic jewel, whose modifiers count for so much more.
function bestJewel(build, index, options, scoreOfJewel = null, adorned = null) {
  if (!index.gear) {
    return null;
  }
  const base = sheetWithout(build);
  const level = { ...options.gearLevel, prefixes: Math.min(JEWEL_AFFIXES.prefixes, options.gearLevel.prefixes), suffixes: JEWEL_AFFIXES.suffixes, ...adorned?.affixes };
  const gear = adorned === null ? index.gear : withRaisedJewels(index.gear, level.id, adorned.effect);
  let best = null;
  for (const kind of Object.keys(index.gear.pools.Jewel || {})) {
    const name = kind[0].toUpperCase() + kind.slice(1);
    const scoreOfItem = scoreOfJewel ?? (item => scoreWith(base, item.effects, build));
    const found = [fillAffixes({ class: 'Jewel', kind, base: { name } }, 'jewel', gear, level, scoreOfItem)];
    if (adorned === null && FEROCITY.levels.includes(level.id)) {
      found.push(...FEROCITY.sides.map(side => ferocityJewel({ kind, base: { name } }, side, index.gear, level, scoreOfItem)));
    }
    for (const filled of found) {
      if (best === null || filled.score > best.score) {
        best = filled;
      }
    }
  }
  return best === null || best.item.affixes.length === 0 ? null : best.item;
}

// ---------- the tree ----------
// A keystone changes a rule: one whose text wasn't read whole is never taken, nor a passive with a cost that can't be
// counted ("c" in the data says which), nor one the player banned.
export function forbiddenNodes(tree, data, options, wearsUniqueBody) {
  const forbidden = new Set();
  for (const node of tree.nodes.values()) {
    if ((node.kind === 'keystone' && data[node.id].u) || data[node.id].c || (wearsUniqueBody && asksForNormalBody(node.effects || []))) {
      forbidden.add(node.id);
    }
    if (node.name && options.banned.has(node.name)) {
      forbidden.add(node.id);
    }
  }
  return forbidden;
}

// Options of one passive (Redblade, Mutewind or Brinerot) share a place: "g" in the data names it, and a build has one of them. Where a plan
// takes two, it is planned again with each of them alone, and the best is kept.
function withOneOfEach(forbidden, data, plan, evaluate) {
  const planned = plan(forbidden);
  const seen = new Map();
  for (const id of planned.nodes) {
    const place = data[id]?.g;
    if (place && seen.has(place)) {
      const options = Object.keys(data).filter(other => data[other].g === place);
      const plans = [seen.get(place), id].map(kept => withOneOfEach(new Set([...forbidden, ...options.filter(other => other !== kept)]), data, plan, evaluate));
      return bestOf(plans, one => evaluate(one.effects));
    }
    seen.set(place, id);
  }
  return planned;
}

// What a tree's view draws: of options that share a place, the one taken or else the first, and nothing that only another option leads to.
export function treeAsDrawn(tree, data, taken) {
  const hidden = new Set();
  const shown = new Map();
  for (const [id, node] of Object.entries(data)) {
    if (node.g && (!shown.has(node.g) || taken.has(id))) {
      shown.set(node.g, id);
    }
  }
  for (const [id, node] of Object.entries(data)) {
    if (node.g && shown.get(node.g) !== id) {
      hidden.add(id);
    }
  }
  for (const [id, node] of Object.entries(data)) {
    if (!node.g && node.l.length > 0 && node.l.every(other => hidden.has(other))) {
      hidden.add(id);
    }
  }
  const nodes = new Map();
  for (const [id, node] of tree.nodes) {
    if (!hidden.has(id)) {
      nodes.set(id, { ...node, neighbours: node.neighbours.filter(other => !hidden.has(other)) });
    }
  }
  return { ...tree, nodes };
}

// A build's own passive ids (a code's) as this tree's: a passive with options goes by the option taken.
export function idsOnTree(data, ids, options) {
  const taken = new Set(ids);
  const found = [];
  const written = new Set();
  for (const [id, { a: asWritten }] of Object.entries(data)) {
    if (asWritten && asWritten.nodes.every(one => taken.has(one)) && (!asWritten.option || String(options[asWritten.nodes[0]]) === asWritten.option)) {
      found.push(id);
      asWritten.nodes.forEach(one => written.add(one));
    }
  }
  return [...ids.filter(id => !written.has(id)), ...found];
}

function plannedTree(build, tree, data, startName, part, options, jewel = null) {
  const base = sheetWithout(build, part);
  const evaluate = effects => scoreWith(base, effects, build);
  const matters = effect => mayCount(effect, build.context);
  const planOptions = { forbiddenKeystones: forbiddenNodes(tree, data, options, Boolean(build.gear.body?.unique)) };
  if (jewel !== null) {
    planOptions.jewels = { rare: { key: 'rare', kind: 'rare', name: jewel.base.name + ' jewel', effects: jewel.effects, points: 0 } };
  }
  const planned = withOneOfEach(planOptions.forbiddenKeystones, data, forbiddenKeystones => planTree(tree, startName, evaluate, matters, { ...planOptions, forbiddenKeystones }), evaluate);
  return { ...planned, nodes: takingOrder(planned.nodes, tree) };
}

// The planner lists each path from its goal back to the tree. This keeps its order of goals, best value for the points
// first, and puts every node after one it is reached from, so the plan can be followed point by point.
function takingOrder(nodes, tree) {
  const taken = new Set([nodes[0]]);
  const waiting = nodes.slice(1);
  while (waiting.length > 0) {
    const place = waiting.findIndex(id => tree.nodes.get(id).neighbours.some(other => taken.has(other)));
    if (place < 0) {
      throw new Error('the planned tree has a node nothing leads to');
    }
    taken.add(waiting[place]);
    waiting.splice(place, 1);
  }
  return [...taken];
}

function planMainTree(build, index, options) {
  const tree = treeOfClass(index, build.classData.name, options.ignoresRules);
  const data = { ...index.treeData.nodes, ...index.treeData.swaps[build.classData.name] };
  build.jewel = bestJewel(build, index, options);
  build.tree = plannedTree(build, tree, data, build.classData.name, 'tree', options, build.jewel);
}

function planAscendancy(build, index, options) {
  build.grantedHits = measuredHits(build, index);
  build.ascendancyTree = ascendancyPlan(build, index, options);
  const data = index.treeData.ascendancies[build.ascendancy.id].nodes;
  if (Object.values(data).some(node => asksForNormalBody(node.e || []))) {
    tryNormalBody(build, index, options);
  }
  tryGrantedTrigger(build, index, options);
  settleOpenedSlots(build, index, options);
  if (!options.isQuick) {
    return;
  }
  const { passiveChoice } = build.ascendancyTree;
  if (passiveChoice) {
    build.anyAttribute = passiveChoice; // the quick pass doesn't try them one by one
  } else if (PASSIVE_CHOICES[build.anyAttribute]) {
    build.anyAttribute = ATTRIBUTE_NAMES[0];
  }
}

function ascendancyPlan(build, index, options) {
  const tree = ascendancyTreeOf(index, build.ascendancy.id, options.ignoresRules);
  const data = index.treeData.ascendancies[build.ascendancy.id].nodes;
  const bare = { ...build, gear: { ...build.gear } };
  for (const slot of Object.keys(OPENED_SLOTS)) {
    delete bare.gear[slot]; // the passive that opens it is what brings it
  }
  const worth = openingWorth(bare, index, options, data);
  if (worth.size === 0) {
    return plannedTree(bare, tree, data, build.ascendancy.id, 'ascendancyTree', options);
  }
  const nodes = new Map(tree.nodes);
  for (const [id, { effects }] of worth) {
    nodes.set(id, { ...nodes.get(id), effects: [...nodes.get(id).effects, ...effects] });
  }
  const planned = plannedTree(bare, { ...tree, nodes }, data, build.ascendancy.id, 'ascendancyTree', options);
  const taken = planned.nodes.filter(id => worth.has(id)).map(id => worth.get(id));
  // What a slot or a choice will bring comes from the item or the choice itself, so it isn't counted here a second time.
  const kept = taken.filter(({ isKept }) => isKept).map(({ effects }) => effects);
  return { ...planned, effects: mergeEffects([...planned.nodes.map(id => tree.nodes.get(id).effects), ...kept]),
    mastery: taken.find(({ mastery }) => mastery)?.mastery ?? null, passiveChoice: taken.find(({ passiveChoice }) => passiveChoice)?.passiveChoice ?? null };
}

// Some passives give nothing by themselves: they open a slot, a choice or another use of the armour. The tree planner is told what each would bring
// this build: {passive id: {effects, isKept: whether they stay on the tree, mastery, passiveChoice}}.
function openingWorth(build, index, options, data) {
  const worth = new Map();
  for (const [id, node] of Object.entries(data)) {
    const opens = stat => (node.e || []).some(effect => effect.stat === stat);
    let found = null;
    if (node.choices) {
      found = bestMastery(build, node.choices);
    } else if (opens('ringSlot') && build.gear.ring2) {
      found = { effects: (build.gear.ring3 ?? build.gear.ring2).effects };
    } else if (opens('jewelSlot')) {
      const jewel = build.jewel ?? bestJewel(build, index, options);
      found = jewel && { effects: timesEffect(jewel.effects, PHYLACTERY_EFFECT) };
    } else if (opens('attributePassivesChange')) {
      found = bestPassiveChoice(build);
    } else if (opens('noGearSpirit') && !options.isQuick) {
      found = { effects: buffsOfMoreSpirit(build, index, options, node.e) };
    }
    if (found && found.effects.length > 0) {
      worth.set(id, found);
    }
  }
  return worth;
}

function bestOf(options, scoreOf) {
  let best = null;
  for (const option of options) {
    const score = scoreOf(option);
    if (best === null || score > best.score) {
      best = { option, score };
    }
  }
  return best?.option ?? null;
}

// Manifold Master: "Select 1 free Weapon Mastery for each Weapon Set", and the plan has one set. A mastery's rules (flags) count like any effect.
function bestMastery(build, choices) {
  const base = sheetWithout(build, 'ascendancyTree');
  const mastery = bestOf(choices, choice => scoreWith(base, choice.e || [], build));
  return { effects: (mastery.e || []).map(effect => (effect.kind === 'flag' ? { ...effect, value: 1 } : effect)), isKept: true, mastery };
}

function bestPassiveChoice(build) {
  const base = sheetWithout(build, 'ascendancyTree');
  const steps = Math.floor(attributesOf(base, build).spare / PASSIVE_POINTS) * PASSIVE_POINTS;
  const effectsOf = choice => {
    const stats = choice === 'defences' ? ['armour', 'evasion', 'energyShield'] : [choice];
    return [{ kind: 'flat', stat: 'anyAttribute', value: -steps }, ...stats.map(stat => ({ kind: 'increased', stat, value: steps }))];
  };
  const passiveChoice = bestOf(Object.keys(PASSIVE_CHOICES), choice => scoreWith(base, effectsOf(choice), build));
  return { effects: effectsOf(passiveChoice), passiveChoice };
}

// Lead me through Grace...: the Spirit is worth the buffs it pays for, which are chosen later.
function buffsOfMoreSpirit(build, index, options, effects) {
  const without = { ...build, ascendancyTree: null };
  const withSpirit = { ...build, ascendancyTree: { nodes: [], effects } };
  const before = chooseBuffs(without, index, options);
  return chooseBuffs(withSpirit, index, options).filter(buff => !before.includes(buff)).flatMap(buff => buff.e);
}

function settleOpenedSlots(build, index, options) {
  const opened = build.ascendancyTree.effects;
  for (const [slot, flag] of Object.entries(OPENED_SLOTS)) {
    const isOpen = opened.some(effect => effect.stat === flag);
    if (!isOpen && build.gear[slot]) {
      delete build.gear[slot];
      build.requirements = requirementsOf(build);
    }
    if (!isOpen || build.gear[slot]) {
      continue;
    }
    const item = slot === 'ring3' ? build.gear.ring2 && !build.gear.ring2.unique && { ...build.gear.ring2, slot } : phylacteryJewel(build, index, options);
    if (item) {
      putOn(build, slot, item);
    }
  }
}

function asksForNormalBody(effects) {
  return effects.some(effect => effect.stat === 'normalBody');
}

function withoutModifiers(body) {
  return { ...body, affixes: [], augments: [], effects: body.own.plain, own: { ...body.own, ...plainDefences(body.own.plain) } };
}

// The quick pass ranks hundreds of pairs: there only the jewellery is solved again.
const QUICK_SLOTS = ['amulet', 'ring', 'ring2', 'belt'];

// Smith of Kitava's body armour passives first take the armour's modifiers away and pay only several points later, which a
// planner that adds one goal at a time never sees. So the whole of it is tried: the armour bare, the points spent for
// that, the other gear solved again, against the usual plan with its gear solved again too.
function tryNormalBody(build, index, options) {
  const { body } = build.gear;
  if (!body?.own || body.unique) {
    return;
  }
  const committed = { ...build, gear: { ...build.gear, body: withoutModifiers(body) } };
  committed.ascendancyTree = ascendancyPlan(committed, index, options);
  if (!asksForNormalBody(committed.ascendancyTree.effects)) {
    return;
  }
  const usual = { ...build, gear: { ...build.gear } };
  if (options.isQuick) {
    solveGear2(committed, index, options, QUICK_SLOTS);
  } else {
    solveGear2(committed, index, options);
    solveGear2(usual, index, options);
  }
  if (evaluateBuild(committed).score > evaluateBuild(usual).score) {
    Object.assign(build, { gear: committed.gear, weapon: committed.weapon, requirements: committed.requirements, ascendancyTree: committed.ascendancyTree });
  }
}

// ---------- uniques ----------
const LEAST_UNIQUE_GAIN = 1.02;

export function slotsOfUnique(unique) {
  if (unique.slot === 'ring') {
    return ['ring', 'ring2', 'ring3'];
  }
  return [unique.slot];
}

export function uniqueFits(unique, build) {
  if (unique.slot === 'weapon') {
    if (unique.class !== build.weaponClass || (build.skill.clip && !unique.weapon?.reload)) {
      return false; // no reload time: Redemption "Cannot load or fire Ammunition"
    }
    return (!build.skill.weaponBase || build.skill.weaponBase.grants.every(name => unique.grants?.includes(name)));
  }
  if (unique.slot === 'offhand') {
    return offhandChoices(build.skill, build.weaponClass).includes(unique.class);
  }
  return GEAR_SLOTS2.includes(unique.slot);
}

function wearUnique(build, unique) {
  for (const slot of slotsOfUnique(unique)) {
    if (build.gear[slot]?.unique || (OPENED_SLOTS[slot] && !build.gear[slot])) {
      continue;
    }
    if (slot === 'offhand') {
      setOffhand(build, unique.class);
    }
    putOn(build, slot, uniqueAsItem(unique, slot));
    return true;
  }
  return false;
}

// Uniques that beat the rare in their slot, best first. None with an unread line that may be the item's
// price is tried (scripts/build_poe2_builds.py, HARMLESS_UNIQUE_LINES, says which can't be). The player can still ask for any unique.
const UNIQUES_SOCKETED = 3; // the best so many of a slot are compared with their sockets filled, like the rare they would replace
function tryUniques(build, index, options) {
  for (const slot of GEAR_SLOTS2) {
    const mustBeNormal = slot === 'body' && asksForNormalBody(build.ascendancyTree?.effects || []);
    if (!build.gear[slot] || build.gear[slot].unique || mustBeNormal) {
      continue;
    }
    const scoreOfItem = slotScorer(build, slot);
    const candidates = [];
    for (const unique of index.mechanics.uniques) {
      const worn = Object.values(build.gear).some(item => item?.unique === unique);
      if (unique.hiddenCost || worn || options.banned.has(unique.name) || !slotsOfUnique(unique).includes(slot) || !uniqueFits(unique, build)) {
        continue;
      }
      if (slot === 'offhand' && unique.class !== build.offhandClass) {
        continue;
      }
      const item = uniqueAsItem(unique, slot);
      candidates.push({ item, score: scoreOfItem(item) });
    }
    let bestItem = null;
    let bestScore = scoreOfItem(build.gear[slot]) * LEAST_UNIQUE_GAIN;
    for (const candidate of candidates.sort((one, other) => other.score - one.score).slice(0, UNIQUES_SOCKETED)) {
      const { item, score } = withFilledSockets(build, index, candidate.item, options, scoreOfItem);
      if (score > bestScore) {
        bestItem = item;
        bestScore = score;
      }
    }
    if (bestItem !== null) {
      putOn(build, slot, bestItem);
    }
  }
}

// ---------- the planner ----------
export function planOptions2(options = {}) {
  return { gearLevel: gearLevelOf(options.gearLevel), focus: options.focus ?? DEFAULT_FOCUS, lineage: Boolean(options.lineage), useTrigger: Boolean(options.useTrigger),
    banned: new Set(options.banned || []), wanted: options.wanted || [], uniques: options.uniques !== false };
}

function newBuild(index, skill, weaponClass, ascendancy, options) {
  const build = { skill, weaponClass, offhandClass: null, addedTags: [], ascendancy, classData: index.classes.get(ascendancy.className),
    level: index.mechanics.level, gemLevel: index.mechanics.gemLevel, monster: index.monster, manaFlask: index.mechanics.manaFlask, lifeFlask: index.mechanics.lifeFlask, focus: options.focus,
    leavesSocketsEmpty: !options.socketsEarly, supports: [], buffs: [], curses: [], helpers: [], trigger: null, gear: {}, weapon: null, jewel: null, tree: null, ascendancyTree: null, anyAttribute: 'str' };
  build.context = contextOf(skill, weaponClass, null);
  build.helpers = startingHelpers(build, index, options);
  build.requirements = requirementsOf(build);
  build.quests = index.mechanics.quests ? questsOf(index.mechanics.quests.fixed, []) : null;
  return build;
}

// The campaign's lasting rewards: the ones every character has, and of each choice the option this build gains most from
// (they can be changed later in the game).
function chooseQuests(build, index) {
  const { quests } = index.mechanics;
  if (!quests) {
    return;
  }
  const picks = quests.choices.map(() => null); // one {from, text, e} a choice
  for (const [place, choice] of quests.choices.entries()) {
    let best = null;
    for (const option of choice.options) {
      picks[place] = { from: choice.from, ...option };
      build.quests = questsOf(quests.fixed, picks);
      const { score } = evaluateBuild(build);
      if (best === null || score > best.score) {
        best = { pick: picks[place], score };
      }
    }
    picks[place] = best.pick;
  }
  build.quests = questsOf(quests.fixed, picks);
}

function questsOf(fixed, picks) {
  const taken = picks.filter(pick => pick !== null);
  return { picks: taken.map(pick => ({ from: pick.from, text: pick.text })), effects: [...fixed.e, ...taken.flatMap(pick => pick.e)] };
}

// Which attribute the "+5 to any Attribute" passives give: the one this build gains most from.
function chooseAnyAttribute(build) {
  let best = null;
  const canChange = (build.ascendancyTree?.effects || []).some(effect => effect.stat === 'attributePassivesChange');
  for (const attribute of [...ATTRIBUTE_NAMES, ...(canChange ? Object.keys(PASSIVE_CHOICES) : [])]) {
    build.anyAttribute = attribute;
    const { score } = evaluateBuild(build);
    if (best === null || score > best.score) {
      best = { attribute, score };
    }
  }
  build.anyAttribute = best.attribute;
}

function wearWanted(build, index, options) {
  const left = [];
  for (const name of options.wanted) {
    const unique = index.uniques.get(name);
    if (!unique || !uniqueFits(unique, build) || !wearUnique(build, unique)) {
      left.push(name);
    }
  }
  build.wantedLeft = left;
}

// A build's first pass: gear and supports, without a tree. Fast enough to compare every skill with it.
function planCore(build, index, options) {
  wearWanted(build, index, options);
  solveGear2(build, index, options);
  if (!build.gear.offhand) {
    chooseOffhand(build, index, options);
  }
  settle(build);
  build.supports = chooseSupports(build, index, options);
  setCurse(build, index, options);
  setHelpers(build, index, options);
  settle(build);
}

// One skill with one weapon class, planned without a tree or an ascendancy.
export function quickPlan2(index, skill, weaponClass, ascendancy, rawOptions) {
  const options = planOptions2(rawOptions);
  const build = newBuild(index, skill, weaponClass, ascendancy, options);
  planCore(build, index, options);
  return build;
}

// What an ascendancy adds to a quick plan: the score with its eight points spent.
export function scoreWithAscendancy(index, build, ascendancy, rawOptions) {
  const options = { ...planOptions2(rawOptions), isQuick: true };
  const trial = { ...build, ascendancy, classData: index.classes.get(ascendancy.className), gear: { ...build.gear } };
  planAscendancy(trial, index, options);
  return evaluateBuild(trial).score;
}

const REFINING_ROUNDS = 2;

// A skill that spends charges is planned twice, built around what gives them and free to go without: a tree that raises only
// the plain use's damage makes the charges look worthless, and the other way round. The better plan is kept.
export function fullPlan2(index, skill, weaponClass, ascendancy, rawOptions, onProgress = () => {}) {
  // A planner that takes one step at a time can end worse for an early choice, so more than one start is planned and the best kept:
  // the usual one; one that takes a rule passive only on the way to another; one that chooses the ascendancy when the rest already has a
  // direction (attributes that become something else are worth what the rest leaves over); one for each ailment the weapon's modifiers
  // inflict; one that keeps helper skills from the first; and last the ones without what the first or the best of these
  // may have taken too early.
  const planFrom = start => plannedOnce(index, skill, weaponClass, ascendancy, startOptions(rawOptions, start), onProgress);
  const first = planFrom({});
  const helperStarts = skill.spends && !skill.spends.needs ? [{ keepHelpers: true }] : [];
  // Passives worth what the sockets hold show it only with the sockets filled from the first.
  const socketStarts = ascendancyHas(index, ascendancy, ['runeTattoos', 'bondedAugments']) ? [{ socketsEarly: true }] : [];
  // The stronger first use hides what the uses after it are short of: planned once by the average use too.
  const openingStarts = skill.spends?.opener ? [{ ignoresOpening: true }] : [];
  const starts = [...openingStarts, ...(takesRules(first, index) ? [{ ignoresRules: true }] : []), ...(first.ascendancyTree.nodes.length > 0 ? [{ lateAscendancy: true }] : []),
    ...withoutOneLife(first, index), ...ailmentStarts(index, skill, weaponClass).map(ailment => ({ startsWith: ailment })), ...helperStarts, ...socketStarts];
  const winner = bestOfStarts({ plan: first, start: {} }, starts, planFrom);
  const best = bestOfStarts(winner, leavingOutStarts([first, winner.plan], [{}, ...openingStarts, ...helperStarts, ...socketStarts, winner.start], index), planFrom);
  // A skill that makes others stronger is worth little until the rest is built for it, and taken early it can spoil the rest: a plan of its own.
  const readiedStarts = index.mechanics.helpers.some(helper => helper.readies && readiesFor(helper, skill, weaponClass))
    ? [{ withReadied: true }, { ...best.start, withReadied: true }] : [];
  const { plan } = bestOfStarts(best, readiedStarts, planFrom);
  return mostlyBleeds(plan) ? withAggravatingUnique(index, plan, planOptions2(rawOptions), onProgress) : plan;
}

function startOptions(rawOptions, start) {
  const options = { ...planOptions2(rawOptions), ...start };
  for (const name of start.leavesOut || []) {
    options.banned.add(name);
  }
  return options;
}

// {plan, start}: the better of what is planned already and what the starts lead to.
function bestOfStarts(planned, starts, planFrom) {
  let best = planned;
  for (const start of starts) {
    const plan = planFrom(start);
    if (plan.figures.score > best.plan.figures.score) {
      best = { plan, start };
    }
  }
  return best;
}

// A build around bleeding or poison needs several pieces that are each worth nothing alone, so a plan that grows piece by piece never
// starts on one. Where a weapon's modifier can inflict the ailment, a second plan starts as if every hit already did; before its first
// gear that is taken away, and the plan has to pay for the modifier. The same goes for what the ascendancy lets bleeding be made of
// (Wildwood Persistence): the first supports are chosen for it, then it has to be bought.
// A plan that ends without a rule passive has little to gain from another start that leaves them out.
function takesRules(build, index) {
  const { nodes } = index.treeData;
  const own = index.treeData.ascendancies[build.ascendancy.id].nodes;
  return [...build.tree.nodes, ...build.ascendancyTree.nodes].some(id => ((nodes[id] ?? own[id]).e || []).some(effect => effect.kind === 'flag'));
}

// A support that forbids ignites is worth a step early on and closes the way to the stronger ignite build, so one start leaves those out.
function canIgnite(build) {
  return build.figures.damage.byType.fire > 0 && build.supports.some(support => support.e.some(effect => effect.stat === 'noIgnite'));
}

// Starts without a piece the first plan took early for a step's gain and that can close the way to a better build: supports that forbid
// ignites, options of an ascendancy's passive, and passives that let damage past the energy shield (Heavy Buffer: right for four of 14 builds tried, 6 to 10% worse for two).
// Each is tried from every one of the starts given.
function leavingOutStarts(plans, givenStarts, index) {
  const groups = [];
  if (plans.some(canIgnite)) {
    groups.push(index.mechanics.supports.filter(support => support.e.some(effect => effect.stat === 'noIgnite')).map(support => support.name));
  }
  const { nodes } = index.treeData;
  const leaking = new Set(plans.flatMap(plan => plan.tree.nodes).filter(id => (nodes[id].e || []).some(effect => effect.stat === 'shieldBypass')).map(id => nodes[id].n));
  if (leaking.size > 0) {
    groups.push([...leaking]);
  }
  const choices = choicesTaken(plans[0], index);
  if (choices.length > 0) {
    groups.push(choices);
  }
  const from = [...new Map(givenStarts.map(start => [JSON.stringify(start), start])).values()];
  return groups.flatMap(leavesOut => from.map(start => ({ ...start, leavesOut: [...(start.leavesOut || []), ...leavesOut] })));
}

// Chaos Inoculation is worth a step early on and ends everything that grows with life, such as an ascendancy's Spirit per 25 life: one start
// goes without it (three minion plans of an Infernalist gained 5 to 13% on 2026-12-25).
function withoutOneLife(plan, index) {
  const { nodes } = index.treeData;
  const names = plan.tree.nodes.filter(id => (nodes[id].e || []).some(effect => effect.stat === 'lifeIsOne')).map(id => nodes[id].n);
  return names.length > 0 ? [{ leavesOut: names }] : [];
}

// One option of several (+2 levels, a skill of the ascendancy's own) can look best before the supports and the gear are there, and be worth less
// than the passives it kept out: the names of all, where a plan took one.
function choicesTaken(plan, index) {
  const own = index.treeData.ascendancies[plan.ascendancy.id].nodes;
  if (!plan.ascendancyTree.nodes.some(id => own[id].g)) {
    return [];
  }
  return Object.values(own).filter(node => node.g).map(node => node.n);
}

function ailmentStarts(index, skill, weaponClass) {
  const pools = Object.values(index.gear?.pools?.[weaponClass] || {});
  const found = new Set();
  for (const affix of pools.flat()) {
    if (!affix.groups.includes('Bloodforged')) {
      continue;
    }
    for (const effect of affix.at.best?.e || []) {
      const ailment = effect.stat === 'finalBoltBleeds' ? (skill.clip ? 'bleed' : null) : effect.stat;
      if (ailment && (effect.requires || []).every(tag => skill.tags.includes(tag))) {
        found.add(ailment);
      }
    }
  }
  return [...found];
}

function mostlyBleeds(build) {
  return build.figures.damage.bleedDps > build.figures.damage.dps / 2;
}

// "Aggravate Bleeding on targets you Critically Hit" is worth little until the passives go for critical hits, and they don't without it: a bleeding
// build is planned again around each unique with such a rule.
function withAggravatingUnique(index, planned, options, onProgress) {
  if (!options.uniques) {
    return planned;
  }
  let best = planned;
  for (const unique of index.uniques.values()) {
    const aggravates = (unique.e || []).some(effect => effect.stat === 'aggravateOnCrit' || effect.stat === 'aggravatedBleeding');
    if (!aggravates || unique.hiddenCost || options.banned.has(unique.name) || options.wanted.includes(unique.name)) {
      continue;
    }
    const start = { ...options, startsWith: 'bleed', wanted: [...options.wanted, unique.name] };
    const other = plannedOnce(index, planned.skill, planned.weaponClass, planned.ascendancy, start, onProgress);
    if (other.figures.score > best.figures.score) {
      best = other;
    }
  }
  return best;
}

function sourcesFromAscendancy(index, ascendancy, ailment) {
  if (ailment !== 'bleed') {
    return [];
  }
  const nodes = Object.values(index.treeData.ascendancies[ascendancy.id].nodes);
  return nodes.flatMap(node => node.e || []).filter(effect => BLEED_SOURCES.has(effect.stat));
}

function withEffects(skill, effects) {
  return { ...skill, e: [...(skill.e || []), ...effects] };
}

// The quick score of a build around bleeding, for an ascendancy that lets elements make it (else null). The weapon's modifier is taken for
// granted here; the full plan has to pay for it.
export function quickAilmentScore(index, skill, weaponClass, ascendancy, rawOptions) {
  let best = null;
  for (const ailment of ailmentStarts(index, skill, weaponClass)) {
    const sources = sourcesFromAscendancy(index, ascendancy, ailment);
    if (sources.length === 0) {
      continue;
    }
    const inflicting = withEffects(skill, [{ kind: 'chance', stat: ailment, value: 100 }]);
    const build = quickPlan2(index, withEffects(inflicting, sources), weaponClass, ascendancy, rawOptions);
    build.skill = inflicting;
    best = Math.max(best ?? 0, scoreWithAscendancy(index, build, ascendancy, rawOptions));
  }
  return best;
}

// The whole plan. Each round plans the tree for the gear and the gear for the tree, so they settle together: a tree full
// of resistances frees gear for damage and the other way round.
function plannedOnce(index, skill, weaponClass, ascendancy, options, onProgress) {
  const starting = options.startsWith ? withEffects(skill, [{ kind: 'chance', stat: options.startsWith, value: 100 }]) : skill;
  const build = newBuild(index, starting, weaponClass, ascendancy, options);
  build.skill = withEffects(starting, sourcesFromAscendancy(index, ascendancy, options.startsWith));
  build.ignoresOpening = options.ignoresOpening ?? false;
  planCore(build, index, options);
  build.skill = starting;
  let best = null;
  for (let round = 0; round < REFINING_ROUNDS; round += 1) {
    build.leavesSocketsEmpty = round < REFINING_ROUNDS - 1 && !options.socketsEarly;
    if (round === 0 && options.lateAscendancy) {
      build.ascendancyTree = { nodes: [], points: 0, effects: [] };
    } else {
      planAscendancy(build, index, options);
    }
    settle(build);
    planMainTree(build, index, options);
    settle(build);
    onProgress((round + 0.5) / REFINING_ROUNDS);
    chooseAnyAttribute(build);
    build.skill = skill;
    solveGear2(build, index, options);
    chooseTattoos(build, index, options);
    settle(build);
    build.supports = supportsThatHold(build, index, options);
    setCurse(build, index, options);
    setHelpers(build, index, options);
    settle(build);
    if (options.uniques && round === REFINING_ROUNDS - 1) {
      tryUniques(build, index, options);
      solveGear2(build, index, options);
      chooseTattoos(build, index, options);
    }
    setTrigger(build, index, options);
    settle(build);
    shareSpirit(build, index, options);
    tryGrantingAmulets(build, index, options);
    refitJewels(build, index, options);
    refillSockets(build, index, options);
    chooseFlasks(build, index, options);
    chooseQuests(build, index);
    build.figures = evaluateBuild(build);
    if (best === null || build.figures.score > best.figures.score) {
      best = { ...build, gear: { ...build.gear } };
    }
    onProgress((round + 1) / REFINING_ROUNDS);
  }
  if (best.ignoresOpening) {
    best.ignoresOpening = false;
    best.figures = evaluateBuild(best);
  }
  return withEachSocketFilled(best, index, options);
}

function withEachSocketFilled(build, index, options) {
  const filled = { ...build, gear: { ...build.gear } };
  fillEachSocket(filled, index, options);
  settle(filled);
  chooseFlasks(filled, index, options);
  filled.figures = evaluateBuild(filled);
  return filled.figures.score > build.figures.score ? filled : build;
}

// ---------- what each piece is worth ----------
// How much of the damage and of the survival is lost without the piece: {dps, survival} in percent.
function lossWithout(build, figures, change) {
  const without = change({ ...build, gear: { ...build.gear } });
  const other = evaluateBuild(without);
  return { dps: 100 * (1 - other.damage.sustained / Math.max(1, figures.damage.sustained)), survival: 100 * (1 - other.survival / Math.max(1, figures.survival)) };
}

function withoutNode(build, part, node) {
  const lines = new Map((node.effects || []).map((effect, position) => [position, { ...effect, value: effect.value === undefined ? undefined : -effect.value }]));
  const sheetEffects = [...build[part].effects];
  for (const effect of lines.values()) {
    if (effect.kind === 'more' || effect.kind === 'flag') {
      return null; // a rule or a "more" can't be taken away by adding its opposite
    }
    sheetEffects.push(effect);
  }
  return { ...build, [part]: { ...build[part], effects: sheetEffects } };
}

function notableSummary(build, tree, part, figures, data) {
  const rows = [];
  for (const id of build[part].nodes) {
    const node = tree.nodes.get(id);
    if (node.kind !== 'notable' && node.kind !== 'keystone') {
      continue;
    }
    const mastery = data[id].choices ? build[part].mastery : null;
    const without = mastery ? null : withoutNode(build, part, node);
    rows.push({ id, name: node.name, kind: node.kind, text: node.text, unread: data[id].u || [], why: data[id].w ?? null, mastery: mastery && { name: mastery.n, text: mastery.s },
      worth: without === null ? null : lossWithout(build, figures, () => without) });
  }
  return rows;
}

function augmentSummary(augment, figures) {
  const bonded = figures.sheet[SLOT.bondedAugments] > 0 && augment.bonded ? augment.bonded.x : [];
  return { name: augment.name, text: [...augment.x, ...bonded.map(line => 'Bonded: ' + line)] };
}

// [{socket, item}]: a plan without gear data has sockets and no jewels.
export function jewelsWorn(build) {
  return (build.tree?.jewels || []).map(jewel => ({ socket: jewel.socket, item: jewel.item ?? build.jewel })).filter(({ item }) => item);
}

// The jewels with what each says, the same ones together: [{name, count, affixes: [{side, text}]}].
function jewelSummary(build) {
  const kinds = new Map();
  for (const { item } of jewelsWorn(build)) {
    const name = item.unique ? item.unique.name + ' (' + item.unique.base + ')' : item.base.name;
    const affixes = item.unique ? item.unique.text.map(text => ({ text })) : item.affixes.map(affix => ({ side: affix.side, text: affix.at[item.level].x }));
    const key = name + '|' + affixes.map(affix => affix.text).sort().join('|');
    if (!kinds.has(key)) {
      kinds.set(key, { name, count: 0, affixes });
    }
    kinds.get(key).count += 1;
  }
  return [...kinds.values()];
}

function itemSummary(build, slot, item, figures) {
  const augments = (item.augments || []).map(augment => augmentSummary(augment, figures));
  const worth = lossWithout(build, figures, copy => {
    copy.gear[slot] = null;
    copy.weapon = weaponOf(copy.gear);
    if (slot === 'offhand') {
      copy.offhandClass = null;
    }
    return copy;
  });
  if (item.unique) {
    return { slot, augments, unique: item.unique.name, base: item.unique.base, class: item.class, text: item.unique.text, unread: item.unique.unread || [], worth };
  }
  const isNormal = slot === 'body' && asksForNormalBody(build.ascendancyTree?.effects || []);
  return { slot, augments, base: item.base.name, class: item.class, grants: item.base.grants, isNormal, affixes: item.affixes.map(affix => ({ side: affix.side, text: affix.at[item.level].x })), worth };
}

// The notables in the order they are reached. nodes[0] is the class start, so nodes[n] costs the n-th point.
export function levellingSteps(nodes, tree) {
  const steps = [];
  for (let spent = 0; spent < nodes.length; spent += 1) {
    const node = tree.nodes.get(nodes[spent]);
    if (node.kind === 'notable' || node.kind === 'keystone' || node.kind === 'jewel') {
      steps.push({ points: spent, name: node.kind === 'jewel' ? 'Jewel socket' : node.name, kind: node.kind });
    }
  }
  return steps;
}

// The plan as plain data for the page: every piece with what it is worth, and everything the plan doesn't count.
export function summarizeBuild(build, index) {
  const figures = build.figures || evaluateBuild(build);
  const tree = treeOfClass(index, build.classData.name);
  const ascendancyTree = ascendancyTreeOf(index, build.ascendancy.id);
  const swaps = index.treeData.swaps[build.classData.name] || {};
  const ascendancyNodes = index.treeData.ascendancies[build.ascendancy.id].nodes;
  const gear = [];
  for (const slot of GEAR_SLOTS2) {
    if (build.gear[slot]) {
      gear.push(itemSummary(build, slot, build.gear[slot], figures));
    }
  }
  return {
    skill: build.skill.name, page: build.skill.page, attack: build.skill.attack, skillText: build.skill.text, tags: build.skill.tags,
    weaponClass: build.weaponClass, offhandClass: build.offhandClass, className: build.classData.name, ascendancy: build.ascendancy.name,
    ascendancyId: build.ascendancy.id, anyAttribute: build.anyAttribute, wantedLeft: build.wantedLeft || [], figures: plainFigures(figures),
    spends: build.skill.spends?.kind ?? null,
    supports: build.supports.map((support, place) => ({ name: support.name, text: support.text, unread: support.unread || [], why: support.why ?? null,
      worth: lossWithout(build, figures, copy => ({ ...copy, supports: build.supports.filter((other, position) => position !== place) })) })),
    buffs: build.buffs.map(buff => ({ name: buff.name, spirit: spiritCost(buff, figures), text: buff.text, fromItem: buff.fromItem, supports: buff.supports })),
    curses: build.curses.map(curse => ({ name: curse.name, page: curse.page, level: curse.level, text: curse.text, aura: curse.aura,
      spirit: curse.aura ? Math.ceil(curse.spirit * figures.reservationFactor) : 0,
      worth: lossWithout(build, figures, copy => ({ ...copy, curses: copy.curses.filter(one => one !== curse) })) })),
    helpers: build.helpers.map(helper => ({ name: helper.name, page: helper.page, gives: helper.gives, leaves: helper.leaves, amount: helper.amount, text: helper.text,
      empowers: figures.resources.helpers.find(row => row.name === helper.name)?.empowers,
      period: figures.resources.helpers.find(row => row.name === helper.name)?.period,
      worth: lossWithout(build, figures, copy => ({ ...copy, helpers: build.helpers.filter(other => other !== helper) })) })),
    stance: build.skill.stance ?? null,
    setUp: build.skill.setUp ? { name: build.skill.setUp.name, page: build.skill.setUp.page, seconds: build.skill.setUp.seconds, base: build.skill.weaponBase.name,
      text: build.skill.setUp.text } : null,
    tattoos: figures.sheet[SLOT.runeTattoos] > 0 ? (build.tattoos || []).map(tattoo => ({ slot: tattoo.slot, ...augmentSummary(tattoo.augment, figures) })) : [],
    trigger: build.trigger ? { name: build.trigger.gem.name, page: build.trigger.gem.page, text: build.trigger.gem.text, spirit: spiritCost(build.trigger.gem, figures),
      spell: build.trigger.spell.name, spellPage: build.trigger.spell.page, ...figures.damage.triggered,
      worth: lossWithout(build, figures, copy => ({ ...copy, trigger: null })) } : null,
    quests: build.quests?.picks || [], otherBuffs: buffsToConsider(build, index), gear,
    jewels: jewelSummary(build), flasks: [build.lifeFlask, build.manaFlask].filter(flask => flask?.affixes?.length > 0).map(flask => ({ name: flask.name, affixes: flask.affixes })),
    tree: { nodes: build.tree.nodes, points: build.tree.points, jewels: (build.tree.jewels || []).map(({ item, ...jewel }) => jewel),
      steps: levellingSteps(build.tree.nodes, tree),
      notables: notableSummary(build, tree, 'tree', figures, { ...index.treeData.nodes, ...swaps }) },
    ascendancyTree: { nodes: build.ascendancyTree.nodes, points: build.ascendancyTree.points,
      budget: index.treeData.ascendancyBudget,
      notables: notableSummary(build, ascendancyTree, 'ascendancyTree', figures, ascendancyNodes) },
    cautions: cautionsOf(build, figures), endgame: endgameVerdict(figures, build.skill),
  };
}

export function plainFigures(figures) {
  return JSON.parse(JSON.stringify({ ...figures, largestHits: largestHits(figures) }, (key, value) => (value === Infinity ? null : value)));
}

// Spirit buffs of the skill's own kind that the engine doesn't count, for the player to weigh.
const BUFFS_SHOWN = 6;

function buffsToConsider(build, index) {
  const fitting = [];
  for (const buff of index.mechanics.buffs) {
    const sharesDamageType = buff.tags.some(tag => HIT_TYPE_WORDS.has(tag) && build.figures?.damage.byType[tag] > 0);
    const usesAttack = !buff.tags.includes('attack') || build.skill.attack;
    const usesSpell = !buff.tags.includes('spell') || !build.skill.attack;
    if (buff.e.length === 0 && sharesDamageType && usesAttack && usesSpell) {
      fitting.push({ name: buff.name, spirit: buff.spirit, text: buff.text });
    }
  }
  return fitting.slice(0, BUFFS_SHOWN);
}

// ---------- fit for the endgame ----------
// A player's bar (2026-12-24): under 2,000 life or 500,000 damage a second on one target the endgame is a struggle. Energy
// shield counts towards the life, by the same player's word (Chaos Inoculation leaves one point of life).
export const ENDGAME_BAR = { life: 2000, damage: 500000 };

// {isReady, isGuess, isUnknown, life, damage}: isGuess when the damage rests on our estimate of its hits (hitsGuess). life and damage are true when that figure falls short. A skill counted at the least it
// does (hitsMore) can't be said to lack damage.
export function endgameVerdict(figures, skill) {
  const life = figures.pools.life + figures.pools.energyShield < ENDGAME_BAR.life;
  const isBelow = figures.damage.sustained < ENDGAME_BAR.damage;
  const isUnknown = isBelow && Boolean(skill.hitsMore);
  return { isReady: !life && !isBelow, isGuess: Boolean(skill.hitsGuess), isUnknown, life, damage: isBelow && !isUnknown };
}

// ---------- what to watch ----------
const LOW_CHAOS_RESISTANCE = 30;
const LOW_HIT_CHANCE = 90;
const PAID_IN_FULL = 0.99;

function cautionsOf(build, figures) {
  const cautions = [];
  if (build.skill.situational) {
    cautions.push({ id: 'situational', reason: build.skill.situational });
  }
  if (figures.sheet[SLOT.demonForm] > 0 && figures.demonForm.lost > 0) {
    const held = figures.sheet[SLOT.endlessDemonflame] > 0 ? figures.demonForm.endless : figures.demonForm.capped;
    cautions.push({ id: 'demonForm', seconds: held.share * FIGHT_SECONDS, lost: figures.demonForm.lost / held.share });
  }
  if (build.skill.spends?.needs) {
    cautions.push({ id: 'waitsForCharges', kind: build.skill.spends.kind, burst: figures.damage.burst, opener: build.skill.spends.opener?.text });
  }
  const { igniteDps, poisonDps, bleedDps, dotDps } = figures.damage;
  if (Math.max(igniteDps, poisonDps, bleedDps, dotDps) > MOST_DAMAGE_OVER_TIME * NEAR_THE_CAP) {
    cautions.push({ id: 'overTimeCap', most: MOST_DAMAGE_OVER_TIME });
  }
  if (jewelsWorn(build).some(({ item }) => (item.affixes || []).some(affix => affix.isCrafted))) {
    cautions.push({ id: 'ferocity' });
  }
  if ((build.gear.weapon?.affixes || []).some(affix => affix.groups.includes('Bloodforged'))) {
    cautions.push({ id: 'bloodforged' });
  }
  if (build.skill.hitsMore) {
    cautions.push({ id: 'hitsMore', reason: build.skill.hitsMore });
  }
  if (build.skill.hitsGuess) {
    cautions.push({ id: 'hitsGuess', reason: build.skill.hitsGuess, hits: figures.damage.hitsPerSecond });
  }
  for (const element of ELEMENTS) {
    const resistance = figures.resistances[element];
    if (Math.round(resistance.total) < resistance.maximum) {
      cautions.push({ id: 'resistance', element, value: Math.round(resistance.total), maximum: resistance.maximum });
    }
  }
  if (figures.resistances.chaos.total < LOW_CHAOS_RESISTANCE && !figures.chaosImmune) {
    cautions.push({ id: 'chaos', value: Math.round(figures.resistances.chaos.total) });
  }
  if (build.skill.attack && figures.damage.hitChance < LOW_HIT_CHANCE) {
    cautions.push({ id: 'accuracy', value: Math.round(figures.damage.hitChance) });
  }
  if (figures.attributes.missing >= 1) {
    cautions.push({ id: 'attributes', missing: Math.round(figures.attributes.missing) });
  }
  if (figures.mana.paid < PAID_IN_FULL) {
    cautions.push({ id: 'mana', cost: Math.round(figures.damage.manaPerSecond), supply: Math.round(figures.mana.total), paid: Math.round(100 * figures.mana.paid), burst: figures.damage.dps, seconds: FIGHT_SECONDS });
  }
  if (actsByProxy(build.skill)) {
    cautions.push({ id: build.skill.minion ? 'minions' : 'totems', count: build.skill.minion ? figures.damage.minions.count : figures.damage.totems, share: Math.round(100 * PROXY_UPTIME) });
  }
  const { reload, uses } = figures.damage;
  if (reload) {
    cautions.push({ id: 'reload', bolts: reload.bolts, isBurst: Boolean(build.skill.clip.burst), seconds: reload.seconds, share: Math.round(100 * uses * reload.perUse) });
  }
  return cautions;
}


// Tests for the PoE 2 crafting engine (public/craft2.js, its rules) and planner (public/craft2plan.js):
//
//   npm run test:craft2
//
// - the rules: minimum modifier levels, what a Fracturing Orb counts, one crafted and one Desecrated mod per item, bases
//   with other affix limits, catalysts, Fluxes, Forgemarks, runes and Bloodvials, a refused action costing nothing;
// - the odds: the planner's best strategy is played on real items with real rolls, and the average cost must agree with
//   the exact cost the planner gives. Several price sets: one where a fresh base is the cheap answer to a miss, one where
//   repairs (Annulment, Chaos, their omens) are, and more for
//   Omen of Whittling, Forgemarks, catalysts and Fluxes, so that every kind of move is covered.
//
// Prices here are made up and fixed, and no cost is compared with a saved one, so rebuilding the data (npm run
// craft:build) can't fail the test. Needs that data: public/data/craft/poe2/.
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const load = name => import(pathToFileURL(path.join(root, 'public', name)).href);
const { prepareBase, forBaseItem, meetsRolled, newItem, mulberry32, rollNumbers, shareMeeting } = await load('craft.js');
const { ARTIFICERS_ORB, BLOODFORGED, LORDS, DESECRATED_REVEAL_CHANCE, applyTo, affixLimits, billOf, bloodvialsFor, bonesFor, currencyNames, runeFamiliesFor, baseItemOf, catalystsNeeded, fluxesFor, isSpecialItem, qualityCap, desecratedOptionCounts, forgeGradesFor, forgeMaterial, poolOf, rollableTiers, withEssences } = await load('craft2.js');
const { compareBases, planCraft, problemWith, strategyPlayer } = await load('craft2plan.js');
const { IDEAS, GUIDES } = await load('craft2ideas.js');
const { BLOODVIALS_POE2, RUNE_MODIFIERS_POE2 } = await load('definitions.js');
const { conditionsMet, createRun, methodsFor, newStep, problemWithSequence, problemWithStart, runFor, startingItem, totalPerSuccess } = await load('craft2sim.js');

const dataFolder = path.join(root, 'public', 'data', 'craft', 'poe2');
const readJson = file => JSON.parse(fs.readFileSync(path.join(dataFolder, file), 'utf8'));
const index = readJson('index.json');

let failures = 0;
function check(label, ok, detail = '') {
  if (ok) {
    console.log('ok   ' + label + (detail ? ': ' + detail : ''));
  } else {
    failures++;
    console.log('FAIL ' + label + (detail ? ': ' + detail : ''));
  }
}

function baseNamed(name, baseItem = null) {
  const [id] = Object.entries(index.bases).find(([, base]) => base.name === name);
  const raw = readJson(`base-${id}.json`);
  return forBaseItem(withEssences(prepareBase(raw, index), raw), baseItem, index);
}

// A wanted mod by its text: its best tier at this item level, or some tiers below.
function wanted(B, text, tiersBelow = 0, source = 'base', ilvl = 82) {
  const mod = B.mods.find(m => m.src === source && m.text === text);
  if (!mod) {
    throw new Error(`${B.name} has no ${source} mod "${text}"`);
  }
  const tiers = rollableTiers(mod, ilvl);
  const best = tiers.length ? tiers[tiers.length - 1] : mod.tiers.length - 1;
  return { m: mod, minTier: Math.max(0, best - tiersBelow) };
}

const LIFE = '+# to maximum Life', MANA = '+# to maximum Mana';
const FIRE = '+#% to Fire Resistance', COLD = '+#% to Cold Resistance', LIGHTNING = '+#% to Lightning Resistance';
const ring = baseNamed('Ring');
const amulet = baseNamed('Amulet');

// ---------- rules ----------
const lifeMod = wanted(ring, LIFE).m;
const highTiers = rollableTiers(lifeMod, 82, 50);
check('a minimum modifier level cuts the lower tiers', highTiers.length > 0 && highTiers.every(t => lifeMod.tiers[t].ilvl >= 50));
const aboveEvery = rollableTiers(lifeMod, 82, 100);
check('a mod with no tier at the minimum keeps its best one', aboveEvery.length === 1 && aboveEvery[0] === rollableTiers(lifeMod, 82).at(-1));

// Craft of Exile's old site gives a sword's tiers the placeholder weight 1, its new site real ones.
const sword = baseNamed('One Hand Sword');
const swordPhysical = wanted(sword, '#% increased Physical Damage').m;
check('a sword has weights of its own', swordPhysical.tiers.at(-1).w > 1 && swordPhysical.tiers.at(-1).w < swordPhysical.tiers[0].w,
  `T1 %phys weight ${swordPhysical.tiers.at(-1).w}, lowest tier ${swordPhysical.tiers[0].w}`);
const swordPlaceholders = sword.mods.filter(m => m.src === 'base' && m.tiers.every(tier => tier.w <= 1));
check('every ordinary sword mod has a real weight', swordPlaceholders.length === 0, swordPlaceholders.map(m => m.text).join(', '));

const dagger = baseNamed('Dagger');
const DARKNESS = '+# to Maximum Darkness';
const darkness = wanted(dagger, DARKNESS);
// Whatever the base: no ordinary mod keeps a placeholder weight.
const placeholders = [];
for (const [id, info] of Object.entries(index.bases)) {
  const base = prepareBase(readJson(`base-${id}.json`), index);
  for (const mod of base.mods.filter(m => m.src === 'base')) {
    if (mod.tiers.every(tier => tier.w <= 1)) {
      placeholders.push(`${info.name}: ${mod.text}`);
    }
  }
}
check('no ordinary mod of any base keeps a placeholder weight', placeholders.length === 0, placeholders.slice(0, 5).join(', '));
const grasping = baseNamed('Grasping Mail');
check('Grasping Mail rolls the ring\'s mods too', wanted(grasping, '#% increased Rarity of Items found').m.src === 'base'
  && wanted(grasping, LIFE).m.tiers.length > lifeMod.tiers.length);

check('Grasping Mail has essences and Desecrated mods', grasping.essences.length > 0 && grasping.mods.some(m => m.src === 'desecrated'));
check('Tower Shields keep the old site\'s essences', baseNamed('Shield (STR)').essences.length > 0);
check('a sceptre rolls the Puppet Master mod', baseNamed('Sceptre').mods.some(m => m.src === 'base' && /Puppet Master/.test(m.text)));
const jewels = Object.values(index.bases).filter(info => info.equalWeights).map(info => baseNamed(info.name));
check('every tier of a jewel counts as equally likely', jewels.length === 8 && jewels.every(jewel => jewel.mods.filter(m => m.src === 'base').every(m => m.tiers.every(tier => tier.w === 100))));
check('a bone works on a Diamond, not on a Time-Lost jewel', bonesFor(baseNamed('Diamond'), 82).length > 0 && bonesFor(baseNamed('Time-Lost Ruby'), 82).length === 0);
check('Desecrated mods name their lord, but for the jewels\'', Object.values(index.bases).filter(info => !info.equalWeights).every(info => baseNamed(info.name).mods.filter(m => m.src === 'desecrated').every(m => Object.values(LORDS).some(lord => m.tags.includes(lord.tag)))));
check('no text keeps the site\'s link marks', Object.values(index.bases).every(info => baseNamed(info.name).mods.every(m => !/[[\]|\\]/.test(m.text))));
check('no two mods of a base share an id', Object.values(index.bases).every(info => baseNamed(info.name).byId.size === baseNamed(info.name).mods.length));
check('there are fallback prices for the main orbs', ['Divine Orb', 'Chaos Orb', 'Mirror of Kalandra'].every(name => index.fallbackPrices[name] > 0) && index.fallbackPrices['Exalted Orb'] === 1);

// Bases Craft of Exile's old site doesn't have.
const TRIPLE_BASES = ['Body Armour (STR/DEX/INT)', 'Helmet (STR/DEX/INT)', 'Gloves (STR/DEX/INT)', 'Boots (STR/DEX/INT)'];
const trap = baseNamed('Trap');
check('armour for three attributes rolls its triple defence mod', TRIPLE_BASES.every(name => baseNamed(name).mods.some(m => m.src === 'base' && m.text === '#% increased Armour, Evasion and Energy Shield')));
check('it rolls every Soul mod, a pure Armour base fewer', baseNamed(TRIPLE_BASES[0]).mods.filter(m => m.src === 'soul').length > baseNamed('Body Armour (STR)').mods.filter(m => m.src === 'soul').length);
check('a trap rolls Trap Skill levels, and has its base items', trap.mods.some(m => m.src === 'base' && /Trap Skill/.test(m.text)) && String(index.bitems['Basket Trap']) === String(trap.id));
check('the Trarthan Cannon is a base of its own', index.bases[index.bitems['Trarthan Cannon']].name === 'Trarthan Cannon');
check('every essence on every base adds a mod that base has', Object.values(index.bases).every(info => {
  const base = baseNamed(info.name);
  return base.essences.every(essence => essence.options.every(([id, tier]) => base.byId.get(id)?.tiers[tier] !== undefined));
}));

// The Desecrated one rolls 4 to 8: a 7 or an 8 is good enough for the ordinary 7-10.
const desecratedDarkness = dagger.mods.find(m => m.src === 'desecrated' && m.text === DARKNESS);
check('a Desecrated mod counts for the rolls that are high enough', Math.abs(shareMeeting(darkness, desecratedDarkness, 0) - 2 / 5) < 1e-9
  && shareMeeting({ m: darkness.m, minTier: 0 }, desecratedDarkness, 0) === 1);
check('the wanted mod\'s own lower tiers still don\'t count', shareMeeting(darkness, darkness.m, 0) === 0);
check('an item\'s Desecrated mod is judged by its roll', meetsRolled(darkness, { m: desecratedDarkness, t: 0, rolls: [7] })
  && !meetsRolled(darkness, { m: desecratedDarkness, t: 0, rolls: [6] }) && !meetsRolled(darkness, { m: desecratedDarkness, t: 0 }));
const rollsSeen = new Map();
const rollRandom = mulberry32(3);
for (let i = 0; i < 5000; i++) {
  const [roll] = rollNumbers(desecratedDarkness, 0, rollRandom);
  rollsSeen.set(roll, (rollsSeen.get(roll) ?? 0) + 1);
}
check('every number of a range rolls equally often', [4, 5, 6, 7, 8].every(roll => Math.abs(rollsSeen.get(roll) / 5000 - 0.2) < 0.03) && rollsSeen.size === 5);

function rareWith(B, texts) {
  const item = newItem(B, { ilvl: 82, rarity: 'rare' });
  for (const text of texts) {
    const { m, minTier } = wanted(B, text);
    item.mods.push({ m, t: minTier, side: m.affix });
  }
  return item;
}
const three = rareWith(ring, [LIFE, FIRE, COLD]);
check('a Fracturing Orb refuses three mods and costs nothing then',
  !applyTo(three, { type: 'fracture' }).ok && Object.keys(applyTo(three, { type: 'fracture' }).spent).length === 0);
three.mods.push({ m: wanted(ring, MANA).m, t: 0, side: 'p', des: true });
check('a Desecrated mod doesn\'t count towards the four', !applyTo(three, { type: 'fracture' }).ok);
check('a Desecrated item can\'t be desecrated again', !applyTo(three, { type: 'desecrate', grade: 'Preserved' }).ok);
const four = rareWith(ring, [LIFE, MANA, FIRE, COLD]);
check('a Fracturing Orb works on four', applyTo(four, { type: 'fracture' }).ok && four.mods.filter(x => x.frac).length === 1);
const fracturedMod = four.mods.find(x => x.frac);
for (let i = 0; i < 200; i++) {
  applyTo(four, { type: 'chaos', grade: '' });
}
check('a fractured mod survives 200 Chaos Orbs', four.mods.includes(fracturedMod) || four.mods.some(x => x.frac && x.m === fracturedMod.m));

const swaps = ring.essences.filter(essence => essence.kind === 'replace' && !essence.fractures);
const crafted = rareWith(ring, [FIRE, COLD]);
const firstEssence = applyTo(crafted, { type: 'essence', essence: swaps[0] });
const secondEssence = applyTo(crafted, { type: 'essence', essence: swaps[1] });
check('one crafted mod per item', firstEssence.ok && !secondEssence.ok, secondEssence.message);

const dusk = baseNamed('Ring', 'Dusk Ring');
const duskLimits = affixLimits(dusk, 'rare');
check('a Dusk Ring holds four prefixes and two suffixes', duskLimits.p === 4 && duskLimits.s === 2);
check('three suffixes don\'t fit on a Dusk Ring', problemWith(dusk, { ilvl: 82, targets: [wanted(dusk, FIRE), wanted(dusk, COLD), wanted(dusk, LIGHTNING)] }) !== null);
check('a low item level is reported', /item level/.test(problemWith(ring, { ilvl: 10, targets: [wanted(ring, LIFE)] }) ?? ''));
const fullSide = rareWith(ring, [FIRE, COLD, LIGHTNING]);
check('a full side takes no more mods', poolOf(fullSide).every(entry => entry.m.affix === 'p'));

const whittled = rareWith(ring, [LIFE, FIRE, COLD]);
whittled.mods.push({ m: wanted(ring, MANA).m, t: 0, side: 'p' });
applyTo(whittled, { type: 'chaos', grade: '', whittling: true });
check('Omen of Whittling takes the mod with the lowest level', whittled.mods.length === 4 && [LIFE, FIRE, COLD].every(text => whittled.mods.some(x => x.m.text === text)));

const chanceOfNone = counts => counts.find(([number]) => number === 0)?.[1] ?? 0;
check('a Desecrated mod is rare at the Well of Souls without a lord\'s omen', Math.abs(chanceOfNone(desecratedOptionCounts(null)) - (1 - DESECRATED_REVEAL_CHANCE)) < 1e-9);
check('a lord\'s omen guarantees one', chanceOfNone(desecratedOptionCounts('kurgal')) === 0);

const forged = rareWith(ring, [LIFE, FIRE, COLD]);
check('a Forgemark fractures a new mod of the same side', applyTo(forged, { type: 'forge', grade: 'Greater', modIndex: 1 }).ok
  && forged.mods.length === 3 && forged.mods.filter(x => x.frac && x.side === 's').length === 1);
check('a fractured item can\'t be Forgemarked again', !applyTo(forged, { type: 'forge', grade: 'Greater', modIndex: 0 }).ok);
check('the plain material takes items up to level 64', !forgeGradesFor(ring, 82).includes('') && forgeGradesFor(ring, 64).includes(''));
check('belts take Hides, rings Gold', forgeMaterial(baseNamed('Belt'), 'Greater') === 'Incurable Hide' && forgeMaterial(ring, 'Greater') === 'Auric Gold');

const catalysed = rareWith(ring, [LIFE]);
check('the omen needs catalyst quality', !applyTo(catalysed, { type: 'exalt', grade: '', catalysing: true }).ok);
for (let i = 0; i < 30; i++) {
  applyTo(catalysed, { type: 'catalyst', catalyst: "Xoph's Catalyst" });
}
check('catalyst quality stops at 20%', catalysed.quality.amount === 20);
check('about 10 catalysts fill an item level 82 ring', catalystsNeeded(82, 20) === 10);
applyTo(catalysed, { type: 'catalyst', catalyst: "Tul's Catalyst" });
check('another catalyst replaces the quality', catalysed.quality.catalyst === "Tul's Catalyst" && catalysed.quality.amount < 20);
check('the omen spends the quality', applyTo(catalysed, { type: 'exalt', grade: '', catalysing: true }).ok && catalysed.quality === null);
check('belts take no catalysts', !applyTo(newItem(baseNamed('Belt'), { ilvl: 82 }), { type: 'catalyst', catalyst: 'Flesh Catalyst' }).ok);
const weightOf = (entries, text) => entries.filter(entry => entry.m.text === text).reduce((sum, entry) => sum + entry.w, 0);
const boosted = poolOf(rareWith(ring, [LIFE]), { boost: { tag: 'cold', factor: 5 } });
const ordinary = poolOf(rareWith(ring, [LIFE]));
check('a catalyst makes only its own mods likelier', weightOf(boosted, COLD) === 5 * weightOf(ordinary, COLD) && weightOf(boosted, FIRE) === weightOf(ordinary, FIRE));
const CHAOS_RESISTANCE = '+#% to Chaos Resistance';
const fluxed = rareWith(ring, [LIFE, FIRE]);
check('a Flux keeps the tier: the best fire resistance becomes the best chaos one', applyTo(fluxed, { type: 'flux', flux: 'Void Flux' }).ok
  && fluxed.mods[1].m.text === CHAOS_RESISTANCE && fluxed.mods[1].t === fluxed.mods[1].m.tiers.length - 1);
check('a Flux never takes chaos resistance', !applyTo(fluxed, { type: 'flux', flux: 'Blazing Flux' }).ok);
const twoResistances = rareWith(ring, [FIRE, COLD]);
check('a Flux is refused when the item has that type', !applyTo(twoResistances, { type: 'flux', flux: 'Blazing Flux' }).ok);
twoResistances.mods[0].frac = true;
twoResistances.mods[1].des = true;
check('fractured and Desecrated resistances are safe from a Flux', !applyTo(twoResistances, { type: 'flux', flux: 'Void Flux' }).ok);
check('Fluxes work on rings and not on maces', fluxesFor(ring).length === 4 && fluxesFor(baseNamed('Two Hand Mace')).length === 0);
const breachRing = baseItemOf(ring, 'Breach Ring', index);
check('a Breach Ring holds 40% quality', isSpecialItem(index, 'Breach Ring') && qualityCap(breachRing, []) === 40 && qualityCap(ring, []) === 20);
const breachEssence = ring.essences.find(essence => essence.name === 'Essence of the Breach');
const breached = rareWith(ring, [FIRE, COLD]);
applyTo(breached, { type: 'essence', essence: breachEssence });
check('Essence of the Breach fractures its mod and raises the cap', breached.mods.some(x => x.frac && x.crafted) && qualityCap(ring, breached.mods) === 40);

// Mods that need a rune, and the Bloodforged ones.
const gloves = baseNamed('Gloves (DEX)');
const PROJECTILE_LEVELS = '+# to Level of all Projectile Skills';
const WITHERED = '#% increased Withered Magnitude';
const PROJECTILE_DAMAGE = '#% increased Projectile Damage';
const sourcesIn = entries => new Set(entries.map(entry => entry.m.src));
const familiesPerBase = Object.values(index.bases).map(info => runeFamiliesFor(baseNamed(info.name)).join('+'));
check('every rune family has a base it rolls on', Object.keys(RUNE_MODIFIERS_POE2).every(family => familiesPerBase.some(families => families.includes(family))));
check('every Bloodvial has a base it works on', Object.keys(BLOODVIALS_POE2).every(vial => Object.values(index.bases).some(info => bloodvialsFor(baseNamed(info.name)).includes(vial))));
check('rings, amulets, belts, quivers and jewels have no rune families', ['Ring', 'Amulet', 'Belt', 'Quiver', 'Ruby'].every(name => runeFamiliesFor(baseNamed(name)).length === 0));
check('a sword has no Destruction mod for Mana, a wand has', !baseNamed('One Hand Sword').mods.some(m => m.src === 'destruction' && /Mana/.test(m.text))
  && baseNamed('Wand').mods.some(m => m.src === 'destruction' && /Mana/.test(m.text)));
check('the price list has the runes, their socket and the vials', [ARTIFICERS_ORB, "Katla's Gloom", "Kolr's Hunt", 'Bloodvial of Eldra'].every(name => currencyNames(gloves, 82).has(name)));
const socketed = rareWith(gloves, [LIFE]);
check('without a rune only ordinary mods roll', [...sourcesIn(poolOf(socketed))].join() === 'base');
const firstRune = applyTo(socketed, { type: 'rune', rune: 'decay' });
check('a rune costs itself and a socket, and its family rolls', firstRune.ok && firstRune.spent[ARTIFICERS_ORB] === 1 && firstRune.spent["Katla's Gloom"] === 1
  && [...sourcesIn(poolOf(socketed))].sort().join() === 'base,decay');
check('the same rune twice is refused', !applyTo(socketed, { type: 'rune', rune: 'decay' }).ok);
const secondRune = applyTo(socketed, { type: 'rune', rune: 'marksman' });
check('another rune takes its place without a new socket', secondRune.ok && !(ARTIFICERS_ORB in secondRune.spent) && [...sourcesIn(poolOf(socketed))].sort().join() === 'base,marksman');
check('a rune for another slot is refused', !applyTo(socketed, { type: 'rune', rune: 'soul' }).ok);

const SIGIL = 'Grants Skill: Sigil of Power';
const bloodmarked = rareWith(amulet, [LIFE, FIRE, COLD]);
check('a Bloodvial refuses a prefix', !applyTo(bloodmarked, { type: 'vial', vial: 'rithva', modIndex: 0 }).ok);
check('a Bloodvial refuses a base it has no mods for', !applyTo(bloodmarked, { type: 'vial', vial: 'komaki', modIndex: 1 }).ok && bloodmarked.mods.length === 3);
const reforged = applyTo(bloodmarked, { type: 'vial', vial: 'rithva', modIndex: 1 });
const bloodMods = bloodmarked.mods.filter(x => x.m.src === BLOODFORGED);
check('a Bloodvial makes the suffix one of its mods, fractured', reforged.ok && reforged.spent['Bloodvial of Rithva'] === 1 && bloodmarked.mods.length === 3
  && !bloodmarked.mods.some(x => x.m.text === FIRE) && bloodMods.length === 1 && bloodMods[0].frac && bloodMods[0].m.tags.includes(BLOODVIALS_POE2.rithva.tag));
check('a fractured item takes no Bloodvial', !applyTo(bloodmarked, { type: 'vial', vial: 'rithva', modIndex: 2 }).ok);
const lowAmulet = newItem(amulet, { ilvl: 64, rarity: 'rare' });
lowAmulet.mods.push({ m: wanted(amulet, FIRE, 0, 'base', 64).m, t: 0, side: 's' });
check('a Bloodvial needs item level 65', !applyTo(lowAmulet, { type: 'vial', vial: 'rithva', modIndex: 0 }).ok && lowAmulet.mods.length === 1);
const bloodforgedOf = text => wanted(amulet, text, 0, BLOODFORGED);
check('two Bloodforged mods are refused', /Bloodforged/.test(problemWith(amulet, { ilvl: 82, targets: [bloodforgedOf(SIGIL), bloodforgedOf('Warcries inflict Blind')] }) ?? ''));

// ---------- the planner against real rolls ----------
const OMEN_PRICE = /^Omen/;
// A miss is answered with a new base: orbs that take mods off cost hundreds.
function cheapBases(name) {
  if (/^Normal/.test(name)) {
    return 1;
  }
  if (OMEN_PRICE.test(name)) {
    return 30;
  }
  if (/Annulment|Chaos|Fracturing/.test(name)) {
    return 400;
  }
  return /Perfect|Ancient/.test(name) ? 200 : 1;
}
// A base is precious and repairs are cheap.
function cheapRepairs(name) {
  if (/^Normal/.test(name)) {
    return 3000;
  }
  if (/Fracturing/.test(name)) {
    return 40;
  }
  return OMEN_PRICE.test(name) ? 3 : 2;
}

// Other ways to take a mod off are dear, so the last mods are rolled with Omen of Whittling.
function cheapWhittling(name) {
  if (/^Normal/.test(name)) {
    return 3000;
  }
  if (/Annulment|Erasure|Light|Fracturing|Gold|Iron|Hide/.test(name)) {
    return 5000;
  }
  return OMEN_PRICE.test(name) ? 20 : 2;
}
// Nearly free Forgemarks, with everything else that repairs an item dear.
function cheapForgemarks(name) {
  if (/Gold|Iron|Hide/.test(name)) {
    return 2;
  }
  if (/^Normal/.test(name)) {
    return 200;
  }
  return /Annulment|Chaos|Fracturing|Omen|Perfect|Ancient/.test(name) ? 2000 : 5;
}

// Catalysts and their omen are the cheap way to a certain mod.
function cheapCatalysts(name) {
  if (/Catalys/.test(name)) {
    return 1;
  }
  if (/^Normal/.test(name)) {
    return 100;
  }
  return /Annulment|Chaos|Fracturing|Omen|Perfect|Ancient|Gold|Essence/.test(name) ? 1000 : 5;
}

// Dear catalysts next to a cheap omen: filling a Breach Ring to 40% doesn't pay.
function cheapCatalystOmens(name) {
  return / Catalyst$/.test(name) ? 100 : cheapCatalysts(name);
}
// Bones and what goes with them are the cheap way to a mod.
function cheapBones(name) {
  if (/Jawbone|Necromancy|Echoes|Sovereign|Liege|Blackblooded|Omen of Light|^Orb of Annulment/.test(name)) {
    return 1;
  }
  return /^Normal/.test(name) ? 200 : cheapBases(name);
}
const twoResistancesAndLife = B => [wanted(B, LIFE, 2), wanted(B, FIRE, 2), wanted(B, COLD, 2)];

// Runes and vials cost about as much as a base.
function cheapRunesAndVials(name) {
  return /^Bloodvial|Gloom$|Hunt$/.test(name) ? 25 : cheapBases(name) * (/^Normal/.test(name) ? 20 : 1);
}
// The item is worth keeping, so the last mod of a family is rolled on it again and again.
function cheapRuneRepairs(name) {
  return /Gloom$|Hunt$/.test(name) ? 25 : cheapRepairs(name);
}

// Fluxes are nearly free and other repairs dear.
function cheapFluxes(name) {
  if (/ Flux$/.test(name)) {
    return 1;
  }
  return /^Normal/.test(name) ? 100 : cheapBases(name);
}

// Crafts finished items by the strategy, with real rolls: the average cost and how sure it is. The first base's price is
// left out of both costs: it is always paid, and a dear one would hide an error in everything after it.
function kindOfMove(action) {
  if (action.whittling) {
    return 'whittling';
  }
  return action.catalyst ? 'catalysed' : action.type;
}

function play(B, spec, price, crafts, options = {}) {
  const player = strategyPlayer(B, spec, price, options);
  const random = mulberry32(7);
  const basePrice = price('Normal base item');
  const costs = [];
  const typesUsed = new Set();
  for (let i = 0; i < crafts; i++) {
    let item = newItem(B, { ilvl: spec.ilvl });
    let cost = 0;
    let action = player.next(item);
    while (action !== 'done') {
      if (action === 'again') {
        item = newItem(B, { ilvl: spec.ilvl });
        cost += basePrice;
      } else {
        const result = applyTo(item, action, random);
        if (!result.ok) {
          throw new Error(`the strategy's ${action.type} was refused: ${result.message}`);
        }
        typesUsed.add(kindOfMove(action));
        for (const [name, number] of Object.entries(result.spent)) {
          cost += number * price(name);
        }
      }
      action = player.next(item);
    }
    costs.push(cost);
  }
  let sum = 0;
  for (const cost of costs) {
    sum += cost;
  }
  const mean = sum / crafts;
  let squares = 0;
  for (const cost of costs) {
    squares += (cost - mean) * (cost - mean);
  }
  return { exact: player.cost - basePrice, mean, error: Math.sqrt(squares / (crafts - 1) / crafts), typesUsed };
}

const bodyArmour = baseNamed('Body Armour (INT)');
const desecratedAmuletMod = amulet.mods.find(m => m.src === 'desecrated' && m.tags.includes('ulaman_mod'));
const staff = baseNamed('Staff');
const EXTRA_PROJECTILES = '#% chance for Spell Skills to fire 2 additional Projectiles';
const EXPOSURE = '#% increased Exposure Effect';
const exposureStaff = Object.keys(index.bases).map(id => baseNamed(index.bases[id].name)).find(B => B.essences.some(essence => essence.options.some(([id]) => B.byId.get(id).text === EXPOSURE))
  && B.mods.some(m => m.src === 'base' && m.text === EXPOSURE));
const exposureAlloy = exposureStaff.essences.find(essence => essence.options.some(([id]) => exposureStaff.byId.get(id).text === EXPOSURE));
const cheapAlloy = name => (name === exposureAlloy.name ? 2 : cheapBones(name));
const cases = [
  { name: 'ring, 3 mods, cheap bases', B: ring, price: cheapBases, crafts: 4000, targets: [wanted(ring, LIFE, 2), wanted(ring, FIRE, 2), wanted(ring, COLD, 2)] },
  { name: 'ring, 4 mods, cheap bases', B: ring, price: cheapBases, crafts: 3000, targets: [wanted(ring, LIFE, 2), wanted(ring, MANA, 2), wanted(ring, FIRE, 2), wanted(ring, COLD, 2)] },
  { name: 'Dusk Ring, 3 mods, cheap bases', B: dusk, price: cheapBases, crafts: 3000, targets: [wanted(dusk, LIFE, 2), wanted(dusk, MANA, 2), wanted(dusk, FIRE, 2)] },
  { name: 'amulet with a Desecrated mod, cheap bases', B: amulet, price: cheapBases, crafts: 3000, targets: [wanted(amulet, LIFE, 2), { m: desecratedAmuletMod, minTier: 0 }, wanted(amulet, FIRE, 3)] },
  { name: 'ring, 4 mods, cheap repairs', B: ring, price: cheapRepairs, crafts: 3000, targets: [wanted(ring, LIFE, 1), wanted(ring, MANA, 1), wanted(ring, FIRE, 1), wanted(ring, COLD, 1)] },
  { name: 'body armour, 4 mods, cheap repairs', B: bodyArmour, price: cheapRepairs, crafts: 3000, targets: [wanted(bodyArmour, '#% increased Energy Shield', 1), wanted(bodyArmour, LIFE, 2), wanted(bodyArmour, FIRE, 2), wanted(bodyArmour, COLD, 2)] },
  { name: 'ring, 3 mods, cheap Whittling', B: ring, price: cheapWhittling, crafts: 3000, targets: [wanted(ring, LIFE, 1), wanted(ring, FIRE, 1), wanted(ring, COLD, 1)] },
  { name: 'ring, 4 mods, cheap Whittling', B: ring, price: cheapWhittling, crafts: 2000, targets: [wanted(ring, MANA, 1), wanted(ring, FIRE, 1), wanted(ring, COLD, 1), wanted(ring, LIGHTNING, 1)] },
  { name: 'ring, 3 mods, cheap Forgemarks', B: ring, price: cheapForgemarks, crafts: 4000, targets: [wanted(ring, LIFE, 1), wanted(ring, FIRE, 1), wanted(ring, COLD, 1)] },
  { name: 'ring, 3 mods, cheap catalysts', B: ring, price: cheapCatalysts, crafts: 4000, targets: [wanted(ring, LIFE, 2), wanted(ring, FIRE, 2), wanted(ring, COLD, 2)] },
  { name: 'Breach Ring, 3 mods, cheap catalysts', B: breachRing, price: cheapCatalysts, crafts: 4000, targets: [wanted(breachRing, LIFE, 2), wanted(breachRing, FIRE, 2), wanted(breachRing, COLD, 2)] },
  { name: 'ring with chaos resistance, cheap Fluxes', B: ring, price: cheapFluxes, crafts: 4000, targets: [wanted(ring, LIFE, 2), wanted(ring, CHAOS_RESISTANCE, 1)] },
  { name: 'ring with fire and chaos resistance, cheap Fluxes', B: ring, price: cheapFluxes, crafts: 4000, targets: [wanted(ring, LIFE, 2), wanted(ring, FIRE, 2), wanted(ring, CHAOS_RESISTANCE, 1)] },
  { name: 'dagger, Darkness from a high Desecrated roll, cheap bones', B: dagger, price: cheapBones, crafts: 4000, targets: [darkness, wanted(dagger, '#% increased Attack Speed', 3)] },
  { name: 'staff, a Desecrated twin of a wanted mod, cheap bones', B: staff, price: cheapBones, crafts: 4000, targets: [wanted(staff, EXTRA_PROJECTILES), wanted(staff, '#% increased Cast Speed', 3)] },
  { name: 'gloves with a Marksman mod', B: gloves, price: cheapRunesAndVials, crafts: 4000, targets: [wanted(gloves, PROJECTILE_LEVELS, 0, 'marksman'), wanted(gloves, LIFE, 2)] },
  { name: 'gloves with a Marksman mod, cheap repairs', B: gloves, price: cheapRuneRepairs, crafts: 3000, targets: [wanted(gloves, PROJECTILE_LEVELS, 0, 'marksman'), wanted(gloves, LIFE, 1), wanted(gloves, FIRE, 1)] },
  { name: 'gloves with a Decay and a Marksman mod', B: gloves, price: cheapRunesAndVials, crafts: 4000, targets: [wanted(gloves, WITHERED, 1, 'decay'), wanted(gloves, PROJECTILE_DAMAGE, 1, 'marksman')] },
  { name: 'trap with Physical Damage and Attack Speed', B: trap, price: cheapBones, crafts: 3000, targets: [wanted(trap, '#% increased Physical Damage', 3), wanted(trap, '#% increased Attack Speed', 2)] },
  { name: 'amulet with a Bloodforged mod', B: amulet, price: cheapRunesAndVials, crafts: 4000, targets: [bloodforgedOf(SIGIL), wanted(amulet, LIFE, 2), wanted(amulet, FIRE, 2)] },
  { name: `${exposureStaff.name}, an alloy whose mod only sometimes rolls high enough`, B: exposureStaff, price: cheapAlloy, crafts: 4000, targets: [wanted(exposureStaff, EXPOSURE)] },
];
// The approximations listed at the top of craft2plan.js may shift a cost by this much; more means an error in the odds.
const ALLOWED_SHARE = 0.04;
const usedAnywhere = new Set();
for (const { name, B, price, crafts, targets } of cases) {
  const startedAt = performance.now();
  const { exact, mean, error, typesUsed } = play(B, { ilvl: 82, targets }, price, crafts);
  for (const type of typesUsed) {
    usedAnywhere.add(type);
  }
  const isClose = Math.abs(mean - exact) <= 3 * error + ALLOWED_SHARE * exact;
  check(name, isClose, `exact ${exact.toFixed(1)}, played ${mean.toFixed(1)} ± ${error.toFixed(1)} (${[...typesUsed].join(', ')}), ${((performance.now() - startedAt) / 1000).toFixed(1)} s`);
}
// A player who reads every level does no worse than the plan, which takes the level of a leftover mod as unknown.
const readsLevels = cases.find(({ name }) => name === 'ring, 4 mods, cheap Whittling');
const attentive = play(readsLevels.B, { ilvl: 82, targets: readsLevels.targets }, readsLevels.price, readsLevels.crafts, { knowsLevels: true });
check('reading every level costs no more than planned', attentive.mean <= attentive.exact * (1 + ALLOWED_SHARE) + 3 * attentive.error,
  `planned ${attentive.exact.toFixed(1)}, played ${attentive.mean.toFixed(1)} ± ${attentive.error.toFixed(1)}`);
for (const type of ['transmute', 'augment', 'essence', 'exalt', 'annul', 'chaos', 'whittling', 'catalysed', 'flux', 'forge', 'desecrate', 'pick', 'reroll', 'rune', 'vial']) {
  check(`the played strategies use ${type}`, usedAnywhere.has(type));
}

// ---------- the plans ----------
const lordPlan = planCraft(staff, { ilvl: 82, start: null, only: ['mix'], targets: [wanted(staff, EXTRA_PROJECTILES)] }, name => (/^Omen of the|Jawbone|^Orb/.test(name) ? 1 : 500)).plans[0];
const lordOmens = lordPlan.usage.items.map(item => item.name).filter(name => /^Omen of the (Liege|Sovereign|Blackblooded)$/.test(name));
check('a lord\'s omen is used for a Desecrated twin of an ordinary mod', lordOmens.length === 1, lordOmens.join(', '));
const ringSpec = { ilvl: 82, start: null, targets: cases[1].targets };
const planned = planCraft(ring, ringSpec, cheapBases);
const workingPlans = planned.plans.filter(plan => plan.ok);
check('the plans come cheapest first', workingPlans.every((plan, i) => i === 0 || plan.cost >= workingPlans[i - 1].cost));
check('no strategy with fewer moves beats Best mix', workingPlans[0].key === 'mix' || workingPlans[0].alsoCalled.includes('Best mix'), workingPlans[0].name);
check('a plan\'s steps end with a finished item', workingPlans.every(plan => plan.steps.at(-1).ex.p.concat(plan.steps.at(-1).ex.s).filter(line => line.kind === 'hit').length === ringSpec.targets.length));
check('every step\'s outcomes add up to 100%', workingPlans.every(plan => plan.steps.every(step => Math.abs(step.flow.reduce((sum, part) => sum + part.p, 0) - 1) < 1e-6)));
check('every plan shows the route its finished items take', workingPlans.every(plan => plan.route === null ? plan.usage === null
  : plan.route.stages.length > 0 && plan.route.last.length > 0
    && plan.route.stages.every(stage => stage.wanted < ringSpec.targets.length && stage.share <= 1 && stage.moves.every(move => move.share <= 1 && move.times >= 1))));
const repaired = planCraft(ring, { ...ringSpec, only: ['mix'] }, cheapRepairs).plans[0];
check('the route shows the loops of a craft with many repairs', repaired.route.stages.some(stage => stage.moves.some(move => move.times > 1)),
  repaired.route.stages.map(stage => `${stage.kind} ${stage.wanted}: ${stage.moves.map(move => `${move.bill.map(([name]) => name).join(' + ')} x${move.times}`).join(', ')}`).join('; ').slice(0, 300));
// The state graph: what is wrong with it, or ''.
function graphProblem({ graph, cost, steps }, wantedCount) {
  const ids = new Set(graph.nodes.map(node => node.id));
  if (ids.size !== graph.nodes.length || !ids.has('base') || !ids.has('done')) {
    return 'it lacks the start or the end, or shows a state twice';
  }
  if (!graph.edges.every(edge => ids.has(edge.from) && ids.has(edge.to) && edge.p > 0 && edge.p <= 1 + 1e-9)) {
    return 'an arrow leads nowhere';
  }
  if (!graph.edges.some(edge => edge.to === 'done')) {
    return 'nothing leads to the finished item';
  }
  if (Math.abs(graph.nodes.find(node => node.id === 'base').V - steps[0].fromHere) > 1e-6 * cost) {
    return 'what is left at the start isn\'t what the first step says';
  }
  for (const node of graph.nodes.filter(entry => !entry.done)) {
    const chosen = node.options.filter(option => option.chosen);
    if (chosen.length !== 1 || Math.abs(chosen[0].v - node.V) > 1e-6 * cost || node.options.some(option => option.v < chosen[0].v - 1e-6 * cost)) {
      return `the choice at "${node.label}" isn't the cheapest`;
    }
    if (node.c >= wantedCount) {
      return `"${node.label}" is finished already`;
    }
  }
  return '';
}
for (const plan of [...workingPlans, repaired]) {
  const problem = graphProblem(plan, ringSpec.targets.length);
  check(`the state graph of "${plan.name}" fits its plan`, problem === '', problem || `${plan.graph.nodes.length} states, ${plan.graph.edges.length} arrows`);
}
const fracturedStart = planned.starts.find(start => start.kind === 'fractured');
const fromFractured = planCraft(ring, { ...ringSpec, start: { target: fracturedStart.fractured, price: 5 } }, cheapBases);
const firstStep = fromFractured.plans[0].steps[0];
check('the graph of a bought item starts from it', graphProblem(fromFractured.plans[0], ringSpec.targets.length) === '' && fromFractured.plans[0].graph.nodes.find(node => node.id === 'base').label.startsWith('Bought'), graphProblem(fromFractured.plans[0], ringSpec.targets.length));
check('a craft can start from a bought fractured item', fromFractured.plans[0].ok && firstStep.text.includes(`${fracturedStart.mods[0]} fractured`), firstStep.text);
check('it doesn\'t hope for the mod it bought', firstStep.text.split(fracturedStart.mods[0]).length === 2);
// From that item the rest must cost what the table of starts says it does.
check('the table of starts agrees with the plan from that item', Math.abs((fracturedStart.left) - (planned.plans[0].cost - fracturedStart.worth)) < 1e-6);
const sixMods = [LIFE, MANA, '+# to Evasion Rating', FIRE, COLD, LIGHTNING].map(text => wanted(ring, text, 2));
const sixPlanned = planCraft(ring, { ilvl: 82, start: null, targets: sixMods, only: ['mix'] }, cheapBases);
check('six mods can still be planned', sixPlanned.plans[0].ok, `${sixPlanned.states} states`);
const onRing = B => planCraft(B, { ilvl: 82, start: null, only: ['mix'], targets: twoResistancesAndLife(B) }, cheapCatalystOmens).plans[0].cost;
check('a Breach Ring at the same price is no worse than another ring', onRing(breachRing) <= onRing(ring) * (1 + 1e-9), `${onRing(breachRing).toFixed(1)} and ${onRing(ring).toFixed(1)}`);
const withoutExalts = planCraft(ring, ringSpec, name => (name === 'Exalted Orb' ? NaN : cheapBases(name)));
check('a currency without a price is left out and named', withoutExalts.unpriced.includes('Exalted Orb') && !withoutExalts.plans.some(plan => plan.ok && plan.steps.some(step => step.bill['Exalted Orb'])));

// The runes and vials in the plans.
const marksmanSpec = { ilvl: 82, start: null, targets: [wanted(gloves, PROJECTILE_LEVELS, 0, 'marksman'), wanted(gloves, LIFE, 2)] };
const marksmanPlans = planCraft(gloves, marksmanSpec, cheapRunesAndVials).plans.filter(plan => plan.ok);
const namesUsed = plan => plan.usage.items.map(item => item.name);
check('every plan for a Marksman mod buys its rune', marksmanPlans.length > 0 && marksmanPlans.every(plan => plan.steps.some(step => step.bill["Kolr's Hunt"] === 1 && step.bill[ARTIFICERS_ORB] === 1)));
const lifeOnly = planCraft(gloves, { ...marksmanSpec, targets: marksmanSpec.targets.slice(1), only: ['mix'] }, cheapRunesAndVials).plans[0];
check('a craft without such a mod uses no rune', !namesUsed(lifeOnly).includes("Kolr's Hunt") && !namesUsed(lifeOnly).includes(ARTIFICERS_ORB));
const withoutRune = planCraft(gloves, marksmanSpec, name => (name === "Kolr's Hunt" ? NaN : cheapRunesAndVials(name)));
check('a rune without a price is named, and no plan is made without it', withoutRune.unpriced.includes("Kolr's Hunt") && !withoutRune.plans.some(plan => plan.ok));

// Special bases next to the plain one, for the Dusk Ring's kind of craft: more prefixes than a ring holds suffixes for.
const twoAndTwo = cases[1].targets;
const compared = compareBases([ring, dusk, baseNamed('Ring', 'Tenebrous Ring')], { ilvl: 82, targets: twoAndTwo }, cheapBases);
check('bases that can\'t hold the mods say so', compared[1].ok && !compared[2].ok, compared[2].why);
check('a special base at the plain one\'s cost per base ties with it', compared[1].worthPerBase !== undefined && isFinite(compared[1].worthPerBase), `worth up to ${compared[1].worthPerBase.toFixed(2)} a base`);

// ---------- the simulator ----------
// A step that Transmutes and wants life restarts on a miss, so its pass rate is life's share of the pool.
const lifeTarget = wanted(ring, LIFE, 99);
const transmuteForLife = [{
  ...newStep(), method: { type: 'transmute', grade: '' },
  conditions: { groups: [{ kind: 'and', min: 1, entries: [{ id: lifeTarget.m.id, minTier: lifeTarget.minTier }] }] },
  onSuccess: { kind: 'end', step: 0 }, onFailure: { kind: 'restart', step: 0 },
}];
const magicRing = newItem(ring, { ilvl: 82, rarity: 'magic' });
let lifeWeight = 0;
let poolWeight = 0;
for (const entry of poolOf(magicRing)) {
  poolWeight += entry.w;
  if (entry.m === lifeTarget.m) {
    lifeWeight += entry.w;
  }
}
const simulationPrices = name => ({ 'Orb of Transmutation': 0.01, 'Normal Ring': 0.1, 'Orb of Augmentation': 0.02 }[name] ?? 1);
check('the simulator accepts a sequence that finishes', problemWithSequence(ring, 82, transmuteForLife) === null);
const lifeRun = createRun(ring, 82, transmuteForLife, { priceOf: simulationPrices, baseName: 'Normal Ring', rnd: mulberry32(11), itemsToKeep: 5 });
runFor(lifeRun, { actions: 40000 });
const simulatedShare = lifeRun.passed[0] / lifeRun.actions[0];
const exactShare = lifeWeight / poolWeight;
check('the simulator\'s pass rate matches the pool', Math.abs(simulatedShare - exactShare) < 4 * Math.sqrt(exactShare * (1 - exactShare) / lifeRun.actions[0]),
  `${(simulatedShare * 100).toFixed(2)}% against ${(exactShare * 100).toFixed(2)}%`);
const exactCostPerItem = (0.01 + 0.1) / exactShare;
check('the simulator\'s cost per item counts the bases', Math.abs(totalPerSuccess(lifeRun) - exactCostPerItem) / exactCostPerItem < 0.1,
  `${totalPerSuccess(lifeRun).toFixed(2)} against ${exactCostPerItem.toFixed(2)}`);
check('the simulator keeps the finished items it was asked for', lifeRun.items.length === 5 && lifeRun.items.every(kept => kept.item.mods.some(x => x.m === lifeTarget.m)));
const augmentFirst = [{ ...newStep(), method: { type: 'augment', grade: '' }, onSuccess: { kind: 'end', step: 0 } }];
const refusedRun = createRun(ring, 82, augmentFirst, { priceOf: simulationPrices, baseName: 'Normal Ring' });
check('a step that doesn\'t fit the item stops the run', !runFor(refusedRun, { actions: 10 }) && refusedRun.error?.step === 0 && refusedRun.totalActions === 0, refusedRun.error?.message);
check('a sequence that never finishes is refused before it runs',
  problemWithSequence(ring, 82, [{ ...transmuteForLife[0], onSuccess: { kind: 'step', step: 0 } }]) !== null);
check('every simulator method is one the rules know', methodsFor(ring, 82).every(choice => choice.method.type === 'catalysts' || choice.method.type === 'essence' || choice.method.type === 'forge'
  || Object.keys(billOf(ring, choice.method)).length > 0));

// A fixed starting item comes back the same at every restart, and a "fractured" condition wants the mod fractured.
const lifeStart = { rarity: 'magic', mods: [{ id: lifeTarget.m.id, tier: lifeTarget.minTier }] };
const lifeMagic = startingItem(ring, 82, lifeStart);
check('a fixed starting item has its mods', lifeMagic.rarity === 'magic' && lifeMagic.mods.length === 1 && lifeMagic.mods[0].m === lifeTarget.m);
check('a fixed magic item with two prefixes is refused',
  problemWithStart(ring, { rarity: 'magic', mods: [{ id: lifeTarget.m.id, tier: 0 }, { id: wanted(ring, MANA).m.id, tier: 0 }] }) !== null);
const wantsFracturedLife = { groups: [{ kind: 'and', min: 1, entries: [{ id: lifeTarget.m.id, minTier: lifeTarget.minTier, fractured: true }] }] };
const lifeFractured = startingItem(ring, 82, { rarity: 'rare', mods: [{ id: lifeTarget.m.id, tier: lifeTarget.minTier, fractured: true }] });
check('a "fractured" condition needs the mod fractured', !conditionsMet(lifeMagic, ring, wantsFracturedLife) && conditionsMet(lifeFractured, ring, wantsFracturedLife));
const fractureForLife = [
  { ...newStep(), method: { type: 'augment', grade: '' } },
  { ...newStep(), method: { type: 'regal', grade: '' } },
  { ...newStep(), method: { type: 'exalt', grade: '' } },
  { ...newStep(), method: { type: 'fracture' }, conditions: wantsFracturedLife, onSuccess: { kind: 'end', step: 0 }, onFailure: { kind: 'restart', step: 0 } },
];
const fractureRun = createRun(ring, 82, fractureForLife, { priceOf: () => 1, baseName: 'Starting item', rnd: mulberry32(5), start: lifeStart });
runFor(fractureRun, { actions: 40000 });
const fractureShare = fractureRun.passed[3] / fractureRun.actions[3];
check('a Fracturing Orb on four mods hits the wanted one a quarter of the time', Math.abs(fractureShare - 0.25) < 4 * Math.sqrt(0.25 * 0.75 / fractureRun.actions[3]), `${(fractureShare * 100).toFixed(1)}%`);

// Socket the rune, then Transmute until a Marksman mod comes: the pass rate is the family's share of the pool with the rune in.
const marksmanMods = gloves.mods.filter(m => m.src === 'marksman');
const runeSteps = [
  { ...newStep(), method: { type: 'rune', rune: 'marksman' } },
  { ...newStep(), method: { type: 'transmute', grade: '' }, conditions: { groups: [{ kind: 'or', min: 1, entries: marksmanMods.map(m => ({ id: m.id, minTier: 0 })) }] },
    onSuccess: { kind: 'end', step: 0 }, onFailure: { kind: 'restart', step: 0 } },
];
const runeRun = createRun(gloves, 82, runeSteps, { priceOf: () => 1, baseName: 'Normal base item', rnd: mulberry32(9) });
runFor(runeRun, { actions: 40000 });
const runePool = poolOf({ ...newItem(gloves, { ilvl: 82, rarity: 'magic' }), rune: 'marksman' });
const weightSum = entries => entries.reduce((sum, entry) => sum + entry.w, 0);
// (The ordinary Critical Hit Chance mod has a Marksman twin and counts for it where its numbers are high enough.)
const countsAsMarksman = entry => marksmanMods.some(m => shareMeeting({ m, minTier: 0 }, entry.m, entry.t) === 1);
const marksmanShare = weightSum(runePool.filter(countsAsMarksman)) / weightSum(runePool);
const marksmanPassed = runeRun.passed[1] / runeRun.actions[1];
check('the simulator rolls a rune\'s mods', Math.abs(marksmanPassed - marksmanShare) < 4 * Math.sqrt(marksmanShare * (1 - marksmanShare) / runeRun.actions[1]),
  `${(marksmanPassed * 100).toFixed(2)}% against ${(marksmanShare * 100).toFixed(2)}%`);
const vialStart = { rarity: 'rare', mods: [{ id: wanted(amulet, LIFE).m.id, tier: 0 }, { id: wanted(amulet, FIRE).m.id, tier: 0 }] };
const vialSteps = [{ ...newStep(), method: { type: 'vial', vial: 'rithva', mark: 'unwanted' }, conditions: { groups: [{ kind: 'and', min: 1, entries: [{ id: bloodforgedOf(SIGIL).m.id, minTier: 0 }] }] },
  onSuccess: { kind: 'end', step: 0 }, onFailure: { kind: 'restart', step: 0 } }];
const vialRun = createRun(amulet, 82, vialSteps, { priceOf: () => 1, baseName: 'Starting item', rnd: mulberry32(13), start: vialStart });
runFor(vialRun, { actions: 40000 });
const vialShare = vialRun.passed[0] / vialRun.actions[0];
const rithvaMods = amulet.mods.filter(m => m.tags.includes(BLOODVIALS_POE2.rithva.tag)).length;
check('the simulator\'s Bloodvial gives each of its mods equally often', Math.abs(vialShare - 1 / rithvaMods) < 4 * Math.sqrt(1 / rithvaMods / vialRun.actions[0]), `${(vialShare * 100).toFixed(1)}%, 1 in ${rithvaMods}`);

// ---------- the ideas and guides ----------
for (const idea of IDEAS) {
  const B = baseNamed(idea.base, idea.item ?? null);
  const targets = idea.mods.map(([text, tiersBelow, source]) => wanted(B, text, tiersBelow, source, idea.ilvl));
  const problem = problemWith(B, { ilvl: idea.ilvl, targets });
  check(`idea "${idea.name}" fits its base`, problem === null, problem ?? '');
}
check('every guide names its sources', GUIDES.every(guide => guide.sources.length > 0 && guide.sources.every(source => source?.url.startsWith('https://'))));

console.log(failures ? `\n${failures} failed` : '\nAll PoE 2 crafting checks passed');
process.exit(failures ? 1 : 0);

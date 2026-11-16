// The PoE 2 crafting rules: what each orb, omen, essence, bone, catalyst, Flux, Forgemark, rune and Bloodvial does to an item. The Workbench of the
// Crafting (PoE 2) tab applies them one click at a time, and the planner (craft2plan.js) works out their odds.
// Items, mods and texts have craft.js's shape (prepareBase, newItem, modText, ...), so both games share those.
// Pure functions: runs in Node too (npm run test:craft2).
//
// How PoE 2 differs from PoE 1, and why it has an engine of its own: no orb rerolls a whole rare item. A Chaos Orb
// swaps one mod, so a craft either adds the right mods one at a time or starts again on a fresh base. The base is
// usually the cheap part and the repairs (Annulment, Chaos and their omens) the dear one.
//
// Sources, read 2026-12-20 for version 1.0: item texts on poe2db.tw (Omen, Essence, Desecrated_Modifiers,
// Fracturing_Orb, Catalysts, Void_Flux and the orbs' own pages), GGG's 1.0.0 patch notes, and Craft of Exile's PoE 2 emulator for what no
// text says (where a full item loses its mod). A player reported how rare Desecrated mods are at the Well of
// Souls (DESECRATED_REVEAL_CHANCE) and what Fluxes and Forgemarks do. docs/crafting-poe2.md says which rule is whose.
import { clone, count, forBaseItem, modText, rollNumbers } from './craft.js';
import { AFFIX_SIDE_WORDS, BLOODVIALS_POE2, RUNE_MODIFIERS_POE2 } from './definitions.js';

// ---------- currencies ----------
export const EXALTED = 'Exalted Orb';
export const DIVINE_ORB = 'Divine Orb';
export const FRACTURING = 'Fracturing Orb';
export const GRADES = ['', 'Greater', 'Perfect'];
const ORB_NAMES = {
  transmute: 'Orb of Transmutation', augment: 'Orb of Augmentation', regal: 'Regal Orb', exalt: 'Exalted Orb', chaos: 'Chaos Orb',
  alchemy: 'Orb of Alchemy', annul: 'Orb of Annulment', fracture: FRACTURING,
};
// "Minimum Modifier Level" on the Greater and Perfect orbs.
const ORB_FLOORS = {
  transmute: { '': 0, Greater: 44, Perfect: 70 },
  augment: { '': 0, Greater: 44, Perfect: 70 },
  regal: { '': 0, Greater: 35, Perfect: 50 },
  exalt: { '': 0, Greater: 35, Perfect: 50 },
  chaos: { '': 0, Greater: 35, Perfect: 50 },
  forge: { '': 0, Greater: 35, Perfect: 50 },
};
// Preserved bones take any item, Gnawed ones items up to level 64, Ancient ones have a minimum modifier level.
export const BONE_GRADES = ['Gnawed', 'Preserved', 'Ancient'];
const GNAWED_MAX_ITEM_LEVEL = 64;
const BONE_FLOORS = { Gnawed: 0, Preserved: 0, Ancient: 40 };
// Sinistral omens steer to prefixes, Dextral ones to suffixes.
const SIDE_OMEN_WORD = { p: 'Sinistral', s: 'Dextral' };
const SIDE_OMEN_OF_ACTION = {
  exalt: 'Exaltation', annul: 'Annulment', chaos: 'Erasure', essence: 'Crystallisation', desecrate: 'Necromancy',
};
export const OMEN_WHITTLING = 'Omen of Whittling';
export const OMEN_GREATER_EXALTATION = 'Omen of Greater Exaltation';
export const OMEN_CATALYSING = 'Omen of Catalysing Exaltation';
export const OMEN_LIGHT = 'Omen of Light';
export const OMEN_ECHOES = 'Omen of Abyssal Echoes';
// The Abyssal lords: the omen that guarantees one of their mods, and the tag their mods carry.
export const LORDS = {
  ulaman: { name: 'Ulaman', omen: 'Omen of the Sovereign', tag: 'ulaman_mod' },
  amanamu: { name: 'Amanamu', omen: 'Omen of the Liege', tag: 'amanamu_mod' },
  kurgal: { name: 'Kurgal', omen: 'Omen of the Blackblooded', tag: 'kurgal_mod' },
};
// The Well of Souls offers three mods of one side. Ordinary mods come at their usual weights; a Desecrated one is rare
// unless a lord's omen guarantees it. That is a player's report: GGG publishes no odds and the data gives every
// Desecrated mod the same placeholder weight. The player puts it at 10% of reveals (an estimate, not a count); each of
// the three options then has the chance that gives one at least that often.
export const DESECRATED_REVEAL_CHANCE = 0.1;
export const REVEAL_OPTIONS = 3;
// Catalysts add quality to rings, amulets and Grasping Mails; another kind replaces it (poe2db, Catalysts). Each one
// enhances the mods with this tag, and Omen of Catalysing Exaltation spends all of it to make them likelier.
export const CATALYSTS = {
  'Flesh Catalyst': 'life', 'Neural Catalyst': 'mana', 'Carapace Catalyst': 'defences', "Uul-Netol's Catalyst": 'physical',
  "Xoph's Catalyst": 'fire', "Tul's Catalyst": 'cold', "Esh's Catalyst": 'lightning', "Chayula's Catalyst": 'chaos',
  'Reaver Catalyst': 'attack', 'Sibilant Catalyst': 'caster', 'Skittering Catalyst': 'speed', 'Adaptive Catalyst': 'attribute',
  'Necrotic Catalyst': 'minion',
};
// Fluxes (Expedition) turn one random elemental resistance of a magic or rare item into their own type (poe2db). Fractured
// and Desecrated mods are safe, and the tier stays while its numbers are rolled again (a player's report). An item can't
// get two mods of one type (1.0 patch notes), taken to mean that the Flux is refused when it has one already.
const FIRE = '+#% to Fire Resistance', COLD = '+#% to Cold Resistance', LIGHTNING = '+#% to Lightning Resistance', CHAOS = '+#% to Chaos Resistance';
export const FLUXES = {
  'Blazing Flux': { to: FIRE, from: [COLD, LIGHTNING] },
  'Chilling Flux': { to: COLD, from: [FIRE, LIGHTNING] },
  'Crackling Flux': { to: LIGHTNING, from: [FIRE, COLD] },
  'Void Flux': { to: CHAOS, from: [FIRE, COLD, LIGHTNING] },
};
// The chaos tier equivalent to each elemental one, lowest first (poe2db, Void Flux, "Mod Equivalencies").
const CHAOS_TIER_OF_ELEMENTAL = [0, 1, 2, 3, 3, 4, 4, 5];
const CATALYST_BASES = new Set(['Ring', 'Amulet', 'Grasping Mail']);
export const QUALITY_CAP = 20;
const MAX_QUALITY_TEXT = /% to Maximum Quality$/;
const DESECRATED_OPTION_CHANCE = 1 - (1 - DESECRATED_REVEAL_CHANCE) ** (1 / REVEAL_OPTIONS);
// Forgemarks (the Conquerors of Wraeclast materials): a chosen mod becomes a random one of the same side, fractured.
// The plain materials take items up to this level (poe2db); the others have a minimum modifier level.
const FORGE_MAX_ITEM_LEVEL = 64;
const FORGE_MATERIALS = {
  weapon: { '': 'Crimson Iron', Greater: 'Sanguine Iron', Perfect: 'Sovereign Iron' },
  armour: { '': 'Scarlet Hide', Greater: 'Incurable Hide', Perfect: 'Undying Hide' },
  jewellery: { '': 'Vermilion Gold', Greater: 'Auric Gold', Perfect: 'Eternal Gold' },
  jewel: { '': 'Raw Bloodstone' },
};
// Modifiers that only roll with their rune in one of the item's sockets ("Gloves: Can roll Decay modifiers"). mod.src is the
// family. An Artificer's Orb makes the socket. The PoE 2 Wiki says another rune can take the place of a socketed one, poe2db that
// none can; the wiki is followed, and the mods that rolled are taken to stay.
export const ARTIFICERS_ORB = "Artificer's Orb";
// A Bloodvial marks a suffix of your choice, and the Reforging Bench makes it a random Bloodforged modifier of that vial,
// fractured (PoE 2 Wiki, Forgemark). mod.src is 'bloodforged', and its tags say which vials give it.
export const BLOODFORGED = 'bloodforged';
const BLOODVIAL_SIDE = 's';
export const ALCHEMY_MODS = 4;
// 1.0.0: a Fracturing Orb needs four mods it could fracture, and a Desecrated mod isn't one.
export const FRACTURE_MIN_MODS = 4;
const MAGIC_SLOTS = 2;

// The ordinary mod with this text, or undefined.
export function baseModWithText(B, text) {
  return B.mods.find(mod => mod.src === 'base' && mod.text === text);
}

// The tier of `toMod` a Flux makes of a resistance, or -1 when this base's tiers don't match the known table.
export function fluxedTier(fromMod, toMod, tier) {
  if (fromMod.tiers.length !== CHAOS_TIER_OF_ELEMENTAL.length) {
    return -1;
  }
  if (toMod.text === CHAOS) {
    return toMod.tiers.length === CHAOS_TIER_OF_ELEMENTAL[CHAOS_TIER_OF_ELEMENTAL.length - 1] + 1 ? CHAOS_TIER_OF_ELEMENTAL[tier] : -1;
  }
  return toMod.tiers.length === fromMod.tiers.length ? tier : -1;
}

// The Fluxes that work on this base.
export function fluxesFor(B) {
  return Object.keys(FLUXES).filter(flux => {
    const toMod = baseModWithText(B, FLUXES[flux].to);
    return toMod !== undefined && FLUXES[flux].from.every(text => {
      const fromMod = baseModWithText(B, text);
      return fromMod !== undefined && fluxedTier(fromMod, toMod, 0) >= 0;
    });
  });
}

export function takesCatalysts(B) {
  return CATALYST_BASES.has(B.info.name);
}

function maxQualityOfItem(index, name) {
  for (const line of index.baseItems?.[name]?.implicits ?? []) {
    if (MAX_QUALITY_TEXT.test(line)) {
      return parseInt(line, 10);
    }
  }
  return 0;
}

// Whether a base item crafts differently from the others of its type: other affix limits, or (Breach Ring) a higher
// quality cap where catalysts can use it.
export function isSpecialItem(index, name) {
  const type = index.bases?.[index.baseItems?.[name]?.base]?.name;
  return Boolean(index.experimented?.[name]) || (CATALYST_BASES.has(type) && maxQualityOfItem(index, name) > 0);
}

// craft.js's forBaseItem, plus the base item's own quality cap.
const highQualityBases = new WeakMap();

export function baseItemOf(B, name, index) {
  const variant = forBaseItem(B, name, index);
  if (!name || !isSpecialItem(index, name) || index.experimented?.[name]) {
    return variant;
  }
  if (!highQualityBases.has(B)) {
    highQualityBases.set(B, new Map());
  }
  const known = highQualityBases.get(B);
  if (!known.has(name)) {
    known.set(name, { ...B, name, item: name, maxQuality: maxQualityOfItem(index, name) });
  }
  return known.get(name);
}

// The most quality catalysts can give: 20%, more on some bases and with Essence of the Breach's mod.
export function isMaxQualityMod(mod) {
  return MAX_QUALITY_TEXT.test(mod.text);
}

export function qualityCap(B, mods) {
  let cap = QUALITY_CAP + (B.maxQuality ?? 0);
  for (const x of mods) {
    if (isMaxQualityMod(x.m)) {
      cap += x.m.tiers[x.t].values[0];
    }
  }
  return cap;
}

// How much quality one catalyst adds, less at higher item levels: { amount, chanceOfOneMore }. This and the next formula
// are Craft of Exile's (read from a project that quotes them, github.com/huythinh2507/poe2crafting/pull/6); GGG
// publishes neither.
export function catalystGain(ilvl) {
  const amount = Math.min(20, Math.max(1, Math.round(30 * Math.exp(-ilvl / 30) - 0.3)));
  return { amount, chanceOfOneMore: amount === 1 ? 0.2 : 0 };
}

// How many times likelier Omen of Catalysing Exaltation makes the matching mods: 5 at 20% quality, less for each 1% above.
export function catalysingFactor(quality) {
  return quality <= 20 ? 1 + 0.2 * quality : 5 + 0.12 * (quality - 20);
}

// About how many catalysts bring an item from none to this quality.
export function catalystsNeeded(ilvl, quality) {
  const { amount, chanceOfOneMore } = catalystGain(ilvl);
  return Math.ceil(quality / (amount + chanceOfOneMore));
}

export function orbName(type, grade = '') {
  return grade ? `${grade} ${ORB_NAMES[type]}` : ORB_NAMES[type];
}

export function floorOf(action) {
  if (action.type === 'desecrate') {
    return BONE_FLOORS[action.grade];
  }
  return ORB_FLOORS[action.type]?.[action.grade ?? ''] ?? 0;
}

export function sideOmen(type, side) {
  return `Omen of ${SIDE_OMEN_WORD[side]} ${SIDE_OMEN_OF_ACTION[type]}`;
}

export function boneName(B, grade) {
  return `${grade} ${B.info.bone}`;
}

// Which materials Forgemark this base: Hides take belts too.
function forgeClass(B) {
  switch (B.info.bone) {
    case 'Jawbone':
      return 'weapon';
    case 'Collarbone':
      return B.info.name === 'Belt' ? 'armour' : 'jewellery';
    case 'Cranium':
      return 'jewel';
    default:
      return 'armour';
  }
}

export function forgeMaterial(B, grade) {
  return FORGE_MATERIALS[forgeClass(B)][grade];
}

// The grades of Forgemark this base and item level can take.
export function forgeGradesFor(B, ilvl) {
  const grades = [];
  for (const grade of Object.keys(FORGE_MATERIALS[forgeClass(B)])) {
    if (grade === '' && forgeClass(B) !== 'jewel' && ilvl > FORGE_MAX_ITEM_LEVEL) {
      continue;
    }
    grades.push(grade);
  }
  return grades;
}

// How many of the three revealed options are Desecrated mods: [[number, chance], ...].
export function desecratedOptionCounts(lord) {
  const guaranteed = lord ? 1 : 0;
  let counts = [[guaranteed, 1]];
  for (let option = guaranteed; option < REVEAL_OPTIONS; option++) {
    const next = new Map();
    for (const [number, chance] of counts) {
      next.set(number, (next.get(number) ?? 0) + chance * (1 - DESECRATED_OPTION_CHANCE));
      next.set(number + 1, (next.get(number + 1) ?? 0) + chance * DESECRATED_OPTION_CHANCE);
    }
    counts = [...next];
  }
  return counts;
}

// A bone this base and item level can take. (The exchange lists a Cranium only as Preserved.)
export function bonesFor(B, ilvl) {
  // Craft of Exile lists no Desecrated mods for Time-Lost jewels: taken to mean that a bone doesn't work on them.
  if (!B.mods.some(mod => mod.src === 'desecrated')) {
    return [];
  }
  const grades = [];
  for (const grade of BONE_GRADES) {
    if (grade !== 'Preserved' && B.info.bone === 'Cranium') {
      continue;
    }
    if (grade === 'Gnawed' && ilvl > GNAWED_MAX_ITEM_LEVEL) {
      continue;
    }
    grades.push(grade);
  }
  return grades;
}

// The rune families this base can roll, and the vials that have a modifier for it.
export function runeFamiliesFor(B) {
  return Object.keys(RUNE_MODIFIERS_POE2).filter(family => B.mods.some(mod => mod.src === family));
}

export function bloodvialsFor(B) {
  return Object.keys(BLOODVIALS_POE2).filter(vial => B.mods.some(mod => isOfBloodvial(mod, vial)));
}

export function isOfBloodvial(mod, vial) {
  return mod.src === BLOODFORGED && mod.tags.includes(BLOODVIALS_POE2[vial].tag);
}

// Whether orbs can roll this mod on some item: an ordinary one, or one that needs a rune.
export function isRolledByOrbs(mod) {
  return mod.src === 'base' || mod.src in RUNE_MODIFIERS_POE2;
}

// Whether a mod is in a source's pool. The ordinary pool ('base') has the socketed rune's family too (runeFamily, or null).
export function isInPool(mod, source, runeFamily) {
  return mod.src === source || (source === 'base' && Boolean(runeFamily) && mod.src === runeFamily);
}

// What one use of an action costs: { currency name: count }.
//   action: { type, grade, side (the side an omen steers to), whittling, double (Greater Exaltation), light,
//             lord, echoes, essence (an entry of B.essences), modIndex (the mod a Forgemark takes),
//             flux (a Flux's name), rune (a family), newSocket (false when the rune takes another one's place),
//             vial (a Bloodvial's id; it takes modIndex too),
//             catalysing (an Exalted Orb with the omen, spending the item's catalyst quality),
//             catalyst, quality, catalystUses (the same, but adding that much quality first: the planner's way) }
export function billOf(B, action) {
  const bill = {};
  if (action.type === 'essence') {
    bill[action.essence.name] = 1;
  } else if (action.type === 'desecrate') {
    bill[boneName(B, action.grade)] = 1;
  } else if (action.type === 'forge') {
    bill[forgeMaterial(B, action.grade)] = 1;
  } else if (action.type === 'catalyst') {
    bill[action.catalyst] = 1;
  } else if (action.type === 'flux') {
    bill[action.flux] = 1;
  } else if (action.type === 'rune') {
    if (action.newSocket !== false) {
      bill[ARTIFICERS_ORB] = 1;
    }
    bill[RUNE_MODIFIERS_POE2[action.rune].rune] = 1;
  } else if (action.type === 'vial') {
    bill[BLOODVIALS_POE2[action.vial].name] = 1;
  } else {
    bill[orbName(action.type, action.grade)] = 1;
  }
  if (action.side) {
    bill[sideOmen(action.type, action.side)] = 1;
  }
  if (action.whittling) {
    bill[OMEN_WHITTLING] = 1;
  }
  if (action.double) {
    bill[OMEN_GREATER_EXALTATION] = 1;
  }
  if (action.type === 'exalt' && (action.catalysing || action.catalyst)) {
    bill[OMEN_CATALYSING] = 1;
  }
  if (action.type === 'exalt' && action.catalyst) {
    bill[action.catalyst] = action.catalystUses;
  }
  if (action.light) {
    bill[OMEN_LIGHT] = 1;
  }
  if (action.lord) {
    bill[LORDS[action.lord].omen] = 1;
  }
  if (action.echoes) {
    bill[OMEN_ECHOES] = 1;
  }
  return bill;
}

// ---------- pools ----------
// The tiers of a mod an orb can roll at this item level. A minimum modifier level cuts the lower tiers, but never a
// whole mod: its best tier stays when all are below the minimum.
export function rollableTiers(mod, ilvl, minimumLevel = 0) {
  const allowed = [];
  let best = -1;
  for (let t = 0; t < mod.tiers.length; t++) {
    const tier = mod.tiers[t];
    if (tier.ilvl > ilvl || !(tier.w > 0)) {
      continue;
    }
    best = t;
    if (tier.ilvl >= minimumLevel) {
      allowed.push(t);
    }
  }
  if (allowed.length === 0 && best >= 0) {
    allowed.push(best);
  }
  return allowed;
}

// How many prefixes and suffixes an item can hold. A magic item has one of each; on a base whose implicits change the
// limits those move too (craft.js's forBaseItem, the rule PoE 1's such bases follow; not confirmed for PoE 2).
export function affixLimits(B, rarity) {
  if (rarity === 'magic') {
    return B.magicMax ?? { p: 1, s: 1 };
  }
  return B.max;
}

export function slotsOf(B, rarity) {
  const limits = affixLimits(B, rarity);
  const total = limits.p + limits.s;
  return rarity === 'magic' ? Math.min(MAGIC_SLOTS, total) : total;
}

function hasRoom(item, side) {
  return item.mods.length < slotsOf(item.B, item.rarity) && count(item, side) < affixLimits(item.B, item.rarity)[side];
}

function groupsOn(item) {
  const groups = new Set();
  for (const x of item.mods) {
    for (const group of x.m.groups) {
      groups.add(group);
    }
  }
  return groups;
}

export function boostOf(mod, boost) {
  return boost && mod.tags.includes(boost.tag) ? boost.factor : 1;
}

// Every mod and tier that can be added now: [{ m, t, w }].
//   options: { minimumLevel, side, source ('base', 'desecrated' or 'bloodforged'), tag, boost: { tag, factor } (likelier mods) }
export function poolOf(item, options = {}) {
  const taken = groupsOn(item);
  const source = options.source ?? 'base';
  const entries = [];
  for (const mod of item.B.mods) {
    if (!isInPool(mod, source, item.rune) || !hasRoom(item, mod.affix)) {
      continue;
    }
    if (options.side && mod.affix !== options.side) {
      continue;
    }
    if (options.tag && !mod.tags.includes(options.tag)) {
      continue;
    }
    if (mod.groups.some(group => taken.has(group))) {
      continue;
    }
    const factor = boostOf(mod, options.boost);
    for (const t of rollableTiers(mod, item.ilvl, options.minimumLevel)) {
      entries.push({ m: mod, t, w: mod.tiers[t].w * factor });
    }
  }
  return entries;
}

function pickWeighted(entries, rnd) {
  let total = 0;
  for (const entry of entries) {
    total += entry.w;
  }
  let x = rnd() * total;
  for (const entry of entries) {
    x -= entry.w;
    if (x < 0) {
      return entry;
    }
  }
  return entries[entries.length - 1];
}

// ---------- applying one action ----------
function placeMod(item, mod, tier, marks = {}) {
  const placed = { m: mod, t: tier, side: mod.affix, ...marks };
  item.mods.push(placed);
  return placed;
}

function addRandomMod(item, options, rnd) {
  const entries = poolOf(item, options);
  if (entries.length === 0) {
    return null;
  }
  const entry = pickWeighted(entries, rnd);
  return placeMod(item, entry.m, entry.t, { rolls: rollNumbers(entry.m, entry.t, rnd) });
}

// Removes one mod, never a fractured one. side: only from there; lowest: the one with the lowest modifier level.
function removeMod(item, { side = null, lowest = false, desecrated = false }, rnd) {
  let candidates = item.mods.filter(x => !x.frac && (!side || x.side === side) && (!desecrated || x.des));
  if (candidates.length === 0) {
    return null;
  }
  if (lowest) {
    const levelOf = x => x.m.tiers[x.t].ilvl;
    const lowestLevel = Math.min(...candidates.map(levelOf));
    candidates = candidates.filter(x => levelOf(x) === lowestLevel);
  }
  const removed = candidates[Math.floor(rnd() * candidates.length)];
  item.mods.splice(item.mods.indexOf(removed), 1);
  return removed;
}

const textOf = x => modText(x.m, x.t);
const SIDE_WORD = AFFIX_SIDE_WORDS;
const fail = message => ({ ok: false, message });
const done = message => ({ ok: true, message });

function applyTransmute(item, action, rnd) {
  if (item.rarity !== 'normal') {
    return fail('A Transmutation needs a normal item.');
  }
  item.rarity = 'magic';
  const added = addRandomMod(item, { minimumLevel: floorOf(action) }, rnd);
  return done(`Magic: ${textOf(added)}`);
}

function applyAugment(item, action, rnd) {
  if (item.rarity !== 'magic') {
    return fail('An Augmentation needs a magic item.');
  }
  const added = addRandomMod(item, { minimumLevel: floorOf(action) }, rnd);
  return added ? done(`Added ${textOf(added)}`) : fail('The magic item is full.');
}

function applyRegal(item, action, rnd) {
  if (item.rarity !== 'magic') {
    return fail('A Regal Orb needs a magic item.');
  }
  item.rarity = 'rare';
  const added = addRandomMod(item, { minimumLevel: floorOf(action) }, rnd);
  return done(`Rare: added ${added ? textOf(added) : 'nothing'}`);
}

function applyAlchemy(item, action, rnd) {
  if (item.rarity === 'rare') {
    return fail('An Orb of Alchemy needs a normal or magic item.');
  }
  item.rarity = 'rare';
  item.mods = [];
  for (let i = 0; i < ALCHEMY_MODS; i++) {
    addRandomMod(item, {}, rnd);
  }
  return done('Rare with 4 random mods');
}

function applyExalt(item, action, rnd) {
  if (item.rarity !== 'rare') {
    return fail('An Exalted Orb needs a rare item.');
  }
  let quality = null;
  if (action.catalyst) {
    if (!takesCatalysts(item.B) || action.quality > qualityCap(item.B, item.mods)) {
      return fail('The item can\'t hold that much catalyst quality.');
    }
    quality = { catalyst: action.catalyst, amount: action.quality };
  } else if (action.catalysing) {
    quality = item.quality;
    if (!quality) {
      return fail('Omen of Catalysing Exaltation needs catalyst quality on the item.');
    }
  }
  const boost = quality ? { tag: CATALYSTS[quality.catalyst], factor: catalysingFactor(quality.amount) } : null;
  const added = [];
  for (let i = 0; i < (action.double ? 2 : 1); i++) {
    const mod = addRandomMod(item, { minimumLevel: floorOf(action), side: action.side, boost }, rnd);
    if (mod) {
      added.push(textOf(mod));
    }
  }
  if (added.length === 0) {
    return fail('No open slot for it.');
  }
  if (quality) {
    item.quality = null;
  }
  return done(`Added ${added.join(' and ')}${quality ? ', used up the catalyst quality' : ''}`);
}

function applyCatalyst(item, action, rnd) {
  if (!takesCatalysts(item.B)) {
    return fail('Catalysts work on rings, amulets and Grasping Mails.');
  }
  const cap = qualityCap(item.B, item.mods);
  const before = item.quality?.catalyst === action.catalyst ? item.quality.amount : 0;
  if (before >= cap) {
    return fail(`The quality is at its cap (${cap}%).`);
  }
  const { amount, chanceOfOneMore } = catalystGain(item.ilvl);
  const gained = amount + (rnd() < chanceOfOneMore ? 1 : 0);
  item.quality = { catalyst: action.catalyst, amount: Math.min(cap, before + gained) };
  return done(`${action.catalyst}: ${item.quality.amount}% quality`);
}

function applyChaos(item, action, rnd) {
  if (item.rarity !== 'rare') {
    return fail('A Chaos Orb needs a rare item.');
  }
  const removed = removeMod(item, { side: action.side, lowest: action.whittling }, rnd);
  if (!removed) {
    return fail('Nothing it can remove.');
  }
  const added = addRandomMod(item, { minimumLevel: floorOf(action) }, rnd);
  return done(`Removed ${textOf(removed)}, added ${added ? textOf(added) : 'nothing'}`);
}

function applyAnnul(item, action, rnd) {
  if (item.rarity === 'normal') {
    return fail('An Annulment needs a magic or rare item.');
  }
  const removed = removeMod(item, { side: action.side, desecrated: action.light }, rnd);
  return removed ? done(`Removed ${textOf(removed)}`) : fail('Nothing it can remove.');
}

function applyFracture(item, action, rnd) {
  if (item.rarity !== 'rare' || item.mods.some(x => x.frac)) {
    return fail('A Fracturing Orb needs a rare item with no fractured mod.');
  }
  const candidates = item.mods.filter(x => !x.des);
  if (candidates.length < FRACTURE_MIN_MODS) {
    return fail('It needs 4 mods that can be fractured (a Desecrated one can\'t).');
  }
  const chosen = candidates[Math.floor(rnd() * candidates.length)];
  chosen.frac = true;
  return done(`Fractured ${textOf(chosen)}`);
}

// One Forgemark and the reforge at the bench in one go. The game lets
// an item take several marks before its one reforge; only a single mark is modelled.
function applyForge(item, action, rnd) {
  if (item.rarity !== 'rare' || item.mods.some(x => x.frac)) {
    return fail('A Forgemark needs a rare item with no fractured mod.');
  }
  if (!forgeGradesFor(item.B, item.ilvl).includes(action.grade)) {
    return fail(`This material takes items up to level ${FORGE_MAX_ITEM_LEVEL}.`);
  }
  const marked = item.mods[action.modIndex];
  if (!marked || marked.des) {
    return fail('Choose a mod that can be fractured (a Desecrated one can\'t).');
  }
  item.mods.splice(action.modIndex, 1);
  const added = addRandomMod(item, { minimumLevel: floorOf(action), side: marked.side }, rnd);
  added.frac = true;
  return done(`Reforged ${textOf(marked)} into ${textOf(added)}, fractured`);
}

// The Artificer's Orb (when the item has no socket yet) and the rune in one go.
function applyRune(item, action) {
  const family = RUNE_MODIFIERS_POE2[action.rune];
  if (!runeFamiliesFor(item.B).includes(action.rune)) {
    return fail(`${family.rune} does nothing on this base.`);
  }
  if (item.rune === action.rune) {
    return fail(`${family.rune} is in the socket already.`);
  }
  const replaced = item.rune ? ` in place of ${RUNE_MODIFIERS_POE2[item.rune].rune}` : '';
  item.rune = action.rune;
  return done(`Socketed ${family.rune}${replaced}: ${family.label} mods can roll`);
}

// One Bloodmark and the reforge at the bench in one go.
function applyVial(item, action, rnd) {
  const { name, tag } = BLOODVIALS_POE2[action.vial];
  if (item.rarity !== 'rare' || item.mods.some(x => x.frac)) {
    return fail('A Bloodvial needs a rare item with no fractured mod.');
  }
  const marked = item.mods[action.modIndex];
  if (!marked || marked.side !== BLOODVIAL_SIDE || marked.des) {
    return fail('Choose a suffix that can be fractured (a Desecrated one can\'t).');
  }
  item.mods.splice(action.modIndex, 1);
  const added = addRandomMod(item, { source: BLOODFORGED, tag }, rnd);
  if (!added) {
    return fail(`${name} has no mod for this base and item level (it takes level 65).`);
  }
  added.frac = true;
  return done(`Reforged ${textOf(marked)} into ${textOf(added)}, Bloodforged and fractured`);
}

function applyFlux(item, action, rnd) {
  if (item.rarity === 'normal') {
    return fail('A Flux needs a magic or rare item.');
  }
  if (!fluxesFor(item.B).includes(action.flux)) {
    return fail('This Flux does nothing on this base.');
  }
  const { to, from } = FLUXES[action.flux];
  const toMod = baseModWithText(item.B, to);
  if (groupsOn(item).has(toMod.groups[0])) {
    return fail('The item already has this type of resistance.');
  }
  const candidates = item.mods.filter(x => from.includes(x.m.text) && !x.frac && !x.des);
  if (candidates.length === 0) {
    return fail('No resistance it can change (fractured and Desecrated ones are safe).');
  }
  const chosen = candidates[Math.floor(rnd() * candidates.length)];
  const before = textOf(chosen);
  chosen.t = fluxedTier(chosen.m, toMod, chosen.t);
  chosen.m = toMod;
  chosen.rolls = rollNumbers(chosen.m, chosen.t, rnd);
  return done(`Turned ${before} into ${textOf(chosen)}`);
}

// The side that loses a mod when an essence or a bone needs room on `target`: the omen's, else the target side when
// it is full, else either.
function removalSide(item, target, omenSide) {
  if (omenSide) {
    return omenSide;
  }
  return count(item, target) >= item.B.max[target] ? target : null;
}

function applyEssence(item, action, rnd) {
  const essence = action.essence;
  const upgrades = essence.kind === 'upgrade';
  if (item.rarity !== (upgrades ? 'magic' : 'rare')) {
    return fail(upgrades ? 'This essence needs a magic item.' : 'This essence needs a rare item.');
  }
  if (item.mods.some(x => x.crafted)) {
    return fail('The item already has a crafted mod: one is the limit.');
  }
  const taken = groupsOn(item);
  const options = [];
  for (const option of essence.options) {
    const mod = item.B.byId.get(option[0]);
    if (mod.tiers[option[1]].ilvl <= item.ilvl && !mod.groups.some(group => taken.has(group))) {
      options.push({ mod, tier: option[1] });
    }
  }
  if (options.length === 0) {
    return fail('The item already has a mod of this type, or its item level is too low.');
  }
  const chosen = options[Math.floor(rnd() * options.length)];
  if (!upgrades) {
    const side = removalSide(item, chosen.mod.affix, action.side);
    const roomAfter = side === chosen.mod.affix || count(item, chosen.mod.affix) < item.B.max[chosen.mod.affix];
    if (!roomAfter || !removeMod(item, { side }, rnd)) {
      return fail('No mod it can replace there.');
    }
  }
  item.rarity = 'rare';
  const fractures = essence.fractures && !item.mods.some(x => x.frac);
  const added = placeMod(item, chosen.mod, chosen.tier, { crafted: true, rolls: rollNumbers(chosen.mod, chosen.tier, rnd), ...(fractures ? { frac: true } : {}) });
  return done(`Added ${textOf(added)}`);
}

// What the Well of Souls offers: [{ m, t, rolls }], three different mods of the unrevealed mod's side. Taken to show the
// numbers they rolled before you pick.
function revealOptions(item, action, side, rnd) {
  const probe = clone(item);
  const options = [];
  const draw = poolOptions => {
    const entries = poolOf(probe, { ...poolOptions, side }).filter(e => !options.some(o => o.m.groups.some(g => e.m.groups.includes(g))));
    if (entries.length === 0) {
      return false;
    }
    const entry = pickWeighted(entries, rnd);
    options.push({ m: entry.m, t: entry.t, rolls: rollNumbers(entry.m, entry.t, rnd) });
    return true;
  };
  let wanted = 0;
  let x = rnd();
  for (const [number, chance] of desecratedOptionCounts(action.lord)) {
    x -= chance;
    if (x < 0) {
      wanted = number;
      break;
    }
  }
  for (let i = 0; i < wanted; i++) {
    const tag = i === 0 && action.lord ? LORDS[action.lord].tag : null;
    draw({ source: 'desecrated', tag });
  }
  while (options.length < REVEAL_OPTIONS && draw({ source: 'base', minimumLevel: floorOf(action) })) {
    // (Each draw adds one option.)
  }
  return options;
}

function applyDesecrate(item, action, rnd) {
  if (item.rarity !== 'rare' || item.mods.some(x => x.des)) {
    return fail('A bone needs a rare item with no Desecrated mod.');
  }
  if (action.lord && !item.B.info.lordOmens) {
    return fail('The lords\' omens work on weapons and jewellery only.');
  }
  let removedText = '';
  const isFull = item.mods.length >= slotsOf(item.B, 'rare');
  if (action.side ? !hasRoom(item, action.side) : isFull) {
    const removed = removeMod(item, { side: action.side }, rnd);
    if (!removed) {
      return fail('No mod it can replace there.');
    }
    removedText = `, removed ${textOf(removed)}`;
  }
  const openSides = ['p', 's'].filter(side => hasRoom(item, side) && (!action.side || action.side === side));
  if (openSides.length === 0) {
    return fail('No slot on that side.');
  }
  const side = openSides[Math.floor(rnd() * openSides.length)];
  item.reveal = { side, action, options: revealOptions(item, action, side, rnd), canReroll: !!action.echoes };
  return done(`Desecrated a ${SIDE_WORD[side]}${removedText}: pick one of the revealed mods`);
}

function applyReveal(item, action, rnd) {
  if (!item.reveal) {
    return fail('Nothing to reveal.');
  }
  if (action.type === 'reroll') {
    if (!item.reveal.canReroll) {
      return fail('Rerolling the options needs an Omen of Abyssal Echoes.');
    }
    item.reveal.options = revealOptions(item, item.reveal.action, item.reveal.side, rnd);
    item.reveal.canReroll = false;
    return done('New options');
  }
  const option = item.reveal.options[action.pick];
  item.reveal = null;
  return done(`Picked ${textOf(placeMod(item, option.m, option.t, { des: true, rolls: option.rolls }))}`);
}

const APPLY = {
  transmute: applyTransmute, augment: applyAugment, regal: applyRegal, alchemy: applyAlchemy, exalt: applyExalt, chaos: applyChaos,
  annul: applyAnnul, fracture: applyFracture, forge: applyForge, catalyst: applyCatalyst, flux: applyFlux, essence: applyEssence, desecrate: applyDesecrate, reroll: applyReveal, pick: applyReveal,
  rune: applyRune, vial: applyVial,
};

// Applies one action to the item in place: { ok, message, spent }. A refused action changes and costs nothing.
export function applyTo(item, action, rnd = Math.random) {
  if (item.reveal && action.type !== 'pick' && action.type !== 'reroll') {
    return { ...fail('Pick one of the revealed mods first.'), spent: {} };
  }
  const before = clone(item);
  const result = APPLY[action.type](item, action, rnd);
  if (!result.ok) {
    Object.assign(item, before);
    return { ...result, spent: {} };
  }
  const isFree = action.type === 'pick' || action.type === 'reroll';
  if (isFree) {
    return { ...result, spent: {} };
  }
  return { ...result, spent: billOf(item.B, action.type === 'rune' ? { ...action, newSocket: !before.rune } : action) };
}

// Every currency a craft on this base can use, for the price list.
export function currencyNames(B, ilvl) {
  const names = new Set([EXALTED, DIVINE_ORB, 'Mirror of Kalandra', OMEN_WHITTLING, OMEN_GREATER_EXALTATION, OMEN_LIGHT, OMEN_ECHOES]);
  for (const type of Object.keys(ORB_NAMES)) {
    names.add(orbName(type));
    for (const grade of Object.keys(ORB_FLOORS[type] ?? {})) {
      names.add(orbName(type, grade));
    }
  }
  for (const type of Object.keys(SIDE_OMEN_OF_ACTION)) {
    names.add(sideOmen(type, 'p'));
    names.add(sideOmen(type, 's'));
  }
  for (const lord of Object.values(LORDS)) {
    names.add(lord.omen);
  }
  for (const grade of bonesFor(B, ilvl)) {
    names.add(boneName(B, grade));
  }
  for (const flux of fluxesFor(B)) {
    names.add(flux);
  }
  if (takesCatalysts(B)) {
    names.add(OMEN_CATALYSING);
    for (const catalyst of Object.keys(CATALYSTS)) {
      names.add(catalyst);
    }
  }
  for (const grade of forgeGradesFor(B, ilvl)) {
    names.add(forgeMaterial(B, grade));
  }
  for (const rune of runeFamiliesFor(B)) {
    names.add(ARTIFICERS_ORB);
    names.add(RUNE_MODIFIERS_POE2[rune].rune);
  }
  for (const vial of bloodvialsFor(B)) {
    names.add(BLOODVIALS_POE2[vial].name);
  }
  for (const essence of B.essences ?? []) {
    names.add(essence.name);
  }
  return names;
}

// ---------- preparing a base ----------
// A base file's essences next to its prepared mods (craft.js's prepareBase drops local defence mods that
// don't fit the base, so an essence whose mod went goes too).
export function withEssences(B, raw) {
  const essences = [];
  for (const essence of raw.essences ?? []) {
    if (essence.options.every(([modId]) => B.byId.has(modId))) {
      essences.push(essence);
    }
  }
  B.essences = essences;
  return B;
}

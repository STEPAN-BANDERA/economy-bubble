// The PoE 2 crafting planner: the cheapest way to put a set of wanted mods on an item.
//
// The craft is a Markov decision process. A state says which wanted mods are on the item, which are blocked by a
// lower tier (or another mod) of their mod group, how many junk mods each side has, and which mod is fractured,
// Desecrated or crafted. Every orb, omen, essence, bone, Flux and Forgemark is a move with its exact odds. In every state there is one
// more choice: throw the item away and start again on a fresh base. PoE 2 has no orb that rerolls a whole rare, so
// that choice does the work a Chaos or fossil reforge does in PoE 1.
//
// The solution is policy iteration. Starting again leads to the same state from everywhere, so a strategy is measured
// by two numbers per state: the cost until it either finishes or starts again, and the chance that it finishes. With
// R the cost of a whole craft from a fresh base, a state costs cost + (1 - finish) * R, and R follows from the start:
// R = (base price + cost) / finish. This stays exact when one base in a million succeeds.
//
// Approximations, checked against rolled items by npm run test:craft2:
// - a junk mod's group can't roll again, but the state only counts the junk: the weight left is the expected one after
//   that many weighted draws (junkLeftAfterDraws);
// - with room on both sides, the unrevealed Desecrated mod is a prefix half the time.
//
// Two kinds of move need more than that. A Flux can turn an elemental resistance nobody asked for into a wanted one, so
// those resistances are followed like wanted mods (resistancesToFlux). Omen of Catalysing Exaltation spends catalyst quality,
// which the state doesn't hold: such an Exalted Orb is planned with the catalysts that fill it up (catalysedExalts).
//
// Omen of Whittling takes the mod with the lowest modifier level. While the item has exactly one unwanted mod, the state
// records how low its level is (lowness): below which of the wanted mods' levels it lies. Whittling is planned when that
// one mod is sure to be the lowest, the usual way to roll the last mod. With more unwanted mods, or one left over from
// several, the levels aren't followed and it isn't planned, though in play it may be safe: the plan errs on the dear side.
//
// The state also holds the rune in the item's socket: with it, its family's mods roll along with the ordinary ones. A rune is
// only planned for a wanted mod of its family that is still missing, never to change the odds of ordinary mods, and it goes with
// the item when that is thrown away.
import { meetsRolled, modText, mulberry32, shareMeeting } from './craft.js';
import { drawnGraph } from './craftgraph.js';
import { AFFIX_SIDE_WORDS, BLOODVIALS_POE2, RUNE_MODIFIERS_POE2 } from './definitions.js';
import {
  ALCHEMY_MODS, ARTIFICERS_ORB, BLOODFORGED, CATALYSTS, FLUXES, QUALITY_CAP, FRACTURE_MIN_MODS, GRADES, LORDS, REVEAL_OPTIONS,
  OMEN_CATALYSING, OMEN_ECHOES, OMEN_GREATER_EXALTATION, OMEN_LIGHT, OMEN_WHITTLING,
  affixLimits, baseModWithText, billOf, bloodvialsFor, boneName, bonesFor, boostOf, catalysingFactor, catalystsNeeded, desecratedOptionCounts,
  floorOf, fluxedTier, fluxesFor, forgeGradesFor, forgeMaterial, isInPool, isMaxQualityMod, isOfBloodvial, isRolledByOrbs, orbName, qualityCap, rollableTiers, sideOmen,
  slotsOf, takesCatalysts,
} from './craft2.js';

const SIDES = ['p', 's'];
const SIDE_WORD = AFFIX_SIDE_WORDS;
const ABSENT = 0, PRESENT = 1, BLOCKED = 2;
const START_AGAIN = -1;
// More than this takes the browser too long and too much memory.
const MAX_STATES = 900000;

class TooManyStates extends Error {}

// The base's own price, under this name in the price list: what each fresh start costs.
export function basePriceName(B) {
  return B.item ? `Normal ${B.item}` : 'Normal base item';
}

// ---------- the wanted mods against the pools ----------
function newSidePool() {
  return { touching: [], junkGroups: new Map(), junkLeft: [0], junkShares: [[]] };
}

// Which wanted mods this mod is or shares a group with: { touched (bit set), first (the one it counts for, or -1) }.
function touchedTargets(craft, mod) {
  let touched = 0;
  let first = -1;
  for (let i = 0; i < craft.targets.length; i++) {
    const target = craft.targets[i];
    if (mod === target.m || mod.groups.some(group => target.m.groups.includes(group))) {
      touched |= 1 << i;
      if (first < 0 || mod === target.m) {
        first = i;
      }
    }
  }
  return { touched, first };
}

// The lowest modifier level a mod that counts as this wanted mod can have.
function lowestWantedLevel(B, target) {
  let lowest = Infinity;
  for (const mod of B.mods) {
    for (let t = 0; t < mod.tiers.length; t++) {
      if (mod.tiers[t].ilvl < lowest && shareMeeting(target, mod, t) > 0) {
        lowest = mod.tiers[t].ilvl;
      }
    }
  }
  return lowest;
}

// How low a mod's level is: the number of craft.levels (the wanted mods' lowest levels, each once) above it.
// 0: no lower than any wanted mod can be.
function lownessOf(craft, mod, tier) {
  return craft.levels.filter(level => mod.tiers[tier].ilvl < level).length;
}

// One pool (a source and a minimum modifier level), per side: the weights that give each wanted mod at a good tier,
// the weights that would block one, and the junk. Of the last two also the weight of each lowness.
// boost: the mods a catalysed Exalted Orb makes likelier (craft2.js, poolOf). runeFamily: the socketed rune's, or null.
function measurePool(craft, source, minimumLevel, tag, boost, runeFamily) {
  const pool = { p: newSidePool(), s: newSidePool() };
  for (const mod of craft.B.mods) {
    if (!isInPool(mod, source, runeFamily) || (tag && !mod.tags.includes(tag))) {
      continue;
    }
    const { touched, first } = touchedTargets(craft, mod);
    const factor = boostOf(mod, boost);
    let hitWeight = 0;
    const hitByLowness = new Array(craft.levels.length + 1).fill(0);
    let missWeight = 0;
    const missByLowness = new Array(craft.levels.length + 1).fill(0);
    for (const t of rollableTiers(mod, craft.ilvl, minimumLevel)) {
      const goodShare = first >= 0 ? shareMeeting(craft.targets[first], mod, t) : 0;
      const weight = mod.tiers[t].w * factor;
      const lowness = lownessOf(craft, mod, t);
      hitWeight += weight * goodShare;
      hitByLowness[lowness] += weight * goodShare;
      missWeight += weight * (1 - goodShare);
      missByLowness[lowness] += weight * (1 - goodShare);
    }
    if (hitWeight + missWeight === 0) {
      continue;
    }
    const side = pool[mod.affix];
    if (first >= 0) {
      side.touching.push({ target: first, touched, hitWeight, missWeight, missByLowness, hitByLowness });
    } else {
      const group = mod.groups.join('+');
      const known = side.junkGroups.get(group) ?? { weight: 0, drawWeight: 0, byLowness: new Array(craft.levels.length + 1).fill(0) };
      const byLowness = known.byLowness.map((weight, lowness) => weight + missByLowness[lowness]);
      side.junkGroups.set(group, { weight: known.weight + missWeight, drawWeight: known.drawWeight + missWeight / factor, byLowness });
    }
  }
  for (const side of SIDES) {
    const { left, shares } = junkLeftAfterDraws([...pool[side].junkGroups.values()]);
    // The junk on an item came from orbs, so it leaves all of a Bloodvial's mods to come.
    const drawn = source === BLOODFORGED ? 1 : left.length;
    pool[side].junkLeft = left.slice(0, drawn);
    pool[side].junkShares = shares.slice(0, drawn);
  }
  return pool;
}

// The expected weight left in a set of junk groups after 0, 1, 2, ... of them were drawn by weight and not put back.
// Heavy groups tend to go first, so each draw takes less than the one before. Worked out by giving every group an
// exponential clock with its weight as the rate: the groups drawn are those that rang first, and t is the time by which
// the expected number has rung. groups: [{ weight, drawWeight, byLowness }]: the junk on the item came at its ordinary
// weight (drawWeight), whatever a catalyst does to the next draw. Returns
// { left, shares (how much of it has each lowness) }, both by the number drawn.
const MOST_JUNK_DRAWN = 10;

function junkLeftAfterDraws(groups) {
  const weights = groups.map(group => group.drawWeight);
  let total = 0;
  let allWeight = 0;
  for (const group of groups) {
    total += group.drawWeight;
    allWeight += group.weight;
  }
  const left = [allWeight];
  const shares = [sharesOfLowness(groups, () => 1)];
  for (let drawn = 1; drawn <= MOST_JUNK_DRAWN; drawn++) {
    if (drawn >= weights.length) {
      left.push(0);
      shares.push([]);
      continue;
    }
    // Time in units of 1 / total, found by halving.
    let tooEarly = 0;
    let lateEnough = 1;
    while (expectedRung(weights, lateEnough / total) < drawn) {
      lateEnough *= 2;
    }
    for (let step = 0; step < 60; step++) {
      const middle = (tooEarly + lateEnough) / 2;
      if (expectedRung(weights, middle / total) < drawn) {
        tooEarly = middle;
      } else {
        lateEnough = middle;
      }
    }
    const chanceLeft = group => Math.exp(-group.drawWeight * lateEnough / total);
    let weightLeft = 0;
    for (const group of groups) {
      weightLeft += group.weight * chanceLeft(group);
    }
    left.push(weightLeft);
    shares.push(sharesOfLowness(groups, chanceLeft));
  }
  return { left, shares };
}

// [[lowness, share of the weight], ...], each group counted by the chance that it is left.
function sharesOfLowness(groups, chanceLeft) {
  const weights = [];
  let total = 0;
  for (const group of groups) {
    group.byLowness.forEach((weight, lowness) => {
      weights[lowness] = (weights[lowness] ?? 0) + weight * chanceLeft(group);
      total += weight * chanceLeft(group);
    });
  }
  const shares = [];
  weights.forEach((weight, lowness) => {
    if (weight > 0) {
      shares.push([lowness, weight / total]);
    }
  });
  return shares;
}

function expectedRung(weights, time) {
  let rung = 0;
  for (const weight of weights) {
    rung += 1 - Math.exp(-weight * time);
  }
  return rung;
}

function junkWeightLeft(sidePool, junkCount) {
  return sidePool.junkLeft[Math.min(junkCount, sidePool.junkLeft.length - 1)];
}

function junkSharesLeft(sidePool, junkCount) {
  return sidePool.junkShares[Math.min(junkCount, sidePool.junkShares.length - 1)];
}

// ---------- states ----------
// { rare, marks: [ABSENT | PRESENT | BLOCKED per mod of craft.targets: the wanted ones, then the resistances a Flux could
// turn into one], junkP, junkS, frac, des, crafted, lowness, rune }
// frac, des and crafted name a mod: 0 none, 1..n a wanted mod (or what blocks it), n+1 a junk prefix, n+2 a junk suffix.
// lowness: lownessOf the one unwanted mod, or 0 when there are none or several, or its level isn't known.
// rune: the rune in the socket, 1..n in craft.runes, or 0 for none. A white base is { fresh: true, rune }.
function emptyState(targetCount, rare, rune = 0) {
  return { rare, marks: new Array(targetCount).fill(ABSENT), junkP: 0, junkS: 0, frac: 0, des: 0, crafted: 0, lowness: 0, rune };
}

// What orbs roll on this item.
function ordinaryPool(craft, state, minimumLevel, boost = null) {
  return craft.pool('base', minimumLevel, null, boost, runeFamilyOf(craft, state));
}

function runeFamilyOf(craft, state) {
  return state.rune ? craft.runes[state.rune - 1] : null;
}

function copyState(state) {
  return { ...state, marks: state.marks.slice() };
}

function junkOf(state, side) {
  return side === 'p' ? state.junkP : state.junkS;
}

function changeJunk(state, side, by) {
  if (side === 'p') {
    state.junkP += by;
  } else {
    state.junkS += by;
  }
}

function junkMark(craft, side) {
  return craft.targets.length + (side === 'p' ? 1 : 2);
}

// Whether this mark names a mod nobody wants: junk, what blocks a wanted mod, or a resistance to transform.
function isUnwanted(craft, state, mark) {
  return mark > craft.wantedCount || (mark > 0 && state.marks[mark - 1] === BLOCKED);
}

// How many unwanted mods something could still take: all but a fractured one.
function removableUnwanted(craft, state) {
  let number = state.junkP + state.junkS;
  for (let i = 0; i < state.marks.length; i++) {
    if (state.marks[i] !== ABSENT && (state.marks[i] === BLOCKED || i >= craft.wantedCount)) {
      number++;
    }
  }
  return isUnwanted(craft, state, state.frac) ? number - 1 : number;
}

function countOn(craft, state, side) {
  let number = junkOf(state, side);
  for (let i = 0; i < state.marks.length; i++) {
    if (state.marks[i] !== ABSENT && craft.targets[i].m.affix === side) {
      number++;
    }
  }
  return number;
}

function occupiedTargets(state) {
  let occupied = 0;
  for (let i = 0; i < state.marks.length; i++) {
    if (state.marks[i] !== ABSENT) {
      occupied |= 1 << i;
    }
  }
  return occupied;
}

function stateKey(craft, state) {
  const markKinds = craft.targets.length + 3;
  let key = state.rare ? 1 : 0;
  for (const mark of state.marks) {
    key = key * 3 + mark;
  }
  key = key * 7 + state.junkP;
  key = key * 7 + state.junkS;
  key = key * 7 + state.lowness;
  key = key * markKinds + state.frac;
  key = key * markKinds + state.des;
  key = key * markKinds + state.crafted;
  return key * (craft.runes.length + 1) + state.rune;
}

function freshKey(state) {
  return `fresh|${state.rune}`;
}

function isFinished(craft, state) {
  for (let i = 0; i < craft.wantedCount; i++) {
    if (state.marks[i] !== PRESENT) {
      return false;
    }
  }
  return true;
}

function sideHasRoom(craft, state, side) {
  const rarity = state.rare ? 'rare' : 'magic';
  const total = countOn(craft, state, 'p') + countOn(craft, state, 's');
  return total < craft.slots[rarity] && countOn(craft, state, side) < craft.limits[rarity][side];
}

// ---------- adding and removing one mod ----------
function addWeights(byLowness, weights) {
  weights.forEach((weight, lowness) => {
    byLowness.set(lowness, (byLowness.get(lowness) ?? 0) + weight);
  });
}

// Every result of adding one random mod: [[chance, state, the new mod's mark], ...]; empty when nothing can be added.
function addOne(craft, state, pool, onlySide) {
  const occupied = occupiedTargets(state);
  const hits = new Array(state.marks.length).fill(0);
  const blocks = new Array(state.marks.length).fill(0);
  const blocksByLowness = state.marks.map(() => new Map());
  const hitsByLowness = state.marks.map(() => new Map());
  const junk = { p: 0, s: 0 };
  // The level of a new unwanted mod is only followed while it is the only one.
  const follows = removableUnwanted(craft, state) === 0;
  let total = 0;
  for (const side of SIDES) {
    if ((onlySide && side !== onlySide) || !sideHasRoom(craft, state, side)) {
      continue;
    }
    for (const entry of pool[side].touching) {
      if (entry.touched & occupied) {
        continue;
      }
      hits[entry.target] += entry.hitWeight;
      blocks[entry.target] += entry.missWeight;
      if (follows) {
        addWeights(blocksByLowness[entry.target], entry.missByLowness);
        addWeights(hitsByLowness[entry.target], entry.hitByLowness);
      }
      total += entry.hitWeight + entry.missWeight;
    }
    junk[side] = junkWeightLeft(pool[side], junkOf(state, side));
    total += junk[side];
  }
  const results = [];
  if (!(total > 0)) {
    return results;
  }
  for (let i = 0; i < state.marks.length; i++) {
    const isWanted = i < craft.wantedCount;
    for (const [lowness, weight] of follows && !isWanted ? hitsByLowness[i] : [[0, hits[i]]]) {
      if (weight > 0) {
        const next = copyState(state);
        next.marks[i] = PRESENT;
        next.lowness = isWanted ? state.lowness : lowness;
        results.push([weight / total, next, i + 1]);
      }
    }
    for (const [lowness, weight] of follows ? blocksByLowness[i] : [[0, blocks[i]]]) {
      if (weight > 0) {
        const next = copyState(state);
        next.marks[i] = BLOCKED;
        next.lowness = lowness;
        results.push([weight / total, next, i + 1]);
      }
    }
  }
  for (const side of SIDES) {
    if (junk[side] > 0) {
      for (const [lowness, share] of follows ? junkSharesLeft(pool[side], junkOf(state, side)) : [[0, 1]]) {
        const next = copyState(state);
        changeJunk(next, side, 1);
        next.lowness = lowness;
        results.push([junk[side] * share / total, next, junkMark(craft, side)]);
      }
    }
  }
  return results;
}

// The state after one mod of a removable group leaves the item.
function withoutMod(craft, state, group) {
  const next = copyState(state);
  if (isUnwanted(craft, state, group.mark)) {
    next.lowness = 0;
  }
  if (group.mark <= state.marks.length) {
    next.marks[group.mark - 1] = ABSENT;
  } else {
    changeJunk(next, group.side, -1);
  }
  if (group.des) {
    next.des = 0;
  }
  if (group.crafted) {
    next.crafted = 0;
  }
  return next;
}

// The mods a removal can take, alike ones together: [{ mark, side, number, des, crafted }]. Fractured mods are never among them.
function removableMods(craft, state, onlySide) {
  const groups = [];
  for (let i = 0; i < state.marks.length; i++) {
    const mark = i + 1;
    const side = craft.targets[i].m.affix;
    if (state.marks[i] === ABSENT || state.frac === mark || (onlySide && side !== onlySide)) {
      continue;
    }
    groups.push({ mark, side, number: 1, des: state.des === mark, crafted: state.crafted === mark });
  }
  for (const side of SIDES) {
    if (onlySide && side !== onlySide) {
      continue;
    }
    const mark = junkMark(craft, side);
    let plain = junkOf(state, side);
    if (state.frac === mark) {
      plain--;
    }
    if (state.des === mark) {
      plain--;
      groups.push({ mark, side, number: 1, des: true, crafted: false });
    }
    if (state.crafted === mark) {
      plain--;
      groups.push({ mark, side, number: 1, des: false, crafted: true });
    }
    if (plain > 0) {
      groups.push({ mark, side, number: plain, des: false, crafted: false });
    }
  }
  return groups;
}

// The state with one of its mods fractured.
function withFractured(craft, state, mark) {
  const next = copyState(state);
  next.frac = mark;
  if (isUnwanted(craft, state, mark)) {
    next.lowness = 0;
  }
  return next;
}

// Whether the one unwanted mod is sure to have a lower level than every wanted one Whittling could take.
function isSureToWhittle(craft, state) {
  if (removableUnwanted(craft, state) !== 1) {
    return false;
  }
  for (let i = 0; i < craft.wantedCount; i++) {
    const couldGo = state.marks[i] === PRESENT && state.frac !== i + 1;
    if (couldGo && state.lowness < craft.lownessNeeded[i]) {
      return false;
    }
  }
  return true;
}

// Every result of removing one random mod: [[chance, state], ...].
function removeOne(craft, state, { side = null, light = false, whittling = false } = {}) {
  let groups = removableMods(craft, state, side);
  if (light) {
    groups = groups.filter(group => group.des);
  }
  if (whittling) {
    groups = isSureToWhittle(craft, state) ? groups.filter(group => isUnwanted(craft, state, group.mark)) : [];
  }
  let total = 0;
  for (const group of groups) {
    total += group.number;
  }
  const results = [];
  for (const group of groups) {
    if (group.number > 0) {
      results.push([group.number / total, withoutMod(craft, state, group)]);
    }
  }
  return results;
}

// Runs `step` on every result so far and collects what comes out: two random changes in a row.
function chain(results, step) {
  const all = [];
  for (const [chance, state] of results) {
    for (const [nextChance, next] of step(state)) {
      all.push([chance * nextChance, next]);
    }
  }
  return all;
}

// Adds up the chances of equal states.
function mergeResults(craft, results) {
  const merged = new Map();
  for (const [chance, state] of results) {
    const key = stateKey(craft, state);
    const known = merged.get(key);
    if (known) {
      known[0] += chance;
    } else {
      merged.set(key, [chance, state]);
    }
  }
  return [...merged.values()];
}

// ---------- what a bone reveals ----------
// What one revealed option can be: a mod of a wanted mod's group still free (good enough or not), or junk.
function drawable(sidePool, used, junkTaken) {
  const entries = [];
  const junkWeight = junkWeightLeft(sidePool, junkTaken);
  let total = junkWeight;
  for (const entry of sidePool.touching) {
    if (entry.touched & used) {
      continue;
    }
    entries.push(entry);
    total += entry.hitWeight + entry.missWeight;
  }
  return { entries, junkWeight, junkShares: junkSharesLeft(sidePool, junkTaken), total };
}

// What a reveal shows, as one number: a bit per wanted mod, and above those the lowness of the lowest junk offered.
function wantedShown(craft, shown) {
  return shown & ((1 << craft.targets.length) - 1);
}

function lownessShown(craft, shown) {
  return shown >> craft.targets.length;
}

function withJunkShown(craft, shown, lowness) {
  return wantedShown(craft, shown) | (Math.max(lowness, lownessShown(craft, shown)) << craft.targets.length);
}

// The chance of each thing the three options can show: Map from that number to its chance.
function revealChances(craft, state, side, action) {
  const occupied = occupiedTargets(state);
  const junkCount = junkOf(state, side);
  const follows = removableUnwanted(craft, state) === 0;
  const cacheKey = `${state.rune}|${follows}|${side}|${occupied}|${junkCount}|${action.grade}|${action.lord ?? ''}`;
  if (craft.revealCache.has(cacheKey)) {
    return craft.revealCache.get(cacheKey);
  }
  const ordinary = ordinaryPool(craft, state, floorOf(action))[side];
  const desecrated = craft.pool('desecrated', 0)[side];
  const ofLord = action.lord ? craft.pool('desecrated', 0, LORDS[action.lord].tag)[side] : null;
  const sets = new Map();

  // Draws the options one after another. shown: the wanted mods offered so far; used: the groups taken by them and by
  // the item; junk drawn so far: from the Desecrated pool and from the ordinary one.
  const draw = (index, desecratedCount, shown, used, desecratedJunk, ordinaryJunk, chance) => {
    if (index === REVEAL_OPTIONS) {
      sets.set(shown, (sets.get(shown) ?? 0) + chance);
      return;
    }
    let isDesecrated = index < desecratedCount;
    let options = null;
    if (isDesecrated) {
      options = drawable(index === 0 && ofLord ? ofLord : desecrated, used, desecratedJunk);
    }
    if (options === null || !(options.total > 0)) {
      // (Also when this side has no Desecrated mod, as armour prefixes: an ordinary mod takes the place.)
      isDesecrated = false;
      options = drawable(ordinary, used, junkCount + ordinaryJunk);
    }
    if (!(options.total > 0)) {
      draw(REVEAL_OPTIONS, desecratedCount, shown, used, desecratedJunk, ordinaryJunk, chance);
      return;
    }
    for (const entry of options.entries) {
      // Either way the mod is used up: the options are three different mods, so one offered at too low a tier can't
      // come again at a good one.
      for (const [weight, shownAfter] of [[entry.hitWeight, entry.target < craft.wantedCount ? shown | (1 << entry.target) : shown], [entry.missWeight, shown]]) {
        if (weight > 0) {
          draw(index + 1, desecratedCount, shownAfter, used | entry.touched, desecratedJunk, ordinaryJunk, chance * weight / options.total);
        }
      }
    }
    if (options.junkWeight > 0) {
      for (const [lowness, share] of follows ? options.junkShares : [[0, 1]]) {
        draw(index + 1, desecratedCount, withJunkShown(craft, shown, lowness), used, desecratedJunk + (isDesecrated ? 1 : 0),
          ordinaryJunk + (isDesecrated ? 0 : 1), chance * share * options.junkWeight / options.total);
      }
    }
  };
  for (const [desecratedCount, chance] of desecratedOptionCounts(action.lord)) {
    draw(0, desecratedCount, 0, occupied, 0, 0, chance);
  }
  craft.revealCache.set(cacheKey, sets);
  return sets;
}

// ---------- moves ----------
// The orbs that take a mod off.
const REPAIRS = new Set(['chaos', 'annul']);

function wantedOf(craft) {
  return craft.targets.slice(0, craft.wantedCount);
}

function usesOmen(action) {
  return Boolean(action.side || action.double || action.light || action.lord || action.echoes || action.whittling || action.catalyst);
}

// Which wanted mod an essence's option can put on the item (-1: none), and how often its numbers are good enough.
function targetOfOption(craft, option) {
  const mod = craft.B.byId.get(option[0]);
  const target = craft.targets.findIndex((wanted, i) => i < craft.wantedCount && shareMeeting(wanted, mod, option[1]) > 0);
  return { target, goodShare: target < 0 ? 0 : shareMeeting(craft.targets[target], mod, option[1]) };
}

function essenceHelps(craft, essence) {
  for (const [modId, tier] of essence.options) {
    if (craft.B.byId.get(modId).tiers[tier].ilvl > craft.ilvl) {
      return false;
    }
  }
  return essence.options.some(option => targetOfOption(craft, option).target >= 0);
}

// The lords whose omen could bring a wanted mod, and null (no such omen).
function lordsWorthTrying(craft) {
  const lords = [null];
  if (!craft.B.info.lordOmens) {
    return lords;
  }
  for (const [lord, { tag }] of Object.entries(LORDS)) {
    const canBring = mod => mod.src === 'desecrated' && mod.tags.includes(tag) && craft.targets.some(target => shareMeeting(target, mod, 0) > 0);
    if (craft.B.mods.some(canBring)) {
      lords.push(lord);
    }
  }
  return lords;
}

// What a Forgemark can be put on: a junk mod of either side ('p', 's'), or what blocks a wanted mod (its number).
function marksToForge(craft) {
  return [...SIDES, ...wantedOf(craft).keys()];
}

// The Bloodvials that could bring a wanted mod.
function vialsWorthTrying(craft) {
  const canBring = (mod, vial) => isOfBloodvial(mod, vial) && wantedOf(craft).some(target => shareMeeting(target, mod, 0) > 0);
  return bloodvialsFor(craft.B).filter(vial => craft.B.mods.some(mod => canBring(mod, vial)));
}

// Exalted Orbs with Omen of Catalysing Exaltation, for every catalyst that favours a wanted mod. The omen spends all the
// quality, so each one is planned with the catalysts that fill it up again: to the ordinary cap, and to the higher one a
// Breach Ring or a wanted maximum quality mod allows (each 1% above 20% helps less, so it isn't always worth it).
function catalysedExalts(craft) {
  const { B } = craft;
  const targets = wantedOf(craft);
  if (!takesCatalysts(B)) {
    return [];
  }
  const caps = [QUALITY_CAP];
  if (qualityCap(B, []) > QUALITY_CAP) {
    caps.push(qualityCap(B, []));
  }
  const raises = targets.find(target => isMaxQualityMod(target.m));
  if (raises) {
    caps.push(qualityCap(B, [{ m: raises.m, t: raises.minTier }]));
  }
  const actions = [];
  for (const [catalyst, tag] of Object.entries(CATALYSTS)) {
    const favoured = targets.filter(target => isRolledByOrbs(target.m) && target.m.tags.includes(tag));
    if (favoured.length === 0) {
      continue;
    }
    const sides = [null, ...SIDES.filter(side => favoured.some(target => target.m.affix === side))];
    for (const quality of caps) {
      const filled = { type: 'exalt', catalyst, quality, catalystUses: catalystsNeeded(craft.ilvl, quality) };
      for (const grade of GRADES) {
        for (const side of sides) {
          actions.push({ ...filled, grade, side }, { ...filled, grade, side, double: true });
        }
      }
    }
  }
  return actions;
}

// Whether the item can hold this action's catalyst quality, and a mod it favours is still missing.
function canCatalyse(craft, state, action) {
  const onItem = [];
  let isMissing = false;
  wantedOf(craft).forEach((target, i) => {
    if (state.marks[i] === PRESENT && isMaxQualityMod(target.m)) {
      onItem.push({ m: target.m, t: target.minTier });
    }
    const isFavoured = isInPool(target.m, 'base', runeFamilyOf(craft, state)) && target.m.tags.includes(CATALYSTS[action.catalyst]);
    if (state.marks[i] === ABSENT && isFavoured && (!action.side || target.m.affix === action.side)) {
      isMissing = true;
    }
  });
  return isMissing && action.quality <= qualityCap(craft.B, onItem);
}

// The Fluxes that make a wanted resistance: [{ flux, target (its number) }].
function usefulFluxes(B, targets) {
  const useful = [];
  for (const flux of fluxesFor(B)) {
    const target = targets.findIndex(({ m }) => m.src === 'base' && m.text === FLUXES[flux].to);
    if (target >= 0) {
      useful.push({ flux, target });
    }
  }
  return useful;
}

// The lowest tier of a resistance that a Flux turns into a good enough tier of the target.
function tierToFlux(mod, target) {
  return mod.tiers.findIndex((_, tier) => fluxedTier(mod, target.m, tier) >= target.minTier);
}

// The resistances nobody asked for that a Flux could turn into a wanted one, as targets of their own. A tier counts when it
// is good enough for every wanted mod it could become.
function resistancesToFlux(B, targets, price) {
  const minTiers = new Map();
  for (const { flux, target } of usefulFluxes(B, targets)) {
    if (!isFinite(price(flux))) {
      continue;
    }
    for (const text of FLUXES[flux].from) {
      const mod = baseModWithText(B, text);
      const tier = tierToFlux(mod, targets[target]);
      if (tier >= 0 && !targets.some(({ m }) => m.groups.some(group => mod.groups.includes(group)))) {
        minTiers.set(mod, Math.max(minTiers.get(mod) ?? 0, tier));
      }
    }
  }
  return [...minTiers].map(([m, minTier]) => ({ m, minTier }));
}

// Every action the craft could use, with its price. One without a price is left out (its currency isn't traded, or
// the visitor switched it off) and the currency reported.
function listActions(craft, price) {
  const { B } = craft;
  const actions = [];
  const unpriced = new Set();
  const add = action => {
    const bill = billOf(B, action);
    let cost = 0;
    for (const [name, number] of Object.entries(bill)) {
      const each = price(name);
      if (!isFinite(each)) {
        unpriced.add(name);
      }
      cost += each * number;
    }
    if (isFinite(cost)) {
      actions.push({ ...action, bill, cost });
    }
  };
  const anySide = [null, 'p', 's'];
  for (const grade of GRADES) {
    add({ type: 'transmute', grade });
    add({ type: 'augment', grade });
    add({ type: 'regal', grade });
    for (const side of anySide) {
      add({ type: 'exalt', grade, side });
      add({ type: 'exalt', grade, side, double: true });
      add({ type: 'chaos', grade, side });
    }
    add({ type: 'chaos', grade, whittling: true });
  }
  for (const action of catalysedExalts(craft)) {
    add(action);
  }
  for (const { flux, target } of usefulFluxes(B, wantedOf(craft))) {
    add({ type: 'flux', flux, target });
  }
  add({ type: 'alchemy' });
  for (const side of anySide) {
    add({ type: 'annul', side });
  }
  add({ type: 'annul', light: true });
  add({ type: 'fracture' });
  for (const grade of forgeGradesFor(B, craft.ilvl)) {
    for (const takes of marksToForge(craft)) {
      add({ type: 'forge', grade, takes });
    }
  }
  for (const rune of craft.runes) {
    add({ type: 'rune', rune, newSocket: true });
    if (craft.runes.length > 1) {
      add({ type: 'rune', rune, newSocket: false });
    }
  }
  for (const vial of vialsWorthTrying(craft)) {
    for (const takes of marksToForge(craft)) {
      const side = SIDES.includes(takes) ? takes : craft.targets[takes].m.affix;
      if (side === 's') {
        add({ type: 'vial', vial, takes });
      }
    }
  }
  for (const essence of B.essences ?? []) {
    if (!essenceHelps(craft, essence)) {
      continue;
    }
    add({ type: 'essence', essence });
    if (essence.kind === 'replace') {
      add({ type: 'essence', essence, side: 'p' });
      add({ type: 'essence', essence, side: 's' });
    }
  }
  for (const grade of bonesFor(B, craft.ilvl)) {
    for (const side of anySide) {
      for (const lord of lordsWorthTrying(craft)) {
        add({ type: 'desecrate', grade, side, lord, echoes: false });
        add({ type: 'desecrate', grade, side, lord, echoes: true });
      }
    }
  }
  return { actions, unpriced: [...unpriced].sort() };
}

function exaltResults(craft, state, action, pool) {
  const first = addOne(craft, state, pool, action.side);
  if (!action.double) {
    return first;
  }
  const both = [];
  for (const [chance, next] of first) {
    const second = addOne(craft, next, pool, action.side);
    if (second.length === 0) {
      return null; // no room for two: a plain Exalted Orb does the same for less
    }
    for (const [nextChance, last] of second) {
      both.push([chance * nextChance, last]);
    }
  }
  return both;
}

function fractureResults(craft, state) {
  if (state.frac) {
    return null;
  }
  const groups = removableMods(craft, state, null).filter(group => !group.des);
  let total = 0;
  for (const group of groups) {
    total += group.number;
  }
  if (total < FRACTURE_MIN_MODS) {
    return null;
  }
  const results = [];
  for (const group of groups) {
    results.push([group.number / total, withFractured(craft, state, group.mark)]);
  }
  return results;
}

// The mod a Forgemark goes on, or undefined. Only an ordinary mod you don't want: no source says what a mark does to a
// crafted one, and a Desecrated one can't be fractured.
function forgedGroup(craft, state, takes) {
  const groups = removableMods(craft, state, null).filter(group => !group.des && !group.crafted);
  if (SIDES.includes(takes)) {
    return groups.find(group => group.mark > craft.targets.length && group.side === takes);
  }
  return groups.find(group => group.mark === takes + 1 && state.marks[takes] === BLOCKED);
}

// A Forgemark, or a Bloodvial's mark, and its reforge.
function forgeResults(craft, state, action) {
  if (state.frac) {
    return null;
  }
  const group = forgedGroup(craft, state, action.takes);
  if (!group) {
    return null;
  }
  const pool = action.type === 'vial' ? craft.pool(BLOODFORGED, 0, BLOODVIALS_POE2[action.vial].tag) : ordinaryPool(craft, state, floorOf(action));
  const added = addOne(craft, withoutMod(craft, state, group), pool, group.side);
  return added.map(([chance, next, mark]) => [chance, withFractured(craft, next, mark)]);
}

// The same item with the rune in its socket: worth it only while a wanted mod of the family is missing.
function runeResults(craft, state, action) {
  const number = craft.runes.indexOf(action.rune) + 1;
  if (state.rune === number || action.newSocket !== (state.rune === 0)) {
    return null;
  }
  const isMissing = wantedOf(craft).some(({ m }, i) => m.src === action.rune && (state.fresh || state.marks[i] !== PRESENT));
  if (!isMissing) {
    return null;
  }
  return [[1, state.fresh ? { fresh: true, rune: number } : { ...copyState(state), rune: number }]];
}

// A Flux takes one resistance of its source types at random, whether you want that one or not. A wanted mod at just its own
// lowest tier may be too low for the new type: then the result counts as blocking it, the dear side.
function fluxResults(craft, state, action) {
  const target = craft.targets[action.target];
  if (state.marks[action.target] !== ABSENT) {
    return null;
  }
  const sources = [];
  for (let i = 0; i < craft.targets.length; i++) {
    const { m } = craft.targets[i];
    const isSafe = state.frac === i + 1 || state.des === i + 1;
    if (state.marks[i] !== ABSENT && !isSafe && m.src === 'base' && FLUXES[action.flux].from.includes(m.text)) {
      sources.push(i);
    }
  }
  const results = [];
  let helps = false;
  for (const i of sources) {
    const isGood = state.marks[i] === PRESENT && fluxedTier(craft.targets[i].m, target.m, craft.targets[i].minTier) >= target.minTier;
    const next = copyState(state);
    next.marks[i] = ABSENT;
    next.marks[action.target] = isGood ? PRESENT : BLOCKED;
    if (state.crafted === i + 1) {
      next.crafted = action.target + 1;
    }
    if (isUnwanted(craft, state, i + 1) || !isGood) {
      next.lowness = 0;
    }
    helps = helps || isGood;
    results.push([1 / sources.length, next]);
  }
  return helps ? results : null;
}

// The state with an essence's mod on it, as the item's crafted mod. isGood: its numbers are good enough for option.target.
function withEssenceMod(craft, state, option, fractures, isGood) {
  const next = copyState(state);
  const side = option.mod.affix;
  const blocked = craft.targets.findIndex(target => target.m.groups.some(group => option.mod.groups.includes(group)));
  let mark = junkMark(craft, side);
  if (isGood) {
    mark = option.target + 1;
    next.marks[option.target] = PRESENT;
  } else if (blocked >= 0 && craft.targets[blocked].m.affix === side) {
    mark = blocked + 1;
    next.marks[blocked] = BLOCKED;
  } else {
    changeJunk(next, side, 1);
  }
  next.crafted = mark;
  if (!isGood) {
    next.lowness = removableUnwanted(craft, next) === 1 ? lownessOf(craft, option.mod, option.tier) : 0;
  }
  return fractures && !next.frac ? withFractured(craft, next, mark) : next;
}

function essenceResults(craft, state, action) {
  if (state.crafted) {
    return null;
  }
  // An option whose mod group is on the item can't come up.
  const options = [];
  for (const option of action.essence.options) {
    const mod = craft.B.byId.get(option[0]);
    const isInTheWay = (target, i) => state.marks[i] !== ABSENT && target.m.groups.some(group => mod.groups.includes(group));
    if (!craft.targets.some(isInTheWay)) {
      options.push({ mod, tier: option[1], ...targetOfOption(craft, option) });
    }
  }
  if (!options.some(option => option.target >= 0)) {
    return null;
  }
  const results = [];
  for (const option of options) {
    const side = option.mod.affix;
    let before = [[1, state]];
    if (action.essence.kind === 'replace') {
      const isFull = countOn(craft, state, side) >= craft.limits.rare[side];
      if (isFull && action.side && action.side !== side) {
        return null;
      }
      before = removeOne(craft, state, { side: action.side ?? (isFull ? side : null) });
      if (before.length === 0) {
        return null;
      }
    }
    for (const [chance, next] of before) {
      for (const [share, isGood] of [[option.goodShare, true], [1 - option.goodShare, false]]) {
        if (share > 0) {
          results.push([chance * share / options.length, withEssenceMod(craft, next, option, action.essence.fractures, isGood)]);
        }
      }
    }
  }
  return results;
}

// A bone's results are reveal nodes, { reveal: { state, side, shown, action, canReroll } }: the player picks there.
function desecrateResults(craft, state, action) {
  if (state.des) {
    return null;
  }
  let before = [[1, state]];
  const isFull = !sideHasRoom(craft, state, 'p') && !sideHasRoom(craft, state, 's');
  if (action.side ? !sideHasRoom(craft, state, action.side) : isFull) {
    before = removeOne(craft, state, { side: action.side });
  }
  const results = [];
  let helps = false;
  for (const [chance, next] of before) {
    const sides = SIDES.filter(side => (!action.side || side === action.side) && sideHasRoom(craft, next, side));
    for (const side of sides) {
      for (const [shown, setChance] of revealChances(craft, next, side, action)) {
        if (wantedShown(craft, shown) !== 0) {
          helps = true;
        }
        const reveal = { state: next, side, shown, action, canReroll: Boolean(action.echoes) };
        results.push([chance * setChance / sides.length, { reveal }]);
      }
    }
  }
  return helps ? results : null;
}

// Every result of an action from a magic or rare state: [[chance, state], ...], or null when it can't be used there.
function resultsOf(craft, state, action) {
  if (action.type === 'rune') {
    return runeResults(craft, state, action);
  }
  if (!state.rare) {
    switch (action.type) {
      case 'augment':
        return addOne(craft, state, ordinaryPool(craft, state, floorOf(action)), null);
      case 'regal':
        return addOne(craft, { ...state, rare: true }, ordinaryPool(craft, state, floorOf(action)), null);
      case 'annul':
        return action.side || action.light ? null : removeOne(craft, state);
      case 'flux':
        return fluxResults(craft, state, action);
      case 'essence':
        return action.essence.kind === 'upgrade' ? essenceResults(craft, { ...state, rare: true }, action) : null;
      default:
        return null;
    }
  }
  switch (action.type) {
    case 'exalt':
      if (action.catalyst) {
        const boost = { tag: CATALYSTS[action.catalyst], factor: catalysingFactor(action.quality) };
        return canCatalyse(craft, state, action) ? exaltResults(craft, state, action, ordinaryPool(craft, state, floorOf(action), boost)) : null;
      }
      return exaltResults(craft, state, action, ordinaryPool(craft, state, floorOf(action)));
    case 'chaos': {
      const removed = removeOne(craft, state, { side: action.side, whittling: action.whittling });
      return chain(removed, next => addOne(craft, next, ordinaryPool(craft, state, floorOf(action)), null));
    }
    case 'annul':
      return removeOne(craft, state, { side: action.side, light: action.light });
    case 'fracture':
      return fractureResults(craft, state);
    case 'forge':
    case 'vial':
      return forgeResults(craft, state, action);
    case 'flux':
      return fluxResults(craft, state, action);
    case 'essence':
      return action.essence.kind === 'replace' ? essenceResults(craft, state, action) : null;
    case 'desecrate':
      return desecrateResults(craft, state, action);
    default:
      return null;
  }
}

// What a fresh normal base can become.
function resultsFromFresh(craft, state, action) {
  if (action.type === 'rune') {
    return runeResults(craft, state, action);
  }
  if (action.type === 'transmute') {
    return addOne(craft, emptyState(craft.targets.length, false, state.rune), ordinaryPool(craft, state, floorOf(action)), null);
  }
  if (action.type !== 'alchemy') {
    return null;
  }
  const pool = ordinaryPool(craft, state, 0);
  let results = [[1, emptyState(craft.targets.length, true, state.rune)]];
  for (let i = 0; i < ALCHEMY_MODS; i++) {
    results = mergeResults(craft, chain(results, next => addOne(craft, next, pool, null)));
  }
  return results;
}

// The moves of a reveal node, which cost nothing: keep the wanted mod i (PICK_FIRST - i), keep some other option, or
// use the rerolled options.
const REROLL = -2, PICK_JUNK = -3, PICK_FIRST = -4;

// Of the options nobody wants, the one with the lowest level: Whittling takes it most easily.
function withJunkRevealed(craft, reveal) {
  const junk = copyState(reveal.state);
  changeJunk(junk, reveal.side, 1);
  junk.des = junkMark(craft, reveal.side);
  junk.lowness = lownessShown(craft, reveal.shown);
  return junk;
}

function revealChoices(craft, reveal) {
  const choices = [];
  for (let i = 0; i < craft.wantedCount; i++) {
    if (reveal.shown & (1 << i)) {
      const next = copyState(reveal.state);
      next.marks[i] = PRESENT;
      next.des = i + 1;
      choices.push([PICK_FIRST - i, [[1, next]]]);
    }
  }
  choices.push([PICK_JUNK, [[1, withJunkRevealed(craft, reveal)]]]);
  if (reveal.canReroll) {
    const again = [];
    for (const [shown, chance] of revealChances(craft, reveal.state, reveal.side, reveal.action)) {
      again.push([chance, { reveal: { ...reveal, shown, canReroll: false } }]);
    }
    choices.push([REROLL, again]);
  }
  return choices;
}

// ---------- the graph ----------
// Every state the craft can reach from the roots, with every move and where it leads, in flat lists: node n's moves
// are firstMove[n] to firstMove[n + 1], move m's results firstResult[m] to firstResult[m + 1].
function buildGraph(craft, actions, roots) {
  const states = [], firstMove = [], moveAction = [], moveCost = [], firstResult = [], resultNode = [], resultChance = [];
  const nodeByKey = new Map();
  const bonesThatReroll = new Map();

  const keyOf = state => {
    if (state.fresh) {
      return freshKey(state);
    }
    if (!state.reveal) {
      return stateKey(craft, state);
    }
    // Which bone it was only matters while the options can still be rerolled.
    const { reveal } = state;
    let bone = 0;
    if (reveal.canReroll) {
      const name = `${reveal.action.grade}|${reveal.action.lord ?? ''}`;
      if (!bonesThatReroll.has(name)) {
        bonesThatReroll.set(name, bonesThatReroll.size + 1);
      }
      bone = bonesThatReroll.get(name);
    }
    return `${stateKey(craft, reveal.state)}|${reveal.side}|${reveal.shown}|${bone}`;
  };
  const nodeOf = state => {
    const key = keyOf(state);
    let node = nodeByKey.get(key);
    if (node === undefined) {
      node = states.length;
      if (node >= MAX_STATES) {
        throw new TooManyStates('This craft can go too many ways to plan: pick fewer mods.');
      }
      nodeByKey.set(key, node);
      states.push(state);
    }
    return node;
  };
  const addMove = (actionIndex, cost, results) => {
    const merged = new Map();
    for (const [chance, state] of results) {
      const node = nodeOf(state);
      merged.set(node, (merged.get(node) ?? 0) + chance);
    }
    moveAction.push(actionIndex);
    moveCost.push(cost);
    firstResult.push(resultNode.length);
    for (const [node, chance] of merged) {
      resultNode.push(node);
      resultChance.push(chance);
    }
  };

  const rootNodes = roots.map(nodeOf);
  // (states grows while this runs: every new state gets its turn.)
  for (let node = 0; node < states.length; node++) {
    firstMove.push(moveAction.length);
    const state = states[node];
    if (state.reveal) {
      for (const [choice, results] of revealChoices(craft, state.reveal)) {
        addMove(choice, 0, results);
      }
      continue;
    }
    if (!state.fresh && isFinished(craft, state)) {
      continue;
    }
    for (let a = 0; a < actions.length; a++) {
      const results = state.fresh ? resultsFromFresh(craft, state, actions[a]) : resultsOf(craft, state, actions[a]);
      if (results && results.length > 0) {
        addMove(a, actions[a].cost, results);
      }
    }
  }
  firstMove.push(moveAction.length);
  firstResult.push(resultNode.length);
  return {
    states, rootNodes, nodeByKey,
    firstMove: Int32Array.from(firstMove), moveAction: Int32Array.from(moveAction), moveCost: Float64Array.from(moveCost),
    firstResult: Int32Array.from(firstResult), resultNode: Int32Array.from(resultNode), resultChance: Float64Array.from(resultChance),
    goal: Uint8Array.from(states, state => (!state.reveal && !state.fresh && isFinished(craft, state) ? 1 : 0)),
  };
}

// ---------- solving ----------
// The cheapest strategy using only the allowed actions, started at `root` for `startCost` each time.
// { cost (a whole craft), values (per state), policy (per state: a move, or START_AGAIN), basesUsed (on average) }, or
// null when no way exists.
//
// It is solved without the repairs first (nothing removes a mod, so the craft never loops and settles in a few sweeps),
// and with them from that strategy on. Starting with the repairs straight away gives the same answer but takes up to a
// hundred times as long: while a fresh start looks far too dear, every bad item is repaired for thousands of moves.
function solve(graph, isAllowed, isRepair, root, startCost) {
  const withoutRepairs = actionIndex => isAllowed(actionIndex) && !isRepair(actionIndex);
  let policy = firstPolicy(graph, withoutRepairs, root, startCost);
  if (policy !== null) {
    improveUntilBest(graph, withoutRepairs, policy, root, startCost);
  } else {
    policy = firstPolicy(graph, isAllowed, root, startCost);
  }
  if (policy === null) {
    return null;
  }
  return improveUntilBest(graph, isAllowed, policy, root, startCost);
}

// Policy iteration: changes `policy` in place until no state has a cheaper move. The first rounds measure each strategy only
// roughly: most of their time would go into digits the next change throws away. The answer comes from exact rounds.
const ROUGH = 1e-4, EXACT = 1e-11;
const MOST_ROUGH_ROUNDS = 40;

function improveUntilBest(graph, isAllowed, policy, root, startCost) {
  const size = graph.states.length;
  const spend = new Float64Array(size);
  const finish = new Float64Array(size);
  const values = new Float64Array(size);
  let restart = Infinity;
  let precision = ROUGH;
  for (let round = 0; round < 200; round++) {
    evaluate(graph, policy, spend, finish, null, precision);
    restart = (startCost + spend[root]) / finish[root];
    for (let node = 0; node < size; node++) {
      values[node] = spend[node] + (1 - finish[node]) * restart;
    }
    const changed = improve(graph, isAllowed, policy, values, restart, root);
    if (!changed && precision === EXACT) {
      break;
    }
    if (!changed || round === MOST_ROUGH_ROUNDS) {
      precision = EXACT;
    }
  }
  return { cost: restart, values, policy, basesUsed: 1 / finish[root] };
}

// A good strategy to improve from, or null when no way exists. "Follow the shortest way to the finished item and start
// again on any miss" gives an upper bound of the craft's cost. A few sweeps lower every state's value from it, the moves
// those values favour make the next strategy, and what that one really costs is the next bound, until it stops falling.
// Returns the cheapest strategy measured on the way, so it always finishes.
const SWEEPS_PER_BOUND = 8;
const MOST_BOUNDS = 60;

function firstPolicy(graph, isAllowed, root, startCost) {
  const size = graph.states.length;
  const { distance, move: shortest } = distanceToFinish(graph, isAllowed);
  if (distance[root] < 0) {
    return null;
  }
  const way = shortestWay(graph, distance, shortest, root, startCost);
  let bound = way.cost;
  let best = way.policy;
  const values = new Float64Array(size).fill(bound);
  const order = [];
  for (let node = 0; node < size; node++) {
    if (graph.goal[node]) {
      values[node] = 0;
    } else if (distance[node] >= 0) {
      order.push(node);
    }
  }
  order.sort((a, b) => distance[a] - distance[b]);
  const spend = new Float64Array(size);
  const finish = new Float64Array(size);
  for (let round = 0; round < MOST_BOUNDS; round++) {
    for (let sweep = 0; sweep < SWEEPS_PER_BOUND; sweep++) {
      for (const node of order) {
        values[node] = Math.min(values[node], cheapestMove(graph, isAllowed, values, node).value);
      }
    }
    const policy = policyOfValues(graph, isAllowed, values, order, bound, root);
    evaluate(graph, policy, spend, finish, statesVisited(graph, policy, root));
    const cost = (startCost + spend[root]) / finish[root];
    const isMuchBetter = cost < bound * 0.99;
    if (cost < bound) {
      bound = cost;
      best = policy;
    }
    if (!isMuchBetter) {
      break;
    }
    for (const node of order) {
      values[node] = Math.min(values[node], bound);
    }
  }
  return best;
}

// The strategy these values favour: in every state the cheapest move, or a fresh start where that costs no more.
function policyOfValues(graph, isAllowed, values, order, restart, root) {
  const policy = new Int32Array(values.length).fill(START_AGAIN);
  for (const node of order) {
    const { move, value } = cheapestMove(graph, isAllowed, values, node);
    if (value < restart || node === root) {
      policy[node] = move;
    }
  }
  return policy;
}

// The states a strategy can come to from `root`, as flags.
function statesVisited(graph, policy, root) {
  const visited = new Uint8Array(policy.length);
  const queue = [root];
  visited[root] = 1;
  for (let i = 0; i < queue.length; i++) {
    const move = policy[queue[i]];
    if (move === START_AGAIN) {
      continue;
    }
    for (let r = graph.firstResult[move]; r < graph.firstResult[move + 1]; r++) {
      const next = graph.resultNode[r];
      if (!visited[next]) {
        visited[next] = 1;
        queue.push(next);
      }
    }
  }
  return visited;
}

// For every state the fewest moves that could finish it (-1: none can) and the first of them.
function distanceToFinish(graph, isAllowed) {
  const size = graph.states.length;
  const distance = Int32Array.from(graph.goal, isGoal => (isGoal ? 0 : -1));
  const shortest = new Int32Array(size).fill(START_AGAIN);
  let found = [];
  let moves = 0;
  do {
    moves++;
    found = [];
    for (let node = 0; node < size; node++) {
      if (distance[node] >= 0) {
        continue;
      }
      const move = moveTowards(graph, isAllowed, node, distance);
      if (move >= 0) {
        shortest[node] = move;
        found.push(node);
      }
    }
    // Counted from the next pass on, so that each move leads strictly closer.
    for (const node of found) {
      distance[node] = moves;
    }
  } while (found.length > 0);
  return { distance, move: shortest };
}

function moveTowards(graph, isAllowed, node, distance) {
  for (let move = graph.firstMove[node]; move < graph.firstMove[node + 1]; move++) {
    if (!isAllowed(graph.moveAction[move])) {
      continue;
    }
    for (let r = graph.firstResult[move]; r < graph.firstResult[move + 1]; r++) {
      if (distance[graph.resultNode[r]] >= 0) {
        return move;
      }
    }
  }
  return -1;
}

// The strategy that follows the shortest way and starts again whenever a result leaves it: { policy, cost }.
function shortestWay(graph, distance, shortest, root, startCost) {
  const policy = new Int32Array(distance.length).fill(START_AGAIN);
  let spend = startCost;
  let chanceHere = 1;
  let node = root;
  while (!graph.goal[node]) {
    const move = shortest[node];
    policy[node] = move;
    spend += chanceHere * graph.moveCost[move];
    let next = -1;
    let nextChance = 0;
    for (let r = graph.firstResult[move]; r < graph.firstResult[move + 1]; r++) {
      const result = graph.resultNode[r];
      const isCloser = distance[result] >= 0 && distance[result] < distance[node];
      if (isCloser && graph.resultChance[r] > nextChance) {
        next = result;
        nextChance = graph.resultChance[r];
      }
    }
    chanceHere *= nextChance;
    node = next;
  }
  return { policy, cost: spend / chanceHere };
}

// A state's cheapest allowed move at these values: { move (START_AGAIN when it has none), value }.
function cheapestMove(graph, isAllowed, values, node) {
  let best = Infinity;
  let bestMove = START_AGAIN;
  for (let move = graph.firstMove[node]; move < graph.firstMove[node + 1]; move++) {
    if (!isAllowed(graph.moveAction[move])) {
      continue;
    }
    let value = graph.moveCost[move];
    for (let r = graph.firstResult[move]; r < graph.firstResult[move + 1] && value < best; r++) {
      value += graph.resultChance[r] * values[graph.resultNode[r]];
    }
    if (value < best) {
      best = value;
      bestMove = move;
    }
  }
  return { move: bestMove, value: best };
}

const MOST_SWEEPS = 100000;

// The expected cost until the craft finishes or starts again, and the chance that it finishes, for every state under
// the strategy: sweeps that use each new number at once, states nearest the finish first. only: flags of the states to
// work out (all by default); precision: the relative change at which the sweeps stop.
function evaluate(graph, policy, spend, finish, only = null, precision = EXACT) {
  let order = orderFromFinish(graph, policy);
  if (only) {
    order = order.filter(node => only[node]);
  }
  for (let node = 0; node < policy.length; node++) {
    if (policy[node] === START_AGAIN) {
      spend[node] = 0;
      finish[node] = graph.goal[node];
    }
  }
  for (let sweep = 0; sweep < MOST_SWEEPS; sweep++) {
    let change = 0;
    for (const node of order) {
      const move = policy[node];
      let newSpend = graph.moveCost[move];
      let newFinish = 0;
      let stay = 0;
      for (let r = graph.firstResult[move]; r < graph.firstResult[move + 1]; r++) {
        const next = graph.resultNode[r];
        const chance = graph.resultChance[r];
        if (next === node) {
          stay += chance;
        } else {
          newSpend += chance * spend[next];
          newFinish += chance * finish[next];
        }
      }
      newSpend /= 1 - stay;
      newFinish /= 1 - stay;
      change = Math.max(change, Math.abs(newSpend - spend[node]) / (newSpend || 1), Math.abs(newFinish - finish[node]) / (newFinish || 1));
      spend[node] = newSpend;
      finish[node] = newFinish;
    }
    if (change < precision) {
      return;
    }
  }
}

// The states that make a move, those that can finish in the fewest moves first.
function orderFromFinish(graph, policy) {
  const size = policy.length;
  const leadsHere = new Map();
  for (let node = 0; node < size; node++) {
    const move = policy[node];
    if (move === START_AGAIN) {
      continue;
    }
    for (let r = graph.firstResult[move]; r < graph.firstResult[move + 1]; r++) {
      const next = graph.resultNode[r];
      if (!leadsHere.has(next)) {
        leadsHere.set(next, []);
      }
      leadsHere.get(next).push(node);
    }
  }
  const seen = Uint8Array.from(graph.goal);
  const queue = [];
  const order = [];
  for (let node = 0; node < size; node++) {
    if (seen[node]) {
      queue.push(node);
    }
  }
  for (let i = 0; i < queue.length; i++) {
    for (const node of leadsHere.get(queue[i]) ?? []) {
      if (!seen[node]) {
        seen[node] = 1;
        queue.push(node);
        order.push(node);
      }
    }
  }
  // A state that can only lead to a fresh start still costs what it spends first.
  for (let node = 0; node < size; node++) {
    if (!seen[node] && policy[node] !== START_AGAIN) {
      order.push(node);
    }
  }
  return Int32Array.from(order);
}

// Switches every state to its cheapest choice; false when none changed.
function improve(graph, isAllowed, policy, values, restart, root) {
  let changed = false;
  for (let node = 0; node < policy.length; node++) {
    if (graph.goal[node]) {
      continue;
    }
    let { move, value } = cheapestMove(graph, isAllowed, values, node);
    if (node !== root && value >= restart) {
      move = START_AGAIN;
      value = restart;
    }
    if (move !== policy[node] && value < values[node] * (1 - 1e-9) - 1e-12) {
      policy[node] = move;
      changed = true;
    }
  }
  return changed;
}

// ---------- a craft's setup ----------
// How many different levels an unwanted mod's is compared with: each multiplies the states, so six mods get fewer.
const MOST_LEVELS = 3;
const FEWER_LEVELS = 2;

// The same levels with at most `most` different ones: the two closest become the lower one until few enough are left. A
// lower level errs on the safe side: an unwanted mod below it is below the real one too.
function mergedLevels(wantedLevels, most) {
  const levels = wantedLevels.slice();
  for (;;) {
    const different = [...new Set(levels)].sort((a, b) => a - b);
    if (different.length <= most) {
      return levels;
    }
    let closest = 1;
    for (let i = 2; i < different.length; i++) {
      if (different[i] - different[i - 1] < different[closest] - different[closest - 1]) {
        closest = i;
      }
    }
    levels.forEach((level, i) => {
      if (level === different[closest]) {
        levels[i] = different[closest - 1];
      }
    });
  }
}

// extraTargets: the resistances a Flux could turn into a wanted one (resistancesToFlux).
function setUpCraft(B, spec, extraTargets) {
  const wantedLevels = mergedLevels(spec.targets.map(target => lowestWantedLevel(B, target)), spec.targets.length > 5 ? FEWER_LEVELS : MOST_LEVELS);
  const levels = [...new Set(wantedLevels)];
  const craft = {
    B, ilvl: spec.ilvl, targets: [...spec.targets, ...extraTargets], wantedCount: spec.targets.length,
    // The levels an unwanted mod is compared with, and how low it must be to go before each wanted mod.
    levels, lownessNeeded: wantedLevels.map(wantedLevel => levels.filter(level => level >= wantedLevel).length),
    limits: { magic: affixLimits(B, 'magic'), rare: affixLimits(B, 'rare') },
    slots: { magic: slotsOf(B, 'magic'), rare: slotsOf(B, 'rare') },
    // The families of the wanted mods that need a rune.
    runes: Object.keys(RUNE_MODIFIERS_POE2).filter(family => spec.targets.some(target => target.m.src === family)),
    pools: new Map(), revealCache: new Map(),
  };
  craft.pool = (source, minimumLevel, tag = null, boost = null, runeFamily = null) => {
    const key = `${source}|${minimumLevel}|${tag ?? ''}|${boost ? `${boost.tag} ${boost.factor}` : ''}|${runeFamily ?? ''}`;
    if (!craft.pools.has(key)) {
      craft.pools.set(key, measurePool(craft, source, minimumLevel, tag, boost, runeFamily));
    }
    return craft.pools.get(key);
  };
  return craft;
}

// Why these mods can't be on one item, or null.
export function problemWith(B, spec) {
  const { targets, ilvl } = spec;
  if (targets.length === 0) {
    return 'Pick at least one mod.';
  }
  for (const side of SIDES) {
    const number = targets.filter(target => target.m.affix === side).length;
    if (number > B.max[side]) {
      return `This base holds ${B.max[side]} ${SIDE_WORD[side]}${B.max[side] === 1 ? '' : 'es'}, and ${number} are picked.`;
    }
  }
  for (let i = 0; i < targets.length; i++) {
    const { m, minTier } = targets[i];
    if (m.tiers[minTier].ilvl > ilvl) {
      return `"${modText(m, minTier)}" needs item level ${m.tiers[minTier].ilvl}.`;
    }
    for (let j = 0; j < i; j++) {
      if (targets[j].m.groups.some(group => m.groups.includes(group))) {
        return `"${targets[j].m.text}" and "${m.text}" share a mod group: an item has only one of them.`;
      }
    }
  }
  if (targets.filter(target => target.m.src === 'desecrated').length > 1) {
    return 'Only one Desecrated mod fits on an item.';
  }
  if (targets.filter(target => target.m.src === 'essence').length > 1) {
    return 'Only one crafted mod (from an essence or alloy) fits on an item, and more than one of these mods comes only from those.';
  }
  if (targets.filter(target => target.m.src === BLOODFORGED).length > 1) {
    return 'Only one Bloodforged mod fits on an item: a Bloodvial fractures it, and an item has one fractured mod.';
  }
  return null;
}

// ---------- the plans ----------
// The strategies offered. Best mix may use everything; each other one leaves something out.
const STRATEGIES = [
  { key: 'mix', name: 'Best mix', allows: () => true },
  { key: 'essence', name: 'Essence start', needsEssence: true, allows: action => action.type !== 'regal' && action.type !== 'alchemy' },
  { key: 'regal', name: 'Transmute, Augment, Regal', allows: action => action.type !== 'alchemy' && !(action.type === 'essence' && action.essence.kind === 'upgrade') },
  { key: 'alchemy', name: 'Alchemy start', allows: action => action.type !== 'transmute' },
  { key: 'nobones', name: 'Without bones', allows: action => action.type !== 'desecrate' },
  { key: 'nofracture', name: 'Without a Fracturing Orb', allows: action => action.type !== 'fracture' },
  { key: 'noforge', name: 'Without Forgemarks', allows: action => action.type !== 'forge' },
  { key: 'nowhittling', name: 'Without Omen of Whittling', allows: action => !action.whittling },
  { key: 'nofluxes', name: 'Without Fluxes', allows: action => action.type !== 'flux' },
  { key: 'nocatalysts', name: 'Without catalysts', allows: action => !action.catalyst },
  { key: 'noomens', name: 'Without omens', allows: action => !usesOmen(action) },
  { key: 'simple', name: 'Cheap orbs only', allows: isCheapAction },
];

// No omens, no Perfect or Ancient currency, no repairs, no Fracturing Orb and no Forgemarks: a miss means a new base.
function isCheapAction(action) {
  return !usesOmen(action) && !REPAIRS.has(action.type) && action.type !== 'fracture' && action.type !== 'forge' && action.grade !== 'Perfect' && action.grade !== 'Ancient';
}

// Items worth looking for instead of a plain base: a magic one with a wanted mod (or one on each side), and a rare
// one with a wanted mod fractured and three junk mods, as a Fracturing Orb leaves it.
function purchasableStarts(craft) {
  const starts = [];
  const targets = wantedOf(craft);
  for (let i = 0; i < targets.length; i++) {
    if (targets[i].m.src !== 'base' || craft.limits.magic[targets[i].m.affix] < 1) {
      continue;
    }
    const magic = emptyState(craft.targets.length, false);
    magic.marks[i] = PRESENT;
    starts.push({ kind: 'magic', mods: [i], fractured: null, state: magic });
    for (let j = i + 1; j < targets.length; j++) {
      if (targets[j].m.src !== 'base' || !sideHasRoom(craft, magic, targets[j].m.affix)) {
        continue;
      }
      const both = copyState(magic);
      both.marks[j] = PRESENT;
      starts.push({ kind: 'magic', mods: [i, j], fractured: null, state: both });
    }
  }
  // (An item with a fractured mod can't take a Bloodvial.)
  const wantsBloodforged = targets.some(target => target.m.src === BLOODFORGED);
  for (let i = 0; i < targets.length; i++) {
    if (targets[i].m.src === 'base' && !wantsBloodforged) {
      starts.push({ kind: 'fractured', mods: [i], fractured: i, state: fracturedStart(craft, i) });
    }
  }
  return starts;
}

function fracturedStart(craft, target) {
  const rare = emptyState(craft.targets.length, true);
  rare.marks[target] = PRESENT;
  rare.frac = target + 1;
  for (let n = 1; n < FRACTURE_MIN_MODS; n++) {
    // The junk mods spread over the sides, the emptier one first.
    const prefixes = countOn(craft, rare, 'p');
    const suffixes = countOn(craft, rare, 's');
    let side = prefixes <= suffixes ? 'p' : 's';
    if (!sideHasRoom(craft, rare, side)) {
      side = side === 'p' ? 's' : 'p';
    }
    if (sideHasRoom(craft, rare, side)) {
      changeJunk(rare, side, 1);
    }
  }
  return rare;
}

// What each of those items saves against a fresh base: the most it is worth paying.
function pricedStarts(context, solution) {
  const { craft, graph, purchases } = context;
  const rows = [];
  for (let i = 0; i < purchases.length; i++) {
    const left = solution.values[graph.rootNodes[i + 1]];
    rows.push({
      kind: purchases[i].kind, fractured: purchases[i].fractured, left, worth: solution.cost - left,
      mods: purchases[i].mods.map(target => wantedText(craft, target)),
    });
  }
  rows.sort((a, b) => b.worth - a.worth);
  return rows;
}

// The craft's graph, solved for the best mix of moves: { craft, actions, unpriced, graph, purchases, startNumber, root,
// startCost, isRepair, best (that solution, or null) }. When the resistances to transform make it too big they are left out;
// a Flux then only changes wanted ones.
function graphOf(B, spec, price) {
  const extraTargets = resistancesToFlux(B, spec.targets, price);
  try {
    return graphWith(B, spec, price, extraTargets);
  } catch (error) {
    if (!(error instanceof TooManyStates) || extraTargets.length === 0) {
      throw error;
    }
    return graphWith(B, spec, price, []);
  }
}

function graphWith(B, spec, price, extraTargets) {
  const craft = setUpCraft(B, spec, extraTargets);
  const { actions, unpriced } = listActions(craft, price);
  const purchases = purchasableStarts(craft);
  const graph = buildGraph(craft, actions, [{ fresh: true, rune: 0 }, ...purchases.map(start => start.state)]);
  let startNumber = 0;
  if (spec.start) {
    startNumber = purchases.findIndex(start => start.fractured === spec.start.target) + 1;
  }
  const root = graph.rootNodes[startNumber];
  const startCost = startNumber > 0 ? spec.start.price : price(basePriceName(B));
  // (Fluxes can loop as repairs do.)
  const isRepair = actionIndex => actionIndex >= 0 && (REPAIRS.has(actions[actionIndex].type) || actions[actionIndex].type === 'flux');
  const best = solve(graph, () => true, isRepair, root, startCost);
  return { craft, actions, unpriced, graph, purchases, startNumber, root, startCost, isRepair, best };
}

// Whether the best mix already does without everything this strategy leaves out: then its answer is the same.
function usesOnly({ graph, actions, best, root }, strategy) {
  const visited = statesVisited(graph, best.policy, root);
  for (let node = 0; node < visited.length; node++) {
    const move = best.policy[node];
    if (!visited[node] || move === START_AGAIN) {
      continue;
    }
    const actionIndex = graph.moveAction[move];
    if (actionIndex >= 0 && !strategy.allows(actions[actionIndex])) {
      return false;
    }
  }
  return true;
}

// Plans every strategy. price(name) -> number, NaN when it can't be had.
//   spec: { ilvl, targets: [{ m, minTier }], start: null, or { target, price }: a bought item with that mod fractured,
//     only: the keys of the strategies to plan (all by default) }
// Returns { error }, or { plans (cheapest first), starts, unpriced, states }.
export function planCraft(B, spec, price, onProgress = () => {}, onPlan = () => {}) {
  const error = problemWith(B, spec);
  if (error) {
    return { error };
  }
  onProgress('listing what the item can become');
  const context = graphOf(B, spec, price);
  const { actions, unpriced, graph, startNumber, isRepair } = context;
  const hasUpgradeEssence = actions.some(action => action.type === 'essence' && action.essence.kind === 'upgrade');
  const plans = [];
  for (const strategy of STRATEGIES) {
    const isLeftOut = spec.only && !spec.only.includes(strategy.key);
    if (isLeftOut || (strategy.needsEssence && !hasUpgradeEssence)) {
      continue;
    }
    const mix = plans.find(plan => plan.key === 'mix' && plan.ok);
    if (mix && usesOnly(context, strategy)) {
      mix.alsoCalled.push(strategy.name);
      continue;
    }
    onProgress(strategy.name);
    const allowed = actions.map(strategy.allows);
    const isAllowed = actionIndex => actionIndex < 0 || allowed[actionIndex];
    const solution = strategy.key === 'mix' ? context.best : solve(graph, isAllowed, isRepair, context.root, context.startCost);
    if (!solution) {
      plans.push({ key: strategy.key, name: strategy.name, ok: false, why: 'these moves can\'t reach every mod' });
      continue;
    }
    const same = plans.find(plan => plan.ok && Math.abs(plan.cost / solution.cost - 1) < 1e-6);
    if (same) {
      same.alsoCalled.push(strategy.name);
      continue;
    }
    const plan = describePlan(context, strategy, solution);
    plans.push(plan);
    onPlan(plan);
  }
  plans.sort(cheapestFirst);
  const starts = context.best !== null && startNumber === 0 ? pricedStarts(context, context.best) : [];
  return { plans, starts, unpriced, states: graph.states.length };
}

// The same mods on every base item of the type whose implicits change the affix limits, next to the plain base: what
// each costs, and the price up to which the special base is the better buy.
//   variants: [B, ...], the plain base first
export function compareBases(variants, spec, price, onProgress = () => {}) {
  const rows = [];
  for (const B of variants) {
    onProgress(B.item ?? B.name);
    const limits = affixLimits(B, 'rare');
    const row = { item: B.item ?? null, name: B.item ?? `Any other ${B.name.toLowerCase()}`, prefixes: limits.p, suffixes: limits.s };
    const targets = spec.targets.map(target => ({ m: B.byId.get(target.m.id), minTier: target.minTier }));
    const planned = planCraft(B, { ilvl: spec.ilvl, targets, start: null, only: ['mix'] }, price);
    const best = planned.error ? null : planned.plans[0];
    if (best === null || !best.ok) {
      rows.push({ ...row, ok: false, why: planned.error ?? best.why });
      continue;
    }
    rows.push({ ...row, ok: true, cost: best.cost, basesUsed: best.basesUsed, basePrice: price(basePriceName(B)) });
  }
  const plain = rows[0];
  for (const row of rows.slice(1)) {
    if (row.ok && plain.ok) {
      // At this price per base the same strategy costs as much as on the plain base. (With a dearer base a better one
      // starts again less often, so the true limit is a little higher.)
      row.worthPerBase = row.basePrice + (plain.cost - row.cost) / row.basesUsed;
    }
  }
  return rows;
}

function cheapestFirst(a, b) {
  if (a.ok !== b.ok) {
    return a.ok ? -1 : 1;
  }
  return a.ok ? a.cost - b.cost : 0;
}

// ---------- a plan in words ----------
// Where a move leads once the reveal choices are made: [[chance, node], ...].
function settledResults(graph, policy, move) {
  const settled = new Map();
  const follow = (fromMove, chance) => {
    for (let r = graph.firstResult[fromMove]; r < graph.firstResult[fromMove + 1]; r++) {
      const node = graph.resultNode[r];
      const nodeChance = chance * graph.resultChance[r];
      if (graph.states[node].reveal && policy[node] !== START_AGAIN) {
        follow(policy[node], nodeChance);
      } else {
        settled.set(node, (settled.get(node) ?? 0) + nodeChance);
      }
    }
  };
  follow(move, 1);
  return [...settled].map(([node, chance]) => [chance, node]);
}

function describePlan(context, strategy, solution) {
  const path = likeliestPath(context.graph, solution, context.root);
  const steps = [];
  for (let i = 0; i < path.length; i++) {
    steps.push(describeStep(context, solution, path, i));
  }
  const isAllowed = actionIndex => strategy.allows(context.actions[actionIndex]);
  const simulated = simulateStrategy(context, solution, isAllowed);
  return { key: strategy.key, name: strategy.name, ok: true, cost: solution.cost, basesUsed: solution.basesUsed, steps, alsoCalled: [], ...simulated };
}

// A result worth going on with: finished, or a state the strategy doesn't throw away.
function isKept(graph, solution, node) {
  return graph.goal[node] === 1 || solution.policy[node] !== START_AGAIN;
}

// The steps shown: from each state the likeliest result that brings the item nearer, until it is finished.
function likeliestPath(graph, solution, root) {
  const path = [];
  const seen = new Set();
  let node = root;
  while (node >= 0 && !graph.goal[node] && solution.policy[node] !== START_AGAIN) {
    seen.add(node);
    const move = solution.policy[node];
    const results = settledResults(graph, solution.policy, move);
    let next = -1;
    let nextChance = 0;
    for (const [chance, result] of results) {
      const isNearer = solution.values[result] < solution.values[node] && isKept(graph, solution, result);
      if (isNearer && chance > nextChance && !seen.has(result)) {
        next = result;
        nextChance = chance;
      }
    }
    path.push({ node, move, results, next });
    node = next;
  }
  return path;
}

const RESULTS_SHOWN = 12;

function describeStep(context, solution, path, index) {
  const { craft, graph, actions, startCost } = context;
  const { node, move, results, next } = path[index];
  const action = actions[graph.moveAction[move]];
  const state = graph.states[node];
  const bill = { ...action.bill };
  let text = actionText(craft, action, state);
  if (index === 0) {
    if (context.startNumber === 0) {
      bill[basePriceName(craft.B)] = 1;
    }
    text = `${startText(context)} ${text}`;
  }
  const keep = results.filter(([, result]) => isKept(graph, solution, result) && solution.values[result] < solution.values[node]);
  keep.sort((a, b) => b[0] - a[0]);
  let resultsRest = 0;
  for (const [chance] of keep.slice(RESULTS_SHOWN)) {
    resultsRest += chance;
  }
  let shownResults = null;
  if (keep.length > 1) {
    shownResults = keep.slice(0, RESULTS_SHOWN).map(([chance, result]) => ({
      p: chance, done: graph.goal[result] === 1,
      text: stateText(craft, graph.states[result]), ex: exampleOf(craft, graph.states[result]),
    }));
  }
  const { flow, chance } = flowOf(context, solution, path, index);
  return {
    text, bill, cost: action.cost + (index === 0 ? startCost : 0), p: chance, flow,
    spent: solution.cost - solution.values[node], fromHere: solution.values[node],
    exFrom: state.fresh ? null : exampleOf(craft, state),
    ex: next >= 0 && !graph.states[next].fresh ? exampleOf(craft, graph.states[next]) : null,
    results: shownResults, resultsRest,
  };
}

function startText(context) {
  const { craft, startNumber, purchases, startCost } = context;
  const name = craft.B.item ?? craft.B.name;
  if (startNumber === 0) {
    return `Take a normal (white) ${name}, item level ${craft.ilvl}.`;
  }
  const mod = wantedText(craft, purchases[startNumber - 1].fractured);
  return `Buy a rare ${name} with ${mod} fractured, for about ${Number(startCost.toPrecision(3))} Exalted.`;
}

// Where a step's results lead, in the shape the shared step view draws (craftview.js, flowLine).
function flowOf(context, solution, path, index) {
  const { craft, graph, actions } = context;
  const { node, results, next } = path[index];
  const before = graph.states[node];
  const stepOfNode = new Map(path.map((step, i) => [step.node, i]));
  let movesOn = 0;
  let startsAgain = 0;
  const others = [];
  for (const [chance, result] of results) {
    const isAsGood = isKept(graph, solution, result) && next >= 0 && solution.values[result] <= solution.values[next] * (1 + 1e-9);
    if (isAsGood) {
      movesOn += chance;
    } else if (!isKept(graph, solution, result)) {
      startsAgain += chance;
    } else if (result === node) {
      others.push({ kind: 'again', p: chance });
    } else if (stepOfNode.has(result)) {
      others.push({ kind: 'back', p: chance, to: stepOfNode.get(result), ...changeOf(craft, before, graph.states[result]) });
    } else {
      const nextAction = actions[graph.moveAction[solution.policy[result]]];
      others.push({ kind: 'else', p: chance, next: Object.keys(nextAction.bill).join(' + '), ...changeOf(craft, before, graph.states[result]) });
    }
  }
  others.sort((a, b) => b.p - a.p);
  const flow = [{ kind: 'on', p: movesOn }, ...others.slice(0, 4)];
  let rest = 0;
  for (const other of others.slice(4)) {
    rest += other.p;
  }
  if (rest > 0) {
    flow.push({ kind: 'else', p: rest, note: 'other results worth keeping', next: 'the cheapest move from there' });
  }
  if (startsAgain > 0) {
    flow.push({ kind: 'new', p: startsAgain, note: 'not worth going on' });
  }
  return { flow, chance: movesOn };
}

// What a result changed: the wanted mods it took, blocked or freed (a pop-up), else a few words.
function changeOf(craft, before, after) {
  if (before.fresh || after.fresh) {
    return { note: stateText(craft, after) };
  }
  const change = { lost: [], dead: [], freed: [], junkFrac: false };
  for (let i = 0; i < craft.wantedCount; i++) {
    const text = wantedText(craft, i);
    if (before.marks[i] === PRESENT && after.marks[i] !== PRESENT) {
      change.lost.push(text);
    }
    if (before.marks[i] !== BLOCKED && after.marks[i] === BLOCKED) {
      change.dead.push(text);
    }
    if (before.marks[i] === BLOCKED && after.marks[i] === ABSENT) {
      change.freed.push(text);
    }
  }
  change.junkFrac = after.frac > craft.wantedCount && after.frac !== before.frac;
  if (change.lost.length || change.dead.length || change.freed.length || change.junkFrac) {
    return { chg: change, ex: exampleOf(craft, after, change.lost) };
  }
  for (const side of SIDES) {
    if (junkOf(after, side) > junkOf(before, side)) {
      return { note: `adds a junk ${SIDE_WORD[side]}` };
    }
  }
  return { note: stateText(craft, after) };
}

function wantedText(craft, i) {
  return modText(craft.targets[i].m, craft.targets[i].minTier);
}

function socketText(craft, state) {
  return state.rune ? `${RUNE_MODIFIERS_POE2[runeFamilyOf(craft, state)].rune} in the socket` : '';
}

function stateText(craft, state) {
  if (state.fresh) {
    return `a white base${state.rune ? ` with ${socketText(craft, state)}` : ''}`;
  }
  const has = [];
  const blocked = [];
  for (let i = 0; i < craft.wantedCount; i++) {
    if (state.marks[i] === PRESENT) {
      has.push(wantedText(craft, i) + (state.frac === i + 1 ? ' (fractured)' : ''));
    } else if (state.marks[i] === BLOCKED) {
      blocked.push(craft.targets[i].m.text);
    }
  }
  const parts = [has.length ? has.join(' and ') : 'no wanted mod yet'];
  if (blocked.length) {
    parts.push(`${blocked.join(' and ')} blocked by a lower tier or a similar mod`);
  }
  for (let i = craft.wantedCount; i < craft.targets.length; i++) {
    if (state.marks[i] !== ABSENT) {
      parts.push(`${craft.targets[i].m.text.replace('#', '')}${state.marks[i] === PRESENT ? ' that a Flux can change' : ' at too low a tier'}`);
    }
  }
  const junk = [];
  for (const side of SIDES) {
    const number = junkOf(state, side);
    if (number > 0) {
      junk.push(`${number} junk ${SIDE_WORD[side]}${number > 1 ? 'es' : ''}`);
    }
  }
  if (junk.length) {
    parts.push(junk.join(' and '));
  }
  // With one unwanted mod left its level decides whether Whittling can take it.
  if (has.length > 0 && removableUnwanted(craft, state) === 1 && isSureToWhittle(craft, state)) {
    parts.push('the unwanted mod has the lowest level');
  }
  // (While every craft uses the same rune, its step has said so.)
  if (craft.runes.length > 1 && state.rune) {
    parts.push(socketText(craft, state));
  }
  return parts.join(', ');
}

function exampleOf(craft, state, lost = []) {
  const example = { p: [], s: [], magic: !state.rare };
  for (let i = 0; i < craft.targets.length; i++) {
    const { m, minTier } = craft.targets[i];
    const text = wantedText(craft, i);
    if (i >= craft.wantedCount) {
      if (state.marks[i] !== ABSENT) {
        example[m.affix].push({ text, kind: 'junk', frac: state.frac === i + 1 });
      }
    } else if (state.marks[i] === PRESENT) {
      example[m.affix].push({ text, kind: 'hit', frac: state.frac === i + 1 });
    } else if (state.marks[i] === BLOCKED) {
      example[m.affix].push({ text: modText(m, Math.max(0, minTier - 1)), kind: 'dead', frac: state.frac === i + 1 });
    } else if (lost.includes(text)) {
      example[m.affix].push({ text, kind: 'lost' });
    }
  }
  for (const side of SIDES) {
    const mark = junkMark(craft, side);
    const number = junkOf(state, side);
    for (let n = 0; n < number; n++) {
      const isDesecrated = n === 0 && state.des === mark;
      const text = `junk ${SIDE_WORD[side]}${isDesecrated ? ' (Desecrated)' : ''}`;
      example[side].push({ text, kind: 'junk', frac: n === number - 1 && state.frac === mark });
    }
  }
  return example;
}

// The wanted mods still missing that come from these sources, on one side or both.
function missingTexts(craft, state, sources, side) {
  const texts = [];
  for (let i = 0; i < craft.wantedCount; i++) {
    const { m } = craft.targets[i];
    const isMissing = state.fresh || state.marks[i] === ABSENT;
    if (isMissing && sources.includes(m.src) && (!side || m.affix === side)) {
      texts.push(wantedText(craft, i));
    }
  }
  return texts;
}

// The sources of the mods orbs roll on this item.
function rolledSources(craft, state) {
  return ['base', runeFamilyOf(craft, state)];
}

function joinWithOr(texts) {
  if (texts.length < 2) {
    return texts.join('');
  }
  return `${texts.slice(0, -1).join(', ')} or ${texts[texts.length - 1]}`;
}

function essenceText(craft, action, steered) {
  const { essence } = action;
  const mods = essence.options.map(([modId, tier]) => modText(craft.B.byId.get(modId), tier));
  const what = mods.length > 1 ? `either ${joinWithOr(mods)}` : `${mods[0]}, guaranteed`;
  if (essence.kind === 'upgrade') {
    return `${essence.name}: makes it rare and adds ${what}.`;
  }
  return `${essence.name}${steered}: removes a random ${action.side ? SIDE_WORD[action.side] : 'mod'} and adds ${what}.`;
}

function desecrateText(craft, action, state, floorNote) {
  const omens = [];
  if (action.side) {
    omens.push(sideOmen('desecrate', action.side));
  }
  if (action.lord) {
    omens.push(`${LORDS[action.lord].omen} (one option is surely a mod of ${LORDS[action.lord].name})`);
  }
  if (action.echoes) {
    omens.push(`${OMEN_ECHOES} (reroll the options once)`);
  }
  const withOmens = omens.length ? ` with ${omens.join(' and ')}` : '';
  const wanted = joinWithOr(missingTexts(craft, state, [...rolledSources(craft, state), 'desecrated'], action.side));
  return `${boneName(craft.B, action.grade)}${floorNote}${withOmens}, then reveal it at the Well of Souls: pick ${wanted} if it is among the three.${luckyTwinText(craft, state, action.side)}`;
}

// The Desecrated mods that are good enough only when they roll high, in words.
function luckyTwinText(craft, state, side) {
  const texts = [];
  for (let i = 0; i < craft.wantedCount; i++) {
    const target = craft.targets[i];
    if ((!state.fresh && state.marks[i] !== ABSENT) || (side && target.m.affix !== side)) {
      continue;
    }
    for (const mod of craft.B.mods) {
      const share = mod.src === 'desecrated' && mod.tiers[0].ilvl <= craft.ilvl ? shareMeeting(target, mod, 0) : 0;
      if (share > 0 && share < 1) {
        texts.push(` The Desecrated ${modText(mod, 0)} counts too when it rolls high enough (${Math.round(share * 100)}% of the time).`);
      }
    }
  }
  return texts.join('');
}

function catalysedExaltText(action, orb, oneMod, hoping) {
  const omens = [OMEN_CATALYSING];
  if (action.double) {
    omens.push(OMEN_GREATER_EXALTATION);
  }
  if (action.side) {
    omens.push(sideOmen('exalt', action.side));
  }
  const added = action.double ? 'two random mods' : oneMod;
  const factor = Number(catalysingFactor(action.quality).toFixed(1));
  return `Bring the catalyst quality to ${action.quality}% (about ${action.catalystUses} × ${action.catalyst}), then ${orb} with `
    + `${omens.join(' and ')}: adds ${added}, ${CATALYSTS[action.catalyst]} ones ${factor} times as likely${hoping}.`;
}

function runeText(craft, action, state) {
  const { label, rune } = RUNE_MODIFIERS_POE2[action.rune];
  const wanted = joinWithOr(missingTexts(craft, state, [action.rune], null));
  const socket = action.newSocket ? `${ARTIFICERS_ORB} for a socket, then ${rune} in it` : `${rune} in place of the rune in the socket`;
  return `${socket}: from now on orbs can roll ${label} mods too${wanted ? `, among them ${wanted}` : ''}.`;
}

// How likely a vial's reforge brings each of its mods: they count as equally likely.
function vialText(craft, action, state) {
  const { name } = BLOODVIALS_POE2[action.vial];
  const marked = SIDES.includes(action.takes) ? 'a junk suffix' : `the mod that blocks ${wantedText(craft, action.takes)}`;
  const possible = craft.B.mods.filter(mod => isOfBloodvial(mod, action.vial)).length;
  const wanted = joinWithOr(missingTexts(craft, state, [BLOODFORGED], null));
  return `${name}: mark ${marked} and reforge it. It becomes one of the vial's ${possible} Bloodforged mods for this base, fractured for good${wanted ? `, hoping for ${wanted}` : ''}.`;
}

function actionText(craft, action, state) {
  const orb = orbName(action.type, action.grade);
  const floor = floorOf(action);
  const floorNote = floor ? ` (modifier level ${floor} and up)` : '';
  const steered = action.side ? ` with ${sideOmen(action.type, action.side)}` : '';
  const oneMod = action.side ? `a random ${SIDE_WORD[action.side]}` : 'a random mod';
  const wanted = joinWithOr(missingTexts(craft, state, rolledSources(craft, state), action.type === 'exalt' ? action.side : null));
  const hoping = wanted ? `, hoping for ${wanted}` : '';
  switch (action.type) {
    case 'transmute':
      return `${orb}${floorNote}: one random mod${hoping}.`;
    case 'augment':
      return `${orb}${floorNote}: adds the magic item's second mod${hoping}.`;
    case 'regal':
      return `${orb}${floorNote}: makes it rare with one more mod${hoping}.`;
    case 'alchemy':
      return `${orb}: a rare item with ${ALCHEMY_MODS} random mods${hoping}.`;
    case 'exalt':
      if (action.catalyst) {
        return catalysedExaltText(action, `${orb}${floorNote}`, oneMod, hoping);
      }
      if (action.double) {
        return `${orb}${floorNote} with ${OMEN_GREATER_EXALTATION}${action.side ? ` and ${sideOmen('exalt', action.side)}` : ''}: adds two random ${action.side ? SIDE_WORD[action.side] + 'es' : 'mods'}${hoping}.`;
      }
      return `${orb}${floorNote}${steered}: adds ${oneMod}${hoping}.`;
    case 'chaos':
      if (action.whittling) {
        return `${orb}${floorNote} with ${OMEN_WHITTLING}: swaps the mod with the lowest level, here one you don't want, for a new one${hoping}.`;
      }
      return `${orb}${floorNote}${steered}: swaps ${oneMod} for a new one${hoping}.`;
    case 'annul':
      if (action.light) {
        return `${orb} with ${OMEN_LIGHT}: removes the Desecrated mod, so that a bone can be used again.`;
      }
      return `${orb}${steered}: removes ${oneMod}, hoping for one you don't want.`;
    case 'fracture':
      return `${orb}: locks one random mod for good, hoping for a wanted one.`;
    case 'forge': {
      const side = SIDES.includes(action.takes) ? action.takes : craft.targets[action.takes].m.affix;
      const marked = SIDES.includes(action.takes) ? `a junk ${SIDE_WORD[side]}` : `the mod that blocks ${wantedText(craft, action.takes)}`;
      const wantedThere = joinWithOr([...missingTexts(craft, state, rolledSources(craft, state), side), ...(SIDES.includes(action.takes) ? [] : [wantedText(craft, action.takes)])]);
      return `${forgeMaterial(craft.B, action.grade)}${floorNote}: Forgemark ${marked} and reforge it. It becomes a random ${SIDE_WORD[side]}, fractured for good${wantedThere ? `, hoping for ${wantedThere}` : ''}.`;
    }
    case 'rune':
      return runeText(craft, action, state);
    case 'vial':
      return vialText(craft, action, state);
    case 'flux':
      return `${action.flux}: turns a random ${joinWithOr(FLUXES[action.flux].from.map(text => text.replace('+#% to ', '')))} into ${wantedText(craft, action.target)}, at the same tier.`;
    case 'essence':
      return essenceText(craft, action, steered);
    case 'desecrate':
      return desecrateText(craft, action, state, floorNote);
    default:
      return orb;
  }
}

// ---------- simulated crafts ----------
const SIMULATED_CRAFTS = 400;
const SIMULATED_MOVES = 3000000;
// Fewer finished crafts than this say nothing: a very rare craft then shows no spread rather than a few lucky runs.
const CRAFTS_NEEDED = 40;

// Follows the strategy through the states many times: the currency it uses, how the total cost spreads, the route the
// finished items took, and the state graph. isAllowed: whether the strategy may use an action.
function simulateStrategy(context, solution, isAllowed) {
  const { craft, graph, actions, root, startCost, startNumber } = context;
  const startName = startNumber === 0 ? basePriceName(craft.B) : 'Bought fractured item';
  const random = mulberry32(1);
  const costs = [];
  const used = [];
  const histories = [];
  const recorder = graphRecorder(context, solution);
  let movesLeft = SIMULATED_MOVES;
  while (costs.length < SIMULATED_CRAFTS && movesLeft > 0) {
    let cost = startCost;
    let node = root;
    const uses = new Map();
    let starts = 1;
    // The moves made on the item in hand: [{ node, actionIndex }, ...].
    let history = [];
    recorder.beginCraft();
    while (!graph.goal[node] && movesLeft > 0) {
      movesLeft--;
      const move = solution.policy[node];
      if (move === START_AGAIN) {
        recorder.startAgain(node);
        starts++;
        cost += startCost;
        node = root;
        history = [];
        continue;
      }
      cost += graph.moveCost[move];
      const actionIndex = graph.moveAction[move];
      if (actionIndex >= 0) {
        uses.set(actionIndex, (uses.get(actionIndex) ?? 0) + 1);
        history.push({ node, actionIndex });
        recorder.makeMove(node, actionIndex);
      }
      node = randomResult(graph, move, random());
      recorder.arrive(node);
    }
    if (graph.goal[node]) {
      recorder.finishCraft(history, node);
      costs.push(cost);
      used.push(currencyOf(actions, uses, startName, starts));
      histories.push(history);
    }
  }
  if (costs.length < CRAFTS_NEEDED) {
    return { usage: null, spread: null, route: null, graph: recorder.result(isAllowed, null) };
  }
  const items = [];
  for (const name of new Set(used.flatMap(counts => [...counts.keys()]))) {
    const numbers = used.map(counts => counts.get(name) ?? 0).sort((a, b) => a - b);
    items.push({ name, mean: average(numbers), q66: quantile(numbers, 0.66), q90: quantile(numbers, 0.9) });
  }
  costs.sort((a, b) => a - b);
  const spread = { mean: average(costs), p10: quantile(costs, 0.1), p50: quantile(costs, 0.5), p90: quantile(costs, 0.9) };
  return {
    usage: { items, runs: costs.length, unfinished: 0 },
    spread,
    route: typicalRoute(context, histories),
    graph: recorder.result(isAllowed, spread),
  };
}

// ---------- the state graph ----------
// Counts the classes of states the simulated crafts pass and the moves between them, for the graph under a plan. A class
// is what one box shows: how many wanted mods are on the item, which sides are done, the junk, a fractured mod, the rune.
// Choosing at the Well of Souls is part of the bone's move, so a reveal is no state of its own.
const NEW_BASE = -1;
const MOST_CLASSES = 100000;
const GRAPH_OPTIONS = 12;

function graphRecorder(context, solution) {
  const { graph, root, actions } = context;
  const classes = [];
  const numberOfId = new Map();
  const classNumbers = new Int32Array(graph.states.length).fill(-1);
  const visitsOfNode = new Uint32Array(graph.states.length);
  const moves = new Map();
  let crafts = 0;
  let finished = 0;
  let from = root;
  let lastAction = NEW_BASE;

  const classNumberOf = node => {
    if (classNumbers[node] < 0) {
      const stateClass = classOfNode(context, node);
      if (!numberOfId.has(stateClass.id)) {
        numberOfId.set(stateClass.id, classes.length);
        classes.push({ ...stateClass, visits: 0, crafts: 0, lastCraft: 0, nodes: new Set() });
      }
      classNumbers[node] = numberOfId.get(stateClass.id);
    }
    return classNumbers[node];
  };
  const visit = node => {
    const stateClass = classes[classNumberOf(node)];
    visitsOfNode[node]++;
    stateClass.nodes.add(node);
    stateClass.visits++;
    if (stateClass.lastCraft !== crafts) {
      stateClass.lastCraft = crafts;
      stateClass.crafts++;
    }
  };
  const moveBetween = (fromNode, toNode, actionIndex) => {
    const fromClass = classNumberOf(fromNode);
    const toClass = classNumberOf(toNode);
    const key = (fromClass * MOST_CLASSES + toClass) * (actions.length + 1) + actionIndex + 1;
    if (!moves.has(key)) {
      moves.set(key, { fromClass, toClass, actionIndex, n: 0, finishing: 0 });
    }
    return moves.get(key);
  };

  return {
    beginCraft() {
      crafts++;
      visit(root);
    },
    makeMove(node, actionIndex) {
      from = node;
      lastAction = actionIndex;
    },
    // (A reveal only counts when nothing it offers is worth going on with.)
    arrive(node) {
      if (graph.states[node].reveal && solution.policy[node] !== START_AGAIN) {
        return;
      }
      visit(node);
      moveBetween(from, node, lastAction).n++;
    },
    startAgain(node) {
      moveBetween(node, root, NEW_BASE).n++;
      visit(root);
    },
    // history: the moves made on the item that got finished.
    finishCraft(history, goalNode) {
      finished++;
      const made = new Set();
      history.forEach(({ node, actionIndex }, i) => {
        const next = i + 1 < history.length ? history[i + 1].node : goalNode;
        made.add(moveBetween(node, next, actionIndex));
      });
      for (const move of made) {
        move.finishing++;
      }
    },
    // spread: how the cost spreads, or null when too few crafts finished to say.
    result(isAllowed, spread) {
      const boxes = classes.map(stateClass => graphBox(context, solution, stateClass, visitsOfNode, isAllowed, crafts));
      if (!boxes.some(box => box.done)) {
        boxes.push({ id: 'done', label: 'Done', c: context.craft.wantedCount, junk: 0, frac: false, done: true, share: 0, visits: 0, V: 0, options: [] });
      }
      boxes.sort((a, b) => b.visits - a.visits);
      const edges = [...moves.values()].map(({ fromClass, toClass, actionIndex, n, finishing }) => ({
        from: classes[fromClass].id, to: classes[toClass].id, n, tries: n, finishing,
        action: actionIndex === NEW_BASE ? 'New base' : actionName(actions[actionIndex]),
      }));
      return { runs: crafts, finished, unfinished: (crafts - finished) / crafts, K: context.craft.wantedCount, cost: spread, ...drawnGraph(boxes, edges, crafts) };
    },
  };
}

// The item a node stands for. A reveal that offers nothing good is the item with junk picked.
function itemStateOf(craft, state) {
  return state.reveal ? withJunkRevealed(craft, state.reveal) : state;
}

function classOfNode(context, node) {
  const { craft, graph, root, startNumber, purchases } = context;
  if (graph.goal[node]) {
    return { id: 'done', label: 'Done', c: craft.wantedCount, junk: 0, frac: false, done: true };
  }
  if (node === root) {
    const label = startNumber === 0 ? 'White base' : `Bought · ${wantedText(craft, purchases[startNumber - 1].fractured)} fractured`;
    return { id: 'base', label, c: 0, junk: 0, frac: false, start: true };
  }
  const state = itemStateOf(craft, graph.states[node]);
  if (state.fresh) {
    return { id: `fresh|${state.rune}`, label: `White base · ${runeLabel(craft, state)}`, c: 0, junk: 0, frac: false, start: true };
  }
  const wanted = wantedOn(craft, state);
  const mods = countOn(craft, state, 'p') + countOn(craft, state, 's');
  const junk = mods - wanted;
  const isFull = mods >= craft.slots[state.rare ? 'rare' : 'magic'];
  const parts = [`${state.rare ? '' : 'Magic: '}${wanted} of ${craft.wantedCount} wanted`];
  const sidesDone = SIDES.filter(side => isSideDone(craft, state, side));
  for (const side of sidesDone) {
    parts.push(`${SIDE_WORD[side]}es done`);
  }
  if (state.frac) {
    parts.push(isUnwanted(craft, state, state.frac) ? 'junk fractured' : '1 fractured');
  }
  if (junk > 0) {
    parts.push(`${junk} junk${isFull ? ', full' : ''}`);
  }
  if (state.rune) {
    parts.push(runeLabel(craft, state));
  }
  return { id: parts.join('|'), label: parts.join(' · '), c: wanted, junk, frac: state.frac > 0, magic: !state.rare };
}

function runeLabel(craft, state) {
  return `${RUNE_MODIFIERS_POE2[runeFamilyOf(craft, state)].label} rune in`;
}

// Whether a side has wanted mods and all of them are on the item.
function isSideDone(craft, state, side) {
  let isWanted = false;
  for (let i = 0; i < craft.wantedCount; i++) {
    if (craft.targets[i].m.affix === side) {
      isWanted = true;
      if (state.marks[i] !== PRESENT) {
        return false;
      }
    }
  }
  return isWanted;
}

// A box of the graph, with the choices at the state of its class that crafts pass most.
function graphBox(context, solution, stateClass, visitsOfNode, isAllowed, crafts) {
  const { craft, graph } = context;
  let typical = -1;
  for (const node of stateClass.nodes) {
    if (typical < 0 || visitsOfNode[node] > visitsOfNode[typical]) {
      typical = node;
    }
  }
  const box = {
    id: stateClass.id, label: stateClass.label, c: stateClass.c, junk: stateClass.junk, frac: stateClass.frac,
    done: Boolean(stateClass.done), magic: Boolean(stateClass.magic), start: Boolean(stateClass.start), ruined: false,
    share: stateClass.crafts / crafts, visits: stateClass.visits / crafts, V: stateClass.done ? 0 : solution.values[typical],
    desc: null, options: [], ex: null,
  };
  const state = itemStateOf(craft, graph.states[typical]);
  if (!state.fresh) {
    box.ex = exampleOf(craft, state);
  }
  if (!stateClass.done) {
    box.desc = stateText(craft, state);
    box.options = choicesAt(context, solution, typical, isAllowed);
  }
  return box;
}

// Every move the strategy may make from a state, cheapest first, each with the cost to finish when it is made now:
// [{ name, full, v, chosen }, ...]. Of moves that use the same currency only the cheapest is listed.
function choicesAt(context, solution, node, isAllowed) {
  const { graph, actions, root } = context;
  const choices = [];
  if (node !== root) {
    choices.push({ name: 'New base', full: 'Throw it away and start again', v: solution.cost, chosen: solution.policy[node] === START_AGAIN });
  }
  for (let move = graph.firstMove[node]; move < graph.firstMove[node + 1]; move++) {
    const actionIndex = graph.moveAction[move];
    if (actionIndex < 0 || !isAllowed(actionIndex)) {
      continue;
    }
    let value = graph.moveCost[move];
    for (let r = graph.firstResult[move]; r < graph.firstResult[move + 1]; r++) {
      value += graph.resultChance[r] * solution.values[graph.resultNode[r]];
    }
    const name = actionName(actions[actionIndex]);
    choices.push({ name, full: name, v: value, chosen: solution.policy[node] === move });
  }
  choices.sort((a, b) => b.chosen - a.chosen || a.v - b.v);
  const names = new Set();
  const listed = [];
  for (const choice of choices) {
    if (!names.has(choice.name)) {
      names.add(choice.name);
      listed.push(choice);
    }
  }
  listed.sort((a, b) => a.v - b.v || b.chosen - a.chosen);
  return listed.slice(0, GRAPH_OPTIONS);
}

// A move as the currency it uses.
function actionName(action) {
  return Object.entries(action.bill).map(([name, number]) => (number > 1 ? `${number} × ${name}` : name)).join(' + ');
}

// ---------- the route most crafts take ----------
// A stage that fewer finished items went through than this isn't shown, nor a move that fewer of them used there.
const STAGE_SHARE = 1 / 3;
const MOVE_SHARE = 0.2;
const LAST_MOVE_SHARE = 0.05;

// What the finished items went through, by how far along they were:
// { stages: [{ kind ('start', 'rare' or 'fractured'), wanted (how many wanted mods are on it), share (of the items),
//   has (the wanted mods it most often held), hasShare, moves: [{ bill ([[currency, number], ...]), share, times (the median) }] }],
//   last: [{ bill, share }] (the move that finished the item) }.
// An item goes back and forth between stages; each stage counts all its visits.
function typicalRoute(context, histories) {
  const { actions } = context;
  const stages = new Map();
  const lastMoves = new Map();
  for (const history of histories) {
    for (const [key, visit] of visitsByStage(context, history)) {
      if (!stages.has(key)) {
        stages.set(key, { ...visit.stage, visits: [] });
      }
      stages.get(key).visits.push(visit);
    }
    const last = moveKey(actions[history[history.length - 1].actionIndex]);
    lastMoves.set(last, (lastMoves.get(last) ?? 0) + 1);
  }
  const shown = [];
  for (const { kind, wanted, visits } of stages.values()) {
    const share = visits.length / histories.length;
    if (share >= STAGE_SHARE) {
      shown.push({ kind, wanted, share, ...usualMods(visits), moves: usualMoves(visits) });
    }
  }
  const order = { start: 0, rare: 1, fractured: 2 };
  shown.sort((a, b) => order[a.kind] - order[b.kind] || a.wanted - b.wanted);
  const last = [];
  for (const [key, number] of lastMoves) {
    if (number / histories.length >= LAST_MOVE_SHARE) {
      last.push({ bill: JSON.parse(key), share: number / histories.length });
    }
  }
  last.sort((a, b) => b.share - a.share);
  return { stages: shown, last };
}

// Moves with the same bill count as one.
function moveKey(action) {
  return JSON.stringify(Object.entries(action.bill));
}

// One item's moves per stage: Map of a stage's key to { stage, moves (moveKey -> { times, first }), held (which wanted mods,
// as text -> number of moves made with them) }.
function visitsByStage({ craft, graph, actions }, history) {
  const visits = new Map();
  history.forEach(({ node, actionIndex }, position) => {
    const state = graph.states[node];
    const stage = stageOf(craft, state);
    const stageKey = `${stage.kind}|${stage.wanted}`;
    if (!visits.has(stageKey)) {
      visits.set(stageKey, { stage, moves: new Map(), held: new Map() });
    }
    const { moves, held } = visits.get(stageKey);
    const key = moveKey(actions[actionIndex]);
    const known = moves.get(key) ?? { times: 0, first: position };
    moves.set(key, { times: known.times + 1, first: known.first });
    const mods = heldText(craft, state);
    held.set(mods, (held.get(mods) ?? 0) + 1);
  });
  return visits;
}

// How many of the wanted mods are on the item.
function wantedOn(craft, state) {
  return state.marks.filter((mark, i) => mark === PRESENT && i < craft.wantedCount).length;
}

// White and magic items are one stage.
function stageOf(craft, state) {
  if (state.fresh || !state.rare) {
    return { kind: 'start', wanted: 0 };
  }
  return { kind: state.frac ? 'fractured' : 'rare', wanted: wantedOn(craft, state) };
}

function heldText(craft, state) {
  if (state.fresh) {
    return '';
  }
  const texts = [];
  for (let i = 0; i < craft.wantedCount; i++) {
    if (state.marks[i] === PRESENT) {
      texts.push(wantedText(craft, i) + (state.frac === i + 1 ? ' (fractured)' : ''));
    }
  }
  return texts.join(' and ');
}

// The wanted mods most items held at this stage. An item that held several sets counts for the one it was worked on with
// the longest.
function usualMods(visits) {
  const numbers = new Map();
  for (const { held } of visits) {
    const [longest] = [...held].sort((a, b) => b[1] - a[1])[0];
    numbers.set(longest, (numbers.get(longest) ?? 0) + 1);
  }
  const [has, number] = [...numbers].sort((a, b) => b[1] - a[1])[0];
  return { has, hasShare: number / visits.length };
}

// The moves made at this stage, in the order they usually come up.
function usualMoves(visits) {
  const uses = new Map();
  for (const { moves } of visits) {
    for (const [key, use] of moves) {
      if (!uses.has(key)) {
        uses.set(key, []);
      }
      uses.get(key).push(use);
    }
  }
  const usual = [];
  for (const [key, found] of uses) {
    const share = found.length / visits.length;
    if (share >= MOVE_SHARE) {
      const times = found.map(use => use.times).sort((a, b) => a - b);
      const first = found.map(use => use.first).sort((a, b) => a - b);
      usual.push({ bill: JSON.parse(key), share, times: quantile(times, 0.5), first: quantile(first, 0.5) });
    }
  }
  usual.sort((a, b) => a.first - b.first);
  return usual.map(({ bill, share, times }) => ({ bill, share, times }));
}

// The currency one simulated craft used: name -> count.
function currencyOf(actions, uses, startName, starts) {
  const counts = new Map([[startName, starts]]);
  for (const [actionIndex, times] of uses) {
    for (const [name, number] of Object.entries(actions[actionIndex].bill)) {
      counts.set(name, (counts.get(name) ?? 0) + number * times);
    }
  }
  return counts;
}

function randomResult(graph, move, random) {
  let x = random;
  const last = graph.firstResult[move + 1] - 1;
  for (let r = graph.firstResult[move]; r < last; r++) {
    x -= graph.resultChance[r];
    if (x < 0) {
      return graph.resultNode[r];
    }
  }
  return graph.resultNode[last];
}

function average(numbers) {
  let sum = 0;
  for (const number of numbers) {
    sum += number;
  }
  return sum / numbers.length;
}

function quantile(sorted, share) {
  return sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))];
}

// ---------- playing a strategy on a real item ----------
// The best strategy as a player: next(item) takes a real item (craft2.js) and returns the action to apply, 'again'
// (a fresh base) or 'done'. scripts/test_craft2.mjs plays it with real rolls and compares the cost with the plan's.
// knowsLevels: read the level of an unwanted mod left over from several, as a player can. The plan takes it as unknown
// (see the top), so without this the cost must agree with the plan's and with it be no higher.
export function strategyPlayer(B, spec, price, { knowsLevels = false } = {}) {
  const { craft, actions, graph, root, best: solution } = graphOf(B, { ...spec, start: null }, price);
  const nodeOf = state => graph.nodeByKey.get(stateKey(craft, state));
  const valueOf = state => {
    const node = nodeOf(state);
    return node === undefined ? solution.cost : solution.values[node];
  };
  // The unwanted mods seen last: one that had company then has a level the plan doesn't know.
  let lastUnwanted = [];
  let leftOver = null;
  const planStateOf = item => {
    const state = stateOfItem(craft, item);
    if (knowsLevels) {
      return state;
    }
    const unwanted = unwantedMods(craft, item, state);
    if (lastUnwanted.length > 1 && unwanted.length === 1 && lastUnwanted.includes(unwanted[0])) {
      leftOver = unwanted[0];
    }
    lastUnwanted = unwanted;
    if (unwanted.length === 1 && unwanted[0] === leftOver) {
      state.lowness = 0;
    }
    return state;
  };
  const next = item => {
    if (item.reveal) {
      return chooseRevealed(craft, item, valueOf);
    }
    if (item.rarity === 'normal') {
      const freshNode = graph.nodeByKey.get(freshKey({ rune: craft.runes.indexOf(item.rune) + 1 }));
      return actions[graph.moveAction[solution.policy[freshNode]]];
    }
    const state = planStateOf(item);
    if (isFinished(craft, state)) {
      return 'done';
    }
    const node = nodeOf(state);
    if (node === undefined || solution.policy[node] === START_AGAIN) {
      return 'again';
    }
    const action = actions[graph.moveAction[solution.policy[node]]];
    return action.type === 'forge' || action.type === 'vial' ? { ...action, modIndex: forgedModOf(craft, item, state, action) } : action;
  };
  return { next, cost: solution.cost };
}

function chooseRevealed(craft, item, valueOf) {
  let best = -1;
  let bestValue = Infinity;
  item.reveal.options.forEach((option, pick) => {
    const mods = [...item.mods, { m: option.m, t: option.t, rolls: option.rolls, side: option.m.affix, des: true }];
    const value = valueOf(stateOfItem(craft, { ...item, reveal: null, mods }));
    if (value < bestValue) {
      best = pick;
      bestValue = value;
    }
  });
  if (item.reveal.canReroll) {
    // Reroll when new options are worth more on average than the best one offered.
    const state = stateOfItem(craft, { ...item, reveal: null });
    const { side, action } = item.reveal;
    let valueAfterReroll = 0;
    for (const [shown, chance] of revealChances(craft, state, side, action)) {
      let value = Infinity;
      for (const [, [[, after]]] of revealChoices(craft, { state, side, shown, action, canReroll: false })) {
        value = Math.min(value, valueOf(after));
      }
      valueAfterReroll += chance * value;
    }
    if (valueAfterReroll < bestValue) {
      return { type: 'reroll' };
    }
  }
  return { type: 'pick', pick: best };
}

// Which mod of a real item a Forgemark or a Bloodvial marks.
function forgedModOf(craft, item, state, action) {
  const { mark } = forgedGroup(craft, state, action.takes);
  const marks = marksOfMods(craft, item);
  return item.mods.findIndex((x, i) => marks[i] === mark && !x.frac && !x.des && !x.crafted);
}

// The mods of a real item that nobody wants and something could take.
function unwantedMods(craft, item, state) {
  const marks = marksOfMods(craft, item);
  return item.mods.filter((x, i) => !x.frac && isUnwanted(craft, state, marks[i]));
}

// The mark of each mod of a real item.
function marksOfMods(craft, item) {
  const taken = new Set();
  return item.mods.map(x => {
    const { first } = touchedTargets(craft, x.m);
    // (A similar mod on the other side, or a second one, takes a slot of its own: junk.)
    // Nor does a Flux change a Desecrated resistance.
    const isSafeJunk = x.des && first >= craft.wantedCount;
    if (first >= 0 && !isSafeJunk && !taken.has(first) && craft.targets[first].m.affix === x.side) {
      taken.add(first);
      return first + 1;
    }
    return junkMark(craft, x.side);
  });
}

// A real item as the planner sees it.
function stateOfItem(craft, item) {
  const state = emptyState(craft.targets.length, item.rarity === 'rare', craft.runes.indexOf(item.rune) + 1);
  const marks = marksOfMods(craft, item);
  item.mods.forEach((x, i) => {
    const mark = marks[i];
    if (mark > craft.targets.length) {
      changeJunk(state, x.side, 1);
    } else {
      state.marks[mark - 1] = meetsRolled(craft.targets[mark - 1], x) ? PRESENT : BLOCKED;
    }
    if (x.frac) {
      state.frac = mark;
    }
    if (x.des) {
      state.des = mark;
    }
    if (x.crafted) {
      state.crafted = mark;
    }
  });
  if (removableUnwanted(craft, state) === 1) {
    const [unwanted] = unwantedMods(craft, item, state);
    state.lowness = lownessOf(craft, unwanted.m, unwanted.t);
  }
  return state;
}

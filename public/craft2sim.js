// The simulator's PoE 2 rules: the methods a step of the Crafting (PoE 2) tab's simulator can use, and what each does
// (craft2.js's applyTo). The flow (steps, conditions, outcomes, costs) is craftsim.js, shared with PoE 1.
//
// A method is an action for applyTo, with `essenceName` for an essence, `mark: 'unwanted'` for a Forgemark or a Bloodvial, and the
// extra type 'catalysts' (catalysts up to the quality cap).
//
// The planner (craft2plan.js) finds the cheapest strategy by itself; the simulator instead answers "what does MY way
// cost?", with the same rules and the same prices. Pure functions: runs in Node too (npm run test:craft2).
import { modText, newItem } from './craft.js';
import {
  BLOODFORGED, CATALYSTS, FLUXES, GRADES, LORDS, affixLimits, applyTo, billOf, bloodvialsFor, bonesFor, boneName, fluxesFor, forgeGradesFor, forgeMaterial,
  orbName, runeFamiliesFor, takesCatalysts,
} from './craft2.js';
import { addBills, simulatorFor } from './craftsim.js';
import { AFFIX_SIDE_WORDS, BLOODVIALS_POE2, RUNE_MODIFIERS_POE2 } from './definitions.js';

export { MAX_ACTIONS_PER_CRAFT, CONDITION_KINDS, costsPerSuccess, totalPerSuccess, conditionsMet, methodKey, newStep, newConditionGroup } from './craftsim.js';

const SIDE_WORD = AFFIX_SIDE_WORDS;

// ---------- the methods a step can use ----------
// Every method the base allows, grouped as the Workbench groups them: [{ group, label, method }].
function methodsFor(B, ilvl) {
  const methods = [];
  const add = (group, label, method) => {
    methods.push({ group, label, method });
  };
  const gradeLabel = grade => grade || 'Normal';
  for (const type of ['transmute', 'augment', 'regal']) {
    for (const grade of GRADES) {
      add(orbName(type), orbName(type, grade), { type, grade });
    }
  }
  add('Other', 'Orb of Alchemy', { type: 'alchemy' });
  for (const grade of GRADES) {
    add(orbName('exalt'), orbName('exalt', grade), { type: 'exalt', grade });
  }
  for (const side of ['p', 's']) {
    add(orbName('exalt'), `Greater Exalted Orb, ${SIDE_WORD[side]} only`, { type: 'exalt', grade: 'Greater', side });
  }
  add(orbName('exalt'), 'Greater Exalted Orb, two mods (Greater Exaltation)', { type: 'exalt', grade: 'Greater', double: true });
  for (const grade of GRADES) {
    add(orbName('chaos'), orbName('chaos', grade), { type: 'chaos', grade });
  }
  for (const side of ['p', 's']) {
    add(orbName('chaos'), `Chaos Orb, takes a ${SIDE_WORD[side]}`, { type: 'chaos', grade: '', side });
  }
  add(orbName('chaos'), 'Chaos Orb, takes the lowest level (Whittling)', { type: 'chaos', grade: '', whittling: true });
  add(orbName('annul'), 'Orb of Annulment', { type: 'annul' });
  for (const side of ['p', 's']) {
    add(orbName('annul'), `Orb of Annulment, ${SIDE_WORD[side]} only`, { type: 'annul', side });
  }
  add(orbName('annul'), 'Orb of Annulment, Desecrated only (Light)', { type: 'annul', light: true });
  add('Other', 'Fracturing Orb', { type: 'fracture' });
  for (const essence of B.essences ?? []) {
    const mods = essence.options.map(([id, tier]) => modText(B.byId.get(id), tier)).join(' or ');
    add('Essences and alloys', `${essence.name}: ${mods}`, { type: 'essence', essenceName: essence.name });
    if (essence.kind === 'replace') {
      for (const side of ['p', 's']) {
        add('Essences and alloys', `${essence.name}, removing a ${SIDE_WORD[side]} (Crystallisation)`, { type: 'essence', essenceName: essence.name, side });
      }
    }
  }
  for (const grade of bonesFor(B, ilvl)) {
    add('Desecrate', boneName(B, grade), { type: 'desecrate', grade });
    for (const side of ['p', 's']) {
      add('Desecrate', `${boneName(B, grade)}, ${SIDE_WORD[side]} (${side === 'p' ? 'Sinistral' : 'Dextral'} Necromancy)`, { type: 'desecrate', grade, side });
    }
    add('Desecrate', `${boneName(B, grade)}, with Abyssal Echoes`, { type: 'desecrate', grade, echoes: true });
    if (B.info.lordOmens) {
      for (const [key, lord] of Object.entries(LORDS)) {
        add('Desecrate', `${boneName(B, grade)}, ${lord.name} (${lord.omen})`, { type: 'desecrate', grade, lord: key });
      }
    }
  }
  for (const grade of forgeGradesFor(B, ilvl)) {
    add('Forgemark and reforge', `${forgeMaterial(B, grade)} on a mod no condition wants`, { type: 'forge', grade, mark: 'unwanted' });
  }
  for (const vial of bloodvialsFor(B)) {
    add('Bloodvials', `${BLOODVIALS_POE2[vial].name} on a suffix no condition wants, and reforge`, { type: 'vial', vial, mark: 'unwanted' });
  }
  for (const rune of runeFamiliesFor(B)) {
    add('Runes', `${RUNE_MODIFIERS_POE2[rune].rune} in a socket (${RUNE_MODIFIERS_POE2[rune].label} mods can roll)`, { type: 'rune', rune });
  }
  for (const flux of fluxesFor(B)) {
    add('Fluxes', `${flux} (to ${FLUXES[flux].to.replace('+#% to ', '').toLowerCase()})`, { type: 'flux', flux });
  }
  if (takesCatalysts(B)) {
    for (const [catalyst, tag] of Object.entries(CATALYSTS)) {
      add('Catalysts', `${catalyst} (${tag}) up to full quality`, { type: 'catalysts', catalyst });
    }
    for (const grade of GRADES) {
      add('Catalysts', `${gradeLabel(grade)} Exalted Orb, spending the quality (Catalysing Exaltation)`, { type: 'exalt', grade, catalysing: true });
    }
  }
  return methods;
}

// ---------- using a method ----------
// The first mod no condition wants that a Forgemark (or, among the suffixes, a Bloodvial) can go on; -1 when there is none.
function modToMark(item, side, helper) {
  return item.mods.findIndex(x => !x.des && (!side || x.side === side) && !helper.isWanted(x));
}

// The method as applyTo's action on the item as it is now.
function actionFor(item, method, helper) {
  if (method.type === 'essence') {
    const essence = (item.B.essences ?? []).find(candidate => candidate.name === method.essenceName);
    return { type: 'essence', essence, side: method.side ?? null };
  }
  if (method.type === 'forge') {
    return { type: 'forge', grade: method.grade, modIndex: modToMark(item, null, helper) };
  }
  if (method.type === 'vial') {
    return { type: 'vial', vial: method.vial, modIndex: modToMark(item, 's', helper) };
  }
  return method;
}

// Catalysts, one at a time, until the quality is at its cap.
function applyCatalysts(item, method, helper) {
  const spent = {};
  let added = 0;
  for (;;) {
    const result = applyTo(item, { type: 'catalyst', catalyst: method.catalyst }, helper.rnd);
    if (!result.ok) {
      break;
    }
    addBills(spent, result.spent);
    added++;
  }
  if (added === 0 && item.quality?.catalyst !== method.catalyst) {
    return { ok: false, message: 'Catalysts work on rings, amulets and Grasping Mails.' };
  }
  return { ok: true, spent };
}

// The Well of Souls: a wanted mod when one is offered; if none is and the omen allows it, the options once more;
// otherwise the first option.
function pickRevealed(item, helper) {
  const wantedOption = () => item.reveal.options.findIndex(option => helper.isWanted(option));
  let pick = wantedOption();
  if (pick < 0 && item.reveal.canReroll) {
    applyTo(item, { type: 'reroll' }, helper.rnd);
    pick = wantedOption();
  }
  applyTo(item, { type: 'pick', pick: Math.max(0, pick) }, helper.rnd);
}

function apply(item, method, helper) {
  if (method.type === 'catalysts') {
    return applyCatalysts(item, method, helper);
  }
  const result = applyTo(item, actionFor(item, method, helper), helper.rnd);
  if (!result.ok) {
    return result;
  }
  if (item.reveal) {
    pickRevealed(item, helper);
  }
  return result;
}

// What a step's method costs once, for its row: the currencies of one use.
function methodBill(B, method) {
  if (method.type === 'catalysts') {
    return { [method.catalyst]: 1 };
  }
  if (method.type === 'essence') {
    return { [method.essenceName]: 1 };
  }
  if (method.type === 'forge') {
    return billOf(B, { type: 'forge', grade: method.grade });
  }
  return billOf(B, method);
}

function markStartMod(placed, mod) {
  if (mod.src === 'desecrated') {
    placed.des = true;
  }
  if (mod.src === BLOODFORGED) {
    placed.frac = true;
  }
}

const simulator = simulatorFor({
  methodsFor,
  apply,
  methodBill,
  affixLimits,
  newItem: (B, ilvl, rarity) => newItem(B, { ilvl, rarity }),
  markStartMod,
});

export const {
  methodLabel, problemWithSequence, startingItem, problemWithStart, createRun, runFor, instructions,
} = simulator;
export { methodsFor, methodBill, simulator };

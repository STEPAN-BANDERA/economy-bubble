// The crafting simulator both Crafting tabs share: plays a sequence of steps that the visitor writes, many times over,
// on fresh bases, and counts what it took. It is laid out like Craft of Exile's simulator (the old site's, not the
// beta's flowchart): each step is a method (a currency, with its omens), conditions the item must meet after it, and
// where to go on success (the next step, another step, or the end: the item is finished) and on failure (the same
// step again, another step, or a fresh base from step one).
//
// The flow is the same in both games; only the currencies differ. Each game hands simulatorFor() its rules:
//   rules = {
//     methodsFor(B, ilvl) -> [{ group, label, method }]   every method the base allows, grouped for the list
//     apply(item, method, helper) -> { ok, message, spent }   one use of a method (several actions if it needs them);
//                                    helper = { rnd, isWanted(x) } (x: a mod on the item, { m, t })
//     methodBill(B, method) -> { currency: number }   what one use costs, for the step's row
//     affixLimits(B, rarity) -> { p, s }
//     newItem(B, ilvl, rarity) -> item
//     markStartMod(placed, mod)   (optional) the marks a mod of a fixed starting item carries (Desecrated, crafted)
//   }
// PoE 2's rules are craft2sim.js, PoE 1's craft1sim.js. Pure functions: runs in Node too (npm run test:craft2,
// npm run test:craftsim).
//
// A sequence is plain data (mod ids, currency names), so the tabs can save it:
//   step = { method, conditions: { groups: [{ kind, min, entries: [{ id, minTier, fractured }] }] }, onSuccess, onFailure }
//   onSuccess = { kind: 'next' | 'step' | 'end', step }, onFailure = { kind: 'loop' | 'restart' | 'step', step }
//   entry = { id, minTier, fractured }: with `fractured`, only a fractured mod meets it.
// The starting item is a white base, or a fixed ("static") one the visitor describes, the same at every restart:
//   start = { rarity: 'normal' | 'magic' | 'rare', mods: [{ id, tier, fractured }] }
import { clone, meetsRolled, tierLabel } from './craft.js';

// A sequence that never finishes an item stops here, so a run can't go on forever.
export const MAX_ACTIONS_PER_CRAFT = 20000;
export const CONDITION_KINDS = ['count', 'and', 'or', 'not'];

// The same method, as a key: a step remembers which method it uses by this.
export function methodKey(method) {
  return JSON.stringify(method ?? null);
}

export function newStep() {
  return {
    method: null,
    conditions: { groups: [] },
    onSuccess: { kind: 'next', step: 0 },
    onFailure: { kind: 'restart', step: 0 },
  };
}

export function newConditionGroup(kind = 'count') {
  return { kind, min: 1, entries: [] };
}

// Adds one bill to another, in place.
export function addBills(total, bill) {
  for (const [name, number] of Object.entries(bill ?? {})) {
    total[name] = (total[name] ?? 0) + number;
  }
  return total;
}

// ---------- conditions ----------
function entryMet(item, B, entry) {
  const target = { m: B.byId.get(entry.id), minTier: entry.minTier };
  for (const x of item.mods) {
    if (!x.m) {
      continue;
    }
    if (entry.fractured && !x.frac) {
      continue;
    }
    if (meetsRolled(target, x)) {
      return true;
    }
  }
  return false;
}

function groupMet(item, B, group) {
  let metCount = 0;
  for (const entry of group.entries) {
    if (entryMet(item, B, entry)) {
      metCount++;
    }
  }
  if (group.kind === 'and') {
    return metCount === group.entries.length;
  }
  if (group.kind === 'or') {
    return metCount > 0;
  }
  if (group.kind === 'not') {
    return metCount === 0;
  }
  return metCount >= Math.min(group.min, group.entries.length);
}

// A step with no condition always succeeds ("automatic success").
export function conditionsMet(item, B, conditions) {
  for (const group of conditions.groups) {
    if (group.entries.length > 0 && !groupMet(item, B, group)) {
      return false;
    }
  }
  return true;
}

// Every mod a condition of the sequence asks for (not those a "not" group forbids): a method that offers a choice
// (PoE 2's Well of Souls, PoE 1's unveiling) picks these, and a PoE 2 Forgemark never marks them.
function wantedEntries(steps) {
  const entries = [];
  for (const step of steps) {
    for (const group of step.conditions.groups) {
      if (group.kind !== 'not') {
        entries.push(...group.entries);
      }
    }
  }
  return entries;
}

function isWantedBy(B, wanted, x) {
  if (!x?.m) {
    return false;
  }
  for (const entry of wanted) {
    if (meetsRolled({ m: B.byId.get(entry.id), minTier: entry.minTier }, x)) {
      return true;
    }
  }
  return false;
}

// ---------- running ----------
function addToBill(run, bill) {
  for (const [name, number] of Object.entries(bill ?? {})) {
    run.craftBill[name] = (run.craftBill[name] ?? 0) + number;
    run.totalBill[name] = (run.totalBill[name] ?? 0) + number;
    run.craftCost += number * (run.priceOf(name) || 0);
  }
}

function finishCraft(run, startCraft) {
  run.successes++;
  run.cheapest = Math.min(run.cheapest, run.craftCost);
  run.costliest = Math.max(run.costliest, run.craftCost);
  if (run.items.length < run.itemsToKeep) {
    run.items.push({ item: clone(run.item), cost: run.craftCost });
  }
  run.craftBill = {};
  run.craftCost = 0;
  startCraft(run);
}

function successFinishes(steps, step, index) {
  return step.onSuccess.kind === 'end' || (step.onSuccess.kind === 'next' && index === steps.length - 1);
}

function goOnSuccess(run, step, index, startCraft) {
  const outcome = step.onSuccess;
  if (successFinishes(run.steps, step, index)) {
    finishCraft(run, startCraft);
  } else if (outcome.kind === 'step') {
    run.stepIndex = outcome.step;
  } else {
    run.stepIndex = index + 1;
  }
}

function goOnFailure(run, step, index, startCraft) {
  const outcome = step.onFailure;
  if (outcome.kind === 'restart') {
    startCraft(run);
  } else if (outcome.kind === 'step') {
    run.stepIndex = outcome.step;
  } else {
    run.stepIndex = index;
  }
}

// ---------- results ----------
// Per finished item: how many of each currency, and its cost in the tab's unit. [{ name, perSuccess, cost }]
export function costsPerSuccess(run) {
  const rows = [];
  if (run.successes === 0) {
    return rows;
  }
  for (const [name, number] of Object.entries(run.totalBill)) {
    const perSuccess = number / run.successes;
    rows.push({ name, perSuccess, cost: perSuccess * (run.priceOf(name) || 0) });
  }
  rows.sort((a, b) => b.cost - a.cost);
  return rows;
}

export function totalPerSuccess(run) {
  let total = 0;
  for (const row of costsPerSuccess(run)) {
    total += row.cost;
  }
  return total;
}

// ---------- instructions ----------
function conditionText(B, ilvl, group) {
  const names = group.entries.map(entry => {
    const mod = B.byId.get(entry.id);
    return `${tierLabel(mod, entry.minTier, ilvl)} [${mod.text}]${entry.fractured ? ' fractured' : ''}`;
  });
  if (group.kind === 'and') {
    return `has all of ${names.join(', ')}`;
  }
  if (group.kind === 'or') {
    return `has one of ${names.join(', ')}`;
  }
  if (group.kind === 'not') {
    return `has none of ${names.join(', ')}`;
  }
  if (names.length === 1) {
    return `has ${names[0]}`;
  }
  return `has at least ${Math.min(group.min, names.length)} of ${names.join(', ')}`;
}

function successText(steps, step, index) {
  if (successFinishes(steps, step, index)) {
    return 'the item is finished';
  }
  if (step.onSuccess.kind === 'step') {
    return `go to step ${step.onSuccess.step + 1}`;
  }
  return `go on to step ${index + 2}`;
}

function failureText(step) {
  if (step.onFailure.kind === 'restart') {
    return 'start again from step 1 with a new base';
  }
  if (step.onFailure.kind === 'step') {
    return `go to step ${step.onFailure.step + 1}`;
  }
  return 'do this step again';
}

// ---------- one game's simulator ----------
// Everything that needs the game's rules, bound to them.
export function simulatorFor(rules) {
  function methodLabel(B, ilvl, method) {
    const key = methodKey(method);
    for (const choice of rules.methodsFor(B, ilvl)) {
      if (methodKey(choice.method) === key) {
        return choice.label;
      }
    }
    return 'No method';
  }

  // What is wrong with the sequence before it runs, or null. A step that doesn't fit the item when it runs is
  // found then (runFor's `error`), as Craft of Exile's "Sequencing error" does.
  function problemWithSequence(B, ilvl, steps) {
    if (steps.length === 0) {
      return 'Add a step first.';
    }
    const known = new Set(rules.methodsFor(B, ilvl).map(choice => methodKey(choice.method)));
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      if (!step.method) {
        return `Step ${i + 1} has no method.`;
      }
      if (!known.has(methodKey(step.method))) {
        return `Step ${i + 1}'s method doesn't work on this base or item level.`;
      }
      for (const outcome of [step.onSuccess, step.onFailure]) {
        if (outcome.kind === 'step' && (outcome.step < 0 || outcome.step >= steps.length)) {
          return `Step ${i + 1} goes to a step that doesn't exist.`;
        }
      }
      for (const group of step.conditions.groups) {
        for (const entry of group.entries) {
          if (!B.byId.has(entry.id)) {
            return `Step ${i + 1} checks a mod this base doesn't have.`;
          }
        }
      }
    }
    const reachesEnd = steps.some((step, i) => successFinishes(steps, step, i));
    if (!reachesEnd) {
      return 'No step finishes the item: give one "on success: end", or let the last step go on to the next.';
    }
    return null;
  }

  // The item every craft starts from: a white base, or the fixed one described by `start`.
  function startingItem(B, ilvl, start) {
    if (!start || start.rarity === 'normal') {
      return rules.newItem(B, ilvl, 'normal');
    }
    const item = rules.newItem(B, ilvl, start.rarity);
    for (const startMod of start.mods) {
      const mod = B.byId.get(startMod.id);
      const placed = { m: mod, t: startMod.tier, side: mod.affix };
      if (startMod.fractured) {
        placed.frac = true;
      }
      rules.markStartMod?.(placed, mod);
      item.mods.push(placed);
    }
    return item;
  }

  // What is wrong with a fixed starting item, or null.
  function problemWithStart(B, start) {
    if (!start || start.rarity === 'normal') {
      return null;
    }
    const limits = rules.affixLimits(B, start.rarity);
    const counts = { p: 0, s: 0 };
    const groups = new Set();
    for (const startMod of start.mods) {
      const mod = B.byId.get(startMod.id);
      if (!mod) {
        return 'The starting item has a mod this base doesn\'t have.';
      }
      counts[mod.affix]++;
      for (const group of mod.groups) {
        if (groups.has(group)) {
          return `The starting item has two mods of one kind (${mod.text}).`;
        }
        groups.add(group);
      }
    }
    if (counts.p > limits.p || counts.s > limits.s) {
      return `A ${start.rarity} ${B.item ?? B.name} holds at most ${limits.p} prefixes and ${limits.s} suffixes.`;
    }
    if (start.mods.filter(startMod => startMod.fractured).length > 1) {
      return 'An item has at most one fractured mod.';
    }
    return null;
  }

  // A fresh base at step one. The craft's bill goes on: a craft is everything from one finished item to the next,
  // the bases it threw away included. The base is billed when the first currency goes on it, so a run that stops
  // just after an item is finished doesn't count the next one's base.
  function startCraft(run) {
    run.item = startingItem(run.B, run.ilvl, run.start);
    run.stepIndex = 0;
    run.actionsThisCraft = 0;
    run.baseBilled = false;
  }

  // A run: the item being crafted, where it is in the sequence, and the counts so far. `priceOf(name)` gives a
  // currency's price in the tab's unit; the base is billed as `baseName` once per fresh base.
  function createRun(B, ilvl, steps, { priceOf, baseName, rnd = Math.random, itemsToKeep = 0, start = null }) {
    const wanted = wantedEntries(steps);
    const run = {
      B, ilvl, steps, priceOf, baseName, rnd, itemsToKeep, start,
      helper: { rnd, isWanted: x => isWantedBy(B, wanted, x) },
      item: null, stepIndex: 0, actionsThisCraft: 0, baseBilled: false,
      craftBill: {}, craftCost: 0,
      actions: steps.map(() => 0), passed: steps.map(() => 0),
      totalBill: {}, totalActions: 0, successes: 0, cheapest: Infinity, costliest: 0,
      items: [], error: null,
    };
    startCraft(run);
    return run;
  }

  // One step: its method, its conditions, and where to go next. Returns false when the run must stop.
  function playStep(run) {
    const index = run.stepIndex;
    const step = run.steps[index];
    const before = clone(run.item);
    const result = rules.apply(run.item, step.method, run.helper);
    if (!result.ok) {
      run.error = { step: index, message: result.message, item: before };
      return false;
    }
    addToBill(run, result.spent);
    if (!run.baseBilled) {
      addToBill(run, { [run.baseName]: 1 });
      run.baseBilled = true;
    }
    run.actions[index]++;
    run.totalActions++;
    run.actionsThisCraft++;
    if (conditionsMet(run.item, run.B, step.conditions)) {
      run.passed[index]++;
      goOnSuccess(run, step, index, startCraft);
    } else {
      goOnFailure(run, step, index, startCraft);
    }
    if (run.actionsThisCraft > MAX_ACTIONS_PER_CRAFT) {
      run.error = { step: run.stepIndex, message: `No item finished in ${MAX_ACTIONS_PER_CRAFT.toLocaleString('en')} actions: the sequence may loop forever.`, item: clone(run.item) };
      return false;
    }
    return true;
  }

  // Plays the sequence until `actions` more actions are done, `successes` items are finished in all, or an error.
  // Returns true while the run can go on.
  function runFor(run, { actions, successes = Infinity }) {
    const stopAt = run.totalActions + actions;
    while (run.totalActions < stopAt && run.successes < successes) {
      if (!playStep(run)) {
        return false;
      }
    }
    return run.successes < successes;
  }

  // The sequence in words, one entry per step: { title, lines }.
  function instructions(B, ilvl, steps) {
    const result = [];
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      const lines = [];
      const groups = step.conditions.groups.filter(group => group.entries.length > 0);
      if (groups.length === 0) {
        lines.push(`Then ${successText(steps, step, i)}.`);
      } else {
        lines.push(`Check that the item ${groups.map(group => conditionText(B, ilvl, group)).join(', and ')}.`);
        lines.push(`If so, ${successText(steps, step, i)}.`);
        lines.push(`If not, ${failureText(step)}.`);
      }
      result.push({ title: `Use ${step.method ? methodLabel(B, ilvl, step.method) : '(no method)'}`, lines });
    }
    return result;
  }

  return {
    methodsFor: rules.methodsFor,
    methodBill: rules.methodBill,
    applyMethod: rules.apply,
    methodLabel, problemWithSequence, startingItem, problemWithStart, createRun, runFor, instructions,
    conditionsMet, costsPerSuccess, totalPerSuccess, methodKey, newStep, newConditionGroup, CONDITION_KINDS,
  };
}

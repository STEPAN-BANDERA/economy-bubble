// Tests for the PoE 1 simulator (public/craft1sim.js, on the shared flow in public/craftsim.js):
//
//   npm run test:craftsim
//
// The PoE 2 simulator has its checks in test_craft2.mjs. These play sequences on real PoE 1 bases with real rolls and
// compare what they find with the exact odds of craft.js. Prices are made up and fixed. Needs the data
// (npm run craft:build): public/data/craft/index-poe1.json and its base files.
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const load = name => import(pathToFileURL(path.join(root, 'public', name)).href);
const C = await load('craft.js');
const { poe1Simulator } = await load('craft1sim.js');
const { newStep } = await load('craftsim.js');
const { parseItemText, matchItem } = await load('itemtext.js');

const dataFolder = path.join(root, 'public', 'data', 'craft');
const readJson = file => JSON.parse(fs.readFileSync(path.join(dataFolder, file), 'utf8'));
const index = readJson('index-poe1.json');

let failures = 0;
function check(label, ok, detail = '') {
  if (ok) {
    console.log('ok   ' + label + (detail ? ': ' + detail : ''));
  } else {
    failures++;
    console.log('FAIL ' + label + (detail ? ': ' + detail : ''));
  }
}

function baseNamed(name) {
  const [id] = Object.entries(index.bases).find(([, base]) => base.name === name);
  return C.forBaseItem(C.prepareBase(readJson(`base-${id}.json`), index), null, index);
}

function modNamed(B, text, source = 'base') {
  const mod = B.mods.find(m => m.src === source && m.text === text);
  if (!mod) {
    throw new Error(`${B.name} has no ${source} mod "${text}"`);
  }
  return mod;
}


const ILVL = 84;
const PRICES = { 'Orb of Transmutation': 0.1, 'Orb of Alteration': 0.2, 'Chaos Orb': 1, 'Veiled Chaos Orb': 5, 'Base item': 2 };
const priceOf = name => PRICES[name] ?? 0;
const simulator = poe1Simulator({ fossils: index.fossils, essenceLevels: index.essenceLevels });
const ring = baseNamed('Ring');
const methods = simulator.methodsFor(ring, ILVL);
const methodLabelled = label => {
  const choice = methods.find(candidate => candidate.label === label);
  if (!choice) {
    throw new Error(`no method "${label}" on a ${ring.name}`);
  }
  return choice.method;
};
function step(label, entries = [], onSuccess = null, onFailure = null) {
  const made = newStep();
  made.method = methodLabelled(label);
  if (entries.length) {
    made.conditions.groups = [{ kind: 'and', min: 1, entries }];
  }
  if (onSuccess) {
    made.onSuccess = onSuccess;
  }
  if (onFailure) {
    made.onFailure = onFailure;
  }
  return made;
}

// ---------- the methods ----------
// Each method on a white, a magic and a rare item: none may be unknown to craft.js or crash.
function methodProblem(choice) {
  for (const rarity of ['normal', 'magic', 'rare']) {
    const item = C.newItem(ring, { ilvl: ILVL });
    if (rarity !== 'normal') {
      C.apply(item, rarity === 'magic' ? 'transmute' : 'alch', null, C.mulberry32(3));
    }
    try {
      const result = simulator.applyMethod(item, choice.method, { rnd: C.mulberry32(7), isWanted: () => false });
      if (result.message === 'Unknown action') {
        return 'unknown';
      }
    } catch (error) {
      return error.message;
    }
  }
  return null;
}
const broken = methods.map(choice => [choice.label, methodProblem(choice)]).filter(([, problem]) => problem);
check('every PoE 1 method works on the Workbench\'s engine', broken.length === 0, broken.map(([label, problem]) => `${label}: ${problem}`).join('; '));
check('a ring offers fossils, essences, Harvest and the bench', ['Fossils', 'Essences', 'Harvest', 'Crafting bench'].every(group => methods.some(choice => choice.group === group)));
const ruthlessMethods = poe1Simulator({ fossils: index.fossils, essenceLevels: index.essenceLevels, ruthless: true }).methodsFor(ring, ILVL);
check('Ruthless leaves out what it doesn\'t have', !ruthlessMethods.some(choice => ['vchaos', 'harvest', 'bench', 'iexalt'].includes(choice.method.action))
  && ruthlessMethods.some(choice => choice.method.action === 'chaos'));

// ---------- the odds ----------
// Transmute once, then Alteration until the best life tier: the pass rate is the exact odds of one Alteration.
const life = modNamed(ring, '+# to maximum Life');
const lifeTier = C.bestTierAt(life, ILVL);
const alterForLife = [
  step('Orb of Transmutation'),
  step('Orb of Alteration', [{ id: life.id, minTier: lifeTier }], { kind: 'end' }, { kind: 'loop' }),
];
check('the PoE 1 simulator accepts a sequence that finishes', simulator.problemWithSequence(ring, ILVL, alterForLife) === null);
const alterRun = simulator.createRun(ring, ILVL, alterForLife, { priceOf, baseName: 'Base item', rnd: C.mulberry32(11) });
simulator.runFor(alterRun, { actions: 2e6, successes: 4000 });
const passRate = alterRun.passed[1] / alterRun.actions[1];
const exact = C.odds(C.newItem(ring, { ilvl: ILVL, rarity: 'magic' }), [{ m: life, minTier: lifeTier }], C.MAGIC_COUNTS);
const spread = 4 * Math.sqrt(exact * (1 - exact) / alterRun.actions[1]);
check('Alteration\'s pass rate matches the exact odds', Math.abs(passRate - exact) < spread, `${(passRate * 100).toFixed(2)}% against ${(exact * 100).toFixed(2)}%`);
const expectedCost = 2 + 0.1 + (1 / exact) * 0.2;
const cost = simulator.totalPerSuccess(alterRun);
check('the cost per item counts the base and every Alteration', Math.abs(cost - expectedCost) / expectedCost < 0.1, `${cost.toFixed(2)} against ${expectedCost.toFixed(2)}`);

// ---------- veiled orbs ----------
// A Veiled Chaos Orb is unveiled straight away: no veiled mod is left, and a wanted veiled mod is kept when offered.
const veiledMod = ring.mods.find(m => m.src === 'veiled' && m.affix === 'p');
const veiledRun = simulator.createRun(ring, ILVL, [
  step('Orb of Transmutation'), step('Regal Orb'),
  step('Veiled Chaos Orb, then unveil', [{ id: veiledMod.id, minTier: 0 }], { kind: 'end' }, { kind: 'loop' }),
], { priceOf, baseName: 'Base item', rnd: C.mulberry32(5), itemsToKeep: 20 });
simulator.runFor(veiledRun, { actions: 200000, successes: 200 });
check('Veiled Chaos unveils at once and keeps the wanted mod', veiledRun.error === null && veiledRun.successes === 200
  && veiledRun.items.every(kept => !kept.item.mods.some(x => x.veiled) && kept.item.mods.some(x => x.m === veiledMod)),
  `${veiledMod.text}: ${(veiledRun.passed[2] / veiledRun.actions[2] * 100).toFixed(1)}% of Veiled Chaos Orbs`);

// ---------- the starting item ----------
const fixed = simulator.startingItem(ring, ILVL, { rarity: 'rare', mods: [{ id: life.id, tier: lifeTier, fractured: true }] });
check('a fixed PoE 1 starting item has its mods', fixed.rarity === 'rare' && fixed.mods.length === 1 && fixed.mods[0].frac === true);
check('a magic PoE 1 item with two prefixes is refused', simulator.problemWithStart(ring, {
  rarity: 'magic', mods: [{ id: life.id, tier: 0 }, { id: modNamed(ring, '+# to maximum Mana').id, tier: 0 }],
}) !== null);
const refused = simulator.createRun(ring, ILVL, [step('Regal Orb')], { priceOf, baseName: 'Base item', rnd: C.mulberry32(1) });
simulator.runFor(refused, { actions: 10 });
check('a currency that doesn\'t fit stops the run', refused.error?.step === 0 && refused.totalActions === 0, refused.error?.message);

// ---------- a copied item in either wording ----------
// 3.30 reworded modifiers ("30% increased Rarity of Items found" is "+30% to Item Rarity"), and Craft of Exile's data
// followed on a day of its own: a copied item must match whichever wording it and the data are in.
const CHANGED_WORDINGS = [
  { base: 'Ring', item: 'Ruby Ring', current: '+20% to Item Rarity', older: '20% increased Rarity of Items found',
    currentText: '+#% to Item Rarity', olderText: '#% increased Rarity of Items found' },
  { base: 'Helmet (STR)', item: 'Royal Burgonet', current: 'Enemies within 6 metres have -9% to Chaos Resistance', older: 'Nearby Enemies have -9% to Chaos Resistance',
    currentText: 'Enemies within 6 metres have #% to Chaos Resistance', olderText: 'Nearby Enemies have #% to Chaos Resistance' },
];
function copiedItem(baseItem, line) {
  return ['Item Class: Any', 'Rarity: Rare', 'Test Name', baseItem, '--------', 'Item Level: 86', '--------', line, '--------', 'Hunter Item'].join('\n');
}
for (const wording of CHANGED_WORDINGS) {
  const base = baseNamed(wording.base);
  for (const dataText of [wording.currentText, wording.olderText]) {
    const mods = base.mods.map(m => ([wording.currentText, wording.olderText].includes(m.text) ? { ...m, text: dataText } : m));
    for (const line of [wording.current, wording.older]) {
      const matched = matchItem({ ...base, mods }, parseItemText(copiedItem(wording.item, line), index));
      check(`"${line}" matches data that says "${dataText}"`, matched.unread.length === 0 && matched.mods.length === 1 && matched.mods[0].text === line,
        JSON.stringify(matched.mods));
    }
  }
}

console.log(failures ? `\n${failures} PoE 1 simulator check(s) FAILED` : '\nAll PoE 1 simulator checks passed');
process.exit(failures ? 1 : 0);

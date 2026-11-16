// Crafting regression test: plans a fixed set of crafts (scripts/craft-regression/items.json) at
// frozen prices (prices.json) and compares every plan's cost with the saved baseline
// (baseline.json). Run it after every change to the crafting engine (public/craft.js,
// public/craft-worker.js):
//
//   npm run test:craft            compare with the baseline (exit code 1 on any difference)
//   npm run test:craft -- --update  save the current costs as the new baseline
//
// A plan that got dearer, disappeared or stopped working fails the test. A plan that got cheaper
// fails it too: an engine change that makes a craft cheaper is either a real improvement (check
// the steps, then --update) or a bug that dropped a failure case (an add that "can't" remove a
// wanted mod looks 100% safe). Differences under TOLERANCE are rounding.
//
// It plans the way the page does: one run without fossils (with "prefixes first" and "suffixes
// first" as plans) and one with fossils, keeping the cheaper copy of a plan both make.
// The crafting data (public/data/craft/) is generated locally and not committed: the baseline
// records the data's build date, and a rebuilt data set is reported (costs can move with it).
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const fixtureDir = path.join(here, 'craft-regression');
const baselinePath = path.join(fixtureDir, 'baseline.json');
const TOLERANCE = 0.005; // 0.5%

// import() takes a URL, not a path: a bare Linux path happens to work, but a Windows one ("c:\...")
// reads as a URL with the scheme "c:" and fails, so the path is turned into a file:// URL first.
const craftEngineUrl = pathToFileURL(path.join(root, 'public', 'craft.js')).href;
const { prepareBase, forBaseItem, plan, newItem, apply, gameRulesOf, partialLockOf, partialLockCoversAll } = await import(craftEngineUrl);

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

// simulateGraph stops on a time budget: a frozen clock makes every run identical.
Date.now = () => 0;

const index = readJson(path.join(root, 'public', 'data', 'craft', 'index-poe1.json'));
const { items } = readJson(path.join(fixtureDir, 'items.json'));
const frozenPrices = readJson(path.join(fixtureDir, 'prices.json')).prices;
const price = name => {
  if (name in frozenPrices) {
    return frozenPrices[name];
  }
  return NaN;
};

const preparedBases = new Map();
function baseFor(item) {
  if (!preparedBases.has(item.baseId)) {
    const raw = readJson(path.join(root, 'public', 'data', 'craft', `base-${item.baseId}.json`));
    preparedBases.set(item.baseId, prepareBase(raw, index));
  }
  return forBaseItem(preparedBases.get(item.baseId), item.baseItem, index);
}

// The targets of an item, as the planner takes them.
function targetsFor(B, item) {
  const targets = [];
  for (const [modId, minTier, how] of item.targets) {
    const mod = B.byId.get(modId);
    if (!mod) {
      throw new Error(`${item.name}: mod ${modId} is not in the data for base ${item.baseId}`);
    }
    targets.push({ m: mod, minTier, crafted: how === 'bench', frac: how === 'fractured' });
  }
  return targets;
}

// Every plan's cost for one item: {plan key: {name, cost}}, the cheaper copy when both runs make it.
function planCosts(item) {
  const B = baseFor(item);
  const costs = {};
  const runs = [{ phase: 'base', sidePlans: true }, { phase: 'fossil', sidePlans: false }];
  for (const run of runs) {
    const spec = {
      ilvl: item.ilvl,
      infl: [],
      targets: targetsFor(B, item),
      useFractured: item.targets.some(target => target[2] === 'fractured'),
      supply: {},
      // The page has the Allflame bench off for now (Vesper isn't in the game); the test keeps it on so the
      // baseline still covers that part of the engine.
      options: { allflame: true },
      phase: run.phase,
      sidePlans: run.sidePlans,
    };
    for (const result of plan(B, spec, price, index)) {
      if (result.hidden) {
        continue;
      }
      const cost = result.ok && isFinite(result.cost) ? result.cost : null;
      const previous = costs[result.key];
      if (!previous || (cost != null && (previous.cost == null || cost < previous.cost))) {
        costs[result.key] = { name: result.name, cost };
      }
    }
  }
  return costs;
}

function costText(cost) {
  if (cost == null) {
    return 'no plan';
  }
  return `${Math.round(cost).toLocaleString('en-US')}c`;
}

// Compares one item's plans with its baseline: a list of problems (empty when it matches).
function compareItem(itemName, current, saved) {
  const problems = [];
  for (const [key, before] of Object.entries(saved)) {
    const now = current[key];
    if (!now) {
      problems.push(`"${before.name}" is gone (was ${costText(before.cost)})`);
      continue;
    }
    if (before.cost == null && now.cost == null) {
      continue;
    }
    if (now.cost == null) {
      problems.push(`"${before.name}" no longer works (was ${costText(before.cost)})`);
      continue;
    }
    if (before.cost == null) {
      problems.push(`"${now.name}" works now (${costText(now.cost)}; it had no plan)`);
      continue;
    }
    const change = now.cost / before.cost - 1;
    if (change > TOLERANCE) {
      problems.push(`PRICIER: "${now.name}" ${costText(before.cost)} -> ${costText(now.cost)} (+${(change * 100).toFixed(1)}%)`);
    } else if (change < -TOLERANCE) {
      problems.push(`cheaper: "${now.name}" ${costText(before.cost)} -> ${costText(now.cost)} (${(change * 100).toFixed(1)}%): check its steps, then --update`);
    }
  }
  for (const [key, now] of Object.entries(current)) {
    if (!saved[key]) {
      problems.push(`new plan "${now.name}" (${costText(now.cost)}): --update to keep it`);
    }
  }
  return problems;
}

// The cheapest working plan of an item.
function cheapestPlan(costs) {
  let best = null;
  for (const entry of Object.values(costs)) {
    if (entry.cost != null && (!best || entry.cost < best.cost)) {
      best = entry;
    }
  }
  return best;
}

const update = process.argv.includes('--update');
const baseline = fs.existsSync(baselinePath) ? readJson(baselinePath) : null;
const results = {};
let failed = false;

for (const item of items) {
  const started = performance.now();
  const costs = planCosts(item);
  results[item.name] = costs;
  const seconds = ((performance.now() - started) / 1000).toFixed(0);
  const best = cheapestPlan(costs);
  console.log(`${item.name}\n  cheapest: ${best ? `${best.name}, ${costText(best.cost)}` : 'none'} (${Object.keys(costs).length} plans, ${seconds} s)`);
  if (update) {
    continue;
  }
  const saved = baseline?.items?.[item.name];
  if (!saved) {
    console.log('  no baseline for this item: run with --update');
    failed = true;
    continue;
  }
  const problems = compareItem(item.name, costs, saved);
  if (problems.length) {
    failed = true;
    for (const problem of problems) {
      console.log(`  ${problem}`);
    }
  } else {
    console.log('  ok: every plan within 0.5% of the baseline');
  }
}

// Patch rules (docs/crafting.md, "Patch rules"), checked on the second wand. Each
// check: [what, passed, details].
function patchRuleChecks() {
  const checks = [];
  const covens = { ...index, dataLeague: 'Covens' };
  checks.push(['data without a league keeps the 3.29 Annul rule', gameRulesOf(index).annulRespectsTypeBlock || Boolean(index.dataLeague), '']);
  checks.push(['a league after Allflame drops it', !gameRulesOf(covens).annulRespectsTypeBlock, '']);
  // The game doesn't show which mods a partial lock picked, so the planner only counts on one that holds every mod on
  // its side.
  checks.push(['a 2-lock surely protects 2 prefixes', partialLockCoversAll(2, 2), '']);
  checks.push(['a 2-lock on 3 prefixes might miss one, so it is only a blind gamble', !partialLockCoversAll(3, 2), '']);
  const wand = items[1];
  const raw = readJson(path.join(root, 'public', 'data', 'craft', `base-${wand.baseId}.json`));
  const B = forBaseItem(prepareBase(raw, covens), wand.baseItem, covens);
  const benchMod = flag => B.mods.find(mod => mod.src === 'bench' && mod.meta === flag);
  const lock = benchMod('nchg_pre2');
  checks.push(['the data has 3.30\'s bench: a full lock on a weapon is 4 Divine Orbs and a Sacred Orb',
    JSON.stringify(benchMod('nchg_pre')?.cost) === '[{"Divine Orb":4,"Sacred Orb":1}]', JSON.stringify(benchMod('nchg_pre')?.cost)]);
  if (!lock) {
    checks.push(['the data has 3.30\'s partial locks (npm run craft:build)', false, '']);
    return checks;
  }
  const benchCrafts = B.mods.filter(mod => mod.src === 'bench');
  const unpriced = benchCrafts.filter(mod => mod.tiers.some((tier, index) => Object.keys(mod.cost?.[index] ?? {}).length === 0));
  checks.push(['every tier of every bench craft has a price', unpriced.length === 0, unpriced.map(mod => mod.text).join('; ')]);
  checks.push(['the partial lock is read from its text', JSON.stringify(partialLockOf(lock)) === '{"side":"p","count":2}', '']);
  // Two Annuls after the lock: both protected prefixes stay unless the first Annul takes the lock (1 in 2) and the
  // second then a protected prefix (2 in 3): 1/2 + 1/2 x 1/3 = 2/3.
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const prefixes = B.mods.filter(mod => mod.affix === 'p' && mod.src !== 'bench' && mod.tiers.length).slice(0, 3);
  const runs = 3000;
  let keptBoth = 0;
  for (let run = 0; run < runs; run++) {
    const item = newItem(B, { ilvl: 84, infl: [], rarity: 'rare' });
    for (const mod of prefixes) {
      item.mods.push({ m: mod, t: 0, side: 'p' });
    }
    apply(item, 'bench', { mod: lock, tier: 0 }, rnd);
    const locked = item.mods.filter(x => x.partialLocked).map(x => x.m.id);
    apply(item, 'annul', null, rnd);
    apply(item, 'annul', null, rnd);
    const left = new Set(item.mods.map(x => x.m.id));
    if (locked.length === 2 && locked.every(id => left.has(id))) {
      keptBoth++;
    }
  }
  const share = keptBoth / runs;
  checks.push(['protected prefixes survive two Annuls 2 times in 3', Math.abs(share - 2 / 3) < 0.03, `${(share * 100).toFixed(1)}%`]);
  return checks;
}

// Flasks (2026-12-01): a magic-only base. Its plan is Alteration spam; the planned chance per Alteration must match
// real Alterations; a second prefix and a Regal are refused.
function magicItemChecks() {
  const checks = [];
  const flaskBaseId = Object.keys(index.bases).find(id => index.bases[id].magicOnly && index.bases[id].name === 'Utility Flask');
  if (!flaskBaseId) {
    return [['the crafting data has the Utility Flask base (npm run craft:build)', false, '']];
  }
  const B = prepareBase(readJson(path.join(root, 'public', 'data', 'craft', `base-${flaskBaseId}.json`)), index);
  const prefixes = B.mods.filter(mod => mod.affix === 'p' && mod.tiers.length);
  const target = prefixes[0];
  const tier = target.tiers.length - 1;
  const flaskPrices = name => ({ 'Orb of Transmutation': 0.05, 'Orb of Alteration': 0.15, 'Orb of Augmentation': 0.05 }[name] ?? NaN);
  const [onePlan] = plan(B, { targets: [{ m: target, minTier: tier }], ilvl: 86, infl: [] }, flaskPrices, index);
  const chance = onePlan.ok ? onePlan.steps[1].p : 0;
  checks.push(['a flask is planned with Alterations', onePlan.ok && onePlan.key === 'magic', onePlan.why || '']);
  let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const item = newItem(B, { ilvl: 86, infl: [], rarity: 'normal' });
  apply(item, 'transmute', null, rnd);
  const runs = 40000;
  let hits = 0;
  for (let run = 0; run < runs; run++) {
    apply(item, 'alt', null, rnd);
    if (item.mods.some(mod => mod.m.id === target.id && mod.t >= tier)) {
      hits++;
    }
  }
  const share = hits / runs;
  checks.push(['its chance per Alteration matches real Alterations', Math.abs(share - chance) < Math.max(0.004, chance * 0.15),
    `planned ${(chance * 100).toFixed(2)}%, rolled ${(share * 100).toFixed(2)}%`]);
  const [twoPrefixes] = plan(B, { targets: prefixes.slice(0, 2).map(mod => ({ m: mod, minTier: mod.tiers.length - 1 })), ilvl: 86, infl: [] }, flaskPrices, index);
  checks.push(['a second prefix on a flask is refused', !twoPrefixes.ok, '']);
  checks.push(['a Regal Orb on a flask is refused', !apply(item, 'regal', null, rnd).ok, '']);
  return checks;
}

console.log('\nFlasks (magic-only bases)');
for (const [what, passed, details] of magicItemChecks()) {
  console.log(`  ${passed ? 'ok  ' : 'FAIL'} ${what}${details ? ` (${details})` : ''}`);
  if (!passed) {
    failed = true;
  }
}

console.log('\nPatch rules');
for (const [what, passed, details] of patchRuleChecks()) {
  console.log(`  ${passed ? 'ok  ' : 'FAIL'} ${what}${details ? ` (${details})` : ''}`);
  if (!passed) {
    failed = true;
  }
}

if (baseline && baseline.dataBuilt !== index.built) {
  console.log(`\nNote: the crafting data was built ${index.built}, the baseline on data built ${baseline.dataBuilt}. Costs can move with new data; if the engine didn't change, --update.`);
}

if (update) {
  const saved = { note: 'Plan costs (chaos) at the frozen prices. Written by scripts/craft_regression.mjs --update.', dataBuilt: index.built, items: results };
  fs.writeFileSync(baselinePath, JSON.stringify(saved, null, 1) + '\n');
  console.log(`\nSaved the baseline (${baselinePath}).`);
} else if (failed) {
  console.log('\nFAILED: the crafting engine gives different costs than the baseline.');
  process.exit(1);
} else {
  console.log('\nPassed.');
}

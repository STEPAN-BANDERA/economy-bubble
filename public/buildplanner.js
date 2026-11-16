// The Build maker's "Plan a build" view: the build planner. Choose at least two hard limits (class, ascendancy,
// damage type, weapon, weapon type, playstyle) and it plans the builds that fit, now, in the browser, the way the
// Crafting tab plans an item: workers (public/build-worker.js) run the search in public/buildsearch.js, a quick
// pass over every skill and ascendancy the limits leave, then full plans with the tree and the stage agents
// (public/buildstages.js) for the best few. Cards appear as they are finished.
//
// poe.ninja only reviews the result (how many characters play the pairing) and prices the value plan; it never
// steers the power plan or a stage. Path of Building is the same kind of consultant: scripts can check our numbers
// against it, nothing here reads from it.
import { verifyBuild } from './buildgen.js';
import { STAGES, DEFAULT_WEIGHTS, DEFAULT_TOLERANCE, weightsAreDefault } from './buildstages.js';
import { MIN_LIMITS, LIMIT_IDS, DAMAGE_TYPES, WEAPONS, WEAPON_TYPES, PLAYSTYLES, FULL_PLANS, limitCount, searchSize, requiredUniquesOf,
  chooseForFullPlans, classesOf } from './buildsearch.js';
import { sharedIndex, ideaCard, ideaPlan, chooseIdeaPlan } from './buildideas.js';
import { GEAR_LEVELS, DEFAULT_GEAR_LEVEL } from './buildgear.js';

// Workers: any number from 1 to the browser's threads (the hard cap), 60% of them by default so the rest of the
// machine stays usable.
const DEFAULT_WORKER_SHARE_OF_THREADS = 0.6;
// How long a search takes, for the estimate beside the workers: seconds one worker spends on one quick plan and on one
// full plan (tree, stage agents, gear rounds). Measured in Node on a 32-thread desktop, one thread each, while the
// generator ran beside it (2026-11-25): a quick plan 0.31 s (wide 0.37 s), a full plan 49 to 63 s (Fireball
// Elementalist wide 106 s). A browser, a laptop or threads that share a core can be a few times slower, so the
// estimate is a range up to SLOW_DEVICE_FACTOR times the measured one.
const QUICK_PLAN_SECONDS = { tags: 0.31, wide: 0.37 };
const FULL_PLAN_SECONDS = { tags: 60, wide: 106 };
const SLOW_DEVICE_FACTOR = 3;
const REDRAW_MILLISECONDS = 300; // progress redraws at most this often: hundreds of quick results arrive a second
const TOLERANCE_CHOICES = [0, 0.02, 0.05, 0.1, 0.2];
const WEIGHT_STEP = 0.05;
const WEIGHT_MAX = 1;
const LIMIT_LABELS = { class: 'Class', ascendancy: 'Ascendancy', damage: 'Damage type', weapon: 'Weapon', weaponType: 'Weapon type', playstyle: 'Playstyle' };

let X; // helpers from buildmaker.js
const P = {
  status: 'idle', // idle -> loading -> ready | failed
  index: null,
  limits: null, wide: false, weights: null, tolerance: null, gearLevel: null, workerLimit: null,
  job: null,
  workers: [],
  redrawTimer: null,
};
let jobCounter = 0;

// ---------- saved choices ----------
function loadChoices() {
  if (P.limits !== null) {
    return;
  }
  const saved = X.store.get('buildPlanner', {});
  P.limits = {};
  for (const id of LIMIT_IDS) {
    P.limits[id] = typeof saved.limits?.[id] === 'string' ? saved.limits[id] : null;
  }
  P.limits.uniques = savedRequiredUniques(saved.limits?.uniques);
  P.wide = saved.wide === true;
  P.weights = { ...DEFAULT_WEIGHTS };
  for (const stage of STAGES) {
    const weight = saved.weights?.[stage.id];
    if (typeof weight === 'number' && weight >= 0 && weight <= WEIGHT_MAX) {
      P.weights[stage.id] = weight;
    }
  }
  P.tolerance = TOLERANCE_CHOICES.includes(saved.tolerance) ? saved.tolerance : DEFAULT_TOLERANCE;
  P.gearLevel = GEAR_LEVELS[saved.gearLevel] ? saved.gearLevel : DEFAULT_GEAR_LEVEL;
  P.workerLimit = isAllowedWorkerCount(saved.workerLimit) ? saved.workerLimit : null;
}

// The saved "Include these items" names that the mechanics still know (a league's data can drop or rename one).
function savedRequiredUniques(saved) {
  const kept = [];
  if (!Array.isArray(saved)) {
    return kept;
  }
  const known = new Set(P.index.uniques.map(unique => unique.name));
  for (const name of saved) {
    if (typeof name === 'string' && known.has(name) && !kept.includes(name)) {
      kept.push(name);
    }
  }
  return kept;
}

function saveChoices() {
  X.store.set('buildPlanner', { limits: P.limits, wide: P.wide, weights: P.weights, tolerance: P.tolerance, gearLevel: P.gearLevel,
    workerLimit: P.workerLimit });
}

function setLimit(id, value) {
  P.limits[id] = value || null;
  if (id === 'class' && value && P.limits.ascendancy && !ascendancyIsOfClass(P.limits.ascendancy, value)) {
    P.limits.ascendancy = null;
  }
  if (id === 'ascendancy' && value) {
    P.limits.class = classOfAscendancy(value);
  }
  saveChoices();
  X.rerender();
}

// For the site search: sets the weapon limit and leaves the others, also before the planner was ever drawn.
export function showPlannerWeapon(store, weaponId) {
  if (P.limits !== null) {
    P.limits.weapon = weaponId;
  }
  const saved = store.get('buildPlanner', {});
  store.set('buildPlanner', { ...saved, limits: { ...saved.limits, weapon: weaponId } });
}

function ascendancyIsOfClass(ascendancyName, className) {
  return classOfAscendancy(ascendancyName) === className;
}

function classOfAscendancy(ascendancyName) {
  const ascendancy = P.index.ascendancies.find(entry => entry.name === ascendancyName);
  return ascendancy ? ascendancy.baseClass : null;
}

// ---------- the view ----------
export function plannerView(helpers) {
  X = helpers;
  if (P.status === 'idle') {
    P.status = 'loading';
    sharedIndex(helpers).then(index => {
      P.index = index;
      P.status = 'ready';
      X.rerender();
    }, error => {
      P.status = 'failed';
      P.error = error.message;
      X.rerender();
    });
  }
  if (P.status === 'loading') {
    return [X.el('p', { class: 'muted' }, 'Loading the game\'s mechanics…')];
  }
  if (P.status === 'failed') {
    return [X.el('p', { class: 'empty' }, 'The mechanics didn\'t load (' + P.error + '). Run npm run builds:build.')];
  }
  loadChoices();
  return [plannerIntro(), limitsSection(), stagesSection(), startSection(), resultsSection()];
}

function plannerIntro() {
  return X.el('div', { class: 'bm-intro' },
    X.el('p', {},
      'Pick at least ', String(MIN_LIMITS), ' limits and the planner composes the builds that fit, now: every skill and ascendancy they leave is planned ',
      'quickly, then the best ', String(FULL_PLANS), ' get a passive tree and a round of trades between the stages below. Pieces whose tags can\'t reach a build ',
      '(cold lines on a fire build, axe lines on a staff) are skipped rather than measured.'),
    X.el('p', { class: 'muted' },
      'Scores compare builds; they are not DPS. poe.ninja only says how many play each result and prices the value plan.'));
}

function limitsSection() {
  const index = P.index;
  const ascendancyOptions = [];
  for (const ascendancy of index.ascendancies) {
    if (!P.limits.class || ascendancy.baseClass === P.limits.class) {
      ascendancyOptions.push({ id: ascendancy.name, label: ascendancy.name });
    }
  }
  const classOptions = classesOf(index).map(name => ({ id: name, label: name }));
  const pickers = [
    limitPicker('class', classOptions),
    limitPicker('ascendancy', ascendancyOptions),
    limitPicker('damage', DAMAGE_TYPES),
    limitPicker('weapon', WEAPONS),
    limitPicker('weaponType', WEAPON_TYPES),
    limitPicker('playstyle', PLAYSTYLES),
  ];
  return X.el('section', { class: 'bm-planner-limits', 'aria-label': 'Hard limits' },
    X.el('h3', {}, 'Limits'),
    X.el('div', { class: 'bm-planner-grid' }, pickers),
    includeItemsSection(),
    X.el('label', { class: 'check', title: 'Ignore the tags: plan skills that reach the damage type or playstyle only through conversion or an ailment, try every unique on each ascendancy\'s build, and measure every tree node. Several times slower.' },
      X.el('input', { type: 'checkbox', checked: P.wide, onchange: event => { P.wide = event.target.checked; saveChoices(); X.rerender(); } }),
      'Wide search (ignore the tags, much slower)'));
}

// ---------- "Include these items": uniques every planned build must wear ----------
// Typed in, with the mechanics' uniques suggested as you type; each added name is a chip that removes it. Every build
// wears them from the start and keeps them through the agents and gear rounds (public/buildgen.js,
// withRequiredUniques); a weapon plan they can't share (a staff with a shield, a two-handed sword on an axe plan) is
// skipped. They count as one limit.
function includeItemsSection() {
  const chosen = requiredUniquesOf(P.limits);
  const listId = 'bm-planner-unique-names';
  const input = X.el('input', { type: 'text', list: listId, placeholder: 'Type a unique\u2019s name', 'aria-label': 'Unique to include',
    onchange: event => addRequiredUnique(event.target.value),
    onkeydown: event => {
      if (event.key === 'Enter') {
        event.preventDefault();
        addRequiredUnique(event.target.value);
      }
    } });
  const chips = [];
  for (const name of chosen) {
    chips.push(X.el('span', { class: 'bm-include-chip' }, name,
      X.el('button', { type: 'button', class: 'bm-include-remove', 'aria-label': 'Remove ' + name, title: 'Remove', onclick: () => removeRequiredUnique(name) }, '\u00d7')));
  }
  const summaryCount = chosen.length > 0 ? X.plural(chosen.length, 'item') : 'none';
  return X.el('details', { class: 'bm-include', open: P.includeOpen || chosen.length > 0, ontoggle: event => { P.includeOpen = event.target.open; } },
    X.el('summary', {}, X.el('span', { class: 'bm-list-label' }, 'Include these items'), ' ', X.el('span', { class: 'muted' }, summaryCount)),
    X.el('p', { class: 'muted' }, 'Uniques every planned build must wear. Weapons they can\u2019t be worn with are skipped, and they count as one limit.'),
    X.el('div', { class: 'bm-include-row' }, input, X.el('datalist', { id: listId }, uniqueNameOptions())),
    P.includeMessage ? X.el('p', { class: 'empty' }, P.includeMessage) : null,
    chips.length > 0 ? X.el('div', { class: 'bm-include-chips' }, chips) : null);
}

// The suggestions: every unique the mechanics know, by name, with its kind beside it. Built once per index.
function uniqueNameOptions() {
  if (P.uniqueOptionsIndex !== P.index) {
    const seen = new Set();
    const entries = [];
    for (const unique of P.index.uniques) {
      if (!seen.has(unique.name)) {
        seen.add(unique.name);
        entries.push(unique);
      }
    }
    entries.sort((first, second) => first.name.localeCompare(second.name));
    P.uniqueOptions = entries.map(unique => ({ value: unique.name, label: unique.category }));
    P.uniqueOptionsIndex = P.index;
  }
  return P.uniqueOptions.map(option => X.el('option', { value: option.value }, option.label));
}

// Adds a typed name when it is a known unique (any letter case), once.
function addRequiredUnique(typed) {
  const text = (typed || '').trim();
  if (!text) {
    return;
  }
  const unique = P.index.uniques.find(entry => entry.name.toLowerCase() === text.toLowerCase());
  if (!unique) {
    P.includeMessage = 'No unique called \u201c' + text + '\u201d: pick one of the suggestions.';
    X.rerender();
    return;
  }
  P.includeMessage = null;
  const chosen = requiredUniquesOf(P.limits);
  if (!chosen.includes(unique.name)) {
    P.limits.uniques = [...chosen, unique.name];
    saveChoices();
  }
  P.includeOpen = true;
  X.rerender();
}

function removeRequiredUnique(name) {
  P.limits.uniques = requiredUniquesOf(P.limits).filter(other => other !== name);
  P.includeMessage = null;
  saveChoices();
  X.rerender();
}

function limitPicker(id, options) {
  const choices = [X.el('option', { value: '', selected: !P.limits[id] }, 'Any')];
  for (const option of options) {
    choices.push(X.el('option', { value: option.id, selected: P.limits[id] === option.id }, option.label));
  }
  return X.el('label', { class: 'bm-planner-limit' },
    X.el('span', { class: 'bm-list-label' }, LIMIT_LABELS[id]),
    X.el('select', { onchange: event => setLimit(id, event.target.value) }, choices));
}

function stagesSection() {
  const rows = [];
  for (const stage of STAGES) {
    const weight = P.weights[stage.id];
    rows.push(X.el('label', { class: 'bm-planner-stage', title: stage.title },
      X.el('span', { class: 'bm-list-label' }, stage.label),
      X.el('input', { type: 'range', min: '0', max: String(WEIGHT_MAX), step: String(WEIGHT_STEP), value: String(weight),
        'aria-label': stage.label + ' weight', onchange: event => { P.weights[stage.id] = Number(event.target.value); saveChoices(); X.rerender(); } }),
      X.el('span', { class: 'bm-planner-weight' }, weight.toFixed(2))));
  }
  const toleranceChoices = [];
  for (const tolerance of TOLERANCE_CHOICES) {
    toleranceChoices.push(X.el('option', { value: String(tolerance), selected: tolerance === P.tolerance }, Math.round(tolerance * 100) + '%'));
  }
  const reset = weightsAreDefault(P.weights)
    ? X.el('span', { class: 'muted' }, 'These are the power score\'s own weights.')
    : X.el('button', { type: 'button', class: 'linklike', onclick: () => { P.weights = { ...DEFAULT_WEIGHTS }; saveChoices(); X.rerender(); } }, 'Back to the power score\'s weights');
  return X.el('section', { class: 'bm-planner-stages', 'aria-label': 'Stages' },
    X.el('h3', {}, 'Stages'),
    X.el('p', { class: 'muted' },
      'Each stage is an agent with its own measure; the weights say how much each counts in the total. After the plan is composed the agents take turns, ',
      'in this order, proposing one swap each (a support, a unique, an aura, a flask). A swap goes through when the total rises and every earlier stage keeps ',
      'at least its share below of what it had.'),
    X.el('div', { class: 'bm-planner-grid' }, rows),
    X.el('label', { class: 'bm-planner-limit' },
      X.el('span', { class: 'bm-list-label' }, 'An earlier stage may lose'),
      X.el('select', { onchange: event => { P.tolerance = Number(event.target.value); saveChoices(); X.rerender(); } }, toleranceChoices)),
    gearLevelChoice(),
    reset);
}

// How good the solved rare items are: their affixes' tiers below the best an item level 84 base rolls. The generated
// ideas are planned at Endgame.
function gearLevelChoice() {
  const options = [];
  for (const [id, level] of Object.entries(GEAR_LEVELS)) {
    const below = level.tiersBelowTop === 0 ? 'top tier' : level.tiersBelowTop + ' below the top tier';
    options.push(X.el('option', { value: id, selected: id === P.gearLevel }, level.label + ' (' + below + ')'));
  }
  return X.el('label', { class: 'bm-planner-limit', title: 'Rare items are filled affix by affix from the Crafting tab’s modifiers: resistances capped, attribute requirements met, then whatever helps most' },
    X.el('span', { class: 'bm-list-label' }, 'Rare gear'),
    X.el('select', { onchange: event => { P.gearLevel = event.target.value; saveChoices(); X.rerender(); } }, options));
}

function startSection() {
  const count = limitCount(P.limits);
  const size = searchSize(P.index, P.limits, P.wide);
  const running = P.job && !P.job.finished;
  const enough = count >= MIN_LIMITS;
  let note;
  if (!enough) {
    note = 'Choose ' + (MIN_LIMITS - count) + ' more limit' + (MIN_LIMITS - count === 1 ? '' : 's') + ' to start (an ascendancy counts as two: it names the class too; a weapon and its weapon type count once).';
  } else if (size.pairs === 0) {
    note = 'Nothing fits these limits' + (P.wide ? '.' : '; the wide search also tries skills that only reach them through conversion or an ailment.');
  } else {
    note = X.plural(size.variants.length, 'skill variant') + ' × ' + size.ascendancies.length + (size.ascendancies.length === 1 ? ' ascendancy' : ' ascendancies') + ' = ' + size.pairs.toLocaleString() + ' quick plans. '
      + timeEstimateText(size.pairs, P.wide);
  }
  const startButton = X.el('button', { type: 'button', class: 'primary', disabled: !enough || size.pairs === 0 || running, onclick: () => startJob(size) }, 'Plan builds');
  const stopButton = running ? X.el('button', { type: 'button', class: 'ghost', onclick: stopJob }, 'Stop') : null;
  return X.el('div', { class: 'bm-planner-start' }, startButton, stopButton, workerChoice(running), X.el('span', { class: 'muted' }, ' ', note));
}

// How many workers plan at once: 1 to the browser's threads, 60% of them unless chosen. Takes effect on the next run.
function workerChoice(running) {
  const threads = availableThreadCount();
  return X.el('label', { class: 'bm-planner-workers', title: 'Planning threads, 1 to ' + threads + ' (this device’s threads). The default, ' + defaultWorkerCount() + ', leaves the rest of the machine free.' },
    'Workers ',
    X.el('input', { type: 'number', min: '1', max: String(threads), step: '1', value: String(workerCount()), disabled: running,
      'aria-label': 'Workers', onchange: event => setWorkerLimit(event.target.value) }),
    X.el('span', { class: 'muted' }, ' of ' + threads));
}

// Seconds a search of this many quick plans takes with this many workers: the quick plans shared between the workers,
// then the full plans, each one worker's task, so with fewer workers than full plans they run in rounds.
function estimatedSeconds(quickPlanCount, wide, workers) {
  const mode = wide ? 'wide' : 'tags';
  const quick = quickPlanCount * QUICK_PLAN_SECONDS[mode] / workers;
  const fullRounds = Math.ceil(FULL_PLANS / workers);
  return quick + fullRounds * FULL_PLAN_SECONDS[mode];
}

// A duration's number and unit: minutes up to 90, hours past that.
function durationParts(seconds) {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 90) {
    return { amount: minutes, unit: 'min' };
  }
  return { amount: Math.round(minutes / 6) / 10, unit: 'h' };
}

// "About 1 to 3 min with 19 workers": the measured time to a slow device's, in one unit when both share it.
function rangeText(quickPlanCount, wide, workers) {
  const seconds = estimatedSeconds(quickPlanCount, wide, workers);
  const low = durationParts(seconds);
  const high = durationParts(seconds * SLOW_DEVICE_FACTOR);
  if (low.unit === high.unit) {
    return low.amount === high.amount ? low.amount + ' ' + low.unit : low.amount + ' to ' + high.amount + ' ' + high.unit;
  }
  return low.amount + ' ' + low.unit + ' to ' + high.amount + ' ' + high.unit;
}

function timeEstimateText(quickPlanCount, wide) {
  const workers = workerCount();
  const threads = availableThreadCount();
  const others = [];
  if (workers !== 2 && threads >= 2) {
    others.push('2 workers: ' + rangeText(quickPlanCount, wide, 2));
  }
  if (workers !== threads) {
    others.push('all ' + threads + ': ' + rangeText(quickPlanCount, wide, threads));
  }
  const comparison = others.length > 0 ? ' (' + others.join('; ') + ')' : '';
  return 'About ' + rangeText(quickPlanCount, wide, workers) + ' with ' + X.plural(workers, 'worker') + comparison
    + '. Rough: measured on a desktop; a laptop or threads sharing a core run slower, and more workers than full plans ('
    + FULL_PLANS + ') speed up only the quick pass.';
}

function setWorkerLimit(value) {
  const count = Math.round(Number(value));
  if (count === defaultWorkerCount() || !isAllowedWorkerCount(count)) {
    P.workerLimit = null;
  } else {
    P.workerLimit = count;
  }
  saveChoices();
  X.rerender();
}

function resultsSection() {
  const job = P.job;
  if (!job) {
    return null;
  }
  const nodes = [X.el('p', { class: 'muted', id: 'bm-planner-progress' }, progressText(job))];
  if (job.error) {
    nodes.push(X.el('p', { class: 'empty' }, 'The planner failed: ' + job.error));
  }
  if (job.anyPriced) {
    nodes.push(planSwitch());
  }
  const cards = [];
  const showingValue = ideaPlan() === 'value';
  for (const card of job.cards) {
    const sections = [stagesBlock(card), agentsBlock(card), gearRoundsBlock(card), tagsBlock(card)];
    if (showingValue && card.value && !card.value.sameAsPower) {
      sections.unshift(X.el('p', { class: 'muted bm-planner-tags' }, 'The stages and agents below describe the power plan; the value plan above swapped uniques for cheaper ones.'));
    }
    cards.push(ideaCard(card, 'bm-planned', sections));
  }
  if (job.finished && job.cards.length === 0 && !job.error) {
    nodes.push(X.el('p', { class: 'empty' }, 'No build kept these limits (a damage type needs a quarter of the finished build\'s damage).'));
  }
  return X.el('section', { class: 'bm-results', 'aria-label': 'Planned builds' },
    X.el('h3', {}, job.finished ? X.plural(job.cards.length, 'planned build') : 'Planning…'), nodes,
    X.el('div', { class: 'bm-cards' }, cards));
}

function progressText(job) {
  const seconds = Math.round(((job.finishedAt || Date.now()) - job.started) / 1000);
  if (job.stopped) {
    return 'Stopped after ' + seconds + ' s.';
  }
  if (job.phase === 'quick') {
    return 'Quick pass: ' + job.quickDone.toLocaleString() + ' of ' + job.quickTotal.toLocaleString() + ' plans (' + seconds + ' s, ' + X.plural(job.workerCount, 'worker') + ')…';
  }
  if (!job.finished) {
    return 'Full plans with tree and stage agents: ' + job.fullDone + ' of ' + job.fullTotal + ' (' + seconds + ' s)…';
  }
  return 'Planned ' + job.quickDone.toLocaleString() + ' quick plans and ' + job.fullTotal + ' full plans in ' + seconds + ' s.';
}

function planSwitch() {
  const current = ideaPlan();
  const buttons = [];
  for (const choice of [{ id: 'power', label: 'Power plan', title: 'Pieces chosen by the stages alone; prices never weighed' },
    { id: 'value', label: 'Value plan', title: 'Uniques chosen for their gain over their poe.ninja price' }]) {
    const on = current === choice.id;
    buttons.push(X.el('button', { type: 'button', class: 'bm-band-toggle' + (on ? ' on' : ''), 'aria-pressed': on ? 'true' : 'false', title: choice.title, onclick: () => chooseIdeaPlan(choice.id) }, choice.label));
  }
  return X.el('div', { class: 'bm-bands', role: 'group', 'aria-label': 'Which plan the cards show' }, buttons);
}

// Each stage's value on the finished build, and how the agents moved it.
function stagesBlock(card) {
  const items = [];
  for (const stage of STAGES) {
    const value = card.stages[stage.id];
    const before = card.stagesBefore?.[stage.id];
    const moved = before ? value / before : 1;
    const change = Math.abs(moved - 1) >= 0.005 ? ' (' + signedPercent(moved) + ')' : '';
    items.push(X.el('li', { title: stage.title + (card.weights[stage.id] > 0 ? '' : '; weight 0, so it only watches') },
      stage.label + ' ' + stageText(stage.id, value, card) + change));
  }
  return X.el('div', { class: 'bm-list' }, X.el('span', { class: 'bm-list-label' }, 'Stages'), X.el('ul', {}, items));
}

function stageText(stageId, value, card) {
  if (stageId === 'ehp') {
    return value.toFixed(1) + '× (max hit ' + Math.round(card.maxHit / 100) * 100 + ', +' + card.recovery.toLocaleString() + '/s)';
  }
  if (stageId === 'rarity') {
    return '+' + card.itemRarity + '% rarity' + (card.itemQuantity ? ', +' + card.itemQuantity + '% quantity' : '');
  }
  if (stageId === 'speed') {
    return '+' + card.movementSpeed + '% movement';
  }
  return value.toFixed(value >= 10 ? 0 : 2) + '×';
}

function signedPercent(ratio) {
  const percent = Math.round((ratio - 1) * 100);
  return (percent >= 0 ? '+' : '') + percent + '%';
}

const FIELD_WORDS = { supports: 'support', notables: 'ascendancy notable', uniques: 'unique', buffs: 'aura, curse or Offering', flasks: 'flask' };

// The agents' accepted swaps, in order.
function agentsBlock(card) {
  if (!card.negotiation || card.negotiation.length === 0) {
    return X.el('div', { class: 'bm-list' }, X.el('span', { class: 'bm-list-label' }, 'Agents'), X.el('ul', {}, X.el('li', { class: 'muted' }, 'no swap raised the total')));
  }
  const items = [];
  for (const entry of card.negotiation) {
    const stage = STAGES.find(candidate => candidate.id === entry.agent);
    const what = swapText(entry);
    const effects = [];
    for (const other of STAGES) {
      const ratio = entry.changes[other.id];
      if (Math.abs(ratio - 1) >= 0.005) {
        effects.push(other.label.toLowerCase() + ' ' + signedPercent(ratio));
      }
    }
    items.push(X.el('li', {}, X.el('strong', {}, stage ? stage.label : entry.agent), ': ', what, effects.length ? X.el('span', { class: 'muted' }, ' (' + effects.join(', ') + ')') : null));
  }
  return X.el('div', { class: 'bm-list', title: 'Swaps the stage agents agreed on, in order' }, X.el('span', { class: 'bm-list-label' }, 'Agents'), X.el('ul', {}, items));
}

// The gear rounds' changes (public/buildrevisit.js, improveGear): each slot revisited with the set as it stood.
function gearRoundsBlock(card) {
  const label = X.el('span', { class: 'bm-list-label' }, 'Gear rounds');
  const title = 'After the agents, every gear slot and jewel socket was tried again with the rest of the build as it was: each unique that fits it (whatever it costs), or a rare in place of a unique, with the other rares solved again';
  if (!card.gearRounds || card.gearRounds.length === 0) {
    return X.el('div', { class: 'bm-list', title }, label, X.el('ul', {}, X.el('li', { class: 'muted' }, 'nothing in any slot beat the gear it had')));
  }
  const items = [];
  for (const entry of card.gearRounds) {
    const what = entry.removed ? entry.added + ' for ' + entry.removed : entry.added + ' (added)';
    items.push(X.el('li', {}, X.el('strong', {}, entry.slot), ': ', what,
      X.el('span', { class: 'muted' }, ' (total +' + (entry.change * 100).toFixed(1) + '%, round ' + entry.round + ')')));
  }
  return X.el('div', { class: 'bm-list', title }, label, X.el('ul', {}, items));
}

function swapText(entry) {
  const word = FIELD_WORDS[entry.field] || entry.field;
  const removed = entry.removed ? entry.removed.replace(/ Support$/, '') : null;
  const added = entry.added ? entry.added.replace(/ Support$/, '') : null;
  if (removed && added) {
    return added + ' for ' + removed;
  }
  if (added) {
    return added + ' (' + word + ' added)';
  }
  return removed + ' dropped';
}

function tagsBlock(card) {
  if (!card.tagsSkipped) {
    return null;
  }
  if (card.wide) {
    return X.el('p', { class: 'muted bm-planner-tags' }, 'Wide search: nothing was skipped by tags.');
  }
  const parts = [];
  for (const entry of card.tagsSkipped) {
    if (entry.skipped > 0) {
      parts.push(entry.skipped.toLocaleString() + ' of ' + (entry.kept + entry.skipped).toLocaleString() + ' ' + entry.kind);
    }
  }
  return X.el('p', { class: 'muted bm-planner-tags', title: 'Pieces none of whose effects could reach this build, so the planner never measured them' },
    'Skipped by tags: ' + parts.join(', ') + '.');
}

// ---------- running a search ----------
function availableThreadCount() {
  if (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) {
    return navigator.hardwareConcurrency;
  }
  return 2;
}

function defaultWorkerCount() {
  const share = Math.floor(availableThreadCount() * DEFAULT_WORKER_SHARE_OF_THREADS);
  return Math.max(1, share);
}

function isAllowedWorkerCount(count) {
  return Number.isInteger(count) && count >= 1 && count <= availableThreadCount();
}

// The chosen count, or the default when none is chosen (or the saved one is more than this device has).
function workerCount() {
  if (isAllowedWorkerCount(P.workerLimit)) {
    return P.workerLimit;
  }
  return defaultWorkerCount();
}

function ensureWorkers(count) {
  while (P.workers.length < count) {
    P.workers.push({ worker: new Worker('build-worker.js', { type: 'module' }), busy: false });
  }
}

function stopWorkers() {
  for (const entry of P.workers) {
    entry.worker.terminate();
  }
  P.workers = [];
}

// The unique prices the buildmaker loaded, for the value plan, or null when there are none.
function pricesForWorkers() {
  const prices = X.prices?.();
  const divineChaos = X.divineChaos?.();
  if (!prices || prices.size === 0 || !divineChaos) {
    return null;
  }
  const chaosByName = {};
  for (const [name, entry] of prices) {
    chaosByName[name] = entry.chaos;
  }
  return { chaosByName, divineChaos, key: prices.size + '|' + divineChaos };
}

function startJob(size) {
  stopWorkers();
  const count = workerCount();
  ensureWorkers(count);
  jobCounter += 1;
  const limits = { ...P.limits };
  const job = {
    id: jobCounter, limits, wide: P.wide, weights: { ...P.weights }, tolerance: P.tolerance, gearLevel: P.gearLevel,
    variants: new Map(size.variants.map(variant => [variant.key, variant])),
    ascendancies: size.ascendancies.map(ascendancy => ascendancy.name),
    queue: [], phase: 'quick', quickResults: [], quickDone: 0, quickTotal: size.pairs, partialDone: new Map(),
    fullDone: 0, fullTotal: 0, cards: [], started: Date.now(), finished: false, stopped: false, error: null,
    workerCount: count, prices: pricesForWorkers(), anyPriced: false, inFlight: 0,
  };
  for (const variant of size.variants) {
    job.queue.push({ type: 'quick', variant, ascendancies: job.ascendancies, limits, weights: job.weights, wide: job.wide });
  }
  P.job = job;
  for (const entry of P.workers) {
    feedWorker(job, entry);
  }
  X.rerender();
}

function stopJob() {
  const job = P.job;
  if (!job) {
    return;
  }
  job.stopped = true;
  job.finished = true;
  job.finishedAt = Date.now();
  stopWorkers();
  X.rerender();
}

let taskCounter = 0;
function feedWorker(job, entry) {
  if (job.finished || P.job !== job) {
    return;
  }
  const task = job.queue.shift();
  if (!task) {
    entry.busy = false;
    maybeNextPhase(job);
    return;
  }
  taskCounter += 1;
  const taskId = taskCounter;
  entry.busy = true;
  job.inFlight += 1;
  entry.worker.onmessage = event => onWorkerMessage(job, entry, task, taskId, event.data);
  entry.worker.onerror = event => {
    job.inFlight -= 1;
    job.error = event.message || 'a planner worker crashed';
    feedWorker(job, entry);
    scheduleRedraw();
  };
  entry.worker.postMessage({ id: taskId, task });
}

function onWorkerMessage(job, entry, task, taskId, data) {
  if (data.id !== taskId || P.job !== job) {
    return;
  }
  if (data.progress) {
    job.partialDone.set(taskId, data.progress.done);
    updateQuickDone(job);
    scheduleRedraw();
    return;
  }
  job.inFlight -= 1;
  job.partialDone.delete(taskId);
  if (data.error) {
    job.error = data.error;
  } else if (task.type === 'quick') {
    job.quickResults.push(...data.result);
    job.finishedQuick = (job.finishedQuick || 0) + task.ascendancies.length;
  } else if (data.result) {
    addCard(job, data.result);
  }
  if (task.type === 'full') {
    job.fullDone += 1;
  }
  updateQuickDone(job);
  feedWorker(job, entry);
  scheduleRedraw();
}

function updateQuickDone(job) {
  let partial = 0;
  for (const done of job.partialDone.values()) {
    partial += done;
  }
  job.quickDone = Math.min(job.quickTotal, (job.finishedQuick || 0) + (job.phase === 'quick' ? partial : 0));
}

// When the quick pass is done, the best few get full plans; when those are done, the search is.
function maybeNextPhase(job) {
  if (job.queue.length > 0 || job.inFlight > 0 || job.finished) {
    return;
  }
  if (job.phase === 'quick') {
    job.phase = 'full';
    const chosen = chooseForFullPlans(job.quickResults, FULL_PLANS);
    job.fullTotal = chosen.length;
    for (const pick of chosen) {
      job.queue.push({ type: 'full', variant: job.variants.get(pick.variantKey), ascendancy: pick.ascendancy, limits: job.limits,
        weights: job.weights, tolerance: job.tolerance, wide: job.wide, gearLevel: job.gearLevel, prices: job.prices });
    }
    if (chosen.length > 0) {
      for (const entry of P.workers) {
        if (!entry.busy) {
          feedWorker(job, entry);
        }
      }
      return;
    }
  }
  job.finished = true;
  job.finishedAt = Date.now();
  scheduleRedraw();
}

// A finished full plan as a card: poe.ninja's player count for its pairing, and the planner's settings so its
// "why" plans the same tree.
function addCard(job, result) {
  const verdict = verifyBuild(result.ascendancy, result.skill, X.populations?.() || {});
  const card = {
    ...result, planned: true, weights: job.weights, wide: job.wide, variantKey: result.variant.key,
    ailment: result.variant.ailment || null, players: verdict.players, band: verdict.band.id, pastPlayers: 0,
    leagueUrl: X.leagueUrl?.() || '',
  };
  // The card's score is the planner's total, so the value plan's "share of full power" compares like with like.
  card.score = result.total;
  if (result.value) {
    card.value = { ...result.value, score: result.value.total };
    job.anyPriced = true;
  }
  job.cards.push(card);
  job.cards.sort((first, second) => second.total - first.total || first.ascendancy.localeCompare(second.ascendancy) || first.skill.localeCompare(second.skill));
}

function scheduleRedraw() {
  if (P.redrawTimer !== null) {
    return;
  }
  P.redrawTimer = setTimeout(() => {
    P.redrawTimer = null;
    if (P.job && !P.job.finished) {
      const line = typeof document !== 'undefined' ? document.getElementById('bm-planner-progress') : null;
      if (line && P.job.phase === 'quick') {
        line.textContent = progressText(P.job); // the quick pass only moves the progress line
        return;
      }
    }
    X.rerender();
  }, REDRAW_MILLISECONDS);
}

// Build maker (PoE 2) tab: choose what you know (a skill, a class, a damage type, or nothing) and get whole builds in
// seconds: supports, gear, passive tree, ascendancy and Spirit buffs. Each card can be changed in place: leave a piece
// out or insist on a unique, and that build is planned again. The planning is build2gen.js and build2search.js, run in
// build2-worker.js; this file loads the data and draws the tab.
import { CHARGE_KINDS_POE2, DAMAGE_TYPES, ITEM_CLASSES_POE2 } from './definitions.js';
import { prepareMechanics2, treeOfClass, ascendancyTreeOf, treeAsDrawn, ascendanciesOf, GEAR_LEVELS2, DEFAULT_FOCUS, BOSS, ENDGAME_BAR, FIGHT_SECONDS, SUPPORT_SOCKETS } from './build2gen.js';
import { PLAYSTYLES2, CARDS_SHOWN, emptyLimits, skillWeaponPairs, allowedAscendancies, weaponOptions, plannableSkills,
  chooseForFullPlans2 } from './build2search.js';
import { treeView } from './buildtreeview.js';
import { encodePathOfBuildingCode } from './pobimport.js';
import { copyText } from './poblayout.js';
import { pathOfBuilding2View, openPlanInView } from './pob2view.js';
import { fetchBuildFile } from './builddata.js';
import { loadCraftGear2 } from './craftdata.js';
import { uniqueTradeUrl } from './tradelinks.js';

const WIKI = 'https://www.poe2wiki.net/wiki/';
const WORKER_SHARE_OF_THREADS = 0.6; // leaves the rest of the machine usable
const REDRAW_MILLISECONDS = 250;
const FOCUS_STEP = 0.05;
const FOCUS_RANGE = { min: 0.25, max: 0.75 };
const VIEWS = [
  { id: 'plan', label: 'Plan a build', title: 'Choose as much or as little as you like and get whole builds in seconds' },
  { id: 'pob', label: 'Path of Building', title: 'Paste a Path of Building (PoE 2) code, or open one of our plans, to see its gear, stats, trees and gems' },
  { id: 'played', label: 'What people play', title: 'The most played ascendancies on poe.ninja, each a click from a plan' },
];
const SLOT_LABELS = { weapon: 'Weapon', offhand: 'Off hand', helmet: 'Helmet', body: 'Body armour', gloves: 'Gloves', boots: 'Boots',
  amulet: 'Amulet', ring: 'Ring', ring2: 'Ring', ring3: 'Ring', belt: 'Belt', phylactery: 'Phylactery jewel, counted twice' };
const ATTRIBUTE_LABELS = { str: 'Strength', dex: 'Dexterity', int: 'Intelligence' };
// What the "any attribute" passives give in place of an attribute, where an ascendancy passive changes them (the engine's PASSIVE_CHOICES).
const PASSIVE_CHOICE_LABELS = { damage: 'increased damage', defences: 'increased armour, evasion and energy shield', costEfficiency: 'cost efficiency' };

let X; // helpers from app.js: el, store, rerender, realm, league
const S = {
  status: 'idle', // idle -> loading -> ready | failed
  error: null, index: null, stances: null, hasGear: true,
  view: null, choices: null, message: null,
  job: null, workers: [], redrawTimer: null, showAll: false,
  openCards: new Set(), // which cards have their details open, by card key
  steps: new Map(), // card key -> how many tree points are shown
};
let jobCounter = 0;
let taskCounter = 0;

// ---------- loading ----------
async function loadData() {
  S.status = 'loading';
  try {
    const [mechanics, tree, gear, stances] = await Promise.all([fetchBuildFile('mechanics-poe2.json'), fetchBuildFile('tree-poe2.json'),
      loadCraftGear2(), fetchBuildFile('stances-poe2.json')]);
    S.index = prepareMechanics2(mechanics, tree, gear);
    S.hasGear = gear !== null;
    S.stances = stances;
    S.status = 'ready';
  } catch (error) {
    S.status = 'failed';
    S.error = error.message;
  }
  X.rerender();
}

// ---------- the player's choices ----------
function textOrNull(value) {
  return typeof value === 'string' && value ? value : null;
}

function knownNames(list) {
  const kept = [];
  for (const name of Array.isArray(list) ? list : []) {
    if (typeof name === 'string' && !kept.includes(name)) {
      kept.push(name);
    }
  }
  return kept;
}

function loadChoices() {
  if (S.choices !== null) {
    return;
  }
  const saved = X.store.get('build2Planner', {});
  const limits = emptyLimits();
  for (const id of Object.keys(limits)) {
    limits[id] = textOrNull(saved.limits?.[id]);
  }
  const focus = Number(saved.focus);
  S.choices = {
    limits,
    focus: focus >= FOCUS_RANGE.min && focus <= FOCUS_RANGE.max ? focus : DEFAULT_FOCUS,
    gearLevel: GEAR_LEVELS2.some(level => level.id === saved.gearLevel) ? saved.gearLevel : 'endgame',
    lineage: saved.lineage === true,
    useTrigger: saved.useTrigger === true,
    wanted: knownNames(saved.wanted).filter(name => S.index.uniques.has(name)),
    banned: knownNames(saved.banned),
  };
  dropUnknownLimits(limits);
}

// A new league's data can rename or drop what was saved.
function dropUnknownLimits(limits) {
  if (limits.skill && !plannableSkills(S.index).some(skill => skill.name === limits.skill)) {
    limits.skill = null;
  }
  if (allowedAscendancies(S.index, limits).length === 0) {
    limits.className = null;
    limits.ascendancy = null;
  }
}

function saveChoices() {
  X.store.set('build2Planner', S.choices);
  X.rerender();
}

function setLimit(id, value) {
  const { limits } = S.choices;
  limits[id] = value || null;
  if (id === 'ascendancy' && value) {
    limits.className = ascendanciesOf(S.index).find(ascendancy => ascendancy.name === value).className;
  }
  if (id === 'className' && allowedAscendancies(S.index, limits).length === 0) {
    limits.ascendancy = null;
  }
  if (id === 'skill' && value) {
    limits.damage = null; // the skill already says these
    limits.playstyle = null;
    const pairs = skillWeaponPairs(S.index, limits);
    if (pairs.length === 0) {
      limits.weapon = null;
    }
  }
  saveChoices();
}

function planOptions() {
  const { focus, gearLevel, lineage, useTrigger, wanted, banned } = S.choices;
  return { focus, gearLevel, lineage, useTrigger, wanted: [...wanted], banned: [...banned] };
}

// For the site search and the Glossary: opens one of the views.
export function showBuild2View(store, viewId) {
  S.view = viewId;
  store.set('build2View', viewId);
}

// ---------- the panel ----------
export function buildMaker2Panel(helpers) {
  X = helpers;
  if (S.view === null) {
    const saved = X.store.get('build2View', 'plan');
    S.view = VIEWS.some(view => view.id === saved) ? saved : 'plan';
  }
  if (S.status === 'idle') {
    loadData();
  }
  if (S.status === 'loading') {
    return [X.el('p', { class: 'muted' }, 'Loading PoE 2\'s skills, passives and gear…')];
  }
  if (S.status === 'failed') {
    return [X.el('p', { class: 'empty' }, 'The PoE 2 build data didn\'t load (' + S.error + '). Reload the page to try again.')];
  }
  loadChoices();
  if (S.view === 'played') {
    return [viewSwitch(), playedView()];
  }
  if (S.view === 'pob') {
    return [viewSwitch(), ...pathOfBuilding2View(X, { index: S.index, describeEffect, wikiLink, planStats: statsBlock, planSkill })];
  }
  return [viewSwitch(), intro(), limitsSection(), startSection(), resultsSection()];
}

function viewSwitch() {
  const buttons = [];
  for (const view of VIEWS) {
    const on = S.view === view.id;
    buttons.push(X.el('button', { type: 'button', class: 'bm-view' + (on ? ' on' : ''), 'aria-pressed': on ? 'true' : 'false', title: view.title,
      onclick: () => { showBuild2View(X.store, view.id); X.rerender(); } }, view.label));
  }
  return X.el('div', { class: 'bm-views', role: 'group', 'aria-label': 'Build maker view' }, buttons);
}

function intro() {
  return X.el('div', { class: 'bm-intro' },
    X.el('p', {}, 'Choose what you know, a skill, a class, a damage type or nothing at all, and get whole Path of Exile 2 builds in seconds: ',
      'supports, gear, passive tree, ascendancy and Spirit buffs, chosen together by what the game\'s own numbers say.'),
    X.el('p', { class: 'muted' }, 'The figures compare builds; they don\'t predict your tooltip. Every build lists what it leaves out.'),
    S.hasGear ? null : X.el('p', { class: 'empty' }, 'The gear data isn\'t on this copy of the site, so builds are planned without gear.'));
}

// ---------- limits ----------
function limitsSection() {
  const { limits } = S.choices;
  const classes = S.index.mechanics.classes.map(entry => ({ id: entry.name, label: entry.name }));
  const ascendancies = allowedAscendancies(S.index, { className: limits.className, ascendancy: null }).map(entry => ({ id: entry.name, label: entry.name }));
  const skills = plannableSkills(S.index).map(skill => ({ id: skill.name, label: skill.name })).sort((first, second) => first.label.localeCompare(second.label));
  const damage = DAMAGE_TYPES.map(type => ({ id: type, label: type[0].toUpperCase() + type.slice(1) }));
  return X.el('section', { class: 'bm-planner-limits', 'aria-label': 'What the build must be' },
    X.el('h3', {}, 'The build'),
    X.el('div', { class: 'bm-planner-grid' },
      limitPicker('skill', 'Skill', skills),
      limitPicker('className', 'Class', classes),
      limitPicker('ascendancy', 'Ascendancy', ascendancies),
      limitPicker('weapon', 'Weapon', weaponChoicesFor(limits.skill)),
      limits.skill ? null : limitPicker('damage', 'Damage type', damage),
      limits.skill ? null : limitPicker('playstyle', 'Playstyle', PLAYSTYLES2),
      gearLevelPicker(), focusPicker()),
    wantedSection(), bannedSection(), leftOutSection(),
    X.el('label', { class: 'check', title: 'Lineage supports are rare drops, one of each per character' },
      X.el('input', { type: 'checkbox', checked: S.choices.lineage, onchange: event => { S.choices.lineage = event.target.checked; saveChoices(); } }),
      'Allow Lineage supports (rare drops)'),
    X.el('label', { class: 'check', title: 'Cast on Critical, Cast on Elemental Ailment or the Smith of Kitava\'s Fire Spell on Hit, with the spell that does most in it' },
      X.el('input', { type: 'checkbox', checked: S.choices.useTrigger, onchange: event => { S.choices.useTrigger = event.target.checked; saveChoices(); } }),
      'Set off a spell with a trigger gem, even where buffs would do more'));
}

// The attack and spell gems that aren't among the skills above, each with why.
function leftOutSection() {
  const { leftOut } = S.index.mechanics;
  return X.el('details', { class: 'bm-include' },
    X.el('summary', {}, X.el('span', { class: 'bm-list-label' }, 'Skill gems not planned yet'), ' ', X.el('span', { class: 'muted' }, String(leftOut.length))),
    X.el('ul', {}, leftOut.map(gem => X.el('li', {}, wikiLink(gem.name), ': ' + gem.reason + '.'))));
}

function weaponChoicesFor(skillName) {
  if (!skillName) {
    return weaponOptions(S.index);
  }
  const usable = new Set(skillWeaponPairs(S.index, { ...emptyLimits(), skill: skillName }).map(pair => pair.weaponClass));
  return weaponOptions(S.index).filter(option => usable.has(option.id));
}

function limitPicker(id, label, options) {
  const current = S.choices.limits[id];
  const choices = [X.el('option', { value: '', selected: !current }, 'Any')];
  for (const option of options) {
    choices.push(X.el('option', { value: option.id, selected: option.id === current }, option.label));
  }
  return X.el('label', { class: 'bm-planner-limit' }, X.el('span', { class: 'bm-list-label' }, label),
    X.el('select', { onchange: event => setLimit(id, event.target.value) }, choices));
}

function gearLevelPicker() {
  const options = [];
  for (const level of GEAR_LEVELS2) {
    options.push(X.el('option', { value: level.id, selected: level.id === S.choices.gearLevel }, level.label + ' (' + level.note + ')'));
  }
  return X.el('label', { class: 'bm-planner-limit' }, X.el('span', { class: 'bm-list-label' }, 'Rare gear'),
    X.el('select', { onchange: event => { S.choices.gearLevel = event.target.value; saveChoices(); } }, options));
}

function focusPicker() {
  return X.el('label', { class: 'bm-planner-limit', title: 'How much the plan weighs damage against staying alive' },
    X.el('span', { class: 'bm-list-label' }, 'Tougher ↔ more damage'),
    X.el('input', { type: 'range', class: 'b2-focus', min: String(FOCUS_RANGE.min), max: String(FOCUS_RANGE.max), step: String(FOCUS_STEP), value: String(S.choices.focus),
      onchange: event => { S.choices.focus = Number(event.target.value); saveChoices(); } }));
}

// ---------- "with these uniques" and "without these" ----------
function wantedSection() {
  const names = [...S.index.uniques.keys()].sort((first, second) => first.localeCompare(second));
  return nameList({ key: 'wanted', label: 'Must wear these uniques', placeholder: 'Type a unique\'s name', names,
    note: 'Every build wears them. A skill or weapon they can\'t be worn with says so on its card.' });
}

function bannedSection() {
  const names = new Set();
  for (const list of [S.index.mechanics.supports, S.index.mechanics.uniques, S.index.mechanics.buffs, S.index.mechanics.curses, S.index.mechanics.helpers, S.index.mechanics.triggers,
    ...Object.values(S.index.mechanics.grantingBases)]) {
    for (const piece of list) {
      names.add(piece.name);
    }
  }
  for (const node of Object.values(S.index.treeData.nodes)) {
    if (node.t === 'n' || node.t === 'k') {
      names.add(node.n);
    }
  }
  return nameList({ key: 'banned', label: 'Leave these out', placeholder: 'A support, unique, notable, buff, curse or base', names: [...names].sort((first, second) => first.localeCompare(second)),
    note: 'No build uses them.' });
}

function nameList({ key, label, placeholder, names, note }) {
  const chosen = S.choices[key];
  const listId = 'b2-names-' + key;
  const add = event => addName(key, names, event.target.value);
  const input = X.el('input', { type: 'text', list: listId, placeholder, 'aria-label': label, onchange: add });
  const chips = [];
  for (const name of chosen) {
    chips.push(X.el('span', { class: 'bm-include-chip' }, name,
      X.el('button', { type: 'button', class: 'bm-include-remove', 'aria-label': 'Remove ' + name, title: 'Remove', onclick: () => removeName(key, name) }, '×')));
  }
  const message = S.message?.key === key ? X.el('p', { class: 'empty' }, S.message.text) : null;
  return X.el('details', { class: 'bm-include', open: chosen.length > 0 || message !== null },
    X.el('summary', {}, X.el('span', { class: 'bm-list-label' }, label), ' ', X.el('span', { class: 'muted' }, chosen.length > 0 ? String(chosen.length) : 'none')),
    X.el('p', { class: 'muted' }, note),
    X.el('div', { class: 'bm-include-row' }, input, X.el('datalist', { id: listId }, names.map(name => X.el('option', { value: name })))),
    message, chips.length > 0 ? X.el('div', { class: 'bm-include-chips' }, chips) : null);
}

function addName(key, names, typed) {
  const text = typed.trim().toLowerCase();
  if (!text) {
    return;
  }
  const name = names.find(candidate => candidate.toLowerCase() === text);
  if (!name) {
    S.message = { key, text: 'Nothing is called “' + typed.trim() + '”: pick one of the suggestions.' };
    X.rerender();
    return;
  }
  S.message = null;
  if (!S.choices[key].includes(name)) {
    S.choices[key].push(name);
  }
  saveChoices();
}

function removeName(key, name) {
  S.choices[key] = S.choices[key].filter(other => other !== name);
  saveChoices();
}

// ---------- running a search ----------
function isRunning() {
  return S.job !== null && !S.job.finished;
}

function startSection() {
  const pairs = skillWeaponPairs(S.index, S.choices.limits);
  const ascendancyCount = allowedAscendancies(S.index, S.choices.limits).length;
  const running = isRunning();
  const note = pairs.length === 0
    ? 'No skill fits these choices together. Set one of them back to Any.'
    : 'Compares ' + (pairs.length * ascendancyCount).toLocaleString() + ' combinations of skill, weapon and ascendancy, then plans the best in full.';
  return X.el('div', { class: 'bm-planner-start' },
    X.el('button', { type: 'button', class: 'primary', disabled: pairs.length === 0 || running, onclick: () => startSearch(pairs) }, 'Plan builds'),
    running ? X.el('button', { type: 'button', class: 'ghost', onclick: stopSearch }, 'Stop') : null,
    X.el('span', { class: 'muted' }, note));
}

function workerCount() {
  const threads = navigator.hardwareConcurrency || 2;
  return Math.max(1, Math.floor(threads * WORKER_SHARE_OF_THREADS));
}

function ensureWorkers() {
  while (S.workers.length < workerCount()) {
    S.workers.push({ worker: new Worker('build2-worker.js', { type: 'module' }), busy: false });
  }
}

function stopWorkers() {
  for (const entry of S.workers) {
    entry.worker.terminate();
  }
  S.workers = [];
}

function newJob(limits, options) {
  jobCounter += 1;
  return { id: jobCounter, limits: { ...limits }, options, queue: [], inFlight: 0, phase: 'quick', done: 0, total: 0, scores: [], cards: [],
    error: null, finished: false, stopped: false, started: Date.now(), finishedAt: null };
}

function startSearch(pairs) {
  const job = newJob(S.choices.limits, planOptions());
  job.queue = pairs.map(pair => ({ type: 'quick', pair, limits: job.limits, options: job.options }));
  job.total = job.queue.length;
  S.job = job;
  S.showAll = false;
  S.openCards.clear();
  S.steps.clear();
  feedWorkers(job);
  X.rerender();
}

function stopSearch() {
  S.job.stopped = true;
  S.job.queue = [];
  stopWorkers();
  finish(S.job);
}

function finish(job) {
  job.finished = true;
  job.finishedAt = Date.now();
  scheduleRedraw();
}

function feedWorkers(job) {
  ensureWorkers();
  for (const entry of S.workers) {
    if (!entry.busy) {
      feedWorker(job, entry);
    }
  }
}

function feedWorker(job, entry) {
  if (S.job !== job || job.queue.length === 0) {
    return;
  }
  const task = job.queue.shift();
  taskCounter += 1;
  const taskId = taskCounter;
  entry.busy = true;
  job.inFlight += 1;
  const done = (result, error) => {
    entry.busy = false;
    job.inFlight -= 1;
    takeResult(job, task, result, error);
    // Taking the result may have started the next phase and given this worker a task already. Otherwise the job on
    // show, which may be a newer search, gets it.
    if (!entry.busy) {
      feedWorker(S.job, entry);
    }
  };
  entry.worker.onmessage = event => {
    if (event.data.id === taskId) {
      done(event.data.result, event.data.error);
    }
  };
  entry.worker.onerror = event => done(null, event.message || 'a planning worker stopped');
  entry.worker.postMessage({ id: taskId, task });
}

function takeResult(job, task, result, error) {
  if (S.job !== job) {
    return;
  }
  if (error) {
    job.error = error;
  }
  if (task.type === 'quick' && result) {
    job.scores.push(...result);
  } else if (task.replaces) {
    replaceCard(task, result);
  } else if (result) {
    job.cards.push({ key: cardKey(task.entry), entry: task.entry, options: task.options, plan: result });
    // Builds sure to reach the endgame bar come first, then those that do by an estimate, then the best score.
    job.cards.sort((first, second) => readyRank(second.plan.endgame) - readyRank(first.plan.endgame)
      || second.plan.figures.score - first.plan.figures.score || first.key.localeCompare(second.key));
  }
  if (!task.replaces) {
    job.done += 1;
    nextPhase(job);
  }
  scheduleRedraw();
}

function nextPhase(job) {
  if (job.finished || job.done < job.total) {
    return;
  }
  if (job.phase === 'full') {
    finish(job);
    return;
  }
  job.phase = 'full';
  const chosen = chooseForFullPlans2(job.scores, job.limits);
  job.queue = chosen.map(entry => ({ type: 'full', entry, limits: job.limits, options: job.options }));
  job.done = 0;
  job.total = chosen.length;
  if (job.total === 0) {
    finish(job);
    return;
  }
  feedWorkers(job);
}

function cardKey(entry) {
  return entry.skill + '|' + entry.weaponClass + '|' + entry.ascendancy;
}

function scheduleRedraw() {
  if (S.redrawTimer !== null) {
    return;
  }
  S.redrawTimer = setTimeout(() => {
    S.redrawTimer = null;
    X.rerender();
  }, REDRAW_MILLISECONDS);
}

// ---------- changing one build ----------
// Plans the card's build again with a piece left out or a unique insisted on; the other cards stay as they are.
function changeCard(card, change) {
  const options = { ...card.options, banned: [...card.options.banned], wanted: [...card.options.wanted] };
  if (change.ban) {
    options.banned.push(change.ban);
    options.wanted = options.wanted.filter(name => name !== change.ban);
  }
  if (change.allow) {
    options.banned = options.banned.filter(name => name !== change.allow);
  }
  card.pending = true;
  S.openCards.add(card.key);
  const job = S.job;
  job.queue.push({ type: 'full', entry: card.entry, limits: { ...job.limits, damage: null }, options, replaces: card });
  feedWorkers(job);
  X.rerender();
}

function replaceCard(task, result) {
  const card = task.replaces;
  card.pending = false;
  if (result) {
    card.before = card.plan.figures;
    card.plan = result;
    card.options = task.options;
    S.steps.delete(card.key);
  }
}

// ---------- results ----------
function resultsSection() {
  const { job } = S;
  if (job === null) {
    return null;
  }
  const shown = S.showAll ? job.cards : job.cards.slice(0, CARDS_SHOWN);
  const hidden = job.cards.length - shown.length;
  return X.el('section', { class: 'bm-results', 'aria-label': 'Planned builds' },
    X.el('h3', {}, job.finished ? job.cards.length + (job.cards.length === 1 ? ' build' : ' builds') : 'Planning…'),
    X.el('p', { class: 'muted', role: 'status' }, progressText(job)),
    job.error ? X.el('p', { class: 'empty' }, 'Part of the planning failed: ' + job.error) : null,
    job.finished && job.cards.length === 0 && !job.error ? X.el('p', { class: 'empty' }, 'No finished build kept these choices. Set one of them back to Any.') : null,
    X.el('div', { class: 'bm-cards b2-cards' }, shown.map(buildCard)),
    hidden > 0 ? X.el('button', { type: 'button', class: 'ghost bm-more', onclick: () => { S.showAll = true; X.rerender(); } }, 'Show ' + hidden + ' more') : null);
}

function progressText(job) {
  const seconds = Math.max(1, Math.round(((job.finishedAt || Date.now()) - job.started) / 1000));
  if (job.stopped) {
    return 'Stopped after ' + seconds + ' s.';
  }
  if (!job.finished) {
    return (job.phase === 'quick' ? 'Comparing skills and weapons: ' : 'Planning the best in full: ') + job.done + ' of ' + job.total;
  }
  const readyCount = job.cards.filter(card => readyRank(card.plan.endgame) === 2).length;
  const advice = readyCount === 0 ? ' None is sure to reach the endgame bar with these rares: try "Best in slot" or more damage.' : '';
  return 'Endgame ready first, then the best; planned in ' + seconds + ' s. Against a boss with ' + BOSS.elemental + '% elemental and ' + BOSS.chaos + '% chaos resistance.' + advice;
}

function whole(value) {
  return Math.round(value).toLocaleString();
}

function buildCard(card) {
  const { plan } = card;
  const { figures } = plan;
  const open = S.openCards.has(card.key);
  const weapon = ITEM_CLASSES_POE2[plan.weaponClass].label + (plan.offhandClass ? ' + ' + ITEM_CLASSES_POE2[plan.offhandClass].label : '');
  return X.el('article', { class: 'bm-card' + (open ? ' b2-open' : ''), 'aria-busy': card.pending ? 'true' : 'false' },
    X.el('header', {},
      X.el('h4', {}, X.el('a', { href: wikiPage(plan.page), target: '_blank', rel: 'noopener noreferrer' }, plan.skill), ' ' + plan.ascendancy),
      X.el('span', { class: 'bm-share' }, popularityText(plan.ascendancy))),
    X.el('div', { class: 'bm-traits' }, X.el('span', { class: 'bm-trait' }, plan.className), X.el('span', { class: 'bm-trait' }, weapon), damageTraits(figures)),
    statsBlock(plan, card.before),
    endgameNote(plan),
    cautionsBlock(plan.cautions),
    listBlock('Supports', supportItems(card), 'none fits'),
    listBlock('Buffs', plan.buffs.map(buff => X.el('li', { title: buff.text.join('\n') }, wikiLink(buff.name), buff.supports ? ' with ' + buff.supports.join(', ') : '', buff.fromItem ? ' (from the ' + buff.fromItem + ', no Spirit)' : ' (' + buff.spirit + ' Spirit)', dropButton(card, buff.name))), 'none it can count'),
    listBlock(card.plan.curses.length > 1 ? 'Curses' : 'Curse', curseItems(card), 'none is worth casting'),
    plan.helpers.length > 0 || plan.setUp || plan.stance ? listBlock('Used beside it', [...setUpItems(card), ...helperItems(card)], '') : null,
    plan.trigger ? listBlock('Triggered spell', [triggerItem(card)], '') : null,
    figures.damage.granted.length > 0 ? listBlock('Hits its ascendancy or supports add', figures.damage.granted.map(grantedItem), '') : null,
    listBlock('Uniques', uniqueItems(card), 'none beat a rare'),
    plan.wantedLeft.length > 0 ? X.el('p', { class: 'empty' }, 'Can\'t be worn here: ' + plan.wantedLeft.join(', ')) : null,
    changesBlock(card),
    X.el('button', { type: 'button', class: 'linklike bm-why-toggle', 'aria-expanded': open ? 'true' : 'false', onclick: () => toggleCard(card) },
      open ? 'Hide gear and passives' : 'Gear, passive tree and what isn\'t counted'),
    pobBlock(card),
    card.pending ? X.el('p', { class: 'muted', role: 'status' }, 'Planning it again…') : null,
    open ? cardDetails(card) : null);
}

// ---------- the plan in Path of Building ----------
function pobBlock(card) {
  const { plan } = card;
  const isCopied = card.pobCopied === plan.pobXml; // a card planned again has another code
  return X.el('div', { class: 'b2-pob' },
    X.el('button', { type: 'button', class: 'ghost', title: 'Gear on the character, stats, trees and gems, as Path of Building lays them out', onclick: () => openCard(card) }, 'Open as a character'),
    X.el('button', { type: 'button', class: 'ghost', title: 'In Path of Building (PoE 2): Import/Export Build, paste it under "Import from code" and import it as a new build. '
      + 'Its Configuration is set to what this plan counts on in a boss fight; untick what your play doesn\'t keep up.', onclick: () => copyPobCode(card) }, isCopied ? 'Copied' : 'Copy Path of Building code'),
    card.pobError ? X.el('span', { class: 'empty' }, 'Couldn\'t write the code: ' + card.pobError) : null);
}

function openCard(card) {
  showBuild2View(X.store, 'pob');
  openPlanInView(X, card.plan.pobXml, S.index, card.plan);
}

async function copyPobCode(card) {
  const { pobXml } = card.plan;
  try {
    copyText(await encodePathOfBuildingCode(pobXml), () => {
      card.pobCopied = pobXml;
      X.rerender();
    });
  } catch (error) {
    card.pobError = error.message;
    X.rerender();
  }
}

function grantedItem({ name, rate, dps }) {
  return X.el('li', {}, wikiLink(name), ' (' + whole(dps) + ' damage/s, ' + (Math.round(100 * rate) / 100) + ' a second)');
}

function toggleCard(card) {
  if (!S.openCards.delete(card.key)) {
    S.openCards.add(card.key);
  }
  X.rerender();
}

function damageTraits(figures) {
  const total = Object.values(figures.damage.byType).reduce((sum, value) => sum + value, 0);
  const traits = [];
  for (const [type, value] of Object.entries(figures.damage.byType)) {
    if (total > 0 && value / total >= 0.1) {
      traits.push(X.el('span', { class: 'bm-trait' }, Math.round(100 * value / total) + '% ' + type));
    }
  }
  return traits;
}

function statsBlock(plan, before) {
  const { figures } = plan;
  const { damage, pools, avoidance } = figures;
  const stats = [
    ['Damage/s', whole(damage.sustained), before ? damage.sustained / before.damage.sustained : null, damageTitle(damage)],
    ['Toughness', whole(figures.survival), before ? figures.survival / before.survival : null,
      'How much damage of mixed types it takes to bring you down, after resistances, armour and half of what evading, blocking and deflecting save on average'],
    ['Largest hit', largestHitText(figures), null, 'The largest single hit that doesn\'t kill from full life, energy shield and mana. Nothing evaded, blocked or deflected'],
    ['Comes back', whole(cameBack(figures.recovery)) + ' a second', null, recoveryTitle(figures.recovery)],
    ['Life', whole(pools.life)], ['Energy shield', whole(pools.energyShield)], ['Runic Ward', whole(pools.runicWard)], ['Mana', whole(pools.mana), null, manaTitle(figures)],
    ['Armour', whole(pools.armour)], ['Evasion', whole(pools.evasion) + ' (' + Math.round(avoidance.evade) + '%)'],
    ['Block', Math.round(avoidance.block) + '%'], ['Deflect', Math.round(avoidance.deflect) + '%'],
    ['Charges and Rage', resourceText(plan), null, 'What the build gains and spends over a ' + FIGHT_SECONDS + ' second boss fight that starts with none. Path of Building\'s switches show the best moment instead.'],
    ['Resistances', resistanceText(figures), null, 'Fire, cold, lightning and chaos, after the endgame penalty'],
    ['Counted part of the fight', keptUpText(figures.keptUp), null, 'Lines with a condition count for the share of a boss fight it holds: worked out from this build\'s hits, or judged where that can\'t be done (walking, full life, being hit)'],
  ];
  const shown = stats.filter(([label]) => !(plan.characterOnly && DAMAGE_STATS.has(label))).filter(([label, text]) => !['', '0', '0%', '0 (0%)', '0 a second'].includes(text) || label === 'Life');
  return X.el('dl', { class: 'bm-stats b2-stats' }, shown.map(([label, text, ratio, title]) => X.el('div', { title: title || null, class: WIDE_STATS.has(label) ? 'b2-wide' : null },
    X.el('dt', {}, label), X.el('dd', {}, text, ratioNote(ratio)))));
}

function largestHitText({ largestHits }) {
  const shown = type => (largestHits[type] === null ? 'immune' : whole(largestHits[type]));
  const elements = ['fire', 'cold', 'lightning'];
  const areAlike = elements.every(type => shown(type) === shown('fire'));
  const elemental = areAlike ? ['elemental ' + shown('fire')] : elements.map(type => type + ' ' + shown(type));
  return [...elemental, 'physical ' + shown('physical'), 'chaos ' + shown('chaos')].join(', ');
}

// Life and energy shield that come back each second, by where they come from, less what the build itself spends.
function recoverySources(recovery) {
  return [['regeneration', recovery.regen], ['leech', recovery.leech], ['life for each hit', recovery.onHit], ['recoup', recovery.recoup],
    ['energy shield recharge, ' + Math.round(100 * recovery.rechargeShare) + '% of the time', recovery.recharge * recovery.rechargeShare],
    ['Runic Ward', recovery.ward], ['life flask', recovery.flask], ['spent by the build', -recovery.spent]].filter(([, amount]) => Math.abs(amount) >= 1);
}

function cameBack(recovery) {
  return recoverySources(recovery).reduce((total, [, amount]) => total + amount, 0);
}

function recoveryTitle(recovery) {
  return 'Life and energy shield a second, on average over the fight. ' + recoverySources(recovery).map(([label, amount]) => label + ': ' + whole(amount)).join('; ');
}

const DAMAGE_STATS = new Set(['Damage/s', 'Charges and Rage', 'Counted part of the fight', 'Comes back']); // what a build without a known skill can't say
const WIDE_STATS = new Set(['Largest hit', 'Resistances', 'Charges and Rage', 'Counted part of the fight']);
const CONDITION_LABELS = {
  fullLife: 'on full life', notFullLife: 'not on full life', recentlyHit: 'you were hit recently', notRecentlyHit: 'you weren\'t hit recently', flask: 'a flask used', lifeFlask: 'life flask used',
  manaFlask: 'mana flask used', fullEnergyShield: 'on full energy shield', hasEnergyShield: 'energy shield left', enemyLowLife: 'boss on low life', moving: 'walking', stationary: 'standing still',
  leeching: 'leeching', recentHit: 'boss hit recently', recentCrit: 'crit recently', noRecentCrit: 'no crit recently', recentSpell: 'spell cast recently', recentMeleeHit: 'melee hit recently',
  recentProjectileHit: 'projectile hit recently', recentShock: 'shocked it recently', enemyShocked: 'boss shocked', enemyPoisoned: 'boss poisoned', enemyBleeding: 'boss bleeding',
  enemyCursed: 'boss cursed', enemyExposed: 'boss exposed', enemyElementalAilment: 'boss with an elemental ailment', enemyIgnited: 'boss ignited', enemyChilled: 'boss chilled',
  enemyArmourBroken: 'boss\'s armour broken', enemyBlinded: 'boss blinded', enemyMaimed: 'boss maimed', enemyAilment: 'boss with an ailment',
  'spent:rage': 'uses that spend Rage', maximumRage: 'at maximum Rage', belowMaximumRage: 'below maximum Rage', 'spentRecently:infusion': 'Infusion spent recently',
  companionNear: 'your companion near you', allyNear: 'an ally near you', banner: 'a banner standing by you', sigil: 'all four Stages of Sigil of Power', demonForm: 'in Demon Form', demonflame: 'ten Demonflame', demonflameBeyond: 'ten more Demonflame', recentReload: 'reloaded recently', empowered: 'attacks a Warcry empowers', boosted: 'uses with an Ancestral Boost',
  openWeakness: 'boss with an Open Weakness', openWeaknessNear: 'an Open Weakness within reach', markConsumed: 'after consuming a Mark', noEnergyShield: 'no energy shield left',
  'spent:darkness': 'uses that spend Darkness', 'mostSupports:blue': 'most supports are blue', 'has:charge': 'holding a charge', 'has:infusion': 'holding an Infusion',
};
const CHARGE_CONDITIONS = { spent: kind => 'uses that spend a ' + kind, spentLately: kind => kind + ' spent in the last 8 seconds', spentRecently: kind => kind + ' spent recently',
  gainedRecently: kind => kind + ' gained recently', has: kind => 'holding a ' + kind };

function conditionLabel(condition) {
  if (CONDITION_LABELS[condition]) {
    return CONDITION_LABELS[condition];
  }
  const [name, kind] = condition.split(':');
  return CHARGE_CONDITIONS[name] && CHARGE_KINDS_POE2[kind] ? CHARGE_CONDITIONS[name](CHARGE_KINDS_POE2[kind].label) : null;
}

// "27% of uses spend 3 Frenzy Charges, 26 Rage on average": {figures, spends}.
function resourceText({ figures, spends }) {
  const { own, uses, rage } = figures.resources;
  const parts = [];
  if (own.perSecond > 0) {
    const count = Math.round(10 * own.spent) / 10;
    parts.push(Math.round(100 * own.perSecond / uses) + '% of uses spend ' + count + ' ' + CHARGE_KINDS_POE2[spends].label + (count === 1 ? '' : 's'));
  }
  if (rage.average >= 1) {
    parts.push(whole(rage.average) + ' of ' + whole(rage.most) + ' Rage on average');
  }
  return parts.join(', ');
}

// "crit recently 97%, boss on low life 30%": the conditions the plan's lines need that don't hold all the time.
function keptUpText(keptUp) {
  const parts = new Map();
  for (const [condition, share] of Object.entries(keptUp || {})) {
    const percent = Math.round(100 * share);
    if (percent > 0 && percent < 100 && conditionLabel(condition)) {
      parts.set(conditionLabel(condition), percent);
    }
  }
  return [...parts].sort((one, other) => other[1] - one[1]).map(([label, percent]) => label + ' ' + percent + '%').join(', ');
}

function manaTitle({ damage, mana }) {
  const sources = [['regeneration', mana.regen], ['leech', mana.leech], ['the flask', mana.flask], ['the pool itself', mana.pool]];
  const given = sources.filter(([, value]) => value >= 0.5).map(([name, value]) => whole(value) + ' from ' + name);
  return 'The skill spends ' + whole(damage.manaPerSecond) + ' a second. Over a ' + FIGHT_SECONDS + ' second boss fight you have ' + given.join(', ') + ' a second.';
}

function resistanceText({ resistances, chaosImmune }) {
  const texts = ['fire', 'cold', 'lightning'].map(type => Math.round(resistances[type].value));
  texts.push(chaosImmune ? 'immune' : Math.round(resistances.chaos.value));
  return texts.join(' / ');
}

function ratioNote(ratio) {
  if (ratio === null || ratio === undefined || Math.abs(ratio - 1) < 0.005) {
    return null;
  }
  const percent = Math.round((ratio - 1) * 100);
  return X.el('span', { class: percent >= 0 ? 'bm-revisit-up' : 'bm-revisit-down' }, ' ' + (percent >= 0 ? '+' : '') + percent + '%');
}

function damageTitle(damage) {
  const parts = [damage.sustained < damage.dps * 0.99 ? whole(damage.dps) + ' while the mana lasts' : null, whole(damage.hit) + ' a hit', damage.uses.toFixed(2) + ' uses a second', damage.crit.chance.toFixed(1) + '% critical hits for +' + Math.round(damage.crit.bonus) + '%',
    'gem level ' + damage.gemLevel];
  if (damage.shock.uptime >= 0.005) {
    parts.push('the boss shocked ' + Math.round(100 * damage.shock.uptime) + '% of the time');
  }
  if (damage.armourBroken >= 0.005) {
    parts.push('its armour broken ' + Math.round(100 * damage.armourBroken) + '% of the time');
  }
  if (damage.withered >= 0.05) {
    parts.push(damage.withered.toFixed(1) + ' stacks of Withered');
  }
  if (damage.exposure >= 0.5) {
    parts.push('exposure takes ' + Math.round(damage.exposure) + '% off its elemental resistances');
  }
  if (damage.accuracy > 0) {
    parts.push(Math.round(damage.hitChance) + '% chance to hit');
  }
  for (const [name, value] of [['poison', damage.poisonDps], ['bleeding', damage.bleedDps], ['ignite', damage.igniteDps], ['damage over time', damage.dotDps]]) {
    if (value > 0) {
      parts.push(whole(value) + '/s from ' + name);
    }
  }
  return parts.filter(part => part !== null).join(', ');
}

// One use can be the whole boss fight, so it is shown beside the average.
function burstText({ burst, opener }) {
  if (!burst) {
    return '';
  }
  const held = opener ? 'Open with ' + opener + '. The first use, with ' + burst.charges + ' of them, deals ' : 'One use, with ' + burst.charges.toFixed(1) + ' of them on average, deals ';
  return held + whole(burst.damage) + ' in ' + burst.seconds.toFixed(1)
    + ' seconds, and a ' + FIGHT_SECONDS + ' second fight has about ' + Math.round(burst.perFight) + '. ';
}

const CAUTION_TEXTS = {
  minions: caution => caution.count + ' minions share the work, and are counted as attacking for ' + caution.share + '% of the fight: our guess for walking, dying and coming back. Their Command skill isn\'t counted.',
  totems: caution => caution.count + (caution.count === 1 ? ' totem is' : ' totems are') + ' counted as attacking for ' + caution.share + '% of the fight: our guess for a boss that moves away. What you attack with beside '
    + (caution.count === 1 ? 'it' : 'them') + ' isn\'t counted.',
  demonForm: caution => 'Enter Demon Form before the fight and let ten Demonflame build up. It drains ' + whole(caution.lost) + ' life a second, and with your regeneration, leech and flasks you '
    + (caution.seconds >= FIGHT_SECONDS - 0.5 ? 'can keep it up for the whole fight.' : 'stay above Low Life for ' + Math.round(caution.seconds) + ' of the ' + FIGHT_SECONDS + ' seconds counted; after that it is left.'),
  waitsForCharges: caution => 'It needs a ' + CHARGE_KINDS_POE2[caution.kind].label + '. ' + burstText(caution)
    + 'What you attack with in between sets off the mark; its damage isn\'t counted.',
  situational: caution => 'Not a skill to press all the time: ' + caution.reason + '. The damage is what it would be if you could.',
  resistance: caution => caution.element[0].toUpperCase() + caution.element.slice(1) + ' resistance ends at ' + caution.value + '% of ' + caution.maximum + '%.',
  overTimeCap: caution => 'Close to the most one kind of damage over time can deal, ' + whole(caution.most) + ' a second. A player who went above it with an ignite saw it deal nothing at all.',
  ferocity: () => 'The jewels are crafted with Potent Liquid Ferocity, one each. It replaces a random modifier, and the lines shown already have its effect.',
  bloodforged: () => 'The weapon has a Bloodforged modifier. A Bloodvial of Komaki and the Reforging Bench give one of a small pool at random, so it can take several tries or a purchase.',
  hitsMore: caution => 'It does at least this much: ' + caution.reason + '.',
  hitsGuess: caution => 'Counted at ' + caution.hits.toFixed(1) + ' hits a second, an estimate of ' + caution.reason + '.',
  chaos: caution => 'Chaos resistance is only ' + caution.value + '%.',
  accuracy: caution => 'Hits land ' + caution.value + '% of the time.',
  attributes: caution => caution.missing + ' attribute points short of what the gear and gem ask for.',
  mana: caution => 'Mana pays for ' + caution.paid + '% of its uses in a ' + caution.seconds + ' second boss fight (' + caution.cost
    + ' a second spent, ' + caution.supply + ' coming in, flask included). The damage counts that; while the mana lasts it is ' + whole(caution.burst) + '.',
  reload: caution => (caution.isBurst ? 'It fires all ' + caution.bolts + ' bolts at once, and each takes ' : 'A clip holds ' + caution.bolts + (caution.bolts === 1 ? ' bolt' : ' bolts') + ', and loading takes ')
    + caution.seconds.toFixed(2) + ' seconds' + (caution.isBurst ? ' to load' : '') + ': ' + caution.share + '% of the time goes into it.',
};

function readyRank(endgame) {
  if (!endgame.isReady) {
    return 0;
  }
  return endgame.isGuess ? 1 : 2;
}

// Whether the build reaches the endgame bar, and what it lacks.
function endgameNote({ endgame, figures }) {
  if (endgame.isReady && endgame.isGuess) {
    return X.el('p', { class: 'b2-verdict', title: barTitle() }, 'Endgame ready, if our estimate of its hits is right');
  }
  if (endgame.isReady) {
    return X.el('p', { class: 'b2-verdict b2-ready', title: barTitle() }, 'Endgame ready');
  }
  const lacks = [];
  if (endgame.life) {
    lacks.push(whole(figures.pools.life + figures.pools.energyShield) + ' of ' + whole(ENDGAME_BAR.life) + ' life and energy shield');
  }
  if (endgame.damage) {
    lacks.push(whole(figures.damage.sustained) + ' of ' + whole(ENDGAME_BAR.damage) + ' damage/s');
  }
  if (lacks.length === 0) {
    return X.el('p', { class: 'b2-verdict muted', title: barTitle() }, 'Endgame ready? Can\'t tell: the damage shown is the least it does');
  }
  return X.el('p', { class: 'b2-verdict b2-short', title: barTitle() }, 'Not endgame ready with this gear: ' + lacks.join(', '));
}

function barTitle() {
  return 'A player\'s bar: with less than ' + whole(ENDGAME_BAR.life) + ' life and energy shield together or ' + whole(ENDGAME_BAR.damage)
    + ' damage a second on one target, the endgame is a struggle';
}

function cautionsBlock(cautions) {
  if (cautions.length === 0) {
    return null;
  }
  return X.el('ul', { class: 'b2-cautions' }, cautions.map(caution => X.el('li', {}, CAUTION_TEXTS[caution.id](caution))));
}

function curseItems(card) {
  return card.plan.curses.map(curse => X.el('li', { title: curse.text.join('\n') }, wikiLink(curse.page), ' level ' + curse.level + ' ',
    curse.aura ? ['through ', wikiLink(curse.aura), ' (' + curse.spirit + ' Spirit) '] : null, worthNote(curse.worth), dropButton(card, curse.name)));
}

function triggerItem(card) {
  const { trigger } = card.plan;
  return X.el('li', { title: trigger.text.join('\n') }, wikiLink(trigger.page), ' (' + trigger.spirit + ' Spirit) sets off ', wikiLink(trigger.spellPage), ' ' + trigger.rate.toFixed(2)
    + ' times a second for ' + whole(trigger.dps) + ' damage a second ', worthNote(trigger.worth), dropButton(card, trigger.name));
}

// What a second skill is used for: charges, stronger attacks, Exposure or a spell damage buff.
function helperGives(helper) {
  if (helper.leaves) {
    return 'for ' + helper.leaves;
  }
  if (helper.gives === undefined) {
    const count = Math.round(10 * helper.empowers) / 10;
    return 'to empower ' + count + (count === 1 ? ' attack' : ' attacks');
  }
  return 'for ' + helper.amount + ' ' + CHARGE_KINDS_POE2[helper.gives].label + (helper.amount === 1 ? '' : 's');
}

// What the skill is used through comes with the weapon, so it can't be dropped.
function setUpItems({ plan }) {
  const { setUp, stance } = plan;
  if (stance) {
    return [X.el('li', {}, 'Blood Stance (' + stance.opener + '), again every ' + stance.seconds + ' s of spinning; ' + stance.enterSeconds + ' s to enter it is judged')];
  }
  return setUp ? [X.el('li', { title: setUp.text.join('\n') }, wikiLink(setUp.page), ' every ' + setUp.seconds + ' s on the boss, from the ' + setUp.base)] : [];
}

function helperItems(card) {
  return card.plan.helpers.map(helper => X.el('li', { title: helper.text.join('\n') }, wikiLink(helper.page), (helper.period ? ' every ' + helper.period.toFixed(1) + ' s ' : ' ') + helperGives(helper) + ' ' + ' ', worthNote(helper.worth), dropButton(card, helper.name)));
}

function listBlock(label, items, emptyText) {
  return X.el('div', { class: 'bm-list' }, X.el('span', { class: 'bm-list-label' }, label),
    X.el('ul', {}, items.length > 0 ? items : X.el('li', { class: 'muted' }, emptyText)));
}

// What the piece adds: the share of the build's damage or toughness that goes when it is taken off.
function worthNote(worth) {
  if (!worth) {
    return null;
  }
  const parts = [];
  if (Math.round(worth.dps) !== 0) {
    parts.push(Math.round(worth.dps) + '% of damage');
  }
  if (Math.round(worth.survival) !== 0) {
    parts.push(Math.round(worth.survival) + '% of toughness');
  }
  return parts.length > 0 ? X.el('span', { class: 'muted' }, ' ' + parts.join(', ')) : null;
}

function dropButton(card, name) {
  return X.el('button', { type: 'button', class: 'bm-include-remove', disabled: card.pending, title: 'Plan this build again without ' + name,
    'aria-label': 'Plan this build again without ' + name, onclick: () => changeCard(card, { ban: name }) }, '×');
}

function supportItems(card) {
  return card.plan.supports.map(support => X.el('li', { title: support.text.join('\n') }, wikiLink(support.name), worthNote(support.worth), dropButton(card, support.name)));
}

function uniqueItems(card) {
  const items = [];
  for (const item of card.plan.gear) {
    if (item.unique) {
      items.push(X.el('li', { title: item.text.join('\n') }, wikiLink(item.unique), tradeLinkFor(item), dropButton(card, item.unique)));
    }
  }
  return items;
}

function changesBlock(card) {
  const ownBans = card.options.banned.filter(name => !S.job.options.banned.includes(name));
  if (ownBans.length === 0) {
    return null;
  }
  return listBlock('Left out', ownBans.map(name => X.el('li', {}, name,
    ' ', X.el('button', { type: 'button', class: 'linklike', disabled: card.pending, onclick: () => changeCard(card, { allow: name }) }, 'put back'))), '');
}

function wikiPage(name) {
  return WIKI + encodeURIComponent(name.replace(/ /g, '_'));
}

function wikiLink(name) {
  return X.el('a', { href: wikiPage(name), target: '_blank', rel: 'noopener noreferrer' }, name.replace(/ \(support gem\)$/, ''));
}

function tradeLinkFor(item) {
  const url = X.realm() === 'poe2' ? uniqueTradeUrl('poe2', X.league(), item.unique, item.base) : null;
  return url ? [' ', X.el('a', { class: 'trade-link', href: url, target: '_blank', rel: 'noopener noreferrer', title: 'Search it on the trade site (' + X.league() + ')' }, 'trade')] : null;
}

function popularityText(ascendancyName) {
  const { played } = S.index.mechanics;
  const share = played.shares[ascendancyName];
  return share ? share.toFixed(1) + '% play ' + ascendancyName : 'outside poe.ninja\'s top ' + Object.keys(played.shares).length;
}

// ---------- a card's details ----------
function cardDetails(card) {
  const { plan } = card;
  return X.el('div', { class: 'bm-why b2-details' },
    gearBlock(plan), treeBlock(card), ascendancyBlock(card), notablesBlock(card), stanceBlock(plan), leftOutBlock(plan));
}

function gearBlock(plan) {
  const items = plan.gear.map(item => gearItem(SLOT_LABELS[item.slot], item.unique || item.base, gearLines(item), worthNote(item.worth)));
  for (const jewel of plan.jewels) {
    items.push(gearItem(jewel.count > 1 ? 'Jewels' : 'Jewel', jewel.name + (jewel.count > 1 ? ' × ' + jewel.count : ''), jewel.affixes, null));
  }
  for (const flask of plan.flasks) {
    items.push(gearItem('Flask', flask.name, flask.affixes, null));
  }
  return X.el('section', {}, X.el('h5', {}, 'Gear'),
    X.el('p', { class: 'muted' }, 'Rares show the modifiers to look for, best first, at average rolls.'),
    X.el('div', { class: 'bm-gear-grid' }, items), tattooLine(plan), questLine(plan));
}

function tattooLine(plan) {
  if (plan.tattoos.length === 0) {
    return null;
  }
  return X.el('p', {}, X.el('strong', {}, 'Runes tattooed on the body: '),
    plan.tattoos.map(tattoo => SLOT_LABELS[tattoo.slot] + ': ' + tattoo.name + ' (' + tattoo.text.join(', ') + ')').join('; '));
}

// The campaign's choices: which reward to take where there is a choice.
function questLine(plan) {
  if (!plan.quests || plan.quests.length === 0) {
    return null;
  }
  const picks = plan.quests.map(pick => pick.from + ': ' + pick.text.join(', ')).join('; ');
  return X.el('p', { class: 'muted' }, 'Campaign rewards to choose: ' + picks + '. The ones without a choice are counted too.');
}

const SIDE_TITLES = { p: 'Prefix', s: 'Suffix' };

function gearLines(item) {
  if (item.unique) {
    return [...item.text.map(text => ({ text })), ...socketLines(item.augments)];
  }
  if (item.isNormal) {
    return [{ text: 'A normal (white) one: this ascendancy allows no modifiers on it' }];
  }
  return [...(item.grants || []).map(name => ({ text: 'Grants ' + name.replace(' (skill)', '') })), ...item.affixes, ...socketLines(item.augments)];
}

function socketLines(augments) {
  return augments.map(augment => ({ text: 'In a socket: ' + augment.name + ' (' + augment.text.join(', ') + ')' }));
}

function gearItem(slotLabel, name, affixes, worth) {
  return X.el('div', { class: 'bm-gear-item' },
    X.el('div', { class: 'bm-gear-head' }, X.el('strong', {}, name), X.el('span', { class: 'muted' }, slotLabel)), worth,
    X.el('ul', { class: 'bm-gear-affixes' }, affixes.map(affix => X.el('li', { title: SIDE_TITLES[affix.side] || null }, affix.text))));
}

// The tree in the order to take it: the slider shows the first so many points.
function treeBlock(card) {
  const { plan } = card;
  const tree = treeOfClass(S.index, plan.className);
  const total = plan.tree.nodes.length - 1; // the first is the class start, which is free
  const holder = X.el('div', {});
  const label = X.el('span', { class: 'bm-planner-weight b2-points' });
  const next = X.el('p', { class: 'muted' });
  const draw = points => {
    S.steps.set(card.key, points);
    label.textContent = points + ' of ' + total;
    const coming = plan.tree.steps.filter(step => step.points > points).slice(0, 3);
    next.textContent = coming.length > 0 ? 'Next: ' + coming.map(step => step.name + ' (point ' + step.points + ')').join(', ') : 'The whole tree at level ' + S.index.mechanics.level + '.';
    const nodes = plan.tree.nodes.slice(0, points + 1);
    const taken = new Set(nodes);
    const jewels = plan.tree.jewels.filter(jewel => taken.has(jewel.socket));
    holder.replaceChildren(treeView(X, tree, { nodes, points, jewels }, 'b2|' + card.key, describeEffect));
  };
  draw(Math.min(total, S.steps.get(card.key) ?? total));
  return X.el('section', {}, X.el('h5', {}, 'Passive tree'),
    X.el('label', { class: 'b2-steps' }, 'Points spent ',
      X.el('input', { type: 'range', min: '1', max: String(total), value: String(S.steps.get(card.key)), 'aria-label': 'Points spent on the tree', oninput: event => draw(Number(event.target.value)) }), label),
    next, holder, attributesNote(plan));
}

function describeEffect(effect) {
  const value = effect.value === undefined ? '' : ' ' + effect.value;
  return effect.kind + ' ' + effect.stat + value;
}

function attributesNote(plan) {
  const other = PASSIVE_CHOICE_LABELS[plan.anyAttribute];
  if (other) {
    return X.el('p', { class: 'muted' }, 'Choose ' + other + ' on the “any attribute” passives that aren\'t needed to wear the gear.');
  }
  const chosen = [];
  for (const [name, points] of Object.entries(plan.figures.attributes.chosen)) {
    if (points >= 1) {
      chosen.push(Math.round(points) + ' ' + ATTRIBUTE_LABELS[name]);
    }
  }
  return chosen.length > 0 ? X.el('p', { class: 'muted' }, 'Spend the “any attribute” passives on ' + chosen.join(', ') + '.') : null;
}

function ascendancyBlock(card) {
  const { plan } = card;
  const { nodes, points, budget } = plan.ascendancyTree;
  const left = budget - points;
  const tree = ascendancyTreeOf(S.index, plan.ascendancyId);
  const taken = new Set(nodes);
  const data = S.index.treeData.ascendancies[plan.ascendancyId].nodes;
  const others = [];
  for (const node of tree.nodes.values()) {
    if (node.kind === 'notable' && !taken.has(node.id)) {
      others.push(X.el('li', {}, X.el('strong', {}, node.name), ': ', node.text.replace(/\n/g, '; '), notCountedNote(data[node.id].w)));
    }
  }
  return X.el('section', {}, X.el('h5', {}, plan.ascendancy + ' (' + points + ' of ' + budget + ' points)'),
    nodes.length > 0 ? treeView(X, treeAsDrawn(tree, data, taken), { nodes, points, jewels: [] }, 'b2a|' + card.key, describeEffect) : null,
    left > 0 ? X.el('p', {}, 'The other ' + left + ' points are yours to place: what this ascendancy has left can\'t be put in numbers here, which doesn\'t make it weak.') : null,
    left > 0 ? X.el('details', {}, X.el('summary', {}, 'Its other notables'), X.el('ul', {}, others)) : null);
}

function notCountedNote(why) {
  return why ? X.el('span', { class: 'muted' }, ' (not counted: ' + why + ')') : null;
}

function notablesBlock(card) {
  const { plan } = card;
  const rows = [];
  const notables = [...plan.ascendancyTree.notables, ...plan.tree.notables];
  const worthOf = row => (row.worth ? Math.max(row.worth.dps, row.worth.survival) : Infinity);
  notables.sort((first, second) => worthOf(second) - worthOf(first));
  for (const row of notables) {
    rows.push(X.el('li', { title: row.text }, X.el('strong', {}, row.name), row.kind === 'keystone' ? ' (keystone)' : '', row.mastery ? ' (with ' + row.mastery.name + ')' : '', row.worth ? worthNote(row.worth) : X.el('span', { class: 'muted' }, ' changes a rule'),
      dropButton(card, row.name)));
  }
  return X.el('section', {}, X.el('h5', {}, 'Notables, most valuable first'), X.el('ul', { class: 'b2-notables' }, rows));
}

// The Duelist's stances change many sword skills; public/data/builds/stances-poe2.json lists every way into them.
function stanceBlock(plan) {
  const { stanceSkills, entries } = S.stances;
  const needsBloodOrSand = (stanceSkills.bloodOrSand || []).includes(plan.page);
  if (!needsBloodOrSand && !(stanceSkills.ready || []).includes(plan.page)) {
    return null;
  }
  const useful = entries.filter(entry => (entry.gives || []).some(stance => (needsBloodOrSand ? stance !== 'ready' : stance === 'ready')));
  const items = useful.map(entry => X.el('li', {}, X.el('a', { href: entry.source, target: '_blank', rel: 'noopener noreferrer' }, entry.name),
    ' (' + entry.kind + ')', entry.needs ? ': needs ' + entry.needs : ''));
  return X.el('details', {}, X.el('summary', {}, plan.page + ' is stronger from ' + (needsBloodOrSand ? 'Blood or Sand Stance' : 'Ready Stance') + (plan.stance ? ' (Blood is counted): ways into it' : ' (not counted): ways into it')), X.el('ul', {}, items));
}

// Everything on this build the figures don't include, so a wrong total can be seen for what it is.
function leftOutBlock(plan) {
  const rows = [];
  const addUnread = (name, lines, why = null) => {
    if (lines.length > 0 || why) {
      rows.push(X.el('li', {}, X.el('strong', {}, name), lines.length > 0 ? ': ' + lines.join('; ') : null, notCountedNote(why)));
    }
  };
  for (const piece of [...plan.supports, ...plan.tree.notables, ...plan.ascendancyTree.notables]) {
    addUnread(piece.name, piece.unread, piece.why);
  }
  for (const item of plan.gear) {
    addUnread(item.unique || item.base, item.unread || []);
  }
  return X.el('section', {}, X.el('h5', {}, 'What isn\'t counted'),
    X.el('p', { class: 'muted' }, 'Freeze, Electrocute and Stun on the boss, Impale, supports that need Combo, Marks beyond the charges they give, exposure from ignites and freezes, charges gained by culling or by being hit, charms, unique flasks, immunities from flasks, jewels that change the passives around them, some runes and soul cores, minions and totems beside the main skill, what a companion beside it deals, companions other than Wolf Pack, supports on a triggered spell, projectiles that return, and what traps gain from the order they go off in when you leave Stealth. ',
      'Up to ' + SUPPORT_SOCKETS + ' supports are planned for the main skill only.'),
    rows.length > 0 ? X.el('p', {}, 'On this build:') : null,
    rows.length > 0 ? X.el('ul', {}, rows) : null,
    plan.otherBuffs.length > 0 ? X.el('p', {}, 'Spirit buffs of its damage types worth a look: ',
      plan.otherBuffs.map((buff, position) => [position > 0 ? ', ' : '', X.el('span', { title: buff.text.join('\n') }, wikiLink(buff.name), ' (' + buff.spirit + ')')])) : null);
}

// ---------- "What people play" ----------
function playedView() {
  const { played } = S.index.mechanics;
  const entries = Object.entries(played.shares).sort((first, second) => second[1] - first[1]);
  const highest = entries.length > 0 ? entries[0][1] : 1;
  const buttons = entries.map(([name, share]) => X.el('button', { type: 'button', class: 'bm-option', onclick: () => planPlayed(name) },
    X.el('span', { class: 'bm-option-label' }, name), X.el('span', { class: 'bm-option-count' }, share.toFixed(1) + '% of characters'),
    X.el('span', { class: 'bm-bar' }, X.el('span', { style: 'width:' + (100 * share / highest).toFixed(1) + '%' }))));
  return X.el('section', { class: 'bm-question' }, X.el('h3', {}, 'The most played ascendancies'),
    X.el('p', { class: 'muted' }, 'From poe.ninja: ' + played.characters.toLocaleString() + ' characters in ' + played.league + ', its top ' + entries.length + ' only. Popularity never enters our plans. Pick one to plan it.'),
    X.el('div', { class: 'bm-options' }, buttons));
}

function planPlayed(ascendancyName) {
  showBuild2View(X.store, 'plan');
  setLimit('ascendancy', ascendancyName);
}

// From the Path of Building view: the same skill and ascendancy, planned by us.
function planSkill({ skill, ascendancy }) {
  showBuild2View(X.store, 'plan');
  setLimit('ascendancy', ascendanciesOf(S.index).some(entry => entry.name === ascendancy) ? ascendancy : null);
  setLimit('skill', skill);
}

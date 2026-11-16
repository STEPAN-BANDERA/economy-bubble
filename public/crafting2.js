// The Crafting (PoE 2) tab: plans for the item you build (or one of a few common ones), the methods the guides describe,
// a workbench to try currencies one click at a time, and a simulator that plays your own sequence of steps many times
// (its page craftsimview.js and flow craftsim.js are shared with the PoE 1 tab; its PoE 2 rules are craft2sim.js). The rules are in craft2.js, the planner in craft2plan.js (run in
// craft2-worker.js); this file is only the interface. It looks and works like the PoE 1 tab (crafting.js) and draws plans
// with the same views (craftview.js).
import * as C from './craft.js';
import {
  BLOODFORGED, CATALYSTS, DESECRATED_REVEAL_CHANCE, DIVINE_ORB, EXALTED, FLUXES, GRADES, LORDS, OMEN_WHITTLING,
  affixLimits, applyTo, baseItemOf, billOf, bloodvialsFor, bonesFor, fluxesFor, forgeGradesFor, forgeMaterial, isOfBloodvial, isRolledByOrbs, isSpecialItem,
  orbName, poolOf, qualityCap, runeFamiliesFor, takesCatalysts,
} from './craft2.js';
import { basePriceName, problemWith } from './craft2plan.js';
import { GUIDES, IDEAS } from './craft2ideas.js';
import { simulator } from './craft2sim.js';
import { createSimulatorView } from './craftsimview.js';
import { AFFIX_SIDE_LABELS, BLOODVIALS_POE2, RUNE_MODIFIERS_POE2 } from './definitions.js';
import { craftBaseNow, craftOverrides, craftPriceInfo, loadCraftBase, loadCraftIndex, poe2PriceSnapshot, priceSourceText, saveCraftOverrides } from './craftdata.js';
import { createCraftView } from './craftview.js';
import { createGraphView } from './craftgraphview.js';

const GAME = 'poe2';
const MIRROR = 'Mirror of Kalandra';
const SIDE = AFFIX_SIDE_LABELS;
const SOURCE_LABEL = { base: 'Base', desecrated: '✚ Desecrated', essence: '◆ Essence', [BLOODFORGED]: '♦ Bloodforged' };
for (const [family, { label }] of Object.entries(RUNE_MODIFIERS_POE2)) {
  SOURCE_LABEL[family] = `❖ ${label}`;
}
// The order the mods are listed in, and the style each source has: the rune families share one.
const SOURCE_ORDER = ['base', ...Object.keys(RUNE_MODIFIERS_POE2), BLOODFORGED, 'desecrated', 'essence'];
const sourceStyle = source => `s-${source in RUNE_MODIFIERS_POE2 ? 'rune' : source}`;
const DEFAULT_ITEM_LEVEL = 82;

// Helpers from app.js: el, store, rerender, realm, items, economy (in Exalted Orbs), mainLeague (what stands in for it), pricesLoading, pricesKey.
let X;
const S = {
  index: null, loading: false, error: null,
  view: null, build: null,
  worker: null, workerHasLoaded: false, jobId: 0, job: null, requestedKey: null, basesJob: null,
  openMods: new Set(), bench: null,
};

// ---------- data ----------
function ensureData() {
  if (S.index || S.loading) {
    return;
  }
  S.loading = true;
  loadCraftIndex(GAME).then(index => {
    S.index = index;
    S.error = null;
  }, error => {
    S.error = error.message;
  }).finally(() => {
    S.loading = false;
    X.rerender();
  });
}

// The base in use, with its affix limits, or null while its mods load.
function baseInUse(build) {
  const plain = craftBaseNow(build.base, GAME);
  if (plain) {
    return baseItemOf(plain, build.item || null, S.index);
  }
  loadCraftBase(build.base, GAME).then(() => X.rerender(), error => {
    S.error = error.message;
    X.rerender();
  });
  return null;
}

// ---------- prices ----------
const priceContext = () => ({ store: X.store, game: GAME, economy: X.economy, mainLeague: X.mainLeague, realm: X.realm() });
const priceInfo = name => craftPriceInfo(name, priceContext());
const price = name => priceInfo(name).v;

function setPrice(name, value) {
  const overrides = craftOverrides(X.store, GAME);
  if (value === null) {
    delete overrides[name];
  } else {
    overrides[name] = value;
  }
  saveCraftOverrides(X.store, GAME);
  X.rerender();
}

function money(exalted) {
  if (!isFinite(exalted)) {
    return '–';
  }
  const divine = price(DIVINE_ORB);
  if (isFinite(divine) && exalted >= divine * 2) {
    return `${C.fmtN(exalted / divine)} div`;
  }
  return `${C.fmtN(exalted)} ex`;
}

const { iconIndex, exampleCard, curIcon, nameIcon, richText, CATS, CAT_LABEL, modCats, catChips, modListHead, weightTip, tierWeightTip, planId, badge, numberInput, stepsOl } = createCraftView({ page: () => X, price, money });
const graphView = createGraphView({ page: () => X, money, iconIndex, moveView: moveWithNames, exampleCard });

// "Orb + Omen" with each one's icon and name: the grades of an orb share an icon, so icons alone wouldn't tell them apart.
function moveWithNames(text) {
  return text.split(' + ').map((part, i) => [i > 0 ? ' + ' : '', nameIcon(part.replace(/^[\d.,]+ × /, '')), ' ', part]);
}

// ---------- the item being built ----------
// { base, item ('' or a base item's name), ilvl, picks: { base and item: [{ id, minTier, on }] }, start, query, cats, folded }
function currentBuild() {
  if (S.build === null) {
    const defaults = { base: baseIdNamed('Ring'), item: '', ilvl: DEFAULT_ITEM_LEVEL, picks: {}, start: null, query: '', cats: [], folded: false };
    S.build = { ...defaults, ...X.store.get('craft2Build', {}) };
    if (!S.index.bases[S.build.base]) {
      S.build.base = defaults.base;
      S.build.item = '';
    }
  }
  return S.build;
}

function saveBuild() {
  X.store.set('craft2Build', S.build);
}

function changed() {
  saveBuild();
  X.rerender();
}

function baseIdNamed(name) {
  for (const [id, base] of Object.entries(S.index.bases)) {
    if (base.name === name) {
      return id;
    }
  }
  return Object.keys(S.index.bases)[0];
}

// Other affix limits, or a Breach Ring's higher quality cap.
const hasOwnLimits = item => isSpecialItem(S.index, item);
// Picks are remembered per base type, and apart for a base item with other affix limits.
const picksKey = build => `${build.base}${hasOwnLimits(build.item) ? '~' + build.item : ''}`;

function picksOf(build) {
  build.picks[picksKey(build)] ??= [];
  return build.picks[picksKey(build)];
}

// The picked mods as the planner's targets: [{ m, minTier, on, pick }]. Picks the data no longer has are left out.
function targetsOf(build, B) {
  const targets = [];
  for (const pick of picksOf(build)) {
    const mod = B.byId.get(pick.id);
    if (mod) {
      targets.push({ m: mod, minTier: Math.max(0, Math.min(pick.minTier, mod.tiers.length - 1)), on: pick.on !== false, pick });
    }
  }
  return targets;
}

const bestTier = C.bestTierAt;

function chooseBase(baseId, item) {
  const build = currentBuild();
  build.base = baseId;
  build.item = item;
  build.start = null;
  S.basesJob = null;
  changed();
}

// ---------- planning ----------
function itemKey(build, targets) {
  const mods = targets.filter(target => target.on).map(target => `${target.m.id}:${target.minTier}`);
  const overrides = craftOverrides(X.store, GAME);
  return JSON.stringify([build.base, hasOwnLimits(build.item) ? build.item : '', build.ilvl, mods, build.start, overrides]);
}

function otherLimitItems(build) {
  const items = [];
  for (const name of Object.keys(S.index.baseItems).filter(item => isSpecialItem(S.index, item))) {
    if (String(S.index.bitems[name]) === String(build.base)) {
      items.push(name);
    }
  }
  return items;
}

// What to tell the visitor when the worker failed. The browser gives no message when it couldn't load the worker's files
// (the connection or the server went away), nor when it ended the worker, most likely for its memory.
function workerErrorText(event, workerHasLoaded) {
  if (event.message) {
    return event.message;
  }
  if (!workerHasLoaded) {
    return 'Couldn\'t load the planner: check your connection (or the local server) and try again.';
  }
  return 'The browser stopped the planner, probably because it ran out of memory. Try again, or pick fewer mods.';
}

// Sends one question to the planner's worker. A new question ends the one being worked out.
function askWorker(job, message, onMessage) {
  if (S.worker && (S.job?.working || S.basesJob?.working)) {
    S.worker.terminate();
    S.worker = null;
    if (S.job && S.job !== job) {
      S.job.working = false;
    }
    if (S.basesJob && S.basesJob !== job) {
      S.basesJob.working = false;
    }
  }
  if (!S.worker) {
    S.worker = new Worker('craft2-worker.js', { type: 'module' });
    S.workerHasLoaded = false;
  }
  S.jobId += 1;
  const id = S.jobId;
  job.working = true;
  S.worker.onmessage = event => {
    S.workerHasLoaded = true;
    if (event.data.id !== id) {
      return;
    }
    if (event.data.progress) {
      job.progress = event.data.progress;
      const line = document.getElementById('craft2-progress');
      if (line) {
        line.textContent = progressText(job);
      }
      return;
    }
    if (event.data.error) {
      job.error = event.data.error;
    }
    if (event.data.error || event.data.result) {
      job.working = false;
    }
    onMessage(event.data);
    X.rerender();
  };
  S.worker.onerror = event => {
    job.error = workerErrorText(event, S.workerHasLoaded);
    job.working = false;
    S.worker = null;
    X.rerender();
  };
  S.worker.postMessage({ id, ...message });
}

const progressText = job => `Working out: ${job.progress}…`;

function workerMessage(build, B, targets) {
  return {
    baseId: build.base, item: B.item ?? null, ilvl: build.ilvl,
    targets: targets.map(target => ({ id: target.m.id, minTier: target.minTier })),
  };
}

// The plans for the item: a job { plans, starts, unpriced, working, progress, error }, or null when not asked for yet.
function plansFor(build, B, targets) {
  const asked = itemKey(build, targets);
  if (S.requestedKey !== asked) {
    return null;
  }
  const key = asked + X.pricesKey();
  if (S.job?.key === key) {
    return S.job;
  }
  const job = { key, plans: [], starts: [], unpriced: [], working: false, progress: 'starting', error: null };
  S.job = job;
  S.basesJob = null;
  const chosen = targets.filter(target => target.on);
  let start = null;
  if (build.start) {
    start = { target: chosen.findIndex(target => target.m.id === build.start.id), price: build.start.price };
  }
  const message = { kind: 'plan', ...workerMessage(build, B, chosen), start, prices: poe2PriceSnapshot([B], build.ilvl, priceContext()) };
  askWorker(job, message, data => {
    if (data.plan) {
      job.plans = [...job.plans, data.plan].sort((a, b) => a.cost - b.cost);
    }
    if (data.result) {
      Object.assign(job, { plans: data.result.plans ?? [], starts: data.result.starts ?? [], unpriced: data.result.unpriced ?? [], error: data.result.error ?? null });
    }
  });
  return job;
}

function compareBasesNow(build, targets) {
  const plain = craftBaseNow(build.base, GAME);
  const items = otherLimitItems(build);
  const variants = [plain, ...items.map(name => baseItemOf(plain, name, S.index))];
  const job = { key: S.job?.key, rows: null, working: false, progress: 'starting', error: null };
  S.basesJob = job;
  const message = {
    kind: 'bases', ...workerMessage(build, plain, targets.filter(target => target.on)), items,
    prices: poe2PriceSnapshot(variants, build.ilvl, priceContext()),
  };
  askWorker(job, message, data => {
    if (data.result) {
      job.rows = data.result;
    }
  });
  X.rerender();
}

// For the site search: opens a view (see craftPoe2Panel) or a base in the Item builder. They work before the tab was
// ever drawn, so the store is passed in; the caller draws the tab. Picks are kept per base.
export function showCraft2View(store, view) {
  S.view = view;
  store.set('craft2View', view);
}

export function showCraft2Base(store, baseId, item) {
  const choice = { base: baseId, item, start: null };
  if (S.build !== null) {
    Object.assign(S.build, choice);
  }
  store.set('craft2Build', { ...store.get('craft2Build', {}), ...S.build, ...choice });
  S.basesJob = null;
  showCraft2View(store, 'builder');
}

// ---------- the panel ----------
export function craftPoe2Panel(helpers) {
  X = helpers;
  const { el } = X;
  ensureData();
  if (S.error) {
    return [el('p', { class: 'status err' }, `Couldn't load the PoE 2 crafting data: ${S.error}`)];
  }
  if (!S.index) {
    return [el('p', { class: 'muted' }, 'Loading crafting data…')];
  }
  S.view ??= X.store.get('craft2View', 'ideas');
  const viewButton = (view, label) => el('button', {
    class: 'seg' + (S.view === view ? ' on' : ''), 'aria-pressed': String(S.view === view), onclick: () => show(view),
  }, label);
  const parts = [
    el('p', { class: 'lede' }, 'Step-by-step ways to craft a PoE 2 item, ranked by expected cost in Exalted Orbs. ',
      'No orb in PoE 2 rerolls a whole rare item, so a plan starts again on a fresh base whenever that is cheaper than a repair, and tells you what a better base is worth.'),
    el('div', { class: 'segs', role: 'group', 'aria-label': 'Crafting view' },
      viewButton('ideas', 'Craft ideas'), viewButton('builder', 'Item builder'), viewButton('guides', 'Crafting guides'), viewButton('bench', 'Workbench'), viewButton('sim', 'Simulator')),
  ];
  const views = { ideas: ideasView, builder: builderView, guides: guidesView, bench: benchView, sim: simView };
  parts.push(...(views[S.view] ?? ideasView)(), sourcesNote());
  return parts.filter(Boolean);
}

function show(view) {
  S.view = view;
  X.store.set('craft2View', view);
  X.rerender();
}

function sourcesNote() {
  const { el } = X;
  return el('p', { class: 'muted small' }, `Mods, tiers and weights: ${S.index.source} (${S.index.dataLeague}), built ${S.index.built}. `,
    'Rules: item texts on poe2db and GGG\'s 1.0.0 patch notes. GGG doesn\'t publish the odds of Desecrated mods (a player\'s estimate) or what catalysts do to the weights (Craft of Exile\'s formula). ',
    'Costs are averages, so real crafts land above or below them.');
}

// ---------- craft ideas ----------
function ideasView() {
  const { el } = X;
  return [
    el('p', { class: 'muted' }, 'Common goals to start from. They open in the Item builder, where every mod and tier can be changed. They are typical crafts for the slot, not a count of what players wear.'),
    el('div', { class: 'cards' }, IDEAS.map(idea => el('button', { class: 'card', onclick: () => openIdea(idea) },
      el('b', {}, idea.item ?? idea.base), el('span', { class: 'name' }, idea.name),
      idea.mods.map(([text]) => el('small', {}, text)),
      el('small', { class: 'muted' }, `item level ${idea.ilvl}`)))),
  ];
}

function openIdea(idea) {
  const baseId = baseIdNamed(idea.base);
  loadCraftBase(baseId, GAME).then(plain => {
    const build = currentBuild();
    const B = baseItemOf(plain, idea.item ?? null, S.index);
    Object.assign(build, { base: baseId, item: idea.item ?? '', ilvl: idea.ilvl, start: null });
    const picks = [];
    for (const [text, tiersBelow, source = 'base'] of idea.mods) {
      const mod = B.mods.find(m => m.text === text && m.src === source);
      if (mod) {
        picks.push({ id: mod.id, minTier: Math.max(0, bestTier(mod, idea.ilvl) - tiersBelow), on: true });
      }
    }
    build.picks[picksKey(build)] = picks;
    saveBuild();
    show('builder');
  });
}

// ---------- guides ----------
function guidesView() {
  const { el } = X;
  return [
    el('p', { class: 'muted' }, 'The methods current guides describe, in short. The planner works from the rules and prices, not from these texts, so where they disagree the plan shows what today\'s prices favour.'),
    el('div', { class: 'guidecards' }, GUIDES.map(guide => el('section', {},
      el('h3', {}, guide.title),
      el('p', {}, el('b', {}, 'When: '), guide.when),
      el('ol', {}, guide.steps.map(step => el('li', {}, richText(step)))),
      guide.strategy ? el('p', { class: 'muted small' }, `In the plans: "${guide.strategy}".`) : null,
      el('p', { class: 'muted small' }, 'Sources: ', guide.sources.flatMap((source, i) => [i ? ', ' : '', el('a', { href: source.url, target: '_blank', rel: 'noopener noreferrer' }, source.name)]), '.')))),
  ];
}

// ---------- item builder ----------
function builderView() {
  const { el } = X;
  const build = currentBuild();
  const B = baseInUse(build);
  if (!B) {
    return [baseFilters(build), el('p', { class: 'muted' }, 'Loading mods…')];
  }
  const targets = targetsOf(build, B);
  const parts = [baseFilters(build), baseItemsView(build), el('div', { class: 'builder' }, itemCard(build, B, targets), modBrowser(build, B, targets))];
  if (targets.length === 0) {
    parts.push(el('p', { class: 'muted' }, 'Add mods from the lists: click a mod to see its tiers, then click the lowest tier you\'d accept.'));
    return parts;
  }
  parts.push(...plansSection(build, B, targets));
  return parts;
}

function baseFilters(build) {
  const { el } = X;
  const { bases, groups, bitems } = S.index;
  const search = el('input', { type: 'search', list: 'craft2-items', placeholder: 'e.g. Dusk Ring', value: build.item, 'aria-label': 'Search base items' });
  search.addEventListener('change', () => {
    const query = search.value.trim().toLowerCase();
    const item = Object.keys(bitems).find(name => name.toLowerCase() === query);
    if (item) {
      chooseBase(String(bitems[item]), item);
    }
  });
  const basesOfGroup = group => Object.entries(bases).filter(([, base]) => String(base.group) === group).sort((a, b) => a[1].name.localeCompare(b[1].name));
  return el('div', { class: 'filters' },
    el('label', {}, 'Base item', search, el('datalist', { id: 'craft2-items' }, Object.keys(bitems).map(name => el('option', { value: name })))),
    el('label', {}, 'Base type', el('select', { onchange: event => chooseBase(event.target.value, '') },
      Object.entries(groups).map(([group, { name }]) => el('optgroup', { label: name },
        basesOfGroup(group).map(([id, base]) => el('option', { value: id, selected: id === String(build.base) }, base.name)))))),
    el('label', {}, 'Item level', numberInput(build.ilvl, value => {
      build.ilvl = Math.max(1, Math.min(100, value || DEFAULT_ITEM_LEVEL));
      changed();
    })));
}

// The base items of this type with what their implicits give: they roll the same mods, but for the ones that change the limits.
function baseItemsView(build) {
  const { el } = X;
  const rows = Object.entries(S.index.baseItems).filter(([, item]) => String(item.base) === String(build.base));
  rows.sort((a, b) => Number(hasOwnLimits(b[0])) - Number(hasOwnLimits(a[0])) || b[1].level - a[1].level || a[0].localeCompare(b[0]));
  const details = el('details', { class: 'morefilters' }, el('summary', {}, `Base items of this type (${rows.length})`));
  details.addEventListener('toggle', () => {
    if (!details.open || details.querySelector('table')) {
      return;
    }
    details.append(
      el('p', { class: 'muted small' }, 'All of them roll the mods listed below. Those on top also change how many prefixes or suffixes fit.'),
      el('div', { class: 'scroll' }, el('table', { class: 'mini' },
        el('thead', {}, el('tr', {}, ['Base item', 'Drops from level', 'Implicit', ''].map(title => el('th', { scope: 'col' }, title)))),
        el('tbody', {}, rows.map(([name, item]) => el('tr', { class: hasOwnLimits(name) ? 'best' : '' },
          el('td', {}, name), el('td', {}, item.level || '–'), el('td', {}, item.implicits.join(' · ') || 'none'),
          el('td', {}, name === build.item ? 'chosen' : el('button', { type: 'button', class: 'ghost small', onclick: () => chooseBase(String(build.base), name) }, 'use'))))))));
  });
  return details;
}

function sourceTag(mod) {
  return X.el('span', { class: `srctag ${sourceStyle(mod.src)}` }, SOURCE_LABEL[mod.src]);
}

// The wanted mods, prefixes and suffixes side by side.
function itemCard(build, B, targets) {
  const { el } = X;
  const asked = S.requestedKey === itemKey(build, targets) ? S.job : null;
  const best = asked?.plans.find(plan => plan.ok);
  const row = target => el('li', { class: target.on ? '' : 'off' },
    el('span', { class: `mt ${sourceStyle(target.m.src)}` }, C.modText(target.m, target.minTier), ' ', catChips(target.m, 3)),
    el('span', { class: 'mctl' }, sourceTag(target.m), tierSelect(build, target),
      el('label', { class: 'check', title: 'Leave it out of the plan without removing it' }, el('input', { type: 'checkbox', checked: target.on, onchange: event => {
        target.pick.on = event.target.checked;
        changed();
      } }), 'use'),
      el('button', { class: 'linklike', 'aria-label': 'Remove ' + target.m.text, onclick: () => {
        build.picks[picksKey(build)] = picksOf(build).filter(pick => pick !== target.pick);
        changed();
      } }, '✕')));
  const sideList = side => {
    const onSide = targets.filter(target => target.m.affix === side);
    const used = onSide.filter(target => target.on).length;
    const limit = B.max[side];
    const open = [];
    for (let i = used; i < limit; i++) {
      open.push(el('li', { class: 'empty' }, `any ${SIDE[side].toLowerCase()}`));
    }
    return el('div', { class: 'slots' },
      el('h4', { class: used > limit ? 'over' : '' }, `${SIDE[side]}es ${used}/${limit}`, used > limit ? ' — too many' : ''),
      el('ul', { class: 'mods' }, onSide.map(row), open));
  };
  return el('section', { class: 'itemcard', 'aria-label': 'Item being built' },
    el('header', {},
      el('b', { class: 'iname' }, build.item || B.name),
      el('small', {}, `${S.index.bases[build.base].name}, item level ${build.ilvl}`),
      B.exp ? el('small', { class: 'expimp' }, B.exp.implicits.join(' · ')) : null,
      el('span', { class: 'iprice' }, best ? ['≈ ', el('b', { class: 'gold' }, money(best.cost)), el('small', { class: 'muted' }, ` ${best.name}${asked.working ? ' (so far)' : ''}`)] : null)),
    el('div', { class: 'sides' }, sideList('p'), sideList('s')),
    targets.length ? el('div', { class: 'cardbtns' },
      el('button', { class: 'ghost', onclick: () => {
        build.picks[picksKey(build)] = [];
        changed();
      } }, 'Clear all')) : null);
}

function tierSelect(build, target) {
  const { el } = X;
  const best = bestTier(target.m, build.ilvl);
  const options = [];
  for (let t = best; t >= 0; t--) {
    options.push(el('option', { value: t, selected: t === target.minTier }, `${C.tierLabel(target.m, t, build.ilvl)}${t < best ? ' or better' : ''}: ${C.modText(target.m, t).slice(0, 40)}`));
  }
  return el('select', { 'aria-label': 'Lowest tier for ' + target.m.text, onchange: event => {
    target.pick.minTier = Number(event.target.value);
    changed();
  } }, options);
}

// Every mod the base can have; each opens to its tiers.
function modBrowser(build, B, targets) {
  const { el } = X;
  const shares = rollShares(B, build.ilvl);
  const chosen = new Map(targets.map(target => [target.m, target]));
  const picked = targets.filter(target => target.on);
  const isFull = side => picked.filter(target => target.m.affix === side).length >= B.max[side];
  const pick = (mod, tier) => {
    const target = chosen.get(mod);
    if (target) {
      Object.assign(target.pick, { minTier: tier, on: true });
    } else {
      picksOf(build).push({ id: mod.id, minTier: tier, on: true });
    }
    changed();
  };
  const howToGet = mod => {
    if (mod.src === 'desecrated') {
      const lord = Object.values(LORDS).find(entry => mod.tags.includes(entry.tag));
      return lord ? `bone (${lord.name})` : 'bone';
    }
    if (mod.src === 'essence') {
      return essencesGiving(B, mod).map(essence => essence.name).join(' or ');
    }
    if (mod.src === BLOODFORGED) {
      return vialsGiving(B, mod).map(({ name, possible }) => `${name}, 1 in ${possible}`).join(' or ');
    }
    const share = C.pctText(shares.of(mod));
    return mod.src === 'base' ? share : `${share} with ${RUNE_MODIFIERS_POE2[mod.src].rune}`;
  };
  const modRow = mod => {
    const clash = chosen.has(mod) ? null : picked.find(target => target.m.groups.some(group => mod.groups.includes(group)));
    let problem = '';
    if (clash) {
      problem = `Same mod group as "${clash.m.text}"`;
    } else if (!chosen.has(mod) && isFull(mod.affix)) {
      problem = `No ${SIDE[mod.affix].toLowerCase()} slot left`;
    }
    const details = el('details', { class: 'mrow' + (chosen.has(mod) ? ' on' : '') + (problem ? ' blocked' : ''), 'data-text': searchText(mod), 'data-cats': [...modCats(mod), mod.src].join(' '), title: problem || null, open: S.openMods.has(mod.id) },
      el('summary', {}, el('span', { class: `mt ${sourceStyle(mod.src)}` }, chosen.has(mod) ? '✓ ' : '', C.modText(mod, bestTier(mod, build.ilvl))),
        catChips(mod, 3), sourceTag(mod), el('span', { class: 'mch', 'data-tip': chanceTip(B, mod, shares.weightOf(mod), shares) }, howToGet(mod))),
      problem ? el('p', { class: 'muted small' }, problem + '. You can still pick it; the planner will say that it doesn\'t fit.') : null,
      S.openMods.has(mod.id) ? tierTable(build, B, mod, chosen.get(mod), shares, pick) : null);
    details.addEventListener('toggle', () => {
      if (!details.open) {
        S.openMods.delete(mod.id);
        return;
      }
      S.openMods.add(mod.id);
      if (!details.querySelector('table')) {
        details.append(tierTable(build, B, mod, chosen.get(mod), shares, pick));
      }
    });
    return details;
  };
  const column = (side, title) => {
    const mods = B.mods.filter(mod => mod.affix === side);
    mods.sort((a, b) => SOURCE_ORDER.indexOf(a.src) - SOURCE_ORDER.indexOf(b.src) || shares.of(b) - shares.of(a) || a.text.localeCompare(b.text));
    return el('div', { class: 'mcol' }, el('h4', {}, `${title} (${mods.length})`), modListHead('Chance / how'), mods.map(modRow));
  };
  const columns = el('div', { class: 'mcols' }, column('p', 'Prefixes'), column('s', 'Suffixes'));
  // Filtering hides rows in place, so the search box keeps the focus while typing.
  const applyFilter = () => {
    const query = build.query.trim().toLowerCase();
    // (A kind of mod this base doesn't have has no button here to switch it off with.)
    const present = kindsPresent(B);
    const wantedKinds = build.cats.filter(cat => present.has(cat));
    for (const row of columns.querySelectorAll('.mrow')) {
      const cats = row.dataset.cats.split(' ');
      row.hidden = !row.dataset.text.includes(query) || !wantedKinds.every(cat => cats.includes(cat));
    }
  };
  const search = el('input', { type: 'search', placeholder: 'Filter mods', value: build.query, 'aria-label': 'Filter mods' });
  search.addEventListener('input', () => {
    build.query = search.value;
    saveBuild();
    applyFilter();
  });
  applyFilter();
  return el('section', { class: 'browser panel', 'aria-label': 'All mods for this base' },
    el('div', { class: 'panel-head' }, el('h4', {}, `All mods for this base (${B.mods.length})`)),
    el('div', { class: 'panel-body' },
      el('div', { class: 'filters' }, el('label', {}, 'Search', search)),
      categoryBar(build, B, applyFilter),
      columns,
      el('p', { class: 'muted small' }, 'The share is how often one new random mod (on an empty item of this level) is this one, at any tier; for a mod that needs a rune, with that rune in the socket. Point at a share for the weight itself. Open a mod for its tiers.')));
}

// What the search box looks in: the mod's text and how you get it.
function searchText(mod) {
  const words = [mod.text, SOURCE_LABEL[mod.src]];
  if (mod.src in RUNE_MODIFIERS_POE2) {
    words.push(RUNE_MODIFIERS_POE2[mod.src].rune);
  }
  for (const [vial, { name }] of Object.entries(BLOODVIALS_POE2)) {
    if (isOfBloodvial(mod, vial)) {
      words.push(name);
    }
  }
  return words.join(' ').toLowerCase();
}

// The categories and sources of this base's mods: what the browser can be filtered by.
function kindsPresent(B) {
  return new Set(B.mods.flatMap(mod => [...modCats(mod), mod.src]));
}

function categoryBar(build, B, applyFilter) {
  const { el } = X;
  const present = kindsPresent(B);
  const sources = SOURCE_ORDER.filter(source => source !== 'base');
  return el('div', { class: 'catbar', role: 'group', 'aria-label': 'Mod categories' },
    [...CATS.map(([key]) => key), 'other', ...sources].filter(key => present.has(key)).map(key => {
      const button = el('button', { type: 'button', class: 'cat c-' + key, 'aria-pressed': String(build.cats.includes(key)) }, CAT_LABEL[key] ?? SOURCE_LABEL[key]);
      button.addEventListener('click', () => {
        build.cats = build.cats.includes(key) ? build.cats.filter(cat => cat !== key) : [...build.cats, key];
        button.setAttribute('aria-pressed', String(build.cats.includes(key)));
        saveBuild();
        applyFilter();
      });
      return button;
    }));
}

// How often one new random mod on an empty rare item of this level is this one: { of(mod), weightOf(mod), totalFor(mod) (the
// weight of all it rolls against) }. A mod that needs a rune is measured with that rune in the socket; one no orb rolls has a share of 0.
function rollShares(B, ilvl) {
  const weightOf = new Map();
  const totals = {};
  for (const source of ['base', ...runeFamiliesFor(B)]) {
    totals[source] = 0;
    const item = { ...C.newItem(B, { ilvl, rarity: 'rare' }), rune: source === 'base' ? null : source };
    for (const entry of poolOf(item)) {
      totals[source] += entry.w;
      if (entry.m.src === source) {
        weightOf.set(entry.m, (weightOf.get(entry.m) ?? 0) + entry.w);
      }
    }
  }
  const totalFor = mod => totals[mod.src];
  return {
    of: mod => (weightOf.has(mod) ? weightOf.get(mod) / totalFor(mod) : 0),
    weightOf: mod => weightOf.get(mod) ?? 0,
    totalFor,
  };
}

// The weight behind a mod's share, for its pop-up. Jewels have no known weights, so theirs only count tiers.
function chanceTip(B, mod, weight, shares) {
  let totalLabel = 'all prefixes and suffixes at this item level';
  if (mod.src in RUNE_MODIFIERS_POE2) {
    totalLabel += ` with ${RUNE_MODIFIERS_POE2[mod.src].rune}`;
  }
  const text = weightTip(weight, shares.totalFor(mod), totalLabel);
  if (text && B.info.equalWeights) {
    return `${text}\n(real weights unknown: every tier counts the same)`;
  }
  return text;
}

// The Bloodvials that can make this mod on this base, and how many mods each can make here: [{ name, possible }].
function vialsGiving(B, mod) {
  return bloodvialsFor(B).filter(vial => isOfBloodvial(mod, vial))
    .map(vial => ({ name: BLOODVIALS_POE2[vial].name, possible: B.mods.filter(other => isOfBloodvial(other, vial)).length }));
}

const nameAndPrice = name => (isFinite(price(name)) ? `${name}, ${money(price(name))}` : name);

// What a mod needs besides orbs, for its tier table: its rune or its Bloodvial.
function needsText(B, mod) {
  if (mod.src in RUNE_MODIFIERS_POE2) {
    return nameAndPrice(RUNE_MODIFIERS_POE2[mod.src].rune);
  }
  return vialsGiving(B, mod).map(({ name }) => nameAndPrice(name)).join('; ');
}

const essencesGiving = (B, mod) => B.essences.filter(essence => essence.options.some(([id]) => id === mod.id));

function tierTable(build, B, mod, target, shares, pick) {
  const { el } = X;
  const essenceOfTier = t => {
    const names = [];
    for (const essence of B.essences) {
      if (essence.options.some(([id, tier]) => id === mod.id && tier === t)) {
        const each = price(essence.name);
        names.push(`${essence.name}${essence.options.length > 1 ? ' (one of several mods)' : ''}${isFinite(each) ? `, ${money(each)}` : ''}`);
      }
    }
    return names.join('; ');
  };
  const rows = [];
  let weight = 0;
  for (let t = mod.tiers.length - 1; t >= 0; t--) {
    const tier = mod.tiers[t];
    const isTooHigh = tier.ilvl > build.ilvl;
    if (!isTooHigh) {
      weight += tier.w;
    }
    const isPicked = target?.minTier === t;
    let tip = null;
    if (isRolledByOrbs(mod) && !isTooHigh) {
      tip = tierWeightTip(tier.w, tier.w / shares.totalFor(mod), chanceTip(B, mod, weight, shares));
    }
    rows.push(el('tr', { class: (isPicked ? 'cur ' : '') + (isTooHigh ? 'off' : '') },
      el('td', {}, isTooHigh ? '—' : C.tierLabel(mod, t, build.ilvl)),
      el('td', { class: 'l' }, C.modText(mod, t)),
      el('td', {}, tier.ilvl),
      el('td', { 'data-tip': tip }, isRolledByOrbs(mod) && !isTooHigh ? C.pctText(weight / shares.totalFor(mod)) : '–'),
      el('td', { class: 'l' }, essenceOfTier(t) || needsText(B, mod)),
      el('td', {}, isTooHigh ? el('small', { class: 'muted' }, `item level ${tier.ilvl}+`)
        : el('button', { class: 'ghost small', 'aria-label': `Use ${C.modText(mod, t)} or better`, onclick: () => pick(mod, t) }, isPicked ? '✓ picked' : 'this or better'))));
  }
  return el('div', { class: 'scroll' }, el('table', { class: 'tiers' },
    el('thead', {}, el('tr', {}, ['Tier', 'Values', 'Modifier level', 'This tier or better', 'Essence, alloy, rune or vial', ''].map(title => el('th', { scope: 'col' }, title)))),
    el('tbody', {}, rows)));
}

// ---------- plans ----------
function plansSection(build, B, targets) {
  const { el } = X;
  const chosen = targets.filter(target => target.on);
  const basePrice = basePriceName(B);
  const parts = [
    el('h3', { class: 'craft-h' }, 'How to craft it'),
    startNote(build, chosen),
    el('div', { class: 'filters' },
      priceBox(basePrice, `Price of a ${B.item ?? 'white'} base (ex)`),
      el('small', { class: 'muted' }, 'White bases aren\'t on the exchange, and plans use many: set what you pay (0 if you pick them up).'),
      el('button', { class: 'ghost', onclick: () => openBench(build, B, chosen) }, 'Open in the workbench')),
  ];
  const problem = problemWith(B, { ilvl: build.ilvl, targets: chosen });
  if (problem) {
    parts.push(el('p', { class: 'status err' }, problem));
    return parts;
  }
  if (S.requestedKey !== itemKey(build, targets)) {
    parts.push(el('div', { class: 'startbox' },
      el('button', { class: 'primary', onclick: () => {
        S.requestedKey = itemKey(build, targets);
        X.rerender();
      } }, 'Start computing'),
      el('small', { class: 'muted' }, ' Three mods take a few seconds. With four or more, above all with a resistance a Flux could make, the first plan can take from 10 seconds to a minute or more, and the others follow.')));
    return parts;
  }
  if (X.pricesLoading()) {
    parts.push(el('p', { class: 'working' }, 'Loading the last 24 hours of trades first…'));
    return parts;
  }
  parts.push(guessedWeightNote(B, chosen));
  const job = plansFor(build, B, targets);
  if (job.error) {
    parts.push(errorWithRetry(job.error, () => {
      S.job = null;
      X.rerender();
    }));
  }
  if (job.working) {
    parts.push(el('p', { class: 'working', id: 'craft2-progress', 'aria-live': 'polite' }, progressText(job)));
  }
  parts.push(plansView(job));
  if (!job.working && !job.error) {
    parts.push(startsTable(build, chosen, job), basesView(build, targets), pricesUsed(job, basePrice));
  }
  return parts;
}

// Said above the plans when nobody knows how often a picked mod comes up: every cost then rests on a guess. That is so for
// all Desecrated mods (DESECRATED_REVEAL_CHANCE), for those a Bloodvial gives and for everything on a jewel. What else a reader must know about the picked mods follows.
function guessedWeightNote(B, chosen) {
  const desecrated = chosen.filter(target => target.m.src === 'desecrated').map(target => target.m.text);
  const sentences = [];
  if (desecrated.length > 0) {
    sentences.push(`How often the Well of Souls offers ${desecrated.join(' or ')} is a player's estimate, with every Desecrated mod equally likely.`);
  }
  const bloodforged = chosen.filter(target => target.m.src === BLOODFORGED).map(target => target.m.text);
  if (bloodforged.length > 0) {
    sentences.push(`Nobody publishes how often a Bloodvial gives ${bloodforged.join(' or ')}: the plans take each of the vial's mods for this base to be equally likely.`);
  }
  if (B.info.equalWeights && chosen.some(target => target.m.src === 'base')) {
    sentences.push('Craft of Exile has no weights for jewels: the plans take every tier of every mod to be equally likely.');
  }
  if (sentences.length > 0) {
    sentences.push('The costs below rest on that guess.');
  }
  const runeFamilies = new Set(chosen.map(target => target.m.src).filter(source => source in RUNE_MODIFIERS_POE2));
  if (runeFamilies.size > 1) {
    sentences.push('These mods need two runes. The plans put the second in place of the first and count on the mods staying: the PoE 2 Wiki says a rune can be replaced, poe2db that it can\'t. Try it on a cheap item first.');
  }
  if (runeFamilies.has('destruction')) {
    sentences.push('The Destruction mod raises the numbers of other mods on the item, which the tiers here don\'t show.');
  }
  if (sentences.length === 0) {
    return null;
  }
  return X.el('p', { class: 'status' }, sentences.join(' '));
}

function errorWithRetry(text, onRetry) {
  const { el } = X;
  return el('p', { class: 'status err' }, text, ' ', el('button', { type: 'button', class: 'linklike', onclick: onRetry }, 'Try again'));
}

// A bought fractured item as the starting point, when one was chosen.
function startNote(build, chosen) {
  const { el } = X;
  if (!build.start) {
    return null;
  }
  const target = chosen.find(entry => entry.m.id === build.start.id);
  if (!target) {
    build.start = null;
    saveBuild();
    return null;
  }
  return el('p', { class: 'status' }, `Starting from a bought rare item with ${C.modText(target.m, target.minTier)} fractured, at `,
    el('b', {}, money(build.start.price)), ' each. ',
    el('button', { type: 'button', class: 'linklike', onclick: () => {
      build.start = null;
      changed();
    } }, 'Start from a white base again'));
}

function priceBox(name, label) {
  const info = priceInfo(name);
  const input = X.el('input', { type: 'number', min: 0, step: 'any', value: isFinite(info.v) ? Number(info.v.toPrecision(4)) : '', 'aria-label': label });
  input.addEventListener('change', () => setPrice(name, input.value === '' ? null : Math.max(0, Number(input.value))));
  return X.el('label', {}, label, input);
}

function plansView(job) {
  const { el } = X;
  const working = job.plans.filter(plan => plan.ok);
  const failed = job.plans.filter(plan => !plan.ok);
  if (working.length === 0) {
    return job.working || job.error ? null : el('p', { class: 'empty' }, 'No method reaches all of these mods. Loosen a tier or untick a mod, and check under "Prices used" that no needed currency is switched off.');
  }
  const best = working[0].cost;
  const mirror = price(MIRROR);
  return el('div', { class: 'plans' },
    el('h3', {}, 'Ways to craft it, cheapest first'),
    best > mirror ? el('p', { class: 'muted' }, `For scale: a Mirror of Kalandra is ${money(mirror)}.`) : null,
    working.map((plan, i) => planView(job, plan, i, best)),
    failed.length ? el('details', { class: 'morefilters' }, el('summary', {}, `${failed.length} that can't make it`),
      el('ul', {}, failed.map(plan => el('li', {}, `${plan.name}: ${plan.why}`)))) : null,
    howItWorks());
}

function planView(job, plan, rank, best) {
  const { el } = X;
  const id = planId(plan) + '-poe2';
  return el('details', { class: 'plan', open: rank === 0 },
    el('summary', {}, el('span', { class: 'rank' }, `${rank + 1}`), el('b', {}, plan.name),
      el('span', { class: 'cost' }, '≈ ', el('b', { class: 'gold' }, money(plan.cost))),
      rank === 0 ? badge('cheapest') : el('small', { class: 'muted' }, best > 0 ? `${C.fmtN(plan.cost / best)}× the first` : `${money(plan.cost)} more`),
      el('small', { class: 'muted', title: 'Fresh starts on average, the first included' }, `≈ ${C.fmtN(plan.basesUsed)} base${plan.basesUsed < 1.05 ? '' : 's'}`)),
    plan.alsoCalled.length ? el('p', { class: 'muted' }, `The same plan comes out for: ${plan.alsoCalled.join(', ')}.`) : null,
    plan.route ? routeView(plan) : null,
    el('h4', {}, 'The shortest path, when every step goes right'),
    stepsOl(plan.steps, id),
    el('p', { class: 'muted' }, 'Each step is the cheapest move from that state; "new base" means the result isn\'t worth repairing at these prices.'),
    plan.spread ? el('p', {}, 'Out of 400 simulated crafts half cost less than ', el('b', {}, money(plan.spread.p50)), `; 1 in 10 under ${money(plan.spread.p10)}, 9 in 10 under ${money(plan.spread.p90)}.`)
      : el('p', { class: 'muted' }, 'Too rare a craft to simulate: the average comes from the odds alone, and real crafts vary a lot around it.'),
    graphOfPlan(job, plan),
    plan.usage ? usageView(plan.usage) : null);
}

// A plan's state graph. The page is redrawn for every plan that arrives, so each graph is made once per job and put back:
// one that is open stays open, with its zoom and the chosen state.
function graphOfPlan(job, plan) {
  job.graphs ??= new Map();
  if (!job.graphs.has(plan.key)) {
    job.graphs.set(plan.key, graphView.graphSection(plan.graph, plan.cost, tooRareText(plan)));
  }
  return job.graphs.get(plan.key);
}

// Said in the state graph of a craft so rare that too few simulated ones finished to show how the cost spreads.
function tooRareText(plan) {
  return `Only ${plan.graph.finished} of the simulated crafts finished within three million moves, so the graph mostly shows where long crafts spend their time; the exact average is ${money(plan.cost)}.`;
}

// The route most crafts take: what the finished items went through, by how many wanted mods they had.
const STAGE_NAME = { start: 'White and magic', rare: 'Rare', fractured: 'Rare, one mod fractured' };

function routeView(plan) {
  const { el } = X;
  const { stages, last } = plan.route;
  const percent = share => `${Math.round(share * 100)}%`;
  const currencies = bill => bill.map(([name, number], i) => [i > 0 ? ' + ' : '', number > 1 ? `${C.fmtN(number)} × ` : '', nameIcon(name), ' ', name]);
  const moveView = move => el('li', {}, currencies(move.bill), ' ',
    el('small', { class: 'muted' }, `${move.times > 1 ? `about ${C.fmtN(move.times)} times` : 'once'}${move.share < 0.995 ? `, in ${percent(move.share)} of them` : ''}`));
  const stageView = stage => el('li', {},
    el('b', {}, STAGE_NAME[stage.kind], stage.kind === 'start' ? '' : `, ${stage.wanted} wanted mod${stage.wanted === 1 ? '' : 's'}`),
    el('small', { class: 'muted' }, ` ${percent(stage.share)} of crafts`),
    stage.kind !== 'start' && stage.has ? el('small', { class: 'from' }, `Most often with ${stage.has} (${percent(stage.hasShare)})`) : null,
    el('ul', {}, stage.moves.map(moveView)));
  const thrownAway = plan.basesUsed - 1;
  return el('section', { class: 'route' },
    el('h4', {}, 'The route most crafts take'),
    thrownAway >= 0.5 ? el('p', { class: 'muted' }, `On average ${C.fmtN(thrownAway)} earlier item${thrownAway < 1.5 ? ' is' : 's are'} thrown away first. This is what happens to the one that gets finished:`) : null,
    el('ol', { class: 'steps' }, stages.map(stageView)),
    el('p', {}, 'The last mod comes from ', last.map((move, i) => [i > 0 ? ', ' : '', currencies(move.bill), ` (${percent(move.share)})`]), '.'),
    el('p', { class: 'muted' }, 'From the simulated crafts. A miss can send the item back a stage, so each count covers all visits; "about" is the middle craft of those that used the move. Rare detours are left out.'));
}

// What a whole craft uses, next to what the exchange trades.
function usageView(usage) {
  const { el } = X;
  const value = item => item.mean * (price(item.name) || 0);
  const items = [...usage.items].sort((a, b) => value(b) - value(a));
  const whole = number => C.fmtN(Math.ceil(number));
  const tradedText = name => {
    const volume = X.economy.volume(name);
    if (!volume) {
      return 'not on the exchange';
    }
    const perDay = volume.perHour * 24;
    return perDay >= 1 ? `${C.fmtN(perDay)} a day` : 'hardly any';
  };
  return el('section', { class: 'usage' },
    el('h4', {}, 'Currency used'),
    el('div', { class: 'scroll' }, el('table', { class: 'cmp' },
      el('thead', {}, el('tr', {}, ['Currency', 'Average', '66% need at most', '90% need at most', 'Average value', 'Traded', ''].map((title, i) => el('th', { scope: 'col', class: i ? '' : 'l' }, title)))),
      el('tbody', {}, items.map(item => el('tr', {},
        el('td', { class: 'l' }, nameIcon(item.name), ' ', item.name),
        el('td', {}, C.fmtN(item.mean)), el('td', {}, whole(item.q66)), el('td', {}, whole(item.q90)),
        el('td', {}, money(value(item))), el('td', { class: 'muted' }, tradedText(item.name)),
        el('td', {}, canAvoid(item.name) ? el('button', { type: 'button', class: 'linklike small', title: 'Plan again without this currency (undo under "Prices used")', onclick: () => avoid(item.name) }, 'avoid') : null)))))),
    el('p', { class: 'muted small' }, `From ${usage.runs} simulated crafts that follow this plan.`));
}

const canAvoid = name => name !== EXALTED && !name.startsWith('Normal ') && !name.startsWith('Bought ');

function avoid(name) {
  setPrice(name, 'off');
  const build = currentBuild();
  S.requestedKey = itemKey(build, targetsOf(build, baseInUse(build)));
  X.rerender();
}

function howItWorks() {
  const { el } = X;
  return el('details', { class: 'worked' }, el('summary', {}, 'How the costs are worked out'),
    el('ul', {},
      el('li', {}, 'The craft is a game of states: which wanted mods are on the item, which are blocked by a lower tier, how much junk each side has, and which mod is fractured, Desecrated or crafted. From each state the planner knows every orb, omen, essence and bone with its exact odds, and one more move: a fresh base.'),
      el('li', {}, 'It finds the cheapest strategy from every state at once. "Best mix" may use everything; the other plans each leave something out, so you can see what it is worth.'),
      el('li', {}, 'Greater and Perfect orbs cut the tiers below their minimum modifier level (44 and 70 for Transmutation and Augmentation, 35 and 50 for Regal, Exalted and Chaos). A mod with no tier above it keeps its best one.'),
      el('li', {}, 'An item holds one crafted mod (essence or alloy) and one Desecrated mod. (The rune Astrid\'s Creativity allows a second crafted one on an item with a socket; the plans don\'t use it.) A Fracturing Orb needs four mods it can fracture, and a Desecrated one isn\'t (1.0.0).'),
      el('li', {}, `The Well of Souls offers three mods of one side (six with Abyssal Echoes), ordinary ones at their usual weights. Desecrated ones are rare without a lord's omen: the plans take one in ${Math.round(DESECRATED_REVEAL_CHANCE * 100)}% of reveals, a player\'s estimate, since nobody publishes the odds. The Sovereign, Liege and Blackblooded omens guarantee one.`),
      el('li', {}, `${OMEN_WHITTLING} is planned for the last mod: when the item has one unwanted mod and its level is below every wanted one's, the omen is sure to take it. With more unwanted mods the plans don't use it, though it may be safe: compare the levels yourself.`),
      el('li', {}, 'A Forgemark turns one unwanted mod into a random mod of the same side at the usual weights and fractures it, so it either gives the craft its start or ends it. Plans mark one mod; the game lets you mark several before the one reforge.'),
      el('li', {}, 'Decay, Marksman, Chronomancy, Soul, Berserking and Destruction mods roll only with their rune in a socket. A plan that needs one adds an Artificer\'s Orb and the rune to every item it puts them in, at the moment that is cheapest, and from then on every orb can roll that family next to the ordinary mods. Their weights are Craft of Exile\'s, like the ordinary mods\'.'),
      el('li', {}, 'A Bloodvial turns a suffix of your choice into one of its Bloodforged mods, fractured, on rare items of level 65 and up with nothing fractured yet. So each item gets one try, and a miss usually means a new base.'),
      el('li', {}, 'On rings, amulets and Grasping Mails, Omen of Catalysing Exaltation spends the catalyst quality to make matching mods likelier: 5 times at 20% quality. That and the number of catalysts it takes are Craft of Exile\'s formulas, not published by GGG. Plans fill the quality up before each such Exalted Orb. A Breach Ring or Essence of the Breach\'s mod raises the cap; that essence\'s mod comes fractured, so it is only planned when you pick it.'),
      el('li', {}, 'A Flux turns one random elemental resistance into its own type at the same tier, never a fractured or Desecrated one, and not when the item has that type already. Plans use one to rescue a resistance you didn\'t ask for. Chaos resistance has fewer tiers: the two best elemental ones become its best and second best.'),
      el('li', {}, `Left out of the plans: Homogenising, Coronation and Alchemy omens, Essence of the Abyss, Altered Collarbones, upgrading Forgemarks, the quality a finished item keeps, a second socket, runes for their own bonus and corruption.`)));
}

// ---------- which base to start from ----------
function startsTable(build, chosen, job) {
  const { el } = X;
  const rows = job.starts.filter(start => start.worth > 0).slice(0, 10);
  if (rows.length === 0) {
    return null;
  }
  const rowView = start => {
    const name = start.kind === 'magic' ? 'Magic item with ' : 'Rare item with ';
    let action = null;
    if (start.fractured !== null) {
      action = el('button', { type: 'button', class: 'ghost small', title: 'Plans every fresh start from such an item at half of what it is worth; set your price there', onclick: () => {
        build.start = { id: chosen[start.fractured].m.id, price: Number((start.worth / 2).toPrecision(2)) };
        saveBuild();
        S.requestedKey = itemKey(build, chosen);
        X.rerender();
      } }, 'plan from one');
    }
    return el('tr', {}, el('td', { class: 'l' }, name, start.mods.join(' and '), start.kind === 'fractured' ? ' fractured and three other mods' : ', no other mod'),
      el('td', {}, money(start.left)), el('td', {}, el('b', { class: 'gold' }, money(start.worth))), el('td', {}, action));
  };
  return el('section', { class: 'basechoice' },
    el('h3', { class: 'craft-h' }, 'Better bases to look for'),
    el('p', { class: 'muted' }, 'Bought ready-made, these replace the opening of the cheapest plan. Anything under the last price saves you money.'),
    el('div', { class: 'scroll' }, el('table', { class: 'cmp' },
      el('thead', {}, el('tr', {}, ['Start from', 'Left to pay', 'Worth up to', ''].map((title, i) => el('th', { scope: 'col', class: i ? '' : 'l' }, title)))),
      el('tbody', {}, rows.map(rowView)))));
}

// The same mods on the special base items.
function basesView(build, targets) {
  const { el } = X;
  const items = otherLimitItems(build);
  if (items.length === 0 || build.start) {
    return null;
  }
  const job = S.basesJob;
  let body = el('button', { class: 'ghost', onclick: () => compareBasesNow(build, targets) }, `Compare with ${items.length} bases that have other affix limits or a higher quality cap`);
  if (job?.error) {
    body = errorWithRetry(job.error, () => compareBasesNow(build, targets));
  } else if (job?.working) {
    body = el('p', { class: 'working', id: 'craft2-progress', 'aria-live': 'polite' }, progressText(job));
  } else if (job?.rows) {
    body = basesTable(build, job.rows);
  }
  return el('section', { class: 'basechoice' }, el('h3', { class: 'craft-h' }, 'Special bases'), body);
}

function basesTable(build, rows) {
  const { el } = X;
  const working = rows.filter(row => row.ok).sort((a, b) => a.cost - b.cost);
  const failed = rows.filter(row => !row.ok);
  const worthText = row => {
    if (row.worthPerBase === undefined) {
      return '–';
    }
    return row.worthPerBase > 0 ? money(row.worthPerBase) : 'nothing';
  };
  return el('div', {},
    el('p', { class: 'muted' }, 'The last column is what one such base may cost before the plain one is the better buy. Special bases aren\'t on the exchange: the price used is a guess until you set yours in the item builder.'),
    el('div', { class: 'scroll' }, el('table', { class: 'cmp' },
      el('thead', {}, el('tr', {}, ['Base', 'Prefixes / suffixes', 'Whole craft', 'Bases used', 'Price used per base', 'Worth up to, per base', ''].map((title, i) => el('th', { scope: 'col', class: i ? '' : 'l' }, title)))),
      el('tbody', {}, working.map((row, i) => el('tr', { class: i === 0 ? 'cur' : '' },
        el('td', { class: 'l' }, row.name), el('td', {}, `${row.prefixes} / ${row.suffixes}`), el('td', {}, money(row.cost)),
        el('td', {}, C.fmtN(row.basesUsed)), el('td', {}, money(row.basePrice)), el('td', {}, worthText(row)),
        el('td', {}, row.item && row.item !== build.item ? el('button', { type: 'button', class: 'ghost small', onclick: () => useSameMods(build, row.item) }, 'use it') : null)))))),
    failed.length ? el('p', { class: 'muted small' }, `These can't hold the mods: ${failed.map(row => row.name).join(', ')}.`) : null);
}

function useSameMods(build, item) {
  const picks = picksOf(build).map(pick => ({ ...pick }));
  build.item = item;
  build.picks[picksKey(build)] = picks;
  build.start = null;
  changed();
}

function pricesUsed(job, basePrice) {
  const { el } = X;
  const names = new Set([basePrice, EXALTED, DIVINE_ORB, MIRROR, ...job.unpriced]);
  for (const plan of job.plans) {
    for (const step of plan.steps ?? []) {
      for (const name of Object.keys(step.bill)) {
        names.add(name);
      }
    }
    for (const item of plan.usage?.items ?? []) {
      names.add(item.name);
    }
  }
  // (Switched-off currencies stay listed, so that they can be used again.)
  for (const [name, value] of Object.entries(craftOverrides(X.store, GAME))) {
    if (value === 'off') {
      names.add(name);
    }
  }
  names.delete('Bought fractured item');
  const row = name => {
    const info = priceInfo(name);
    const input = el('input', { type: 'number', min: 0, step: 'any', value: isFinite(info.v) ? Number(info.v.toPrecision(4)) : '', 'aria-label': name });
    input.addEventListener('change', () => setPrice(name, input.value === '' ? null : Number(input.value)));
    return el('label', {}, el('span', {}, nameIcon(name), ' ', name, ' ', el('small', { class: info.src === 'not used' ? 'down' : 'muted' }, priceSourceText(info)),
      info.src === 'not used' ? [' ', el('button', { type: 'button', class: 'linklike small', onclick: event => {
        event.preventDefault();
        setPrice(name, null);
      } }, 'use again')] : null), input);
  };
  return el('details', { class: 'morefilters' }, el('summary', {}, 'Prices used (Exalted Orbs)'),
    el('div', { class: 'prices' }, [...names].sort().map(row)),
    el('p', { class: 'muted' }, '"exchange" is the typical price of the last day\'s trades; "estimate" with a league\'s name is that league\'s price, for what yours didn\'t trade enough; "estimate" alone comes from a saved price list or, for bases, is a guess; "unknown" isn\'t traded, so no plan uses it until you type a price. Clear a box to undo your own price.'));
}

// ---------- workbench ----------
function openBench(build, B, targets) {
  S.bench = { B, ilvl: build.ilvl, targets, item: C.newItem(B, { ilvl: build.ilvl }), log: [], spent: {}, essence: 0, bone: 'Preserved', boneOmens: {} };
  show('bench');
}

function benchView() {
  const { el } = X;
  if (S.bench === null) {
    const build = currentBuild();
    const B = baseInUse(build);
    if (!B) {
      return [el('p', { class: 'muted' }, 'Loading mods…')];
    }
    S.bench = { B, ilvl: build.ilvl, targets: targetsOf(build, B).filter(target => target.on), item: C.newItem(B, { ilvl: build.ilvl }), log: [], spent: {}, essence: 0, bone: 'Preserved', boneOmens: {} };
  }
  const bench = S.bench;
  let total = 0;
  for (const [name, number] of Object.entries(bench.spent)) {
    total += number * (price(name) || 0);
  }
  return [el('div', { class: 'bench' }, benchItem(bench),
    el('div', {}, benchControls(bench),
      el('p', {}, 'Spent: ', el('b', { class: 'gold' }, money(total)), ' ', el('button', { class: 'linklike', onclick: () => {
        bench.spent = {};
        bench.log = [];
        X.rerender();
      } }, 'reset'), el('small', { class: 'muted' }, ' ', Object.entries(bench.spent).map(([name, number]) => `${number} × ${name}`).join(', '))),
      el('ol', { class: 'log', reversed: true }, bench.log.map(entry => el('li', { class: entry.ok ? '' : 'muted' }, entry.message, entry.cost ? el('small', { class: 'muted' }, ` (${money(entry.cost)})`) : null)))))];
}

function runOnBench(bench, action) {
  const result = applyTo(bench.item, action);
  let cost = 0;
  for (const [name, number] of Object.entries(result.spent)) {
    bench.spent[name] = (bench.spent[name] ?? 0) + number;
    cost += number * (price(name) || 0);
  }
  bench.log.unshift({ ok: result.ok, message: result.message, cost });
  bench.log.length = Math.min(bench.log.length, 40);
  X.rerender();
}

function benchItem(bench) {
  const { el } = X;
  const { item, B, targets } = bench;
  const limits = affixLimits(B, item.rarity);
  const isWanted = x => targets.some(target => C.meetsRolled(target, x));
  const rolled = x => (x.rolls?.length ? ` rolled ${x.rolls.join(', ')}` : '');
  const marks = x => [x.crafted ? 'crafted' : '', x.des ? 'Desecrated' : '', x.frac ? 'fractured' : ''].filter(Boolean).join(', ');
  const line = x => el('li', { class: [isWanted(x) ? 'hit' : '', x.crafted ? 'crafted' : '', x.frac ? 'frac' : ''].join(' ') }, C.modText(x.m, x.t),
    el('small', { class: 'muted' }, ` ${C.tierLabel(x.m, x.t, item.ilvl)}${marks(x) ? ', ' + marks(x) : ''}${rolled(x) ? ',' + rolled(x) : ''}`));
  const hits = targets.filter(target => item.mods.some(x => C.meetsRolled(target, x))).length;
  return el('div', { class: 'itemcard ' + item.rarity },
    el('b', {}, B.item ?? B.name), el('small', {}, ` ${item.rarity}, item level ${item.ilvl}`),
    item.rune ? el('small', { class: 'muted' }, `, ${RUNE_MODIFIERS_POE2[item.rune].rune} in the socket`) : null,
    item.quality ? el('small', { class: 'muted' }, `, ${item.quality.amount}% ${CATALYSTS[item.quality.catalyst]} quality (cap ${qualityCap(B, item.mods)}%)`) : null,
    el('div', { class: 'sides' }, ['p', 's'].map(side => el('div', {}, el('small', { class: 'muted' }, `${SIDE[side]}es ${C.count(item, side)}/${item.rarity === 'normal' ? B.max[side] : limits[side]}`),
      el('ul', { class: 'mods' }, item.mods.filter(x => x.side === side).map(line))))),
    item.reveal ? el('div', { class: 'veil' }, el('small', {}, `Well of Souls: pick one (${SIDE[item.reveal.side].toLowerCase()})`),
      item.reveal.options.map((option, pick) => el('button', { class: 'ghost', onclick: () => runOnBench(bench, { type: 'pick', pick }) }, isWanted(option) ? '✓ ' : '', C.modText(option.m, option.t), rolled(option))),
      item.reveal.canReroll ? el('button', { class: 'ghost', onclick: () => runOnBench(bench, { type: 'reroll' }) }, 'Reroll the options (Abyssal Echoes)') : null) : null,
    targets.length ? el('p', { class: hits === targets.length ? 'up' : 'muted' }, `${hits} of ${targets.length} wanted mods`) : null);
}

function benchControls(bench) {
  const { el } = X;
  const { B } = bench;
  const group = (title, ...children) => el('fieldset', { class: 'cur' }, el('legend', {}, title), children);
  const button = (label, action) => {
    const names = Object.keys(billOf(B, action));
    return el('button', { class: 'ghost', title: names.join(' + '), onclick: () => runOnBench(bench, action) }, curIcon(names[0], ''), label);
  };
  const graded = type => GRADES.map(grade => button(grade || 'Normal', { type, grade }));
  const sides = [['p', 'prefix only'], ['s', 'suffix only']];
  const essences = B.essences;
  const boneOmens = bench.boneOmens;
  const bones = bonesFor(B, bench.ilvl);
  const boneAction = () => ({ type: 'desecrate', grade: bench.bone, side: boneOmens.side || null, lord: boneOmens.lord || null, echoes: Boolean(boneOmens.echoes) });
  // A Forgemark takes a mod of your choice: the one picked here, the first when that is gone.
  const canForge = bench.item.mods.map((x, i) => i).filter(i => !bench.item.mods[i].des);
  if (!canForge.includes(bench.forgeMod)) {
    bench.forgeMod = canForge[0] ?? -1;
  }
  // A Bloodvial takes a suffix of your choice.
  const canBloodmark = canForge.filter(i => bench.item.mods[i].side === 's');
  if (!canBloodmark.includes(bench.bloodMod)) {
    bench.bloodMod = canBloodmark[0] ?? -1;
  }
  const families = runeFamiliesFor(B);
  const vials = bloodvialsFor(B);
  return el('div', { class: 'curgrid' },
    group(orbName('transmute'), graded('transmute')),
    group(orbName('augment'), graded('augment')),
    group(orbName('regal'), graded('regal')),
    group(orbName('exalt'), graded('exalt'), sides.map(([side, label]) => button(`Greater, ${label}`, { type: 'exalt', grade: 'Greater', side })), button('Greater, two mods', { type: 'exalt', grade: 'Greater', double: true })),
    fluxesFor(B).length ? group('Fluxes', fluxesFor(B).map(flux => button(`${flux} (to ${FLUXES[flux].to.replace('+#% to ', '').toLowerCase()})`, { type: 'flux', flux }))) : null,
    takesCatalysts(B) ? group('Catalysts',
      el('select', { 'aria-label': 'Catalyst', onchange: event => {
        bench.catalyst = event.target.value;
        X.rerender();
      } }, Object.entries(CATALYSTS).map(([name, tag]) => el('option', { value: name, selected: name === bench.catalyst }, `${name} (${tag})`))),
      button('Add one', { type: 'catalyst', catalyst: bench.catalyst ?? Object.keys(CATALYSTS)[0] }),
      GRADES.map(grade => button(`${grade || 'Normal'} Exalt, spending the quality`, { type: 'exalt', grade, catalysing: true }))) : null,
    group(orbName('chaos'), graded('chaos'), sides.map(([side, label]) => button(`takes a ${label}`, { type: 'chaos', grade: '', side })), button('takes the lowest level', { type: 'chaos', grade: '', whittling: true })),
    group(orbName('annul'), button('Any mod', { type: 'annul' }), sides.map(([side, label]) => button(label, { type: 'annul', side })), button('Desecrated only', { type: 'annul', light: true })),
    group('Other', button('Alchemy', { type: 'alchemy' }), button('Fracture', { type: 'fracture' }),
      el('button', { class: 'ghost', onclick: () => {
        bench.item = C.newItem(B, { ilvl: bench.ilvl });
        bench.log.unshift({ ok: true, message: 'New white base', cost: 0 });
        X.rerender();
      } }, 'New base')),
    essences.length ? group('Essences and alloys',
      el('select', { 'aria-label': 'Essence or alloy', onchange: event => {
        bench.essence = Number(event.target.value);
      } }, essences.map((essence, i) => el('option', { value: i, selected: i === bench.essence },
        `${essence.name} (${essence.kind === 'upgrade' ? 'magic' : 'rare'}): ${essence.options.map(([id, tier]) => C.modText(B.byId.get(id), tier)).join(' or ')}`))),
      el('button', { class: 'ghost', onclick: () => runOnBench(bench, { type: 'essence', essence: essences[bench.essence] }) }, 'Use'),
      sides.map(([side]) => el('button', { class: 'ghost', title: 'With an Omen of Crystallisation (rare items)', onclick: () => runOnBench(bench, { type: 'essence', essence: essences[bench.essence], side: essences[bench.essence].kind === 'replace' ? side : null }) }, `Use, removing a ${SIDE[side].toLowerCase()}`))) : null,
    bench.item.rarity === 'rare' ? group('Forgemark and reforge',
      el('select', { 'aria-label': 'Mod to Forgemark', onchange: event => {
        bench.forgeMod = Number(event.target.value);
        X.rerender();
      } }, canForge.map(i => el('option', { value: i, selected: i === bench.forgeMod }, C.modText(bench.item.mods[i].m, bench.item.mods[i].t)))),
      forgeGradesFor(B, bench.ilvl).map(grade => button(forgeMaterial(B, grade), { type: 'forge', grade, modIndex: bench.forgeMod }))) : null,
    families.length ? group('Runes', families.map(rune => button(`${RUNE_MODIFIERS_POE2[rune].rune} (${RUNE_MODIFIERS_POE2[rune].label} mods can roll)`, { type: 'rune', rune, newSocket: !bench.item.rune }))) : null,
    bench.item.rarity === 'rare' && vials.length ? group('Bloodvial and reforge',
      el('select', { 'aria-label': 'Suffix to Bloodmark', onchange: event => {
        bench.bloodMod = Number(event.target.value);
        X.rerender();
      } }, canBloodmark.map(i => el('option', { value: i, selected: i === bench.bloodMod }, C.modText(bench.item.mods[i].m, bench.item.mods[i].t)))),
      vials.map(vial => button(BLOODVIALS_POE2[vial].name, { type: 'vial', vial, modIndex: bench.bloodMod }))) : null,
    bones.length ? group(`Desecrate (${B.info.bone})`,
      el('select', { 'aria-label': 'Bone', onchange: event => {
        bench.bone = event.target.value;
      } }, bones.map(grade => el('option', { value: grade, selected: grade === bench.bone }, `${grade} ${B.info.bone}`))),
      el('select', { 'aria-label': 'Side omen', onchange: event => {
        boneOmens.side = event.target.value;
      } }, [['', 'either side'], ['p', 'prefix (Sinistral Necromancy)'], ['s', 'suffix (Dextral Necromancy)']].map(([value, label]) => el('option', { value, selected: value === (boneOmens.side ?? '') }, label))),
      B.info.lordOmens ? el('select', { 'aria-label': 'Lord omen', onchange: event => {
        boneOmens.lord = event.target.value;
      } }, el('option', { value: '' }, 'no lord'), Object.entries(LORDS).map(([key, lord]) => el('option', { value: key, selected: key === boneOmens.lord }, `${lord.name} (${lord.omen})`))) : null,
      el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: Boolean(boneOmens.echoes), onchange: event => {
        boneOmens.echoes = event.target.checked;
      } }), 'Abyssal Echoes'),
      el('button', { class: 'ghost', onclick: () => runOnBench(bench, boneAction()) }, 'Desecrate')) : null);
}

// ---------- simulator ----------
// The page is craftsimview.js, shared with PoE 1; the rules are craft2sim.js. The base and item level are the Item
// builder's, and a fresh white base costs the Item builder's base price.
const simulatorPage = createSimulatorView({
  page: () => X,
  simulator: () => simulator,
  item: simItem,
  storage: { steps: 'craft2Sim', starts: 'craft2SimStart' },
  price,
  hasPrice: name => Boolean(priceInfo(name).v),
  money,
  nameIcon,
  unitName: 'Exalted Orbs',
  divinePrice: () => price(DIVINE_ORB),
  sideLabel: mod => (mod.src === 'base' ? SIDE[mod.affix] : SOURCE_LABEL[mod.src]),
  modSections: [['Prefix', mod => mod.affix === 'p' && mod.src === 'base'], ['Suffix', mod => mod.affix === 's' && mod.src === 'base'],
    ...Object.entries(RUNE_MODIFIERS_POE2).map(([family, { label }]) => [label, mod => mod.src === family]), ['Bloodforged', mod => mod.src === BLOODFORGED],
    ['Desecrated', mod => mod.src === 'desecrated'], ['Essence', mod => mod.src === 'essence']],
  itemMarks: x => (x.des ? ', Desecrated' : ''),
  notes: [
    'At the Well of Souls the simulator picks a mod some condition wants when one is offered (with Abyssal Echoes it rerolls once first), otherwise the first. ',
    'A Forgemark goes on the first mod no condition wants, a Bloodvial on the first such suffix. ',
  ],
  openBuilder: () => show('builder'),
  builderName: 'Item builder',
});

function simItem() {
  const build = currentBuild();
  const B = baseInUse(build);
  if (!B) {
    return null;
  }
  const targets = targetsOf(build, B).filter(target => target.on).map(target => ({ id: target.m.id, minTier: target.minTier }));
  return { B, ilvl: build.ilvl, key: `${picksKey(build)}@${build.ilvl}`, targets, basePriceName: basePriceName(B) };
}

function simView() {
  return simulatorPage.view();
}

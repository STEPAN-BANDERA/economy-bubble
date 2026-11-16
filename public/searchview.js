// The site search's pop-up (the header's Search button, "/" or Ctrl+K), the Glossary tab, and opening what was found:
// the right tab, view and realm, scrolled to the heading. The matching is search.js; the entries are glossary.js (written)
// and searchentries.js (from the site's lists). The data files are fetched the first time the search is opened.
import { TERMS, writtenEntries } from './glossary.js';
import { craftEntries, itemEntries, listedEntries, troopEntries } from './searchentries.js';
import { groupedByKind, prepareSearch, searchFor } from './search.js';
import { loadCraftIndex } from './craftdata.js';
import { showCraftBase, showCraftView } from './crafting.js';
import { showCraft2Base, showCraft2View } from './crafting2.js';
import { showBuildView } from './buildmaker.js';
import { showBuild2View } from './build2maker.js';
import { showPlannerWeapon } from './buildplanner.js';
import { showFarm } from './farming.js';

const KIND_TITLES = {
  term: 'Explained', place: 'Pages and tools', base: 'Craft', idea: 'Craft ideas', guide: 'Crafting guides', farm: 'Farming strategies',
  weapon: 'Plan a build', formula: 'Formulas', troop: 'Troops', item: 'Items and prices', baseItem: 'Base items',
};
const GAME_LABELS = { poe1: 'PoE 1', poe2: 'PoE 2' };
const SHOWN_PER_KIND = 5;
const EXAMPLES = ['whittling', 'mace', 'private league', 'Divine Orb'];
// These tabs show nothing in the other game, so opening one switches the realm. The others work in both.
const GAME_OF_TAB = { farming: 'poe1', valdo: 'poe1', buildmaker: 'poe1', castles: 'poe2' };
const HEADINGS = '#panel h2, #panel h3, #panel summary, #panel .card .name';
const HEADING_WAIT_MS = 10 * 1000; // a tab may load its data first
const HEADING_CHECK_MS = 150;
const HIGHLIGHT_MS = 4000;

let X; // from app.js: el, store, game (the game on show), currentTab, tabNames, folders, showGame, selectTab, showItem, showFormula
const S = { search: null, isLoading: false, hasLoaded: false, missing: [], openKinds: new Set() };
let lastVisit = 0;

export function setUpSearch(helpers) {
  X = helpers;
  S.search = prepareSearch(fixedEntries());
  document.querySelector('#open-search').addEventListener('click', openSearch);
  document.addEventListener('keydown', openOnShortcut);
}

function fixedEntries() {
  return [...writtenEntries(X.tabNames), ...listedEntries()];
}

function openOnShortcut(event) {
  const isControlK = (event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'k';
  const isTyping = event.target.closest?.('input, textarea, select, [contenteditable]');
  const isSlash = event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey && !isTyping;
  if ((isControlK || isSlash) && !document.querySelector('dialog[open]')) {
    event.preventDefault();
    openSearch();
  }
}

// ---------- the entries that come from data files ----------
const DATA_SOURCES = [
  { label: 'PoE 1 bases', load: async () => craftEntries(await loadCraftIndex('poe1'), 'poe1') },
  { label: 'PoE 2 bases', load: async () => craftEntries(await loadCraftIndex('poe2'), 'poe2') },
  { label: 'PoE 1 items', load: async () => itemEntries((await loadJson('data/items-poe1.json')).items, 'poe1') },
  { label: 'PoE 2 items', load: async () => itemEntries((await loadJson('data/items-poe2.json')).items, 'poe2') },
  { label: 'troops', load: async () => troopEntries(await loadJson('data/army-poe2.json')) },
];

async function loadJson(address) {
  const response = await fetch(address);
  if (!response.ok) {
    throw new Error(address + ': HTTP ' + response.status);
  }
  return response.json();
}

// Whatever fails to load is named under the results and tried again when the search is next opened.
async function loadDataEntries() {
  if (S.isLoading || S.hasLoaded) {
    return;
  }
  S.isLoading = true;
  const answers = await Promise.allSettled(DATA_SOURCES.map(source => source.load()));
  const entries = fixedEntries();
  S.missing = [];
  answers.forEach((answer, index) => {
    if (answer.status === 'fulfilled') {
      entries.push(...answer.value);
    } else {
      console.error(`Search: couldn't load ${DATA_SOURCES[index].label}:`, answer.reason);
      S.missing.push(DATA_SOURCES[index].label);
    }
  });
  S.search = prepareSearch(entries);
  S.isLoading = false;
  S.hasLoaded = S.missing.length === 0;
}

// ---------- the pop-up ----------
function openSearch() {
  const { el } = X;
  const input = el('input', { type: 'search', id: 'search-input', placeholder: 'A mechanic, item, base, tab…', 'aria-label': 'Search this site', autocomplete: 'off', spellcheck: 'false' });
  const status = el('p', { class: 'search-status muted small', role: 'status' });
  const list = el('div', { class: 'search-results' });
  const dialog = el('dialog', { class: 'search-dialog', 'aria-label': 'Search this site' },
    el('div', { class: 'search-head' }, input, el('button', { type: 'button', class: 'ghost', onclick: () => dialog.close() }, 'Close')), status, list);
  const draw = () => drawResults(dialog, input, status, list);
  input.addEventListener('input', () => {
    S.openKinds.clear();
    draw();
  });
  dialog.addEventListener('keydown', event => moveWithKeys(event, input, list));
  dialog.addEventListener('click', event => {
    if (event.target === dialog) {
      dialog.close(); // the backdrop
    }
  });
  dialog.addEventListener('close', () => dialog.remove());
  S.openKinds.clear();
  document.body.append(dialog);
  dialog.showModal();
  input.focus();
  loadDataEntries().then(() => {
    // Someone already on a result keeps it: redrawing would take the focus away.
    if (dialog.open && !list.contains(document.activeElement)) {
      draw();
    }
  });
  draw();
}

function drawResults(dialog, input, status, list) {
  const { el } = X;
  const query = input.value.trim();
  if (query === '') {
    status.textContent = '';
    const examples = EXAMPLES.map(example => el('button', { type: 'button', class: 'ghost small', onclick: () => {
      input.value = example;
      input.focus();
      drawResults(dialog, input, status, list);
    } }, example));
    list.replaceChildren(
      el('p', { class: 'muted' }, 'Finds tabs and tools, explained words, crafting bases, farming strategies, troops and every exchange item, in both games.'),
      el('div', { class: 'search-examples' }, examples),
      el('p', {}, el('button', { type: 'button', class: 'linklike', onclick: () => {
        dialog.close();
        openPlace({ tab: 'glossary' });
      } }, 'Browse everything in the Glossary')));
    return;
  }
  const { results, corrected } = searchFor(S.search, query, X.game());
  status.textContent = statusText(results.length, corrected);
  list.replaceChildren(...groupedByKind(results).map(group => resultGroup(group, dialog, () => drawResults(dialog, input, status, list))));
  list.scrollTop = 0;
}

function statusText(count, corrected) {
  const parts = [];
  if (corrected) {
    parts.push(`Showing results for "${corrected}".`);
  } else if (count === 0 && !S.isLoading) {
    parts.push('Nothing found. Try a shorter word.');
  }
  if (S.isLoading) {
    parts.push('Loading items and bases…');
  } else if (S.missing.length > 0) {
    parts.push('Not searched, because they didn\'t load: ' + S.missing.join(', ') + '.');
  }
  return parts.join(' ');
}

function resultGroup({ kind, entries }, dialog, redraw) {
  const { el } = X;
  const shown = S.openKinds.has(kind) ? entries : entries.slice(0, SHOWN_PER_KIND);
  const rest = entries.length - shown.length;
  return el('section', {},
    el('h3', {}, KIND_TITLES[kind]),
    el('ul', {}, shown.map(entry => resultRow(entry, () => dialog.close()))),
    rest > 0 ? el('button', { type: 'button', class: 'linklike small', onclick: () => {
      S.openKinds.add(kind);
      const top = dialog.querySelector('.search-results').scrollTop;
      redraw();
      dialog.querySelector('.search-results').scrollTop = top;
    } }, `Show ${rest} more`) : null);
}

function gameTag(entry) {
  return entry.game ? X.el('span', { class: 'search-game' }, GAME_LABELS[entry.game]) : null;
}

function resultRow(entry, onLeave) {
  const { el } = X;
  const where = placeText(entry); // nothing to add under a tab's own name
  const go = place => {
    onLeave();
    openPlace(place, entry.game);
  };
  return el('li', {},
    el('button', { type: 'button', class: 'search-result', onclick: () => go(entry.place) },
      el('span', { class: 'search-name' }, entry.name, gameTag(entry)),
      entry.text ? el('span', { class: 'search-text' + (entry.kind === 'term' ? ' whole' : '') }, entry.text) : null,
      where === entry.name ? null : el('span', { class: 'search-where' }, '→ ' + where)),
    (entry.more ?? []).map(other => el('button', { type: 'button', class: 'ghost small', onclick: () => go(other.place) }, other.label)));
}

// Where a click leads, in words, with the realm change when there is one.
function placeText(entry) {
  const { place } = entry;
  let where = 'Top of the page';
  if (place.tab) {
    where = X.tabNames[place.tab];
  } else if (place.item) {
    where = 'Price and chart';
  } else if (place.formula) {
    where = 'Formulas';
  }
  const game = gameNeeded(place, entry.game);
  return game && game !== X.game() ? `${where} (switches to ${GAME_LABELS[game]})` : where;
}

// Arrow keys walk the results; Enter in the box opens the first one.
function moveWithKeys(event, input, list) {
  const rows = [...list.querySelectorAll('.search-result')];
  if (event.key === 'Enter' && event.target === input) {
    event.preventDefault();
    rows[0]?.click();
    return;
  }
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') {
    return;
  }
  event.preventDefault();
  const next = rows.indexOf(document.activeElement) + (event.key === 'ArrowDown' ? 1 : -1);
  if (next < 0) {
    input.focus();
  } else if (next < rows.length) {
    rows[next].focus();
  }
}

// ---------- opening a place ----------
function gameNeeded(place, entryGame) {
  return place.item ? entryGame : GAME_OF_TAB[place.tab] ?? null;
}

async function openPlace(place, entryGame = null) {
  lastVisit += 1;
  const visit = lastVisit;
  const game = gameNeeded(place, entryGame);
  if (place.control) {
    showControl(place.control);
    return;
  }
  if (place.formula) {
    X.showFormula(place.formula);
    return;
  }
  chooseView(place);
  if (place.item) {
    await X.showGame(game);
    if (visit === lastVisit) {
      X.showItem(place.item, place.name);
    }
    return;
  }
  if (game) {
    X.showGame(game); // the tab says it is loading; no need to wait
  }
  X.selectTab(place.tab);
  if (place.heading) {
    showHeading(place, visit);
  } else {
    document.querySelector('#tabs').scrollIntoView({ block: 'start' });
  }
}

// Each area opens its own views; nothing here knows how it keeps them.
function chooseView(place) {
  const { store } = X;
  if (place.craftBase) {
    const show = place.tab === 'craft2' ? showCraft2Base : showCraftBase;
    show(store, place.craftBase.id, place.craftBase.item);
  } else if (place.view && place.tab === 'craft2') {
    showCraft2View(store, place.view);
  } else if (place.view && (place.tab === 'craft' || place.tab === 'craftr')) {
    showCraftView(store, place.view);
  } else if (place.view && place.tab === 'buildmaker') {
    showBuildView(store, place.view);
  } else if (place.view && place.tab === 'buildmaker2') {
    showBuild2View(store, place.view);
  }
  if (place.weapon) {
    showPlannerWeapon(store, place.weapon);
  }
  if (place.farm) {
    showFarm(store, place.farm);
  }
}

function highlight(element) {
  element.classList.add('search-found');
  setTimeout(() => element.classList.remove('search-found'), HIGHLIGHT_MS);
}

function showControl(selector) {
  const control = document.querySelector(selector);
  if (!control) {
    return; // the auto-update bar, before the exchange has loaded
  }
  control.scrollIntoView({ block: 'center' });
  control.focus();
  highlight(control);
}

function findHeading(words) {
  return [...document.querySelectorAll(HEADINGS)].find(element => element.textContent.trim().startsWith(words)) ?? null;
}

function isOnScreen(element) {
  const box = element.getBoundingClientRect();
  return box.top >= 0 && box.bottom <= window.innerHeight;
}

// Waits for the heading while the tab loads, unless the visitor has gone elsewhere. Prices that arrive just after redraw
// the tab with a new heading, so for as long as the highlight lasts a replaced one is found and marked again.
function showHeading(place, visit) {
  let marked = null;
  let stopAt = Date.now() + HEADING_WAIT_MS;
  const check = () => {
    if (visit !== lastVisit || X.currentTab() !== place.tab || Date.now() > stopAt) {
      return;
    }
    if (!marked?.isConnected) {
      const heading = findHeading(place.heading);
      if (heading) {
        const folded = heading.closest('details');
        if (folded) {
          folded.open = true;
        }
        if (marked === null) {
          stopAt = Date.now() + HIGHLIGHT_MS;
        }
        if (marked === null || !isOnScreen(heading)) {
          heading.scrollIntoView({ block: 'center' });
        }
        highlight(heading);
        marked = heading;
      }
    }
    setTimeout(check, HEADING_CHECK_MS);
  };
  check();
}

// ---------- the Glossary tab ----------
export function glossaryPanel() {
  const { el } = X;
  const places = writtenEntries(X.tabNames).filter(entry => entry.kind === 'place');
  const rows = entries => el('ul', { class: 'glossary-list' }, entries.map(entry => resultRow(entry, () => {})));
  const terms = TERMS.map(term => ({ kind: 'term', game: null, ...term })).sort((first, second) => first.name.localeCompare(second.name));
  return [
    el('p', { class: 'lede' }, 'Everything on this site and the words it uses. Click a line to go there. The search also knows every crafting base, exchange item, farming strategy and troop. ',
      el('button', { type: 'button', class: 'ghost small', onclick: openSearch }, 'Search')),
    X.folders.map(folder => {
      const tabs = new Set(folder.tabs);
      return el('section', {}, el('h2', {}, folder.name), rows(places.filter(entry => tabs.has(entry.place.tab))));
    }),
    el('section', {}, el('h2', {}, 'Around the page'), rows(places.filter(entry => !entry.place.tab))),
    el('section', {}, el('h2', {}, 'Words explained'), rows(terms)),
  ].flat();
}

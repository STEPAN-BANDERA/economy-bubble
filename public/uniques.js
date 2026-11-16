// The Unique collection tab (both games): every unique in the game's own unique stash tab categories, with a box to mark
// the ones you have, the share you have of each category, and links to the wiki and the trade site. The marks are in this
// browser, one set per realm and league, and go to a file and back (uniquemarks.js). The items are
// public/data/uniques-poe1.json and uniques-poe2.json, from the game files (scripts/build_unique_collection.py).
import {
  collectionKey, countMarks, exportText, markedIn, marksFromText, mergedMarks, replacedMarks, withMark,
} from './uniquemarks.js';
import { uniqueTradeUrl } from './tradelinks.js';

const MARKS = 'uniqueMarks'; // the names these are stored under
const LAST_LEAGUES = 'uniqueLeagues';
const CARD_SIZES = { smallest: 100, usual: 130, largest: 220 }; // a card's width in pixels
const SHOWN = [['all', 'All'], ['missing', 'Missing'], ['have', 'Have']];
const WIKI_SVG = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">'
  + '<path d="M8 4C6.5 2.8 4.3 2.4 2 2.6v10c2.3-.2 4.5.2 6 1.4 1.5-1.2 3.7-1.6 6-1.4v-10C11.7 2.4 9.5 2.8 8 4zv10" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>';
const TRADE_SVG = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">'
  + '<path d="M1 2h2.2l1.8 8h7.5l1.7-6H3.7" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>'
  + '<circle cx="6" cy="13" r="1.2" fill="currentColor"/><circle cx="11.5" cy="13" r="1.2" fill="currentColor"/></svg>';

let X; // from app.js: el, store, rerender, isShown, game, realm, league, wikiUrl

const S = {
  files: {}, // game -> { categories, error }, while it loads {}
  category: {}, // game -> the id of the open category
  search: '',
  notice: null, // { text, isError, imported }: what the last import or export did
};

// ---------- data and marks ----------
function loadItems(game) {
  S.files[game] = {};
  fetch(`data/uniques-${game}.json`).then(async response => {
    if (!response.ok) {
      throw new Error('HTTP ' + response.status);
    }
    S.files[game] = { categories: (await response.json()).categories };
  }).catch(error => {
    console.error('Unique collection:', error);
    S.files[game] = { error: error.message };
  }).then(() => {
    if (X.isShown()) {
      X.rerender();
    }
  });
}

// Read from storage every time: the page may be open in another browser tab that marks items too.
function storedMarks() {
  return X.store.get(MARKS, {});
}

// The league the marks are for. When the exchange doesn't answer the League menu is empty, so the league this tab last
// showed in the realm stands in.
function leagueOnShow() {
  const realm = X.realm();
  const lastLeagues = X.store.get(LAST_LEAGUES, {});
  const chosen = X.league();
  if (!chosen) {
    return lastLeagues[realm] ?? null;
  }
  if (lastLeagues[realm] !== chosen) {
    X.store.set(LAST_LEAGUES, { ...lastLeagues, [realm]: chosen });
  }
  return chosen;
}

function countHave(items, have) {
  let count = 0;
  for (const item of items) {
    if (have.has(item.id)) {
      count += 1;
    }
  }
  return count;
}

// ---------- the file ----------
function showNotice(text, { isError = false, imported = null } = {}) {
  S.notice = { text, isError, imported, realm: X.realm() };
  X.rerender();
}

function exportMarks() {
  const marks = storedMarks();
  const now = new Date();
  const address = URL.createObjectURL(new Blob([exportText(marks, now)], { type: 'application/json' }));
  const link = X.el('a', { href: address, download: `unique-collection-${now.toISOString().slice(0, 10)}.json` });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(address), 60 * 1000); // the download may still be reading it
  showNotice(`Exported ${marksText(countMarks(marks))}, from every league and both games.`);
}

function marksText(count) {
  return count === 1 ? '1 mark' : `${count} marks`;
}

function leagueNames(imported) {
  return Object.keys(imported).map(key => key.slice(key.indexOf('|') + 1)).join(', ');
}

async function importMarks(file) {
  let imported;
  try {
    imported = marksFromText(await file.text());
  } catch (error) {
    showNotice(error.message, { isError: true });
    return;
  }
  const before = storedMarks();
  const merged = mergedMarks(before, imported);
  X.store.set(MARKS, merged);
  const added = countMarks(merged) - countMarks(before);
  const onlyHere = countMarks(merged) - countMarks(replacedMarks(before, imported));
  const text = `Read ${marksText(countMarks(imported))} (${leagueNames(imported) || 'no leagues'}): ${added} new.`;
  if (onlyHere > 0) {
    showNotice(`${text} Kept ${marksText(onlyHere)} that the file doesn't have.`, { imported });
    return;
  }
  showNotice(text);
}

function matchFile(imported) {
  X.store.set(MARKS, replacedMarks(storedMarks(), imported));
  showNotice('Those leagues now have exactly the marks in the file.');
}

function fileButtons() {
  const { el } = X;
  const picker = el('input', { type: 'file', id: 'uniques-file', accept: '.json,application/json', hidden: true,
    onchange: event => {
      if (event.target.files.length > 0) {
        importMarks(event.target.files[0]);
      }
    } });
  return [
    el('button', { type: 'button', class: 'ghost', id: 'uniques-export', onclick: exportMarks, title: 'Save all your marks, of every league, to a file' }, 'Export'),
    el('button', { type: 'button', class: 'ghost', id: 'uniques-import', onclick: () => picker.click(), title: 'Add the marks of an exported file' }, 'Import'),
    picker,
  ];
}

function noticeLine() {
  if (S.notice?.realm !== X.realm()) {
    return null;
  }
  const { text, isError, imported } = S.notice;
  const { el } = X;
  return el('p', { class: 'small' + (isError ? ' down' : ''), role: 'status' }, text, ' ',
    imported ? el('button', { type: 'button', class: 'linklike', onclick: () => matchFile(imported) }, 'Match the file exactly instead') : null);
}

// ---------- drawing ----------
function percentText(items, have) {
  return Math.floor(countHave(items, have) / items.length * 100) + '%';
}

// A category's picture is its first item's, drawn in grey: the game's own category icons aren't on GGG's image server.
function categoryButton(category, have, isOpen, onOpen) {
  const { el } = X;
  const pictured = category.items.find(item => item.icon);
  return el('button', { type: 'button', class: 'unique-category' + (isOpen ? ' on' : ''), 'aria-pressed': String(isOpen), onclick: onOpen },
    pictured ? el('img', { src: pictured.icon, alt: '', referrerpolicy: 'no-referrer' }) : null,
    el('span', {}, category.name),
    el('b', { 'data-category': category.id }, percentText(category.items, have)));
}

function iconLink(address, svg, label) {
  const link = X.el('a', { href: address, target: '_blank', rel: 'noopener noreferrer', title: label, 'aria-label': label });
  link.innerHTML = svg;
  return link;
}

// Uniques that share a name ("Grand Spectrum") are numbered, "1 of 3"; the card's tooltip adds the base.
function sameNameNote(item, items) {
  const sameName = items.filter(other => other.name === item.name);
  if (sameName.length < 2) {
    return null;
  }
  return `${sameName.indexOf(item) + 1} of ${sameName.length}`;
}

// The item's first letter stands in where there is no picture, or the image server doesn't have it.
function itemPicture(item) {
  const { el } = X;
  const letter = el('span', { class: 'ph' }, item.name[0]);
  if (!item.icon) {
    return letter;
  }
  const picture = el('img', { src: item.icon, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: () => picture.replaceWith(letter) });
  return picture;
}

function itemCard(item, items, view) {
  const { el } = X;
  const isMarked = view.have.has(item.id);
  const note = sameNameNote(item, items);
  const label = note ? `${item.name} (${note})` : item.name;
  const card = el('div', { class: 'unique-card' + (isMarked ? ' have' : ''), title: item.base ? `${label}, ${item.base}` : label });
  const box = el('input', { type: 'checkbox', checked: isMarked, 'aria-label': 'I have ' + label, onchange: event => {
    card.classList.toggle('have', event.target.checked);
    view.onMark(item.id, event.target.checked);
  } });
  const tradeUrl = item.noTrade ? null : uniqueTradeUrl(view.realm, view.league, item.name, note ? item.base : null);
  card.append(
    el('label', { class: 'unique-mark' }, box),
    el('span', { class: 'unique-picture' }, itemPicture(item)),
    el('span', { class: 'unique-name' }, item.name, note ? el('small', {}, note) : null),
    el('span', { class: 'unique-links' },
      iconLink(X.wikiUrl(item.name), WIKI_SVG, `${item.name} on the wiki`),
      tradeUrl ? iconLink(tradeUrl, TRADE_SVG, `Buy ${label} on the trade site (${view.league})`) : null));
  return card;
}

function shownItems(items, have) {
  const wanted = X.store.get('uniqueShow', 'all');
  const search = S.search.trim().toLowerCase();
  const shown = [];
  for (const item of items) {
    const isMarked = have.has(item.id);
    const isWanted = wanted === 'all' || (wanted === 'have') === isMarked;
    const isFound = item.name.toLowerCase().includes(search) || (item.base ?? '').toLowerCase().includes(search);
    if (isWanted && isFound) {
      shown.push(item);
    }
  }
  return shown;
}

function filters(grid) {
  const { el, store, rerender } = X;
  const show = store.get('uniqueShow', 'all');
  return el('div', { class: 'filters' },
    el('label', {}, 'Show', el('select', { id: 'uniques-show', onchange: event => {
      store.set('uniqueShow', event.target.value);
      rerender();
    } }, SHOWN.map(([value, label]) => el('option', { value, selected: value === show }, label)))),
    el('label', {}, 'Search all categories', el('input', { type: 'search', id: 'uniques-search', value: S.search, placeholder: 'Name or base', oninput: event => {
      S.search = event.target.value;
      rerender();
    } })),
    // The size changes in place: redrawing would take the slider out of the visitor's hand.
    el('label', {}, 'Size', el('input', { type: 'range', id: 'uniques-size', min: CARD_SIZES.smallest, max: CARD_SIZES.largest,
      value: store.get('uniqueSize', CARD_SIZES.usual), oninput: event => {
        store.set('uniqueSize', Number(event.target.value));
        grid.style.setProperty('--card', event.target.value + 'px');
      } })),
    fileButtons());
}

function collection(categories, league) {
  const { el } = X;
  const game = X.game();
  const realm = X.realm();
  // Fixed when drawn: a click goes to the league it was made under, even while the menus load another.
  const key = collectionKey(realm, league);
  const have = markedIn(storedMarks(), key);
  const everyItem = categories.flatMap(category => category.items);
  const open = categories.find(category => category.id === S.category[game]) ?? categories[0];
  const isSearching = S.search.trim() !== '';
  const items = isSearching ? everyItem : open.items;

  const total = el('b', {});
  const progress = el('progress', { max: everyItem.length, 'aria-label': 'Uniques you have' });
  const drawTotal = () => {
    const count = countHave(everyItem, have);
    total.textContent = `${count} / ${everyItem.length}`;
    progress.value = count;
  };
  drawTotal();
  const buttons = el('div', { class: 'unique-categories', role: 'group', 'aria-label': 'Categories' }, categories.map(category =>
    categoryButton(category, have, !isSearching && category === open, () => {
      S.category[game] = category.id;
      S.search = '';
      S.notice = null;
      X.rerender();
    })));

  // Only the numbers are redrawn: a card just marked stays in its place under "Missing" until the list is next drawn,
  // so the one after it doesn't jump under the pointer.
  const onMark = (id, isMarked) => {
    X.store.set(MARKS, withMark(storedMarks(), key, id, isMarked));
    if (isMarked) {
      have.add(id);
    } else {
      have.delete(id);
    }
    drawTotal();
    for (const category of categories) {
      buttons.querySelector(`[data-category="${category.id}"]`).textContent = percentText(category.items, have);
    }
  };
  const view = { realm, league, have, onMark };
  const shown = shownItems(items, have);
  const grid = el('div', { class: 'unique-grid', style: `--card: ${X.store.get('uniqueSize', CARD_SIZES.usual)}px` },
    shown.map(item => itemCard(item, items, view)));
  return [
    el('p', { class: 'unique-total' }, total, progress, el('span', { class: 'muted' }, league)),
    buttons, filters(grid), noticeLine(), grid,
    shown.length === 0 ? el('p', { class: 'empty' }, 'No uniques here with these filters.') : null,
  ];
}

export function uniquesPanel(helpers) {
  X = helpers;
  const { el } = X;
  const game = X.game();
  if (!S.files[game] || S.files[game].error) {
    const failed = S.files[game]?.error;
    if (failed) {
      return [el('p', { class: 'empty' }, `Couldn't load the uniques (${failed}). `, el('button', { type: 'button', class: 'ghost', onclick: () => {
        delete S.files[game];
        X.rerender();
      } }, 'Try again'))];
    }
    loadItems(game);
  }
  const { categories } = S.files[game];
  const league = leagueOnShow();
  if (!categories || !league) {
    return [el('p', { class: 'muted', role: 'status' }, categories ? 'Waiting for the League menu: your marks are kept per league…' : 'Loading the uniques…')];
  }
  return [
    el('p', { class: 'lede' }, 'Mark the uniques you have, in the categories of the game\'s unique stash tab. Marks are kept per league in this browser only: clearing its site data removes them, so export them to a file now and then.'),
    ...collection(categories, league),
  ];
}

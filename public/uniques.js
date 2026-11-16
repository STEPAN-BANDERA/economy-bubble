// The Unique collection tab (both games): every unique in the game's own unique stash tab categories, with a box to mark
// the ones you have, the share you have of each category, and links to the wiki and the trade site. The marks are in this
// browser, one set per realm and league, and go to a file and back (uniquemarks.js). The items come
// from uniquedata.js.
import {
  collectionKey, countMarks, exportText, markedIn, marksFromText, itemsOfCopy, mergedMarks, replacedMarks, sameNameNote, withMark,
} from './uniquemarks.js';
import { CLIPBOARD_REFUSED, textOnClipboard } from './clipboard.js';
import { GAME_LABELS } from './definitions.js';
import { copiedUnique } from './itemtext.js';
import { uniqueTradeUrl } from './tradelinks.js';
import { ALL_UNIQUES, loadUniques } from './uniquedata.js';

const MARKS = 'uniqueMarks'; // the names these are stored under
const LAST_LEAGUES = 'uniqueLeagues';
const ITEMS_PER_LINE = 'uniquesPerLine';
const FEWEST_PER_LINE = 3;
const MOST_PER_LINE = 10;
const USUAL_CARD = 130; // a card's width in pixels, for the first number of items per line
const CARD_GAP = 10;
const SHOWN = [['all', 'All'], ['missing', 'Missing'], ['have', 'Have']];
const ALL_SVG = '<svg viewBox="0 0 34 34" width="34" height="34" aria-hidden="true" focusable="false">'
  + '<path d="M6 6h9v9H6zM19 6h9v9h-9zM6 19h9v9H6zM19 19h9v9h-9z" fill="none" stroke="currentColor" stroke-width="2"/></svg>';
const WIKI_SVG = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">'
  + '<path d="M8 4C6.5 2.8 4.3 2.4 2 2.6v10c2.3-.2 4.5.2 6 1.4 1.5-1.2 3.7-1.6 6-1.4v-10C11.7 2.4 9.5 2.8 8 4zv10" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>';
const TRADE_SVG = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">'
  + '<path d="M1 2h2.2l1.8 8h7.5l1.7-6H3.7" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>'
  + '<circle cx="6" cy="13" r="1.2" fill="currentColor"/><circle cx="11.5" cy="13" r="1.2" fill="currentColor"/></svg>';

let X; // from app.js: el, store, rerender, isShown, game, realm, league, wikiUrl

const S = {
  files: {}, // game -> {} while it loads, then { categories, all } (uniquedata.js) or { error }
  category: {}, // game -> the id of the open category
  search: '',
  pasted: null, // the last item pasted: { copied: { name, base } or { error }, realm }
  notice: null, // { text, isError, imported }: what the last import or export did
};

// ---------- data and marks ----------
function loadItems(game) {
  const file = {};
  S.files[game] = file;
  loadUniques(game).then(({ categories, all }) => {
    Object.assign(file, { categories, all });
  }, error => {
    console.error('Unique collection:', error);
    file.error = error.message;
  }).then(() => {
    if (X.isShown() && X.game() === game) {
      X.rerender();
    }
  });
}

// Every item of a game, none if its file can't be loaded.
async function itemsOfGame(game) {
  try {
    return (await loadUniques(game)).all.items;
  } catch (error) {
    console.error('Unique collection:', error);
    return [];
  }
}

// Both games' items: the exported file holds the marks of both, by name.
async function itemsByGame() {
  const [poe1, poe2] = await Promise.all([itemsOfGame('poe1'), itemsOfGame('poe2')]);
  return { poe1, poe2 };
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

async function exportMarks() {
  const items = await itemsByGame();
  const marks = storedMarks();
  const now = new Date();
  const address = URL.createObjectURL(new Blob([exportText(marks, now, items)], { type: 'application/json' }));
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
  let notFound;
  try {
    ({ marks: imported, notFound } = marksFromText(await file.text(), await itemsByGame()));
  } catch (error) {
    showNotice(error.message, { isError: true });
    return;
  }
  const before = storedMarks();
  const merged = mergedMarks(before, imported);
  X.store.set(MARKS, merged);
  const added = countMarks(merged) - countMarks(before);
  const onlyHere = countMarks(merged) - countMarks(replacedMarks(before, imported));
  let text = `Read ${marksText(countMarks(imported))} (${leagueNames(imported) || 'no leagues'}): ${added} new.`;
  if (notFound.length > 0) {
    text += ` Not read, because the name fits no single unique: ${notFound.join(', ')}.`;
  }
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

// ---------- an item pasted from the game ----------
function showCopied(copied) {
  S.pasted = { copied, realm: X.realm() };
  X.rerender();
}

// Pressing Ctrl+V anywhere on the tab works too, and needs no permission. A paste into a box is that box's.
let isListeningForPaste = false;
function listenForPaste() {
  if (isListeningForPaste) {
    return;
  }
  isListeningForPaste = true;
  document.addEventListener('paste', event => {
    if (!X.isShown() || event.target.closest?.('input, textarea')) {
      return;
    }
    event.preventDefault();
    showCopied(copiedUnique(event.clipboardData.getData('text/plain')));
  });
}

async function pasteItem() {
  let text;
  try {
    text = await textOnClipboard();
  } catch (error) {
    console.error('Couldn\'t read the clipboard:', error);
    showCopied({ error: CLIPBOARD_REFUSED });
    return;
  }
  showCopied(copiedUnique(text));
}

function pasteButton() {
  return X.el('button', { type: 'button', class: 'ghost', id: 'uniques-paste', onclick: pasteItem,
    title: 'In the game, hover a unique and press Ctrl+C; then click here, or press Ctrl+V, to see whether you have it' }, 'Paste item');
}

// One line per item the copy may be: whether it is in the collection, and a button to change that.
function pastedLine(item, items, view) {
  const { el } = X;
  const isMarked = view.have.has(item.id);
  const note = sameNameNote(item, items);
  const change = () => {
    view.onMark(item.id, !isMarked);
    X.rerender();
  };
  return el('div', { class: 'unique-pasted-item' + (isMarked ? ' have' : '') },
    el('span', { class: 'unique-pasted-picture' }, itemPicture(item)),
    el('b', {}, item.name, note ? ` (${note})` : null),
    el('span', { class: 'unique-pasted-answer' }, isMarked ? '✓ In your collection' : '✗ Not in your collection'),
    el('button', { type: 'button', class: 'ghost', onclick: change }, isMarked ? 'Remove the mark' : 'Mark as mine'));
}

function pastedLines(items, view) {
  const { copied } = S.pasted;
  const { el } = X;
  if (copied.error) {
    return [el('p', { class: 'down' }, copied.error)];
  }
  const matches = itemsOfCopy(items, copied);
  if (matches.length === 0) {
    return [el('p', { class: 'down' }, `${copied.name} isn't in the ${GAME_LABELS[X.game()]} unique stash tab. If it is from the other game, change the Realm.`)];
  }
  return [
    matches.length > 1 ? el('p', { class: 'muted' }, `${matches.length} uniques share this name and base, so the name can't tell which one it is.`) : null,
    matches.map(item => pastedLine(item, items, view)),
  ];
}

// The answer to the last paste, as the marks are now.
function pastedAnswer(items, view) {
  const { el } = X;
  const answer = el('div', { role: 'status' });
  if (S.pasted?.realm === X.realm()) {
    const close = () => {
      S.pasted = null;
      X.rerender();
    };
    answer.append(el('div', { class: 'unique-pasted' }, el('div', {}, pastedLines(items, view)),
      el('button', { type: 'button', class: 'ghost', 'aria-label': 'Close the pasted item', onclick: close }, '×')));
  }
  return answer;
}

// ---------- drawing ----------
function percentText(items, have) {
  return Math.floor(countHave(items, have) / items.length * 100) + '%';
}

// A category's picture is its first item's, drawn in grey: the game's own category icons aren't on GGG's image server.
function categoryPicture(category) {
  const { el } = X;
  if (category.id === ALL_UNIQUES) {
    const picture = el('span', { class: 'unique-category-all' });
    picture.innerHTML = ALL_SVG;
    return picture;
  }
  const pictured = category.items.find(item => item.icon);
  return pictured ? el('img', { src: pictured.icon, alt: '', referrerpolicy: 'no-referrer' }) : null;
}

function categoryButton(category, have, isOpen, onOpen) {
  const { el } = X;
  return el('button', { type: 'button', class: 'unique-category' + (isOpen ? ' on' : ''), 'aria-pressed': String(isOpen), onclick: onOpen },
    categoryPicture(category),
    el('span', {}, category.name),
    el('b', { 'data-category': category.id }, percentText(category.items, have)));
}

function iconLink(address, svg, label) {
  const link = X.el('a', { href: address, target: '_blank', rel: 'noopener noreferrer', title: label, 'aria-label': label });
  link.innerHTML = svg;
  return link;
}

// The item's first letter stands in where there is no picture, or the image server doesn't have it. The stylesheet scales
// the picture with its card, from the width it really has.
function itemPicture(item) {
  const { el } = X;
  const letter = el('span', { class: 'ph' }, item.name[0]);
  if (!item.icon) {
    return letter;
  }
  const picture = el('img', { src: item.icon, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer',
    onload: () => picture.style.setProperty('--natural-width', picture.naturalWidth),
    onerror: () => picture.replaceWith(letter) });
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

// ---------- the size ----------
function withinRange(perLine) {
  return Math.min(MOST_PER_LINE, Math.max(FEWEST_PER_LINE, perLine));
}

// The size is kept as a number of items per line, so a window of another width shows as many, scaled to fit. The first
// time it is what fits at the usual size, or at the size in pixels ('uniqueSize') that was kept here before.
function itemsPerLine() {
  const stored = X.store.get(ITEMS_PER_LINE, null);
  if (stored !== null) {
    return withinRange(stored);
  }
  const width = document.getElementById('panel').clientWidth;
  const card = X.store.get('uniqueSize', USUAL_CARD);
  const perLine = withinRange(Math.floor((width + CARD_GAP) / (card + CARD_GAP)));
  X.store.set(ITEMS_PER_LINE, perLine);
  return perLine;
}

// To the right is larger, so fewer per line. The size changes in place: redrawing would take the slider out of the
// visitor's hand.
function sizeSlider(grid) {
  const { el, store } = X;
  const perLine = itemsPerLine();
  const describe = count => `${count} per line`;
  const description = el('span', { class: 'muted' }, describe(perLine));
  const slider = el('input', { type: 'range', id: 'uniques-size', min: FEWEST_PER_LINE, max: MOST_PER_LINE, step: 1,
    value: FEWEST_PER_LINE + MOST_PER_LINE - perLine, 'aria-valuetext': describe(perLine), oninput: event => {
      const chosen = FEWEST_PER_LINE + MOST_PER_LINE - Number(event.target.value);
      store.set(ITEMS_PER_LINE, chosen);
      grid.style.setProperty('--per-line', chosen);
      slider.setAttribute('aria-valuetext', describe(chosen));
      description.textContent = describe(chosen);
    } });
  return el('label', {}, 'Size', slider, description);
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
    sizeSlider(grid),
    pasteButton(),
    fileButtons());
}

function collection(gameCategories, all, league) {
  const { el } = X;
  const game = X.game();
  const realm = X.realm();
  // Fixed when drawn: a click goes to the league it was made under, even while the menus load another.
  const key = collectionKey(realm, league);
  const have = markedIn(storedMarks(), key);
  const everyItem = all.items;
  const categories = [all, ...gameCategories];
  const open = categories.find(category => category.id === S.category[game]) ?? gameCategories[0];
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
    const answer = pastedAnswer(everyItem, view);
    pasted.replaceWith(answer);
    pasted = answer;
  };
  const view = { realm, league, have, onMark };
  let pasted = pastedAnswer(everyItem, view);
  const shown = shownItems(items, have);
  const grid = el('div', { class: 'unique-grid', style: `--per-line: ${itemsPerLine()}` },
    shown.map(item => itemCard(item, items, view)));
  return [
    el('p', { class: 'unique-total' }, total, progress, el('span', { class: 'muted' }, league)),
    buttons, filters(grid), noticeLine(), pasted, grid,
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
  listenForPaste();
  const { categories, all } = S.files[game];
  const league = leagueOnShow();
  if (!categories || !league) {
    return [el('p', { class: 'muted', role: 'status' }, categories ? 'Waiting for the League menu: your marks are kept per league…' : 'Loading the uniques…')];
  }
  return [
    el('p', { class: 'lede' }, 'Mark the uniques you have, in the categories of the game\'s unique stash tab. To check one from the game, hover it, press Ctrl+C, then press Ctrl+V here. Marks are kept per league in this browser only: clearing its site data removes them, so export them to a file now and then.'),
    ...collection(categories, all, league),
  ];
}

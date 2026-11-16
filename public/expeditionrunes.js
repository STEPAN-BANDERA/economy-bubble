// The Expedition runes tab (PoE 2): paste a screenshot of the game's "Runeshape Combinations" book and see what each
// line's reward is worth on the exchange, dearest first or in the book's order. The reading is public/runescreenshot.js, in a worker; the
// picture never leaves the browser. The combinations are public/data/expedition-runes-poe2.json, from the game files.

import { screenshotInput } from './screenshotinput.js';

const PICTURE_HEIGHT = 34; // of a line's runes, on the page
const TILE_STEP = 1.227; // the distance between two tiles, in tile sizes
// The orders offered above the table, as the table keeps them: [column, direction]. Its headers offer the rest.
const ORDERS = [
  { label: 'Dearest first', sort: ['all', 'desc'] },
  { label: 'As on the screenshot', sort: ['line', 'asc'] },
];
const DIVINE_FROM = 1; // amounts worth at least this many Divine Orbs are shown in Divine Orbs

let X; // what app.js passes: el, fmt, store, table, rerender, isShown, isPoe2, economy (in Exalted Orbs), showPoe2

const S = {
  lines: [], // { recipe, others, isSure, picture, pictureWidth }; recipe null for a line that couldn't be read
  isAdding: false, // whether the next screenshot adds to the lines or replaces them
};

const screenshotBox = screenshotInput({
  workerAddress: 'runescreenshot-worker.js',
  pickerId: 'runes-picture',
  pictureOf: 'the "Runeshape Combinations" book',
  readingText: 'Reading the runes…',
  onFound: (found, canvas) => {
    if (found.length === 0) {
      return 'No rune combinations found in that picture. Open the book from the remnant ("Runeshape Combinations") and take the screenshot at its full size, with the first rune of each line showing.';
    }
    const lines = found.map(line => ({ ...line, ...runePicture(canvas, line) }));
    S.lines = S.isAdding ? withoutRepeats([...S.lines, ...lines]) : lines;
    return null;
  },
});

// The line's runes, cut out of the screenshot, so the player can check them.
function runePicture(canvas, line) {
  const margin = line.tileSize * 0.08;
  const width = line.tileSize * (TILE_STEP * (line.runeCount - 1) + 1) + margin * 2;
  const height = line.tileSize + margin * 2;
  const picture = document.createElement('canvas');
  picture.height = PICTURE_HEIGHT * 2; // sharp on a dense screen
  picture.width = Math.round(picture.height * width / height);
  picture.getContext('2d').drawImage(canvas, line.x - margin, line.y - margin, width, height, 0, 0, picture.width, picture.height);
  return { picture: picture.toDataURL(), pictureWidth: Math.round(picture.width / 2) };
}

// Two screenshots of a scrolled book overlap.
function withoutRepeats(lines) {
  const seen = new Set();
  const kept = [];
  for (const line of lines) {
    if (line.recipe && seen.has(line.recipe.id)) {
      continue;
    }
    if (line.recipe) {
      seen.add(line.recipe.id);
    }
    kept.push(line);
  }
  return kept;
}

// ---------- prices ----------
function hasPrices() {
  return X.isPoe2() && X.economy.ready();
}

// What one of the reward sells for, in Exalted Orbs; null when the exchange doesn't trade it.
function priceOfOne(recipe) {
  if (!recipe?.item || !hasPrices()) {
    return null;
  }
  return X.economy.price(recipe.reward);
}

function priceOfAll(recipe) {
  const one = priceOfOne(recipe);
  return one === null || one === undefined ? null : one * recipe.count;
}

function moneyText(exalted) {
  if (exalted === null || exalted === undefined || !isFinite(exalted)) {
    return '–';
  }
  const divine = X.economy.divine();
  if (divine && exalted >= divine * DIVINE_FROM) {
    return X.fmt(exalted / divine) + ' div';
  }
  return X.fmt(exalted) + ' ex';
}

// ---------- drawing ----------
function rewardCell(line) {
  if (!line.recipe) {
    return X.el('span', { class: 'muted' }, 'Couldn\'t read this line');
  }
  const parts = [line.recipe.count + 'x ' + line.recipe.reward];
  if (line.recipe.gemLevel) {
    parts.push(' (Level ' + line.recipe.gemLevel + ')');
  }
  if (!line.isSure) {
    parts.push(' ', X.el('b', { class: 'battle-check' }, 'Check this one'));
    if (line.others.length > 0) {
      parts.push(X.el('div', { class: 'muted small' }, 'Or: ' + line.others.map(recipe => recipe.count + 'x ' + recipe.reward).join(', ')));
    }
  }
  return X.el('div', {}, parts);
}

function chosenSort() {
  return X.store.get('runeSort', ORDERS[0].sort);
}

function chooseSort(sort) {
  X.store.set('runeSort', sort);
  X.rerender();
}

// A header's first click sorts downwards. For the line numbers that would be the book upside down, so they begin upwards.
function sortByHeader([column, direction]) {
  const isNewlyByLine = column === 'line' && chosenSort()[0] !== 'line';
  chooseSort([column, isNewlyByLine ? 'asc' : direction]);
}

function orderButtons() {
  const [column, direction] = chosenSort();
  const buttons = [];
  for (const order of ORDERS) {
    const isChosen = order.sort[0] === column && order.sort[1] === direction;
    buttons.push(X.el('button', { type: 'button', class: 'seg' + (isChosen ? ' on' : ''), 'aria-pressed': String(isChosen), onclick: () => chooseSort(order.sort) }, order.label));
  }
  return X.el('div', { class: 'segs', role: 'group', 'aria-label': 'Order of the lines' }, buttons);
}

function results() {
  // The lines are kept from the top of the book; an added screenshot's lines follow the ones before.
  const lineNumber = line => S.lines.indexOf(line) + 1;
  const columns = [
    { key: 'line', label: '#', title: 'The line\'s place on the screenshot, from the top', sort: lineNumber, cell: lineNumber },
    { key: 'runes', label: '', cls: 'l', sort: line => line.recipe?.reward ?? null,
      cell: line => X.el('img', { src: line.picture, width: line.pictureWidth, height: PICTURE_HEIGHT,
        alt: line.recipe ? line.recipe.runes.join(', ') : 'Runes that weren\'t recognised', title: line.recipe?.runes.join(', ') }) },
    { key: 'reward', label: 'Reward', cls: 'l', sort: line => line.recipe?.reward ?? null, cell: rewardCell },
    { key: 'one', label: 'Price of one', sort: line => priceOfOne(line.recipe), cell: line => moneyText(priceOfOne(line.recipe)) },
    { key: 'all', label: 'Worth', sort: line => priceOfAll(line.recipe), cell: line => X.el('b', {}, moneyText(priceOfAll(line.recipe))) },
  ];
  const isAnyUnpriced = hasPrices() && S.lines.some(line => line.recipe && priceOfAll(line.recipe) === null);
  return [
    orderButtons(),
    X.table(columns, S.lines, chosenSort(), sortByHeader),
    isAnyUnpriced ? X.el('p', { class: 'muted small' }, '– : the exchange has no price to trust for it. Gems and unique items aren\'t traded there, so such a line may still be worth more than the priced ones.') : null,
  ];
}

function priceNote() {
  if (!X.isPoe2()) {
    return X.el('p', { class: 'small' }, 'Prices need the PoE 2 exchange. ',
      X.el('button', { type: 'button', class: 'ghost', id: 'runes-poe2', onclick: X.showPoe2 }, 'Switch to PoE 2 for prices'));
  }
  if (!X.economy.ready()) {
    return X.el('p', { class: 'muted small', role: 'status' }, 'Loading the exchange\'s prices…');
  }
  return null;
}

// For a book longer than the window: whether the next screenshot adds to the list.
function addingChoice() {
  return X.el('label', { class: 'small' },
    X.el('input', { type: 'checkbox', id: 'runes-adding', checked: S.isAdding, onchange: event => { S.isAdding = event.target.checked; } }),
    ' Add the next screenshot to this list (for a book that scrolls)');
}

export function expeditionRunesPanel(helpers) {
  X = helpers;
  const parts = [
    X.el('p', { class: 'muted' }, 'Which of a remnant\'s rune combinations pays best? The book lists what its runes can become; this prices every line.'),
    screenshotBox(X, S.lines.length > 0 ? [addingChoice()] : []), priceNote(),
  ];
  if (S.lines.length > 0) {
    parts.push(...results());
  }
  return parts;
}

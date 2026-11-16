// The Field battles tab's screenshot box: paste, drop or pick a picture of the mission window or the army window, check
// the cards read from it, then use them. The reading is public/armyscreenshot.js, in a worker; the picture never leaves
// the browser. Nothing reaches the player's entries before they press the button.

import { FEWEST_COLUMNS, MOST_COLUMNS, ROW_COUNT } from './armybattle.js';
import { CATAPULT_ID } from './armyscreenshot.js';
import { screenshotInput } from './screenshotinput.js';

const THUMBNAIL_WIDTH = 72;
// The bar at the screen's foot shows the army again, on smaller cards than the army window.
const SMALLER_CARDS = 0.85;

let X; // what fieldbattles.js passes: el, store, rerender, isShown, troopById, troopSelect, countInput, hasRoster, onUse

const P = {
  groups: [], // { use, columnCount, rowCount, isPowerConfirmed, cards }, use: 'enemy', 'mine' or 'skip'
};

const screenshotBox = screenshotInput({
  workerAddress: 'armyscreenshot-worker.js',
  pickerId: 'battle-picture',
  pictureOf: 'the mission window or your army window',
  readingText: 'Reading the cards…',
  onStart: () => {
    P.groups = [];
  },
  onFound: (found, canvas) => {
    P.groups = reviewGroups(found, canvas);
    return P.groups.length > 0 ? null
      : 'No troop cards found in that picture. Use a screenshot of the mission window or the army window, at its full size.';
  },
});

function redraw() {
  if (X.isShown()) {
    X.rerender();
  }
}

// ---------- what was read, for the player to check ----------
function thumbnail(canvas, card) {
  const picture = document.createElement('canvas');
  const height = card.width * 0.87;
  picture.width = THUMBNAIL_WIDTH;
  picture.height = Math.round(THUMBNAIL_WIDTH * height / card.width);
  picture.getContext('2d').drawImage(canvas, card.x, card.y, card.width, height, 0, 0, picture.width, picture.height);
  return picture.toDataURL();
}

function reviewGroups(found, canvas) {
  const largestOfMine = Math.max(0, ...found.filter(group => group.side === 'mine').map(group => group.cardWidth));
  const groups = [];
  for (const group of found) {
    const cards = [];
    for (const card of group.cards) {
      // A siege engine isn't a troop; its place is set with the tab's Siege engine menu.
      if (card.id !== CATAPULT_ID) {
        cards.push({
          id: card.id, count: card.count, row: card.row, column: card.column, picture: thumbnail(canvas, card),
          isVeteran: card.isVeteran, isUnsure: !card.isTroopSure || !card.isCountSure,
        });
      }
    }
    if (cards.length > 0) {
      groups.push({
        use: likelyUse(group, largestOfMine, found), columnCount: group.columnCount, rowCount: group.rowCount,
        isPowerConfirmed: group.isPowerConfirmed, cards,
      });
    }
  }
  return groups;
}

// The army window beats the bar, which shows the same troops again. The bar leaves out the reserves, so beside a
// mission it isn't allowed to replace an army the player has already entered.
function likelyUse(group, largestOfMine, found) {
  if (group.side === 'enemy') {
    return 'enemy';
  }
  if (group.cardWidth < largestOfMine * SMALLER_CARDS) {
    return 'skip';
  }
  const isBesideMission = found.some(other => other.side === 'enemy');
  return isBesideMission && X.hasRoster ? 'skip' : 'mine';
}

// The mission window shows the enemy's back row on top, so its lowest row is the front.
function enemyFrom(group) {
  const columns = Math.min(MOST_COLUMNS, Math.max(FEWEST_COLUMNS, group.columnCount));
  const cards = [];
  for (const card of group.cards) {
    const row = group.rowCount - 1 - card.row;
    if (card.column < columns && row < ROW_COUNT) {
      cards.push({ row, column: card.column, id: card.id, count: card.count, isVeteran: card.isVeteran });
    }
  }
  return { columns, cards };
}

// The army and the reserves together. Regulars in both are one stack, and so are veterans in both, but veterans never join
// regulars. Two cards of one window always stay apart: the game would have merged them if it could.
function rosterFrom(groups) {
  const roster = [];
  for (const group of groups) {
    const stacksBefore = roster.slice();
    for (const card of group.cards) {
      const same = stacksBefore.findIndex(entry => entry.id === card.id && !!entry.isVeteran === card.isVeteran);
      if (same >= 0) {
        stacksBefore[same].count += card.count;
        stacksBefore.splice(same, 1);
      } else {
        roster.push(card.isVeteran ? { id: card.id, count: card.count, isVeteran: true } : { id: card.id, count: card.count });
      }
    }
  }
  return roster;
}

function useCards() {
  const enemyGroup = P.groups.find(group => group.use === 'enemy');
  const myGroups = P.groups.filter(group => group.use === 'mine');
  const enemy = enemyGroup ? enemyFrom(enemyGroup) : null;
  const roster = myGroups.length > 0 ? rosterFrom(myGroups) : null;
  close();
  X.onUse({ enemy, roster });
}

function close() {
  P.groups = [];
}

// ---------- drawing ----------
function cardReview(groupIndex, cardIndex) {
  const card = P.groups[groupIndex].cards[cardIndex];
  const troop = X.troopById.get(card.id);
  const idStart = 'battle-read-' + groupIndex + '-' + cardIndex;
  const label = 'Card ' + (cardIndex + 1);
  const change = changes => {
    Object.assign(card, changes, { isUnsure: false });
    P.groups[groupIndex].isPowerConfirmed = false;
    redraw();
  };
  return X.el('li', { class: card.isUnsure ? 'unsure' : '' },
    X.el('img', { src: card.picture, alt: 'The card in your screenshot' }),
    X.el('div', {},
      X.troopSelect({
        id: idStart + '-troop', label: label + ', troop', emptyText: 'Leave out', selectedKey: troop?.id, firstLabel: '', firstKeys: [],
        onPick: id => (id ? change({ id }) : leaveOut(groupIndex, cardIndex)),
      }),
      X.countInput(idStart + '-count', label + ', number of troops', card.count, count => change({ count })),
      X.el('label', { class: 'small' },
        X.el('input', { type: 'checkbox', id: idStart + '-veteran', checked: card.isVeteran, onchange: event => change({ isVeteran: event.target.checked }) }), ' Veterans'),
      card.isUnsure ? X.el('b', { class: 'battle-check' }, 'Check this one') : null));
}

function leaveOut(groupIndex, cardIndex) {
  P.groups[groupIndex].cards.splice(cardIndex, 1);
  P.groups[groupIndex].isPowerConfirmed = false;
  redraw();
}

function groupReview(group, groupIndex) {
  let power = 0;
  for (const card of group.cards) {
    power += card.count * X.troopById.get(card.id).power;
  }
  const powerText = 'Power ' + power.toLocaleString('en-US') + (group.isPowerConfirmed ? ', the same as in the screenshot' : '');
  const pickUse = event => {
    const picked = event.target.value;
    if (picked === 'enemy') {
      for (const other of P.groups) {
        other.use = other.use === 'enemy' ? 'skip' : other.use; // there is one enemy
      }
    }
    group.use = picked;
    redraw();
  };
  const options = [['enemy', 'The enemy\'s cards'], ['mine', 'Troops you have'], ['skip', 'Don\'t use']];
  return X.el('div', { class: 'battle-read' + (group.use === 'skip' ? ' skipped' : '') },
    X.el('div', { class: 'filters' },
      X.el('label', {}, 'Use these as ', X.el('select', { id: 'battle-read-use-' + groupIndex, onchange: pickUse },
        options.map(([value, text]) => X.el('option', { value, selected: value === group.use }, text)))),
      X.el('span', { class: 'small ' + (group.isPowerConfirmed ? 'battle-confirmed' : 'muted') }, powerText)),
    X.el('ul', {}, group.cards.map((card, cardIndex) => cardReview(groupIndex, cardIndex))));
}

function review() {
  const willReplaceArmy = X.hasRoster && P.groups.some(group => group.use === 'mine');
  const isNothingUsed = P.groups.every(group => group.use === 'skip' || group.cards.length === 0);
  return [
    X.el('p', { class: 'small' }, 'Check the cards against the pictures, then use them.', willReplaceArmy ? ' This replaces the troops you have entered.' : ''),
    P.groups.map(groupReview),
    X.el('div', { class: 'battle-textbuttons' },
      X.el('button', { type: 'button', class: 'primary', id: 'battle-read-use', disabled: isNothingUsed, onclick: useCards }, 'Use these cards'),
      X.el('button', { type: 'button', class: 'ghost', id: 'battle-read-cancel', onclick: () => { close(); redraw(); } }, 'Cancel')),
  ];
}

export function screenshotPanel(helpers) {
  X = helpers;
  return screenshotBox(X, P.groups.length > 0 ? review() : []);
}

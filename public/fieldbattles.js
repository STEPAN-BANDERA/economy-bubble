// Field battles tab (Path of Exile 2, Conquerors of Wraeclast): the player copies the enemy's cards from the
// mission window, and the tab says which of their troops are good or bad against them, what to bring
// instead, and which layout does best. The rules, the battle estimate and the search are in armybattle.js;
// this file keeps the player's entries (in local storage only) and draws.

import {
  ROW_COUNT, FRONT_ROW, BACK_ROW, FEWEST_COLUMNS, MOST_COLUMNS, ENEMY_TOUGHNESS_TEXT, TRAITS_NOT_COUNTED, UNCOUNTED_SUPPORT,
  armyText, readArmyText, bestCounters, bestLayout, cardsForPower, compareTroops, expectedBattle, formationPower, hasTrait, isRanged, layoutEffects, playerTargets, siegeColumns, slotIndex,
} from './armybattle.js';
import { MISSIONS } from './armymissions.js';
import { screenshotPanel } from './armypaste.js';
import { effectBadges, effectLegend, showEffectsOnHover } from './battleeffects.js';

let X; // helpers from app.js: el, store, rerender, isShown

const DATA_FILE = 'data/army-poe2.json';
const STORAGE_KEY = 'fieldBattle';
const ROW_NAMES = ['I', 'II'];
const FACTIONS = ['Ezomyte', 'Maraketh', 'Karui', 'Factionless', 'Sanguar'];
const COUNTERS_SHOWN = 3;
const SMALLEST_GAIN_NAMED = 0.001;
const DEFAULT_COUNT = 10;
// Our limit, not a game rule: the largest stack seen is 128,330 (a garrison's, in a player's screenshot of December 2026). The
// screenshot reader (armyscreenshot.js) knows numbers of up to six digits too, so raise both together.
const MOST_TROOPS_ON_A_CARD = 999999;
// Which troops "What to bring" and the suggested army choose from. Factionless troops join any army. The Sanguar
// are mostly enemies, so only "Every troop" has them.
const POOLS = [
  { id: 'campaign', label: 'Every faction', factions: FACTIONS.filter(faction => faction !== 'Sanguar') },
  { id: 'ezomyte', label: 'Ezomyte', factions: ['Ezomyte', 'Factionless'] },
  { id: 'maraketh', label: 'Maraketh', factions: ['Maraketh', 'Factionless'] },
  { id: 'karui', label: 'Karui', factions: ['Karui', 'Factionless'] },
  { id: 'all', label: 'Every troop, Sanguar too', factions: FACTIONS },
];

const S = {
  status: 'idle', // idle, loading, ready or failed
  error: null,
  troops: [],
  troopById: new Map(),
  traitTexts: {},
  searching: false,
  note: null, // what the last search or army text did, until the next change
  addVeterans: false,
  armyTextOpen: false,
  armyDraft: null, // text typed into the army box and not loaded yet, kept over redraws
};

// ---------- loading ----------
async function loadTroops() {
  S.status = 'loading';
  try {
    const response = await fetch(DATA_FILE);
    if (!response.ok) {
      throw new Error('HTTP ' + response.status);
    }
    const data = await response.json();
    S.troops = data.troops.slice().sort((first, second) => first.name.localeCompare(second.name));
    S.traitTexts = data.traits;
    for (const troop of S.troops) {
      S.troopById.set(troop.id, troop);
    }
    S.status = 'ready';
  } catch (error) {
    S.status = 'failed';
    S.error = 'Couldn\'t load the troops: ' + error.message + '. Reload to try again.';
  }
  if (X.isShown()) {
    X.rerender();
  }
}

// ---------- the player's entries ----------
// { mission, columns, siegeColumn, fillAllPlaces, mostPower, belowEnemyPower, pool, enemy, mine, roster }: enemy and mine are places (see armybattle.js), each
// null or { id, count, isVeteran }; roster is a list of the same. Veterans have the regular troop's figures but are a stack
// of their own, which the game never merges with the regulars. siegeColumn is the column whose back place the
// player's siege engine takes, null in a battle without one; fillAllPlaces makes the searches leave no place empty
// while there are troops for it. mostPower (null for no maximum) and belowEnemyPower limit the Power of the layouts
// the searches find; a layout edited by hand is left alone.
function emptyPlaces(columns) {
  return new Array(ROW_COUNT * columns).fill(null);
}

function placesFromStorage(stored, columns) {
  const places = emptyPlaces(columns);
  if (!Array.isArray(stored)) {
    return places;
  }
  for (let index = 0; index < places.length; index += 1) {
    if (isKnownCard(stored[index])) {
      places[index] = stored[index];
    }
  }
  return places;
}

// A patch can rename a troop, so a stored card is kept only while its troop exists.
function isKnownCard(card) {
  return !!card && S.troopById.has(card.id) && card.count > 0;
}

function readEntries() {
  const stored = X.store.get(STORAGE_KEY, null) || {};
  let columns = Number(stored.columns);
  if (!(Number.isInteger(columns) && columns >= FEWEST_COLUMNS && columns <= MOST_COLUMNS)) {
    columns = FEWEST_COLUMNS;
  }
  // A narrower field can lose the engine's place; the battle then counts as one without a siege.
  const siegeColumn = siegeColumns(columns).includes(stored.siegeColumn) ? stored.siegeColumn : null;
  const entries = {
    mission: stored.mission || '',
    columns,
    siegeColumn,
    fillAllPlaces: stored.fillAllPlaces === true,
    mostPower: Number.isInteger(stored.mostPower) && stored.mostPower > 0 ? stored.mostPower : null,
    belowEnemyPower: stored.belowEnemyPower === true,
    pool: stored.pool || POOLS[0].id,
    enemy: placesFromStorage(stored.enemy, columns),
    mine: placesFromStorage(stored.mine, columns),
    roster: Array.isArray(stored.roster) ? stored.roster.filter(isKnownCard) : [],
  };
  const siegeIndex = siegeIndexOf(entries);
  if (siegeIndex !== null) {
    entries.mine[siegeIndex] = null;
  }
  return entries;
}

function siegeIndexOf(entries) {
  if (entries.siegeColumn === null) {
    return null;
  }
  return slotIndex(BACK_ROW, entries.siegeColumn, entries.columns);
}

// Saves and redraws. The redraw waits a moment so that Tab can move the focus first; it then goes back to the
// same control, which the redraw has replaced.
function saveEntries(entries, note = null) {
  if (JSON.stringify(entries.roster) !== JSON.stringify(readEntries().roster)) {
    S.armyDraft = null; // the army changed, so the text box shows the new one
  }
  X.store.set(STORAGE_KEY, entries);
  S.note = note;
  setTimeout(() => {
    if (!X.isShown()) {
      return;
    }
    const focusedId = document.activeElement?.id;
    X.rerender();
    if (focusedId) {
      document.getElementById(focusedId)?.focus();
    }
  }, 0);
}

function withColumns(places, oldColumns, newColumns) {
  const resized = emptyPlaces(newColumns);
  for (let row = 0; row < ROW_COUNT; row += 1) {
    for (let column = 0; column < Math.min(oldColumns, newColumns); column += 1) {
      resized[slotIndex(row, column, newColumns)] = places[slotIndex(row, column, oldColumns)];
    }
  }
  return resized;
}

function stackEntry(id, count, isVeteran) {
  return isVeteran ? { id, count, isVeteran: true } : { id, count };
}

// What a troop menu's options carry: the troop, and whether its veterans are meant.
const VETERAN_MARK = '+veteran';

function stackKey(entry) {
  return entry.id + (entry.isVeteran ? VETERAN_MARK : '');
}

function entryFromKey(key, count) {
  return stackEntry(key.replace(VETERAN_MARK, ''), count, key.endsWith(VETERAN_MARK));
}

function cardsForEngine(entries) {
  return entries.map(entry => (entry ? { troop: S.troopById.get(entry.id), count: entry.count, isVeteran: !!entry.isVeteran } : null));
}

function entriesFromCards(cards) {
  return cards.map(card => (card ? stackEntry(card.troop.id, card.count, card.isVeteran) : null));
}

function poolTroops(poolId) {
  const pool = POOLS.find(candidate => candidate.id === poolId) || POOLS[0];
  return S.troops.filter(troop => pool.factions.includes(troop.faction));
}

function missionNamed(name) {
  return MISSIONS.find(mission => mission.name === name) || null;
}

// ---------- changes ----------
function pickMission(entries, name) {
  const mission = missionNamed(name);
  const changed = { ...entries, mission: name, siegeColumn: null };
  if (mission?.layout) {
    changed.columns = mission.layout.columns;
    changed.enemy = mission.layout.slots.map(slot => (slot ? { id: slot[0], count: slot[1] } : null));
    changed.mine = withColumns(entries.mine, entries.columns, changed.columns);
  } else if (mission) {
    changed.enemy = emptyPlaces(entries.columns);
  }
  saveEntries(changed);
}

function pickColumns(entries, columns) {
  saveEntries({
    ...entries,
    columns,
    enemy: withColumns(entries.enemy, entries.columns, columns),
    mine: withColumns(entries.mine, entries.columns, columns),
  });
}

// Cards read off a screenshot and checked by the player (armypaste.js): { enemy: { columns, cards } or null, roster or null }.
function useScreenshot({ enemy, roster }) {
  const entries = readEntries();
  const changed = { ...entries };
  const notes = [];
  if (enemy) {
    changed.columns = enemy.columns;
    changed.mine = withColumns(entries.mine, entries.columns, enemy.columns);
    changed.enemy = emptyPlaces(enemy.columns);
    for (const card of enemy.cards) {
      changed.enemy[slotIndex(card.row, card.column, enemy.columns)] = stackEntry(card.id, card.count, card.isVeteran);
    }
    notes.push('the enemy\'s cards');
  }
  if (roster) {
    changed.roster = roster;
    notes.push('your troops');
  }
  saveEntries(changed, 'Filled in ' + notes.join(' and ') + ' from the screenshot.');
}

function changePlace(entries, side, index, card) {
  const places = entries[side].slice();
  places[index] = card;
  saveEntries({ ...entries, [side]: places });
}

function readCount(input) {
  const count = Math.round(Number(input.value));
  if (!Number.isFinite(count) || count < 1) {
    return 1;
  }
  return Math.min(count, MOST_TROOPS_ON_A_CARD);
}

// An empty box, or anything that isn't a number of at least 1, means no maximum.
function readMostPower(input) {
  const power = Math.floor(Number(input.value));
  if (!Number.isFinite(power) || power < 1) {
    return null;
  }
  return power;
}

// The most Power the searches may use: the player's maximum and one less than the enemy's, whichever asked for is
// lower. Infinity when neither is.
function powerLimit(entries) {
  let limit = Infinity;
  if (entries.mostPower !== null) {
    limit = entries.mostPower;
  }
  if (entries.belowEnemyPower) {
    limit = Math.min(limit, formationPower(cardsForEngine(entries.enemy)) - 1);
  }
  return limit;
}

// The search blocks the page for up to a second or two, so the button's "Searching…" is drawn first.
function runSearch(entries, cards, note) {
  const mostPower = powerLimit(entries);
  S.searching = true;
  X.rerender();
  setTimeout(() => {
    const best = bestLayout(cards, cardsForEngine(entries.enemy), entries.columns, siegeIndexOf(entries), entries.fillAllPlaces, mostPower);
    S.searching = false;
    if (mostPower !== Infinity && best.slots.every(card => card === null)) {
      saveEntries(entries, 'No troops to choose from fit within ' + numberText(mostPower) + ' Power, so nothing changed.');
      return;
    }
    saveEntries({ ...entries, mine: entriesFromCards(best.slots) }, note);
  }, 30);
}

// ---------- controls ----------
function troopOption(key, selectedKey) {
  const { id, isVeteran } = entryFromKey(key, 1);
  const troop = S.troopById.get(id);
  return X.el('option', { value: key, selected: key === selectedKey }, troop.name + (isVeteran ? ', veterans' : '') + ' (' + troop.power + ')');
}

// A troop menu: the likely stacks first (the mission's, or the player's own), then the other troops by faction. Stacks
// are named by stackKey. Veterans are listed only among the likely ones, or when picked already.
function troopSelect({ id, label, emptyText, selectedKey, firstLabel, firstKeys, onPick }) {
  const groups = [];
  const shownFirst = new Set(firstKeys);
  if (selectedKey?.endsWith(VETERAN_MARK)) {
    shownFirst.add(selectedKey);
  }
  if (shownFirst.size > 0) {
    groups.push(X.el('optgroup', { label: firstLabel }, [...shownFirst].map(key => troopOption(key, selectedKey))));
  }
  for (const faction of FACTIONS) {
    const troops = S.troops.filter(troop => troop.faction === faction && !shownFirst.has(troop.id));
    groups.push(X.el('optgroup', { label: faction }, troops.map(troop => troopOption(troop.id, selectedKey))));
  }
  return X.el('select', { id, 'aria-label': label, onchange: event => onPick(event.target.value) },
    X.el('option', { value: '', selected: !selectedKey }, emptyText), groups);
}

function countInput(id, label, count, onCount) {
  return X.el('input', {
    id, type: 'number', min: 1, max: MOST_TROOPS_ON_A_CARD, step: 1, value: count, 'aria-label': label,
    onchange: event => onCount(readCount(event.target)),
  });
}

function missionControls(entries) {
  const options = [X.el('option', { value: '', selected: !entries.mission }, 'Any battle')];
  for (const mission of MISSIONS) {
    const label = 'Act ' + mission.act + ': ' + mission.name + (mission.layout ? ' (cards filled in)' : '');
    options.push(X.el('option', { value: mission.name, selected: mission.name === entries.mission }, label));
  }
  const columnOptions = [];
  for (let columns = FEWEST_COLUMNS; columns <= MOST_COLUMNS; columns += 1) {
    columnOptions.push(X.el('option', { value: columns, selected: columns === entries.columns }, columns + ' wide'));
  }
  const siegeOptions = [X.el('option', { value: '', selected: entries.siegeColumn === null }, 'None')];
  for (const column of siegeColumns(entries.columns)) {
    siegeOptions.push(X.el('option', { value: column, selected: column === entries.siegeColumn }, 'Back row, place ' + (column + 1)));
  }
  const pickSiege = event => {
    const picked = event.target.value;
    saveEntries({ ...entries, siegeColumn: picked === '' ? null : Number(picked) });
  };
  const mission = missionNamed(entries.mission);
  let requirement = null;
  if (mission) {
    requirement = X.el('p', { class: 'muted small' }, 'To start it you need ' + mission.supplies + ' Supplies and '
      + numberText(mission.requiredPower) + ' army Power. The enemy can have more than that, so check its cards in the mission window.');
  }
  const clearField = () => {
    saveEntries({ ...entries, mission: '', enemy: emptyPlaces(entries.columns), mine: emptyPlaces(entries.columns) });
  };
  return [
    X.el('div', { class: 'filters' },
      X.el('label', {}, 'Battle ', X.el('select', { id: 'battle-mission', onchange: event => pickMission(entries, event.target.value) }, options)),
      X.el('label', {}, 'Field ', X.el('select', { id: 'battle-columns', onchange: event => pickColumns(entries, Number(event.target.value)) }, columnOptions)),
      X.el('label', { title: 'Sieges keep a centre place of your back row for the siege engine' }, 'Siege engine ',
        X.el('select', { id: 'battle-siege', onchange: pickSiege }, siegeOptions)),
      X.el('button', { type: 'button', class: 'ghost', id: 'battle-clear', onclick: clearField }, 'Clear the field')),
    requirement,
  ];
}

// ---------- the field ----------
function likelyStacks(entries, side) {
  if (side === 'mine') {
    return entries.roster.map(stackKey);
  }
  const mission = missionNamed(entries.mission);
  if (!mission) {
    return [];
  }
  return mission.troops;
}

// The portrait the game shows on the troop's card, so a layout can be copied by sight. The name is in the menu above it,
// so the picture needs no words of its own.
function troopPortrait(troop) {
  return X.el('img', { class: 'battle-portrait', src: 'img/troops/' + troop.id + '.webp', alt: '', width: 44, height: 57 });
}

function placeCard(entries, side, row, column, survivingShare, isTarget, effects) {
  const index = slotIndex(row, column, entries.columns);
  if (side === 'mine' && index === siegeIndexOf(entries)) {
    return X.el('div', { class: 'battle-place siege' }, X.el('b', {}, 'Siege engine'),
      X.el('small', { class: 'muted' }, 'No troops here. It can\'t be destroyed and only shoots the gate.'));
  }
  const card = entries[side][index];
  const troop = card ? S.troopById.get(card.id) : null;
  const where = (side === 'enemy' ? 'Enemy' : 'Your') + ' row ' + ROW_NAMES[row] + ', place ' + (column + 1);
  const idStart = 'battle-' + side + '-' + index;
  const onPick = key => {
    if (!key) {
      changePlace(entries, side, index, null);
      return;
    }
    const owned = side === 'mine' ? entries.roster.find(entry => stackKey(entry) === key) : null;
    changePlace(entries, side, index, entryFromKey(key, owned?.count || card?.count || DEFAULT_COUNT));
  };
  const parts = [troopSelect({
    id: idStart + '-troop', label: where, emptyText: 'Empty', selectedKey: card ? stackKey(card) : null, onPick,
    firstKeys: likelyStacks(entries, side), firstLabel: side === 'mine' ? 'Your troops' : 'In this battle',
  })];
  if (troop) {
    parts.push(X.el('div', { class: 'battle-identity', title: troopTooltip(troop) },
      troopPortrait(troop),
      X.el('div', {},
        X.el('span', { class: 'muted small' }, 'Power ' + numberText(card.count * troop.power)),
        X.el('small', { class: 'muted' }, troop.tags.join(', ')))));
    parts.push(countInput(idStart + '-count', where + ', number of troops', card.count, count => changePlace(entries, side, index, { ...card, count })));
    parts.push(effectBadges(X.el, effects, side, index));
    if (survivingShare !== null) {
      parts.push(survivalBar(card.count, survivingShare));
    }
  }
  if (isTarget) {
    parts.push(X.el('b', { class: 'battle-target' }, 'Attack first'));
  }
  return X.el('div', { class: 'battle-place ' + side + (troop ? ' filled' : ''), 'data-side': side, 'data-index': index }, parts);
}

function survivalBar(count, survivingShare) {
  const survivors = Math.round(count * survivingShare);
  return X.el('div', { class: 'battle-survival', title: 'Estimated troops left standing' },
    X.el('span', { style: 'width:' + Math.round(survivingShare * 100) + '%' }),
    X.el('small', {}, '≈ ' + survivors + ' of ' + count + ' left'));
}

function fieldRow(entries, side, row, shares, effects, targetIndex = null) {
  const places = [];
  for (let column = 0; column < entries.columns; column += 1) {
    const share = shares ? shares[slotIndex(row, column, entries.columns)] : null;
    const isTarget = targetIndex === slotIndex(row, column, entries.columns);
    places.push(placeCard(entries, side, row, column, share, isTarget, effects));
  }
  const rowLabel = row === FRONT_ROW ? 'front' : 'back';
  return X.el('div', { class: 'battle-row', style: '--columns:' + entries.columns },
    X.el('span', { class: 'battle-rowname' }, ROW_NAMES[row], X.el('small', {}, rowLabel)), places);
}

// As in the mission window: the enemy on top with its back row furthest away, the player below facing it.
function field(entries, battle, targetIndex) {
  const enemyPower = formationPower(cardsForEngine(entries.enemy));
  const myPower = formationPower(cardsForEngine(entries.mine));
  const enemyShares = battle ? battle.theirs.survivingShares : null;
  const myShares = battle ? battle.mine.survivingShares : null;
  const interactions = layoutEffects(cardsForEngine(entries.mine), cardsForEngine(entries.enemy), entries.columns);
  const { effects } = interactions;
  const panel = X.el('div', { class: 'battle-field' },
    X.el('h3', { class: 'castle-h3' }, 'Enemy cards, Power ' + numberText(enemyPower)),
    X.el('div', { class: 'battle-rows' },
      fieldRow(entries, 'enemy', BACK_ROW, enemyShares, effects, targetIndex),
      fieldRow(entries, 'enemy', FRONT_ROW, enemyShares, effects, targetIndex),
      X.el('div', { class: 'battle-line' }),
      fieldRow(entries, 'mine', FRONT_ROW, myShares, effects),
      fieldRow(entries, 'mine', BACK_ROW, myShares, effects)),
    X.el('h3', { class: 'castle-h3' }, 'Your layout, Power ' + numberText(myPower)),
    effectLegend(X.el));
  showEffectsOnHover(panel, {
    el: X.el, ...interactions, nameOf: place => cardName(entries, place),
    matchupsOf: place => cardMatchups(entries, place),
  });
  return panel;
}

// "Ezomyte Soldier (row I, place 2)": the place tells two stacks of one troop apart.
function cardName(entries, place) {
  const entry = entries[place.side][place.index];
  return S.troopById.get(entry.id).name + ' (' + placeName(place.index, entries.columns) + ')';
}

// The card's row of "Your troops against these cards", for the pop-up; an enemy's card is compared with the player's layout.
function cardMatchups(entries, place) {
  const troop = S.troopById.get(entries[place.side][place.index].id);
  const opponents = uniqueTroops(place.side === 'mine' ? entries.enemy : entries.mine);
  const names = verdict => opponents.filter(opponent => compareTroops(troop, opponent).verdict === verdict).map(opponent => opponent.name);
  return { good: names('good'), weak: names('weak') };
}

// ---------- the player's troops ----------
function rosterRow(entries, owned) {
  const troop = S.troopById.get(owned.id);
  const name = troop.name + (owned.isVeteran ? ', veterans' : '');
  const changeCount = count => {
    const roster = entries.roster.map(entry => (entry === owned ? { ...entry, count } : entry));
    saveEntries({ ...entries, roster });
  };
  const remove = () => {
    saveEntries({ ...entries, roster: entries.roster.filter(entry => entry !== owned) });
  };
  return X.el('li', {},
    X.el('span', { title: troopTooltip(troop) }, name),
    countInput('battle-own-' + entries.roster.indexOf(owned), 'How many ' + name + ' you have', owned.count, changeCount),
    X.el('button', { type: 'button', class: 'ghost', 'aria-label': 'Remove ' + name, onclick: remove }, '×'));
}

function rosterPanel(entries, hasEnemy) {
  const addTroop = id => {
    const added = stackEntry(id, DEFAULT_COUNT, S.addVeterans);
    if (id && !entries.roster.some(entry => stackKey(entry) === stackKey(added))) {
      saveEntries({ ...entries, roster: [...entries.roster, added] });
    }
  };
  // Only the troops entered as owned: the layout on the field has its own "Clear the field".
  const clearArmy = () => {
    saveEntries({ ...entries, roster: [] });
  };
  let list = X.el('p', { class: 'muted small' }, 'Add your troops and how many you have of each, reserves included.');
  if (entries.roster.length > 0) {
    list = X.el('ul', {}, entries.roster.map(owned => rosterRow(entries, owned)));
  }
  return X.el('section', { class: 'battle-roster' },
    X.el('h3', { class: 'castle-h3' }, 'Troops you have'),
    list,
    troopSelect({ id: 'battle-add', label: 'Add a troop you have', emptyText: 'Add a troop…', selectedKey: null, firstLabel: '', firstKeys: [], onPick: addTroop }),
    X.el('label', { class: 'small muted', title: 'Veterans are a stack of their own; they never join the regulars' },
      X.el('input', { type: 'checkbox', id: 'battle-add-veterans', checked: S.addVeterans, onchange: event => { S.addVeterans = event.target.checked; } }), ' Add as veterans'),
    X.el('div', { class: 'battle-actions' },
      X.el('button', { type: 'button', class: 'ghost', id: 'battle-army-clear', disabled: entries.roster.length === 0, onclick: clearArmy }, 'Clear all army')),
    armyTextBox(entries),
    searchButtons(entries, hasEnemy),
    S.note ? X.el('p', { class: 'small', role: 'status' }, S.note) : null);
}

// The army as text to copy, keep and paste back, on this or another device.
function armyTextBox(entries) {
  const box = X.el('textarea', {
    id: 'battle-army-text', rows: Math.max(4, entries.roster.length + 1), spellcheck: 'false', 'aria-label': 'Your army as text',
    placeholder: '44 Ezomyte Soldier\n14 Hedge Knight', oninput: event => { S.armyDraft = event.target.value; },
  });
  box.value = S.armyDraft === null ? armyText(cardsForEngine(entries.roster)) : S.armyDraft;
  const copyButton = X.el('button', { type: 'button', class: 'ghost', id: 'battle-army-copy', onclick: () => copyArmy(box, copyButton) }, 'Copy');
  return X.el('details', { class: 'morefilters', open: S.armyTextOpen, ontoggle: event => { S.armyTextOpen = event.target.open; } },
    X.el('summary', {}, 'Save or load as text'),
    X.el('p', { class: 'muted small' }, 'This browser remembers your army. To keep a copy or use it on another device, copy this text and paste it there. Loading replaces the troops above.'),
    box,
    X.el('div', { class: 'battle-textbuttons' }, copyButton,
      X.el('button', { type: 'button', class: 'ghost', id: 'battle-army-load', onclick: () => loadArmy(entries, box.value) }, 'Load this text')));
}

async function copyArmy(box, button) {
  try {
    await navigator.clipboard.writeText(box.value);
    button.textContent = 'Copied';
  } catch {
    // Browsers refuse the clipboard on plain http or without permission; the player can still press Ctrl+C.
    box.focus();
    box.select();
    button.textContent = 'Press Ctrl+C';
  }
}

// Text with no troop in it changes nothing, so a wrong paste can't wipe the army.
function loadArmy(entries, text) {
  const { cards, unread } = readArmyText(text, S.troops);
  let note = 'Loaded ' + cards.length + (cards.length === 1 ? ' troop.' : ' troops.');
  if (cards.length === 0) {
    note = 'No troops found in that text, so nothing changed.';
  }
  if (unread.length > 0) {
    note += ' Not recognised: ' + unread.join(', ') + '.';
  }
  if (cards.length === 0) {
    saveEntries(entries, note);
    return;
  }
  S.armyDraft = null;
  const roster = cards.map(card => stackEntry(card.troop.id, Math.min(card.count, MOST_TROOPS_ON_A_CARD), card.isVeteran));
  saveEntries({ ...entries, roster }, note);
}

function searchButtons(entries, hasEnemy) {
  const poolOptions = POOLS.map(pool => X.el('option', { value: pool.id, selected: pool.id === entries.pool }, pool.label));
  const enemyPower = formationPower(cardsForEngine(entries.enemy));
  const mostPower = powerLimit(entries);
  const searchMine = () => {
    let note = 'The best layout found for your troops.';
    if (mostPower !== Infinity) {
      note = 'The best layout found for your troops with at most ' + numberText(mostPower) + ' Power. It can use only part of a stack.';
    }
    runSearch(entries, cardsForEngine(entries.roster), note);
  };
  const suggest = () => {
    let limitText = 'the enemy\'s';
    if (mostPower < enemyPower) {
      limitText = numberText(mostPower);
    }
    const powerToSpend = Math.min(enemyPower, mostPower);
    runSearch(entries, cardsForPower(poolTroops(entries.pool), powerToSpend, entries.columns, siegeIndexOf(entries)),
      'An army of at most ' + limitText + ' Power, an equal share on each card. You may not have these troops yet.');
  };
  const fillAllTitle = 'Uses a troop in every place while you have one to spare. Off, the search leaves a place empty when the estimate loses less Power that way.';
  return X.el('div', { class: 'battle-actions' },
    X.el('label', { title: fillAllTitle },
      X.el('input', {
        type: 'checkbox', id: 'battle-fill-all', checked: entries.fillAllPlaces,
        onchange: event => saveEntries({ ...entries, fillAllPlaces: event.target.checked }),
      }), ' Force fill all slots'),
    X.el('label', { title: 'Both searches keep the army\'s Power to this number or less, using part of a stack where needed. Empty: no maximum.' },
      'Set maximum army Power ',
      X.el('input', {
        type: 'number', id: 'battle-most-power', min: 1, step: 1, placeholder: 'none', value: entries.mostPower === null ? '' : entries.mostPower,
        onchange: event => saveEntries({ ...entries, mostPower: readMostPower(event.target) }),
      })),
    X.el('label', { title: 'Both searches keep the army\'s Power below the enemy\'s, using part of a stack where needed' },
      X.el('input', {
        type: 'checkbox', id: 'battle-below-enemy', checked: entries.belowEnemyPower,
        onchange: event => saveEntries({ ...entries, belowEnemyPower: event.target.checked }),
      }), ' Less army Power than enemy'),
    X.el('button', {
      type: 'button', class: 'ghost', id: 'battle-best', disabled: S.searching || !hasEnemy || entries.roster.length === 0, onclick: searchMine,
    }, S.searching ? 'Searching…' : 'Best layout of my troops'),
    X.el('label', {}, 'Choose from ', X.el('select', { id: 'battle-pool', onchange: event => saveEntries({ ...entries, pool: event.target.value }) }, poolOptions)),
    X.el('button', {
      type: 'button', class: 'ghost', id: 'battle-suggest', disabled: S.searching || !hasEnemy, onclick: suggest,
      title: 'Picks troops you may not have, with no more Power than the enemy',
    }, S.searching ? 'Searching…' : 'Suggest an army'));
}

// ---------- the verdicts ----------
function verdictPanel(battle) {
  if (!battle) {
    return null;
  }
  let headline;
  if (battle.won) {
    headline = 'This layout should win, losing about ' + numberText(battle.mine.powerLost) + ' of your ' + numberText(battle.mine.startPower) + ' Power.';
  } else {
    headline = 'This layout should lose without your help: about ' + numberText(battle.theirs.powerLeft)
      + ' of the enemy\'s ' + numberText(battle.theirs.startPower) + ' Power is left.';
  }
  return X.el('p', { class: 'battle-verdict ' + (battle.won ? 'good' : 'weak') }, headline,
    X.el('small', { class: 'muted' }, 'An estimate of the troops alone, best used to compare layouts: you aren\'t in it. The boss waits behind the gates and takes no part.'));
}

// ---------- whom the player attacks ----------
const SUPPORT_OF_TRAIT = {
  Invigorating: 'doubles the damage of the card in front of it',
  Inspiring: 'raises the damage of its row and column',
  Motivating: 'raises the damage of its row and column',
  'Spirit Guide': 'makes the card in front of it almost immune to physical damage',
  'Melee Fire Empowerment': 'gives its neighbours fire damage',
  'Melee Lightning Empowerment': 'gives its neighbours lightning damage',
  'Stupefying Swarms': 'dazes your ranged troops',
  'Noxious Poisons': 'dazes your melee troops',
};

function placeName(index, columns) {
  return 'row ' + ROW_NAMES[Math.floor(index / columns)] + ', place ' + ((index % columns) + 1);
}

function targetReasons(target, columns) {
  const troop = target.card.troop;
  const reasons = [];
  for (const [trait, text] of Object.entries(SUPPORT_OF_TRAIT)) {
    if (hasTrait(troop, trait)) {
      reasons.push(text);
    }
  }
  if (isRanged(troop)) {
    reasons.push('ranged, with little life for the damage it deals');
  }
  if (Math.floor(target.index / columns) === BACK_ROW) {
    reasons.push('your troops reach the back row last');
  }
  return reasons;
}

function targetEffect(target, battle) {
  if (target.turnsIntoWin) {
    return 'could turn this into a win';
  }
  if (battle.won) {
    return 'saves about ' + numberText(target.powerSaved) + ' of your Power';
  }
  return 'leaves about ' + numberText(target.enemyPowerCut) + ' less enemy Power';
}

function uncountedSupporters(entries, bestTarget) {
  const items = [];
  for (let index = 0; index < entries.enemy.length; index += 1) {
    const entry = entries.enemy[index];
    if (!entry || (bestTarget && index === bestTarget.index)) {
      continue;
    }
    const troop = S.troopById.get(entry.id);
    for (const [trait, text] of Object.entries(UNCOUNTED_SUPPORT)) {
      if (hasTrait(troop, trait)) {
        items.push(X.el('li', {}, X.el('b', {}, troop.name), ' (' + placeName(index, entries.columns) + '): ' + text + '. The game doesn\'t say how much, so the estimate can\'t count it.'));
      }
    }
  }
  return items;
}

function attackPanel(entries, battle, bestTarget) {
  if (!battle) {
    return null;
  }
  const items = [];
  if (bestTarget) {
    const reasons = targetReasons(bestTarget, entries.columns);
    items.push(X.el('li', {}, X.el('b', {}, bestTarget.card.troop.name), ' (' + placeName(bestTarget.index, entries.columns) + '): '
      + [targetEffect(bestTarget, battle), ...reasons].join('; ') + '.'));
  }
  items.push(...uncountedSupporters(entries, bestTarget));
  if (items.length === 0) {
    return null;
  }
  return X.el('div', { class: 'battle-attack' }, X.el('b', {}, 'Attack these yourself first'), X.el('ul', { class: 'battle-reasons' }, items));
}

// The card where the player's help counts most; null when no card makes a difference worth naming.
function bestPlayerTarget(entries) {
  const targets = playerTargets(cardsForEngine(entries.mine), cardsForEngine(entries.enemy), entries.columns);
  if (targets.length === 0 || targets[0].gain < SMALLEST_GAIN_NAMED) {
    return null;
  }
  return targets[0];
}

function uniqueTroops(entries) {
  const troops = new Set();
  for (const entry of entries) {
    if (entry) {
      troops.add(S.troopById.get(entry.id));
    }
  }
  return [...troops];
}

// Why a troop is good or weak against another, from the rules at work in either direction. The engine's
// reasons have the attacker as the subject; for the enemy's attacks "it" is the player's troop. Where the
// rules don't explain the verdict (they are even, or point the other way), the troops' figures do, so
// those come first.
function reasonText(comparison) {
  const reasons = comparison.dealt.reasons.slice();
  for (const reason of comparison.taken.reasons) {
    reasons.push('the enemy ' + reason);
  }
  const rulesFavour = comparison.dealt.factor - comparison.taken.factor;
  const isAhead = comparison.ratio >= 1;
  const rulesExplain = isAhead ? rulesFavour > 0 : rulesFavour < 0;
  if (rulesExplain) {
    return reasons.join('; ');
  }
  const figures = isAhead ? 'more life and damage for its Power' : 'less life and damage for its Power';
  if (reasons.length === 0) {
    return figures;
  }
  return figures + ', although: ' + reasons.join('; ');
}

function matchupList(troop, enemyTroops, verdict) {
  const items = [];
  for (const enemyTroop of enemyTroops) {
    const comparison = compareTroops(troop, enemyTroop);
    if (comparison.verdict === verdict) {
      items.push(X.el('li', {}, X.el('b', {}, enemyTroop.name), ': ' + reasonText(comparison)));
    }
  }
  if (items.length === 0) {
    return X.el('span', { class: 'muted' }, '–');
  }
  return X.el('ul', { class: 'battle-reasons' }, items);
}

function matchupTable(headings, rows) {
  return X.el('div', { class: 'scroll' }, X.el('table', { class: 'mini' },
    X.el('thead', {}, X.el('tr', {}, headings.map(heading => X.el('th', {}, heading)))),
    X.el('tbody', {}, rows)));
}

function myTroopsSection(entries, enemyTroops) {
  const myTroops = uniqueTroops([...entries.mine, ...entries.roster]);
  if (myTroops.length === 0) {
    return [];
  }
  const rows = [];
  for (const troop of myTroops) {
    rows.push(X.el('tr', {},
      X.el('td', { title: troopTooltip(troop) }, X.el('b', {}, troop.name)),
      X.el('td', { class: 'battle-good' }, matchupList(troop, enemyTroops, 'good')),
      X.el('td', { class: 'battle-weak' }, matchupList(troop, enemyTroops, 'weak'))));
  }
  return [
    X.el('h2', { class: 'craft-h' }, 'Your troops against these cards'),
    matchupTable(['Troop', 'Good against', 'Weak against'], rows),
  ];
}

// A back-row troop is picked for the damage it gets through, so only its own attacks are explained.
function backRowReason(comparison) {
  const reasons = comparison.dealt.reasons.join('; ');
  if (comparison.dealt.factor > 1) {
    return reasons;
  }
  if (reasons === '') {
    return 'high damage for its Power';
  }
  return 'high damage for its Power, although: ' + reasons;
}

function counterList(counters, describe) {
  const items = [];
  for (const { troop, comparison } of counters) {
    items.push(X.el('li', { title: troopTooltip(troop) }, X.el('b', {}, troop.name), ': ' + describe(comparison)));
  }
  return X.el('ul', { class: 'battle-reasons' }, items);
}

function countersSection(entries, enemyTroops) {
  const pool = poolTroops(entries.pool);
  const rows = [];
  for (const enemyTroop of enemyTroops) {
    const counters = bestCounters(enemyTroop, pool, COUNTERS_SHOWN);
    rows.push(X.el('tr', {},
      X.el('td', { title: troopTooltip(enemyTroop) }, X.el('b', {}, enemyTroop.name), X.el('br'),
        X.el('small', { class: 'muted' }, weaknessText(enemyTroop))),
      X.el('td', {}, counterList(counters.front, reasonText)),
      X.el('td', {}, counterList(counters.back, backRowReason))));
  }
  return [
    X.el('h2', { class: 'craft-h' }, 'What to bring'),
    matchupTable(['Against', 'In front', 'Behind'], rows),
  ];
}

function weaknessText(troop) {
  const parts = [troop.tags.join(', ')];
  if (troop.weakTo.length > 0) {
    parts.push('weak to ' + troop.weakTo.join(', '));
  }
  if (troop.resists.length > 0) {
    parts.push('resists ' + troop.resists.join(', '));
  }
  return parts.join('; ');
}

function troopTooltip(troop) {
  const lines = [
    troop.description,
    'Power ' + troop.power + ', life ' + numberText(troop.life) + ', damage ' + troop.damage + (isRanged(troop) ? ', ranged' : ', melee'),
    weaknessText(troop),
  ];
  for (const trait of troop.traits) {
    lines.push(trait + ': ' + S.traitTexts[trait]);
  }
  return lines.join('\n');
}

function numberText(value) {
  return Math.round(value).toLocaleString('en-US');
}

// ---------- notes ----------
function traitsLeftOut(entries) {
  const names = new Set();
  for (const troop of uniqueTroops([...entries.mine, ...entries.enemy])) {
    for (const trait of TRAITS_NOT_COUNTED) {
      if (hasTrait(troop, trait)) {
        names.add(trait);
      }
    }
  }
  return [...names];
}

function aboutTheEstimate(entries) {
  const leftOut = traitsLeftOut(entries);
  const notes = [
    X.el('li', {}, 'Tags, Power, life, damage, traits and weaknesses are the game\'s own (patch 1.0.0), read from ',
      X.el('a', { href: 'https://vaal.tools/mechanics/conquerors-of-wraeclast/' }, 'vaal.tools'), '. Battle troop lists: ',
      X.el('a', { href: 'https://ninthskygames.com/en/poe2/guides/conquerors-of-wraeclast-army-battles-guide' }, '9SKY'), '.'),
    X.el('li', {}, 'GGG doesn\'t publish attack speeds, ranges or how troops choose targets. The estimate gives every troop the same attack speed, sends it at the nearest card it can reach and lets the whole card fight at once, which flatters big swarms such as ghouls.'),
    X.el('li', {}, 'The outcome shown gives the enemy ' + ENEMY_TOUGHNESS_TEXT + ' life and damage than the game\'s figures, because real battles were won less easily than the plain estimate said. That size is a rough guess from a player\'s report. The layout search uses the plain figures.'),
    X.el('li', {}, 'Good and weak compare the two troops at equal Power: melee by life, damage and the rules between them; ranged by the rules alone. Daze is counted low, because its length isn\'t known.'),
  ];
  notes.push(X.el('li', {}, 'A stack counts ' + numberText(MOST_TROOPS_ON_A_CARD) + ' troops at most here. That is this tool\'s limit; whether the game has one isn\'t known. A larger number typed in is cut to it, and one in a screenshot is misread, so check such a card.'));
  if (leftOut.length > 0) {
    notes.push(X.el('li', {}, 'On this field but not counted, because the game gives no size: ' + leftOut.join(', ') + '.'));
  }
  return X.el('details', { class: 'morefilters' },
    X.el('summary', {}, 'How the estimate works'),
    X.el('ul', { class: 'steps muted small' }, notes));
}

function lede() {
  return X.el('p', { class: 'lede' },
    'Paste a screenshot of the mission window or copy the enemy\'s cards by hand, then see ', X.el('b', {}, 'which troops beat them'),
    ' and where to stand yours. Row I is the front. The number in brackets is a troop\'s Power. Hover a card on the field to see which troops strengthen or weaken each other.');
}

export function fieldBattlesPanel(helpers) {
  X = helpers;
  if (S.status === 'idle') {
    loadTroops();
  }
  if (S.status === 'failed') {
    return [lede(), X.el('p', { class: 'status err' }, S.error)];
  }
  if (S.status !== 'ready') {
    return [lede(), X.el('p', { class: 'muted' }, 'Loading the troops…')];
  }
  const entries = readEntries();
  const enemyTroops = uniqueTroops(entries.enemy);
  const hasEnemy = enemyTroops.length > 0;
  const hasMine = uniqueTroops(entries.mine).length > 0;
  let battle = null;
  if (hasEnemy && hasMine) {
    battle = expectedBattle(cardsForEngine(entries.mine), cardsForEngine(entries.enemy), entries.columns);
  }
  const bestTarget = battle ? bestPlayerTarget(entries) : null;
  const screenshotBox = screenshotPanel({
    el: X.el, store: X.store, rerender: X.rerender, isShown: X.isShown, troopById: S.troopById, troopSelect, countInput,
    hasRoster: entries.roster.length > 0, onUse: useScreenshot,
  });
  const parts = [lede(), screenshotBox, ...missionControls(entries), verdictPanel(battle), attackPanel(entries, battle, bestTarget)];
  parts.push(X.el('div', { class: 'battle-layout' }, field(entries, battle, bestTarget ? bestTarget.index : null), rosterPanel(entries, hasEnemy)));
  if (hasEnemy) {
    parts.push(...myTroopsSection(entries, enemyTroops));
    parts.push(...countersSection(entries, enemyTroops));
  }
  parts.push(aboutTheEstimate(entries));
  return parts;
}

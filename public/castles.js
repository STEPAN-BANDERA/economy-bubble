// Castle war tab (Path of Exile 2): the state of the Conquerors of Wraeclast war between the three
// factions, read from GGG's endgame castle API through the site's /api/castles proxy.
//
// GGG's answer is one list per league: every castle's index, its place on the Atlas (block_x,
// block_y), when it was last captured, which faction and account hold it, its relative strength
// (0 to 1), how many commanders are stationed there, the indices of the castles next to it, and its
// flags (Blood Moon, under attack). It is the war as it stands now, with no history, so the tab
// keeps the last answer it saw in this browser and shows what changed since then.

import {
  addReadings, drainRule, garrisonOutlook, targetsFor, atRiskFor, factionOptions,
  SOFT_STRENGTH, LONGEST_PROJECTION_HOURS, MIN_CASTLES_TO_FIT,
} from './castlewar.js';
import { isPrivate } from './model.js';
import { BLOODVIALS_POE2 } from './definitions.js';

let X; // helpers from app.js: el, store, table, rerender, isShown, league, exchange ({ economy, covers, switchTo })

const API = '/api/castles/';
// The league with the castle war, offered when the chosen league has none, and used until the League
// menu has loaded. Update this name when a new league starts.
const CURRENT_LEAGUE = 'Conquerors of Wraeclast';
const HARDCORE_PREFIX = 'HC ';
const SSF_PREFIX = 'SSF ';
// The three factions and the colours they get on the map. A faction GGG adds later still shows,
// in the fallback colour, rather than breaking the tab.
const FACTION_COLOURS = {
  Ezomyte: '#5fa8d8',
  Maraketh: '#e0b45a',
  Karui: '#e2604a',
};
const UNKNOWN_FACTION_COLOUR = '#a3967f';
// Flags GGG documents ("blood moon, currently under attack"). Their keys aren't documented and no
// castle had one set when this was written, so any other key is shown with its own name.
const FLAG_LABELS = {
  blood_moon: 'Blood Moon',
  bloodmoon: 'Blood Moon',
  under_attack: 'Under attack',
  attacked: 'Under attack',
};
// GGG caches the answer for five minutes, so refreshing sooner would show the same war.
const REFRESH_SECONDS = 300;
// A castle taken this recently gets a ring on the map: the front is moving there.
const RECENT_CAPTURE_HOURS = 6;
const HOUR_MILLISECONDS = 3600 * 1000;
// Map drawing: one Atlas block is this many SVG units. A castle's circle grows with the logarithm of
// its commanders: one castle can hold thousands while most hold a handful, and a linear or square
// root scale would leave everything but that one castle the same small dot.
const BLOCK_SIZE = 30;
const MAP_MARGIN = 26;
const SMALLEST_RADIUS = 8;
const LARGEST_RADIUS = 14;
const COLOUR_MODES = [
  { id: 'faction', label: 'Faction', title: 'Each castle in the colour of the faction holding it' },
  { id: 'strength', label: 'Strength', title: 'Brighter castles have a higher relative strength' },
  { id: 'age', label: 'Last captured', title: 'Brighter castles were captured more recently' },
];
const WAR_COLOUR_MODE = { id: 'war', label: 'Your war', title: 'Your faction\'s castles, and the enemy castles on your border, brighter the softer they are' };
// Each faction's own league items, matched by game id (Metadata/Items/Currency/Conquerors/EzomyteKey is
// "Sevira's First Signet", ConquerorsReforgeEzomyte "Bloodvial of Eldra", and so on). What drops them
// isn't documented yet; the tab shows their prices side by side so a player can see whose loot sells.
const FACTION_ITEMS = {
  Ezomyte: { signet: 'Sevira\'s First Signet', bloodvial: BLOODVIALS_POE2.eldra.name },
  Maraketh: { signet: 'Sevira\'s Second Signet', bloodvial: BLOODVIALS_POE2.rithva.name },
  Karui: { signet: 'Sevira\'s Third Signet', bloodvial: BLOODVIALS_POE2.komaki.name },
};
// Right-clicked on a castle, it raises a Bloodmoon that drains the garrison.
const MARK_OF_SILAS = 'Mark of Silas';
// The league's exchange items (the "Conquerors" category), grouped as the game groups them.
const WAR_ECONOMY_GROUPS = [
  { label: 'Siege', names: [MARK_OF_SILAS] },
  { label: 'Signets', names: ['Sevira\'s First Signet', 'Sevira\'s Second Signet', 'Sevira\'s Third Signet'] },
  { label: 'Bloodvials', names: Object.values(BLOODVIALS_POE2).map(bloodvial => bloodvial.name) },
  { label: 'Weapon reforging', names: ['Crimson Iron', 'Sanguine Iron', 'Sovereign Iron', 'Sanguar Resin'] },
  { label: 'Armour reforging', names: ['Scarlet Hide', 'Incurable Hide', 'Undying Hide', 'Sanguar Thread'] },
  { label: 'Jewellery reforging', names: ['Vermilion Gold', 'Auric Gold', 'Eternal Gold', 'Sanguar Oil', 'Raw Bloodstone'] },
];
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

const S = {
  byLeague: new Map(), // league name → { status, error, castles, lastUpdate, stale, fetchedAt, changes }
  baselines: new Map(), // league name → the snapshot this browser kept from its previous visit
  readings: new Map(), // league name → Map(castle index → strength readings of its current holder)
  selectedIndex: null,
  shownLeague: null, // the league selectedIndex belongs to
};

// ---------- loading ----------
// The League menu's choice. It is null until the menu has loaded for the first time.
function chosenLeague() {
  return X.league() || CURRENT_LEAGUE;
}

// SSF characters don't trade, so the League menu, which lists the exchange's leagues, never has their
// league. The tab offers it beside the chosen one. GGG puts "SSF" after "HC": "HC SSF Conquerors of Wraeclast".
function ssfLeagueOf(league) {
  if (league.startsWith(HARDCORE_PREFIX)) {
    return HARDCORE_PREFIX + SSF_PREFIX + league.slice(HARDCORE_PREFIX.length);
  }
  return SSF_PREFIX + league;
}

function showsSsf(league) {
  return !isPrivate(league) && X.store.get('castlesSsf', false);
}

function castleLeague() {
  const league = chosenLeague();
  if (showsSsf(league)) {
    return ssfLeagueOf(league);
  }
  return league;
}

function leagueState(league) {
  if (!S.byLeague.has(league)) {
    S.byLeague.set(league, { status: 'idle', error: null, hasNoCastles: false, castles: [], lastUpdate: null, stale: false, fetchedAt: 0, changes: null });
  }
  return S.byLeague.get(league);
}

function ensureLoaded(league) {
  const entry = leagueState(league);
  if (entry.status === 'loading') {
    return;
  }
  const ageSeconds = (Date.now() - entry.fetchedAt) / 1000;
  if (entry.status === 'ready' && ageSeconds < REFRESH_SECONDS) {
    return;
  }
  if (entry.status === 'failed' && ageSeconds < 30) {
    return;
  }
  loadLeague(league);
}

async function loadLeague(league) {
  const entry = leagueState(league);
  entry.status = 'loading';
  entry.hasNoCastles = false;
  try {
    const response = await fetch(API + encodeURIComponent(league));
    const body = await response.json();
    if (!response.ok) {
      // 401: a private league, which GGG keeps closed. 404: a league without a castle war.
      entry.hasNoCastles = response.status === 401 || response.status === 404;
      throw new Error(body.error || ('HTTP ' + response.status));
    }
    entry.castles = readCastles(body.data);
    entry.lastUpdate = body.meta?.last_update ? new Date(body.meta.last_update) : null;
    entry.stale = response.headers.get('X-Castles-Stale') === '1';
    entry.changes = changesSinceLastVisit(league, entry);
    recordReadings(league, entry);
    entry.status = 'ready';
    entry.error = null;
  } catch (error) {
    entry.status = 'failed';
    entry.error = 'Couldn\'t load the castles: ' + error.message + '.';
  }
  entry.fetchedAt = Date.now();
  if (X.isShown()) {
    X.rerender();
  }
  // Redraw when GGG's next copy is due: the redraw loads it if the tab is still open.
  setTimeout(() => {
    if (X.isShown()) {
      X.rerender();
    }
  }, (REFRESH_SECONDS + 5) * 1000);
}

// GGG's field names stay at the edge: the rest of the tab reads these.
function readCastles(rawCastles) {
  const castles = [];
  for (const raw of rawCastles || []) {
    const flagLabels = [];
    for (const [flagKey, flagValue] of Object.entries(raw.flags || {})) {
      if (flagValue) {
        flagLabels.push(FLAG_LABELS[flagKey] || flagKey.replace(/_/g, ' '));
      }
    }
    castles.push({
      index: raw.index,
      blockX: raw.block_x,
      blockY: raw.block_y,
      captured: raw.captured ? new Date(raw.captured) : null,
      faction: raw.faction || 'Unclaimed',
      account: raw.account || '',
      strength: typeof raw.relative_strength === 'number' ? raw.relative_strength : null,
      commanders: raw.commanders || 0,
      neighbourIndices: raw.adjacent_castle_indices || [],
      flags: flagLabels,
    });
  }
  return castles;
}

// ---------- since your last visit ----------
// The API has no history, so this browser keeps who held each castle at the last look, and the
// next visit lists the castles that changed hands since. The copy read when the page opened stays
// the baseline for the whole visit, so the refreshes every five minutes add to the list rather than
// replacing it. The snapshot stays in local storage only.
function changesSinceLastVisit(league, entry) {
  const storageKey = 'castlesSnapshot:' + league;
  if (!S.baselines.has(league)) {
    S.baselines.set(league, X.store.get(storageKey, null));
  }
  const baseline = S.baselines.get(league);
  // The strength and GGG's update time ride along, so the next visit can measure each castle's drain.
  const snapshot = { takenAt: Date.now(), updatedAt: entry.lastUpdate ? entry.lastUpdate.getTime() : null, holders: {} };
  for (const castle of entry.castles) {
    snapshot.holders[castle.index] = { faction: castle.faction, account: castle.account, strength: castle.strength };
  }
  X.store.set(storageKey, snapshot);
  if (!baseline) {
    return { since: null, captures: [] };
  }
  const captures = [];
  for (const castle of entry.castles) {
    const before = baseline.holders[castle.index];
    if (before && (before.faction !== castle.faction || before.account !== castle.account)) {
      captures.push({ castle, fromFaction: before.faction, fromAccount: before.account });
    }
  }
  return { since: new Date(baseline.takenAt), captures };
}

// Strength readings for the drain measurement: the previous visit's snapshot first (when it has
// strengths, so a visit an hour later can measure at once), then every copy loaded this visit.
function recordReadings(league, entry) {
  if (!entry.lastUpdate) {
    return;
  }
  if (!S.readings.has(league)) {
    const seriesByIndex = new Map();
    const baseline = S.baselines.get(league);
    if (baseline && baseline.updatedAt) {
      addReadings(seriesByIndex, castlesFromSnapshot(baseline), baseline.updatedAt);
    }
    S.readings.set(league, seriesByIndex);
  }
  addReadings(S.readings.get(league), entry.castles, entry.lastUpdate.getTime());
}

function castlesFromSnapshot(snapshot) {
  const castles = [];
  for (const [index, holder] of Object.entries(snapshot.holders)) {
    if (typeof holder.strength === 'number') {
      castles.push({ index: Number(index), faction: holder.faction, account: holder.account, strength: holder.strength });
    }
  }
  return castles;
}

function readingsOf(league) {
  return S.readings.get(league) || new Map();
}

// ---------- reading the war ----------
function castleByIndex(castles) {
  const lookup = new Map();
  for (const castle of castles) {
    lookup.set(castle.index, castle);
  }
  return lookup;
}

// A castle on the front borders at least one castle of another faction.
function enemyNeighboursOf(castle, lookup) {
  const enemies = [];
  for (const neighbourIndex of castle.neighbourIndices) {
    const neighbour = lookup.get(neighbourIndex);
    if (neighbour && neighbour.faction !== castle.faction) {
      enemies.push(neighbour);
    }
  }
  return enemies;
}

function missingIndices(castles, lookup) {
  const missing = new Set();
  for (const castle of castles) {
    for (const neighbourIndex of castle.neighbourIndices) {
      if (!lookup.has(neighbourIndex)) {
        missing.add(neighbourIndex);
      }
    }
  }
  return [...missing].sort((first, second) => first - second);
}

function factionSummaries(castles, lookup) {
  const byFaction = new Map();
  const now = Date.now();
  for (const castle of castles) {
    if (!byFaction.has(castle.faction)) {
      byFaction.set(castle.faction, {
        faction: castle.faction, castleCount: 0, commanders: 0, strengthTotal: 0, strengthCount: 0,
        frontCount: 0, recentCaptures: 0, holdingsByAccount: new Map(),
      });
    }
    const summary = byFaction.get(castle.faction);
    summary.castleCount += 1;
    summary.commanders += castle.commanders;
    if (castle.strength !== null) {
      summary.strengthTotal += castle.strength;
      summary.strengthCount += 1;
    }
    if (enemyNeighboursOf(castle, lookup).length > 0) {
      summary.frontCount += 1;
    }
    if (castle.captured && now - castle.captured.getTime() < 24 * HOUR_MILLISECONDS) {
      summary.recentCaptures += 1;
    }
    if (castle.account) {
      const held = summary.holdingsByAccount.get(castle.account) || 0;
      summary.holdingsByAccount.set(castle.account, held + 1);
    }
  }
  const summaries = [...byFaction.values()];
  for (const summary of summaries) {
    summary.averageStrength = summary.strengthCount > 0 ? summary.strengthTotal / summary.strengthCount : null;
    summary.topAccount = null;
    let topCount = 0;
    for (const [account, held] of summary.holdingsByAccount) {
      if (held > topCount) {
        topCount = held;
        summary.topAccount = account;
      }
    }
    summary.topAccountCount = topCount;
  }
  summaries.sort((first, second) => second.castleCount - first.castleCount);
  return summaries;
}

function accountRows(castles) {
  const byAccount = new Map();
  for (const castle of castles) {
    if (!castle.account) {
      continue;
    }
    if (!byAccount.has(castle.account)) {
      byAccount.set(castle.account, { account: castle.account, factions: new Set(), castleCount: 0, commanders: 0, newestCapture: null });
    }
    const row = byAccount.get(castle.account);
    row.factions.add(castle.faction);
    row.castleCount += 1;
    row.commanders += castle.commanders;
    if (castle.captured && (!row.newestCapture || castle.captured > row.newestCapture)) {
      row.newestCapture = castle.captured;
    }
  }
  return [...byAccount.values()];
}

// ---------- small formatting helpers ----------
function factionColour(faction) {
  return FACTION_COLOURS[faction] || UNKNOWN_FACTION_COLOUR;
}

function timeAgo(date) {
  if (!date) {
    return '–';
  }
  const minutes = Math.max(0, Math.round((Date.now() - date.getTime()) / 60000));
  if (minutes < 1) {
    return 'just now';
  }
  if (minutes < 60) {
    return minutes + ' min ago';
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 48) {
    return hours + ' h ago';
  }
  return Math.floor(hours / 24) + ' days ago';
}

// Commanders are whole numbers; the shared fmt is made for prices and would write 9 as "9.00".
function countText(count) {
  return Math.round(count).toLocaleString('en-US');
}

function percentText(fraction) {
  if (fraction === null || fraction === undefined) {
    return '–';
  }
  return Math.round(fraction * 100) + '%';
}

function factionLabel(faction) {
  return X.el('span', { class: 'castle-faction' },
    X.el('span', { class: 'castle-dot', style: 'background:' + factionColour(faction) }), faction);
}

function selectCastle(index) {
  S.selectedIndex = index;
  X.rerender();
}

// ---------- the parts of the tab ----------
function lede() {
  return X.el('p', { class: 'lede' },
    'The war of the Conquerors of Wraeclast as it stands: which faction holds each castle on the Atlas, who took it and when, how strong it is and how many commanders guard it. ',
    X.el('b', {}, 'Front'),
    ' castles border another faction\'s. Click a castle on the map or in the table for its neighbours. ',
    X.el('b', {}, 'Private leagues'),
    ' can\'t be shown: GGG\'s castle API only answers for public leagues and refuses private ones ("Unauthorized").');
}

function leagueButtons(league, entry) {
  const buttons = [];
  const chosen = chosenLeague();
  if (!isPrivate(chosen)) {
    const choices = [
      { label: chosen, isSsf: false, title: 'The league chosen in the League menu' },
      { label: 'SSF', isSsf: true, title: ssfLeagueOf(chosen) + ': SSF has no exchange, so it isn\'t in the League menu' },
    ];
    for (const choice of choices) {
      const isSelected = choice.isSsf === showsSsf(chosen);
      buttons.push(X.el('button', {
        class: 'seg' + (isSelected ? ' on' : ''),
        type: 'button',
        'aria-pressed': String(isSelected),
        title: choice.title,
        onclick: () => {
          X.store.set('castlesSsf', choice.isSsf);
          X.rerender();
        },
      }, choice.label));
    }
  }
  const refreshButton = X.el('button', {
    class: 'ghost',
    type: 'button',
    title: 'GGG refreshes the war every five minutes',
    disabled: entry.status === 'loading',
    onclick: () => {
      entry.fetchedAt = 0;
      loadLeague(league);
      X.rerender();
    },
  }, 'Refresh');
  const updated = [];
  if (entry.lastUpdate) {
    updated.push('GGG updated it ' + timeAgo(entry.lastUpdate));
  }
  if (entry.stale) {
    updated.push('GGG isn\'t answering, so this is an older copy');
  }
  return X.el('div', { class: 'segs' }, buttons, refreshButton,
    updated.length > 0 ? X.el('span', { class: entry.stale ? 'status err' : 'muted' }, updated.join('. ')) : null);
}

function factionCards(summaries, totalCastles) {
  const cards = [];
  for (const summary of summaries) {
    const share = totalCastles > 0 ? summary.castleCount / totalCastles : 0;
    const details = [
      X.el('small', {}, countText(summary.commanders) + ' commanders · strength ' + percentText(summary.averageStrength) + ' on average'),
      X.el('small', {}, summary.frontCount + ' on the front · ' + summary.recentCaptures + ' taken in the last day'),
    ];
    if (summary.topAccount) {
      details.push(X.el('small', {}, 'Most castles: ' + summary.topAccount + ' (' + summary.topAccountCount + ')'));
    }
    cards.push(X.el('div', { class: 'castle-card', style: '--faction:' + factionColour(summary.faction) },
      X.el('b', {}, summary.faction),
      X.el('span', { class: 'castle-count' }, String(summary.castleCount), X.el('small', {}, ' castles · ' + percentText(share))),
      details));
  }
  return X.el('div', { class: 'castle-cards' }, cards);
}

// The share of castles each faction holds, as one bar.
function shareBar(summaries, totalCastles) {
  const pieces = [];
  for (const summary of summaries) {
    const share = totalCastles > 0 ? summary.castleCount / totalCastles : 0;
    pieces.push(X.el('span', {
      style: 'flex:' + share + ';background:' + factionColour(summary.faction),
      title: summary.faction + ': ' + summary.castleCount + ' castles',
    }));
  }
  return X.el('div', { class: 'castle-share', role: 'img', 'aria-label': 'Share of castles by faction' }, pieces);
}

function colourModeButtons(colourMode, faction) {
  const buttons = [];
  const modes = faction ? [...COLOUR_MODES, WAR_COLOUR_MODE] : COLOUR_MODES;
  for (const mode of modes) {
    const isSelected = mode.id === colourMode;
    buttons.push(X.el('button', {
      class: 'seg' + (isSelected ? ' on' : ''),
      type: 'button',
      title: mode.title,
      'aria-pressed': String(isSelected),
      onclick: () => {
        X.store.set('castlesColour', mode.id);
        X.rerender();
      },
    }, mode.label));
  }
  return X.el('div', { class: 'segs small' }, X.el('span', { class: 'muted' }, 'Colour by'), buttons);
}

// ---------- the map ----------
function svgElement(tag, attributes, ...children) {
  const element = document.createElementNS(SVG_NAMESPACE, tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (value !== null && value !== undefined) {
      element.setAttribute(name, String(value));
    }
  }
  for (const child of children) {
    if (child !== null && child !== undefined) {
      element.append(child);
    }
  }
  return element;
}

// Where a castle's Atlas block lies on screen, in blocks from block 0, 0 (right and down). The game draws its grid turned
// by an eighth: block_x runs to the top right and block_y to the top left. All castles have a block_y of 0 or more, so
// the bottom right is empty: the ocean (a player's report, 2026-12-31).
function atlasPosition(castle) {
  return {
    right: (castle.blockX - castle.blockY) * Math.SQRT1_2,
    down: -(castle.blockX + castle.blockY) * Math.SQRT1_2,
  };
}

function mapBounds(castles) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const castle of castles) {
    const position = atlasPosition(castle);
    minX = Math.min(minX, position.right);
    maxX = Math.max(maxX, position.right);
    minY = Math.min(minY, position.down);
    maxY = Math.max(maxY, position.down);
  }
  return { minX, maxX, minY, maxY };
}

function castleRadius(castle, mostCommanders) {
  if (mostCommanders <= 0) {
    return SMALLEST_RADIUS;
  }
  const scale = Math.log1p(castle.commanders) / Math.log1p(mostCommanders);
  return SMALLEST_RADIUS + (LARGEST_RADIUS - SMALLEST_RADIUS) * scale;
}

// How bright a castle is drawn in the strength, age and war modes, from about 0.1 to 1.
function castleBrightness(castle, colourMode, oldestCapture, newestCapture, war) {
  if (colourMode === 'war' && war) {
    if (castle.faction === war.faction) {
      return 0.9;
    }
    if (war.targetIndices.has(castle.index)) {
      return 0.3 + 0.7 * (1 - (castle.strength || 0));
    }
    return 0.1;
  }
  if (colourMode === 'strength') {
    return 0.15 + 0.85 * (castle.strength || 0);
  }
  if (colourMode === 'age') {
    if (!castle.captured || newestCapture <= oldestCapture) {
      return 1;
    }
    const position = (castle.captured.getTime() - oldestCapture) / (newestCapture - oldestCapture);
    return 0.15 + 0.85 * position;
  }
  return 1;
}

function captureRange(castles) {
  let oldest = Infinity;
  let newest = -Infinity;
  for (const castle of castles) {
    if (castle.captured) {
      oldest = Math.min(oldest, castle.captured.getTime());
      newest = Math.max(newest, castle.captured.getTime());
    }
  }
  return { oldest, newest };
}

function castleMap(castles, lookup, colourMode, war) {
  const bounds = mapBounds(castles);
  const width = (bounds.maxX - bounds.minX) * BLOCK_SIZE + MAP_MARGIN * 2;
  const height = (bounds.maxY - bounds.minY) * BLOCK_SIZE + MAP_MARGIN * 2;
  const pointOf = castle => {
    const position = atlasPosition(castle);
    return {
      x: MAP_MARGIN + (position.right - bounds.minX) * BLOCK_SIZE,
      y: MAP_MARGIN + (position.down - bounds.minY) * BLOCK_SIZE,
    };
  };
  let mostCommanders = 0;
  for (const castle of castles) {
    mostCommanders = Math.max(mostCommanders, castle.commanders);
  }
  const range = captureRange(castles);
  const now = Date.now();

  const links = svgElement('g', { class: 'castle-links' });
  for (const castle of castles) {
    for (const neighbourIndex of castle.neighbourIndices) {
      // Each link is listed by both of its castles; draw it once.
      if (neighbourIndex < castle.index) {
        continue;
      }
      const neighbour = lookup.get(neighbourIndex);
      if (!neighbour) {
        continue;
      }
      const from = pointOf(castle);
      const to = pointOf(neighbour);
      const isFront = neighbour.faction !== castle.faction;
      const touchesSelected = castle.index === S.selectedIndex || neighbour.index === S.selectedIndex;
      let linkClass = isFront ? 'front' : 'inner';
      if (touchesSelected) {
        linkClass += ' picked';
      }
      links.append(svgElement('line', {
        x1: from.x, y1: from.y, x2: to.x, y2: to.y, class: linkClass,
        stroke: isFront ? null : factionColour(castle.faction),
      }));
    }
  }

  const nodes = svgElement('g', { class: 'castle-nodes' });
  for (const castle of castles) {
    const point = pointOf(castle);
    const radius = castleRadius(castle, mostCommanders);
    const brightness = castleBrightness(castle, colourMode, range.oldest, range.newest, war);
    const isRecent = castle.captured && now - castle.captured.getTime() < RECENT_CAPTURE_HOURS * HOUR_MILLISECONDS;
    const node = svgElement('g', {
      class: 'castle-node' + (castle.index === S.selectedIndex ? ' picked' : ''),
      transform: 'translate(' + point.x + ' ' + point.y + ')',
      tabindex: 0,
      role: 'button',
      'aria-label': 'Castle ' + castle.index + ', ' + castle.faction + ', held by ' + (castle.account || 'nobody'),
    });
    node.addEventListener('click', () => selectCastle(castle.index));
    node.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        selectCastle(castle.index);
      }
    });
    node.append(svgElement('title', {}, castleTooltip(castle)));
    if (isRecent) {
      node.append(svgElement('circle', { r: radius + 4, class: 'recent' }));
    }
    node.append(svgElement('circle', {
      r: radius, class: 'body',
      fill: factionColour(castle.faction), 'fill-opacity': brightness.toFixed(2),
    }));
    if (castle.flags.length > 0) {
      node.append(svgElement('text', { class: 'flag', x: radius - 1, y: -radius + 3 }, '!'));
    }
    node.append(svgElement('text', { class: 'label', y: 3.5 }, String(castle.index)));
    nodes.append(node);
  }

  const svg = svgElement('svg', {
    class: 'castle-map', viewBox: '0 0 ' + width + ' ' + height, role: 'group', 'aria-label': 'Map of the castles',
  }, links, nodes);
  return svg;
}

function castleTooltip(castle) {
  const lines = [
    'Castle ' + castle.index + ' · ' + castle.faction,
    'Held by ' + (castle.account || 'nobody') + ', captured ' + timeAgo(castle.captured),
    'Strength ' + percentText(castle.strength) + ' · ' + countText(castle.commanders) + ' commanders',
  ];
  if (castle.flags.length > 0) {
    lines.push(castle.flags.join(', '));
  }
  return lines.join('\n');
}

function mapLegend(summaries) {
  const items = [];
  for (const summary of summaries) {
    items.push(factionLabel(summary.faction));
  }
  items.push(X.el('span', {}, X.el('span', { class: 'castle-legend-front' }), 'front line'));
  items.push(X.el('span', {}, X.el('span', { class: 'castle-legend-ring' }), 'taken in the last ' + RECENT_CAPTURE_HOURS + ' h'));
  items.push(X.el('span', { class: 'muted' }, 'bigger = more commanders · ! = flagged'));
  return X.el('div', { class: 'castle-legend' }, items);
}

// ---------- the selected castle ----------
function castleDetails(castle, lookup, outlook) {
  if (!castle) {
    return X.el('aside', { class: 'castle-detail muted' }, 'Click a castle to see who holds it and what borders it.');
  }
  const neighbourButtons = [];
  for (const neighbourIndex of castle.neighbourIndices) {
    const neighbour = lookup.get(neighbourIndex);
    if (!neighbour) {
      neighbourButtons.push(X.el('li', { class: 'muted' }, '#' + neighbourIndex + ' (not in GGG\'s list)'));
      continue;
    }
    const isEnemy = neighbour.faction !== castle.faction;
    neighbourButtons.push(X.el('li', {},
      X.el('button', { class: 'linklike', type: 'button', onclick: () => selectCastle(neighbour.index) }, '#' + neighbour.index),
      ' ', factionLabel(neighbour.faction),
      X.el('span', { class: 'muted' }, ' · ' + percentText(neighbour.strength) + ' · ' + countText(neighbour.commanders) + ' cmd'),
      isEnemy ? X.el('span', { class: 'badge warn' }, 'enemy') : null));
  }
  const enemyCount = enemyNeighboursOf(castle, lookup).length;
  const facts = X.el('dl', { class: 'castle-facts' },
    X.el('dt', {}, 'Faction'), X.el('dd', {}, factionLabel(castle.faction)),
    X.el('dt', {}, 'Held by'), X.el('dd', {}, castle.account || '–'),
    X.el('dt', {}, 'Captured'), X.el('dd', { title: castle.captured ? castle.captured.toLocaleString() : '' }, timeAgo(castle.captured)),
    X.el('dt', {}, 'Garrison'), X.el('dd', {}, percentText(castle.strength)),
    X.el('dt', {}, 'Draining'), X.el('dd', {}, drainCell(outlook)),
    X.el('dt', {}, 'Empty in'), X.el('dd', {}, emptyInCell(castle, outlook)),
    X.el('dt', {}, 'Commanders'), X.el('dd', {}, countText(castle.commanders)),
    X.el('dt', {}, 'Atlas block'), X.el('dd', {}, castle.blockX + ', ' + castle.blockY),
    X.el('dt', {}, 'Flags'), X.el('dd', {}, castle.flags.length > 0 ? castle.flags.join(', ') : 'none'));
  return X.el('aside', { class: 'castle-detail' },
    X.el('h3', {}, 'Castle #' + castle.index,
      enemyCount > 0 ? X.el('span', { class: 'badge warn' }, 'front · ' + enemyCount + ' enemy') : null),
    facts,
    X.el('h4', {}, 'Neighbours'),
    X.el('ul', { class: 'castle-neighbours' }, neighbourButtons),
    X.el('button', { class: 'linklike', type: 'button', onclick: () => selectCastle(null) }, 'Clear'));
}

// ---------- changes, accounts and the castle table ----------
// Folded away when the reader closes it. Open or closed is remembered, so neither a refresh nor the next visit opens it again.
function changesSection(title, content) {
  const section = X.el('details', { class: 'morefilters', open: X.store.get('castlesChangesOpen', true) },
    X.el('summary', {}, title),
    content);
  section.addEventListener('toggle', () => {
    X.store.set('castlesChangesOpen', section.open);
  });
  return section;
}

function changesPanel(changes) {
  if (!changes || !changes.since) {
    return changesSection('Updates since you last looked',
      X.el('p', { class: 'muted' }, 'Next time you open this tab, it lists the castles that changed hands since now.'));
  }
  const captureCount = changes.captures.length;
  const title = 'Updates since you last looked (' + timeAgo(changes.since) + '): '
    + captureCount + (captureCount === 1 ? ' castle' : ' castles') + ' changed hands';
  if (captureCount === 0) {
    return changesSection(title, X.el('p', { class: 'muted' }, 'No castle has changed hands.'));
  }
  const items = [];
  const sorted = changes.captures.slice().sort((first, second) => (second.castle.captured || 0) - (first.castle.captured || 0));
  for (const change of sorted) {
    items.push(X.el('li', {},
      X.el('button', { class: 'linklike', type: 'button', onclick: () => selectCastle(change.castle.index) }, '#' + change.castle.index),
      ' ', factionLabel(change.fromFaction), ' → ', factionLabel(change.castle.faction),
      X.el('span', { class: 'muted' }, ' · ' + (change.castle.account || 'nobody') + ', ' + timeAgo(change.castle.captured))));
  }
  return changesSection(title, X.el('ul', { class: 'castle-changes' }, items));
}

function accountsTable(castles) {
  const rows = accountRows(castles);
  const sortKey = X.store.get('castlesAccountSort', ['castleCount', 'desc']);
  const columns = [
    { key: 'account', label: 'Account', cls: 'l', sort: row => row.account.toLowerCase(), cell: row => row.account },
    { key: 'faction', label: 'Faction', cls: 'l', sort: row => [...row.factions].join(), cell: row => [...row.factions].map(factionLabel) },
    { key: 'castleCount', label: 'Castles', sort: row => row.castleCount, cell: row => String(row.castleCount) },
    { key: 'commanders', label: 'Commanders', sort: row => row.commanders, cell: row => countText(row.commanders) },
    { key: 'newest', label: 'Last capture', sort: row => row.newestCapture ? row.newestCapture.getTime() : null, cell: row => timeAgo(row.newestCapture) },
  ];
  return X.table(columns, rows, sortKey, newSortKey => {
    X.store.set('castlesAccountSort', newSortKey);
    X.rerender();
  });
}

function castlesTable(castles, lookup) {
  const search = X.store.get('castlesSearch', '').trim().toLowerCase();
  const rows = [];
  for (const castle of castles) {
    const matches = search === ''
      || castle.account.toLowerCase().includes(search)
      || castle.faction.toLowerCase().includes(search)
      || String(castle.index) === search;
    if (matches) {
      rows.push({ castle, enemyCount: enemyNeighboursOf(castle, lookup).length });
    }
  }
  const sortKey = X.store.get('castlesSort', ['captured', 'desc']);
  const columns = [
    { key: 'index', label: '#', cls: 'l', sort: row => row.castle.index, cell: row => String(row.castle.index) },
    { key: 'faction', label: 'Faction', cls: 'l', sort: row => row.castle.faction, cell: row => factionLabel(row.castle.faction) },
    { key: 'account', label: 'Held by', cls: 'l', sort: row => row.castle.account.toLowerCase(), cell: row => row.castle.account || '–' },
    { key: 'captured', label: 'Captured', sort: row => row.castle.captured ? row.castle.captured.getTime() : null, cell: row => timeAgo(row.castle.captured) },
    { key: 'strength', label: 'Strength', title: 'GGG\'s relative strength, from 0 to 100%', sort: row => row.castle.strength, cell: row => percentText(row.castle.strength) },
    { key: 'commanders', label: 'Commanders', sort: row => row.castle.commanders, cell: row => countText(row.castle.commanders) },
    { key: 'neighbours', label: 'Neighbours', sort: row => row.castle.neighbourIndices.length, cell: row => String(row.castle.neighbourIndices.length) },
    { key: 'enemies', label: 'Enemy', title: 'Neighbours held by another faction: the castle is on the front', sort: row => row.enemyCount, cell: row => row.enemyCount > 0 ? String(row.enemyCount) : '–' },
    { key: 'flags', label: 'Flags', cls: 'l', sort: row => row.castle.flags.join(), cell: row => row.castle.flags.join(', ') },
  ];
  const searchInput = X.el('input', { type: 'search', placeholder: 'Account, faction or #', value: X.store.get('castlesSearch', ''), 'aria-label': 'Search castles' });
  searchInput.addEventListener('input', () => {
    X.store.set('castlesSearch', searchInput.value);
    X.rerender();
  });
  const parts = [X.el('div', { class: 'filters' }, X.el('label', {}, 'Search', searchInput), X.el('span', { class: 'muted' }, rows.length + ' of ' + castles.length + ' castles'))];
  if (rows.length === 0) {
    parts.push(X.el('p', { class: 'empty' }, 'No castle matches the search.'));
    return parts;
  }
  parts.push(X.table(columns, rows, sortKey, newSortKey => {
    X.store.set('castlesSort', newSortKey);
    X.rerender();
  }, row => {
    selectCastle(row.castle.index);
    document.querySelector('.castle-map')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }));
  return parts;
}

// ---------- the war room: which side, where to attack, what to hold ----------
function selectedFaction(summaries) {
  const saved = X.store.get('castlesFaction', '');
  for (const summary of summaries) {
    if (summary.faction === saved) {
      return saved;
    }
  }
  return '';
}

function factionButtons(summaries, faction) {
  const buttons = [X.el('span', { class: 'muted' }, 'I fight for')];
  const choices = [{ id: '', label: 'Nobody yet' }];
  for (const summary of summaries) {
    choices.push({ id: summary.faction, label: summary.faction });
  }
  for (const choice of choices) {
    const isSelected = choice.id === faction;
    buttons.push(X.el('button', {
      class: 'seg' + (isSelected ? ' on' : ''),
      type: 'button',
      'aria-pressed': String(isSelected),
      onclick: () => {
        X.store.set('castlesFaction', choice.id);
        if (choice.id && X.store.get('castlesColour', 'faction') === 'faction') {
          X.store.set('castlesColour', 'war');
        }
        X.rerender();
      },
    }, choice.id ? factionLabel(choice.id) : choice.label));
  }
  return X.el('div', { class: 'segs' }, buttons);
}

function exchangeCovers(league) {
  return Boolean(X.exchange && X.exchange.covers(league));
}

function exaltedText(value) {
  if (value === null || value === undefined || !isFinite(value)) {
    return '–';
  }
  if (value >= 100) {
    return Math.round(value).toLocaleString('en-US') + ' ex';
  }
  if (value >= 10) {
    return value.toFixed(1) + ' ex';
  }
  return value.toFixed(2) + ' ex';
}

function itemPrice(league, name) {
  if (!exchangeCovers(league)) {
    return null;
  }
  return X.exchange.economy.price(name);
}

function hoursText(hours) {
  if (hours < 1) {
    return Math.max(1, Math.round(hours * 60)) + ' min';
  }
  if (hours < 10) {
    return hours.toFixed(1) + ' h';
  }
  if (hours < 48) {
    return Math.round(hours) + ' h';
  }
  return Math.round(hours / 24) + ' days';
}

function drainCell(outlook) {
  const percentPerHour = outlook.drainPerHour * 100;
  let text;
  if (Math.abs(percentPerHour) < 0.05) {
    text = 'steady';
  } else if (percentPerHour > 0) {
    text = '−' + percentPerHour.toFixed(1) + '%/h';
  } else {
    text = '+' + (-percentPerHour).toFixed(1) + '%/h';
  }
  const parts = [text];
  if (outlook.source === 'estimated') {
    parts.push(X.el('span', { class: 'badge', title: 'Not measured on this castle yet: predicted from its enemy neighbours' }, 'est'));
  }
  return parts;
}

function emptyInCell(castle, outlook) {
  if (castle.strength !== null && castle.strength <= 0) {
    return X.el('b', { class: 'castle-empty' }, 'empty now');
  }
  if (outlook.hoursToEmpty === null) {
    return '–';
  }
  if (outlook.hoursToEmpty > LONGEST_PROJECTION_HOURS) {
    return X.el('span', { class: 'muted' }, 'not soon');
  }
  return '~' + hoursText(outlook.hoursToEmpty);
}

function castleButton(castle) {
  return X.el('button', {
    class: 'linklike', type: 'button',
    onclick: event => {
      event.stopPropagation();
      selectCastle(castle.index);
      document.querySelector('.castle-map')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    },
  }, '#' + castle.index);
}

function flagsCell(castle) {
  if (castle.flags.length === 0) {
    return '';
  }
  return X.el('span', { class: 'badge warn' }, castle.flags.join(', '));
}

function factionChoice(options, league) {
  const covered = exchangeCovers(league);
  const rows = [];
  for (const option of options) {
    const items = FACTION_ITEMS[option.faction];
    rows.push(X.el('tr', {},
      X.el('td', { class: 'l' }, factionLabel(option.faction)),
      X.el('td', {}, String(option.castleCount)),
      X.el('td', {}, String(option.softTargets), X.el('span', { class: 'muted' }, ' of ' + option.borderTargets)),
      X.el('td', {}, String(option.softAtRisk)),
      X.el('td', {}, String(option.capturedLastDay)),
      covered ? X.el('td', {}, items ? exaltedText(itemPrice(league, items.signet)) : '–') : null,
      covered ? X.el('td', {}, items ? exaltedText(itemPrice(league, items.bloodvial)) : '–') : null));
  }
  const head = X.el('tr', {},
    X.el('th', { class: 'l' }, 'Faction'),
    X.el('th', { title: 'The guides agree: the more castles a faction holds, the harder its sieges. Fewer is easier.' }, 'Castles'),
    X.el('th', { title: 'Enemy castles on its border with under ' + Math.round(SOFT_STRENGTH * 100) + '% garrison left, of all enemy castles on its border' }, 'Soft targets'),
    X.el('th', { title: 'Its own castles on the border with under ' + Math.round(SOFT_STRENGTH * 100) + '% garrison left' }, 'About to fall'),
    X.el('th', {}, 'Taken in 24 h'),
    covered ? X.el('th', { title: 'This faction\'s signet on the exchange' }, 'Signet') : null,
    covered ? X.el('th', { title: 'This faction\'s bloodvial on the exchange' }, 'Bloodvial') : null);
  const best = options[0];
  const verdict = X.el('p', { class: 'castle-verdict' },
    'Easiest to grow with now: ', factionLabel(best.faction), '. It holds the fewest castles (' + best.castleCount + '), so its sieges are the easiest, and ',
    best.softTargets === 1 ? '1 enemy castle on its border is' : best.softTargets + ' enemy castles on its border are',
    ' nearly empty.');
  return [verdict, X.el('div', { class: 'scroll' }, X.el('table', { class: 'mini castle-choice' }, X.el('thead', {}, head), X.el('tbody', {}, rows)))];
}

function targetsTable(targets, league) {
  const rows = [];
  let rank = 0;
  for (const target of targets) {
    rank += 1;
    rows.push({ ...target, rank });
  }
  const sortKey = X.store.get('castlesTargetSort', ['rank', 'asc']);
  const columns = [
    { key: 'rank', label: 'Rank', title: 'Softest first: least garrison, then soonest empty, then most of your castles around it', sort: row => row.rank, cell: row => String(row.rank) },
    { key: 'index', label: 'Castle', cls: 'l', sort: row => row.castle.index, cell: row => castleButton(row.castle) },
    { key: 'faction', label: 'Held by', cls: 'l', sort: row => row.castle.faction, cell: row => [factionLabel(row.castle.faction), X.el('small', { class: 'muted' }, ' ' + (row.castle.account || ''))] },
    { key: 'strength', label: 'Garrison', title: 'GGG\'s relative strength: how much of its garrison is left', sort: row => row.castle.strength, cell: row => percentText(row.castle.strength) },
    { key: 'drain', label: 'Draining', sort: row => row.outlook.drainPerHour, cell: row => drainCell(row.outlook) },
    { key: 'empty', label: 'Empty in', title: 'At the current drain. The border moves, so treat it as a guide', sort: row => row.outlook.hoursToEmpty, cell: row => emptyInCell(row.castle, row.outlook) },
    { key: 'ours', label: 'Your castles next to it', title: 'Each of them drains it, and they make it easier to hold once taken', sort: row => row.ourNeighbours, cell: row => String(row.ourNeighbours) },
    { key: 'commanders', label: 'Commanders', sort: row => row.castle.commanders, cell: row => countText(row.castle.commanders) },
    { key: 'flags', label: 'Flags', cls: 'l', sort: row => row.castle.flags.join(), cell: row => flagsCell(row.castle) },
  ];
  const mark = itemPrice(league, MARK_OF_SILAS);
  const intro = X.el('p', { class: 'muted' },
    targets.length + ' enemy castles touch your border. A Bloodmoon (', X.el('b', {}, MARK_OF_SILAS),
    mark ? ', ' + exaltedText(mark) + ' on the exchange' : '',
    ') drains a garrison faster: spend it on a castle that is already low, so it falls before the defenders react.');
  if (targets.length === 0) {
    return [intro];
  }
  return [intro, X.table(columns, rows, sortKey, newSortKey => {
    X.store.set('castlesTargetSort', newSortKey);
    X.rerender();
  })];
}

function atRiskTable(rows) {
  const sortKey = X.store.get('castlesRiskSort', ['strength', 'asc']);
  const columns = [
    { key: 'index', label: 'Castle', cls: 'l', sort: row => row.castle.index, cell: row => castleButton(row.castle) },
    { key: 'account', label: 'Held by', cls: 'l', sort: row => row.castle.account.toLowerCase(), cell: row => row.castle.account || '–' },
    { key: 'strength', label: 'Garrison', sort: row => row.castle.strength, cell: row => percentText(row.castle.strength) },
    { key: 'drain', label: 'Draining', sort: row => row.outlook.drainPerHour, cell: row => drainCell(row.outlook) },
    { key: 'empty', label: 'Empty in', sort: row => row.outlook.hoursToEmpty, cell: row => emptyInCell(row.castle, row.outlook) },
    { key: 'enemies', label: 'Enemy neighbours', sort: row => row.enemyNeighbours, cell: row => String(row.enemyNeighbours) },
    { key: 'flags', label: 'Flags', cls: 'l', sort: row => row.castle.flags.join(), cell: row => flagsCell(row.castle) },
  ];
  const intro = X.el('p', { class: 'muted' },
    'Your faction\'s castles on the border, emptiest first. Losing one costs its holder the rarity bonus and resets its Hunting Grounds.');
  if (rows.length === 0) {
    return [X.el('p', { class: 'muted' }, 'None of your faction\'s castles touch an enemy.')];
  }
  return [intro, X.table(columns, rows, sortKey, newSortKey => {
    X.store.set('castlesRiskSort', newSortKey);
    X.rerender();
  })];
}

function warRoom(castles, lookup, league, summaries, colourMode) {
  const readings = readingsOf(league);
  const rule = drainRule(castles, lookup, readings);
  const faction = selectedFaction(summaries);
  const options = factionOptions(castles, lookup, readings, rule, Date.now());
  const parts = [X.el('h2', { class: 'craft-h' }, 'War room')];
  parts.push(factionButtons(summaries, faction));
  parts.push(...factionChoice(options, league));
  parts.push(drainSummary(rule));
  if (faction) {
    const targets = targetsFor(faction, castles, lookup, readings, rule);
    parts.push(X.el('h3', { class: 'castle-h3' }, 'Where to attack'));
    parts.push(...targetsTable(targets, league));
    parts.push(X.el('h3', { class: 'castle-h3' }, 'What to hold'));
    parts.push(...atRiskTable(atRiskFor(faction, castles, lookup, readings, rule)));
  }
  return parts;
}

function drainSummary(rule) {
  const perEnemy = (rule.perEnemy * 100).toFixed(1) + '%';
  const recovery = (rule.recovery * 100).toFixed(1) + '%';
  let where;
  if (rule.fitted) {
    where = ' (fitted to ' + rule.castlesMeasured + ' castles measured in this browser)';
  } else {
    where = ' (measured on GGG\'s data in December 2026; the tab fits it again once it has measured ' + MIN_CASTLES_TO_FIT + ' castles itself)';
  }
  return X.el('p', { class: 'muted small' },
    'A border garrison loses ', X.el('b', {}, perEnemy + ' an hour for each enemy neighbour'), ' and recovers ',
    X.el('b', {}, recovery + ' an hour'), ' by itself' + where + '. "Empty in" follows from that; a castle\'s own measurement replaces it after two of GGG\'s updates (and includes a Bloodmoon).');
}

// ---------- the war economy ----------
function warEconomy(league) {
  const parts = [X.el('h2', { class: 'craft-h' }, 'War economy')];
  if (!exchangeCovers(league)) {
    let reason = 'They show here once the exchange data of ' + league + ' has loaded.';
    if (showsSsf(chosenLeague())) {
      reason = 'SSF has no exchange, so there are no prices in ' + league + '.';
    }
    parts.push(X.el('p', { class: 'muted' },
      'The league\'s own items (Mark of Silas, the signets, bloodvials and reforging materials) are priced from PoE 2\'s exchange. ' + reason));
    return parts;
  }
  const economy = X.exchange.economy;
  const rows = [];
  for (const group of WAR_ECONOMY_GROUPS) {
    rows.push(X.el('tr', { class: 'castle-group' }, X.el('th', { class: 'l', colspan: 3, scope: 'colgroup' }, group.label)));
    for (const name of group.names) {
      const volume = economy.volume(name);
      rows.push(X.el('tr', {},
        X.el('td', { class: 'l' }, name, factionOfItem(name) ? X.el('span', { class: 'muted' }, ' · ', factionLabel(factionOfItem(name))) : null),
        X.el('td', {}, exaltedText(economy.price(name))),
        X.el('td', {}, volume ? countText(volume.perHour) : '–')));
    }
  }
  const head = X.el('tr', {}, X.el('th', { class: 'l' }, 'Item'), X.el('th', {}, 'Price'),
    X.el('th', { title: 'Units traded per hour on the exchange, over every market the item is in' }, 'Traded / h'));
  parts.push(X.el('p', { class: 'muted' },
    'From the exchange in ' + league + ' (' + (economy.window() === 'day' ? 'a day of trades' : 'the last hour') + '). Each faction has its own signet and bloodvial: their prices show whose loot sells best.'));
  parts.push(X.el('div', { class: 'scroll' }, X.el('table', { class: 'mini' }, X.el('thead', {}, head), X.el('tbody', {}, rows))));
  return parts;
}

function factionOfItem(name) {
  for (const [faction, items] of Object.entries(FACTION_ITEMS)) {
    if (items.signet === name || items.bloodvial === name) {
      return faction;
    }
  }
  return null;
}

function aboutTheData(missing) {
  const notes = [
    X.el('li', {}, 'From GGG\'s public endgame castle API (', X.el('code', {}, 'web.poecdn.com/api/endgame-castles'), '), which GGG refreshes every five minutes. It shows the war as it stands, with no history.'),
    X.el('li', {}, '"Updates since you last looked" compares with the last copy this browser saw; it stays in your browser\'s storage.'),
    X.el('li', {}, 'The map places castles by their Atlas block, turned the way the Atlas is in game: the ocean is at the bottom right. The API doesn\'t say which way is up; this follows a player\'s report.'),
  ];
  if (missing.length > 0) {
    notes.push(X.el('li', {}, 'Castles listed as neighbours but missing from GGG\'s list: ' + missing.map(index => '#' + index).join(', ') + '.'));
  }
  return X.el('details', { class: 'morefilters' },
    X.el('summary', {}, 'About this data'),
    X.el('ul', { class: 'steps muted small' }, notes));
}

function targetIndicesOf(faction, castles, lookup) {
  const indices = new Set();
  for (const castle of castles) {
    if (castle.faction === faction) {
      continue;
    }
    for (const neighbourIndex of castle.neighbourIndices) {
      if (lookup.get(neighbourIndex)?.faction === faction) {
        indices.add(castle.index);
        break;
      }
    }
  }
  return indices;
}

function currentLeagueButton() {
  return X.el('button', { class: 'ghost', type: 'button', onclick: () => X.exchange.switchTo(CURRENT_LEAGUE) }, 'Show ' + CURRENT_LEAGUE);
}

export function castlesPanel(helpers) {
  X = helpers;
  const league = castleLeague();
  if (S.shownLeague !== league) {
    S.shownLeague = league;
    S.selectedIndex = null;
  }
  const entry = leagueState(league);
  ensureLoaded(league);
  const parts = [lede(), leagueButtons(league, entry)];
  if (entry.status === 'failed' && entry.castles.length === 0) {
    const offersCurrentLeague = entry.hasNoCastles && chosenLeague() !== CURRENT_LEAGUE;
    parts.push(X.el('p', { class: 'status err' }, entry.error, ' ', offersCurrentLeague ? currentLeagueButton() : null));
    return parts;
  }
  if (entry.castles.length === 0) {
    if (entry.status === 'ready') {
      parts.push(X.el('p', { class: 'empty' }, 'GGG lists no castles in ' + league + ' yet.'));
    } else {
      parts.push(X.el('p', { class: 'muted' }, 'Loading the castles of ' + league + '…'));
    }
    return parts;
  }
  if (entry.status === 'failed') {
    parts.push(X.el('p', { class: 'status err' }, entry.error + ' Showing the last copy.'));
  }
  const castles = entry.castles;
  const lookup = castleByIndex(castles);
  const summaries = factionSummaries(castles, lookup);
  const faction = selectedFaction(summaries);
  let colourMode = X.store.get('castlesColour', 'faction');
  if (colourMode === 'war' && !faction) {
    colourMode = 'faction';
  }
  const selected = S.selectedIndex === null ? null : lookup.get(S.selectedIndex) || null;
  const war = faction ? { faction, targetIndices: targetIndicesOf(faction, castles, lookup) } : null;
  let selectedOutlook = null;
  if (selected) {
    const readings = readingsOf(league);
    selectedOutlook = garrisonOutlook(selected, lookup, readings, drainRule(castles, lookup, readings));
  }

  parts.push(shareBar(summaries, castles.length));
  parts.push(factionCards(summaries, castles.length));
  parts.push(changesPanel(entry.changes));
  parts.push(...warRoom(castles, lookup, league, summaries, colourMode));
  parts.push(X.el('h2', { class: 'craft-h' }, 'The Atlas'));
  parts.push(colourModeButtons(colourMode, faction));
  parts.push(X.el('div', { class: 'castle-layout' },
    X.el('div', { class: 'castle-mapwrap' }, castleMap(castles, lookup, colourMode, war), mapLegend(summaries)),
    castleDetails(selected, lookup, selectedOutlook)));
  parts.push(X.el('h2', { class: 'craft-h' }, 'Who holds the most'));
  parts.push(accountsTable(castles));
  parts.push(X.el('h2', { class: 'craft-h' }, 'Every castle'));
  parts.push(...castlesTable(castles, lookup));
  parts.push(...warEconomy(league));
  parts.push(aboutTheData(missingIndices(castles, lookup)));
  return parts;
}

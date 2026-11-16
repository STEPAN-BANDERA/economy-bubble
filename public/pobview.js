// The Build maker's "Path of Building" view: paste a PoB code and see the build laid out the way Path of Building
// shows it: the character's gear on a body in the middle (as the game's inventory places it), the item read on the
// side, the stats PoB calculated on the right, and the passive tree and gem groups below.
//
// The code is read by public/pobimport.js; what this view shares with PoE 2's is in public/poblayout.js; the tree is drawn by public/buildtreeview.js on our tree data
// (tree-poe1.json, whose node ids are GGG's, as PoB's are). The stats shown are the ones PoB saved in the code; beside
// them stands our own DPS for the main skill in numbers, stage by stage, worked out by our engine from the pieces it
// can read (public/pobdps.js). Below, "Changes to try" lists the changes one step away that raise it (a support, a
// unique, an aura, a flask, an ascendancy notable); each can be applied, the damage is worked out again, and the
// changed build can be taken back to Path of Building as a code. Nothing of the pasted build enters our data or
// scores (docs/build-maker.md).
import { SLOT_WORDS } from './definitions.js';
import { readPathOfBuildingCode } from './pobimport.js';
import {
  codeInput, withTreeJewelSlots, buildHeader, characterBody, tileRow, labelledTiles, selectedItemPanel, savedStatSections, formatStat, gemsPanel,
} from './poblayout.js';
import { prepareTree } from './buildtree.js';
import { treeView } from './buildtreeview.js';
import { describeEffect, manaShareNote } from './buildgen.js';
import { fetchBuildFile } from './builddata.js';
import { itemPictureOf } from './buildicons.js';
import { sharedIndex } from './buildideas.js';
import { ourCalculationOf, damageChangesOf, changesToShow } from './pobdps.js';
import { pathOfBuildingCode } from './pobexport.js';

const STORE_KEY = 'pobCode';

const P = {
  code: '',
  status: 'empty', // empty -> reading -> ready | failed
  error: '',
  build: null,
  selectedSlot: null,
  restored: false,
  tree: { status: 'idle', prepared: null }, // idle -> loading -> ready | failed
  // Our engine's calculation of the pasted build (ourCalculationOf), for the code it was made for.
  ours: { status: 'idle', result: null, code: '' }, // idle -> working -> ready | failed
  // The changed version of the pasted build: the changes applied in order, the build and its damage after them
  // (null: the build as pasted), the changes found for it, and its Path of Building code once asked for.
  edits: freshEdits(),
};

// Changes that cost more effective HP than this share are hidden unless "Keep defences" is unticked.
const KEPT_EHP_SHARE = -0.05;

function freshEdits() {
  return {
    applied: [], build: null, damage: null, index: null,
    search: { status: 'idle', changes: [], done: 0, total: 0, runId: 0 }, // idle -> working -> ready | failed
    keepDefences: true,
    export: { status: 'idle', code: '', leftOut: [] }, // idle -> working -> ready | failed
  };
}

// ---------- reading ----------
async function readCode(X, code) {
  P.code = code;
  P.status = 'reading';
  P.error = '';
  X.rerender();
  try {
    const read = await readPathOfBuildingCode(code);
    if (read.game === 'poe2') {
      throw new Error('this is a Path of Exile 2 build: paste it in Build maker (PoE 2)');
    }
    P.build = withTreeJewelSlots(read);
    P.status = 'ready';
    P.selectedSlot = null;
    X.store.set(STORE_KEY, code);
    calculateOurs(X, read, code);
  } catch (error) {
    P.build = null;
    P.status = 'failed';
    P.error = error.message;
  }
  X.rerender();
}

// Our DPS for the build as read (before the view adds its jewel slots), once the mechanics and the tree are loaded.
// A newer paste replaces it; an older calculation that finishes late is dropped.
function calculateOurs(X, read, code) {
  P.ours = { status: 'working', result: null, code };
  P.edits = freshEdits();
  sharedIndex(X)
    .then(index => {
      if (P.ours.code !== code) {
        return;
      }
      P.ours = { status: 'ready', result: ourCalculationOf(read, index), code };
      P.edits.index = index;
      X.rerender();
    })
    .catch(error => {
      if (P.ours.code !== code) {
        return;
      }
      P.ours = { status: 'failed', result: null, code, error: error.message };
      X.rerender();
    });
}

function clearCode(X) {
  P.code = '';
  P.build = null;
  P.status = 'empty';
  P.error = '';
  P.selectedSlot = null;
  P.ours = { status: 'idle', result: null, code: '' };
  P.edits = freshEdits();
  X.store.set(STORE_KEY, '');
  X.rerender();
}

// The tree data, loaded the first time a build is shown.
function loadTreeOnce(X) {
  if (P.tree.status !== 'idle') {
    return;
  }
  P.tree.status = 'loading';
  fetchBuildFile('tree-poe1.json')
    .then(data => {
      P.tree.prepared = prepareTree(data);
      P.tree.status = 'ready';
      X.rerender();
    })
    .catch(() => {
      P.tree.status = 'failed';
      X.rerender();
    });
}

// ---------- the view ----------
export function pathOfBuildingView(X) {
  if (!P.restored) {
    P.restored = true;
    const saved = X.store.get(STORE_KEY, '');
    if (saved) {
      readCode(X, saved);
    }
  }
  const nodes = [codeInput(X, P, code => readCode(X, code), () => clearCode(X))];
  if (P.status === 'reading') {
    nodes.push(X.el('p', { class: 'muted' }, 'Reading the build…'));
  } else if (P.status === 'failed') {
    nodes.push(X.el('p', { class: 'empty' }, 'Couldn\'t read it: ' + P.error + '.'));
  } else if (P.status === 'ready') {
    loadTreeOnce(X);
    nodes.push(buildHeader(X, P.build), buildLayout(X, P.build));
  } else {
    nodes.push(X.el('p', { class: 'muted' },
      'In Path of Building: Import/Export Build, then "Generate" and "Copy", and paste the code here. The build is read in your browser; nothing is sent anywhere.'));
  }
  return nodes;
}

// Flasks and jewels: those in the tree's sockets and those in items' abyssal sockets.
const FLASK_SLOTS = ['Flask 1', 'Flask 2', 'Flask 3', 'Flask 4', 'Flask 5'];

function jewelSlots(build) {
  const slots = [];
  for (const { name } of build.slots) {
    if (/Abyssal Socket/.test(name)) {
      slots.push({ slot: name, label: 'Abyss jewel' });
    } else if (name.startsWith('Jewel ')) {
      slots.push({ slot: name, label: 'Jewel' });
    }
  }
  return slots;
}

function layoutView(X, build) {
  return {
    build, selectedSlot: P.selectedSlot,
    select: slotName => {
      P.selectedSlot = slotName;
      X.rerender();
    },
    pictureOf: item => itemPictureOf(X, [item.rarity === 'UNIQUE' || item.rarity === 'RELIC' ? item.name : null, item.base]),
    gemPictureOf: gem => itemPictureOf(X, [gem.support && !/ Support$/.test(gem.name) ? gem.name + ' Support' : gem.name, gem.name]),
  };
}

function buildLayout(X, build) {
  const view = layoutView(X, build);
  const flasks = FLASK_SLOTS.map(slot => ({ slot, label: 'Flask' }));
  return X.el('div', { class: 'pob-layout' },
    X.el('section', { class: 'pob-gear-column', 'aria-label': 'Gear' }, characterBody(X, view), tileRow(X, view, flasks, 'pob-flasks'), labelledTiles(X, view, 'Jewels', jewelSlots(build))),
    X.el('section', { class: 'pob-item-column', 'aria-label': 'Selected item' }, selectedItemPanel(X, view)),
    X.el('section', { class: 'pob-stats-column', 'aria-label': 'Stats' }, statsPanel(X, build)),
    X.el('section', { class: 'pob-changes-column', 'aria-label': 'Changes to try' }, changesPanel(X)),
    X.el('section', { class: 'pob-tree-column', 'aria-label': 'Passive tree' }, treePanel(X, build)),
    X.el('section', { class: 'pob-gems-column', 'aria-label': 'Gems' }, gemsPanel(X, view)));
}

// ---------- the stats ----------
function statsPanel(X, build) {
  const ours = ourCalculationSection(X);
  if (build.stats.length === 0) {
    return X.el('div', { class: 'pob-stats' }, ours, X.el('p', { class: 'muted small' },
      'This code carries no calculated stats: Path of Building saves them when it saves a build, and codes made by other tools (ours included) leave them out. Open it in Path of Building to see them.'));
  }
  const sections = [ours];
  sections.push(...savedStatSections(X, build));
  return X.el('div', { class: 'pob-stats' }, ...sections,
    X.el('p', { class: 'muted small' }, 'As Path of Building calculated them when the code was made.'));
}

// Our engine's DPS for the main skill, in numbers and stage by stage (damageOf in public/buildgen.js), for the build as
// pasted or as changed below; what it couldn't read is listed under it.
function ourCalculationSection(X) {
  const rows = [];
  if (P.ours.status === 'working') {
    rows.push(X.el('p', { class: 'muted small' }, 'Working out our DPS…'));
  } else if (P.ours.status === 'failed') {
    rows.push(X.el('p', { class: 'empty' }, 'Our calculation didn\'t load: ' + P.ours.error + '.'));
  } else if (P.ours.status === 'ready') {
    rows.push(...ourCalculationRows(X, P.ours.result));
  }
  if (rows.length === 0) {
    return null;
  }
  return X.el('div', { class: 'pob-stat-section pob-ours' }, X.el('h4', {}, 'Our calculation'), rows);
}

function ourCalculationRows(X, result) {
  const rows = [];
  const damage = P.edits.damage || result.damage;
  if (damage && damage.totalDps !== null) {
    rows.push(...damageRows(X, damage, result.read.skill));
  } else if (damage && damage.reason) {
    rows.push(X.el('p', { class: 'muted small' }, 'No DPS in numbers for ' + result.read.skill + ': ' + damage.reason + '.'));
  } else {
    rows.push(X.el('p', { class: 'muted small' }, 'We couldn\'t work out a DPS for this build.'));
  }
  if (result.leftOut.length > 0) {
    rows.push(X.el('details', { class: 'pob-ours-left-out small' },
      X.el('summary', {}, 'Left out (' + result.leftOut.length + ')'),
      X.el('ul', {}, ...result.leftOut.map(entry => X.el('li', {}, entry)))));
  }
  return rows;
}

// The total, then each stage the damage goes through with what it multiplies by and the running figure, then the
// sheet figure (before the enemy) that Path of Building and poe.ninja show.
function damageRows(X, damage, skillName) {
  const rows = [];
  rows.push(X.el('div', { class: 'pob-stat pob-total' },
    X.el('span', { class: 'pob-stat-label' }, P.edits.applied.length > 0 ? 'Our DPS (changed)' : 'Our DPS'),
    X.el('span', { class: 'pob-stat-value' }, formatStat(damage.totalDps, 'number'))));
  if (damage.ailmentDps > 0) {
    rows.push(statRow(X, 'of which the hits', damage.hitDps));
    rows.push(statRow(X, 'of which ' + damage.ailment, damage.ailmentDps));
  }
  rows.push(statRow(X, 'Before the enemy (sheet)', damage.sheetDps));
  const manaNote = manaShareNote(damage.upkeepShare);
  if (manaNote !== null) {
    rows.push(X.el('p', { class: 'small pob-sustain-warning' }, manaNote));
  }
  if (damage.averageHit) {
    rows.push(statRow(X, 'Average hit', damage.averageHit));
  }
  const stages = [];
  for (const stage of damage.stages) {
    const factor = stage.factor === null ? (stage.added ? '+' : '') : '×' + formatFactor(stage.factor);
    stages.push(X.el('tr', { title: stage.note },
      X.el('td', {}, stage.label, stage.note ? X.el('div', { class: 'muted small' }, stage.note) : null),
      X.el('td', { class: 'pob-damage-factor' }, factor),
      X.el('td', { class: 'pob-damage-value' }, formatStat(stage.value, 'number'))));
  }
  rows.push(X.el('details', { class: 'pob-damage-stages small' },
    X.el('summary', {}, 'How it adds up'),
    X.el('table', {}, X.el('tbody', {}, ...stages))));
  rows.push(X.el('p', { class: 'muted small' },
    'Our engine\'s damage for ' + skillName + ' against ' + damage.enemy.name + ', Path of Building\'s default enemy (' + damage.enemy.elemental + '% elemental, '
    + damage.enemy.chaos + '% chaos resistance), from the pieces it could read. Path of Building counts more than we do, so the two differ.'));
  return rows;
}

function statRow(X, label, value) {
  return X.el('div', { class: 'pob-stat' },
    X.el('span', { class: 'pob-stat-label' }, label),
    X.el('span', { class: 'pob-stat-value' }, formatStat(value, 'number')));
}

function formatFactor(factor) {
  if (factor >= 100) {
    return Math.round(factor).toLocaleString();
  }
  return factor.toLocaleString(undefined, { maximumFractionDigits: factor >= 10 ? 1 : 2 });
}

// ---------- changes to try ----------
function changesPanel(X) {
  if (P.ours.status !== 'ready' || !P.ours.result || !P.ours.result.build || !P.edits.index) {
    return null;
  }
  const damage = P.edits.damage || P.ours.result.damage;
  if (!damage || damage.totalDps === null) {
    return null;
  }
  const nodes = [X.el('h4', {}, 'Changes to try')];
  nodes.push(appliedChanges(X));
  nodes.push(searchControls(X));
  nodes.push(changeList(X));
  nodes.push(exportControls(X));
  return X.el('div', { class: 'pob-changes' }, ...nodes);
}

function currentBuild() {
  return P.edits.build || P.ours.result.build;
}

function currentDamage() {
  return P.edits.damage || P.ours.result.damage;
}

function appliedChanges(X) {
  if (P.edits.applied.length === 0) {
    return X.el('p', { class: 'muted small' },
      'Every change one step from this build that our engine reads (a support swapped, a unique in place of a rare, an aura or curse, a flask, an ascendancy notable), tried one at a time against the damage above. Apply one and the rest are tried again on the changed build.');
  }
  const pastedDps = P.ours.result.damage.totalDps;
  const gain = currentDamage().totalDps / pastedDps - 1;
  return X.el('div', { class: 'pob-applied' },
    X.el('p', { class: 'small' }, 'Applied, in order (' + percentText(gain) + ' DPS against the pasted build):'),
    X.el('ol', { class: 'small' }, ...P.edits.applied.map(change => X.el('li', {}, changeText(change)))),
    X.el('div', { class: 'pob-input-buttons' },
      X.el('button', { type: 'button', class: 'ghost', onclick: () => undoLastChange(X) }, 'Undo the last'),
      X.el('button', { type: 'button', class: 'ghost', onclick: () => undoAllChanges(X) }, 'Back to the pasted build')));
}

function searchControls(X) {
  const search = P.edits.search;
  const keep = X.el('label', { class: 'check small' },
    X.el('input', { type: 'checkbox', checked: P.edits.keepDefences, onchange: event => {
      P.edits.keepDefences = event.target.checked;
      X.rerender();
    } }),
    ' Keep defences (effective HP within ' + Math.round(-KEPT_EHP_SHARE * 100) + '%)');
  if (search.status === 'working') {
    const share = search.total > 0 ? Math.round(search.done / search.total * 100) : 0;
    return X.el('div', { class: 'pob-search' }, X.el('p', { class: 'muted small' }, 'Trying changes… ' + share + '%'), keep);
  }
  const label = search.status === 'ready' ? 'Try again' : 'Find changes that raise DPS';
  return X.el('div', { class: 'pob-search' },
    X.el('button', { type: 'button', onclick: () => findChanges(X) }, label), keep);
}

function changeList(X) {
  const search = P.edits.search;
  if (search.status === 'failed') {
    return X.el('p', { class: 'empty' }, 'Trying the changes failed: ' + search.error + '.');
  }
  if (search.status !== 'ready') {
    return null;
  }
  const options = P.edits.keepDefences ? { leastEhpChange: KEPT_EHP_SHARE } : {};
  const shown = changesToShow(search.changes, options);
  if (shown.length === 0) {
    return X.el('p', { class: 'muted small' }, P.edits.keepDefences
      ? 'No change we can read raises the DPS by 1% or more without costing defences. Untick "Keep defences" to see those that do.'
      : 'No change we can read raises the DPS by 1% or more.');
  }
  const rows = shown.map(change => X.el('tr', {},
    X.el('td', { class: 'muted' }, FIELD_NAMES[change.field] || change.field),
    X.el('td', {}, changeText(change)),
    X.el('td', { class: 'pob-change-gain' }, percentText(change.gain)),
    X.el('td', { class: change.ehpChange < -0.005 ? 'pob-change-cost' : 'muted' }, percentText(change.ehpChange) + ' EHP'),
    X.el('td', { class: 'pob-damage-value' }, formatStat(change.damage.totalDps, 'number')),
    X.el('td', {}, X.el('button', { type: 'button', class: 'ghost', onclick: () => applyChange(X, change) }, 'Apply'))));
  return X.el('table', { class: 'pob-change-list small' },
    X.el('thead', {}, X.el('tr', {}, X.el('th', {}, 'Kind'), X.el('th', {}, 'Change'), X.el('th', {}, 'DPS'),
      X.el('th', {}, 'Defence'), X.el('th', {}, 'New DPS'), X.el('th', {}, ''))),
    X.el('tbody', {}, ...rows));
}

const FIELD_NAMES = { supports: 'Support', uniques: 'Unique', buffs: 'Aura, curse', flasks: 'Flask', notables: 'Ascendancy' };

function changeText(change) {
  if (change.field === 'uniques') {
    if (change.removed) {
      return 'Wear ' + change.added + ' in place of ' + change.removed;
    }
    return 'Wear ' + change.added + uniquePlaceText(change.slot);
  }
  if (change.field === 'supports') {
    return change.removed ? 'Swap ' + change.removed + ' for ' + change.added : 'Link ' + change.added;
  }
  if (change.field === 'notables') {
    return change.removed ? 'Take ' + change.added + ' in place of ' + change.removed : 'Take ' + change.added;
  }
  return change.removed ? 'Swap ' + change.removed + ' for ' + change.added : 'Add ' + change.added;
}

// Where an added unique goes: in place of the rare in a gear slot (the slot's word, public/definitions.js), or in a
// jewel socket or flask slot of its own.
function uniquePlaceText(slot) {
  if (SLOT_WORDS[slot]) {
    return ' (in place of your ' + SLOT_WORDS[slot].toLowerCase() + ')';
  }
  if (slot === 'jewel') {
    return ' (in a jewel socket)';
  }
  if (slot === 'flask') {
    return ' (in a flask slot)';
  }
  return '';
}

function percentText(share) {
  const percent = Math.round(share * 1000) / 10;
  return (percent >= 0 ? '+' : '') + percent + '%';
}

// Tries every change on the current build, a batch at a time; a newer search or a new paste drops this one.
function findChanges(X) {
  const edits = P.edits;
  const runId = edits.search.runId + 1;
  edits.search = { status: 'working', changes: [], done: 0, total: 0, runId };
  edits.export = { status: 'idle', code: '', leftOut: [] };
  X.rerender();
  const isCancelled = () => P.edits !== edits || edits.search.runId !== runId;
  // The page is drawn again at each tenth of the way, not at every batch: the tree view is costly to redraw.
  let shownTenths = -1;
  const onProgress = (done, total) => {
    edits.search.done = done;
    edits.search.total = total;
    const tenths = total > 0 ? Math.floor(done / total * 10) : 0;
    if (tenths !== shownTenths) {
      shownTenths = tenths;
      X.rerender();
    }
  };
  damageChangesOf(currentBuild(), edits.index, { onProgress, isCancelled })
    .then(found => {
      if (found === null || isCancelled()) {
        return;
      }
      edits.search = { status: 'ready', changes: found.changes, done: 0, total: 0, runId };
      X.rerender();
    })
    .catch(error => {
      if (isCancelled()) {
        return;
      }
      edits.search = { status: 'failed', changes: [], error: error.message, runId };
      X.rerender();
    });
}

// The change becomes the build; the changes are tried again on it.
function applyChange(X, change) {
  P.edits.applied.push({ field: change.field, removed: change.removed, added: change.added, slot: change.slot,
    build: change.build, damage: change.damage });
  P.edits.build = change.build;
  P.edits.damage = change.damage;
  findChanges(X);
}

function undoLastChange(X) {
  P.edits.applied.pop();
  const last = P.edits.applied[P.edits.applied.length - 1];
  P.edits.build = last ? last.build : null;
  P.edits.damage = last ? last.damage : null;
  findChanges(X);
}

function undoAllChanges(X) {
  P.edits.applied = [];
  P.edits.build = null;
  P.edits.damage = null;
  findChanges(X);
}

// The current build (changed or not) as a Path of Building code (public/pobexport.js): our reading of it, so what we
// couldn't read stays out, and rare items carry the lines we matched.
function exportControls(X) {
  const exported = P.edits.export;
  if (exported.status === 'working') {
    return X.el('p', { class: 'muted small' }, 'Writing the code…');
  }
  if (exported.status === 'failed') {
    return X.el('p', { class: 'empty' }, 'Couldn\'t write the code: ' + exported.error + '.');
  }
  if (exported.status === 'ready') {
    return X.el('div', { class: 'pob-export' },
      X.el('textarea', { class: 'pob-code', readonly: '', rows: 3, 'aria-label': 'Path of Building code of this version',
        onclick: event => event.target.select() }, exported.code),
      X.el('p', { class: 'muted small' }, 'Our reading of the build with the changes above: in Path of Building, Import/Export Build, paste it under "Import from code". What we couldn\'t read (listed under Our calculation) isn\'t in it, and rare items carry the lines we matched. Level and flasks are the character\'s own.'
        + (exported.leftOut.length > 0 ? ' Also left out: ' + exported.leftOut.join('; ') + '.' : '')));
  }
  const label = P.edits.applied.length > 0 ? 'Path of Building code with these changes' : 'Path of Building code of our reading';
  return X.el('div', { class: 'pob-input-buttons' },
    X.el('button', { type: 'button', class: 'ghost', onclick: () => exportCurrent(X) }, label));
}

function exportCurrent(X) {
  const edits = P.edits;
  edits.export = { status: 'working', code: '', leftOut: [] };
  X.rerender();
  pathOfBuildingCode(currentBuild(), edits.index)
    .then(written => {
      if (P.edits !== edits) {
        return;
      }
      edits.export = { status: 'ready', code: written.code, leftOut: written.leftOut };
      X.rerender();
    })
    .catch(error => {
      if (P.edits !== edits) {
        return;
      }
      edits.export = { status: 'failed', code: '', leftOut: [], error: error.message };
      X.rerender();
    });
}

// ---------- the tree ----------
// Path of Building numbers a large cluster jewel's passives from 65536 (its cluster node ids); our tree has none.
const CLUSTER_NODE_IDS_FROM = 0x10000;

function treePanel(X, build) {
  if (!build.tree) {
    return X.el('p', { class: 'muted' }, 'The code has no passive tree.');
  }
  if (P.tree.status === 'failed') {
    return X.el('p', { class: 'empty' }, 'The tree data didn\'t load.');
  }
  if (P.tree.status !== 'ready') {
    return X.el('p', { class: 'muted' }, 'Loading the passive tree…');
  }
  const tree = P.tree.prepared;
  const pob = tree.pob || { nodes: {}, clusterSockets: {} };
  const clusterInnerSockets = new Set(Object.values(pob.clusterSockets || {}).flatMap(socket => Object.values(socket.inner || {})));
  const drawn = [];
  const ascendancyCounts = new Map(); // name -> how many of its nodes are taken
  let clusterPassives = 0;
  let notDrawn = 0;
  for (const id of build.tree.nodes) {
    if (tree.nodes.has(id)) {
      drawn.push(id);
    } else if (pob.nodes && pob.nodes[id]) {
      const [, name, , isStart] = pob.nodes[id];
      if (!isStart && name) {
        ascendancyCounts.set(name, (ascendancyCounts.get(name) || 0) + 1);
      }
    } else if (Number(id) >= CLUSTER_NODE_IDS_FROM || clusterInnerSockets.has(id)) {
      clusterPassives += 1;
    } else if (!tree.masteries.some(mastery => mastery.id === id)) {
      notDrawn += 1;
    }
  }
  const masteries = [];
  for (const chosen of build.tree.masteries) {
    const mastery = tree.masteries.find(entry => entry.id === chosen.id);
    const option = mastery ? mastery.options.find(entry => entry.id === chosen.optionId) : null;
    if (option) {
      masteries.push({ id: chosen.id, text: option.text });
    }
  }
  const jewels = [];
  for (const socket of build.tree.sockets) {
    const item = build.items.get(socket.itemId);
    if (item && tree.nodes.has(socket.nodeId)) {
      jewels.push({ socket: socket.nodeId, name: item.name, kind: 'rare' });
    }
  }
  const points = drawn.filter(id => tree.nodes.get(id).kind !== 'start').length;
  const planned = { nodes: drawn, masteries, jewels, points };
  const notes = [];
  if (ascendancyCounts.size > 0) {
    // Small ascendancy passives are named by their stats ("Projectile Damage, Attack Speed"), so the names are kept
    // apart with dots, and a name taken twice says so.
    const names = [...ascendancyCounts].map(([name, count]) => (count > 1 ? name + ' ×' + count : name));
    notes.push(X.el('div', { class: 'small' }, X.el('span', { class: 'muted' }, 'Ascendancy: '), names.join(' · ')));
  }
  if (clusterPassives > 0) {
    notes.push(X.el('div', { class: 'muted small' }, clusterPassives + ' cluster jewel passive' + (clusterPassives === 1 ? '' : 's') + ' taken (not drawn).'));
  }
  if (notDrawn > 0) {
    const otherPatch = pob.treeVersion && build.tree.treeVersion && pob.treeVersion !== build.tree.treeVersion;
    notes.push(X.el('div', { class: 'muted small' }, notDrawn + ' allocated node' + (notDrawn === 1 ? '' : 's') + ' not on our tree'
      + (otherPatch ? ' (the code\'s tree is ' + versionText(build.tree.treeVersion) + ', ours ' + versionText(pob.treeVersion) + ')' : '') + '.'));
  }
  return X.el('div', { class: 'pob-tree' },
    treeView(X, tree, planned, 'pob|' + build.tree.nodes.length + '|' + build.tree.nodes.slice(0, 4).join(','), describeEffect),
    ...notes);
}

function versionText(treeVersion) {
  return treeVersion ? treeVersion.replace('_', '.') : 'unknown';
}

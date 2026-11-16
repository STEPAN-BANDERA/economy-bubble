// The Build maker (PoE 2)'s "Path of Building" view: a pasted code, or one of our own plans, laid out as a character: gear, the item
// read beside it, stats, both passive trees and the gems. PoE 1's view (public/pobview.js) looks the same; what they share is in
// public/poblayout.js, and one reader (public/pobimport.js) serves both games.
//
//   pathOfBuilding2View(X, tools) -> [elements]
//   openPlanInView(X, xml, index, plan): shows a plan of ours; plan is remembered beside its code, so its own figures stand in the stats
//
// tools: { index (the engine's), describeEffect, wikiLink(name), planStats(plan, the figures before a change or null), planSkill({ skill, ascendancy }) }, from public/build2maker.js.
// A pasted build shows our engine's figures (public/pob2dps.js) above the ones Path of Building saved in the code, and the changes that would
// raise its damage (public/pob2changes.js). Nothing of a pasted build is sent anywhere or enters our data or scores.
import { readPathOfBuildingCode, encodePathOfBuildingCode, mainSkillOf } from './pobimport.js';
import { codeInput, withTreeJewelSlots, buildHeader, characterBody, tileRow, labelledTiles, selectedItemPanel, savedStatSections, formatStat, gemsPanel } from './poblayout.js';
import { treeOfClass, ascendancyTreeOf, treeAsDrawn, idsOnTree, evaluateBuild, plainFigures } from './build2gen.js';
import { fetchBuildFile } from './builddata.js';
import { ourCalculation2, factsForChanges } from './pob2dps.js';
import { triedChanges, changesToShow, factsAfter } from './pob2changes.js';
import { treeView } from './buildtreeview.js';

const STORE_KEY = 'pob2Code';
const UNIQUES_FILE = 'data/uniques-poe2.json'; // the Unique collection's, for its pictures

const P = {
  code: '', status: 'empty', // empty -> reading -> ready | failed
  error: '', build: null, plan: null, selectedSlot: null, restored: false,
  ours: null, // {status: working | ready | failed, error, result, facts, build, figures, applied: [change], search} of a pasted code
  keepsDefences: true,
  pictures: null, // unique name -> picture address; null until asked for
};

// ---------- reading ----------
async function readCode(X, code, index, plan = null) {
  Object.assign(P, { code, status: 'reading', error: '', plan, selectedSlot: null, ours: null });
  X.rerender();
  try {
    const read = await readPathOfBuildingCode(code);
    if (read.game !== 'poe2') {
      throw new Error('this is a Path of Exile 1 build: paste it in Build maker');
    }
    P.build = withTreeJewelSlots(read);
    P.status = 'ready';
    X.store.set(STORE_KEY, code);
    if (!plan) {
      calculateOurs(X, read, index);
    }
  } catch (error) {
    P.build = null;
    P.status = 'failed';
    P.error = error.message;
  }
  X.rerender();
}

// Our figures for a pasted build. A newer paste replaces them; an older calculation that ends late is dropped.
async function calculateOurs(X, read, index) {
  const ours = { status: 'working', error: '', result: null, facts: null, build: null, figures: null, applied: [], search: null };
  P.ours = ours;
  try {
    const result = ourCalculation2(read, index, await fetchBuildFile('lines-poe2.json'));
    Object.assign(ours, { status: 'ready', result, facts: factsForChanges(read, result.outline), build: result.build, figures: result.figures });
  } catch (error) {
    Object.assign(ours, { status: 'failed', error: error.message });
  }
  X.rerender();
}

export async function openPlanInView(X, xml, index, plan) {
  P.restored = true;
  await readCode(X, await encodePathOfBuildingCode(xml), index, plan);
}

function clearCode(X) {
  Object.assign(P, { code: '', status: 'empty', error: '', build: null, plan: null, selectedSlot: null, ours: null });
  X.store.set(STORE_KEY, '');
  X.rerender();
}

function loadPicturesOnce(X) {
  if (P.pictures !== null) {
    return;
  }
  P.pictures = new Map();
  fetch(UNIQUES_FILE).then(response => response.json()).then(data => {
    for (const category of data.categories) {
      for (const item of category.items) {
        P.pictures.set(item.name, item.icon);
      }
    }
    X.rerender();
  }).catch(() => {
    // Without the file the tiles show the bases' names.
  });
}

// ---------- the view ----------
export function pathOfBuilding2View(X, tools) {
  if (!P.restored) {
    P.restored = true;
    const saved = X.store.get(STORE_KEY, '');
    if (saved) {
      readCode(X, saved, tools.index);
    }
  }
  const nodes = [codeInput(X, P, code => readCode(X, code, tools.index), () => clearCode(X))];
  if (P.status === 'reading') {
    nodes.push(X.el('p', { class: 'muted' }, 'Reading the build…'));
  } else if (P.status === 'failed') {
    nodes.push(X.el('p', { class: 'empty' }, 'Couldn\'t read it: ' + P.error + '.'));
  } else if (P.status === 'ready') {
    loadPicturesOnce(X);
    nodes.push(buildHeader(X, P.build), planSkillButton(X, tools), buildLayout(X, tools));
  } else {
    nodes.push(X.el('p', { class: 'muted' },
      'In Path of Building (PoE 2): Import/Export Build, then "Generate" and "Copy", and paste the code here. The build is read in your browser; nothing is sent anywhere. '
      + 'Our own plans open here too, from their cards.'));
  }
  return nodes;
}

// Our planner on the pasted build's main skill and ascendancy, when it knows them.
function planSkillButton(X, tools) {
  const skill = mainSkillOf(P.build);
  if (P.plan || !tools.index.skills.has(skill)) {
    return null;
  }
  return X.el('p', {}, X.el('button', { type: 'button', class: 'ghost', onclick: () => tools.planSkill({ skill, ascendancy: P.build.ascendancyName }) },
    'Plan ' + skill + (P.build.ascendancyName ? ' ' + P.build.ascendancyName : '') + ' ourselves, to compare'));
}

function pictureOf(X, item) {
  const address = ['UNIQUE', 'RELIC'].includes(item.rarity) ? P.pictures?.get(item.name) : null;
  return address ? X.el('img', { src: address, alt: '', loading: 'lazy' }) : null;
}

function buildLayout(X, tools) {
  const view = {
    build: P.build, selectedSlot: P.selectedSlot,
    select: slotName => {
      P.selectedSlot = slotName;
      X.rerender();
    },
    pictureOf: item => pictureOf(X, item),
    gemPictureOf: () => undefined,
    gemNameOf: gem => tools.wikiLink(gem.name),
  };
  const rows = slotRows(P.build);
  return X.el('div', { class: 'pob-layout pob2-layout' },
    X.el('section', { class: 'pob-gear-column', 'aria-label': 'Gear' }, characterBody(X, view), tileRow(X, view, rows.flasks, 'pob-flasks'),
      labelledTiles(X, view, 'Other weapon sets', rows.swaps), labelledTiles(X, view, 'Charms', rows.charms), labelledTiles(X, view, 'Jewels', rows.jewels),
      labelledTiles(X, view, 'Also worn', rows.others)),
    X.el('section', { class: 'pob-item-column', 'aria-label': 'Selected item' }, selectedItemPanel(X, view)),
    X.el('section', { class: 'pob-stats-column', 'aria-label': 'Stats' }, statsPanel(X, tools)),
    X.el('section', { class: 'pob-changes-column', 'aria-label': 'Changes to try' }, changesPanel(X, tools)),
    X.el('section', { class: 'pob-tree-column', 'aria-label': 'Passive tree' }, treePanel(X, tools)),
    X.el('section', { class: 'pob-gems-column', 'aria-label': 'Gems' }, gemsPanel(X, view)));
}

// ---------- the gear below the body ----------
const ON_THE_BODY = new Set(['Weapon 1', 'Weapon 2', 'Helmet', 'Body Armour', 'Gloves', 'Boots', 'Amulet', 'Ring 1', 'Ring 2', 'Belt']);
const FLASKS = [{ slot: 'Flask 1', label: 'Life flask' }, { slot: 'Flask 2', label: 'Mana flask' }];

// {flasks, swaps, charms, jewels, others}: every filled slot has a tile somewhere, also those an ascendancy or a unique adds.
export function slotRows(build) {
  const rows = { flasks: FLASKS, swaps: [], charms: [], jewels: [], others: [] };
  for (const { name } of build.slots) {
    if (ON_THE_BODY.has(name) || name.startsWith('Flask ')) {
      continue;
    }
    if (/^Weapon \d (?:Swap|Set \d)$/.test(name)) {
      rows.swaps.push({ slot: name, label: name });
    } else if (name.startsWith('Charm ')) {
      rows.charms.push({ slot: name, label: 'Charm' });
    } else if (name.includes('Jewel')) {
      rows.jewels.push({ slot: name, label: 'Jewel' });
    } else {
      rows.others.push({ slot: name, label: name });
    }
  }
  return rows;
}

// ---------- the stats ----------
function statsPanel(X, tools) {
  if (P.plan) {
    return X.el('div', { class: 'pob-stats' }, X.el('div', { class: 'pob-stat-section' }, X.el('h4', {}, 'Our figures'), tools.planStats(P.plan, null)),
      X.el('p', { class: 'muted small' }, 'An average over a boss fight. Path of Building works out its own when you import the code.'));
  }
  const saved = savedStatSections(X, P.build);
  return X.el('div', { class: 'pob-stats' }, ourFigures(X, tools), saved.length > 0 ? X.el('h4', { class: 'pob2-saved' }, 'Path of Building') : null, saved,
    X.el('p', { class: 'muted small' }, saved.length > 0 ? 'As Path of Building calculated them when the code was made: its best moment, with whatever its Configuration has switched on.'
      : 'This code carries none of Path of Building\'s own stats: it saves them when it saves a build.'));
}

function ourFigures(X, tools) {
  const { ours } = P;
  if (ours === null || ours.status === 'working') {
    return X.el('p', { class: 'muted small' }, 'Working out our figures…');
  }
  if (ours.status === 'failed') {
    return X.el('p', { class: 'empty' }, 'Our calculation failed: ' + ours.error + '.');
  }
  const { isStandIn, mainName, unread } = ours.result;
  const plan = { figures: plainFigures(ours.figures), spends: ours.build.skill.spends?.kind ?? null, characterOnly: isStandIn };
  const before = ours.applied.length > 0 && !isStandIn ? ours.result.figures : null;
  return X.el('div', { class: 'pob-stat-section pob-ours' }, X.el('h4', {}, ours.applied.length > 0 ? 'Our figures, changed' : 'Our figures'), tools.planStats(plan, before),
    X.el('p', { class: 'muted small' }, isStandIn ? (mainName || 'Its main skill') + ' isn\'t a skill our data has, so this is the character without its damage.'
      : damageNote(ours.figures) + 'Only what we can read is counted.'),
    unread.length > 0 ? X.el('details', { class: 'pob-ours-left-out small' }, X.el('summary', {}, 'Not counted (' + unread.length + ')'),
      X.el('ul', {}, unread.map(line => X.el('li', {}, line)))) : null);
}

function damageNote({ damage }) {
  if (damage.burst) {
    return 'Damage/s is over a boss fight. The first use, with ' + Math.round(damage.burst.charges) + ' charges, deals ' + formatStat(damage.burst.damage, 'number') + ' in '
      + damage.burst.seconds.toFixed(1) + ' seconds; the changes are ranked by it. ';
  }
  if (damage.sustained < 0.95 * damage.dps) {
    return 'Damage/s is over a boss fight, with the mana we can count; while it lasts, ' + formatStat(damage.dps, 'number') + '. ';
  }
  return 'Damage/s is an average over a boss fight. ';
}

// ---------- changes to try ----------
const KIND_LABELS = { support: 'Support', buff: 'Spirit buff', unique: 'Unique', passive: 'Passives' };

function changesPanel(X, tools) {
  const { ours } = P;
  if (P.plan || ours?.status !== 'ready' || ours.result.isStandIn) {
    return null;
  }
  return X.el('div', { class: 'pob-changes' }, X.el('h4', {}, 'Changes to try'), appliedList(X), searchControls(X, tools), changeTable(X, tools));
}

function appliedList(X) {
  const { ours } = P;
  if (ours.applied.length === 0) {
    return X.el('p', { class: 'muted small' }, 'One change at a time: a support, a Spirit buff that still fits, a unique, or a notable up to five points away, each measured against this build. '
      + 'Pieces with a line we can\'t read are left alone, a unique is compared with empty sockets, and what a change costs to buy isn\'t looked at.');
  }
  return X.el('div', { class: 'pob-applied' }, X.el('p', { class: 'small' }, 'Applied, in order:'), X.el('ol', { class: 'small' }, ours.applied.map(change => X.el('li', {}, changeText(change)))),
    X.el('button', { type: 'button', class: 'ghost', onclick: () => undoChanges(X) }, 'Back to the pasted build'));
}

function searchControls(X, tools) {
  const { search } = P.ours;
  if (search?.status === 'working') {
    return X.el('p', { class: 'working', role: 'status' }, 'Trying changes… ' + Math.round(100 * search.share) + '%');
  }
  return X.el('div', { class: 'pob-search' },
    X.el('button', { type: 'button', onclick: () => findChanges(X, tools.index) }, search === null ? 'Find changes that raise its damage' : 'Try again'),
    X.el('label', { class: 'check small' }, X.el('input', { type: 'checkbox', checked: P.keepsDefences, onchange: event => {
      P.keepsDefences = event.target.checked;
      X.rerender();
    } }), ' Keep defences (toughness within 5%)'));
}

function changeText(change) {
  const lineage = change.isLineage ? ' (lineage)' : '';
  if (change.kind === 'passive') {
    return change.added + ' (' + change.points + (change.points === 1 ? ' point)' : ' points)');
  }
  if (change.kind === 'buff') {
    return change.added + ' (' + change.spirit + ' Spirit)';
  }
  return change.added + lineage + (change.removed ? ' for ' + change.removed : ' in an empty socket');
}

function percentText(share) {
  return (share >= 0 ? '+' : '') + (100 * share).toFixed(1) + '%';
}

function changeTable(X, tools) {
  const { search } = P.ours;
  if (search?.status === 'failed') {
    return X.el('p', { class: 'empty' }, 'Trying the changes failed: ' + search.error + '.');
  }
  if (search?.status !== 'ready') {
    return null;
  }
  const shown = changesToShow(search.tried, { keepsDefences: P.keepsDefences });
  if (shown.length === 0) {
    return X.el('p', { class: 'muted small' }, 'Nothing we can read raises its damage by 1% or more' + (P.keepsDefences ? ' without costing toughness.' : '.'));
  }
  const rows = shown.map(change => X.el('tr', {}, X.el('td', { class: 'muted' }, KIND_LABELS[change.kind]), X.el('td', {}, changeText(change)),
    X.el('td', { class: 'pob-change-gain' }, percentText(change.gain)),
    X.el('td', { class: change.defence < -0.005 ? 'pob-change-cost' : 'muted' }, percentText(change.defence)),
    X.el('td', {}, X.el('button', { type: 'button', class: 'ghost', onclick: () => applyChange(X, tools.index, change) }, 'Apply'))));
  const titles = ['Kind', 'Change', 'Damage', 'Toughness', ''].map(title => X.el('th', {}, title));
  return X.el('table', { class: 'mini pob-change-list' }, X.el('thead', {}, X.el('tr', {}, titles)), X.el('tbody', {}, rows));
}

async function findChanges(X, index) {
  const { ours } = P;
  const search = { status: 'working', share: 0, tried: [], error: '' };
  ours.search = search;
  X.rerender();
  let shownShare = 0;
  try {
    const tried = await triedChanges(ours.build, index, ours.facts, share => {
      search.share = share;
      if (share - shownShare >= 0.1) {
        shownShare = share;
        X.rerender();
      }
      return P.ours === ours && ours.search === search;
    });
    if (tried === null) {
      return;
    }
    Object.assign(search, { status: 'ready', tried });
  } catch (error) {
    Object.assign(search, { status: 'failed', error: error.message });
  }
  X.rerender();
}

// The next changes are measured against the build with this one in it.
function applyChange(X, index, change) {
  const { ours } = P;
  ours.applied.push(change);
  Object.assign(ours, { build: change.build, figures: evaluateBuild(change.build), facts: factsAfter(ours.facts, change) });
  findChanges(X, index);
}

function undoChanges(X) {
  const { ours } = P;
  Object.assign(ours, { build: ours.result.build, figures: ours.result.figures, facts: factsForChanges(P.build, ours.result.outline), applied: [], search: null });
  X.rerender();
}

// ---------- the trees ----------
// The taken passives by the tree that draws them: {main, ascendancy, others: the names of those on neither (campaign rewards, choices inside an
// ascendancy passive), unknown: how many our data has no name for}.
export function passivesByTree(taken, index) {
  const { className, tree } = taken;
  const drawnTree = index.classes.has(className) ? treeOfClass(index, className) : null;
  const ascendancyData = index.treeData.ascendancies[tree.ascendancyId]?.nodes;
  const ids = ascendancyData ? idsOnTree(ascendancyData, tree.nodes, tree.options) : tree.nodes;
  const ascendancyTree = ascendancyData ? treeAsDrawn(ascendancyTreeOf(index, tree.ascendancyId), ascendancyData, new Set(ids)) : null;
  const main = ids.filter(id => drawnTree?.nodes.has(id));
  const ascendancy = ids.filter(id => ascendancyTree?.nodes.has(id));
  const drawn = new Set([...main, ...ascendancy]);
  const others = [];
  let unknown = 0;
  for (const id of ids) {
    if (drawn.has(id)) {
      continue;
    }
    const name = index.treeData.notDrawn[id]?.n;
    if (name) {
      others.push(name);
    } else {
      unknown += 1;
    }
  }
  return { drawnTree, ascendancyTree, main, ascendancy, others, unknown };
}

function pointsIn(tree, nodes) {
  return nodes.filter(id => tree.nodes.get(id).kind !== 'start').length;
}

function treePanel(X, tools) {
  const { build } = P;
  if (!build.tree) {
    return X.el('p', { class: 'muted' }, 'The code has no passive tree.');
  }
  const { drawnTree, ascendancyTree, main, ascendancy, others, unknown } = passivesByTree(build, tools.index);
  if (!drawnTree) {
    return X.el('p', { class: 'muted' }, 'Its class, ' + (build.className || 'none') + ', isn\'t on our tree.');
  }
  const key = 'pob2|' + build.tree.nodes.length + '|' + build.tree.nodes.slice(0, 4).join(',');
  const jewels = [];
  for (const socket of build.tree.sockets) {
    const item = build.items.get(socket.itemId);
    if (item && drawnTree.nodes.has(socket.nodeId)) {
      jewels.push({ socket: socket.nodeId, name: item.name, kind: 'rare' });
    }
  }
  const notes = [];
  const sets = Object.entries(build.tree.weaponSetNodes).map(([number, nodes]) => nodes.length + ' only with weapon set ' + number);
  if (sets.length > 0) {
    notes.push('Of these, ' + sets.join(', ') + '.');
  }
  if (others.length > 0) {
    notes.push('Also taken, not drawn: ' + others.join(', ') + '.');
  }
  if (unknown > 0) {
    notes.push(unknown + (unknown === 1 ? ' passive isn\'t' : ' passives aren\'t') + ' on our tree (patch ' + tools.index.treeData.patch + ').');
  }
  return X.el('div', { class: 'pob-tree' },
    X.el('h4', {}, 'Passive tree, ' + pointsIn(drawnTree, main) + ' points'),
    treeView(X, drawnTree, { nodes: main, points: pointsIn(drawnTree, main), jewels }, key, tools.describeEffect),
    notes.length > 0 ? X.el('p', { class: 'muted small' }, notes.join(' ')) : null,
    ascendancy.length > 0 ? X.el('h4', {}, build.ascendancyName + ', ' + pointsIn(ascendancyTree, ascendancy) + ' points') : null,
    ascendancy.length > 0 ? treeView(X, ascendancyTree, { nodes: ascendancy, points: pointsIn(ascendancyTree, ascendancy), jewels: [] }, key + '|a', tools.describeEffect) : null);
}

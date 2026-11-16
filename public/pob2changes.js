// "Changes to try" for a pasted PoE 2 build: every change one step from it that the engine can judge, each tried against the build as it is.
// The engine's own rules say what fits (public/build2gen.js); nothing is calculated here.
//
//   changesOf(build, index, facts) -> [{ kind, added, removed, points, slot, make }], make() giving the changed build
//   triedChanges(build, index, facts, onProgress) -> an async search: it hands the page its turn back every few milliseconds
//   factsAfter(facts, change) -> the facts once a change is made
//   changesToShow(tried, { keepsDefences }) -> the ones worth showing, best first
//
// A piece with a line we can't read is never offered for replacement: what it would cost isn't known. Nor is a new piece with a hidden price.
import { evaluateBuild, supportAllowed, uniqueAsItem, uniqueFits, slotsOfUnique, forbiddenNodes, weaponOf, spiritCost, treeOfClass, SUPPORT_SOCKETS } from './build2gen.js';

const MOST_POINTS = 5; // how far from the tree a notable may be
const LEAST_GAIN = 0.01;
const MOST_DEFENCE_LOST = 0.05;
const SHOWN_OF_A_KIND = 5;
const SLICE_MS = 12;
const NOTHING_BANNED = { banned: new Set(), lineage: true };

// ---------- supports ----------
// supportsInGroup counts the supports in the main skill's group, also those our data hasn't: an empty socket is only offered when there is one.
function supportChanges(build, index, supportsInGroup) {
  const changes = [];
  const places = build.supports.map((support, place) => ({ support, place })).filter(({ support }) => !(support.unread?.length > 0));
  if (supportsInGroup < SUPPORT_SOCKETS) {
    places.push({ support: null, place: build.supports.length });
  }
  for (const { support, place } of places) {
    const others = build.supports.filter((other, position) => position !== place);
    for (const candidate of index.mechanics.supports) {
      const isWorth = candidate.e.length > 0 && candidate !== support && !others.includes(candidate);
      if (isWorth && supportAllowed(candidate, build, others, NOTHING_BANNED)) {
        changes.push({ kind: 'support', added: candidate.name, removed: support?.name ?? null, isLineage: Boolean(candidate.lineage),
          make: () => ({ ...build, supports: [...others, candidate] }) });
      }
    }
  }
  return changes;
}

// ---------- buffs ----------
function buffChanges(build, index, figures, freeSpirit) {
  const worn = new Set(build.buffs.map(buff => buff.name));
  const fitting = index.mechanics.buffs.filter(buff => buff.e.length > 0 && !buff.hiddenCost && !worn.has(buff.name) && buff.name !== build.skill.name && spiritCost(buff, figures) <= freeSpirit);
  return fitting.map(buff => ({ kind: 'buff', added: buff.supports ? buff.name + ' with ' + buff.supports.join(', ') : buff.name, removed: null, spirit: spiritCost(buff, figures), make: () => ({ ...build, buffs: [...build.buffs, buff] }) }));
}

// ---------- uniques ----------
function wearing(build, slot, item) {
  const gear = { ...build.gear, [slot]: item };
  return { ...build, gear, weapon: weaponOf(gear) };
}

function uniqueChanges(build, index, unreadSlots) {
  const changes = [];
  const worn = new Set(Object.values(build.gear).map(item => item?.name));
  for (const unique of index.mechanics.uniques) {
    if (unique.hiddenCost || worn.has(unique.name) || !uniqueFits(unique, build)) {
      continue;
    }
    for (const slot of slotsOfUnique(unique)) {
      const current = build.gear[slot];
      if (!current || unreadSlots.has(slot) || (slot === 'offhand' && unique.class !== build.offhandClass)) {
        continue;
      }
      changes.push({ kind: 'unique', added: unique.name, removed: current.name, slot, make: () => wearing(build, slot, uniqueAsItem(unique, slot)) });
    }
  }
  return changes;
}

// ---------- passives ----------
// The shortest way from the tree to every notable near it: [{node, path}], the path with the notable and without what is taken.
function notablesNear(tree, taken, forbidden) {
  const cameFrom = new Map([...taken].filter(id => tree.nodes.has(id)).map(id => [id, null]));
  let edge = [...cameFrom.keys()];
  const found = [];
  for (let points = 1; points <= MOST_POINTS; points += 1) {
    const next = [];
    for (const id of edge) {
      for (const neighbour of tree.nodes.get(id).neighbours) {
        const node = tree.nodes.get(neighbour);
        if (!node || cameFrom.has(neighbour) || forbidden.has(neighbour) || node.kind === 'start' || node.kind === 'keystone') {
          continue;
        }
        cameFrom.set(neighbour, id);
        next.push(neighbour);
        if (node.kind === 'notable') {
          found.push({ node, path: pathTo(neighbour, cameFrom, taken) });
        }
      }
    }
    edge = next;
  }
  return found;
}

function pathTo(id, cameFrom, taken) {
  const path = [];
  for (let step = id; step !== null && !taken.has(step); step = cameFrom.get(step)) {
    path.push(step);
  }
  return path;
}

function passiveChanges(build, index, taken) {
  const tree = treeOfClass(index, build.classData.name);
  const forbidden = forbiddenNodes(tree, index.treeData.nodes, NOTHING_BANNED, false);
  return notablesNear(tree, new Set(taken), forbidden).map(({ node, path }) => {
    const effects = path.flatMap(id => tree.nodes.get(id).effects).filter(effect => effect.stat !== 'anyAttribute');
    return { kind: 'passive', added: node.name, removed: null, points: path.length, path,
      make: () => ({ ...build, tree: { ...build.tree, nodes: [...build.tree.nodes, ...path], effects: [...build.tree.effects, ...effects] } }) };
  });
}

// ---------- the search ----------
// facts: {supportsInGroup, freeSpirit, unreadSlots, taken}, what the engine's build doesn't say about the pasted one (public/pob2dps.js, factsForChanges).
export function changesOf(build, index, facts) {
  const figures = evaluateBuild(build);
  return [...supportChanges(build, index, facts.supportsInGroup), ...buffChanges(build, index, figures, facts.freeSpirit),
    ...uniqueChanges(build, index, facts.unreadSlots), ...passiveChanges(build, index, facts.taken)];
}

export function factsAfter(facts, change) {
  return {
    supportsInGroup: facts.supportsInGroup + (change.kind === 'support' && change.removed === null ? 1 : 0),
    freeSpirit: facts.freeSpirit - (change.spirit || 0),
    unreadSlots: facts.unreadSlots,
    taken: [...facts.taken, ...(change.path || [])],
  };
}

// What a player judges the build by: the damage of its first use where the skill waits for charges and is spent in one go, else what it deals
// a second as long as its mana lasts.
export function damageJudged(figures) {
  return figures.damage.burst ? figures.damage.burst.damage : figures.damage.sustained;
}

function outcomeOf(change, before) {
  const build = change.make();
  const figures = evaluateBuild(build);
  return { ...change, build, gain: damageJudged(figures) / damageJudged(before) - 1, defence: figures.survival / before.survival - 1 };
}

// Every change with its outcome. onProgress(share) is called between slices; it returns false to stop, and the search then gives null.
export async function triedChanges(build, index, facts, onProgress) {
  const before = evaluateBuild(build);
  const changes = changesOf(build, index, facts);
  const tried = [];
  let sliceStart = performance.now();
  for (const change of changes) {
    tried.push(outcomeOf(change, before));
    if (performance.now() - sliceStart > SLICE_MS) {
      if (onProgress(tried.length / changes.length) === false) {
        return null;
      }
      await new Promise(resolve => { setTimeout(resolve, 0); });
      sliceStart = performance.now();
    }
  }
  return tried;
}

// The best few of each kind, best first; of a piece that fits several places, its best place.
export function changesToShow(tried, { keepsDefences }) {
  const counts = new Map();
  const shown = [];
  const seen = new Set();
  const worth = tried.filter(change => change.gain >= LEAST_GAIN && (!keepsDefences || change.defence >= -MOST_DEFENCE_LOST));
  for (const change of worth.sort((first, second) => second.gain - first.gain)) {
    const count = counts.get(change.kind) || 0;
    const key = change.kind + '|' + change.added;
    if (count < SHOWN_OF_A_KIND && !seen.has(key)) {
      seen.add(key);
      counts.set(change.kind, count + 1);
      shown.push(change);
    }
  }
  return shown;
}

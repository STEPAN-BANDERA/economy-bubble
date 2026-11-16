// Which part of a simulated craft its state graph shows. Both games' planners (craft.js, craft2plan.js) count the states
// their crafts pass and the moves between them; here the rare ones are left out so that the graph stays readable.
// craftgraphview.js draws the result.
//
//   box   { id, c (wanted mods on the item), share (of crafts that pass it), start, done, magic, ... }: one class of states
//   edge  { from, to, action, n (times taken), tries (uses in all), finishing (optional: how many finished items made it on
//           their way) }: one kind of move between two classes

const MOST_BOXES = 24;
const LEAST_BOX_SHARE = 0.05;
const MOST_EDGES = 70;
const LAST_STEPS_SHOWN = 2;
// Moves on the way of this many finished items are always shown and named, however rare next to a craft's failed starts.
const ROUTE_SHARE = 0.25;

// boxes: every class, the more important first among those with equal shares. edges: every move. runs: the simulated crafts.
// Returns { nodes, edges } with one arrow per pair of boxes, named by its commonest move.
export function drawnGraph(boxes, edges, runs) {
  const mostPassed = boxes.filter(box => box.start || box.done || box.magic || box.share >= LEAST_BOX_SHARE)
    .sort((a, b) => b.share - a.share).slice(0, MOST_BOXES);
  const kept = new Set(mostPassed.map(box => box.id));
  kept.add('done');
  // The ways into Done are spread over many last states, each one rare: keep the commonest (and the states they come
  // from), so the graph shows how crafts finish.
  const lastSteps = commonestLastSteps(edges);
  for (const id of lastSteps) {
    kept.add(id);
  }
  for (const edge of edges) {
    if (isOnRoute(edge, runs)) {
      kept.add(edge.from);
      kept.add(edge.to);
    }
  }
  return { nodes: boxes.filter(box => kept.has(box.id)), edges: drawnEdges(edges, kept, lastSteps, runs) };
}

function isOnRoute(edge, runs) {
  return edge.from !== edge.to && (edge.finishing ?? 0) / runs >= ROUTE_SHARE;
}

function commonestLastSteps(edges) {
  const intoDone = new Map();
  for (const edge of edges) {
    if (edge.to === 'done' && edge.from !== 'done') {
      intoDone.set(edge.from, (intoDone.get(edge.from) ?? 0) + edge.n);
    }
  }
  const commonest = [...intoDone].sort((a, b) => b[1] - a[1]).slice(0, LAST_STEPS_SHOWN);
  return new Set(commonest.map(([id]) => id));
}

function drawnEdges(edges, kept, lastSteps, runs) {
  const pairs = new Map();
  for (const edge of edges) {
    if (!kept.has(edge.from) || !kept.has(edge.to) || edge.from === edge.to) {
      continue;
    }
    const key = edge.from + '>' + edge.to;
    const pair = pairs.get(key) ?? { from: edge.from, to: edge.to, n: 0, isRoute: false, actions: new Map() };
    pair.n += edge.n;
    pair.isRoute ||= isOnRoute(edge, runs);
    const action = pair.actions.get(edge.action) ?? { n: 0, tries: 0 };
    action.n += edge.n;
    action.tries += edge.tries;
    pair.actions.set(edge.action, action);
    pairs.set(key, pair);
  }
  // Chance of each move from its state: the share of the state's exits that take it.
  const exits = new Map();
  for (const pair of pairs.values()) {
    exits.set(pair.from, (exits.get(pair.from) ?? 0) + pair.n);
  }
  const arrows = [...pairs.values()].map(pair => {
    const actions = [...pair.actions].sort((a, b) => b[1].n - a[1].n);
    const [topName, top] = actions[0];
    const arrow = {
      from: pair.from,
      to: pair.to,
      share: pair.n / runs,
      p: pair.n / exits.get(pair.from),
      action: topName,
      tries: top.tries / top.n,
      others: actions.slice(1, 4).map(([name]) => name),
    };
    if (pair.isRoute) {
      arrow.named = true;
    }
    return arrow;
  });
  // The busiest arrows, plus the route finished items take and the ways into Done (taken once per craft, so a busy loop's arrows would crowd them out).
  const isFinish = arrow => arrow.named || (arrow.to === 'done' && lastSteps.has(arrow.from));
  const busiest = arrows.filter(arrow => (arrow.share >= 0.02 || arrow.p >= 0.1) && !isFinish(arrow))
    .sort((a, b) => b.share - a.share).slice(0, MOST_EDGES);
  return [...busiest, ...arrows.filter(isFinish)];
}

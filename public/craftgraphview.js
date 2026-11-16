// The state graph of a crafting plan, drawn the same way in both games' Crafting tabs: each box is a class of item states
// (how many wanted mods, which sides are done, fractured, junk), each arrow a move the strategy makes, thicker when crafts
// take it more often. The planners make the graph (craft.js, craft2plan.js; craftgraph.js picks what is shown).
import * as C from './craft.js';

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const BOX_WIDTH = 214, BOX_HEIGHT = 70, PADDING = 14, HEADING_HEIGHT = 22;
const HOVER_WIDTH = 580;
const ICON_STEP = 18;
const DEFAULT_SPREAD = 1.5;
const OPTIONS_SHOWN = 10;

function svgEl(tag, attributes = {}, text = null) {
  const node = document.createElementNS(SVG_NAMESPACE, tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (value != null) {
      node.setAttribute(name, value);
    }
  }
  if (text != null) {
    node.textContent = text;
  }
  return node;
}

function shortened(text, most) {
  return text.length > most ? text.slice(0, most - 1) + '…' : text;
}

// The columns, left to right: the start, magic items, then by number of wanted mods, then the finished item.
function columnOf(graph, node) {
  if (node.start || (node.ruined && !node.magic && !node.done)) {
    return 0;
  }
  if (node.magic) {
    return 1;
  }
  return node.done ? graph.K + 3 : 2 + Math.max(0, node.c);
}

function columnTitle(graph, column) {
  if (column === 0) {
    return 'Start';
  }
  if (column === 1) {
    return 'Magic';
  }
  return column === graph.K + 3 ? 'Finished' : `${column - 2} of ${graph.K} wanted`;
}

// The nodes by column, each column in the order it is drawn: [[column, [node, ...]], ...].
function columnsOf(graph) {
  const columns = new Map();
  for (const node of graph.nodes) {
    const column = columnOf(graph, node);
    if (!columns.has(column)) {
      columns.set(column, []);
    }
    columns.get(column).push(node);
  }
  for (const nodes of columns.values()) {
    nodes.sort((a, b) => (a.ruined - b.ruined) || (b.frac - a.frac) || (a.junk - b.junk) || (b.share - a.share));
  }
  return [...columns].sort((a, b) => a[0] - b[0]);
}

// Where an arrow runs and where its label goes: { path, x, y, anchor }. from and to: { x, y, column } of its boxes.
function arrowShape(from, to, spread) {
  if (to.column === from.column) {
    // Within a column: down along the right side, up along the left, so the two directions (and their labels) never sit on
    // top of each other.
    const isDown = to.y > from.y;
    const sign = isDown ? 1 : -1;
    const bulge = (34 + 0.12 * Math.abs(to.y - from.y)) * spread;
    const x = isDown ? from.x + BOX_WIDTH : from.x;
    const startY = from.y + BOX_HEIGHT / 2 + 8 * sign;
    const endY = to.y + BOX_HEIGHT / 2 - 8 * sign;
    const bendX = x + bulge * sign;
    return {
      path: `M${x},${startY} C${bendX},${startY} ${bendX},${endY} ${x + 2 * sign},${endY}`,
      x: x + (bulge * 0.75 + 4) * sign, y: (startY + endY) / 2 + 4, anchor: isDown ? 'start' : 'end',
    };
  }
  if (to.column > from.column) {
    const startX = from.x + BOX_WIDTH, startY = from.y + BOX_HEIGHT / 2;
    const endX = to.x - 2, endY = to.y + BOX_HEIGHT / 2;
    const middleX = (startX + endX) / 2;
    return {
      path: `M${startX},${startY} C${middleX},${startY} ${middleX},${endY} ${endX},${endY}`,
      x: middleX, y: (startY + endY) / 2 - 5, anchor: 'middle',
    };
  }
  // Backwards: an arc under the boxes.
  const startX = from.x + BOX_WIDTH * 0.4, startY = from.y + BOX_HEIGHT;
  const endX = to.x + BOX_WIDTH * 0.6, endY = to.y + BOX_HEIGHT + 2;
  const dip = Math.max(startY, endY) + (26 + 10 * Math.abs(from.column - to.column)) * spread;
  return {
    path: `M${startX},${startY} C${startX},${dip} ${endX},${dip} ${endX},${endY}`,
    x: (startX + endX) / 2, y: (startY + 6 * dip + endY) / 8 + 12, anchor: 'middle',
  };
}

// createGraphView({ page, money, iconIndex, richText, exampleCard }): page () => app.js's helpers (el, store), money
// (amount => text in the tab's currency), moveView (a move's name => what the table of moves shows for it), the rest from
// createCraftView.
export function createGraphView({ page, money, iconIndex, moveView, exampleCard }) {
  let spreadChosen = null;
  let graphsDrawn = 0;

  // The folded "State graph" under a plan; it is drawn when first opened.
  //   exactCost       the plan's cost
  //   unfinishedText  said in place of the cost spread when too few simulated crafts finished to show one
  function graphSection(graph, exactCost, unfinishedText) {
    const { el } = page();
    const section = el('details', { class: 'graph' }, el('summary', {}, 'State graph'));
    section.addEventListener('toggle', () => {
      if (!section.open || section.dataset.drawn) {
        return;
      }
      section.dataset.drawn = '1';
      section.append(
        el('p', { class: 'muted' }, `The craft as a state machine, from ${graph.runs} simulated crafts that follow this strategy. Left to right: more wanted mods on the item. `,
          'Arrows are the moves the strategy makes; thicker ones happen more often per craft, and arrows that bend back are setbacks (an Annul that took a wanted mod, a slam that added junk). ',
          'Click a state to see every move from it and its expected cost to finish: the strategy simply takes the cheapest. With unlimited currency most moves get there; price decides which one.'),
        costFacts(graph, exactCost, unfinishedText),
        drawGraph(graph));
    });
    return section;
  }

  function costFacts(graph, exactCost, unfinishedText) {
    const { el } = page();
    const { cost } = graph;
    if (graph.unfinished > 0.05 || !cost) {
      return el('p', { class: 'muted' }, unfinishedText);
    }
    return el('dl', { class: 'facts' },
      el('dt', {}, 'Simulated cost'), el('dd', {}, `median ${money(cost.p50)}; 1 in 10 crafts under ${money(cost.p10)}; 9 in 10 under ${money(cost.p90)}`),
      el('dt', {}, 'Average'), el('dd', {}, `${money(cost.mean)} simulated, ${money(exactCost)} exact`));
  }

  function drawGraph(graph) {
    const { el, store } = page();
    graphsDrawn++;
    const markerId = `graph-arrow-${graphsDrawn}`;
    const columns = columnsOf(graph);
    const nodeById = new Map(graph.nodes.map(node => [node.id, node]));
    const maxShare = Math.max(...graph.edges.map(edge => edge.share), 0.01);
    const detail = el('div', { class: 'graphdetail', 'aria-live': 'polite' }, el('p', { class: 'muted' }, 'Click a state for its moves and costs.'));
    const hover = el('div', { class: 'expop graphhover', hidden: true, role: 'tooltip' });
    const tip = el('div', { class: 'graphtip', hidden: true, role: 'tooltip' });
    const svg = svgEl('svg', { role: 'group', 'aria-label': 'State graph of the craft', class: 'stategraph' });
    const view = el('div', { class: 'graphview' }, svg);
    const wrap = el('div', { class: 'graphwrap' }, view, hover, tip);
    let size = { width: 0, height: 0 };

    // Lays the graph out with the gaps between states multiplied by `spread`: more room for arrows and labels, and more
    // arrows get a label.
    function layout(spread) {
      const gapX = 74 * spread + 60 * (spread - 1);
      const gapY = 14 + 26 * (spread - 1);
      const positions = new Map();
      let mostRows = 0;
      svg.replaceChildren(arrowMarker(markerId));
      columns.forEach(([column, nodes], columnIndex) => {
        const x = PADDING + columnIndex * (BOX_WIDTH + gapX);
        mostRows = Math.max(mostRows, nodes.length);
        nodes.forEach((node, row) => {
          positions.set(node.id, { x, y: PADDING + HEADING_HEIGHT + row * (BOX_HEIGHT + gapY), column: columnIndex });
        });
        svg.append(svgEl('text', { x: x + BOX_WIDTH / 2, y: PADDING + 8, 'text-anchor': 'middle', class: 'colhead' }, columnTitle(graph, column)));
      });
      size = {
        width: PADDING * 2 + columns.length * (BOX_WIDTH + gapX) - gapX,
        height: PADDING * 2 + HEADING_HEIGHT + mostRows * (BOX_HEIGHT + gapY) + 40 + 30 * (spread - 1),
      };
      // Arrows first, under the boxes; labels on top of the arrows.
      const arrowLayer = svgEl('g');
      const labelLayer = svgEl('g');
      for (const edge of graph.edges) {
        drawArrow(edge, positions, spread, arrowLayer, labelLayer);
      }
      svg.append(arrowLayer, labelLayer);
      for (const node of graph.nodes) {
        svg.append(nodeBox(node, positions.get(node.id)));
      }
    }

    function drawArrow(edge, positions, spread, arrowLayer, labelLayer) {
      const from = positions.get(edge.from);
      const to = positions.get(edge.to);
      if (!from || !to) {
        return;
      }
      const isBackward = to.column <= from.column;
      if (isBackward && !edge.named && edge.share < maxShare * 0.08 / spread) {
        return; // only the common setbacks (more when spread)
      }
      const width = (isBackward ? 0.8 : 1) + (isBackward ? 2.5 : 5) * Math.sqrt(edge.share / maxShare);
      const shape = arrowShape(from, to, spread);
      const path = svgEl('path', { d: shape.path, class: 'edge' + (isBackward ? ' back' : ''), 'stroke-width': width.toFixed(1), 'marker-end': `url(#${markerId})` });
      const triesText = edge.tries > 1.5 ? ` (about ${C.fmtN(edge.tries)} tries)` : '';
      const othersText = edge.others.length ? ` Also: ${edge.others.join(', ')}.` : '';
      path.append(svgEl('title', {}, `${edge.action}${triesText}: ${nodeById.get(edge.from)?.label} → ${nodeById.get(edge.to)?.label}. `
        + `Taken ${C.pctText(edge.p)} of the time from there, ${edge.share.toFixed(2)} times per craft.${othersText}`));
      arrowLayer.append(path);
      // Name the busier moves on the arrow itself; spreading out names more of them.
      if (edge.named || edge.share >= maxShare * (isBackward ? 0.6 : 0.25) / (spread * spread)) {
        labelLayer.append(arrowLabel(shape, `${edge.action}${edge.tries > 1.5 ? ` ×${C.fmtN(edge.tries)}` : ''}`));
      }
    }

    // An arrow's label: a currency becomes its icon (name on hover), the rest stays text.
    function arrowLabel({ x, y, anchor }, text) {
      const icons = iconIndex();
      const matches = icons.re ? [...text.matchAll(icons.re)] : [];
      if (matches.length === 0) {
        return svgEl('text', { x, y, 'text-anchor': anchor, class: 'elabel' }, shortened(text, 26));
      }
      const rest = text.replace(icons.re, '').replace(/^[\s+,]+|[\s+,]+$/g, '').replace(/\s+/g, ' ');
      const iconsWidth = ICON_STEP * matches.length;
      const totalWidth = iconsWidth + (rest ? rest.length * 6 + 3 : 0);
      let left = x - totalWidth / 2;
      if (anchor === 'start') {
        left = x;
      } else if (anchor === 'end') {
        left = x - totalWidth;
      }
      const label = svgEl('g', { class: 'elabel-g' });
      // A padded, invisible hit area, so the pop-up is easy to trigger.
      label.append(svgEl('rect', { x: left - 5, y: y - 17, width: totalWidth + 10, height: 25, rx: 3, class: 'elabel-hit' }));
      matches.forEach((match, i) => {
        label.append(svgEl('image', { href: icons.map.get(match[1]), x: left + i * ICON_STEP, y: y - 13, width: 17, height: 17 }));
      });
      if (rest) {
        label.append(svgEl('text', { x: left + iconsWidth + 3, y, 'text-anchor': 'start', class: 'elabel' }, rest.slice(0, 22)));
      }
      label.addEventListener('mouseenter', () => {
        tip.textContent = text;
        const labelBox = label.getBoundingClientRect();
        const wrapBox = wrap.getBoundingClientRect();
        tip.style.left = `${labelBox.left - wrapBox.left + labelBox.width / 2}px`;
        tip.style.top = `${labelBox.top - wrapBox.top - 4}px`;
        tip.hidden = false;
      });
      label.addEventListener('mouseleave', () => {
        tip.hidden = true;
      });
      return label;
    }

    function nodeBox(node, position) {
      const costText = node.V != null ? `About ${money(node.V)} to finish.` : '';
      const box = svgEl('g', { class: 'snode' + nodeKind(node), transform: `translate(${position.x},${position.y})`, tabindex: 0, role: 'button', 'aria-label': `${node.label}. ${costText}` });
      box.append(svgEl('rect', { width: BOX_WIDTH, height: BOX_HEIGHT, rx: 4 }));
      const [first, ...details] = node.label.split(' · ');
      box.append(svgEl('text', { x: 8, y: 16, class: 'l1' }, shortened(first, 32)));
      detailLines(details).forEach((line, i) => {
        box.append(svgEl('text', { x: 8, y: 31 + i * 13, class: 'l2' }, line));
      });
      box.append(svgEl('text', { x: 8, y: 62, class: 'l3' }, nodeFigures(node)));
      box.append(svgEl('title', {}, node.label));
      const show = () => {
        for (const selected of svg.querySelectorAll('.snode.sel')) {
          selected.classList.remove('sel');
        }
        box.classList.add('sel');
        detail.replaceChildren(...nodeDetails(node));
      };
      box.addEventListener('click', event => {
        if (!panning.hasDragged()) {
          show();
        }
        event.stopPropagation();
      });
      box.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          show();
        }
      });
      // Hover: the example item next to the state.
      box.addEventListener('mouseenter', () => {
        if (!node.ex || panning.isDragging()) {
          return;
        }
        hover.replaceChildren(el('b', {}, node.label), exampleCard(node.ex));
        const nodeRect = box.getBoundingClientRect();
        const wrapRect = wrap.getBoundingClientRect();
        hover.style.left = `${Math.min(wrapRect.width - HOVER_WIDTH, Math.max(0, nodeRect.right - wrapRect.left + 8))}px`;
        hover.style.top = `${Math.max(0, nodeRect.top - wrapRect.top)}px`;
        hover.hidden = false;
      });
      box.addEventListener('mouseleave', () => {
        hover.hidden = true;
      });
      return box;
    }

    const panning = zoomAndPan(svg, view, () => size, () => {
      hover.hidden = true;
    });
    spreadChosen ??= store.get('graphSpread', DEFAULT_SPREAD);
    const spreadInput = el('input', { type: 'range', min: 1, max: 3, step: 0.25, value: spreadChosen, 'aria-label': 'Spread the states apart' });
    spreadInput.addEventListener('input', () => {
      spreadChosen = Number(spreadInput.value);
      store.set('graphSpread', spreadChosen);
      layout(spreadChosen);
      panning.fit();
    });
    const button = (label, title, onclick) => el('button', { type: 'button', class: 'ghost small', title, onclick }, label);
    const controls = el('div', { class: 'graphctl' },
      button('−', 'Zoom out', () => panning.zoom(1 / 1.3)), button('+', 'Zoom in', () => panning.zoom(1.3)),
      button('Fit', 'The whole graph', panning.fit), button('1:1', 'Actual size', panning.actualSize),
      el('label', {}, 'Spread ', spreadInput),
      el('small', { class: 'muted' }, 'Drag to move, Ctrl + wheel to zoom. Spreading out separates arrows and names more of them.'));
    layout(spreadChosen);
    view.style.height = `${Math.round(Math.min(640, Math.max(380, size.height * 0.75)))}px`;
    // Once the area has a size: the whole graph if it's readable that way, otherwise actual size.
    requestAnimationFrame(panning.showReadable);
    return el('div', {}, controls, wrap, detail);
  }

  // What the panel under the graph says about a state: a typical item, and every move from it with its cost.
  function nodeDetails(node) {
    const { el } = page();
    const parts = [el('b', {}, node.label)];
    if (node.desc) {
      parts.push(el('p', { class: 'muted' }, `Typical item here: ${node.desc}.`));
    }
    if (node.ex) {
      parts.push(exampleCard(node.ex, 'Example item in this state'));
    }
    if (node.done) {
      parts.push(el('p', {}, 'Finished.'));
    } else {
      const costText = node.V != null ? ` Expected cost from here: ${money(node.V)}.` : '';
      parts.push(el('p', {}, `${C.pctText(node.share)} of crafts pass through here, ${C.fmtN(node.visits)} times on average.${costText}`));
    }
    if (node.options?.length) {
      const chosenCost = (node.options.find(option => option.chosen) ?? node.options[0]).v;
      const optionRow = option => el('tr', { class: option.chosen ? 'best' : '' },
        el('td', { class: 'l', title: option.full }, moveView(option.name), option.chosen ? ' ✓' : ''),
        el('td', {}, money(option.v)),
        el('td', {}, option.chosen ? '' : `+${money(Math.max(0, option.v - chosenCost))}`));
      parts.push(
        el('table', { class: 'mini' },
          el('thead', {}, el('tr', {}, el('th', { scope: 'col', class: 'l' }, 'Move from here'), el('th', { scope: 'col' }, 'Expected cost to finish'), el('th', { scope: 'col' }, 'vs ✓'))),
          el('tbody', {}, node.options.slice(0, OPTIONS_SHOWN).map(optionRow))),
        el('p', { class: 'muted' }, 'Each cost is "do this now, then play the best strategy". The ✓ is what the strategy does.'));
    }
    return parts;
  }

  // The last line of a box: what is left to pay, and how many crafts come here.
  function nodeFigures(node) {
    if (node.done) {
      return 'done';
    }
    const costText = node.V != null ? `≈ ${money(node.V)} left` : '';
    return costText + (node.share < 1 ? ` · ${C.pctText(node.share)} of crafts` : '');
  }

  return { graphSection };
}

function nodeKind(node) {
  if (node.done) {
    return ' done';
  }
  if (node.ruined) {
    return ' ruined';
  }
  return node.start || node.magic ? ' start' : '';
}

// A box's details over up to two lines.
function detailLines(details) {
  const lines = [''];
  for (const text of details) {
    const line = lines[lines.length - 1];
    if (line && `${line} · ${text}`.length > 34) {
      lines.push(text);
    } else {
      lines[lines.length - 1] = line ? `${line} · ${text}` : text;
    }
  }
  return lines.slice(0, 2);
}

function arrowMarker(id) {
  const marker = svgEl('marker', { id, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 9, markerHeight: 9, markerUnits: 'userSpaceOnUse', orient: 'auto-start-reverse' });
  marker.append(svgEl('path', { d: 'M0,0 L10,5 L0,10 z', class: 'arrowhead' }));
  const definitions = svgEl('defs');
  definitions.append(marker);
  return definitions;
}

// Zooming and panning inside the graph's own area. sizeOf: () => the graph's { width, height }; onDrag: called when a drag starts.
function zoomAndPan(svg, view, sizeOf, onDrag) {
  let viewBox = null;
  let drag = null;
  let dragged = false;
  const show = box => {
    viewBox = box;
    svg.setAttribute('viewBox', `${box.x.toFixed(1)} ${box.y.toFixed(1)} ${box.width.toFixed(1)} ${box.height.toFixed(1)}`);
  };
  const area = () => {
    const box = view.getBoundingClientRect();
    return { width: box.width || 1200, height: box.height || 520 };
  };
  // The whole graph in view (zoomed out as far as needed).
  const fit = () => {
    const { width, height } = area();
    const size = sizeOf();
    const scale = Math.max(size.width / width, size.height / height, 0.5);
    show({ x: (size.width - width * scale) / 2, y: (size.height - height * scale) / 2, width: width * scale, height: height * scale });
  };
  // Actual size, from the top left.
  const actualSize = () => {
    show({ x: 0, y: 0, ...area() });
  };
  const showReadable = () => {
    const { width, height } = area();
    const size = sizeOf();
    if (Math.max(size.width / width, size.height / height) <= 1.6) {
      fit();
    } else {
      actualSize();
    }
  };
  // Zooms around a point of the area, given as shares of its width and height.
  const zoom = (factor, shareX = 0.5, shareY = 0.5) => {
    if (!viewBox) {
      fit();
    }
    const width = Math.min(sizeOf().width * 4, Math.max(200, viewBox.width / factor));
    const height = width * viewBox.height / viewBox.width;
    show({ x: viewBox.x + (viewBox.width - width) * shareX, y: viewBox.y + (viewBox.height - height) * shareY, width, height });
  };
  view.addEventListener('wheel', event => {
    if (!event.ctrlKey && !event.metaKey) {
      return; // a plain wheel scrolls the page
    }
    event.preventDefault();
    const box = view.getBoundingClientRect();
    zoom(event.deltaY < 0 ? 1.15 : 1 / 1.15, (event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height);
  }, { passive: false });
  view.addEventListener('pointerdown', event => {
    if (event.button !== 0) {
      return;
    }
    drag = { x: event.clientX, y: event.clientY, viewBox: { ...viewBox }, pointerId: event.pointerId };
    dragged = false;
  });
  view.addEventListener('pointermove', event => {
    if (!drag) {
      return;
    }
    const movedX = event.clientX - drag.x;
    const movedY = event.clientY - drag.y;
    if (!dragged && Math.hypot(movedX, movedY) < 4) {
      return;
    }
    if (!dragged) {
      dragged = true;
      view.classList.add('panning');
      onDrag();
      view.setPointerCapture(drag.pointerId);
    }
    const { width, height } = area();
    const scale = Math.max(drag.viewBox.width / width, drag.viewBox.height / height);
    show({ ...drag.viewBox, x: drag.viewBox.x - movedX * scale, y: drag.viewBox.y - movedY * scale });
  });
  const endDrag = () => {
    if (!drag) {
      return;
    }
    drag = null;
    view.classList.remove('panning');
    // (After the click that ends the drag, which must not select a state.)
    setTimeout(() => {
      dragged = false;
    }, 0);
  };
  view.addEventListener('pointerup', endDrag);
  view.addEventListener('pointercancel', endDrag);
  return { fit, actualSize, showReadable, zoom, isDragging: () => drag !== null, hasDragged: () => dragged };
}

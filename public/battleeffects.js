// Who strengthens and weakens whom on the Field battles tab's field: a count on every card, and for the card under the
// pointer (or holding the keyboard focus) tinted cards, arrows and a pop-up that names each effect. The effects
// come from layoutEffects in armybattle.js; this file only draws them.

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const ARROW_HEAD_LENGTH = 12;
const ARROW_HEAD_HALF_WIDTH = 7;
const SHARE_OF_WAY_TO_EDGE = 0.8; // how far towards the card's edge an arrow's end stands, so it overlaps the card a little
const POPUP_GAP = 10;

function isSamePlace(first, second) {
  return first.side === second.side && first.index === second.index;
}

// ---------- on every card ----------
// "▲ Inspired" for each effect the card is under, named once however many troops give it.
export function effectBadges(el, effects, side, index) {
  const place = { side, index };
  const kindByName = new Map();
  for (const effect of effects) {
    if (isSamePlace(effect.to, place)) {
      kindByName.set(effect.name, effect.kind);
    }
  }
  if (kindByName.size === 0) {
    return null;
  }
  const badges = [];
  for (const [name, kind] of kindByName) {
    badges.push(el('span', { class: kind }, (kind === 'buff' ? '▲ ' : '▼ ') + name));
  }
  return el('div', { class: 'battle-effects' }, badges);
}

export function effectLegend(el) {
  return el('p', { class: 'muted small' }, 'Hover a card: green arrows strengthen, dashed red arrows weaken. They show the start of the battle; an effect ends when the troop giving it falls.');
}

// ---------- for one card ----------
// options: { el, effects, targets, nameOf, matchupsOf }; nameOf names a place, matchupsOf gives { good, weak }, the
// names of the opponents the card there is good and weak against.
export function showEffectsOnHover(field, options) {
  let shownCard = null;
  const show = card => {
    if (card === shownCard) {
      return;
    }
    clearEffects(field);
    shownCard = card;
    if (card) {
      drawEffects(field, card, options);
    }
  };
  const filledCardAt = target => target?.closest?.('.battle-place.filled') || null;
  field.addEventListener('pointerover', event => show(filledCardAt(event.target)));
  field.addEventListener('pointerleave', () => show(filledCardAt(field.querySelector(':focus-visible'))));
  field.addEventListener('focusin', event => show(filledCardAt(event.target)));
  field.addEventListener('focusout', event => show(filledCardAt(event.relatedTarget)));
}

function clearEffects(field) {
  for (const drawn of field.querySelectorAll('.battle-arrows, .battle-popup')) {
    drawn.remove();
  }
  for (const card of field.querySelectorAll('.battle-place')) {
    card.classList.remove('shown', 'buffed', 'debuffed');
  }
}

function placeOf(card) {
  return { side: card.dataset.side, index: Number(card.dataset.index) };
}

function cardAt(field, place) {
  return field.querySelector('.battle-place[data-side="' + place.side + '"][data-index="' + place.index + '"]');
}

function drawEffects(field, card, options) {
  const place = placeOf(card);
  const received = options.effects.filter(effect => isSamePlace(effect.to, place));
  const given = options.effects.filter(effect => isSamePlace(effect.from, place) && !isSamePlace(effect.to, place));
  card.classList.add('shown');
  for (const effect of [...received, ...given]) {
    cardAt(field, effect.to).classList.add(effect.kind === 'buff' ? 'buffed' : 'debuffed');
  }
  drawArrows(field, [...received, ...given]);
  showPopup(field, card, popupContent(place, received, given, options), options.el);
}

// ---------- arrows ----------
function svgElement(tag, attributes) {
  const element = document.createElementNS(SVG_NAMESPACE, tag);
  for (const [name, value] of Object.entries(attributes)) {
    element.setAttribute(name, value);
  }
  return element;
}

// One arrow for each pair of cards and kind, however many effects it stands for; none for an effect on oneself.
function drawArrows(field, effects) {
  const rows = field.querySelector('.battle-rows');
  const drawing = svgElement('svg', { class: 'battle-arrows', 'aria-hidden': 'true' });
  const drawnPairs = new Set();
  for (const effect of effects) {
    const pair = [effect.kind, effect.from.side, effect.from.index, effect.to.side, effect.to.index].join(' ');
    if (isSamePlace(effect.from, effect.to) || drawnPairs.has(pair)) {
      continue;
    }
    drawnPairs.add(pair);
    drawing.append(arrow(boxWithin(rows, cardAt(field, effect.from)), boxWithin(rows, cardAt(field, effect.to)), effect.kind));
  }
  rows.append(drawing);
}

function boxWithin(container, card) {
  const outer = container.getBoundingClientRect();
  const inner = card.getBoundingClientRect();
  return {
    centreX: inner.left - outer.left + inner.width / 2,
    centreY: inner.top - outer.top + inner.height / 2,
    halfWidth: inner.width / 2,
    halfHeight: inner.height / 2,
  };
}

// The point on the way from a box's centre in a direction, a little inside the box's edge.
function pointNearEdge(box, directionX, directionY) {
  const stepsToSide = directionX === 0 ? Infinity : box.halfWidth / Math.abs(directionX);
  const stepsToTop = directionY === 0 ? Infinity : box.halfHeight / Math.abs(directionY);
  const steps = Math.min(stepsToSide, stepsToTop) * SHARE_OF_WAY_TO_EDGE;
  return { x: box.centreX + directionX * steps, y: box.centreY + directionY * steps };
}

function arrow(fromBox, toBox, kind) {
  const distanceX = toBox.centreX - fromBox.centreX;
  const distanceY = toBox.centreY - fromBox.centreY;
  const distance = Math.hypot(distanceX, distanceY);
  const directionX = distanceX / distance;
  const directionY = distanceY / distance;
  // Arrows there and back between two cards run side by side, each a little to its own right.
  const shiftX = -directionY * ARROW_HEAD_HALF_WIDTH;
  const shiftY = directionX * ARROW_HEAD_HALF_WIDTH;
  const start = pointNearEdge(fromBox, directionX, directionY);
  const tip = pointNearEdge(toBox, -directionX, -directionY);
  const neck = { x: tip.x - directionX * ARROW_HEAD_LENGTH, y: tip.y - directionY * ARROW_HEAD_LENGTH };
  const sideX = -directionY * ARROW_HEAD_HALF_WIDTH;
  const sideY = directionX * ARROW_HEAD_HALF_WIDTH;
  const group = svgElement('g', { class: kind, transform: 'translate(' + shiftX + ' ' + shiftY + ')' });
  group.append(
    svgElement('line', { x1: start.x, y1: start.y, x2: neck.x, y2: neck.y }),
    svgElement('path', { d: 'M' + tip.x + ' ' + tip.y + 'L' + (neck.x + sideX) + ' ' + (neck.y + sideY) + 'L' + (neck.x - sideX) + ' ' + (neck.y - sideY) + 'Z' }));
  return group;
}

// ---------- the pop-up ----------
function popupContent(place, received, given, { el, targets, nameOf, matchupsOf }) {
  const isBuff = effect => effect.kind === 'buff';
  const isDebuff = effect => effect.kind === 'debuff';
  const giversOf = effects => effectList(el, effects, effect => effect.from, 'from', place, nameOf);
  const receiversOf = effects => effectList(el, effects, effect => effect.to, 'to', place, nameOf);
  const parts = [
    el('b', {}, nameOf(place)),
    section(el, 'Strengthened by', giversOf(received.filter(isBuff))),
    section(el, 'Weakened by', giversOf(received.filter(isDebuff))),
    section(el, 'Strengthens', receiversOf(given.filter(isBuff))),
    section(el, 'Weakens', receiversOf(given.filter(isDebuff))),
  ];
  if (received.length === 0 && given.length === 0) {
    parts.push(el('p', { class: 'muted' }, 'No troop here strengthens or weakens it, nor it them.'));
  }
  const target = targets.find(candidate => isSamePlace(candidate.from, place));
  if (target) {
    parts.push(section(el, 'Attacks first (our estimate)', el('p', {}, nameOf(target.to))));
  }
  const { good, weak } = matchupsOf(place);
  if (good.length > 0) {
    parts.push(section(el, 'Good against', el('p', {}, good.join(', '))));
  }
  if (weak.length > 0) {
    parts.push(section(el, 'Weak against', el('p', {}, weak.join(', '))));
  }
  return parts;
}

function section(el, heading, content) {
  if (!content) {
    return null;
  }
  return [el('h4', {}, heading), content];
}

// One line per effect with every troop at its other end; null when there is none. An effect on oneself names nobody.
function effectList(el, effects, otherEndOf, word, place, nameOf) {
  const lineByEffect = new Map();
  for (const effect of effects) {
    const key = effect.name + ': ' + effect.text;
    const line = lineByEffect.get(key) || { effect, names: [] };
    if (!isSamePlace(otherEndOf(effect), place)) {
      line.names.push(nameOf(otherEndOf(effect)));
    }
    lineByEffect.set(key, line);
  }
  if (lineByEffect.size === 0) {
    return null;
  }
  const items = [];
  for (const { effect, names } of lineByEffect.values()) {
    const others = names.length > 0 ? ', ' + word + ' ' + names.join(', ') : '';
    items.push(el('li', { class: effect.kind }, el('b', {}, effect.name), ': ' + effect.text + others));
  }
  return el('ul', {}, items);
}

// In the top layer, so the field's scrolling doesn't clip it, and a child of the field, so a redraw takes it away.
function showPopup(field, card, content, el) {
  const popup = el('div', { class: 'pop battle-popup', popover: 'manual', role: 'tooltip' }, content);
  field.append(popup);
  popup.showPopover();
  const position = popupPosition(field.getBoundingClientRect(), card.getBoundingClientRect(), popup.getBoundingClientRect());
  popup.style.left = position.left + 'px';
  popup.style.top = position.top + 'px';
}

// Beside the field, so that it hides no arrow; where there is no room, above or below the card, whichever has more.
function popupPosition(fieldBox, cardBox, popupBox) {
  const windowWidth = document.documentElement.clientWidth;
  const windowHeight = window.innerHeight;
  const highestTop = Math.max(POPUP_GAP, windowHeight - popupBox.height - POPUP_GAP);
  const besideField = fieldBox.right + POPUP_GAP;
  if (besideField + popupBox.width <= windowWidth) {
    return { left: besideField, top: Math.min(Math.max(POPUP_GAP, cardBox.top), highestTop) };
  }
  const left = Math.max(POPUP_GAP, Math.min(cardBox.left, windowWidth - popupBox.width - POPUP_GAP));
  const hasMoreRoomBelow = windowHeight - cardBox.bottom >= cardBox.top;
  const top = hasMoreRoomBelow ? cardBox.bottom + POPUP_GAP : cardBox.top - popupBox.height - POPUP_GAP;
  return { left, top: Math.min(Math.max(POPUP_GAP, top), highestTop) };
}

// The parts of a crafting page both games' Crafting tabs draw the same way: currency icons in running text, mod category
// chips, example items, and a plan's numbered steps with where each result leads. crafting.js (PoE 1) and crafting2.js
// (PoE 2) each make their own copy with createCraftView, bound to their prices.
import * as C from './craft.js';
import { watchTips } from './buildicons.js';
import { AFFIX_SIDE_LABELS } from './definitions.js';

const SIDE_LABEL = AFFIX_SIDE_LABELS;

// createCraftView({ page, price, money, recipeView }):
//   page        () => the helpers app.js hands the tab: { el, items, ... }
//   price       name => what one costs, NaN when unknown
//   money       amount => text in the tab's currency
//   recipeView  draws a step's recombination (PoE 1 only; optional)
export function createCraftView({ page, price, money, recipeView = null }) {
  // ---------- currency icons ----------
  // Currency names in plan text become small icons (the name shows on hover and to screen
  // readers), so "Orb of Alteration ... Exalted Orb ... Exalted Orb" reads at a glance.
  const ICON_SKIP = new Set(['Divination Cards', 'Scarabs', 'Tattoos', 'Runegrafts', 'Fragments']);
  let ICONS = null;
  // Copies of PoE Wiki images (beasts and Recombinators aren't on the exchange), served from here
  // because the wiki doesn't reliably serve images to other sites. A captured beast's Bestiary Orb
  // stands in where the wiki has no picture of that beast.
  const WIKI = 'img/wiki/';
  const BESTIARY_ORB = WIKI + 'bestiary-orb.png';
  const WIKI_ICONS = {
    'Craicic Croaker': WIKI + 'craicic-croaker.png', 'Black Mórrigan': WIKI + 'black-morrigan.png',
    'Wild Bristle Matron': WIKI + 'wild-bristle-matron.png', 'Farric Lynx Alpha': WIKI + 'farric-lynx-alpha.png',
    'Farric Wolf Alpha': BESTIARY_ORB, 'Craicic Chimeral': BESTIARY_ORB,
    'Farrul, First of the Plains': BESTIARY_ORB, 'Saqawal, First of the Sky': BESTIARY_ORB, 'Fenumus, First of the Night': BESTIARY_ORB, 'Craiceann, First of the Deep': BESTIARY_ORB,
    'Armour Recombinator': WIKI + 'armour-recombinator.png', 'Weapon Recombinator': WIKI + 'weapon-recombinator.png',
    'Jewellery Recombinator': WIKI + 'jewellery-recombinator.png',
  };
  function iconIndex() {
    const items = page().items?.() ?? {};
    if (ICONS?.items === items) {
      return ICONS;
    }
    const map = new Map();
    for (const item of Object.values(items)) {
      if (item.icon && !ICON_SKIP.has(item.cat)) {
        map.set(item.name, item.icon);
      }
    }
    // Beasts and Recombinators aren't on the exchange: icons from the PoE Wiki (a captured beast's
    // Bestiary Orb where the wiki has no picture of that beast).
    for (const [name, source] of Object.entries(WIKI_ICONS)) {
      map.set(name, source);
    }
    // Short forms the plans use: "500 Wild Lifeforce", "3 Rancour".
    for (const colour of ['Wild', 'Vivid', 'Primal', 'Sacred']) {
      const fullName = `${colour} Crystallised Lifeforce`;
      if (map.has(fullName)) {
        map.set(`${colour} Lifeforce`, map.get(fullName));
      }
    }
    // The longest name first, so that "Greater Exalted Orb" isn't read as "Exalted Orb".
    const names = [...map.keys()].sort((a, b) => b.length - a.length);
    const escapedNames = names.map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const pattern = names.length ? new RegExp(`(?<![\\w'])(${escapedNames.join('|')})(?![\\w'])`, 'g') : null;
    ICONS = { items, map, re: pattern };
    return ICONS;
  }
  const curIcon = (name, label = name) => {
    const src = iconIndex().map.get(name);
    return src ? page().el('img', { class: 'cicon', src, alt: label, title: label || null, loading: 'lazy', referrerpolicy: 'no-referrer' }) : null;
  };
  // An icon right before the item's name: decorative (empty alt), so copied text doesn't say the name twice.
  const nameIcon = name => curIcon(name, '');
  // An icon in running text: a larger hover area and an instant name pop-up (also on keyboard focus).
  const textIcon = name => {
    const img = curIcon(name);
    img?.removeAttribute('title'); // the pop-up replaces the slow browser tooltip
    return img ? page().el('span', { class: 'cwrap', tabindex: 0, 'data-name': name }, img) : name;
  };
  // Text with each currency name replaced by its icon.
  function richText(text) {
    const { re: pattern } = iconIndex();
    if (!pattern || !text) {
      return [text];
    }
    const parts = [];
    let end = 0;
    for (const match of text.matchAll(pattern)) {
      if (match.index > end) {
        parts.push(text.slice(end, match.index));
      }
      parts.push(textIcon(match[1]));
      end = match.index + match[1].length;
    }
    if (end < text.length) {
      parts.push(text.slice(end));
    }
    return parts;
  }

  // ---------- mod categories ----------
  // Each mod gets categories from its tags (a mod can have several), shown as coloured chips
  // and used by the category filter.
  const CATS = [
    ['life', 'Life', ['life']], ['mana', 'Mana', ['mana']], ['defence', 'Defence', ['defences', 'armour', 'evasion', 'energy_shield']],
    ['resist', 'Resistance', ['resistance']], ['attr', 'Attribute', ['attribute']],
    ['fire', 'Fire', ['fire']], ['cold', 'Cold', ['cold']], ['lightning', 'Lightning', ['lightning']], ['chaos', 'Chaos', ['chaos']], ['phys', 'Physical', ['physical']],
    ['attack', 'Attack', ['attack']], ['caster', 'Caster', ['caster']], ['speed', 'Speed', ['speed']], ['crit', 'Critical', ['critical']],
    ['ailment', 'Ailment', ['ailment', 'bleed', 'poison']], ['minion', 'Minion', ['minion']], ['aura', 'Aura & curse', ['aura', 'curse']], ['gem', 'Gem levels', ['gem']],
  ];
  const CAT_LABEL = { other: 'Other' };
  for (const [key, label] of CATS) {
    CAT_LABEL[key] = label;
  }
  function modCats(mod) {
    const keys = [];
    for (const [key, , tags] of CATS) {
      if (tags.some(tag => mod.tags?.includes(tag))) {
        keys.push(key);
      }
    }
    return keys.length ? keys : ['other'];
  }
  function catChips(mod, most = 4) {
    const { el } = page();
    return el('span', { class: 'cats' }, modCats(mod).slice(0, most).map(key => el('span', { class: 'cat c-' + key }, CAT_LABEL[key])));
  }

  // The column titles above a list of mods; the rows below use the same grid (style.css, "Mod list columns").
  function modListHead(chanceTitle) {
    const { el } = page();
    return el('div', { class: 'mhead' }, ['Mod', 'Tags', 'Source', chanceTitle].map(title => el('span', {}, title)));
  }

  // The pop-up text over a chance: the weight behind it, and what it is weighed against. No text without a weight.
  function weightTip(weight, totalWeight, totalLabel) {
    if (!(weight > 0)) {
      return null;
    }
    watchTips();
    const weightLine = `Weight: ${weight.toLocaleString('en-US')}`;
    if (!(totalWeight > 0)) {
      return weightLine;
    }
    return `${weightLine}\nof ${totalWeight.toLocaleString('en-US')} for ${totalLabel}`;
  }

  // The same for a row of a tier table, whose chance covers the better tiers too: the tier's own weight and chance come first.
  function tierWeightTip(tierWeight, tierChance, tipWithBetterTiers) {
    if (!(tierWeight > 0) || !tipWithBetterTiers) {
      return tipWithBetterTiers;
    }
    return `This tier alone: weight ${tierWeight.toLocaleString('en-US')} (${C.pctText(tierChance)})\nThis tier or better:\n${tipWithBetterTiers}`;
  }

  // ---------- example items ----------
  // A concrete item for a planner state, prefixes and suffixes side by side.
  function exampleCard(example, title) {
    const { el } = page();
    if (!example) {
      return null;
    }
    let heading = null;
    if (title) {
      heading = el('b', {}, title, example.magic ? el('small', { class: 'muted' }, ' (magic item)') : null);
    } else if (example.magic) {
      heading = el('small', { class: 'muted' }, 'Magic item');
    }
    const lineView = line => el('li', { class: 'k-' + line.kind + (line.frac ? ' frac' : '') }, line.text,
      line.frac ? el('small', {}, ' fractured') : null,
      line.kind === 'dead' ? el('small', {}, ' wrong tier') : null,
      line.kind === 'lost' ? el('small', {}, ' lost') : null);
    const sideView = side => el('div', {},
      el('small', { class: 'muted' }, `${SIDE_LABEL[side]}es`),
      el('ul', {}, example[side].length ? example[side].map(lineView) : el('li', { class: 'k-none' }, 'none')));
    return el('div', { class: 'excard' }, heading, el('div', { class: 'excols' }, ['p', 's'].map(sideView)));
  }

  // ---------- where a step leads ----------
  const planId = plan => 'plan-' + plan.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');

  // "step N": jumps to that step and flashes it.
  function stepLink(step, pid) {
    const jump = () => {
      const row = document.getElementById(`${pid}-s${step + 1}`);
      if (!row) {
        return;
      }
      row.scrollIntoView({ behavior: 'smooth', block: 'center' });
      row.classList.remove('flash');
      void row.offsetWidth; // makes the browser start the animation again
      row.classList.add('flash');
    };
    return page().el('button', { type: 'button', class: 'linklike stepref', onclick: jump }, `step ${step + 1}`);
  }

  // What a result did, before the words that say where it leads.
  function flowNote(result) {
    if (result.chg) {
      return [' ', changeNote(result), ':'];
    }
    return result.note ? ` ${result.note}:` : '';
  }

  // Where a result off the likeliest path rejoins the listed steps.
  function rejoinText(result, stepIndex, pid) {
    if (result.back === 'self' || result.back === stepIndex) {
      return [', back to this step'];
    }
    if (result.back === 'done') {
      return [', done'];
    }
    return typeof result.back === 'number' ? [', back to ', stepLink(result.back, pid)] : [];
  }

  // Off the likeliest path: what happened, the plan's next moves from there, and where they lead back onto the listed steps.
  function detourView(result, chance, stepIndex, pid) {
    const moves = (result.next ?? '').split(' → ').filter(Boolean);
    // Only the next move is spelled out; the rest of the chain is in the tooltip.
    const shown = moves.length > 1 ? [moves[0], '…'] : moves;
    let what = '';
    if (result.chg) {
      what = [' ', changeNote(result)];
    } else if (result.note) {
      what = ` ${result.note}`;
    }
    let then = [];
    if (shown.length) {
      then = [result.note ? ', then ' : ' then ', ...richText(shown.join(' → '))];
    } else if (!result.note) {
      then = [' a different state'];
    }
    const comesBack = result.back != null && result.back !== 'done';
    return page().el('span', { class: 'flow else' + (comesBack ? ' back' : ''), title: moves.length > 1 ? moves.join(' → ') : null },
      chance, what, ...then, ...rejoinText(result, stepIndex, pid));
  }

  function resultView(result, stepIndex, pid) {
    const { el } = page();
    const chance = el('b', {}, C.pctText(result.p));
    switch (result.kind) {
      case 'on':
        return el('span', { class: 'flow on' }, chance, ' moves on');
      case 'again':
        return el('span', { class: 'flow again' }, chance, flowNote(result), ' try again');
      case 'back': {
        // (Back to a reforge step: that reforge again, which rerolls the item.)
        const where = result.to === stepIndex ? [' try this step again'] : [' back to ', stepLink(result.to, pid), result.reforge ? ' (reforge)' : ''];
        return el('span', { class: 'flow back' }, chance, flowNote(result), ...where);
      }
      case 'new': {
        const goesBack = result.to != null && result.to !== stepIndex;
        return el('span', { class: 'flow back' }, chance, flowNote(result), ' new base', ...(goesBack ? [', back to ', stepLink(result.to, pid)] : []));
      }
      default:
        return detourView(result, chance, stepIndex, pid);
    }
  }

  // Where a step's outcomes lead: "60% moves on · 30% try again · 6% back to step 2".
  function flowLine(flow, stepIndex, pid) {
    const { el } = page();
    const parts = [];
    for (const result of flow) {
      if (parts.length) {
        parts.push(el('span', { class: 'sep' }, ' · '));
      }
      parts.push(resultView(result, stepIndex, pid));
    }
    return el('span', { class: 'flows' }, parts);
  }

  // A result that changes wanted mods, kept short ("loses 1 · 1 lower tier"); the pop-up shows the
  // item afterwards with the lost mods struck out.
  function changeNote(result) {
    const { el } = page();
    const change = result.chg;
    const parts = [];
    if (change.lost.length) {
      parts.push(`loses ${change.lost.length}`);
    }
    if (change.dead.length) {
      parts.push(`${change.dead.length} lower tier`);
    }
    if (change.freed.length) {
      parts.push(`clears ${change.freed.length} lower tier`);
    }
    if (change.junkFrac) {
      parts.push('junk fractured');
    }
    const list = (label, mods, colour) => (mods.length ? el('p', { class: 'small' }, el('span', { class: colour }, label), ' ', mods.join('; ')) : null);
    return popWrap(
      el('button', { class: 'linklike exbtn chg', type: 'button' }, parts.join(', ')),
      el('div', { class: 'expop', role: 'tooltip' },
        list('Loses:', change.lost, 'down'), list('Rolls a lower tier of:', change.dead, 'gold'), list('Clears the lower tier of:', change.freed, 'up'),
        change.junkFrac ? el('p', { class: 'small' }, 'A junk mod gets fractured (it keeps its slot for good).') : null,
        result.ex ? exampleCard(result.ex, 'The item afterwards') : null,
        el('p', { class: 'muted small' }, 'Struck out in red: wanted mods this result takes away.')));
  }

  // ---------- pop-ups ----------
  // Hover/focus pop-ups open below and to the right; nudge them back inside the window.
  const WINDOW_MARGIN = 12;
  const POPUP_GAP = 8;
  function placePop(event) {
    const popup = event.currentTarget.querySelector(':scope > .expop');
    if (!popup) {
      return;
    }
    popup.classList.remove('up');
    popup.style.left = '';
    const box = popup.getBoundingClientRect();
    if (!box.width) {
      return;
    }
    const over = box.right - (innerWidth - WINDOW_MARGIN);
    if (over > 0) {
      popup.style.left = `${-Math.min(over, box.left - WINDOW_MARGIN)}px`;
    }
    const roomAbove = event.currentTarget.getBoundingClientRect().top - box.height > POPUP_GAP;
    if (box.bottom > innerHeight - POPUP_GAP && roomAbove) {
      popup.classList.add('up');
    }
  }
  const popWrap = (...kids) => page().el('span', { class: 'exwrap', onmouseenter: placePop, onfocusin: placePop }, ...kids);
  // "N good results" link: a popup listing where a repeated reforge stops, each with its chance
  // and an example item.
  function resultsTrigger(step) {
    const { el } = page();
    const { results, resultsRest } = step;
    if (!results?.length) {
      return null;
    }
    const resultRow = result => el('li', {},
      el('div', { class: 'reshead' }, el('span', { class: 'gold' }, C.pctText(result.p)), ' ', result.done ? el('b', { class: 'up' }, 'done: ') : null, result.text),
      exampleCard(result.ex));
    return popWrap(
      el('button', { class: 'linklike exbtn', type: 'button' }, `${results.length + (resultsRest > 0 ? '+' : '')} good result${results.length === 1 ? '' : 's'}`),
      el('div', { class: 'expop results', role: 'tooltip' },
        el('b', {}, 'Stop when the item is one of these'),
        el('ol', { class: 'reslist' }, results.map(resultRow)),
        resultsRest > 0 ? el('p', { class: 'muted small' }, `…and rarer ones, ${C.pctText(resultsRest)} together.`) : null,
        el('p', { class: 'muted small' }, 'Chances are per try. Anything else: try again.')));
  }
  // "N caster-tagged mods" link: a popup listing the mods not to pick when an unveil misses (a step's
  // `avoid`: [{tag, mods}]), so the step's sentence stays short.
  function avoidTrigger(step) {
    const { el } = page();
    if (!step.avoid?.length) {
      return null;
    }
    return step.avoid.map(list => popWrap(
      el('button', { class: 'linklike exbtn', type: 'button' }, `${list.mods.length} ${list.tag}-tagged mod${list.mods.length === 1 ? '' : 's'} not to pick`),
      el('div', { class: 'expop results', role: 'tooltip' },
        el('b', {}, `When an unveil misses, don't keep these (${list.tag})`),
        el('ul', { class: 'reslist' }, list.mods.map(text => el('li', {}, text))),
        el('p', { class: 'muted small' }, `"Cannot roll ${list.tag === 'caster' ? 'Caster' : 'Attack'} Modifiers" + Orb of Annulment can't remove them. Any other mod is fine.`))));
  }
  // "Example item" link that opens a popup with the item before and after a step.
  function exampleTrigger(before, after) {
    const { el } = page();
    if (!before && !after) {
      return null;
    }
    return popWrap(
      el('button', { class: 'linklike exbtn', type: 'button' }, 'example item'),
      el('div', { class: 'expop', role: 'tooltip' },
        before ? exampleCard(before, after ? 'Before' : 'Example') : null,
        after ? exampleCard(after, before ? 'After (the likeliest good result)' : 'Typical result') : null,
        el('p', { class: 'muted small' }, 'Wanted mods are blue with a ✓; grey ones are filler (the base\'s common mods). Actual rolls vary.')));
  }


  const badge = (text, title) => page().el('span', { class: 'badge', title }, text);

  function numberInput(value, onchange) {
    const input = page().el('input', { type: 'number', min: 1, max: 100, value });
    input.addEventListener('change', () => onchange(Number(input.value)));
    return input;
  }

  // ---------- a plan's steps ----------
  // Whether a step is tried again after a miss (most of its misses lead back to it).
  function repeats(step, stepIndex) {
    if (!step.flow) {
      return true;
    }
    let movesOn = 0;
    let comesBack = 0;
    for (const result of step.flow) {
      if (result.kind === 'on') {
        movesOn += result.p;
      }
      const isBackHere = result.kind === 'back' && result.to === stepIndex;
      const isDetourBack = result.kind === 'else' && (result.back === 'self' || result.back === stepIndex);
      if (result.kind === 'again' || isBackHere || isDetourBack) {
        comesBack += result.p;
      }
    }
    const misses = 1 - movesOn;
    return misses > 0 && comesBack >= 0.9 * misses;
  }

  // Only a step you actually repeat has a number of tries to expect: its misses come back to it (a reforge, Alterations,
  // a slam that leaves the item as it was). A one-off move (a beast, a Fracturing Orb) that hands a miss to another move
  // isn't tried again and again.
  function takesManyTries(step, stepIndex) {
    return step.p > 0 && step.p < 0.5 && repeats(step, stepIndex);
  }

  // Where the step leads, or without that only the chance that it works.
  function outcomeView(step, stepIndex, pid) {
    if (step.flow) {
      return flowLine(step.flow, stepIndex, pid);
    }
    return step.p < 1 ? page().el('span', {}, `${C.pctText(step.p)} chance it moves on`) : null;
  }

  // Confidence (as Craft of Exile shows it): the tries for a 66% and a 90% chance, 1 - (1 - P)^N.
  function confidenceView(step, stepIndex) {
    if (!takesManyTries(step, stepIndex)) {
      return null;
    }
    return page().el('span', { title: 'Chance to have succeeded within N tries: 1 - (1 - P)^N. The average number of tries only gives about 63%.' },
      `66% sure in ${C.fmtN(C.triesAt(step.p, 0.66))} tries, 90% in ${C.fmtN(C.triesAt(step.p, 0.9))}`);
  }

  // Spent to get here and left from here (expected, so they add up to the plan's cost).
  function costView(step) {
    const { el } = page();
    if (step.fromHere != null) {
      return el('span', { class: 'along', title: 'Expected costs: spent getting to this step, and still to pay from here (this step included). They add up to the plan\'s total.' },
        step.spent > 0.5 ? [el('span', {}, 'spent to get here ≈ ', el('b', {}, money(step.spent))), ' · '] : null,
        el('span', {}, 'from here ≈ ', el('b', { class: 'gold' }, money(step.fromHere))));
    }
    if (step.clicksLeft != null) {
      return el('span', { class: 'along' }, 'clicks left from here ≈ ', el('b', {}, C.fmtN(step.clicksLeft)));
    }
    return step.cost ? el('span', {}, `this step ≈ ${money(step.cost)}`) : null;
  }

  // A plan's steps as a numbered list (pid: the id prefix the "back to step N" links use).
  function stepsOl(steps, pid) {
    const { el } = page();
    const stepView = (step, i) => el('li', { id: `${pid}-s${i + 1}` },
      step.from ? el('small', { class: 'from' }, `When the item ${step.from}:`) : null,
      el('span', { class: 'steptext' }, richText(step.text)), ' ',
      resultsTrigger(step), step.results ? ' · ' : null,
      step.avoid ? [avoidTrigger(step), ' · '] : null,
      exampleTrigger(step.exFrom, step.ex),
      el('div', { class: 'stepnum' }, outcomeView(step, i, pid), confidenceView(step, i), costView(step)),
      step.recipe && recipeView ? recipeView(step.recipe, pid) : null,
      stepCounts(step, i));
    return el('ol', { class: 'steps' }, steps.map(stepView));
  }

  // What one try of a step uses, and how much of it to expect: before it moves on (66% / 90% of
  // the time), and over the whole craft (the step comes back after a bricked item or a loop back).
  function stepCounts(step, stepIndex) {
    const { el } = page();
    const used = Object.entries(step.bill ?? {}).filter(([, number]) => number > 0);
    if (!used.length) {
      return null;
    }
    const wholeNumber = number => C.fmtN(Math.ceil(number - 1e-9));
    let value = 0;
    for (const [name, number] of used) {
      value += number * (price(name) || 0);
    }
    const amounts = times => used.flatMap(([name, number], i) => [i ? ', ' : '', el('b', {}, wholeNumber(number * times)), ' ', nameIcon(name), ' ', name]);
    const rows = [el('div', {}, el('span', { class: 'muted' }, 'One try: '), amounts(1), value > 0 ? ` (${money(value)})` : null)];
    if (takesManyTries(step, stepIndex)) {
      const triesFor66 = C.triesAt(step.p, 0.66);
      const triesFor90 = C.triesAt(step.p, 0.9);
      rows.push(el('div', {}, el('span', { class: 'muted' }, `Before it moves on, 66% sure in ${wholeNumber(triesFor66)} tries: `), amounts(triesFor66),
        el('span', { class: 'muted' }, ` · 90% in ${wholeNumber(triesFor90)}: `), amounts(triesFor90)));
    }
    if (step.runs && step.runs.mean > 0) {
      rows.push(wholeCraftRow(step, stepIndex, amounts, wholeNumber));
    }
    return el('div', { class: 'stepcounts' }, rows);
  }

  // How often a step runs in a whole craft, from the simulated crafts.
  function wholeCraftRow(step, stepIndex, amounts, wholeNumber) {
    const { el } = page();
    const { runs } = step;
    const triesPerVisit = step.p > 0 && step.p < 1 && repeats(step, stepIndex) ? 1 / step.p : 1;
    const comesAgain = runs.mean > 1.05 * triesPerVisit;
    const reached = runs.reached < 0.99 ? `, reached in ${C.pctText(runs.reached)} of crafts` : '';
    let ending = '.';
    if (runs.q66 > 0) {
      ending = `; 66% of crafts need at most ${wholeNumber(runs.q66)}: `;
    } else if (runs.q90 > 0) {
      ending = '';
    }
    return el('div', { title: 'From the simulated crafts: how many times this step runs in a whole craft. That includes coming back to it after a bricked item (new base) or a result that sends the item back here. Crafts that never reach this step count as 0.' },
      el('span', { class: 'muted' }, `Whole craft${comesAgain ? ' (it comes back after bricks and set-backs)' : ''}: ${C.fmtN(runs.mean)} tries on average${reached}${ending}`),
      runs.q66 > 0 ? amounts(runs.q66) : null,
      runs.q90 > 0 ? [el('span', { class: 'muted' }, ` · 90% at most ${wholeNumber(runs.q90)}: `), ...amounts(runs.q90)] : null);
  }

  return {
    iconIndex, curIcon, nameIcon, textIcon, richText, CATS, CAT_LABEL, modCats, catChips, modListHead, weightTip, tierWeightTip,
    exampleCard, planId, popWrap, badge, numberInput, stepsOl, stepCounts, repeats,
  };
}

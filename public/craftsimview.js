// The simulator's page, shared by both Crafting tabs: the flow and layout are the same in PoE 1 and PoE 2, only the
// currencies differ (each tab hands it its game's simulator: craft1sim.js or craft2sim.js on craftsim.js).
// Laid out like Craft of Exile's old simulator: one table of steps (method, conditions, on success, on failure) and,
// after a run, the results per step, the costs per finished item, the finished items and the steps in words.
//
// host = {
//   page()            app.js's helpers (el, store, rerender)
//   simulator()       the game's simulator, for the item as the tab has it now
//   item()            { B, ilvl, key, targets: [{ id, minTier }], basePriceName } or null while loading;
//                     basePriceName: what a fresh white base is priced as, or null to ask for a price here
//   storage           { steps, starts }: the names it saves the sequences and starting items under
//   price(name), hasPrice(name), money(amount), nameIcon(name)
//   unitName          the tab's price unit in the costs table ('Exalted Orbs', 'Chaos Orbs')
//   divinePrice()     a Divine Orb in that unit (the costs table's second column), or 0 for none
//   sideLabel(mod)    the short label before a mod in a condition (Prefix, Suffix, Essence, ...)
//   modSections       [[label, mod => bool]]: the groups of the mod lists
//   itemMarks(x)      the marks after a mod on an item card (', Desecrated', ', crafted')
//   notes             sentences under the steps, on what the simulator chooses by itself
//   openBuilder()     goes to the tab's item builder; builderName: its name on the page
// }
import { bestTierAt as bestTier, fmtN, modText, tierLabel } from './craft.js';
import { AFFIX_SIDE_WORDS } from './definitions.js';

const SIM_ITEMS_KEPT = 60;
const SIM_SLICE_MILLISECONDS = 40;
const SIM_ACTIONS_PER_CHECK = 200;
const SIM_START_NAME = 'Starting item';
const CONDITION_KIND_LABEL = { count: 'Count', and: 'And (all)', or: 'Or (one)', not: 'Not (none)' };

export function createSimulatorView(host) {
  const state = { mode: 'config', run: null, running: false, problem: null, stopAfter: 1000, key: null, steps: null, start: null };
  const el = (...args) => host.page().el(...args);
  const store = () => host.page().store;
  const rerender = () => host.page().rerender();

  // ---------- saving ----------
  // The steps for this base and item level, saved in the browser, with the starting item:
  // { rarity, mods: [{ id, tier, fractured }], price } (price in the tab's unit, for a fixed item or an unpriced base).
  function loadSteps(item) {
    if (!state.steps || state.key !== item.key) {
      state.key = item.key;
      state.steps = store().get(host.storage.steps, {})[state.key] ?? [host.simulator().newStep()];
      state.start = store().get(host.storage.starts, {})[state.key] ?? { rarity: 'normal', mods: [], price: 0 };
    }
    return state.steps;
  }

  function save() {
    const saved = store().get(host.storage.steps, {});
    saved[state.key] = state.steps;
    store().set(host.storage.steps, saved);
    const savedStarts = store().get(host.storage.starts, {});
    savedStarts[state.key] = state.start;
    store().set(host.storage.starts, savedStarts);
    state.problem = null;
    rerender();
  }

  // ---------- the page ----------
  function view() {
    const item = host.item();
    if (!item) {
      return [el('p', { class: 'muted' }, 'Loading mods…')];
    }
    const steps = loadSteps(item);
    const run = state.run;
    const modeButton = (mode, label) => el('button', {
      class: 'seg' + (state.mode === mode ? ' on' : ''), 'aria-pressed': String(state.mode === mode), onclick: () => {
        state.mode = mode;
        rerender();
      },
    }, label);
    const views = { config: configView, results: resultsView, items: itemsView, instructions: instructionsView };
    return [el('section', { class: 'sim' },
      el('div', { class: 'simtop' },
        el('div', {},
          el('div', { class: 'segs small', role: 'group', 'aria-label': 'Simulator view' },
            modeButton('config', 'Configuration'), modeButton('results', 'Results'),
            modeButton('items', `Items${run ? ` (${run.items.length})` : ''}`), modeButton('instructions', 'Instructions')),
          runControls(item, steps)),
        startCard(item)),
      state.problem ? el('p', { class: 'status err' }, state.problem) : null,
      (views[state.mode] ?? configView)(item, steps))];
  }

  // The starting item: a white base, or a fixed ("static") magic or rare one, the same at every restart.
  function startCard(item) {
    const { B, ilvl } = item;
    const start = state.start;
    const rarity = el('select', { 'aria-label': 'Starting item' },
      [['normal', 'White base'], ['magic', 'Fixed magic item'], ['rare', 'Fixed rare item']].map(([value, label]) => el('option', { value, selected: value === start.rarity }, label)));
    rarity.addEventListener('change', () => {
      start.rarity = rarity.value;
      save();
    });
    const builderLink = el('button', { class: 'linklike', onclick: host.openBuilder }, `Change the base or the item level in the ${host.builderName}.`);
    const priceInput = el('input', { type: 'number', min: 0, step: 'any', value: start.price ?? 0, 'aria-label': 'Price of one starting item' });
    priceInput.addEventListener('change', () => {
      start.price = Math.max(0, Number(priceInput.value) || 0);
      save();
    });
    const priceLabel = el('label', { class: 'small' }, `Price of one (${host.unitName}) `, priceInput);
    if (start.rarity === 'normal') {
      const basePrice = item.basePriceName
        ? el('p', { class: 'muted small' }, `Each fresh base costs ${host.money(host.price(item.basePriceName))}. `, builderLink)
        : el('p', { class: 'muted small' }, priceLabel, ' ', builderLink);
      return el('div', { class: 'itemcard normal simstart' },
        el('small', { class: 'muted' }, 'Starting item '), rarity, el('b', {}, B.item ?? B.name),
        el('small', {}, `white, item level ${ilvl}`), basePrice);
    }
    const problem = host.simulator().problemWithStart(B, start);
    return el('div', { class: 'itemcard simstart ' + start.rarity },
      el('small', { class: 'muted' }, 'Starting item '), rarity, el('b', {}, B.item ?? B.name),
      el('small', {}, `${start.rarity}, item level ${ilvl}, the same at every restart`),
      start.mods.map((startMod, index) => startModRow(item, startMod, index)),
      modSelect(B, id => {
        start.mods.push({ id, tier: bestTier(B.byId.get(id), ilvl), fractured: false });
        save();
      }, 'Add a mod'),
      priceLabel,
      problem ? el('p', { class: 'status err small' }, problem) : null,
      el('p', { class: 'muted small' }, builderLink));
  }

  function removeButton(list, index, title) {
    return el('button', { class: 'ghost small', title, onclick: () => {
      list.splice(index, 1);
      save();
    } }, '×');
  }

  function startModRow(item, startMod, index) {
    const mods = state.start.mods;
    const mod = item.B.byId.get(startMod.id);
    if (!mod) {
      return el('div', { class: 'simentry' }, el('span', { class: 'muted' }, 'A mod this base doesn\'t have'), removeButton(mods, index, 'Remove this mod'));
    }
    const tierSelect = el('select', { 'aria-label': 'Tier' });
    for (let t = bestTier(mod, item.ilvl); t >= 0; t--) {
      tierSelect.append(el('option', { value: t, selected: t === startMod.tier }, `${tierLabel(mod, t, item.ilvl)} ${modText(mod, t)}`));
    }
    tierSelect.addEventListener('change', () => {
      startMod.tier = Number(tierSelect.value);
      save();
    });
    return el('div', { class: 'simentry' }, tierSelect, fracturedBox(startMod, 'This mod is fractured'), removeButton(mods, index, 'Remove this mod'));
  }

  function runControls(item, steps) {
    const run = state.run;
    let button = el('button', { class: 'primary', onclick: () => startSimulation(item, steps) }, 'Start simulation');
    if (state.running) {
      button = el('button', { class: 'primary', onclick: stopSimulation }, 'Stop simulation');
    } else if (run && !run.error && run.successes < state.stopAfter && run.steps === steps) {
      button = el('span', {}, button, ' ', el('button', { class: 'ghost', onclick: continueSimulation }, 'Continue simulation'));
    }
    const stopAfter = el('input', { type: 'number', min: 1, max: 1000000, value: state.stopAfter, 'aria-label': 'Stop after this many finished items' });
    stopAfter.addEventListener('change', () => {
      state.stopAfter = Math.max(1, Number(stopAfter.value) || 1);
    });
    return el('div', { class: 'simrun' }, button, el('label', { class: 'small muted' }, ' stop after ', stopAfter, ' finished items'));
  }

  // ---------- running ----------
  function startSimulation(item, steps) {
    const simulator = host.simulator();
    const problem = simulator.problemWithStart(item.B, state.start) ?? simulator.problemWithSequence(item.B, item.ilvl, steps);
    if (problem) {
      state.problem = problem;
      rerender();
      return;
    }
    state.problem = null;
    const fixedStart = state.start.rarity === 'normal' ? null : structuredClone(state.start);
    // A white base the tab can't price is priced here, like a fixed item.
    const ownPrice = fixedStart || !item.basePriceName;
    const startPrice = state.start.price ?? 0;
    const baseName = ownPrice ? SIM_START_NAME : item.basePriceName;
    const priceOf = name => (name === SIM_START_NAME ? startPrice : host.price(name));
    state.run = simulator.createRun(item.B, item.ilvl, steps, { priceOf, baseName, itemsToKeep: SIM_ITEMS_KEPT, start: fixedStart });
    state.simulator = simulator;
    state.mode = 'results';
    continueSimulation();
  }

  function continueSimulation() {
    state.running = true;
    rerender();
    setTimeout(simulateSlice, 0);
  }

  function stopSimulation() {
    state.running = false;
    rerender();
  }

  // Runs for a moment, shows the counts, and goes on in the next moment, so the page stays usable.
  function simulateSlice() {
    const run = state.run;
    if (!state.running || !run) {
      return;
    }
    const sliceEnd = performance.now() + SIM_SLICE_MILLISECONDS;
    let canGoOn = true;
    while (canGoOn && performance.now() < sliceEnd) {
      canGoOn = state.simulator.runFor(run, { actions: SIM_ACTIONS_PER_CHECK, successes: state.stopAfter });
    }
    if (!canGoOn) {
      state.running = false;
    }
    rerender();
    if (state.running) {
      setTimeout(simulateSlice, 0);
    }
  }

  // ---------- the steps ----------
  function configView(item, steps) {
    const simulator = host.simulator();
    const methods = simulator.methodsFor(item.B, item.ilvl);
    const targets = item.targets;
    return el('div', {},
      el('div', { class: 'simhead' },
        el('h3', { class: 'craft-h' }, 'Simulation sequence'),
        targets.length ? el('button', { class: 'ghost small', title: `Adds a condition group with the ${host.builderName}'s mods to the last step`, onclick: () => {
          const group = simulator.newConditionGroup('and');
          group.entries = targets.map(target => ({ id: target.id, minTier: target.minTier }));
          steps[steps.length - 1].conditions.groups.push(group);
          save();
        } }, `Check the ${host.builderName}'s ${targets.length} mods in the last step`) : null,
        el('button', { class: 'ghost small', onclick: () => {
          state.steps = [simulator.newStep()];
          save();
        } }, 'Clear')),
      el('div', { class: 'scroll' }, el('table', { class: 'simsteps' },
        el('thead', {}, el('tr', {}, ['Step', 'Method', 'Conditions', 'Actions'].map(title => el('th', { scope: 'col' }, title)))),
        el('tbody', {}, steps.map((step, index) => stepRow(item, steps, methods, step, index))))),
      el('p', { class: 'center' }, el('button', { class: 'primary', onclick: () => {
        steps.push(simulator.newStep());
        save();
      } }, 'Add sequence step')),
      el('p', { class: 'muted small' }, 'Each step uses its method, then checks its conditions. A step with no condition always succeeds. ',
        ...host.notes, 'A step whose method doesn\'t fit the item stops the run with the item as it was.'));
  }

  function stepRow(item, steps, methods, step, index) {
    const move = offset => {
      const other = index + offset;
      if (other < 0 || other >= steps.length) {
        return;
      }
      [steps[index], steps[other]] = [steps[other], steps[index]];
      save();
    };
    return el('tr', {},
      el('td', { class: 'stepno' }, el('b', {}, String(index + 1)),
        el('div', { class: 'stepmoves' },
          el('button', { class: 'ghost small', title: 'Move up', disabled: index === 0, onclick: () => move(-1) }, '↑'),
          el('button', { class: 'ghost small', title: 'Move down', disabled: index === steps.length - 1, onclick: () => move(1) }, '↓'),
          el('button', { class: 'ghost small', title: 'Remove this step', onclick: () => {
            steps.splice(index, 1);
            if (steps.length === 0) {
              steps.push(host.simulator().newStep());
            }
            save();
          } }, '×'))),
      el('td', {}, methodSelect(item, methods, step)),
      el('td', {}, conditionsCell(item, step)),
      el('td', {}, outcomes(steps, step, index)));
  }

  function methodSelect(item, methods, step) {
    const simulator = host.simulator();
    const chosenKey = simulator.methodKey(step.method);
    const groups = new Map();
    for (const choice of methods) {
      if (!groups.has(choice.group)) {
        groups.set(choice.group, []);
      }
      groups.get(choice.group).push(choice);
    }
    const select = el('select', { 'aria-label': 'Method', class: step.method ? '' : 'missing' },
      el('option', { value: '' }, 'Choose a method'),
      [...groups].map(([group, choices]) => el('optgroup', { label: group },
        choices.map(choice => el('option', { value: simulator.methodKey(choice.method), selected: simulator.methodKey(choice.method) === chosenKey }, choice.label)))));
    select.addEventListener('change', () => {
      step.method = select.value ? JSON.parse(select.value) : null;
      save();
    });
    const bill = step.method ? Object.keys(simulator.methodBill(item.B, step.method)) : [];
    return el('div', { class: 'simmethod' }, select, bill.length ? el('div', { class: 'small muted' }, bill.map(name => el('span', { class: 'simbill' }, host.nameIcon(name), ' ', name))) : null);
  }

  function conditionsCell(item, step) {
    const simulator = host.simulator();
    const groups = step.conditions.groups;
    const addGroup = el('select', { 'aria-label': 'Add a condition group' },
      el('option', { value: '' }, 'Add a condition group'),
      simulator.CONDITION_KINDS.map(kind => el('option', { value: kind }, CONDITION_KIND_LABEL[kind])));
    addGroup.addEventListener('change', () => {
      if (addGroup.value) {
        groups.push(simulator.newConditionGroup(addGroup.value));
        save();
      }
    });
    return el('div', { class: 'simconds' },
      groups.length === 0 ? el('p', { class: 'muted small' }, 'Automatic success') : null,
      groups.map((group, groupIndex) => conditionGroup(item, groups, group, groupIndex)),
      addGroup);
  }

  function conditionGroup(item, groups, group, groupIndex) {
    const kind = el('select', { 'aria-label': 'Group type' }, host.simulator().CONDITION_KINDS.map(value => el('option', { value, selected: value === group.kind }, CONDITION_KIND_LABEL[value])));
    kind.addEventListener('change', () => {
      group.kind = kind.value;
      save();
    });
    let minimum = null;
    if (group.kind === 'count') {
      const input = el('input', { type: 'number', min: 1, max: 12, value: group.min, 'aria-label': 'At least this many' });
      input.addEventListener('change', () => {
        group.min = Math.max(1, Number(input.value) || 1);
        save();
      });
      minimum = el('label', { class: 'small muted' }, 'min ', input);
    }
    const addEntry = modSelect(item.B, id => {
      group.entries.push({ id, minTier: bestTier(item.B.byId.get(id), item.ilvl) });
      save();
    }, 'Add a condition');
    return el('div', { class: 'simgroup' },
      el('div', { class: 'simgrouphead' }, kind, minimum, removeButton(groups, groupIndex, 'Remove this group')),
      group.entries.map((entry, entryIndex) => conditionEntry(item, group, entry, entryIndex)),
      addEntry);
  }

  function conditionEntry(item, group, entry, entryIndex) {
    const mod = item.B.byId.get(entry.id);
    if (!mod) {
      return el('div', { class: 'simentry' }, el('span', { class: 'muted' }, 'A mod this base doesn\'t have'), removeButton(group.entries, entryIndex, 'Remove this condition'));
    }
    const tierSelect = el('select', { 'aria-label': 'Lowest tier' });
    for (let t = bestTier(mod, item.ilvl); t >= 0; t--) {
      tierSelect.append(el('option', { value: t, selected: t === entry.minTier }, `${tierLabel(mod, t, item.ilvl)}+ ${modText(mod, t)}`));
    }
    tierSelect.addEventListener('change', () => {
      entry.minTier = Number(tierSelect.value);
      save();
    });
    return el('div', { class: 'simentry' },
      el('small', { class: 'muted' }, host.sideLabel(mod)), el('span', { class: 'modname' }, mod.text), tierSelect,
      fracturedBox(entry, 'Only a fractured mod counts'),
      removeButton(group.entries, entryIndex, 'Remove this condition'));
  }

  // Ticked: in a condition, only a fractured mod meets it (as after a Fracturing Orb that must hit it); on a fixed
  // starting item, the mod is fractured.
  function fracturedBox(holder, title) {
    const box = el('input', { type: 'checkbox', checked: Boolean(holder.fractured) });
    box.addEventListener('change', () => {
      holder.fractured = box.checked;
      save();
    });
    return el('label', { class: 'check small', title }, box, 'fractured');
  }

  // A list of every mod of the base, by side and source.
  function modSelect(B, onChoose, placeholder) {
    const select = el('select', { 'aria-label': placeholder }, el('option', { value: '' }, placeholder),
      host.modSections.map(([label, fits]) => {
        const mods = B.mods.filter(fits).sort((a, b) => a.text.localeCompare(b.text));
        return mods.length ? el('optgroup', { label }, mods.map(mod => el('option', { value: mod.id }, `${host.sideLabel(mod)} · ${mod.text}`))) : null;
      }));
    select.addEventListener('change', () => {
      if (select.value) {
        const mod = B.mods.find(candidate => String(candidate.id) === select.value);
        onChoose(mod.id);
      }
    });
    return select;
  }

  function outcomes(steps, step, index) {
    const stepOptions = (outcome, choices) => {
      const select = el('select', {}, choices.map(([value, label]) => el('option', { value, selected: value === outcomeValue(outcome) }, label)),
        steps.map((other, otherIndex) => el('option', { value: `step:${otherIndex}`, selected: outcome.kind === 'step' && outcome.step === otherIndex }, `Go to step ${otherIndex + 1}`)));
      select.addEventListener('change', () => {
        if (select.value.startsWith('step:')) {
          outcome.kind = 'step';
          outcome.step = Number(select.value.slice(5));
        } else {
          outcome.kind = select.value;
        }
        save();
      });
      return select;
    };
    const isLast = index === steps.length - 1;
    return el('div', { class: 'simoutcomes' },
      el('div', {}, el('span', { class: 'up small' }, 'On success'),
        stepOptions(step.onSuccess, [['next', isLast ? 'Continue (item finished)' : 'Continue'], ['end', 'End: item finished']])),
      el('div', {}, el('span', { class: 'down small' }, 'On failure'),
        stepOptions(step.onFailure, [['loop', 'Loop: this step again'], ['restart', 'Restart with a new base']])));
  }

  function outcomeValue(outcome) {
    return outcome.kind === 'step' ? `step:${outcome.step}` : outcome.kind;
  }

  // ---------- results ----------
  function resultsView() {
    const run = state.run;
    if (!run) {
      return el('p', { class: 'muted' }, 'No simulation yet: set up the steps and start one.');
    }
    const simulator = state.simulator;
    const parts = [];
    if (run.error) {
      parts.push(el('div', { class: 'status err' }, el('b', {}, 'Sequencing error. '), `Step ${run.error.step + 1}: ${run.error.message}`),
        itemCard(run.B, run.error.item, 'Item before the error'));
    }
    parts.push(el('p', { class: state.running ? 'working' : 'muted', 'aria-live': 'polite' },
      `${fmtN(run.totalActions)} actions simulated, ${fmtN(run.successes)} items finished`, state.running ? '…' : '.'));
    parts.push(el('h3', { class: 'craft-h' }, 'Results per step'),
      el('div', { class: 'scroll' }, el('table', { class: 'cmp' },
        el('thead', {}, el('tr', {}, ['Step', 'Method', 'Actions', 'Passed', 'Pct.', 'Ratio'].map((title, i) => el('th', { scope: 'col', class: i === 1 ? 'l' : '' }, title)))),
        el('tbody', {}, run.steps.map((step, i) => {
          const share = run.actions[i] ? run.passed[i] / run.actions[i] : 0;
          return el('tr', {}, el('td', {}, String(i + 1)), el('td', { class: 'l' }, simulator.methodLabel(run.B, run.ilvl, step.method)),
            el('td', {}, fmtN(run.actions[i])), el('td', {}, fmtN(run.passed[i])),
            el('td', {}, run.actions[i] ? `${(share * 100).toFixed(3)}%` : '–'),
            el('td', {}, run.passed[i] ? `1 / ${fmtN(Math.round(run.actions[i] / run.passed[i]))}` : 'N/A'));
        })))));
    if (run.successes > 0) {
      const total = simulator.totalPerSuccess(run);
      const rows = simulator.costsPerSuccess(run);
      const priced = name => name === SIM_START_NAME ? (state.start.price ?? 0) > 0 : host.hasPrice(name);
      parts.push(el('h3', { class: 'craft-h' }, 'Costs per finished item'),
        el('div', { class: 'scroll' }, el('table', { class: 'cmp' },
          el('thead', {}, el('tr', {}, ['Currency', '# used', host.unitName, 'Divine Orbs'].map((title, i) => el('th', { scope: 'col', class: i ? '' : 'l' }, title)))),
          el('tbody', {}, rows.map(row => el('tr', {}, el('td', { class: 'l' }, host.nameIcon(row.name), ' ', row.name, priced(row.name) ? null : el('small', { class: 'muted' }, ' (no price)')),
            el('td', {}, row.perSuccess.toFixed(2)), el('td', {}, inUnit(row.cost)), el('td', {}, inDivines(row.cost)))),
          el('tr', { class: 'cur' }, el('td', { class: 'l' }, el('b', {}, 'Total per finished item')), el('td', {}),
            el('td', {}, el('b', { class: 'gold' }, inUnit(total))), el('td', {}, inDivines(total))),
          el('tr', {}, el('td', { class: 'l' }, 'Cheapest craft'), el('td', {}), el('td', {}, inUnit(run.cheapest)), el('td', {}, inDivines(run.cheapest))),
          el('tr', {}, el('td', { class: 'l' }, 'Costliest craft'), el('td', {}), el('td', {}, inUnit(run.costliest)), el('td', {}, inDivines(run.costliest)))))),
        el('p', { class: 'muted small' }, 'A craft is everything from one finished item to the next, the bases thrown away included. Prices are the tab\'s own, the ones its plans use.'));
    }
    return el('div', {}, parts);
  }

  // The costs table shows both units side by side, so each column keeps its own (the tabs' money() switches units).
  function inUnit(amount) {
    if (!isFinite(amount)) {
      return '–';
    }
    return amount < 10 ? amount.toFixed(2) : fmtN(Math.round(amount));
  }

  function inDivines(amount) {
    const divine = host.divinePrice();
    if (!divine || !isFinite(amount)) {
      return '–';
    }
    return (amount / divine).toFixed(3);
  }

  // One mod on an item card: its text and tier, or "Veiled prefix" for a PoE 1 veiled mod not yet unveiled.
  function itemModLine(item, x) {
    const classes = [];
    if (x.crafted) {
      classes.push('crafted');
    }
    if (x.frac) {
      classes.push('frac');
    }
    if (!x.m) {
      return el('li', { class: classes.join(' ') }, el('i', {}, `Veiled ${AFFIX_SIDE_WORDS[x.side]}`));
    }
    const fracturedNote = x.frac ? ', fractured' : '';
    return el('li', { class: classes.join(' ') }, modText(x.m, x.t),
      el('small', { class: 'muted' }, ` ${tierLabel(x.m, x.t, item.ilvl)}${host.itemMarks(x)}${fracturedNote}`));
  }

  function itemCard(B, item, title) {
    const sideLists = [];
    for (const side of Object.keys(AFFIX_SIDE_WORDS)) {
      const mods = item.mods.filter(x => x.side === side);
      sideLists.push(el('ul', { class: 'mods' }, mods.map(x => itemModLine(item, x))));
    }
    return el('div', { class: 'itemcard ' + item.rarity },
      el('small', { class: 'muted' }, title), el('b', {}, B.item ?? B.name), el('small', {}, ` ${item.rarity}, item level ${item.ilvl}`),
      sideLists);
  }

  function itemsView() {
    const run = state.run;
    if (!run || run.items.length === 0) {
      return el('p', { class: 'muted' }, 'No items finished yet.');
    }
    return el('div', {}, el('h3', { class: 'craft-h' }, `Finished items (the first ${run.items.length})`),
      el('div', { class: 'simitems' }, run.items.map((kept, i) => itemCard(run.B, kept.item, `Item #${i + 1}, ${host.money(kept.cost)}`))));
  }

  function instructionsView(item, steps) {
    const list = host.simulator().instructions(item.B, item.ilvl, steps);
    const text = list.map((step, i) => `${i + 1}. ${step.title}\n${step.lines.map(line => '   ' + line).join('\n')}`).join('\n');
    return el('div', {},
      el('p', {}, el('button', { class: 'ghost small', onclick: () => navigator.clipboard?.writeText(text) }, 'Copy to clipboard')),
      el('ol', { class: 'siminstructions' }, list.map(step => el('li', {}, el('b', {}, step.title), step.lines.map(line => el('div', {}, line))))));
  }

  return { view };
}

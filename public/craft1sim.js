// The simulator's PoE 1 rules: the methods a step of the Crafting tab's simulator can use, and what each does
// (craft.js's apply, the Workbench's engine). The flow (steps, conditions, outcomes, costs) is craftsim.js, shared
// with PoE 2: only the currencies differ.
//
// A method is { action, ...arg } as plain data, so a sequence can be saved: an essence or a bench craft names its
// mod by id and tier, a fossil reforge its fossils by name. Veiled Chaos and Veiled Exalted Orbs unveil straight
// away and keep a mod some condition wants when one is offered (else the first), as the Well of Souls does in PoE 2.
//
// Left out, as they need a second item or a choice the steps can't make: Awakener's Orb, the Recombinator, the
// Allflame bench (Vesper isn't in the game). Pure functions: runs in Node too (npm run test:craftsim).
import {
  ACTION_CURRENCY, ASPECTS, CUR, EMBER_MAX_TIER, ELDRITCH_TIERS, FRACTURE, HARVEST_ADD, HARVEST_INFLUENCE, HARVEST_MORE_LIKELY, HARVEST_REFORGE,
  INFLUENCES, INFLUENCE_RANDOMISE, RES_SWAP, RES_SWAP_AMOUNT, RUTHLESS_BANNED, SACRED, actionAllowedOn, apply as applyAction,
  essenceChoices, essenceName, harvestBill, harvestText, influenceExalt, lifeforce, modText, newItem,
} from './craft.js';
import { AFFIX_SIDE_WORDS, ELEMENT_LABELS } from './definitions.js';
import { addBills, simulatorFor } from './craftsim.js';

const SIDE_WORD = AFFIX_SIDE_WORDS;
const BASIC = [
  ['transmute', 'Orb of Transmutation'], ['alt', 'Orb of Alteration'], ['aug', 'Orb of Augmentation'], ['regal', 'Regal Orb'],
  ['alch', 'Orb of Alchemy'], ['chaos', 'Chaos Orb'], ['exalt', 'Exalted Orb'], ['annul', 'Orb of Annulment'],
  ['scour', 'Orb of Scouring'], ['fracture', FRACTURE],
];

// context = { fossils (the index's fossil list), essenceLevels (the index's), ruthless, infl (the item's influences) }
export function poe1Simulator(context = {}) {
  const fossils = context.fossils ?? [];
  const ruthless = Boolean(context.ruthless);
  const influences = context.infl ?? [];

  // ---------- the methods a step can use ----------
  // Every method the base allows, grouped as the Workbench groups them: [{ group, label, method }].
  function methodsFor(B, ilvl) {
    const methods = [];
    const add = (group, label, method) => {
      if (!actionAllowedOn(B, method.action)) {
        return;
      }
      if (ruthless && RUTHLESS_BANNED.has(currencyOf(B, method))) {
        return;
      }
      methods.push({ group, label, method });
    };
    const magicOnly = Boolean(B.magicOnly);
    for (const [action, label] of BASIC) {
      add('Basic', label, { action });
    }
    addEssences(B, add);
    if (B.info?.fossil) {
      for (const fossil of fossils) {
        add('Fossils', `${fossil.name} (in a resonator)`, { action: 'fossil', fossils: [fossil.name] });
      }
    }
    if (!magicOnly) {
      add('Veiled', 'Veiled Chaos Orb, then unveil', { action: 'vchaos', unveil: true });
      add('Veiled', 'Veiled Exalted Orb, then unveil', { action: 'vexalt', unveil: true });
    }
    if (!ruthless && !magicOnly) {
      addHarvest(add);
      addInfluence(add);
      addBench(B, ilvl, add);
      addBeasts(B, add);
    }
    if (B.info?.eldritch) {
      addEldritch(add);
    }
    return methods;
  }

  // The essences as the Workbench offers them (craft.js, essenceChoices).
  function addEssences(B, add) {
    for (const choice of essenceChoices(B, context.essenceLevels)) {
      add('Essences', `${choice.name}: ${modText(choice.m, choice.t)}`, { action: 'essence', id: choice.m.id, tier: choice.t });
    }
  }

  function addHarvest(add) {
    for (const tag of Object.keys(HARVEST_REFORGE)) {
      add('Harvest', `Reforge ${tag} (${harvestText(tag)})`, { action: 'harvest', tag });
    }
    for (const tag of Object.keys(HARVEST_ADD)) {
      const [colour, amount] = HARVEST_ADD[tag];
      add('Harvest', `Add a ${tag} mod, removing another (${amount} ${colour} Lifeforce + 1 Sacred)`, { action: 'hadd', tag });
    }
    add('Harvest', `Reforge, the same mod types more likely (${HARVEST_MORE_LIKELY[1]} ${HARVEST_MORE_LIKELY[0]} Lifeforce)`, { action: 'hmore' });
    for (const element of ELEMENT_LABELS) {
      add('Harvest', `Another resistance into ${element} (${RES_SWAP_AMOUNT} ${RES_SWAP[element]} Lifeforce)`, { action: 'hswap', element });
    }
    for (const element of ELEMENT_LABELS) {
      add('Harvest', `An elemental damage mod into ${element} (with Crystallised Rancour)`, { action: 'hdswap', element });
    }
  }

  function addInfluence(add) {
    if (influences.length === 0) {
      for (const influence of INFLUENCES) {
        add('Influence', influenceExalt(influence), { action: 'iexalt', influence });
      }
      return;
    }
    add('Influence', `Randomise the influence and reforge (${INFLUENCE_RANDOMISE[1]} ${INFLUENCE_RANDOMISE[0]} Lifeforce)`, { action: 'hinfl' });
    add('Influence', `Reforge with an influenced mod (${HARVEST_INFLUENCE[1]} ${HARVEST_INFLUENCE[0]} Lifeforce + 1 Sacred)`, { action: 'hinflref' });
    add('Influence', 'Orb of Dominance', { action: 'dominance' });
  }

  function addBench(B, ilvl, add) {
    for (const mod of B.mods) {
      if (mod.src !== 'bench' || (mod.affix !== 'p' && mod.affix !== 's')) {
        continue;
      }
      for (let tier = 0; tier < mod.tiers.length; tier++) {
        if (mod.tiers[tier].ilvl <= ilvl) {
          add('Crafting bench', `${mod.meta ? '★ ' : ''}${modText(mod, tier)} (${SIDE_WORD[mod.affix]})`, { action: 'bench', id: mod.id, tier });
        }
      }
    }
    add('Crafting bench', 'Remove crafted mods', { action: 'unbench' });
  }

  function addBeasts(B, add) {
    add('Beasts', 'Imprint (Craicic Chimeral, a magic item)', { action: 'imprint' });
    add('Beasts', 'Restore the imprint', { action: 'restore' });
    add('Beasts', 'A prefix becomes a suffix (Farric Wolf Alpha)', { action: 'wolf' });
    add('Beasts', 'A suffix becomes a prefix (Farric Lynx Alpha)', { action: 'lynx' });
    add('Beasts', 'Wild Bristle Matron (a random metamod)', { action: 'matron' });
    if (B.info?.group !== 1) {
      for (const [beast, aspect] of Object.entries(ASPECTS)) {
        add('Beasts', `Aspect of the ${aspect} (${beast})`, { action: 'aspect', beast });
      }
    }
  }

  function addEldritch(add) {
    for (let tier = 0; tier <= EMBER_MAX_TIER; tier++) {
      add('Eldritch', `${ELDRITCH_TIERS[tier]} Eldritch Ember (Searing Exarch implicit)`, { action: 'ember', tier });
      add('Eldritch', `${ELDRITCH_TIERS[tier]} Eldritch Ichor (Eater of Worlds implicit)`, { action: 'ichor', tier });
    }
    add('Eldritch', CUR.echaos, { action: 'echaos' });
    add('Eldritch', CUR.eexalt, { action: 'eexalt' });
    add('Eldritch', CUR.eannul, { action: 'eannul' });
    add('Eldritch', CUR.conflict, { action: 'conflict' });
  }

  // ---------- using a method ----------
  // craft.js's argument for the method.
  function argumentFor(B, method) {
    switch (method.action) {
      case 'essence': {
        const mod = B.byId.get(method.id);
        return { mod, tier: method.tier, name: essenceName(mod, method.tier, context.essenceLevels) };
      }
      case 'fossil':
        return { fossils: fossils.filter(fossil => method.fossils.includes(fossil.name)), ruthless };
      case 'bench':
        return { mod: B.byId.get(method.id), tier: method.tier };
      case 'harvest':
      case 'hadd':
        return method.tag;
      case 'hswap':
      case 'hdswap':
        return method.element;
      case 'iexalt':
        return method.influence;
      case 'aspect':
        return method.beast;
      case 'ember':
      case 'ichor':
        return method.tier;
      default:
        return null;
    }
  }

  // Unveiling: a mod some condition wants when one is offered, otherwise the first.
  function unveil(item, helper, spent) {
    const offered = applyAction(item, 'unveil', null, helper.rnd);
    if (!offered.ok || !item.veilOptions) {
      return;
    }
    addBills(spent, offered.spent);
    const wanted = item.veilOptions.findIndex(mod => helper.isWanted({ m: mod, t: 0 }));
    const picked = applyAction(item, 'unveilPick', Math.max(0, wanted), helper.rnd);
    addBills(spent, picked.spent);
  }

  function apply(item, method, helper) {
    const result = applyAction(item, method.action, argumentFor(item.B, method), helper.rnd);
    if (!result.ok) {
      return { ok: false, message: result.msg };
    }
    const spent = addBills({}, result.spent);
    if (method.unveil) {
      unveil(item, helper, spent);
    }
    return { ok: true, message: result.msg, spent };
  }

  // ---------- what a method costs ----------
  // The currency a method is known by (Ruthless leaves some out).
  function currencyOf(B, method) {
    if (method.action === 'iexalt') {
      return influenceExalt(method.influence);
    }
    return ACTION_CURRENCY[method.action] ?? null;
  }

  // What one use costs, for the step's row.
  function methodBill(B, method) {
    switch (method.action) {
      case 'essence': {
        const mod = B.byId.get(method.id);
        return mod ? { [essenceName(mod, method.tier, context.essenceLevels)]: 1 } : {};
      }
      case 'fossil':
        return Object.fromEntries(method.fossils.map(name => [name, 1]));
      case 'bench':
        return { ...(B.byId.get(method.id)?.cost?.[method.tier] ?? {}) };
      case 'harvest':
        return harvestBill(method.tag);
      case 'hadd': {
        const [colour, amount] = HARVEST_ADD[method.tag];
        return { [lifeforce(colour)]: amount, [SACRED]: 1 };
      }
      case 'hmore':
        return { [lifeforce(HARVEST_MORE_LIKELY[0])]: HARVEST_MORE_LIKELY[1] };
      case 'hswap':
      case 'hdswap':
        return { [lifeforce(RES_SWAP[method.element])]: RES_SWAP_AMOUNT };
      case 'ember':
        return { [`${ELDRITCH_TIERS[method.tier]} Eldritch Ember`]: 1 };
      case 'ichor':
        return { [`${ELDRITCH_TIERS[method.tier]} Eldritch Ichor`]: 1 };
      case 'aspect':
        return { [method.beast]: 1 };
      default: {
        const currency = currencyOf(B, method);
        return currency ? { [currency]: 1 } : {};
      }
    }
  }

  // A magic item holds one prefix and one suffix, a rare the base's limits (an experimented base item's own).
  function affixLimits(B, rarity) {
    if (rarity === 'magic') {
      return { p: 1, s: 1 };
    }
    return { p: B.max.p, s: B.max.s };
  }

  function markStartMod(placed, mod) {
    if (mod.src === 'bench') {
      placed.crafted = true;
    }
  }

  return simulatorFor({
    methodsFor,
    apply,
    methodBill,
    affixLimits,
    newItem: (B, ilvl, rarity) => newItem(B, { ilvl, infl: influences, rarity }),
    markStartMod,
  });
}

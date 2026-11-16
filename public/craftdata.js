// The Crafting area's API: its data (mod index, prepared bases) and its prices, for the
// Crafting tabs (crafting.js, and crafting2.js for PoE 2) and for every other area that prices a craft (the Build
// maker's rare items, rareprice.js). Each base is fetched and prepared once, and a
// currency's crafting price is worked out in one place, so a plan costs the same whichever
// tab asked for it. The planning itself is craft.js (run in craft-worker.js).
import * as C from './craft.js';
import { EXALTED, currencyNames, isSpecialItem, withEssences } from './craft2.js';
import { basePriceName } from './craft2plan.js';

const DATA = 'data/craft/';
// Each game's files: its index and the folder its bases are in. PoE 2's bases also carry what essences do there.
const GAMES = {
  poe1: { index: DATA + 'index-poe1.json', baseFolder: DATA, prepare: (raw, index) => C.prepareBase(raw, index) },
  poe2: { index: DATA + 'poe2/index.json', baseFolder: DATA + 'poe2/', prepare: (raw, index) => withEssences(C.prepareBase(raw, index), raw) },
};

function emptyGameData() {
  return {
    index: null, indexLoading: null,
    bases: new Map(),   // base id -> promise of the prepared base
    ready: new Map(),   // base id -> the prepared base, once loaded
  };
}
const gameData = { poe1: emptyGameData(), poe2: emptyGameData() };
// 'main' | 'ruthless' | 'poe2' -> the visitor's price overrides (live object)
const overridesByEconomy = new Map();

// ---------- data ----------
// Whether a base item's implicit stops a mod rolling on it (Blasting Wand: "Cannot roll Caster Modifiers"), by the
// crafting engine's own rule, for areas that choose mods without the engine (the Build maker's gear solver).
// mod: { src, tags }.
export function craftBaseBlocks(baseItem, mod) {
  return C.baseBlocks(baseItem, mod);
}

// (game: 'poe1', the default, or 'poe2'.)
export function loadCraftIndex(game = 'poe1') {
  const D = gameData[game];
  const file = GAMES[game].index;
  if (D.indexLoading === null) {
    D.indexLoading = fetch(file).then(response => {
      if (!response.ok) {
        throw new Error(file + ' is missing (run the craft data scripts: npm run craft:build)');
      }
      return response.json();
    }).then(index => {
      D.index = index;
      return index;
    });
    // A failed load can be tried again on the next call.
    D.indexLoading.catch(() => {
      D.indexLoading = null;
    });
  }
  return D.indexLoading;
}

export function craftIndexNow(game = 'poe1') {
  return gameData[game].index;
}

// A base's mods, prepared for the planner (C.prepareBase), fetched once for every tab.
export function loadCraftBase(baseId, game = 'poe1') {
  const D = gameData[game];
  if (!D.bases.has(baseId)) {
    const loading = loadCraftIndex(game).then(index => {
      return fetch(GAMES[game].baseFolder + 'base-' + baseId + '.json').then(response => response.json()).then(raw => {
        const prepared = GAMES[game].prepare(raw, index);
        D.ready.set(baseId, prepared);
        return prepared;
      });
    });
    D.bases.set(baseId, loading);
  }
  return D.bases.get(baseId);
}

export function craftBaseNow(baseId, game = 'poe1') {
  return gameData[game].ready.get(baseId) ?? null;
}

// The rare-gear affixes the Build maker's gear solver uses (data/craft/gear-poe1.json, made
// from this area's mod data by scripts/build_gear_mods.py), or null where the site was built
// without the crafting data: the builds then use the engine's fixed gear figures.
export function loadCraftGear() {
  return loadGearFile('gear-poe1.json');
}

// The same for PoE 2's Build maker, built by scripts/build_poe2_builds.py: its bases and affix pools, or null.
export function loadCraftGear2() {
  return loadGearFile('gear-poe2.json');
}

async function loadGearFile(name) {
  try {
    const response = await fetch(DATA + name);
    if (!response.ok) {
      return null;
    }
    return await response.json();
  } catch (error) {
    return null;
  }
}

// ---------- prices ----------
// The visitor's own prices from the Crafting tabs, one set per economy ('main', 'ruthless', 'poe2'; true and false
// stand for Ruthless and main): a number, or 'off' for a currency they'd rather not use. The object is shared and live,
// so a price typed on the Crafting tab reaches the Build maker straight away; whoever
// changes it saves it with saveCraftOverrides.
const STORE_KEYS = { main: 'craftPrices', ruthless: 'craftPricesRuthless', poe2: 'craftPricesPoe2' };

function economyName(economy) {
  if (economy === 'poe2') {
    return 'poe2';
  }
  return economy === true || economy === 'ruthless' ? 'ruthless' : 'main';
}

export function craftOverrides(store, economy) {
  const name = economyName(economy);
  if (!overridesByEconomy.has(name)) {
    const saved = store.get(STORE_KEYS[name], {});
    overridesByEconomy.set(name, saved && typeof saved === 'object' ? saved : {});
  }
  return overridesByEconomy.get(name);
}

export function saveCraftOverrides(store, economy) {
  store.set(STORE_KEYS[economyName(economy)], craftOverrides(store, economy));
}

// A currency's crafting price and where it came from ({ v, src }), in the economy's unit
// (Chaos, Alchemy on the Ruthless tab, Exalted in PoE 2). In order: the visitor's own price ('off' leaves
// the currency out of plans), the unit itself, the exchange, the realm's main league (an estimate, with
// the league's name as `league`: another league's price, but today's), then the tab's saved estimates.
// Estimates are in Chaos, converted at the economy's Chaos price on Ruthless; PoE 2's are in Exalted.
//   context: { store, game ('poe1' by default), ruthless, economy (the Economy API, economy.js), realm,
//              mainLeague ({ economy, league() }, may be missing) }
export function craftPriceInfo(name, context) {
  const isPoe2 = context.game === 'poe2';
  const overrides = craftOverrides(context.store, isPoe2 ? 'poe2' : context.ruthless);
  if (overrides[name] === 'off') {
    return { v: NaN, src: 'not used' };
  }
  if (overrides[name] != null) {
    return { v: overrides[name], src: 'yours' };
  }
  let unit = context.ruthless ? C.CUR.alch : C.CUR.chaos;
  if (isPoe2) {
    unit = EXALTED;
  }
  if (name === unit) {
    return { v: 1, src: 'exchange' };
  }
  // A game's currencies are only priced by its own exchange.
  const exchangeKnown = context.economy && (context.realm === 'poe2') === isPoe2;
  const exchange = exchangeKnown ? context.economy.price(name) : null;
  if (exchange) {
    return { v: exchange, src: 'exchange' };
  }
  const mainLeague = exchangeKnown ? context.mainLeague : null;
  const elsewhere = mainLeague?.economy.price(name);
  if (elsewhere) {
    return { v: elsewhere * chaosEstimateScale(context), src: 'estimate', league: mainLeague.league() };
  }
  if (isPoe2) {
    const chaos = exchangeKnown ? context.economy.price('Chaos Orb') || mainLeague?.economy.price('Chaos Orb') : null;
    return poe2Estimate(name, chaos);
  }
  const estimate = C.FARMED_PRICES[name] ?? gameData.poe1.index?.fallbackPrices?.[name];
  if (estimate != null) {
    return { v: estimate * chaosEstimateScale(context), src: 'estimate' };
  }
  return { v: NaN, src: 'unknown' };
}

// What turns an estimate into the economy's unit: a Chaos Orb's price in Alchemy on Ruthless, else nothing to do.
function chaosEstimateScale(context) {
  if (!context.ruthless) {
    return 1;
  }
  return context.economy?.price(C.CUR.chaos) ?? 1 / 3;
}

// Where a price came from, in words, for the "Prices used" lists.
export function priceSourceText(info) {
  return info.league ? `${info.src} (${info.league})` : info.src;
}

// A white base isn't on the exchange: an estimate to edit. A player found the cheapest 100 of 1,500 white item level 82
// maces listed at 1 Chaos Orb each (trade site, 2026-12-20). Without an exchange price for that: what it was then, in
// Exalted. Bases with other affix limits (Dusk Ring, ...) are rarer, and their price is a guess.
const PLAIN_BASE_IN_CHAOS = 1;
const CHAOS_ESTIMATE = 15;
const SPECIAL_BASE_ESTIMATE = 20;

function poe2Estimate(name, chaosPrice) {
  const index = gameData.poe2.index;
  if (name.startsWith('Normal ')) {
    const isSpecial = Boolean(index) && isSpecialItem(index, name.slice('Normal '.length));
    const plainBase = PLAIN_BASE_IN_CHAOS * (chaosPrice || CHAOS_ESTIMATE);
    return { v: isSpecial ? Math.max(SPECIAL_BASE_ESTIMATE, plainBase) : plainBase, src: 'estimate' };
  }
  const estimate = index?.fallbackPrices?.[name];
  return estimate != null ? { v: estimate, src: 'estimate' } : { v: NaN, src: 'unknown' };
}

// Every currency and item name the planner might ask a price for, on this base.
export function plannerPriceNames(B, index) {
  const names = new Set([...Object.keys(index.fallbackPrices ?? {}), ...Object.values(C.CUR), ...C.RESONATORS, ...C.ALCH_RESONATORS, C.FRACTURE, 'Mirror of Kalandra',
    ...index.fossils.map(f => f.name), C.DUST, C.GOLD]);
  for (const t of C.ELDRITCH_TIERS) {
    names.add(`${t} Eldritch Ember`);
    names.add(`${t} Eldritch Ichor`);
  }
  for (const c of ['Wild', 'Vivid', 'Primal']) {
    names.add(C.lifeforce(c));
  }
  for (const n of [...C.INFLUENCES.map(C.influenceExalt), C.HK_LOCK, C.SACRED, C.RANCOUR, C.SULPHUR, C.MATRON, C.AWAKENER, ...C.HK_SETUP]) {
    names.add(n);
  }
  const L = index.essenceLevels;
  for (const m of B.mods) {
    if (m.src === 'essence' && m.essence) {
      m.tiers.forEach((_, t) => names.add(C.essenceName(m, t, L)));
    }
  }
  return names;
}

// Every price the planner might ask for, looked up once and sent to the worker, with how
// much the exchange trades (an hour) and lists: the planner prices up what a plan needs
// beyond it.
export function plannerPriceSnapshot(B, context) {
  const prices = {};
  const supply = {};
  for (const name of plannerPriceNames(B, gameData.poe1.index)) {
    const value = craftPriceInfo(name, context).v;
    if (!isFinite(value)) {
      continue;
    }
    prices[name] = value;
    const exchangeKnown = context.economy && context.realm !== 'poe2';
    const traded = exchangeKnown ? context.economy.volume(name) : null;
    if (traded && traded.perHour > 0) {
      supply[name] = { perHour: traded.perHour, stock: traded.stock };
    }
  }
  return { prices, supply };
}

// The same for the PoE 2 planner: { name: price in Exalted } of every currency it could use on these bases.
export function poe2PriceSnapshot(variants, ilvl, context) {
  const prices = {};
  for (const B of variants) {
    for (const name of [...currencyNames(B, ilvl), basePriceName(B)]) {
      const value = craftPriceInfo(name, context).v;
      if (isFinite(value)) {
        prices[name] = value;
      }
    }
  }
  return prices;
}

// ---------- planning for other areas ----------
// The cheapest plan that reaches these affixes on a base, planned by the Crafting tab's
// planner (craft.js in craft-worker.js) with the Crafting tab's prices and options:
// resolves to { cost, name } (cost in Chaos), or rejects with why there is none. The
// planner runs without fossils (the Crafting tab's "Without fossils" half, "prefixes first"
// and "suffixes first"): on the endgame rares tried, a plan with fossils never came out
// cheaper, and it takes longer. One plan at a time; the caller queues.
//   request: { baseId, affixes: [{ id, minTier }], ilvl }
//   context: as craftPriceInfo's (main economy only)
const planner = { worker: null, jobId: 0 };

export async function cheapestCraftPlan(request, context) {
  const index = await loadCraftIndex();
  const B = C.forBaseItem(await loadCraftBase(request.baseId), null, index);
  const targets = [];
  for (const affix of request.affixes) {
    if (B.byId.get(affix.id)) {
      targets.push({ id: affix.id, minTier: affix.minTier, crafted: false, frac: false });
    }
  }
  const savedOptions = context.store.get('craftOptions', {}) || {};
  const message = {
    baseId: request.baseId, bitem: null, ilvl: request.ilvl, infl: [], useFractured: true, start: null,
    ...plannerPriceSnapshot(B, context), options: { ...C.DEFAULT_OPTIONS, ...savedOptions, ruthless: false },
    targets, phase: 'base', sideOrder: false, sidePlans: true,
  };
  const plans = await runPlanner(message);
  const best = cheapestWorkingPlan(plans);
  if (!best) {
    throw new Error('no plan reaches these affixes');
  }
  return { cost: best.cost, name: best.name };
}

function runPlanner(message) {
  planner.worker ??= new Worker('craft-worker.js', { type: 'module' });
  planner.jobId += 1;
  const id = planner.jobId;
  return new Promise((resolve, reject) => {
    planner.worker.onmessage = event => {
      const data = event.data;
      if (data.id !== id || data.progress || data.plan) {
        return; // progress and previews: only the finished list counts
      }
      if (data.error) {
        reject(new Error(data.error));
        return;
      }
      resolve(data.plans);
    };
    planner.worker.onerror = event => {
      planner.worker = null;
      reject(new Error(event.message || 'the crafting planner crashed'));
    };
    planner.worker.postMessage({ id, ...message });
  });
}

// The cheapest plan that works, from the worker's finished list.
function cheapestWorkingPlan(plans) {
  let best = null;
  for (const plan of plans || []) {
    if (plan.hidden || !plan.ok || !isFinite(plan.cost)) {
      continue;
    }
    if (best === null || plan.cost < best.cost) {
      best = plan;
    }
  }
  return best;
}

// Flask crafting for the Build maker (2026-12-01): a prefix and a suffix on each utility flask the generator plans,
// and on its life flask. The affixes are the Crafting tab's data (Craft of Exile's flask pools, read by
// scripts/build_gear_mods.py into public/data/craft/gear-poe1.json, "flasks"); without that data flasks stay plain.
//
// A flask affix does one or more of three things (scripts/build_gear_mods.py, read_flask_tier):
// - "local": it changes the flask (duration, effect, charges per use, charge recovery; the life flask's amount,
//   recovery rate and instant share), which public/buildgen.js turns into the buff's uptime or the life it recovers;
// - "buff": lines "during Effect", counted like the flask's own buff, at its uptime;
// - "immunity": ailments the flask makes you immune to.
// The engine doesn't measure ailments on you, so immunities are a need, placed first like the gear solver caps
// resistances before it fills by score (public/buildgear.js, meetNeeds); every other affix is chosen by score.

// Flask affixes at the best tier an item level 84 flask rolls, like the rare gear's top tier (buildgear.js,
// ITEM_LEVEL). Flasks are magic items crafted with cheap currency (alterations, or the Harvest and bench crafts), so
// the top tier is what a player ends with, at every gear level.
const ITEM_LEVEL = 84;

// The ailments a player covers with flask suffixes, in the order the generator covers them while suffixes are left.
// Our judgement as players: bleeding first because the life flask's suffix covers it at no cost (it is drunk when
// hit, which is when bleeding starts), freeze next because a frozen character can't act, then ignite, poison and shock.
// Chill comes with freeze (one affix holds both) and corrupted blood with bleeding.
export const FLASK_AILMENTS = ['bleed', 'freeze', 'ignite', 'poison', 'shock'];

// The build's own lines that already make it immune ("Cannot be Frozen": scripts/mechanics_vocabulary.py, FLAG_PHRASES),
// by the flag each one reads as.
export const IMMUNITY_FLAGS = { freezeImmune: 'freeze', bleedImmune: 'bleed', igniteImmune: 'ignite',
  poisonImmune: 'poison', shockImmune: 'shock' };

// Which pool a utility flask rolls from: Silver and Iron Flasks have their own (Iron Flask rolls Ward instead of
// Armour or Evasion), every other utility flask the common one.
const FLASK_POOL_OF = { 'Silver Flask': 'silver', 'Iron Flask': 'iron' };

const NO_LOCAL = Object.freeze({ duration: 0, durationMore: 1, effect: 0, chargesPerUse: 0, chargeRecovery: 0,
  amountRecovered: 0, recoveryRate: 0, instantShare: 0 });

// The flask data, prepared once: each pool's prefixes and suffixes at their top tier. Tiers with a line left unread
// are never chosen. null without the data.
export function prepareFlaskCrafts(gearData) {
  if (!gearData || !gearData.flasks) {
    return null;
  }
  const pools = {};
  for (const [kind, pool] of Object.entries(gearData.flasks)) {
    pools[kind] = { kind, craftBase: pool.craftBase, name: pool.name, prefixes: [], suffixes: [] };
    for (const mod of pool.mods) {
      const affix = topAffixOf(mod);
      if (affix === null) {
        continue;
      }
      if (affix.affix === 'p') {
        pools[kind].prefixes.push(affix);
      } else {
        pools[kind].suffixes.push(affix);
      }
    }
  }
  return pools;
}

function topAffixOf(mod) {
  const rollable = mod.tiers.filter(tier => tier[0] <= ITEM_LEVEL && tier[1] > 0);
  if (rollable.length === 0) {
    return null;
  }
  const [itemLevel, , read, tierIndex, shown] = rollable[rollable.length - 1];
  if (read.unread) {
    return null;
  }
  return { id: mod.id, affix: mod.affix, groups: mod.groups || [], itemLevel, tierIndex, shown, tier: 1,
    local: read.local || {}, buff: read.buff || [], immunity: read.immunity || [] };
}

// The pool a utility flask rolls from.
export function flaskPoolOf(flaskName, pools) {
  const kind = FLASK_POOL_OF[flaskName] || 'utility';
  return pools[kind] || null;
}

// What a crafted flask's affixes do to the flask itself, summed over its prefix and suffix.
export function craftLocalOf(craft) {
  if (!craft) {
    return NO_LOCAL;
  }
  const local = { ...NO_LOCAL };
  for (const affix of affixesOf(craft)) {
    for (const [field, value] of Object.entries(affix.local)) {
      if (field === 'durationMore') {
        local.durationMore *= value;
      } else if (field in local) {
        local[field] += value;
      }
    }
  }
  return local;
}

// The buff lines a crafted flask's affixes add.
export function craftBuffOf(craft) {
  const effects = [];
  for (const affix of affixesOf(craft)) {
    effects.push(...affix.buff);
  }
  return effects;
}

// The ailments a crafted flask's affixes make you immune to.
export function craftImmunitiesOf(craft) {
  const ailments = [];
  for (const affix of affixesOf(craft)) {
    ailments.push(...affix.immunity);
  }
  return ailments;
}

function affixesOf(craft) {
  const affixes = [];
  if (craft && craft.prefix) {
    affixes.push(craft.prefix);
  }
  if (craft && craft.suffix) {
    affixes.push(craft.suffix);
  }
  return affixes;
}

// ---------- choosing the affixes ----------
// The build with every flask crafted: first the immunities it still lacks (covered: the ailments its other pieces
// already make it immune to), each on the free suffix where it costs the least score, then each flask's prefix and
// remaining suffix by score. A flask keeps an empty side when no affix there raises the score.
export function withCraftedFlasks(build, pools, scoreOf, covered) {
  if (!pools) {
    return build;
  }
  let current = withPlainFlasks(build);
  current = withImmunities(current, pools, scoreOf, covered);
  current = withAffixesByScore(current, pools, scoreOf, 'prefix');
  current = withAffixesByScore(current, pools, scoreOf, 'suffix');
  return current;
}

function withPlainFlasks(build) {
  const flasks = (build.flasks || []).map(flask => (flask.craft ? withoutCraft(flask) : flask));
  return { ...build, flasks, lifeFlaskCraft: { prefix: null, suffix: null } };
}

function withoutCraft(flask) {
  const { craft, ...plain } = flask;
  return plain;
}

// Every place a side of a flask can be crafted: the life flask (position -1) and each utility flask.
function craftPlaces(build, pools) {
  const places = [];
  if (pools.life) {
    places.push({ position: -1, pool: pools.life, craft: build.lifeFlaskCraft });
  }
  (build.flasks || []).forEach((flask, position) => {
    const pool = flaskPoolOf(flask.name, pools);
    if (pool) {
      places.push({ position, pool, craft: flask.craft || { prefix: null, suffix: null } });
    }
  });
  return places;
}

function withCraftAt(build, position, side, affix) {
  if (position === -1) {
    return { ...build, lifeFlaskCraft: { ...build.lifeFlaskCraft, [side]: affix } };
  }
  const flasks = [...build.flasks];
  const flask = flasks[position];
  flasks[position] = { ...flask, craft: { ...(flask.craft || { prefix: null, suffix: null }), [side]: affix } };
  return { ...build, flasks };
}

function withImmunities(build, pools, scoreOf, covered) {
  let current = build;
  const coveredNow = new Set(covered);
  for (const ailment of FLASK_AILMENTS) {
    if (coveredNow.has(ailment)) {
      continue;
    }
    let best = null;
    let bestScore = -Infinity;
    for (const place of craftPlaces(current, pools)) {
      if (place.craft.suffix) {
        continue;
      }
      const affix = place.pool.suffixes.find(candidate => candidate.immunity.includes(ailment));
      if (!affix) {
        continue;
      }
      const trial = withCraftAt(current, place.position, 'suffix', affix);
      const score = scoreOf(trial);
      if (score > bestScore) {
        best = { trial, affix };
        bestScore = score;
      }
    }
    if (best === null) {
      continue; // no free suffix left for it
    }
    current = best.trial;
    for (const covers of best.affix.immunity) {
      coveredNow.add(covers);
    }
  }
  return current;
}

// Each place's empty side gets the affix that raises the score most, if any does.
function withAffixesByScore(build, pools, scoreOf, side) {
  let current = build;
  let currentScore = scoreOf(current);
  for (const place of craftPlaces(build, pools)) {
    const craft = place.position === -1 ? current.lifeFlaskCraft : current.flasks[place.position].craft;
    if (craft && craft[side]) {
      continue;
    }
    const candidates = side === 'prefix' ? place.pool.prefixes : place.pool.suffixes;
    let best = null;
    for (const affix of candidates) {
      const trial = withCraftAt(current, place.position, side, affix);
      const score = scoreOf(trial);
      if (score > currentScore) {
        best = trial;
        currentScore = score;
      }
    }
    if (best !== null) {
      current = best;
    }
  }
  return current;
}

// ---------- storing ----------
// What a generated build keeps of its crafts: per flask its name and the two affix ids (null for an empty side), the
// life flask as "life". The text comes back from the flask data (expandFlaskCrafts).
export function storeFlaskCrafts(build) {
  const stored = [];
  const lifeCraft = build.lifeFlaskCraft;
  if (lifeCraft && (lifeCraft.prefix || lifeCraft.suffix)) {
    stored.push(['life', lifeCraft.prefix?.id ?? null, lifeCraft.suffix?.id ?? null]);
  }
  for (const flask of build.flasks || []) {
    if (flask.craft && (flask.craft.prefix || flask.craft.suffix)) {
      stored.push([flask.name, flask.craft.prefix?.id ?? null, flask.craft.suffix?.id ?? null]);
    }
  }
  return stored.length ? stored : null;
}

// The stored crafts back on a build's flasks (those it holds by name), from the same flask data.
export function withStoredFlaskCrafts(build, stored, pools) {
  if (!stored || !pools) {
    return build;
  }
  let current = { ...build, lifeFlaskCraft: { prefix: null, suffix: null } };
  for (const [name, prefixId, suffixId] of stored) {
    const isLife = name === 'life';
    const position = isLife ? -1 : (current.flasks || []).findIndex(flask => flask.name === name);
    if (!isLife && position === -1) {
      continue; // the build no longer holds that flask
    }
    const pool = name === 'life' ? pools.life : flaskPoolOf(name, pools);
    if (!pool) {
      continue;
    }
    const prefix = pool.prefixes.find(affix => affix.id === prefixId) || null;
    const suffix = pool.suffixes.find(affix => affix.id === suffixId) || null;
    current = withCraftAt(withCraftAt(current, position, 'prefix', prefix), position, 'suffix', suffix);
  }
  return current;
}

// The cards' form: per flask its name and the affixes' text, in the shape of a stored rare item (craftBase,
// baseName, affixes with their tier index) so the Crafting tab's link (buildgear.js, craftQuery) opens it there:
// the Crafting tab plans and prices flasks like any base.
export function expandFlaskCrafts(stored, pools, lifeFlaskName) {
  if (!stored || !pools) {
    return null;
  }
  const expanded = [];
  for (const [name, prefixId, suffixId] of stored) {
    const pool = name === 'life' ? pools.life : flaskPoolOf(name, pools);
    if (!pool) {
      continue;
    }
    const affixes = [];
    for (const affix of [pool.prefixes.find(entry => entry.id === prefixId), pool.suffixes.find(entry => entry.id === suffixId)]) {
      if (affix) {
        affixes.push({ id: affix.id, affix: affix.affix, text: affix.shown, tierIndex: affix.tierIndex, source: 'base' });
      }
    }
    const flaskName = name === 'life' ? lifeFlaskName || 'Life Flask' : name;
    expanded.push({ name: flaskName, life: name === 'life', craftBase: pool.craftBase, baseName: flaskName, affixes });
  }
  return expanded;
}

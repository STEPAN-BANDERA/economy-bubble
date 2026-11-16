// The Build maker (PoE 2)'s search: from the player's limits to finished builds. A quick pass plans gear and supports
// for every skill and weapon the limits leave and adds each ascendancy's own passives; the best of those get whole
// plans with a tree (public/build2gen.js). Pure functions, run by public/build2-worker.js and by the tests.
import { pathOfBuilding2Xml } from './pob2export.js';
import { DAMAGE_TYPES, ITEM_CLASSES_POE2 } from './definitions.js';
import { ascendanciesOf, weaponChoices2, quickPlan2, scoreWithAscendancy, quickAilmentScore, fullPlan2, summarizeBuild } from './build2gen.js';

export const PLAYSTYLES2 = [
  { id: 'melee', label: 'Melee attacks', tags: ['attack', 'melee'] },
  { id: 'ranged', label: 'Projectile attacks', tags: ['attack', 'projectile'] },
  { id: 'spell', label: 'Spells', tags: ['spell'] },
  { id: 'slam', label: 'Slams', tags: ['slam'] },
  { id: 'strike', label: 'Strikes', tags: ['strike'] },
  { id: 'channel', label: 'Channelled skills', tags: ['channel'] },
  { id: 'minion', label: 'Minions', tags: ['minion'] },
  { id: 'totem', label: 'Totems', tags: ['totem'] },
];
export const FULL_PLANS2 = 24;
export const CARDS_SHOWN = 12;
// With several weapons in the list, no single one takes more than this share of the full plans.
const MOST_OF_ONE_WEAPON = 0.5;
// So one strong skill or ascendancy doesn't fill the list: this many full plans each, unless the player chose it.
const PLANS_PER_SKILL = 2;
const PLANS_PER_ASCENDANCY = 4;
// A finished build counts as "fire" when fire is at least this share of its damage.
const DAMAGE_TYPE_SHARE = 0.25;

export function emptyLimits() {
  return { className: null, ascendancy: null, skill: null, damage: null, weapon: null, playstyle: null };
}

function skillFits(skill, limits) {
  if (limits.skill) {
    return skill.name === limits.skill;
  }
  if (skill.situational) {
    return false; // its damage per second would be a promise it can't keep; the player can still name it
  }
  if (limits.playstyle) {
    const playstyle = PLAYSTYLES2.find(entry => entry.id === limits.playstyle);
    if (playstyle && !playstyle.tags.every(tag => skill.tags.includes(tag))) {
      return false;
    }
  }
  return !limits.damage || couldDeal(skill, limits.damage);
}

// Attacks deal their weapon's damage, physical above all; every other type needs the skill's own tag.
function couldDeal(skill, damageType) {
  if (skill.tags.includes(damageType)) {
    return true;
  }
  const hasOwnType = DAMAGE_TYPES.some(type => type !== 'physical' && skill.tags.includes(type));
  return damageType === 'physical' && (skill.attack || skill.minion) && !hasOwnType;
}

// Every skill and weapon the limits leave: [{skill, weaponClass}], names only, to hand to the workers.
export function skillWeaponPairs(index, limits) {
  const pairs = [];
  for (const skill of index.mechanics.skills) {
    if (!skillFits(skill, limits)) {
      continue;
    }
    for (const weaponClass of weaponChoices2(skill)) {
      if (!limits.weapon || limits.weapon === weaponClass) {
        pairs.push({ skill: skill.name, weaponClass });
      }
    }
  }
  return pairs;
}

export function allowedAscendancies(index, limits) {
  return ascendanciesOf(index).filter(ascendancy => (!limits.className || ascendancy.className === limits.className)
    && (!limits.ascendancy || ascendancy.name === limits.ascendancy));
}

// The weapon classes some skill can be planned with, for the page's menu.
export function weaponOptions(index) {
  const ids = new Set();
  for (const skill of index.mechanics.skills) {
    for (const weaponClass of weaponChoices2(skill)) {
      ids.add(weaponClass);
    }
  }
  return Object.keys(ITEM_CLASSES_POE2).filter(id => ids.has(id)).map(id => ({ id, label: ITEM_CLASSES_POE2[id].label }));
}

// The skills that can be planned at all: a shield skill's weapon is its shield, which no plan here covers.
export function plannableSkills(index) {
  return index.mechanics.skills.filter(skill => weaponChoices2(skill).length > 0);
}

// The class whose starting attributes cover most of what the skill asks for: who the quick pass plans it on.
function nearestAscendancy(index, skill, ascendancies) {
  let best = null;
  for (const ascendancy of ascendancies) {
    const classData = index.classes.get(ascendancy.className);
    let missing = 0;
    for (const [name, value] of Object.entries(skill.requires || {})) {
      missing += Math.max(0, value - classData[name]);
    }
    if (best === null || missing < best.missing) {
      best = { ascendancy, missing };
    }
  }
  return best.ascendancy;
}

// One pair planned quickly, then scored under each ascendancy: [{skill, weaponClass, ascendancy, score}].
export function quickScores(index, pair, limits, options) {
  const ascendancies = allowedAscendancies(index, limits);
  if (ascendancies.length === 0) {
    return [];
  }
  const skill = index.skills.get(pair.skill);
  const build = quickPlan2(index, skill, pair.weaponClass, nearestAscendancy(index, skill, ascendancies), options);
  const scores = [];
  for (const ascendancy of ascendancies) {
    const usual = scoreWithAscendancy(index, build, ascendancy, options);
    const aroundAilment = quickAilmentScore(index, skill, pair.weaponClass, ascendancy, options) ?? 0;
    scores.push({ ...pair, ascendancy: ascendancy.name, score: Math.max(usual, aroundAilment) });
  }
  return scores;
}

// Which quick plans get a whole one, best first, with room for variety where the player left it open.
export function chooseForFullPlans2(scores, limits, count = FULL_PLANS2) {
  const perSkill = limits.skill ? count : PLANS_PER_SKILL;
  const perAscendancy = limits.ascendancy || limits.className ? count : PLANS_PER_ASCENDANCY;
  const weaponClasses = new Set(scores.map(entry => entry.weaponClass));
  const perWeapon = weaponClasses.size > 1 ? Math.ceil(count * MOST_OF_ONE_WEAPON) : count;
  const skillCounts = new Map();
  const weaponCounts = new Map();
  const ascendancyCounts = new Map();
  const chosen = [];
  const ordered = [...scores].sort((first, second) => second.score - first.score || first.skill.localeCompare(second.skill)
    || first.ascendancy.localeCompare(second.ascendancy) || first.weaponClass.localeCompare(second.weaponClass));
  for (const entry of ordered) {
    const skillCount = skillCounts.get(entry.skill) || 0;
    const ascendancyCount = ascendancyCounts.get(entry.ascendancy) || 0;
    const weaponCount = weaponCounts.get(entry.weaponClass) || 0;
    if (skillCount >= perSkill || ascendancyCount >= perAscendancy || weaponCount >= perWeapon) {
      continue;
    }
    chosen.push(entry);
    skillCounts.set(entry.skill, skillCount + 1);
    ascendancyCounts.set(entry.ascendancy, ascendancyCount + 1);
    weaponCounts.set(entry.weaponClass, weaponCount + 1);
    if (chosen.length === count) {
      break;
    }
  }
  return chosen;
}

function dealsEnough(summary, damageType) {
  if (!damageType) {
    return true;
  }
  let total = 0;
  for (const value of Object.values(summary.figures.damage.byType)) {
    total += value;
  }
  if (total === 0) {
    return true; // damage over time only: the skill's tag already says its type
  }
  return summary.figures.damage.byType[damageType] >= DAMAGE_TYPE_SHARE * total;
}

// The finished plan of one chosen entry as plain data, or null when it ended up dealing another damage type.
export function plannedCard(index, entry, limits, options) {
  const ascendancy = ascendanciesOf(index).find(candidate => candidate.name === entry.ascendancy);
  const build = fullPlan2(index, index.skills.get(entry.skill), entry.weaponClass, ascendancy, options);
  const summary = summarizeBuild(build, index);
  // The page makes the Path of Building code of it when asked.
  return dealsEnough(summary, limits.damage) ? { ...summary, pobXml: pathOfBuilding2Xml(build, index) } : null;
}

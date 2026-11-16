// Our own DPS for a pasted Path of Building build (the Build maker's "Path of Building" view, public/pobview.js).
// The build PoB saved is read back into the pieces our engine scores (public/buildgen.js): the main skill and the
// supports linked to it, the ascendancy and bloodline notables, the passive tree with its masteries, the uniques by
// name, the rare items' affixes matched against the Crafting tab's modifier data (public/data/craft/gear-poe1.json),
// the auras and other buffs, the flasks and the anointment. Then the engine evaluates it as it evaluates its own
// builds, and its DPS stands beside the figures PoB saved, labelled as ours.
//
// Jewels in the tree are read too: rare and magic jewels by their lines, unique jewels that work on their radius,
// timeless jewels for a typical seed, and cluster jewels of every size, nested ones too, with the passives allocated on
// them and the jewels in their sockets. What can't be read is listed, never guessed: lines no Crafting-data mod has,
// gems we have no data for. Nothing of the pasted build enters our data or scores.
//
// The damage is worked out in numbers (damageOf in public/buildgen.js: base damage, increases, more, crits, hit
// chance, the enemy's resistances, debuffs, uses per second), and damageChangesOf tries every change one step away
// (moveCandidates: a support swapped, a unique, an aura or curse, a flask, an ascendancy notable) to list those that
// raise it.
import { rebuildFromNames, evaluateBuild, weaponChoicesOf, damageOf, moveCandidates, stanceBuffName } from './buildgen.js';
import { itemWithAffixes, isTwoHandedWeapon, gearWithLinkSlot } from './buildgear.js';
import { mainSkillOf, POB_STANCES, POB_FLASK_SLOTS } from './pobimport.js';
import { SLOT_OF_POB_SLOT, FAMILY_OF_KIND, FOULBORN_PREFIX, withoutFoulborn, comparableWording } from './definitions.js';
import { mergeEffects } from './buildtree.js';
import { placementOf, effectListsWithRadius, allocatedPassivesBetween } from './buildradius.js';
import { TIMELESS_CONQUERORS_OF_KEYSTONE } from './pobexport.js';

// Our weapon kinds for the two-handed families (the definitions' FAMILY_OF_KIND the other way round).
const TWO_HANDED_KIND = Object.fromEntries(Object.entries(FAMILY_OF_KIND).map(([kind, family]) => [family, kind]));

// ---------- the whole build ----------
// { dps, damage, evaluation, build, read: { skill, supports, uniques, rares, buffs }, leftOut: [text] }, or
// { dps: null, damage: null, leftOut }
// when the main skill can't be built. index: prepareMechanics(mechanics, tree, gear) (the tree is needed).
export function ourCalculationOf(pobBuild, index) {
  const leftOut = [];
  const stored = storedBuildOf(pobBuild, index, leftOut);
  if (stored === null) {
    return { dps: null, damage: null, evaluation: null, read: null, leftOut };
  }
  const plannedTree = plannedTreeOfPob(pobBuild, index, leftOut);
  if (plannedTree === null) {
    return { dps: null, damage: null, evaluation: null, read: null, leftOut };
  }
  let build = rebuildFromNames(stored.names, index, { plannedTree });
  if (!build) {
    leftOut.push('the build could not be put together from its pieces');
    return { dps: null, damage: null, evaluation: null, read: null, leftOut };
  }
  if (stored.gear !== null) {
    build = { ...build, gear: stored.gear };
  }
  build = withUniquesAsWorn(build, stored.wornUniques);
  build = withGemLevels(build, pobBuild);
  build = withImbuedSupport(build, pobBuild, index, leftOut);
  build = withForbiddenNotables(build, pobBuild, index, leftOut);
  build = withAscendancyPassives(build, pobBuild);
  build = withCompanionGear(build, pobBuild, index, leftOut);
  build = withFlaskEffects(build, plannedTree.flaskEffects);
  build = { ...build, tinctures: tincturesOf(pobBuild, index, leftOut) };
  build = withSideSkills(build, pobBuild, index);
  build = { ...build, situation: { ...situationOf(pobBuild.config || {}), ...socketSituationOf(pobBuild), ...flaskSituationOf(pobBuild) } };
  build = { ...build, pastedLevel: pobBuild.level, pastedFlasks: pastedFlasksOf(pobBuild, build, index) };
  const evaluation = evaluateBuild(build);
  return {
    dps: evaluation.dps, damage: evaluation.damage, evaluation, leftOut, build,
    read: { skill: stored.names.skill, supports: stored.names.supports, uniques: stored.names.uniques,
      rares: stored.gear ? stored.gear.items.length : 0, buffs: plannedTree.buffs },
  };
}

// The build's names as rebuildFromNames reads them, and its rare gear, or null without a main skill we know.
function storedBuildOf(pobBuild, index, leftOut) {
  const skillName = mainSkillOf(pobBuild);
  const skill = skillName ? findByName(index.skills, skillName) : null;
  if (!skill) {
    leftOut.push(skillName ? 'the main skill ' + skillName + ' (not in our data)' : 'a main skill (none is set in PoB)');
    return null;
  }
  const ascendancy = ascendancyOf(pobBuild, index, leftOut);
  if (ascendancy === null) {
    return null;
  }
  const worn = wornItemsOf(pobBuild);
  const wornUniques = uniquesAsWornOf(worn, pobBuild, index, leftOut);
  // The generator's own uniques go in by name; one it doesn't score (it adds nothing it reads) is added as worn after
  // the rebuild (withUniquesAsWorn).
  const scoredNames = new Set((index.uniques || []).map(unique => unique.name));
  const uniques = wornUniques.filter(entry => scoredNames.has(entry.name)).map(entry => entry.name);
  const weapon = weaponKindOf(worn, skill, index, leftOut);
  const shieldHand = weapon === 'shield' ? shieldHandKindOf(worn, index) : null;
  const gear = index.gear ? withPastedLinkSlot(rareGearOf(worn, skill, weapon, index, leftOut), pobBuild) : null;
  if (!index.gear && worn.some(entry => entry.item.rarity === 'RARE')) {
    leftOut.push('the rare items (the Crafting tab\'s modifier data isn\'t loaded)');
  }
  return {
    names: {
      skill: skill.name, ascendancy: ascendancy.name, weapon, shieldHand: shieldHand || undefined,
      supports: supportNamesOf(pobBuild, index, leftOut),
      notables: ascendancyNotableNamesOf(pobBuild, index, ascendancy, leftOut),
      keystones: [], uniques, buffs: [], flasks: [],
    },
    gear,
    wornUniques,
  };
}

function ascendancyOf(pobBuild, index, leftOut) {
  const named = findByName(index.ascendancies, pobBuild.ascendancyName);
  if (named) {
    return named;
  }
  // No ascendancy chosen in PoB: any of the class's, with none of its notables.
  const ofClass = index.ascendancies.find(entry => entry.baseClass === pobBuild.className);
  if (ofClass) {
    leftOut.push('an ascendancy (none is chosen in PoB; counted without one)');
    return ofClass;
  }
  leftOut.push('the class ' + (pobBuild.className || '(none)'));
  return null;
}

// ---------- gems ----------
// The main group's enabled supports that we know, in their order.
function supportNamesOf(pobBuild, index, leftOut) {
  const group = mainGroupOf(pobBuild);
  const names = [];

  for (const gem of group ? group.gems : []) {
    if (!gem.support || !gem.enabled) {
      continue;
    }
    const support = supportByGemName(index, gem.name);
    if (support) {
      names.push(support.name);
    } else {
      leftOut.push('the support ' + gem.name);
    }
  }
  return names;
}

// ---------- skills beside the main one ----------
// Besides its auras and curses (buffNamesOf), a build runs skills whose buff the generator doesn't plan: a golem
// ("Golems grant 8% increased Attack and Cast Speed"), Righteous Fire beside another spell ("Grants 39% more Spell
// Damage" while it burns). Their lines about the character count; a golem's minion lines and Righteous Fire's own
// damage don't. And a support in another group can debuff the enemy for the main skill: Bonechill on Summon
// Skitterbots makes the enemies they chill take more cold damage. Its lines about the enemy count.
const SIDE_SKILL_STATS = new Set(['speed', 'castSpeed', 'attackSpeed', 'manaRegenFlat']);

function withSideSkills(build, pobBuild, index) {
  const effects = [];
  for (const group of pobBuild.skillGroups || []) {
    if (group.main || group.enabled === false) {
      continue;
    }
    for (const gem of group.gems) {
      if (!gem.enabled) {
        continue;
      }
      if (gem.support) {
        const support = supportByGemName(index, gem.name);
        if (support && groupRunsBuff(group, index)) {
          effects.push(...support.effects.filter(effect => effect.subject === 'enemy'));
        }
        continue;
      }
      effects.push(...sideSkillEffectsOf(findByName(index.skills, gem.name), build));
    }
  }
  return effects.length > 0 ? { ...build, notables: [...build.notables, { name: 'Skills beside the main one', effects }] } : build;
}

// A golem's grants, or Righteous Fire's more spell damage when it isn't the main skill.
function sideSkillEffectsOf(skill, build) {
  if (!skill || skill.name === build.skill.name) {
    return [];
  }
  const types = skill.types || [];
  if (types.includes('Golem')) {
    return skill.effects.filter(effect => (effect.subject || 'self') === 'self' && SIDE_SKILL_STATS.has(effect.stat));
  }
  if (skill.name === 'Righteous Fire') {
    return skill.effects.filter(effect => effect.kind === 'more' && effect.stat === 'damage' && (effect.tags || []).includes('spell'));
  }
  return [];
}

// Whether the group's skill is one of the buffs the build is read with (Summon Skitterbots), so its supports'
// lines about the enemy reach the fight.
function groupRunsBuff(group, index) {
  return group.gems.some(gem => !gem.support && gem.enabled && findByName(index.buffs, gem.name));
}

// ---------- the situation the player configured ----------
// Path of Building's Configuration tab is the player's description of the fight: a ticked box holds, as PoB counts
// it, in place of our estimate of how often it does. An unticked box is "no" only where the box is the sole way to
// say it (the enemy on full or low life, a rare or unique enemy nearby); elsewhere (an enemy chilled, ignited) PoB
// also works it out from the build, so our estimate stays.
const TICKED_CONDITIONS = {
  conditionEnemyChilled: 'enemyChilled', conditionEnemyFrozen: 'enemyFrozen', conditionEnemyIgnited: 'enemyIgnited',
  conditionEnemyShocked: 'enemyShocked', conditionEnemyPoisoned: 'enemyPoisoned', conditionEnemyBleeding: 'enemyBleeding',
  conditionEnemyCursed: 'enemyCursed', conditionEnemyHindered: 'enemyHindered', conditionEnemyIntimidated: 'enemyIntimidated',
  conditionEnemyTaunted: 'enemyTaunted', conditionEnemyScorched: 'scorched', conditionCritRecently: 'recentCrit',
  conditionKilledRecently: 'recentKill',
  // The character's own states (2026-12-11): "Are you Focused?" holds Focus up (the engine's own guess is its quarter
  // of the time), which a Deadeye's "Lucky while Focused" and "Double Damage while Focused" lines need; low and full
  // life; a block in the past four seconds.
  conditionFocused: 'focused', conditionLowLife: 'lowLife', conditionFullLife: 'fullLife',
  conditionBlockedRecently: 'recentBlock',
};

function situationOf(config) {
  const situation = {};
  for (const [input, condition] of Object.entries(TICKED_CONDITIONS)) {
    if (config[input] === true) {
      situation[condition] = 1;
    }
  }
  if (config.conditionStationary) {
    situation.stationary = 1;
  }
  // "Is the enemy Chilled", and by how much: Heatshiver's "per 1% Chill Effect on Enemy".
  if (config.conditionEnemyChilled === true && Number(config.conditionEnemyChilledEffect) > 0) {
    situation.perChillEffect = Number(config.conditionEnemyChilledEffect);
  }
  situation.enemyFullLife = config.conditionEnemyFullLife === true ? 1 : 0;
  situation.enemyLowLife = config.conditionEnemyLowLife === true ? 1 : 0;
  situation.enemyNotLowLife = 1 - situation.enemyLowLife;
  // A boss (PoB's "Is the enemy a Boss": Boss, Pinnacle or Uber) is a unique enemy.
  const enemyIsBoss = config.enemyIsBoss && config.enemyIsBoss !== 'None';
  situation.rareOrUnique = Number(config.multiplierNearbyRareOrUniqueEnemies) > 0 || config.conditionEnemyRareOrUnique === true
    || enemyIsBoss ? 1 : 0;
  const chargesHeld = chargesHeldOf(config);
  if (chargesHeld !== null) {
    situation.chargesHeld = chargesHeld;
  }
  return situation;
}

// "Use Power Charges" ticked: the build holds its maximum, or "overridePowerCharges" when PoB is given a count. Left
// unticked, our estimate of the charges it keeps stays (PoB would count none).
const CHARGE_CONFIG_NAMES = { power: 'Power', frenzy: 'Frenzy', endurance: 'Endurance' };

function chargesHeldOf(config) {
  const held = {};
  let any = false;
  for (const [kind, name] of Object.entries(CHARGE_CONFIG_NAMES)) {
    if (config['use' + name + 'Charges'] !== true) {
      continue;
    }
    const override = Number(config['override' + name + 'Charges']);
    held[kind] = Number.isFinite(override) && config['override' + name + 'Charges'] !== undefined ? override : 'maximum';
    any = true;
  }
  return any ? held : null;
}

// Whether any flask is switched on in PoB (a flask slot's "active" mark): "while affected by no Flasks" holds when
// none is, as PoB counts it (Screams of the Desiccated's shrine buffs).
function flaskSituationOf(pobBuild) {
  const anyActive = pobBuild.slots.some(slot => POB_FLASK_SLOTS.has(slot.name) && slot.active && pobBuild.items.has(slot.itemId));
  return { noFlask: anyActive ? 0 : 1 };
}

// Path of Building doesn't save which socket a gem sits in. When most of the main gem's item's sockets are red, the
// gem is taken to sit in one (Dialla's Malefaction's "Gems Socketed in Red Sockets have +2 to Level"): our estimate.
function socketSituationOf(pobBuild) {
  const group = mainGroupOf(pobBuild);
  const slot = group ? pobBuild.slots.find(entry => entry.name === group.slot) : null;
  const item = slot ? pobBuild.items.get(slot.itemId) : null;
  const colours = String((item && item.sockets) || '').replace(/[^RGBWA]/g, '');
  if (colours.length === 0) {
    return {};
  }
  const red = colours.split('').filter(colour => colour === 'R').length;
  return red * 2 >= colours.length ? { socketedRed: 1 } : {};
}

// ---------- the Wickerman and the Animated Guardian ----------
// A Wickerman (3.30, Covens of Umbra) carries Viscera in four slots, Head, Body, Arm and Leg: "you put the remains of
// your fallen enemies on your own Wickerman" to claim their power (the patch notes), so each line is the character's.
// An Animated Guardian wears its own gear, which players keep in an item set of its own ("Animate Guardian"); only
// its lines about allies reach the character ("nearby Allies have +50% to Critical Strike Multiplier", Kingmaker;
// "You and nearby Allies gain 50% increased Damage", Leer Cast), read without the allies' wording. Its other lines
// are the guardian's. The set is read when the build runs the Animate Guardian gem.
const WICKERMAN_SLOTS = ['Head', 'Body', 'Arm', 'Leg'];
const GUARDIAN_GEM = 'Animate Guardian';
const GUARDIAN_SET_TITLE = /guardian/i;
const ALLY_LINE = /^(?:You and )?nearby Allies (?:have |gain |deal )?(.+)$/i;
// Wordings the wiki's item mod lines don't have, as the line they mean.
const LINE_WORDINGS = [
  [/^(?:You and nearby Allies|You) deal (\d+) to (\d+) additional (\w+) Damage$/i, 'Adds $1 to $2 $3 Damage'],
  [/^\+(\d+)% to Critical Strike Multiplier$/i, '+$1% to Global Critical Strike Multiplier'],
];

function withCompanionGear(build, pobBuild, index, leftOut) {
  const added = [];
  const wickerman = [];
  for (const slot of pobBuild.slots) {
    if (WICKERMAN_SLOTS.includes(slot.name)) {
      wickerman.push(...linesEffectsOf(pobBuild.items.get(slot.itemId), index, leftOut, 'Wickerman ' + slot.name, false));
    }
  }
  if (wickerman.length > 0) {
    added.push({ name: 'Wickerman', effects: wickerman });
  }
  const guardianSet = runsGem(pobBuild, GUARDIAN_GEM) ? (pobBuild.otherItemSets || []).find(set => GUARDIAN_SET_TITLE.test(set.title)) : null;
  if (guardianSet) {
    const guardian = [];
    for (const slot of guardianSet.slots) {
      guardian.push(...linesEffectsOf(pobBuild.items.get(slot.itemId), index, leftOut, "Animated Guardian's " + slot.name, true));
    }
    if (guardian.length > 0) {
      added.push({ name: "Animated Guardian's gear", effects: guardian });
    }
  }
  return added.length > 0 ? { ...build, notables: [...build.notables, ...added] } : build;
}

// The effects of an item's lines. A companion's item (alliesOnly) gives only its lines about allies, read as the
// character's, and its lines about enemies (Legacy of Fury's "nearby Enemies are Scorched", exposure inflicted on hit):
// the guardian fights beside you, so the enemy it debuffs is yours. Its own lines are left alone.
function linesEffectsOf(item, index, leftOut, where, alliesOnly) {
  const effects = [];
  if (!item) {
    return effects;
  }
  for (const line of itemLinesOf(item)) {
    const wording = comparableWording(line);
    const ally = alliesOnly ? ALLY_LINE.exec(wording) : null;
    let text = line;
    if (ally) {
      text = /^You and nearby Allies deal /i.test(wording) ? wording : ally[1];
    }
    const read = effectsOfWording(text, index);
    if (alliesOnly && !ally) {
      if (read !== null) {
        effects.push(...read.filter(isAboutTheEnemy));
      }
      continue;
    }
    if (read === null) {
      leftOut.push(where + ': "' + line + '"');
      continue;
    }
    effects.push(...read);
  }
  return effects;
}

function isAboutTheEnemy(effect) {
  return effect.subject === 'enemy' || effect.kind === 'exposure';
}

function effectsOfWording(text, index) {
  const direct = effectsOfLine(text, templateOf(text), index);
  if (direct !== null) {
    return direct;
  }
  for (const [pattern, meaning] of LINE_WORDINGS) {
    if (pattern.test(text)) {
      const rewritten = text.replace(pattern, meaning);
      return effectsOfLine(rewritten, templateOf(rewritten), index);
    }
  }
  return null;
}

function runsGem(pobBuild, gemName) {
  for (const group of pobBuild.skillGroups || []) {
    if (group.enabled === false) {
      continue;
    }
    if (group.gems.some(gem => gem.enabled && !gem.support && gem.name === gemName)) {
      return true;
    }
  }
  return false;
}

// ---------- the ascendancy's other passives ----------
// The small ascendancy passives ("Critical Strike Chance and Multiplier") and the option a choice notable was taken
// with (Assassination Style's Knife in the Back), by the node ids PoB allocates (GGG's ids, as our data's). The
// generator plans neither; the build's ascendancy carries them (scripts/build_mechanics.py,
// attach_ascendancy_extras).
function withAscendancyPassives(build, pobBuild) {
  const ascendancy = build.ascendancy;
  if (!ascendancy) {
    return build;
  }
  const allocated = new Set((pobBuild.tree && pobBuild.tree.nodes) || []);
  const added = [];
  // The small passives are the engine's to count (ascendancySmallPassiveEffects in public/buildgen.js), by the nodes
  // this build allocated.
  const ascendancyNodeIds = Object.keys(ascendancy.smallPassives || {}).filter(id => allocated.has(id));
  for (const notable of ascendancy.notables || []) {
    for (const choice of notable.choices || []) {
      if (allocated.has(choice.id) && choice.effects.length > 0) {
        added.push({ name: choice.name, effects: choice.effects });
      }
    }
  }
  return { ...build, ascendancyNodeIds, notables: added.length > 0 ? [...build.notables, ...added] : build.notables };
}

// ---------- Forbidden Flame and Forbidden Flesh ----------
// The pair allocates an ascendancy notable when both name the same one ("Allocates Chain Reaction if you have the
// matching modifier on Forbidden Flesh"), whichever sockets they sit in (often a cluster jewel's, which our tree
// doesn't have). The notable is any class's, so it is looked up among every ascendancy's.
const FORBIDDEN_LINE = /^Allocates (.+) if you have the matching modifier on Forbidden (?:Flame|Flesh)$/;

function withForbiddenNotables(build, pobBuild, index, leftOut) {
  const named = { flame: new Set(), flesh: new Set() };
  for (const item of pobBuild.items.values()) {
    const kind = item.name === 'Forbidden Flame' ? 'flame' : (item.name === 'Forbidden Flesh' ? 'flesh' : null);
    if (kind === null || !isInTreeSocket(pobBuild, item)) {
      continue;
    }
    for (const line of item.explicits || []) {
      const match = FORBIDDEN_LINE.exec(line.text);
      if (match) {
        named[kind].add(match[1]);
      }
    }
  }
  const added = [];
  for (const name of named.flame) {
    if (!named.flesh.has(name) || build.notables.some(notable => notable.name === name)) {
      continue;
    }
    const notable = ascendancyNotableNamed(index, name);
    if (notable) {
      added.push(notable);
    } else {
      leftOut.push('the notable ' + name + ' from Forbidden Flame and Flesh (not in our data)');
    }
  }
  // The pair is read here, so it isn't listed among the jewels in sockets our tree doesn't have.
  for (let position = leftOut.length - 1; position >= 0; position -= 1) {
    if (/^the (?:jewel|unique) Forbidden (?:Flame|Flesh)\b/.test(leftOut[position])) {
      leftOut.splice(position, 1);
    }
  }
  return added.length > 0 ? { ...build, notables: [...build.notables, ...added] } : build;
}

function isInTreeSocket(pobBuild, item) {
  for (const socket of (pobBuild.tree && pobBuild.tree.sockets) || []) {
    if (pobBuild.items.get(socket.itemId) === item) {
      return true;
    }
  }
  return false;
}

function ascendancyNotableNamed(index, name) {
  for (const ascendancy of index.ascendancies || []) {
    const notable = (ascendancy.notables || []).find(entry => entry.name === name);
    if (notable) {
      return notable;
    }
    // A choice notable's option (Assassination Style's Knife in the Back, the Ascendant's Gladiator).
    for (const parent of ascendancy.notables || []) {
      const choice = (parent.choices || []).find(entry => entry.name === name);
      if (choice) {
        return { ...choice, name: choice.name };
      }
    }
  }
  return null;
}

// The gems' levels as set in PoB: the main skill's (build.skill.gemLevel) and each socketed support's (entry.level).
// The engine does the rest, as for our own builds (withGemLevels in public/buildgen.js): the link item's socketed-gem
// levels, Empower's levels, each gem's values at its level and the main skill's damage at its level. A skill a unique
// grants has the unique's level and is left as it is.
function withGemLevels(build, pobBuild) {
  const group = mainGroupOf(pobBuild);
  if (!group) {
    return build;
  }
  let skill = build.skill;
  const mainGem = group.gems.find(entry => !entry.support && entry.enabled && gemKey(entry.name) === gemKey(build.skill.name));
  if (mainGem && mainGem.level && !build.skill.grantedBy) {
    skill = { ...build.skill, gemLevel: mainGem.level };
  }
  const supports = build.supports.map(entry => {
    const gem = group.gems.find(candidate => candidate.support && candidate.enabled && gemKey(candidate.name) === gemKey(entry.support.name));
    if (!gem || !gem.level) {
      return entry;
    }
    return { ...entry, level: gem.level };
  });
  return { ...build, skill, supports };
}

// The main group's imbued support, a level 1 support without a gem, so it takes no socket (mainSkillSupports adds
// it beside the linked ones), read at level 1 (Power Charge On Critical's charge chance at level 1; its 4% more damage
// per Power Charge is the same at every level).
const IMBUED_SUPPORT_LEVEL = 1;

function withImbuedSupport(build, pobBuild, index, leftOut) {
  const group = mainGroupOf(pobBuild);
  if (!group || !group.imbuedSupport) {
    return build;
  }
  const support = supportByGemName(index, group.imbuedSupport);
  if (!support) {
    leftOut.push('the imbued support ' + group.imbuedSupport);
    return build;
  }
  return { ...build, imbuedSupports: [{ support, via: 'skill', imbued: true, level: IMBUED_SUPPORT_LEVEL }] };
}

function mainGroupOf(pobBuild) {
  return pobBuild.skillGroups.find(group => group.main) || pobBuild.skillGroups[0] || null;
}

// "Added Lightning Damage", "Added Lightning Damage Support" and "Awakened Added Lightning Damage" as our support gems.
function supportByGemName(index, gemName) {
  const key = gemKey(gemName);
  return index.supports.find(support => gemKey(support.name) === key) || null;
}

function gemKey(name) {
  return String(name || '').replace(/ Support$/, '').toLowerCase();
}

// The other groups' enabled skill gems that are buffs we plan (auras, heralds, curses, warcries...): "Precision" with
// Arrogance in its group is our "Precision (Arrogance)".
function buffNamesOf(pobBuild, index, leftOut) {
  const names = [];
  const stance = stanceOfConfig(pobBuild.config || {});
  const onlyAura = onlyAuraOf(pobBuild);
  for (const group of pobBuild.skillGroups) {
    if (group.main || !group.enabled) {
      continue;
    }
    const supports = group.gems.filter(gem => gem.support && gem.enabled).map(gem => gem.name.replace(/ Support$/, ''));
    for (const gem of group.gems) {
      if (gem.support || !gem.enabled) {
        continue;
      }
      const buff = buffOf(index, gem.name, supports, stance);
      if (buff && buff.kind === 'aura' && !auraAllowed(gem.name, onlyAura)) {
        continue;
      }
      if (buff && !names.includes(buff.name)) {
        names.push(buff.name);
      }
    }
  }
  // An item's "Curse Enemies with Frostbite on Hit" (a corrupted implicit) applies that curse.
  for (const curseName of curseOnHitNamesOf(pobBuild)) {
    const buff = buffOf(index, curseName, [], stance);
    if (buff && !names.includes(buff.name)) {
      names.push(buff.name);
    } else if (!buff) {
      leftOut.push('the curse on hit ' + curseName + ' (not in our data)');
    }
  }
  return names;
}

// Sublime Vision's "Aura Skills other than Discipline are Disabled": the one aura that still works, or null.
const ONLY_AURA = /^Aura Skills other than (.+) are Disabled$/;

function onlyAuraOf(pobBuild) {
  for (const socket of (pobBuild.tree && pobBuild.tree.sockets) || []) {
    const item = pobBuild.items.get(socket.itemId);
    for (const line of (item && item.explicits) || []) {
      const match = ONLY_AURA.exec(line.text);
      if (match) {
        return match[1];
      }
    }
  }
  return null;
}

function auraAllowed(gemName, onlyAura) {
  return onlyAura === null || gemName === onlyAura || gemName.startsWith(onlyAura + ' ');
}

// The curses the worn items apply on hit ("Curse Enemies with Frostbite on Hit").
const CURSE_ON_HIT = /^Curse Enemies with ([A-Z][A-Za-z ]+) on Hit$/;

function curseOnHitNamesOf(pobBuild) {
  const names = [];
  for (const entry of wornItemsOf(pobBuild)) {
    for (const line of [...(entry.item.implicits || []), ...(entry.item.explicits || [])]) {
      const match = CURSE_ON_HIT.exec(line.text);
      if (match && !names.includes(match[1])) {
        names.push(match[1]);
      }
    }
  }
  return names;
}

// A buff gem as our buff: linked to a support that changes it ("Flesh and Stone (Arrogance)"), else by its name. A
// stance skill (Blood and Sand, Flesh and Stone) is ours only with its stance ("Blood and Sand (Blood Stance)",
// "Flesh and Stone (Arrogance, Sand Stance)"): without it the gem matched nothing and was dropped, so a Blood Stance
// Boneshatter lost its more damage (2026-12-10).
function buffOf(index, gemName, supports, stance) {
  const candidates = [];
  for (const support of supports) {
    candidates.push(gemName + ' (' + support + ')');
  }
  candidates.push(gemName);
  for (const name of candidates) {
    const buff = findByName(index.buffs, name) || findByName(index.buffs, stanceBuffName(name, stance));
    if (buff) {
      return buff;
    }
  }
  return null;
}

// PoB's one Stance setting (ConfigOptions.lua, bloodSandStance) as our stance: its values are pobimport.js's
// POB_STANCES, which the export writes too; Blood Stance when unset, as PoB defaults to it.
function stanceOfConfig(config) {
  for (const [stance, pobValue] of Object.entries(POB_STANCES)) {
    if (config.bloodSandStance === pobValue) {
      return stance;
    }
  }
  return 'blood';
}

// ---------- the tree ----------
// The planned tree in the form rebuildFromNames takes (options.plannedTree): the allocated passives' effects, its
// keystones and notables, the masteries' chosen effects; with the buffs, the flasks and the anointment.
function plannedTreeOfPob(pobBuild, index, leftOut) {
  if (!index.tree) {
    leftOut.push('the passive tree (our tree data isn\'t loaded)');
    return null;
  }
  const effectLists = [];
  const keystones = [];
  const notables = [];
  const nodes = [];
  const allocated = (pobBuild.tree && pobBuild.tree.nodes) || [];
  const clusters = clusterJewelsOf(pobBuild, index, allocated, leftOut);
  let unknown = 0;
  for (const id of allocated) {
    const node = index.tree.nodes.get(id);
    if (node) {
      nodes.push(id);
      effectLists.push(node.effects);
      if (node.kind === 'keystone') {
        keystones.push(node.name);
      } else if (node.kind === 'notable') {
        notables.push(node.name);
      }
    } else if (!isAscendancyNode(index, id) && !isMasteryNode(index, id) && !clusters.nodeIds.has(id)) {
      unknown += 1;
    }
  }
  for (const effects of clusters.effectLists) {
    effectLists.push(effects);
  }
  if (unknown > 0) {
    leftOut.push(unknown + ' passives our tree doesn\'t have (cluster jewel passives, or another tree version)');
  }
  const masteries = masteriesOf(pobBuild, index, effectLists, leftOut);
  const flaskEffects = new Map();
  const placements = treeJewelsInto(pobBuild, index, effectLists, clusters, leftOut);
  withConqueredKeystones(index, placements, effectLists, keystones);
  const withRadius = effectListsWithRadius(index.tree, effectLists, new Set(nodes), placements);
  return {
    tree: { nodes, points: nodes.length + masteries.length, effects: mergeEffects(withRadius), keystones, notables, masteries },
    buffs: buffNamesOf(pobBuild, index, leftOut),
    anointment: anointmentOf(pobBuild, index),
    flasks: flaskNamesOf(pobBuild, index, leftOut, flaskEffects),
    flaskEffects,
    // A runegraft on a mastery (PoB's Override with the runegraft's name): the engine takes the mastery option's lines
    // away and adds the runegraft's (withPlannedTree).
    runegrafts: runegraftsOf(pobBuild, index),
  };
}

function runegraftsOf(pobBuild, index) {
  const runegrafts = [];
  for (const override of (pobBuild.tree && pobBuild.tree.overrides) || []) {
    if ((index.runegrafts || []).some(entry => entry.name === override.name)) {
      runegrafts.push({ name: override.name, masteryId: override.nodeId });
    }
  }
  return runegrafts;
}

function isAscendancyNode(index, id) {
  return Boolean(index.tree.pob && index.tree.pob.nodes && index.tree.pob.nodes[id]);
}

// A mastery's own node: PoB lists it with the allocated passives, and its chosen effect is read by masteriesOf.
function isMasteryNode(index, id) {
  return index.tree.masteries.some(mastery => mastery.id === id);
}

// PoB's {node, effect} pairs: GGG's ids, as our tree's masteries keep them.
function masteriesOf(pobBuild, index, effectLists, leftOut) {
  const masteries = [];
  for (const chosen of (pobBuild.tree && pobBuild.tree.masteries) || []) {
    const mastery = index.tree.masteries.find(entry => entry.id === chosen.id);
    const option = mastery ? mastery.options.find(entry => String(entry.id) === chosen.optionId) : null;
    if (!option) {
      leftOut.push('a mastery effect (' + chosen.id + '/' + chosen.optionId + ')');
      continue;
    }
    effectLists.push(option.effects);
    masteries.push({ id: mastery.id, name: mastery.name, text: option.text, optionId: option.id });
  }
  return masteries;
}

// ---------- jewels in the tree ----------
// Each socketed jewel: a unique that works on its radius (Unnatural Instinct, The Light of Meaning, Thread of Hope) or
// a timeless one becomes a placement for the engine's radius rules (public/buildradius.js); a rare or magic jewel's
// lines are matched against our jewel mods (the mechanics file's jewels.mods) into effectLists. A plain unique jewel
// is read with the uniques (uniqueNamesOf). Returns the placements.
// innerSockets: the allocated sockets a cluster jewel opens (clusterJewelsOf); a rare or magic jewel in one is read as
// in any socket.
function treeJewelsInto(pobBuild, index, effectLists, clusters, leftOut) {
  const placements = [];
  for (const socket of (pobBuild.tree && pobBuild.tree.sockets) || []) {
    const item = pobBuild.items.get(socket.itemId);
    if (!item) {
      continue;
    }
    if (isClusterJewel(item)) {
      continue;
    }
    // A socket inside a cluster jewel (an allocated one the cluster opens, clusterJewelsOf).
    const inClusterSocket = clusters.innerSockets.has(socket.nodeId);
    if (!index.tree.nodes.has(socket.nodeId) && !inClusterSocket) {
      leftOut.push('the jewel ' + item.name + ' (in a socket our tree doesn\'t have)');
      continue;
    }
    if (isUniqueItem(item)) {
      // A unique jewel that doesn't work on its radius is worn like any unique (uniquesAsWornOf).
      const choice = radiusChoiceOf(index, item);
      if (choice !== null && inClusterSocket) {
        leftOut.push('the jewel ' + item.name + ' (its radius in a cluster jewel\'s socket isn\'t worked out)');
      } else if (choice !== null) {
        placements.push(placementOf(index.tree, socket.nodeId, choice));
        effectLists.push(choice.effects);
        for (const line of choice.unreadLines || []) {
          leftOut.push('jewel ' + item.name + ': "' + line + '"');
        }
        if (choice.kind === 'timeless') {
          leftOut.push(item.name + '\'s conquered passives (counted for a typical seed)');
        }
      }
      continue;
    }
    readJewelLines(item, index, effectLists, leftOut);
  }
  // Abyss jewels in the items' abyssal sockets ("Gloves Abyssal Socket 1"); a unique one is worn as a unique.
  for (const slot of pobBuild.slots) {
    const item = /Abyssal Socket/.test(slot.name) ? pobBuild.items.get(slot.itemId) : null;
    if (item && !isUniqueItem(item)) {
      readJewelLines(item, index, effectLists, leftOut);
    }
  }
  return placements;
}

// The version of a unique jewel with one version per line it grants or ring it covers ("The Light of Meaning (6%
// increased Physical Damage)", "Thread of Hope (Very Large Ring)"): the one whose bracketed text is in the item's
// lines. The first version stood for all of them, so every The Light of Meaning read as "+2 to all Attributes"
// (2026-12-10). null when no version's text is there.
function versionNamedByLines(choices, item) {
  const lines = [...(item.implicits || []), ...(item.explicits || [])].map(line => line.text.toLowerCase());
  for (const choice of choices) {
    if (choice.baseName !== item.name || choice.name === item.name) {
      continue;
    }
    const bracketed = /\(([^()]*)\)$/.exec(choice.name);
    if (bracketed === null) {
      continue;
    }
    const wanted = bracketed[1].toLowerCase();
    if (lines.some(line => line.includes(wanted))) {
      return choice;
    }
  }
  return null;
}

// A unique jewel that works on its radius, or a timeless jewel's conquest (its keystone isn't read: PoB names it by
// the conqueror, which our data doesn't map to a keystone).
// Impossible Escape comes in one version per keystone ("Impossible Escape (Crimson Dance)"), named by its line
// "Passives in Radius of Crimson Dance can be Allocated ..."; PoB keeps the "<random Keystone>" line of the other
// variants too, which names none.
function radiusChoiceOf(index, item) {
  const name = item.name;
  const choices = index.radiusJewels || [];
  const keystone = radiusKeystoneOf(item);
  if (keystone !== null) {
    const version = choices.find(choice => choice.name === name + ' (' + keystone + ')');
    if (version) {
      return version;
    }
  }
  const radius = choices.find(choice => choice.name === name)
    || versionNamedByLines(choices, item)
    || choices.find(choice => choice.baseName === name && keystone === null);
  if (radius) {
    return radius;
  }
  if (name.startsWith(FOULBORN_PREFIX)) {
    const mutated = foulbornRadiusChoiceOf(index, item);
    if (mutated !== null) {
      return mutated;
    }
  }
  // A timeless jewel: the version of the keystone its conqueror brings ("... in the name of Ahuana": Immortal
  // Ambition), else the one without a keystone.
  const conquered = timelessKeystoneOf(item);
  return (index.timeless || []).find(choice => choice.jewel === name && choice.keystone === conquered)
    || (index.timeless || []).find(choice => choice.jewel === name && choice.keystone === null) || null;
}

function timelessKeystoneOf(item) {
  const text = [...item.implicits, ...item.explicits].map(line => line.text).join('\n');
  for (const [keystone, conquerors] of Object.entries(TIMELESS_CONQUERORS_OF_KEYSTONE)) {
    if (conquerors.some(conqueror => new RegExp('\\b' + conqueror + '\\b').test(text))) {
      return keystone;
    }
  }
  return null;
}

// A timeless jewel with a keystone conquers the allocated keystone in its radius: that keystone's lines go and its
// name becomes the timeless one, as the tree planner counts it (public/buildtree.js, summarise).
function withConqueredKeystones(index, placements, effectLists, keystones) {
  for (const placement of placements) {
    const choice = placement.choice;
    if (!choice || choice.kind !== 'timeless' || !choice.keystone) {
      continue;
    }
    for (const id of placement.area || []) {
      const node = index.tree.nodes.get(id);
      const position = node && node.kind === 'keystone' ? keystones.indexOf(node.name) : -1;
      if (position < 0) {
        continue;
      }
      keystones[position] = choice.keystone;
      const effectsAt = effectLists.indexOf(node.effects);
      if (effectsAt >= 0) {
        effectLists.splice(effectsAt, 1);
      }
    }
  }
}

const RADIUS_OF_KEYSTONE = /^Passives in Radius of (.+) can be Allocated/;

// A Foulborn radius jewel (Foulborn Unnatural Instinct, The Blue Nightmare) is its unique with a mutated line, which may
// be a radius line of its own ("Grants all bonuses of Unallocated Notable Passive Skills in Radius"). It is placed
// as its unique, its rules and effects read from its own lines: a radius line by the rules scripts/radius_jewels.py
// read for it (radiusLineRules in the mechanics data), any other line as an item line (effectsOfWording). Lines
// neither knows are kept as unreadLines, for "Left out". PoB breaks a long line in two; a piece starting in lower
// case continues the line before it, as the wiki's are joined.
function foulbornRadiusChoiceOf(index, item) {
  const base = radiusChoiceOf(index, { ...item, name: withoutFoulborn(item.name) });
  if (base === null || base.kind === 'timeless') {
    return null;
  }
  const rules = [];
  const effects = [];
  const unreadLines = [];
  for (const text of joinedJewelLines(item)) {
    const rule = (index.radiusLineRules || {})[text];
    if (rule) {
      rules.push(rule);
      continue;
    }
    const lineEffects = effectsOfWording(text, index);
    if (lineEffects !== null) {
      effects.push(...lineEffects);
    } else {
      unreadLines.push(text);
    }
  }
  return { ...base, name: item.name, rules, effects, unreadLines };
}

function joinedJewelLines(item) {
  const joined = [];
  for (const line of item.explicits || []) {
    if (line.enchant) {
      continue;
    }
    const text = atMiddleOfRanges(line.text);
    if (joined.length > 0 && /^[a-z]/.test(text)) {
      joined[joined.length - 1] += ' ' + text;
    } else {
      joined.push(text);
    }
  }
  return joined;
}

function radiusKeystoneOf(item) {
  for (const line of [...item.implicits, ...item.explicits]) {
    const match = RADIUS_OF_KEYSTONE.exec(line.text);
    if (match && !match[1].startsWith('<')) {
      return match[1];
    }
  }
  return null;
}

// ---------- cluster jewels ----------
// Every cluster jewel the build socketed, large, medium or small, in an outer socket of our tree or nested in another
// cluster's socket, read passive by passive. Path of Building numbers a cluster's passives (PassiveSpec.lua,
// BuildSubgraph; read 2026-12-10 for v2.69.0): from 0x10000, plus the outer socket's expansion index << 6 for a jewel in
// a large socket or the socket's expansion index << 9 for one in a medium socket (a nested jewel starts from its parent's
// number), plus the jewel's size index << 4, plus the passive's place. The places of its jewel sockets, notables and
// small passives follow from its size and counts (CLUSTER_LAYOUTS), so the allocated ids say exactly which of its
// passives the build took. The notables take their places in the game's order (the mechanics data's
// jewels.notableOrder, from the game files). The sockets a cluster opens are real tree ids (tree-poe1.json's
// pob.clusterSockets for the outer sockets, pob.innerClusterSockets for the nested ones); a jewel in one is read where
// it sits (treeJewelsInto, or here when it is a cluster jewel itself).
// Returns { effectLists, nodeIds: the ids it accounts for, innerSockets: the allocated sockets inside clusters }.
const CLUSTER_PASSIVE_ID_START = 0x10000;
const CLUSTER_LARGE_SOCKET_SHIFT = 64;
const CLUSTER_MEDIUM_SOCKET_SHIFT = 512;
const CLUSTER_SIZE_SHIFT = 16;
const CLUSTER_MASTERY_PLACE = 12;
// Each size's places (Path of Building's ClusterJewels.lua, which copies the game's PassiveTreeExpansionJewelSizes).
const CLUSTER_LAYOUTS = {
  'Small Cluster Jewel': { size: 'Small', sizeIndex: 0, smallPlaces: [0, 4, 2], notablePlaces: [4], socketPlaces: [4] },
  'Medium Cluster Jewel': { size: 'Medium', sizeIndex: 1, smallPlaces: [0, 6, 8, 4, 10, 2], notablePlaces: [6, 10, 2, 0],
    socketPlaces: [6] },
  'Large Cluster Jewel': { size: 'Large', sizeIndex: 2, smallPlaces: [0, 4, 6, 8, 10, 2, 7, 5, 9, 3, 11, 1],
    notablePlaces: [6, 4, 8, 10, 2], socketPlaces: [4, 8, 6] },
};
// A cluster's first, second and third jewel sockets open the proxy group's sockets of expansion index 0, 2 and 1.
const CLUSTER_SOCKET_EXPANSION_INDICES = [0, 2, 1];
const CLUSTER_ENCHANT = 'Added Small Passive Skills grant: ';
const CLUSTER_ADDS = /^Adds (\d+) Passive Skills?$/;
const CLUSTER_SOCKETS = /^(\d+|a) Added Passive Skills? (?:is a|are) Jewel Sockets?$/;
// Voices: "Adds 3 Jewel Socket Passive Skills", "Adds 3 Small Passive Skills which grant nothing".
const CLUSTER_SOCKET_PASSIVES = /^Adds (\d+) Jewel Socket Passive Skills?$/;
const CLUSTER_NOTHING_PASSIVES = /^Adds (\d+) Small Passive Skills? which grant nothing$/;
const CLUSTER_SMALL_GRANT = /^Added Small Passive Skills grant: (.+)$/;
const CLUSTER_SMALL_ALSO_GRANT = /^Added Small Passive Skills also grant: (.+)$/;
const CLUSTER_SMALL_EFFECT = /^Added Small Passive Skills have (\d+(?:\.\d+)?)% increased Effect$/;
const CLUSTER_NOTABLE_LINE = /^1 Added Passive Skill is (.+)$/;

function clusterJewelsOf(pobBuild, index, allocated, leftOut) {
  // socketRoutes: each allocated socket inside a cluster, with the socket of the cluster that opens it and the
  // allocated passives on the way from that socket to it (Split Personality counts them).
  const result = { effectLists: [], nodeIds: new Set(), innerSockets: new Set(), socketRoutes: new Map() };
  const allocatedIds = new Set(allocated);
  const jewelOfSocket = new Map();
  for (const socket of (pobBuild.tree && pobBuild.tree.sockets) || []) {
    const item = pobBuild.items.get(socket.itemId);
    if (item && isClusterJewel(item)) {
      jewelOfSocket.set(socket.nodeId, item);
    }
  }
  const pob = index.tree.pob || {};
  const outerSockets = pob.clusterSockets || {};
  const context = { index, allocatedIds, jewelOfSocket, innerSocketData: pob.innerClusterSockets || {}, result, leftOut };
  const placed = new Set();
  for (const [socketId, socketData] of Object.entries(outerSockets)) {
    const item = jewelOfSocket.get(socketId);
    if (item && allocatedIds.has(socketId)) {
      readClusterJewel(item, socketId, { ...socketData, size: 2 }, CLUSTER_PASSIVE_ID_START, context, placed);
      placed.add(socketId);
    }
  }
  for (const [socketId, item] of jewelOfSocket) {
    if (!placed.has(socketId)) {
      leftOut.push('cluster jewel ' + item.name + ' (its socket isn\'t allocated, or isn\'t one our tree has)');
    }
  }
  return result;
}

// One cluster jewel in a socket ({ size: 2, 1 or 0, index, inner }), and the cluster jewels nested in its sockets.
function readClusterJewel(item, socketId, socketData, parentId, context, placed) {
  const { index, allocatedIds, jewelOfSocket, innerSocketData, result, leftOut } = context;
  const layout = CLUSTER_LAYOUTS[item.base];
  const jewel = clusterContentsOf(item, index, leftOut);
  if (!layout || jewel === null) {
    leftOut.push('cluster jewel ' + item.name + ' (a kind we can\'t read)');
    return;
  }
  let id = parentId;
  if (socketData.size === 2) {
    id += socketData.index * CLUSTER_LARGE_SOCKET_SHIFT;
  } else if (socketData.size === 1) {
    id += socketData.index * CLUSTER_MEDIUM_SOCKET_SHIFT;
  }
  const firstId = id + layout.sizeIndex * CLUSTER_SIZE_SHIFT;
  const places = clusterPlacesOf(layout, jewel);
  result.nodeIds.add(String(firstId + CLUSTER_MASTERY_PLACE));
  places.notables.forEach((place, position) => {
    const nodeId = String(firstId + place);
    result.nodeIds.add(nodeId);
    const notable = jewel.notables[position];
    if (!allocatedIds.has(nodeId) || !notable) {
      return;
    }
    if (notable.effects) {
      result.effectLists.push(notable.effects);
    } else {
      leftOut.push('cluster jewel ' + item.name + ': the notable ' + notable.name + ' (not in our data)');
    }
  });
  let smallsAllocated = 0;
  for (const place of places.smalls) {
    const nodeId = String(firstId + place);
    result.nodeIds.add(nodeId);
    if (allocatedIds.has(nodeId)) {
      smallsAllocated += 1;
    }
  }
  if (smallsAllocated > 0) {
    const effectScale = 1 + jewel.smallIncreasedEffect / 100;
    result.effectLists.push(scaledEffectsOf(jewel.smallEffects, smallsAllocated * effectScale));
  }
  recordSocketRoutes(socketId, firstId, places, socketData, allocatedIds, result, layout);
  places.sockets.forEach(expansionIndex => {
    const innerId = (socketData.inner || {})[String(expansionIndex)];
    if (!innerId) {
      return;
    }
    result.nodeIds.add(innerId);
    if (!allocatedIds.has(innerId)) {
      return;
    }
    result.innerSockets.add(innerId);
    const innerJewel = jewelOfSocket.get(innerId);
    const innerData = innerSocketData[innerId];
    if (innerJewel && innerData) {
      readClusterJewel(innerJewel, innerId, innerData, id, context, placed);
      placed.add(innerId);
    }
  });
}

// The way round a cluster from its entrance (its first place, joined to the socket it sits in) to each of its
// allocated jewel sockets: the allocated passives passed, the entrance included, the shorter way of the ring (a small
// cluster's passives are a line, not a ring). A way through an unallocated passive isn't one.
function recordSocketRoutes(socketId, firstId, places, socketData, allocatedIds, result, layout) {
  const allocatedAt = new Map();
  for (const place of [...places.notables, ...places.smalls]) {
    allocatedAt.set(place, allocatedIds.has(String(firstId + place)));
  }
  const innerIds = places.sockets.map(expansionIndex => (socketData.inner || {})[String(expansionIndex)]);
  places.socketPlaces.forEach((place, position) => {
    allocatedAt.set(place, Boolean(innerIds[position]) && allocatedIds.has(innerIds[position]));
  });
  const ring = [...allocatedAt.keys()].sort((first, second) => first - second);
  places.socketPlaces.forEach((place, position) => {
    const innerId = innerIds[position];
    if (!innerId || !allocatedIds.has(innerId)) {
      return;
    }
    const at = ring.indexOf(place);
    const ways = [ring.slice(0, at)];
    if (layout.size !== 'Small') {
      ways.push([ring[0], ...ring.slice(at + 1).reverse()]);
    }
    let best = null;
    for (const way of ways) {
      if (way.every(passed => allocatedAt.get(passed)) && (best === null || way.length < best)) {
        best = way.length;
      }
    }
    if (best !== null) {
      result.socketRoutes.set(innerId, { parent: socketId, passives: best });
    }
  });
}

// A cluster jewel's own lines: its counts, its notables (in the game's order, with their effects or null), its small
// passives' effects (the enchant's, read for a large type from our cluster data, and the "also grant" lines) and their
// "increased Effect". null when it says nothing a cluster jewel says.
function clusterContentsOf(item, index, leftOut) {
  const jewel = { nodeCount: null, socketCount: 0, nothingCount: 0, notables: [], smallEffects: [], smallIncreasedEffect: 0 };
  const largeType = item.base === 'Large Cluster Jewel' ? clusterTypeOf(item, index) : null;
  let readSomething = false;
  for (const line of clusterLinesOf(item)) {
    const addsMatch = CLUSTER_ADDS.exec(line);
    const socketsMatch = CLUSTER_SOCKETS.exec(line) || CLUSTER_SOCKET_PASSIVES.exec(line);
    const nothingMatch = CLUSTER_NOTHING_PASSIVES.exec(line);
    const smallMatch = CLUSTER_SMALL_GRANT.exec(line) || CLUSTER_SMALL_ALSO_GRANT.exec(line);
    const effectMatch = CLUSTER_SMALL_EFFECT.exec(line);
    const notableMatch = CLUSTER_NOTABLE_LINE.exec(line);
    if (addsMatch) {
      jewel.nodeCount = Number(addsMatch[1]);
    } else if (socketsMatch) {
      jewel.socketCount = socketsMatch[1] === 'a' ? 1 : Number(socketsMatch[1]);
    } else if (nothingMatch) {
      jewel.nothingCount = Number(nothingMatch[1]);
    } else if (effectMatch) {
      jewel.smallIncreasedEffect += Number(effectMatch[1]);
    } else if (smallMatch) {
      readSmallGrantInto(jewel, item, line, smallMatch[1], largeType, index, leftOut);
    } else if (notableMatch) {
      const name = notableMatch[1];
      jewel.notables.push({ name, effects: clusterNotableEffectsOf(name, largeType, index) });
    } else {
      continue;
    }
    readSomething = true;
  }
  if (!readSomething) {
    return null;
  }
  const order = index.clusterNotableOrder || {};
  const orderOf = notable => (notable.name in order ? order[notable.name] : Number.MAX_SAFE_INTEGER);
  jewel.notables.sort((first, second) => orderOf(first) - orderOf(second));
  if (jewel.nodeCount === null) {
    jewel.nodeCount = jewel.socketCount + jewel.notables.length + jewel.nothingCount;
  }
  return jewel;
}

// A small passive's line: the enchant of a large type our data knows is read from that type (its "small" effects),
// any other line through the wiki's item mod lines.
function readSmallGrantInto(jewel, item, line, text, largeType, index, leftOut) {
  if (largeType && line.startsWith(CLUSTER_ENCHANT) && (largeType.smallLines || []).includes(text)) {
    if (!jewel.largeTypeRead) {
      jewel.smallEffects.push(...(largeType.small || []));
      jewel.largeTypeRead = true;
    }
    return;
  }
  const effects = effectsOfLine(text, templateOf(text), index);
  if (effects === null) {
    leftOut.push('cluster jewel ' + item.name + ': its small passives\' "' + text + '"');
  } else {
    jewel.smallEffects.push(...effects);
  }
}

function clusterNotableEffectsOf(name, largeType, index) {
  const byName = (index.clusterNotables || {})[name];
  if (byName) {
    return byName;
  }
  const ofType = largeType ? largeType.notables.find(entry => entry.name === name) : null;
  return ofType ? ofType.effects : null;
}

// The places of a cluster's jewel sockets (as the expansion indices of the sockets they open), notables and small
// passives (Path of Building's PassiveSpec.lua, BuildSubgraph, and ItemTools.lua, getClusterJewelNotableIndices).
function clusterPlacesOf(layout, jewel) {
  const notableCount = jewel.notables.length;
  const socketPlaces = new Set();
  const sockets = [];
  const socketPlaceList = [];
  if (layout.size === 'Large' && jewel.socketCount === 1) {
    socketPlaces.add(6);
    sockets.push(1);
    socketPlaceList.push(6);
  } else {
    for (let position = 0; position < jewel.socketCount && position < layout.socketPlaces.length; position += 1) {
      socketPlaces.add(layout.socketPlaces[position]);
      sockets.push(CLUSTER_SOCKET_EXPANSION_INDICES[position]);
      socketPlaceList.push(layout.socketPlaces[position]);
    }
  }
  const notables = [];
  for (const listed of layout.notablePlaces) {
    if (notables.length === notableCount) {
      break;
    }
    const place = mediumNotablePlace(layout, jewel, listed);
    if (!socketPlaces.has(place)) {
      notables.push(place);
    }
  }
  notables.sort((first, second) => first - second);
  const taken = new Set([...socketPlaces, ...notables]);
  const smallCount = jewel.nodeCount - jewel.socketCount - notableCount;
  const smalls = [];
  for (const listed of layout.smallPlaces) {
    if (smalls.length >= smallCount) {
      break;
    }
    const place = mediumSmallPlace(layout, jewel, listed);
    if (!taken.has(place)) {
      smalls.push(place);
      taken.add(place);
    }
  }
  return { sockets, socketPlaces: socketPlaceList, notables, smalls };
}

// A medium cluster's notables move on a jewel without sockets with 2 notables, and on a jewel of 4 passives.
function mediumNotablePlace(layout, jewel, place) {
  if (layout.size !== 'Medium') {
    return place;
  }
  if (jewel.socketCount === 0 && jewel.notables.length === 2) {
    if (place === 6) {
      return 4;
    }
    if (place === 10) {
      return 8;
    }
  } else if (jewel.nodeCount === 4) {
    if (place === 10) {
      return 9;
    }
    if (place === 2) {
      return 3;
    }
  }
  return place;
}

// A medium cluster's small passives move on a jewel of 5 or 4 passives.
function mediumSmallPlace(layout, jewel, place) {
  if (layout.size !== 'Medium') {
    return place;
  }
  if (jewel.nodeCount === 5 && place === 4) {
    return 3;
  }
  if (jewel.nodeCount === 4) {
    if (place === 8) {
      return 9;
    }
    if (place === 4) {
      return 3;
    }
  }
  return place;
}

function isClusterJewel(item) {
  return /Cluster Jewel$/.test(item.base);
}

// The type whose small passive lines are this jewel's enchant lines, in either order.
function clusterTypeOf(item, index) {
  const enchants = clusterLinesOf(item).filter(line => line.startsWith(CLUSTER_ENCHANT))
    .map(line => line.slice(CLUSTER_ENCHANT.length)).sort();
  if (enchants.length === 0) {
    return null;
  }
  for (const type of index.largeClusters || []) {
    const smallLines = [...(type.smallLines || [])].sort();
    if (smallLines.length === enchants.length && smallLines.every((line, position) => line === enchants[position])) {
      return type;
    }
  }
  return null;
}

function clusterLinesOf(item) {
  return [...item.implicits, ...item.explicits].map(line => line.text);
}

function scaledEffectsOf(effects, factor) {
  const scaled = [];
  for (const effect of effects) {
    if (typeof effect.value === 'number') {
      scaled.push({ ...effect, value: effect.value * factor });
    } else {
      scaled.push(effect);
    }
  }
  return scaled;
}

// A rare or magic jewel's lines matched against our jewel mods (an abyss jewel's against its base's abyss mods); a line
// none of them has is read through the wiki's item mod lines (lineReadings), else listed as unread.
const ABYSS_BASE = /(\w+ Eye Jewel)\b/;

function readJewelLines(item, index, effectLists, leftOut) {
  const abyssBase = ABYSS_BASE.exec(item.base || item.name);
  const mods = abyssBase ? ((index.abyssJewelMods || {})[abyssBase[1]] || []) : (index.jewelMods || []);
  const templates = jewelTemplatesOf(mods);
  const texts = [...item.implicits, ...item.explicits].filter(line => !line.enchant).map(line => atMiddleOfRanges(line.text));
  let position = 0;
  while (position < texts.length) {
    let best = null;
    for (const candidate of templates.get(templateOf(texts[position])) || []) {
      const count = candidate.lineTemplates.length;
      const fits = candidate.lineTemplates.every((template, offset) => templateOf(texts[position + offset] || '') === template);
      if (fits && (best === null || count > best.lineTemplates.length)) {
        best = candidate;
      }
    }
    if (best === null) {
      const read = effectsOfLine(texts[position], templateOf(texts[position]), index);
      if (read !== null) {
        effectLists.push(read);
      } else if (!NOTHING_TO_COUNT.some(pattern => pattern.test(texts[position]))) {
        leftOut.push('jewel ' + item.name + ': "' + texts[position] + '"');
      }
      position += 1;
      continue;
    }
    const count = best.lineTemplates.length;
    const scale = scaleOf(numbersOf(texts.slice(position, position + count).join('\n')), best.middles);
    effectLists.push(best.mod.effects.map(effect => (typeof effect.value === 'number' ? { ...effect, value: effect.value * scale } : effect)));
    position += count;
  }
}

// A roll written as a range without PoB's {range:} marker ("(5-7)% increased maximum Life", as our export writes a
// jewel's lines) is at the middle of its range, as PoB rolls it by default (its default affix quality, 0.5).
function atMiddleOfRanges(text) {
  return String(text).replace(RANGE, (whole, low, high) => String((Number(low) + Number(high)) / 2));
}

// Our jewel mods by their first line's template. Their text gives ranges ("(6-10)% increased Global Accuracy
// Rating"), and their effects are read at the middle of each range (middles).
const RANGE = /\((\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)\)/g;
const jewelTemplatesByMods = new WeakMap();
function jewelTemplatesOf(mods) {
  let templates = jewelTemplatesByMods.get(mods);
  if (templates !== undefined) {
    return templates;
  }
  templates = new Map();
  for (const mod of mods) {
    const lines = String(mod.text || '').split('\n');
    const lineTemplates = lines.map(line => templateOf(line.replace(RANGE, '#')));
    const middles = [];
    for (const line of lines) {
      const withMiddles = line.replace(RANGE, (whole, low, high) => String((Number(low) + Number(high)) / 2));
      middles.push(...numbersOf(withMiddles));
    }
    if (!templates.has(lineTemplates[0])) {
      templates.set(lineTemplates[0], []);
    }
    templates.get(lineTemplates[0]).push({ mod, lineTemplates, middles });
  }
  jewelTemplatesByMods.set(mods, templates);
  return templates;
}

// The ascendancy and bloodline notables allocated in PoB, by the names our PoB node table (tree-poe1.json's pob)
// gives their ids. A bloodline piece is found by its node first: its small passives share names ("Rage" is one
// piece per notable it leads to, "Rage (path to The Wild Bear)"). A piece on the path to another allocated piece is
// left to that one, which counts it already (buildgen.js, onPathOf).
function ascendancyNotableNamesOf(pobBuild, index, ascendancy, leftOut) {
  const graph = index.tree && index.tree.pob ? index.tree.pob.nodes : null;
  const names = [];
  if (!graph) {
    return names;
  }
  const bloodlinePieces = [];
  for (const id of (pobBuild.tree && pobBuild.tree.nodes) || []) {
    const node = graph[id];
    if (!node) {
      continue;
    }
    const bloodlinePiece = (index.bloodlineNotables || []).find(entry => entry.nodeId === id);
    if (bloodlinePiece) {
      bloodlinePieces.push(bloodlinePiece);
      continue;
    }
    const name = node[1];
    const known = findByName(ascendancy.notables, name) || findByName(index.bloodlineNotables || [], name);
    if (known) {
      names.push(known.name);
    }
  }
  for (const piece of bloodlinePieces) {
    const onAnotherPath = bloodlinePieces.some(other => other !== piece && (other.pathNodeIds || []).includes(piece.nodeId));
    if (!onAnotherPath) {
      names.push(piece.name);
    }
  }
  return names;
}

// ---------- items ----------
// The items PoB has in the active set's slots, with our slot for each.
function wornItemsOf(pobBuild) {
  const worn = [];
  for (const slot of pobBuild.slots) {
    const item = pobBuild.items.get(slot.itemId);
    if (!item) {
      continue;
    }
    worn.push({ pobSlot: slot.name, slot: SLOT_OF_POB_SLOT[slot.name] || null, item });
  }
  return worn;
}

// The worn uniques we know by name, unique jewels in the tree's sockets too (except those that work on their radius,
// which treeJewelsInto reads), each as it is worn (uniqueAsWornOf): [{ name, extraEffects }].
function uniquesAsWornOf(worn, pobBuild, index, leftOut) {
  const found = [];
  const inItems = entry => entry.slot !== null || /Abyssal Socket/.test(entry.pobSlot);
  const uniqueItems = worn.filter(entry => inItems(entry) && isUniqueItem(entry.item)).map(entry => entry.item);
  const socketOfItem = new Map();
  for (const socket of (pobBuild.tree && pobBuild.tree.sockets) || []) {
    const item = pobBuild.items.get(socket.itemId);
    // A unique cluster jewel (Megalomaniac, Voices) is read with the clusters (clusterJewelsOf).
    if (item && isUniqueItem(item) && !isClusterJewel(item) && radiusChoiceOf(index, item) === null) {
      uniqueItems.push(item);
      socketOfItem.set(item, socket.nodeId);
    }
  }
  const clusterRoutes = index.tree ? clusterJewelsOf(pobBuild, index, (pobBuild.tree && pobBuild.tree.nodes) || [], []).socketRoutes : new Map();
  const context = { influenceCounts: influenceCountsOf(worn), pobBuild, index, socketOfItem, clusterRoutes };
  // Unique flasks are worn as uniques, as the generator wears them (Bottled Faith's crit, Starlight Chalice's
  // exposure); flaskNamesOf leaves them out.
  const flaskItems = new Set(uniqueFlaskItemsOf(pobBuild, index));
  for (const item of flaskItems) {
    uniqueItems.push(item);
  }
  for (const item of uniqueItems) {
    const asWorn = uniqueAsWornOf(item, index, leftOut, flaskItems.has(item), context);
    if (asWorn) {
      found.push(asWorn);
    } else {
      leftOut.push('the unique ' + item.name);
    }
  }
  return found;
}

// ---------- uniques as worn ----------
// Our data reads a unique from the wiki's text: its fixed lines at the middle of their rolls, without the random
// modifier it rolled (Watcher's Eye's aura mods, Ralakesh's Impatience's charge modifier) or a corruption. The item
// pasted from Path of Building has its own lines, so the version of it whose own lines match most is taken (Grand
// Spectrum's), and every line of the item that isn't one of that version's is read through the wiki's item mod lines
// (lineReadings in the mechanics data, read by scripts/mechanics_vocabulary.py): a corrupted implicit (+1 to Maximum
// Power Charges), the random modifier, a mutation. A line none of them knows is listed as unread. The version's own
// lines keep their reading (local lines, keystones and the rest as the generator reads them).
// Returns { name, unique, extraEffects } or null for a unique our data doesn't have. A flask's other lines (crafted
// "increased effect" and the like) are the flask's own and aren't read as the character's.
function uniqueAsWornOf(item, index, leftOut, isFlask = false, context = null) {
  // A Foulborn unique is the unique with a mutated modifier in place of one of its own: read as the unique, the
  // mutated line among its extra lines.
  const name = withoutFoulborn(item.name);
  const known = index.readableUniques || index.uniques || [];
  const versions = known.filter(unique => unique.name === name || unique.baseName === name);
  if (versions.length === 0) {
    return null;
  }
  const ownLines = itemLinesOf(item);
  const version = versionOfSocketColour(versions, item) || bestMatchingVersion(versions, ownLines);
  const own = ownTemplatesOf(version);
  // Path of Building writes a long line as two ("... if" / "6 Shaper Items are Equipped"): joined again when the two
  // make a line we know.
  const lines = joinedSplitLines(ownLines, own, index);
  const extraEffects = [];
  if (isFlask) {
    // A flask's "70% increased effect" (crafted or its prefix) raises its own buff (localFlaskEffect, read where the
    // generator scales a flask's buff).
    const localEffect = flaskLocalEffectOf(item);
    const worn = localEffect > 0 ? { ...version, localFlaskEffect: localEffect } : version;
    return { name: version.name, unique: worn, extraEffects, replaces: localEffect > 0 };
  }
  // The item's own quality, which a quality enchantment can turn to another stat (qualityLineOf).
  const quality = { physical: item.quality || 0, defences: item.quality || 0 };
  let socketEffect = 0;
  for (const line of lines) {
    const template = templateOf(line);
    const perPassive = SOCKET_EFFECT_PER_PASSIVE.exec(line);
    if (perPassive) {
      socketEffect = Number(perPassive[1]);
      continue;
    }
    if (own.has(template) || isHandledElsewhere(line)) {
      continue;
    }
    const qualityLine = qualityLineOf(line, item, quality);
    if (qualityLine === '') {
      continue;
    }
    const influenced = influenceConditionalLine(line, context);
    if (influenced === '') {
      continue;
    }
    const read = influenced || qualityLine || line;
    const effects = effectsOfLine(read, templateOf(read), index);
    if (effects === null) {
      if (!NOTHING_TO_COUNT.some(pattern => pattern.test(line))) {
        leftOut.push(item.name + ': "' + line + '"');
      }
      continue;
    }
    extraEffects.push(...effects);
  }
  // Split Personality: all its lines, its own and the rolled ones, raised by its socket's effect.
  const effectScale = socketEffect > 0 ? splitPersonalityFactor(socketEffect, item, context, leftOut) : 1;
  return { name: version.name, unique: version, extraEffects: scaledEffectsOf(extraEffects, effectScale), quality, effectScale };
}

// Foil uniques (Rarity: RELIC) are uniques.
function isUniqueItem(item) {
  return item.rarity === 'UNIQUE' || item.rarity === 'RELIC';
}

// A line and the next one as one, when the first alone is no line we know and the two together are.
function joinedSplitLines(lines, own, index) {
  const special = text => own.has(templateOf(text)) || INFLUENCE_CONDITION.test(text) || SOCKET_EFFECT_PER_PASSIVE.test(text);
  const known = text => special(text) || lineReadingsOf(index).has(templateOf(text));
  const joined = [];
  let position = 0;
  while (position < lines.length) {
    const line = lines[position];
    const next = lines[position + 1];
    // A joined line the unique's own text or a rule names wins over a half line the wiki happens to list alone, as long
    // as the second half isn't a whole line itself.
    const joinedLine = next === undefined ? null : line + ' ' + next;
    const nextStandsAlone = next !== undefined && known(next);
    if (joinedLine !== null && !nextStandsAlone && (special(joinedLine) || (!known(line) && known(joinedLine)))) {
      joined.push(line + ' ' + next);
      position += 2;
      continue;
    }
    joined.push(line);
    position += 1;
  }
  return joined;
}

// Bound By Destiny: "15% increased Attributes if 6 Elder Items are Equipped" holds when that many worn items have the
// influence. Returns the line without its condition when it holds, '' when it doesn't, null for any other line.
const INFLUENCE_CONDITION = /^(.+?) if (\d+) (Shaper|Elder|Crusader|Hunter|Redeemer|Warlord) Items are Equipped$/;

function influenceConditionalLine(line, context) {
  const match = INFLUENCE_CONDITION.exec(line);
  if (!match) {
    return null;
  }
  const count = (context && context.influenceCounts[match[3]]) || 0;
  return count >= Number(match[2]) ? match[1] : '';
}

function influenceCountsOf(worn) {
  const counts = {};
  for (const entry of worn) {
    if (entry.slot === null) {
      continue;
    }
    for (const influence of entry.item.influences || []) {
      counts[influence] = (counts[influence] || 0) + 1;
    }
  }
  return counts;
}

// Split Personality: its other lines raised by the socket's effect, N% per allocated passive between the socket and
// the class's start (allocatedPassivesBetween in public/buildradius.js).
const SOCKET_EFFECT_PER_PASSIVE = /^This Jewel's Socket has (\d+)% increased effect per Allocated Passive Skill between it and your Class' starting location$/;

// The allocated passives between the class start and a socket: along the tree, then for a socket inside a cluster,
// the cluster's socket itself and the way round the cluster (recordSocketRoutes), nested clusters in turn.
function passivesToSocket(context, startId, socketId, allocated) {
  const route = context.clusterRoutes.get(socketId);
  if (!route) {
    return allocatedPassivesBetween(context.index.tree, startId, socketId, allocated);
  }
  const toParent = passivesToSocket(context, startId, route.parent, allocated);
  return toParent === null ? null : toParent + 1 + route.passives;
}

function splitPersonalityFactor(perPassive, item, context, leftOut) {
  const socketId = context && context.socketOfItem.get(item);
  const startId = socketId ? context.index.tree.starts[context.pobBuild.className] : null;
  const allocated = new Set((context && context.pobBuild.tree && context.pobBuild.tree.nodes) || []);
  const between = startId ? passivesToSocket(context, startId, socketId, allocated) : null;
  if (between === null) {
    leftOut.push(item.name + ': its socket\'s effect (no allocated path from the class start)');
    return 1;
  }
  return 1 + perPassive * between / 100;
}

// A quality enchantment's line on a pasted unique (readEnchantInto for a rare): '' when it only takes quality off the
// physical damage or defences (noted in quality), the line it comes to at the item's quality for "per N% Quality",
// null for any other line.
function qualityLineOf(line, item, quality) {
  if (QUALITY_OFF_PHYSICAL.test(line)) {
    quality.physical = 0;
    return '';
  }
  if (QUALITY_OFF_DEFENCES.test(line)) {
    quality.defences = 0;
    return '';
  }
  const perQuality = PER_QUALITY.exec(line);
  if (!perQuality) {
    return null;
  }
  const steps = Math.floor((item.quality || 0) / Number(perQuality[4]));
  return steps > 0 ? perQuality[1] + Number(perQuality[2]) * steps + perQuality[3] : '';
}

// The item's implicit and explicit lines at the middle of any range, without enchantments.
function itemLinesOf(item) {
  const lines = [];
  for (const line of [...(item.implicits || []), ...(item.explicits || [])]) {
    if (!line.enchant) {
      lines.push(atMiddleOfRanges(line.text));
    }
  }
  return lines;
}

// A unique whose versions are named by a socket's colour ("The Pariah (Blue socket)"): the version of the item's
// socket, when it has sockets of one colour.
const COLOUR_OF_SOCKET_LETTER = { R: 'Red', G: 'Green', B: 'Blue', W: 'White' };
function versionOfSocketColour(versions, item) {
  const letters = new Set(String(item.sockets || '').replace(/[^RGBW]/g, '').split('').filter(Boolean));
  if (letters.size !== 1) {
    return null;
  }
  const colour = COLOUR_OF_SOCKET_LETTER[[...letters][0]];
  return versions.find(version => version.name.endsWith('(' + colour + ' socket)')) || null;
}

function bestMatchingVersion(versions, lines) {
  const templates = lines.map(templateOf);
  let best = versions[0];
  let bestCount = -1;
  for (const version of versions) {
    const own = ownTemplatesOf(version);
    const count = templates.filter(template => own.has(template)).length;
    if (count > bestCount) {
      best = version;
      bestCount = count;
    }
  }
  return best;
}

// The templates of a unique's own lines (its implicit and explicit text at the middle of their ranges), remembered.
const ownTemplatesByUnique = new WeakMap();
function ownTemplatesOf(unique) {
  let templates = ownTemplatesByUnique.get(unique);
  if (templates !== undefined) {
    return templates;
  }
  templates = new Set();
  const text = unique.text || {};
  for (const line of [...(text.implicit || []), ...(text.explicit || [])]) {
    templates.add(templateOf(atMiddleOfRanges(line)));
  }
  ownTemplatesByUnique.set(unique, templates);
  return templates;
}

// An anointment ("Allocates Disciple of the Slaughter") is read with the amulet's anointment (anointmentOf).
// Sublime Vision's aura rule is read with the buffs (onlyAuraOf).
function isHandledElsewhere(line) {
  return /^Allocates /.test(line) || ONLY_AURA.test(line);
}

// A line's effects from the wiki's item mod lines, scaled from the line read there to this one's numbers; null when
// no item mod has the line.
function effectsOfLine(line, template, index) {
  const reading = lineReadingsOf(index).get(template);
  if (!reading) {
    return null;
  }
  const [readNumbers, effects] = reading;
  const scale = scaleOf(numbersOf(line), readNumbers);
  return effects.map(effect => (typeof effect.value === 'number' && scale !== 1 ? { ...effect, value: effect.value * scale } : effect));
}

// The rebuilt build's uniques with the lines each carries beyond its version's own, matched by name in order (three
// Grand Spectrums each get their own); a worn unique the rebuild left out (one the generator doesn't score) is added
// when it carries lines of its own or extra ones.
function withUniquesAsWorn(build, wornUniques) {
  const pending = [...(wornUniques || [])];
  const uniques = [];
  for (const unique of build.uniques || []) {
    const position = pending.findIndex(entry => entry.name === unique.name);
    if (position < 0) {
      uniques.push(unique);
      continue;
    }
    const [entry] = pending.splice(position, 1);
    const asPasted = entry.replaces ? { ...unique, localFlaskEffect: entry.unique.localFlaskEffect } : withPastedQuality(unique, entry);
    uniques.push(withExtraEffects(asPasted, entry.extraEffects));
  }
  for (const entry of pending) {
    if (entry.unique.effects.length > 0 || entry.extraEffects.length > 0) {
      uniques.push(withExtraEffects(withPastedQuality(entry.unique, entry), entry.extraEffects));
    }
  }
  return { ...build, uniques };
}

// The pasted unique's own quality on its defences and weapon damage (the engine's armourPieceDefenceEffects and
// uniqueWeaponFactorsOf), in place of the usual 20%.
function withPastedQuality(unique, entry) {
  let pasted = unique;
  if (entry.effectScale && entry.effectScale !== 1) {
    pasted = { ...pasted, effects: scaledEffectsOf(pasted.effects, entry.effectScale),
      effectsBesideWeaponSkill: scaledEffectsOf(pasted.effectsBesideWeaponSkill || pasted.effects, entry.effectScale) };
  }
  if (!entry.quality) {
    return pasted;
  }
  return { ...pasted, physicalQuality: entry.quality.physical, defenceQuality: entry.quality.defences };
}

function withExtraEffects(unique, extraEffects) {
  if (extraEffects.length === 0) {
    return unique;
  }
  return { ...unique, effects: [...unique.effects, ...extraEffects], effectsBesideWeaponSkill: [...(unique.effectsBesideWeaponSkill || unique.effects), ...extraEffects] };
}

function uniqueByName(index, name) {
  return findByName(index.uniques, name) || index.uniques.find(unique => unique.baseName === name) || null;
}

// Our weapon kind: a unique weapon's own, a rare's by its base in the Crafting data, with a shield in the off hand
// "shield"; failing that the first the skill is planned with (said in leftOut).
function weaponKindOf(worn, skill, index, leftOut) {
  const mainHand = worn.find(entry => entry.pobSlot === 'Weapon 1');
  const offHand = worn.find(entry => entry.pobSlot === 'Weapon 2');
  const offHandKind = offHand ? offHandKindOf(offHand.item, index) : null;
  const choices = weaponChoicesOf(skill);
  if (offHandKind === 'shield') {
    return 'shield';
  }
  if (offHandKind === 'quiver') {
    return 'bow';
  }
  const kind = mainHand ? weaponKindOfItem(mainHand.item, index) : null;
  if (kind !== null) {
    return kind;
  }
  const guess = choices.find(choice => choice !== 'shield') || choices[0] || 'none';
  leftOut.push('the weapon\'s kind (' + (mainHand ? mainHand.item.base : 'no weapon') + '; counted as ' + guess + ')');
  return guess;
}

// The one-hander held beside a shield (the engine's shieldHand): its kind, or null when the main hand isn't a
// one-handed weapon we know.
function shieldHandKindOf(worn, index) {
  const mainHand = worn.find(entry => entry.pobSlot === 'Weapon 1');
  if (!mainHand) {
    return null;
  }
  const kind = weaponKindOfItem(mainHand.item, index);
  if (kind === null || kind === 'shield' || isTwoHandedWeapon(kind)) {
    return null;
  }
  return kind;
}

function offHandKindOf(item, index) {
  if (isUniqueItem(item)) {
    const unique = uniqueByName(index, item.name);
    if (unique && unique.category === 'Shield') {
      return 'shield';
    }
    if (unique && unique.category === 'Quiver') {
      return 'quiver';
    }
    return null;
  }
  const key = gearKeyOfBase(index, item.base, ['offhand:', 'quiver']);
  if (key === null) {
    return /Quiver$/.test(item.base) ? 'quiver' : null;
  }
  return key === 'quiver' ? 'quiver' : 'shield';
}

function weaponKindOfItem(item, index) {
  if (isUniqueItem(item)) {
    const unique = uniqueByName(index, item.name);
    if (!unique || !unique.weapon) {
      return null;
    }
    return unique.twoHanded && TWO_HANDED_KIND[unique.weapon] ? TWO_HANDED_KIND[unique.weapon] : unique.weapon;
  }
  const key = gearKeyOfBase(index, item.base, ['weapon:']);
  if (key === null) {
    return null;
  }
  return key.replace(/^weapon:(attack-)?/, '');
}

// The Crafting data's pool whose base items include this base, among the keys starting with one of the prefixes, in
// the prefixes' order: an Imperial Staff is in both the attack and the caster staff pools, and an attack skill's
// staff is the attack pool's (poolKeysFor puts it first), with its physical damage (the caster pool has none).
function gearKeyOfBase(index, baseName, prefixes) {
  if (!index.gear || !baseName) {
    return null;
  }
  for (const prefix of prefixes) {
    for (const [key, base] of Object.entries(index.gear.bases)) {
      if (!key.startsWith(prefix)) {
        continue;
      }
      if (base.baseName === baseName || (base.baseItems || []).some(entry => entry.name === baseName)) {
        return key;
      }
    }
  }
  return null;
}

// The rare items as our gear: each on its slot's pool with the affixes its lines match. Unread lines go in leftOut.
// The main skill group's slot (PoB's "Weapon 1", "Gloves"): the item that holds its links, when it isn't the body
// armour (the default six-link; a two-handed weapon is one too and is then exported without a slot).
function withPastedLinkSlot(gear, pobBuild) {
  const group = mainGroupOf(pobBuild);
  const slot = group && group.slot ? SLOT_OF_POB_SLOT[group.slot] : null;
  if (!gear || !slot || slot === 'body' || !gear.items.some(item => item.slot === slot)) {
    return gear;
  }
  return gearWithLinkSlot(gear, slot);
}

function rareGearOf(worn, skill, weapon, index, leftOut) {
  const items = [];
  for (const entry of worn) {
    if (entry.slot === null || entry.item.rarity !== 'RARE') {
      continue;
    }
    // A weapon in the off hand (dual wielding) is a weapon, read against the weapon pools; a quiver with a bow.
    let slot = entry.slot;
    if (slot === 'offhand' && weapon === 'bow') {
      slot = 'quiver';
    } else if (slot === 'offhand' && weaponKindOfItem(entry.item, index) !== null && offHandKindOf(entry.item, index) !== 'shield') {
      slot = 'weapon';
    }
    const item = rareItemOf(entry, slot, skill, weapon, index, leftOut);
    if (item) {
      items.push(item);
    }
  }
  return { level: 'nearPerfect', items };
}

function rareItemOf(entry, slot, skill, weapon, index, leftOut) {
  let keys = poolKeysFor(slot, entry, skill, weapon, index);
  if (keys.length === 0) {
    leftOut.push(entry.pobSlot + ': ' + entry.item.name + ' (no modifier data for it)');
    return null;
  }
  const foundKey = gearKeyOfBase(index, entry.item.base, keys.map(key => key)) || keys[0];
  const baseKnown = gearKeyOfBase(index, entry.item.base, [foundKey]) !== null;
  // The item's own pool first, so its mods are read as that pool's (isBetterMatch).
  const ownKey = foundKey;
  const ordered = [ownKey, ...keys.filter(key => key !== ownKey)];
  keys = ordered;
  const affixes = [];
  const unread = [];
  readLinesInto(entry.item.explicits, keys, index, affixes, unread, 'explicit');
  const { enchants, implicits } = enchantsAndImplicitsOf(entry.item);
  // An implicit line is the base's own (counted with the base) when the Crafting data's base has it; any other one (a
  // Searing Exarch or Eater of Worlds implicit, a corruption, the random implicit of a base that rolls one, the implicit
  // of a base the data doesn't have) is read.
  // Each of the base's lines is used once, and an Eldritch implicit is never the base's ("+14% to Chaos Resistance"
  // beside a Fugitive Boots' own "+(17-23)% to Chaos Resistance" was taken for it; the self test, 2026-12-11).
  const ownTemplates = baseKnown ? baseImplicitTemplatesOf(index, ownKey, entry.item.base) : new Set();
  const otherImplicits = implicits.filter(line => {
    const template = templateOf(atMiddleOfRanges(line.text));
    if (line.eldritch || !ownTemplates.has(template)) {
      return true;
    }
    ownTemplates.delete(template);
    return false;
  });
  readLinesInto(otherImplicits, keys, index, affixes, unread, 'implicit');
  const quality = { physical: entry.item.quality || 0, defences: entry.item.quality || 0 };
  const magnitudes = [];
  for (const line of enchants) {
    readEnchantInto(line, entry.item, keys, index, affixes, unread, quality, magnitudes);
  }
  for (const line of unread) {
    const effects = effectsOfLine(line, templateOf(line), index);
    if (effects !== null) {
      affixes.push(pastedLineAffix(line, effects));
    } else if (!NOTHING_TO_COUNT.some(pattern => pattern.test(line))) {
      leftOut.push(entry.pobSlot + ': "' + line + '"');
    }
  }
  const scaled = affixes.map(affix => withMagnitudes(affix, magnitudes));
  const item = itemWithAffixes(index.gear, slot, ownKey, baseKnown ? entry.item.base : null, scaled, 'nearPerfect');
  // The pasted item's quality and what it raises: a quality enchant can turn it from the weapon's physical damage or
  // the armour's defences to another stat (readEnchantInto).
  return item ? { ...item, physicalQuality: quality.physical, defenceQuality: quality.defences } : null;
}

// ---------- enchantments and implicits of a pasted item ----------
// Path of Building writes an item's enchantments among its implicits, marked {crafted} (or {enchant}); an amulet's
// anointment is read with the tree (anointmentOf).
function enchantsAndImplicitsOf(item) {
  const enchants = [];
  const implicits = [];
  for (const line of item.implicits || []) {
    if (/^Allocates /.test(line.text)) {
      continue;
    }
    if (line.enchant || line.crafted) {
      enchants.push(line);
    } else {
      implicits.push(line);
    }
  }
  return { enchants, implicits };
}

// The templates of the implicit lines the Crafting data gives the base ("+(20-25) to maximum Mana").
function baseImplicitTemplatesOf(index, key, baseName) {
  const base = index.gear.bases[key];
  // Armour and jewellery list their base items; a weapon's base is the item itself (baseName, its implicitText), so a
  // Legion Sword's "40% increased Global Accuracy Rating" read as a second line (the self test, 2026-12-11).
  let baseItem = base && (base.baseItems || []).find(entry => entry.name === baseName);
  if (!baseItem && base && base.baseName === baseName) {
    baseItem = base;
  }
  const templates = new Set();
  for (const line of String((baseItem && baseItem.implicitText) || '').split('\n')) {
    if (line.trim()) {
      templates.add(templateOf(atMiddleOfRanges(line.trim())));
    }
  }
  return templates;
}

// A weapon's or armour's quality enchantment (the 3.25 quality currencies' kinds): "Quality does not increase Physical
// Damage" or "Defences" takes quality off them, and "1% increased Attack Speed per 8% Quality" or "Grants +1 to
// Strength per 2% Quality" gives its stat for every step of the item's quality, rounded down as the game does. A
// "8% increased Explicit Defence Modifier magnitudes" enchantment raises the explicit modifiers with those tags
// (withMagnitudes). Any other enchantment is read like a line of the item.
const QUALITY_OFF_PHYSICAL = /^Quality does not increase Physical Damage$/i;
const QUALITY_OFF_DEFENCES = /^Quality does not increase Defences$/i;
const PER_QUALITY = /^(?:Grants )?(.*?)(\d+(?:\.\d+)?)(.*) per (\d+)% Quality$/;
const MODIFIER_MAGNITUDES = /^(\d+(?:\.\d+)?)% (increased|reduced) Explicit (.+) Modifier magnitudes$/i;
// Path of Building's names for the tags in a magnitude line (Item.lua's modMagnitudeTagMap).
const MAGNITUDE_TAG_OF_WORD = { defence: 'defences' };

function readEnchantInto(line, item, keys, index, affixes, unread, quality, magnitudes) {
  const text = atMiddleOfRanges(line.text);
  if (QUALITY_OFF_PHYSICAL.test(text)) {
    quality.physical = 0;
    return;
  }
  if (QUALITY_OFF_DEFENCES.test(text)) {
    quality.defences = 0;
    return;
  }
  const perQuality = PER_QUALITY.exec(text);
  if (perQuality) {
    const steps = Math.floor((item.quality || 0) / Number(perQuality[4]));
    if (steps > 0) {
      const value = Number(perQuality[2]) * steps;
      readLinesInto([{ text: perQuality[1] + value + perQuality[3] }], keys, index, affixes, unread, 'implicit');
    }
    return;
  }
  const magnitude = MODIFIER_MAGNITUDES.exec(text);
  if (magnitude) {
    const tags = magnitude[3].toLowerCase().split(/\s+/).map(word => MAGNITUDE_TAG_OF_WORD[word] || word);
    const value = Number(magnitude[1]) * (magnitude[2].toLowerCase() === 'reduced' ? -1 : 1);
    magnitudes.push({ tags, value });
    return;
  }
  readLinesInto([{ text }], keys, index, affixes, unread, 'implicit');
}

// An explicit modifier with every tag of a magnitude enchantment, its numbers raised by it.
function withMagnitudes(affix, magnitudes) {
  if (affix.affix !== 'p' && affix.affix !== 's') {
    return affix;
  }
  let factor = 1;
  for (const magnitude of magnitudes) {
    if (magnitude.tags.every(tag => (affix.tags || []).includes(tag))) {
      factor += magnitude.value / 100;
    }
  }
  if (factor === 1) {
    return affix;
  }
  const effects = affix.effects.map(effect => (typeof effect.value === 'number' ? { ...effect, value: effect.value * factor } : effect));
  return { ...affix, effects };
}

// A line the Crafting data has no modifier for, read through the wiki's item mod lines, as an implicit of the item.
function pastedLineAffix(line, effects) {
  return { id: 'pasted:' + line, text: line, shown: line, affix: 'i', groups: [], effects, source: 'pasted', tags: [] };
}

// Lines that change nothing our engine counts: how the item can be crafted, what it sells for, its requirements, and the
// Tower lines that only work in their league's encounter. Not listed as unread.
const NOTHING_TO_COUNT = [
  /^[+-]\d+ (?:Prefix|Suffix) Modifiers? allowed$/i,
  /^Implicit Modifiers Cannot Be Changed$/i,
  /^Cannot roll (?:Caster|Attack) Modifiers$/i,
  /^Item sells for much more to vendors$/i,
  /^Foil Unique \(/i,
  /^\d+% (?:increased|reduced) Attribute Requirements$/i,
  /^Your (?:Meteor|Chilling|Fireball|Empowering|Sentinel|Flamethrower|Imbuing|Lightning Storm|Scout|Shock Nova|Smothering|Stone Gaze|Summoning|Temporal|Arc|Glacial Cage|Seismic) Towers? /i,
];

// The Crafting data's pools an item's lines are matched against: every defence type of an armour slot, the weapon
// kind's attack and caster pools (its rare is solved on the first).
function poolKeysFor(slot, entry, skill, weapon, index) {
  const keys = Object.keys(index.gear.bases);
  if (slot === 'weapon') {
    const kind = weaponKindOfItem(entry.item, index) || (weapon === 'shield' ? null : weapon);
    const attack = (skill.types || []).includes('Attack');
    const ordered = [];
    for (const key of keys) {
      if (!key.startsWith('weapon:')) {
        continue;
      }
      const keyKind = key.replace(/^weapon:(attack-)?/, '');
      if (kind !== null && keyKind !== kind) {
        continue;
      }
      const isAttackPool = key.startsWith('weapon:attack-');
      if (isAttackPool === attack) {
        ordered.unshift(key);
      } else {
        ordered.push(key);
      }
    }
    return ordered;
  }
  return keys.filter(key => key === slot || key.startsWith(slot + ':'));
}

// Each line matched to a mod of the pools (a mod of two lines takes both), at the tier nearest its numbers. lineKind
// is 'explicit', 'implicit' (a base the Crafting data doesn't have) or 'eldritch' (only Searing Exarch and Eater of
// Worlds implicits are taken).
function readLinesInto(lines, keys, index, affixes, unread, lineKind) {
  const texts = lines.filter(line => !line.enchant).map(line => atMiddleOfRanges(line.text));
  let position = 0;
  while (position < texts.length) {
    const match = bestMatchAt(texts, position, keys, index, lineKind);
    if (match === null) {
      unread.push(texts[position]);
      position += 1;
      continue;
    }
    affixes.push(affixFromMatch(match, lineKind !== 'explicit'));
    position += match.lineCount;
  }
}

// Eater of Worlds ('b') and Searing Exarch ('r') implicits in the Crafting data's affix field.
const ELDRITCH_SIDES = ['b', 'r'];

// Several mods can share a line's text: the same stat from the base pool, an essence, an influence, the crafting
// bench, a veiled mod or an Eldritch implicit, each with its own tiers. The one taken covers the most lines, then
// is on the line's side of the item (an explicit line a prefix or suffix, an implicit line an Eldritch implicit),
// then has a tier nearest the line's numbers (a veiled 28%/21% hybrid, not the bench's 22%/15%).
function bestMatchAt(texts, position, keys, index, lineKind) {
  const templates = modTemplatesOf(index.gear);
  const candidates = templates.get(templateOf(texts[position])) || [];
  let best = null;
  for (const candidate of candidates) {
    if (!keys.includes(candidate.key)) {
      continue;
    }
    const eldritch = ELDRITCH_SIDES.includes(candidate.mod.affix);
    if (lineKind === 'eldritch' && !eldritch) {
      continue;
    }
    const lineCount = candidate.lineTemplates.length;
    if (position + lineCount > texts.length || !followingLinesFit(texts, position, candidate)) {
      continue;
    }
    const numbers = numbersOf(texts.slice(position, position + lineCount).join('\n'));
    const onWrongSide = lineKind === 'explicit' ? eldritch : !eldritch;
    const nearest = nearestTierOf(candidate.mod, numbers);
    // A modifier of several lines takes the next lines only when their numbers fit one of its tiers: two single
    // modifiers side by side ("86% increased Armour", "+152 to maximum Life") read as the hybrid "26% increased Armour,
    // +24 to maximum Life" scaled up (the self test, 2026-12-10).
    if (lineCount > 1 && !numbersFitTier(numbers, nearest.tierNumbers)) {
      continue;
    }
    const distance = nearest.distance;
    const poolRank = keys.indexOf(candidate.key);
    if (best === null || isBetterMatch(lineCount, onWrongSide, distance, poolRank, best)) {
      best = { ...candidate, lineCount, numbers, onWrongSide, distance, poolRank };
    }
  }
  return best;
}

function followingLinesFit(texts, position, candidate) {
  for (let offset = 1; offset < candidate.lineTemplates.length; offset += 1) {
    if (templateOf(texts[position + offset]) !== candidate.lineTemplates[offset]) {
      return false;
    }
  }
  return true;
}

// On a tie, the item's own pool (keys' order: rareItemOf puts it first) wins: an Imperial Staff's mods are in both
// the attack and the caster staff pools, and only the attack pool's carry their local weapon parts.
// Each number within a factor of TIER_FIT of the tier's (its middle roll), as many numbers as the tier has.
const TIER_FIT = 1.6;
function numbersFitTier(numbers, tierNumbers) {
  if (numbers.length !== tierNumbers.length) {
    return false;
  }
  return numbers.every((value, position) => {
    const tierValue = tierNumbers[position];
    if (tierValue === 0 || value === 0) {
      return tierValue === value;
    }
    const ratio = Math.abs(value / tierValue);
    return ratio <= TIER_FIT && ratio >= 1 / TIER_FIT;
  });
}

function isBetterMatch(lineCount, onWrongSide, distance, poolRank, best) {
  if (lineCount !== best.lineCount) {
    return lineCount > best.lineCount;
  }
  if (onWrongSide !== best.onWrongSide) {
    return !onWrongSide;
  }
  if (distance !== best.distance) {
    return distance < best.distance;
  }
  return poolRank < best.poolRank;
}

// The mod's tier whose numbers are nearest these: { tier, distance, tierNumbers }.
function nearestTierOf(mod, numbers) {
  let nearest = null;
  for (const tier of mod.tiers) {
    const tierNumbers = numbersOf(tier[4] || '');
    const distance = numberDistance(numbers, tierNumbers);
    if (nearest === null || distance < nearest.distance) {
      nearest = { tier, distance, tierNumbers };
    }
  }
  return nearest;
}

// The affix the engine places: the tier whose numbers are nearest the line's, its lines' values scaled to the line's.
function affixFromMatch(match, asImplicit) {
  const nearest = nearestTierOf(match.mod, match.numbers);
  const [itemLevel, weight, effects, tierIndex, shown] = nearest.tier;
  const scale = scaleOf(match.numbers, nearest.tierNumbers);
  const scaled = effects.map(effect => (typeof effect.value === 'number' && scale !== 1 ? { ...effect, value: effect.value * scale } : effect));
  let side = match.mod.affix;
  if (asImplicit && side !== 'r' && side !== 'b') {
    side = 'i';
  }
  return { id: match.mod.id, text: match.mod.text, shown: shown || match.mod.text, affix: side, groups: match.mod.groups || [],
    effects: scaled, itemLevel, weight, tier: match.mod.tiers.length - tierIndex, tierIndex, source: match.mod.source || 'base',
    tags: match.mod.tags || [] };
}

function numberDistance(first, second) {
  let distance = 0;
  const count = Math.max(first.length, second.length);
  for (let position = 0; position < count; position += 1) {
    distance += Math.abs((first[position] || 0) - (second[position] || 0));
  }
  return distance;
}

// The line's numbers over the tier's, summed: how much larger the roll is than the tier's (its values were read at
// the tier's numbers).
function scaleOf(lineNumbers, tierNumbers) {
  const lineSum = lineNumbers.reduce((sum, value) => sum + Math.abs(value), 0);
  const tierSum = tierNumbers.reduce((sum, value) => sum + Math.abs(value), 0);
  if (tierSum === 0 || lineSum === 0) {
    return 1;
  }
  return lineSum / tierSum;
}

// Each line's own numbers, without the distance of a "within 6 metres" (comparableWording).
function numbersOf(text) {
  return (comparableLines(text).match(/\d+(?:\.\d+)?/g) || []).map(Number);
}

// A line with its numbers as "#", in the wording lines are compared in: "+107 to maximum Life" -> "+# to maximum life",
// "Enemies within 6 metres are Blinded" -> "nearby enemies are blinded".
function templateOf(text) {
  return comparableLines(text).replace(/\d+(?:\.\d+)?/g, '#').trim().toLowerCase();
}

function comparableLines(text) {
  return String(text || '').split('\n').map(comparableWording).join('\n');
}

// The wiki's item mod lines (lineReadings: template -> [numbers, effects]) by the template pasted lines are looked up by,
// remembered per data. The data's templates keep the wiki's wording, so each is filled with its numbers and read again.
const readingsByData = new WeakMap();
const NO_READINGS = {};
function lineReadingsOf(index) {
  const data = index.lineReadings || NO_READINGS;
  let readings = readingsByData.get(data);
  if (readings !== undefined) {
    return readings;
  }
  readings = new Map();
  for (const [template, [numbers, effects]] of Object.entries(data)) {
    let position = 0;
    const line = template.replace(/#/g, () => {
      const number = numbers[position];
      position += 1;
      return number === undefined ? '#' : String(number);
    });
    const comparable = templateOf(line);
    // Two wordings of one line: the one already in the comparable wording is kept.
    if (!readings.has(comparable) || comparable === template) {
      readings.set(comparable, [numbersOf(line), effects]);
    }
  }
  readingsByData.set(data, readings);
  return readings;
}

// Every mod of the gear data by its first line's template, with the templates of all its lines, remembered per gear
// data.
const templatesByGear = new WeakMap();
function modTemplatesOf(gear) {
  let templates = templatesByGear.get(gear);
  if (templates !== undefined) {
    return templates;
  }
  templates = new Map();
  for (const [key, base] of Object.entries(gear.bases)) {
    for (const mod of base.mods || []) {
      const lastTier = mod.tiers[mod.tiers.length - 1];
      if (!lastTier) {
        continue;
      }
      const lineTemplates = String(lastTier[4] || mod.text).split('\n').map(templateOf);
      if (!templates.has(lineTemplates[0])) {
        templates.set(lineTemplates[0], []);
      }
      templates.get(lineTemplates[0]).push({ key, mod, lineTemplates });
    }
  }
  templatesByGear.set(gear, templates);
  return templates;
}

// ---------- flasks and the anointment ----------
// Each flask by its unique name or its base ("Experimenter's Quicksilver Flask of Adrenaline" is a Quicksilver Flask).
// flaskEffects: when given, a Map filled with each flask's own "increased effect" (flaskLocalEffectOf).
function flaskNamesOf(pobBuild, index, leftOut, flaskEffects = null) {
  const names = [];
  const uniqueFlasks = new Set(uniqueFlaskItemsOf(pobBuild, index));
  for (const slot of pobBuild.slots) {
    if (!POB_FLASK_SLOTS.has(slot.name)) {
      continue;
    }
    const item = pobBuild.items.get(slot.itemId);
    if (!item || uniqueFlasks.has(item) || isTincture(item)) {
      continue;
    }
    const flask = findByName(index.flasks, item.name) || index.flasks.find(entry => item.base === entry.name || item.name.includes(entry.name));
    if (flask && !names.includes(flask.name)) {
      names.push(flask.name);
      if (flaskEffects) {
        flaskEffects.set(flask.name, { effect: flaskLocalEffectOf(item), local: flaskLocalTermsOf(item), buff: flaskBuffOf(item, index) });
      }
    } else if (!flask && !/Life Flask|Mana Flask|Hybrid Flask/.test(item.name)) {
      leftOut.push('the flask ' + item.name);
    }
  }
  return names;
}

// What the character has in its flask slots, as pasted, for the export (public/pobexport.js): the life flask, tinctures
// and unique flasks our engine doesn't score too. Each is { slotName, active, item, field, pieceName }: field and
// pieceName name the piece of the build that stands for it ("uniques" or "flasks"), so a flask that a tried change took
// out isn't exported. Both are null for one the engine holds no piece for.
function pastedFlasksOf(pobBuild, build, index) {
  const uniqueFlasks = new Set(uniqueFlaskItemsOf(pobBuild, index));
  const pastedFlasks = [];
  for (const slot of pobBuild.slots) {
    const item = POB_FLASK_SLOTS.has(slot.name) ? pobBuild.items.get(slot.itemId) : null;
    if (!item) {
      continue;
    }
    const piece = flaskPieceOf(item, build, uniqueFlasks);
    pastedFlasks.push({ slotName: slot.name, active: slot.active, item, field: piece.field, pieceName: piece.name });
  }
  return pastedFlasks;
}

// A unique our data doesn't know stands in the build as its base (flaskNamesOf: Vessel of Vinktar as a Topaz Flask).
function flaskPieceOf(item, build, uniqueFlasks) {
  if (uniqueFlasks.has(item)) {
    const unique = build.uniques.find(entry => entry.slot === 'flask' && (entry.name === item.name || entry.baseName === item.name));
    return unique ? { field: 'uniques', name: unique.name } : { field: null, name: null };
  }
  const flask = isTincture(item) ? null : (build.flasks || []).find(entry => item.base === entry.name || item.name.includes(entry.name));
  return flask ? { field: 'flasks', name: flask.name } : { field: null, name: null };
}

// ---------- tinctures ----------
// Each tincture in a flask slot, as the engine wears it (build.tinctures, public/buildgen.js): its implicit and affix
// lines read through the wiki's item mod lines, and its own "increased effect" apart. A line none of them knows is
// listed as unread.
function tincturesOf(pobBuild, index, leftOut) {
  const tinctures = [];
  for (const slot of pobBuild.slots) {
    if (!POB_FLASK_SLOTS.has(slot.name)) {
      continue;
    }
    const item = pobBuild.items.get(slot.itemId);
    if (!item || !isTincture(item)) {
      continue;
    }
    const effects = [];
    for (const line of itemLinesOf(item)) {
      if (FLASK_EFFECT_LINE.test(line)) {
        continue;
      }
      const read = effectsOfLine(line, templateOf(line), index);
      if (read === null) {
        leftOut.push('tincture ' + item.name + ': "' + line + '"');
      } else {
        effects.push(...read);
      }
    }
    tinctures.push({ name: item.name, effects, localEffect: flaskLocalEffectOf(item) });
  }
  return tinctures;
}

function isTincture(item) {
  return /Tincture/.test(item.base || item.name);
}

// The sum of a flask's "N% increased effect" lines (its crafted line and an Alchemist's prefix), 0 without.
const FLASK_EFFECT_LINE = /^(\d+(?:\.\d+)?)% increased effect$/i;

function flaskLocalEffectOf(item) {
  let total = 0;
  for (const line of itemLinesOf(item)) {
    const match = FLASK_EFFECT_LINE.exec(line);
    if (match) {
      total += Number(match[1]);
    }
  }
  return total;
}

// The rebuilt build's flasks with what their pasted lines change, matched by name: the effect, and the duration and
// charge terms the engine's flask uptime reads (pastedLocal).
function withFlaskEffects(build, flaskEffects) {
  if (!flaskEffects || flaskEffects.size === 0 || !build.flasks) {
    return build;
  }
  const flasks = build.flasks.map(flask => {
    const pasted = flaskEffects.get(flask.name);
    if (!pasted) {
      return flask;
    }
    return { ...flask, localEffect: pasted.effect || undefined, pastedLocal: pasted.local, pastedBuff: pasted.buff };
  });
  return { ...build, flasks };
}

// A flask's own lines about its duration and charges, as the engine's crafted-flask terms (craftLocalOf in
// public/buildflasks.js): a suffix's "37% less Duration", a prefix's "48% increased Charge Recovery". The self test
// read every flask as uncrafted, so its uptime was the base flask's (2026-12-10).
const FLASK_LOCAL_LINES = [
  { pattern: /^(\d+(?:\.\d+)?)% (increased|reduced) Duration$/i, apply: (local, value) => { local.duration += value; } },
  { pattern: /^(\d+(?:\.\d+)?)% (more|less) Duration$/i, apply: (local, value) => { local.durationMore *= 1 + value / 100; } },
  { pattern: /^(\d+(?:\.\d+)?)% (increased|reduced) Charge Recovery$/i, apply: (local, value) => { local.chargeRecovery += value; } },
  { pattern: /^(\d+(?:\.\d+)?)% (increased|reduced) Charges per use$/i, apply: (local, value) => { local.chargesPerUse += value; } },
];

// A flask's "58% increased Armour during Effect" lines: its buff while it is up, read through the wiki's item mod
// lines (a crafted flask's prefix; the engine adds them to the flask's buff).
const DURING_FLASK_EFFECT = /^(.+) during (?:Flask )?Effect$/i;

function flaskBuffOf(item, index) {
  const effects = [];
  for (const line of itemLinesOf(item)) {
    const match = DURING_FLASK_EFFECT.exec(line);
    if (!match || /^Immunity to /i.test(match[1])) {
      continue;
    }
    const read = effectsOfLine(match[1], templateOf(match[1]), index);
    if (read !== null) {
      effects.push(...read);
    }
  }
  return effects;
}

function flaskLocalTermsOf(item) {
  const local = { duration: 0, durationMore: 1, chargeRecovery: 0, chargesPerUse: 0 };
  for (const line of itemLinesOf(item)) {
    for (const entry of FLASK_LOCAL_LINES) {
      const match = entry.pattern.exec(line);
      if (match) {
        const sign = /reduced|less/i.test(match[2]) ? -1 : 1;
        entry.apply(local, sign * Number(match[1]));
      }
    }
  }
  return local;
}

// The unique flasks in the flask slots that our data knows (as uniques).
function uniqueFlaskItemsOf(pobBuild, index) {
  const items = [];
  const known = index.readableUniques || index.uniques || [];
  for (const slot of pobBuild.slots) {
    if (!POB_FLASK_SLOTS.has(slot.name)) {
      continue;
    }
    const item = pobBuild.items.get(slot.itemId);
    if (item && isUniqueItem(item) && known.some(unique => unique.name === item.name && unique.slot === 'flask')) {
      items.push(item);
    }
  }
  return items;
}

// The amulet's "Allocates <notable>" enchantment.
function anointmentOf(pobBuild, index) {
  const amulet = pobBuild.slots.find(slot => slot.name === 'Amulet');
  const item = amulet ? pobBuild.items.get(amulet.itemId) : null;
  if (!item) {
    return null;
  }
  for (const line of [...item.implicits, ...item.explicits]) {
    const match = line.text.match(/^Allocates (.+)$/);
    if (match && findByName(index.anointments || [], match[1])) {
      return match[1];
    }
  }
  return null;
}

function findByName(list, name) {
  if (!name) {
    return null;
  }
  for (const entry of list || []) {
    if (entry.name === name) {
      return entry;
    }
  }
  return null;
}

// ---------- changes that raise the damage ----------
// A change is listed when it raises the total DPS by at least this share; each kind of change keeps its best few.
const LEAST_DAMAGE_GAIN = 0.01;
const CHANGES_KEPT_PER_FIELD = 6;
// Builds evaluated between yields to the page, so the view stays responsive while the changes are tried.
const CHANGES_PER_BATCH = 40;

// The changes one step from the build that raise its total DPS, best first: [{ field, removed, added, slot, build,
// damage, gain, ehpChange }], gain and ehpChange as shares (0.12 is 12% more); changesToShow picks the few to list.
// Every unique in our data is tried where the build has room for it (a unique replaces the rare in its slot).
// options.onProgress(done, total) is called between batches; options.isCancelled() stops early (returns null).
export async function damageChangesOf(build, index, options = {}) {
  const baseline = damageOf(build);
  if (!(baseline.totalDps > 0)) {
    return { baseline, changes: [] };
  }
  const moves = moveCandidates(build, index, { uniques: index.uniques || [] });
  const changes = [];
  for (let position = 0; position < moves.length; position += 1) {
    if (position % CHANGES_PER_BATCH === 0) {
      if (options.onProgress) {
        options.onProgress(position, moves.length);
      }
      await yieldToPage();
      if (options.isCancelled && options.isCancelled()) {
        return null;
      }
    }
    const change = changeOfMove(moves[position], baseline);
    if (change !== null) {
      changes.push(change);
    }
  }
  changes.sort((first, second) => second.gain - first.gain);
  return { baseline, changes };
}

// The changes to list: those that keep the effective HP above options.leastEhpChange (a share, -0.05 keeps it within
// 5%; omitted, any), at most CHANGES_KEPT_PER_FIELD of each kind, best first. The same change found twice (a
// unique listed once per variant under one name) is listed once.
export function changesToShow(changes, options = {}) {
  const kept = [];
  const keptByField = new Map();
  const seen = new Set();
  for (const change of changes) {
    if (options.leastEhpChange !== undefined && change.ehpChange < options.leastEhpChange) {
      continue;
    }
    const key = change.field + '|' + change.removed + '|' + change.added;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    const count = keptByField.get(change.field) || 0;
    if (count >= CHANGES_KEPT_PER_FIELD) {
      continue;
    }
    keptByField.set(change.field, count + 1);
    kept.push(change);
  }
  return kept;
}

// The move as a change worth listing, or null: one that only takes a piece away, or raises the damage too little.
function changeOfMove(move, baseline) {
  if (move.added === null) {
    return null;
  }
  const damage = damageOf(move.build);
  if (!(damage.totalDps > 0)) {
    return null;
  }
  const gain = damage.totalDps / baseline.totalDps - 1;
  if (gain < LEAST_DAMAGE_GAIN) {
    return null;
  }
  let ehpChange = 0;
  if (baseline.ehp > 0) {
    ehpChange = damage.ehp / baseline.ehp - 1;
  }
  return { field: move.field, removed: move.removed, added: move.added, slot: slotOfAdded(move), build: move.build,
    damage, gain, ehpChange };
}

// The gear slot a unique that is added goes in (its rare, if any, comes off); null for other changes.
function slotOfAdded(move) {
  if (move.field !== 'uniques') {
    return null;
  }
  const unique = move.build.uniques.find(entry => entry.name === move.added);
  return unique ? unique.slot : null;
}

function yieldToPage() {
  return new Promise(resolve => {
    setTimeout(resolve, 0);
  });
}

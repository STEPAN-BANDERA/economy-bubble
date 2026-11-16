// A build as a Path of Building import code (2026-12-01): the planned tree with its masteries and ascendancy, the
// skill with its supports, the buffs, every item as text, and the Configuration tab set to the situation our plan
// scored (charges, Rage, conditions), so a player opens our build in PoB and swaps items there. PoB recalculates the build itself on import; nothing of ours but the choices goes in.
//
// The code is PoB's own export format (src/Classes/ImportTab.lua): the build's XML, zlib-deflated, in URL-safe base64.
// The XML follows what PoB's loaders read (src/Modules/Build.lua, src/Classes/PassiveSpec.lua, SkillsTab.lua,
// ItemsTab.lua and Item.lua's item text). Path of Building Community is MIT licensed; nothing of its code is used here.
//
// What doesn't go in yet is named by the export (leftOut): Heroic Tragedy (its wiki text names no conquerors),
// runegrafts and spectres. Large cluster jewels go in with their passives (clusterJewelText, clusterNodeIds). Timeless jewels go in with a middle seed and the
// conqueror of the keystone the build takes (timelessJewelText).

import { POB_SLOTS_OF } from './definitions.js';
import { POB_STANCES, POB_FLASK_SLOTS, encodePathOfBuildingCode } from './pobimport.js';
import { wornGearItems, dualWields, INFLUENCE_SOURCES, AFFIX_SOURCE_WORDS, linkSlotOf } from './buildgear.js';
import { bloodlineOf, ascendancyNodeIdsOf, assumedConditionsOf, linkedSupports } from './buildgen.js';

// PoB's target game version for current builds (its GameVersions.lua, liveTargetVersion).
const POB_TARGET_VERSION = '3_0';
const GEM_LEVEL = 20;
const GEM_QUALITY = 20;
const AWAKENED_GEM_LEVEL = 5;
const EXCEPTIONAL_GEM_LEVEL = 3;
const RARE_JEWEL_BASE = 'Crimson Jewel';

// Our gear slots -> PoB's slot names (public/definitions.js), filled in order: rings take "Ring 1" then "Ring 2", and
// a second weapon (dual wielding) the off hand's "Weapon 2".
function pobSlotsFor(slot) {
  if (slot === 'weapon') {
    return [...POB_SLOTS_OF.weapon, ...POB_SLOTS_OF.offhand];
  }
  return POB_SLOTS_OF[slot] || [];
}

// ---------- the code ----------
// The import code for a build: { code, leftOut }. Async: compression runs as a stream (CompressionStream, in browsers
// and Node 18+).
export async function pathOfBuildingCode(build, index) {
  const { xml, leftOut } = pathOfBuildingXml(build, index);
  const code = await encodePathOfBuildingCode(xml);
  return { code, leftOut };
}

// ---------- the XML ----------
// { xml, leftOut }: the build as PoB's XML, and the parts it couldn't carry (shown beside the code).
export function pathOfBuildingXml(build, index) {
  const pob = index.tree && index.tree.pob;
  if (!pob) {
    throw new Error('the tree data has no Path of Building ids: rebuild it (npm run builds:build)');
  }
  const leftOut = [];
  const items = new ItemList();
  placeGear(build, items, leftOut, index);
  placeUniques(build, index, items, leftOut);
  placeSecondWeapon(build, items);
  if (build.pastedFlasks) {
    placePastedFlasks(build, items, leftOut);
  } else {
    placeFlasks(build, index, items);
  }
  const sockets = placeTreeJewels(build, index, items, leftOut);

  const spec = treeSpec(build, index, pob, sockets, leftOut);
  const parts = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<PathOfBuilding>',
    buildElement(build, index, pob),
    '<Tree activeSpec="1">' + spec + '</Tree>',
    skillsElement(build, index, leftOut),
    items.toXml(),
    configElement(build),
    '</PathOfBuilding>',
  ];
  return { xml: parts.join('\n'), leftOut };
}

function buildElement(build, index, pob) {
  const ascendancy = pob.ascendancies[build.ascendancy.name];
  // A pasted build keeps its character's level (public/pobdps.js); our plans are made for the tree data's level.
  return '<Build ' + attributes({
    level: build.pastedLevel || index.tree.level, targetVersion: POB_TARGET_VERSION, className: ascendancy ? ascendancy.class : build.ascendancy.baseClass,
    ascendClassName: build.ascendancy.name, mainSocketGroup: 1, characterLevelAutoMode: 'false', bandit: 'None',
  }) + '/>';
}

// ---------- the Configuration tab ----------
// What our plan took to be true in a fight (assumedConditionsOf in public/buildgen.js), as PoB's Configuration inputs,
// so PoB counts the same situation: the charges the build keeps, its Rage, and every condition the plan counts at
// least half the time. PoB's checkboxes are on or off where our plan counts a share of the time, so a condition the
// plan counts less than half the time stays off. Input names are PoB's (src/Modules/ConfigOptions.lua, read
// 2026-12-02 at commit c93b63b); PoB reads <Input> elements straight under <Config> into its first config set
// (src/Classes/ConfigTab.lua, Load).
const CONDITION_ON_FROM_UPTIME = 0.5;
const POB_INPUT_OF_CONDITION = {
  recentKill: 'conditionKilledRecently', recentCrit: 'conditionCritRecently', recentlyHit: 'conditionBeenHitRecently',
  recentBlock: 'conditionBlockedRecently', recentSpell: 'conditionCastSpellRecently', warcry: 'conditionUsedWarcryRecently',
  retaliationUsed: 'conditionUsedRetaliationRecently', lowLife: 'conditionLowLife', fullLife: 'conditionFullLife',
  fullEnergyShield: 'conditionFullEnergyShield', flask: 'conditionUsingFlask', onslaught: 'buffOnslaught',
  arcaneSurge: 'buffArcaneSurge', fortify: 'buffFortification', closeRange: 'conditionAtCloseRange',
  channel: 'conditionChannelling', ownConsecratedGround: 'conditionOnConsecratedGround',
  minionUnholyMightOnHit: 'minionbuffUnholyMight',
  enemyShocked: 'conditionEnemyShocked', enemyChilled: 'conditionEnemyChilled', enemyFrozen: 'conditionEnemyFrozen',
  enemyIgnited: 'conditionEnemyIgnited', enemyPoisoned: 'conditionEnemyPoisoned', enemyBleeding: 'conditionEnemyBleeding',
  enemyCursed: 'conditionEnemyCursed', enemyBlinded: 'conditionEnemyBlinded', enemyHindered: 'conditionEnemyHindered',
  enemyIntimidated: 'conditionEnemyIntimidated', enemyTaunted: 'conditionEnemyTaunted', enemyFullLife: 'conditionEnemyFullLife',
  leeching: 'conditionLeechingLife',
};
// A totem build has its totems out and summons them again through a fight: both of PoB's totem questions hold.
const POB_INPUTS_OF_TOTEM = ['conditionHaveTotem', 'conditionSummonedTotemRecently'];
const POB_CHARGE_INPUTS = {
  frenzy: { use: 'useFrenzyCharges', count: 'overrideFrenzyCharges' },
  power: { use: 'usePowerCharges', count: 'overridePowerCharges' },
  endurance: { use: 'useEnduranceCharges', count: 'overrideEnduranceCharges' },
};

function configElement(build) {
  const inputs = configInputs(assumedConditionsOf(build));
  const inputXml = inputs.map(input => '<Input ' + attributes(input) + '/>').join('');
  return '<Config>' + inputXml + '</Config>';
}

// The enemy our plan scores against: a pinnacle boss (PoB's "Guardian/Pinnacle Boss", enemyIsBoss "Pinnacle"), as
// the defence index and the enemy's resistances are.
const POB_ENEMY = 'Pinnacle';

// PoB's inputs for the plan's assumptions: { name, boolean } for a checkbox, { name, number } for a count,
// { name, string } for a list choice.
export function configInputs(assumed) {
  const inputs = [{ name: 'enemyIsBoss', string: POB_ENEMY }];
  for (const [kind, names] of Object.entries(POB_CHARGE_INPUTS)) {
    const count = Math.round(assumed.charges[kind] || 0);
    if (count > 0) {
      inputs.push({ name: names.use, boolean: 'true' });
      inputs.push({ name: names.count, number: count });
    }
  }
  // Stance skills (Flesh and Stone, Blood and Sand): PoB's one Stance setting, which defaults to Blood Stance, so a
  // build planned in Sand Stance lost its less damage taken (a player's report, 2026-12-06).
  if (assumed.stance) {
    inputs.push({ name: 'bloodSandStance', string: POB_STANCES[assumed.stance] });
  }
  const rage = Math.round(assumed.rage || 0);
  if (rage > 0) {
    inputs.push({ name: 'multiplierRage', number: rage });
  }
  for (const [condition, uptime] of Object.entries(assumed.uptimes)) {
    if (uptime < CONDITION_ON_FROM_UPTIME) {
      continue;
    }
    if (condition === 'totem') {
      for (const name of POB_INPUTS_OF_TOTEM) {
        inputs.push({ name, boolean: 'true' });
      }
      continue;
    }
    const name = POB_INPUT_OF_CONDITION[condition];
    if (name) {
      inputs.push({ name, boolean: 'true' });
    }
  }
  return inputs;
}

// ---------- the tree ----------
function treeSpec(build, index, pob, sockets, leftOut) {
  const ascendancy = pob.ascendancies[build.ascendancy.name];
  const classId = ascendancy ? pob.classes[ascendancy.class] : pob.classes[build.ascendancy.baseClass];
  const nodeIds = new Set(build.tree ? build.tree.nodes : []);
  for (const id of ascendancyNodeIds(build, pob, leftOut)) {
    nodeIds.add(id);
  }
  const masteryEffects = [];
  // A cluster jewel's passives and inner sockets (clusterNodeIds).
  for (const socket of sockets) {
    for (const id of socket.addedNodes || []) {
      nodeIds.add(id);
    }
  }
  for (const mastery of (build.tree && build.tree.masteries) || []) {
    nodeIds.add(mastery.id);
    masteryEffects.push('{' + mastery.id + ',' + mastery.optionId + '}');
  }
  const bloodline = bloodlineEntry(build, pob);
  const specAttributes = {
    treeVersion: pob.treeVersion, classId, ascendClassId: ascendancy ? ascendancy.id : 0,
    secondaryAscendClassId: bloodline ? bloodline.id : 0,
    nodes: [...nodeIds].join(','), masteryEffects: masteryEffects.join(','),
    // The cluster passives' ids are in PoB's current numbering (clusterNodeIds); without this PoB reads a code's ids
    // as its older numbering and converts them (PassiveSpec.lua, clusterHashFormatVersion).
    clusterHashFormatVersion: 2,
  };
  const socketXml = sockets.map(socket => '<Socket ' + attributes({ nodeId: socket.nodeId, itemId: socket.itemId }) + '/>').join('');
  return '<Spec ' + attributes(specAttributes) + '><Sockets>' + socketXml + '</Sockets>' + runegraftOverrides(build) + '</Spec>';
}

// Runegrafts as PoB keeps them: an Override on the mastery's node, which PoB finds by the runegraft's name among its
// tattoo nodes (PassiveSpec.lua, Load). The mastery keeps its option in masteryEffects, which our reader needs to take
// the option's lines away (runegraftEntry in public/buildgen.js); PoB replaces the node all the same.
function runegraftOverrides(build) {
  const overrides = (build.runegrafts || []).filter(entry => entry.masteryId).map(entry =>
    '<Override ' + attributes({ nodeId: entry.masteryId, dn: entry.name }) + '/>');
  return overrides.length > 0 ? '<Overrides>' + overrides.join('') + '</Overrides>' : '';
}

// The ascendancy's and the bloodline's chosen notables, joined to their start by the fewest nodes (PoB allocates only
// what connects to the start).
function ascendancyNodeIds(build, pob, leftOut) {
  const ids = [];
  const ascendancy = pob.ascendancies[build.ascendancy.name];
  const bloodline = bloodlineEntry(build, pob);
  const groups = [];
  if (ascendancy) {
    groups.push({ key: ascendancy.key, names: build.notables.filter(notable => !notable.bloodline).map(notable => notable.name) });
  }
  if (bloodline) {
    groups.push({ key: bloodline.key, names: build.notables.filter(notable => notable.bloodline).map(notable => notable.nodeId || notable.name) });
  }
  for (const group of groups) {
    const connected = connectedAscendancyNodes(pob, group.key, group.names, leftOut);
    ids.push(...connected);
  }
  return ids;
}

function bloodlineEntry(build, pob) {
  const bloodline = bloodlineOf(build);
  return bloodline ? pob.bloodlines[bloodline] || null : null;
}

// The generator's own count of the same nodes (ascendancyNodeIdsOf in public/buildgen.js), so the points it planned
// are the points PoB allocates.
function connectedAscendancyNodes(pob, key, names, leftOut) {
  const joined = ascendancyNodeIdsOf(pob, key, names);
  if (joined.start === null) {
    leftOut.push('the ' + key + ' ascendancy nodes');
    return [];
  }
  for (const name of joined.missing) {
    leftOut.push('the ascendancy notable ' + name);
  }
  return joined.ids;
}

// ---------- skills ----------
function skillsElement(build, index, leftOut) {
  const groups = [];
  groups.push(...mainSkillGroups(build));
  // The warcries go in one group with Autoexertion, which uses them on cooldown (public/buildgen.js, warcryBuff), and
  // its sixth link (autoexertionLink): the curse Battlemage's Cry triggers, or Enlighten.
  const warcries = build.buffs.filter(buff => buff.kind === 'warcry');
  const linkedCurse = warcries.length > 0 && build.autoexertionLink === 'curse' ? build.buffs.find(buff => buff.kind === 'curse') : null;
  if (warcries.length > 0) {
    const autoexertion = index.skills.find(entry => entry.name === 'Autoexertion');
    const gems = [gemXml({ nameSpec: 'Autoexertion', skillId: autoexertion ? autoexertion.id : undefined, level: GEM_LEVEL, quality: GEM_QUALITY })];
    gems.push(...warcries.map(buff => buffSkillGem(buff.name, index)));
    if (linkedCurse) {
      gems.push(buffSkillGem(linkedCurse.name, index));
    }
    if (build.autoexertionLink === 'enlighten') {
      const enlighten = index.supports.find(entry => entry.name === 'Enlighten Support');
      gems.push(gemXml({ nameSpec: 'Enlighten', skillId: enlighten ? enlighten.id : undefined, level: EXCEPTIONAL_GEM_LEVEL, quality: 0 }));
    }
    groups.push(gemGroup('Warcries (Autoexertion)', gems));
  }
  for (const buff of build.buffs) {
    if (buff.kind === 'warcry' || buff === linkedCurse) {
      continue;
    }
    const gems = buffGems(buff, index);
    if (gems === null) {
      leftOut.push(buff.name);
      continue;
    }
    groups.push(gemGroup(buff.name, gems));
  }
  return '<Skills activeSkillSet="1" defaultGemLevel="normalMaximum"><SkillSet id="1">' + groups.join('') + '</SkillSet></Skills>';
}

function gemGroup(label, gems, slot = null) {
  return '<Skill ' + attributes({ enabled: 'true', label, slot, mainActiveSkill: 1, includeInFullDPS: 'false' }) + '>' + gems.join('') + '</Skill>';
}

// The main skill with its socketed supports (those its link item gives come from the item's own text in PoB). When
// the solver moved the links out of the six-link (multi-link rares), the group names its item's slot, so PoB applies
// that item's "Socketed Gems are Supported by" lines; with The Squire the supports past the weapon's two go in the
// shield's group.
const WEAPON_LINKED_SUPPORTS = 2;

function mainSkillGroups(build) {
  const supports = linkedSupports(build).map(entry => supportGem(entry.support));
  const linkSlot = build.skill.grantedBy ? null : linkSlotOf(build);
  if (linkSlot === null) {
    return [gemGroup('Main skill', [mainGem(build.skill), ...supports])];
  }
  const squire = linkSlot === 'weapon' && build.uniques.some(unique => unique.slot === 'offhand' && unique.effects.some(effect =>
    effect.kind === 'flag' && effect.stat === 'socketedSupportsMainHand'));
  if (!squire || supports.length <= WEAPON_LINKED_SUPPORTS) {
    return [gemGroup('Main skill', [mainGem(build.skill), ...supports], POB_SLOTS_OF[linkSlot][0])];
  }
  return [gemGroup('Main skill', [mainGem(build.skill), ...supports.slice(0, WEAPON_LINKED_SUPPORTS)], 'Weapon 1'),
    gemGroup('Main skill supports (shield)', supports.slice(WEAPON_LINKED_SUPPORTS), 'Weapon 2')];
}

function mainGem(skill) {
  return gemXml({ nameSpec: skill.name, skillId: skill.id, level: GEM_LEVEL, quality: GEM_QUALITY });
}

function supportGem(support) {
  let level = GEM_LEVEL;
  if (support.awakened) {
    level = AWAKENED_GEM_LEVEL;
  } else if (support.exceptional) {
    level = EXCEPTIONAL_GEM_LEVEL;
  }
  return gemXml({ nameSpec: support.name.replace(/ Support$/, ''), skillId: support.id, level, quality: support.exceptional ? 0 : GEM_QUALITY });
}

// An aura, curse, herald or other buff as its gem group. The parts in brackets, comma separated, say how it runs: a
// support gem beside it ("Precision (Arrogance)", "Grace (Eternal Blessing)"), its stance ("Flesh and Stone (Arrogance,
// Sand Stance)", set in the Configuration instead), the igniter's role ("Fire Trap (igniter)") or the item that grants it
// ("Animate Guardian (Garb of the Ephemeral)", the item itself isn't exported). A spectre isn't a gem (left out).
function buffGems(buff, index) {
  if (buff.kind === 'spectre') {
    return null;
  }
  const bracket = buff.name.match(/^(.*) \(([^)]*)\)$/);
  const skillName = bracket ? bracket[1] : buff.name;
  const gems = [buffSkillGem(skillName, index)];
  if (bracket) {
    for (const part of bracket[2].split(', ')) {
      const support = index.supports.find(entry => entry.name === part + ' Support');
      if (support) {
        gems.push(supportGem(support));
      }
    }
  }
  return gems;
}

function buffSkillGem(skillName, index) {
  const skill = index.skills.find(entry => entry.name === skillName);
  if (skill) {
    return gemXml({ nameSpec: skill.name, skillId: skill.id, level: GEM_LEVEL, quality: GEM_QUALITY });
  }
  // Buff gems PoB finds by name (its FindSkillGem: an exact name, case aside).
  return gemXml({ nameSpec: skillName, level: GEM_LEVEL, quality: GEM_QUALITY });
}

function gemXml(gem) {
  return '<Gem ' + attributes({ ...gem, enabled: 'true' }) + '/>';
}

// ---------- items ----------
// The items in PoB's ItemsTab form: each item's text with an id, and the slots that hold them.
class ItemList {
  constructor() {
    this.items = [];
    this.slots = [];
    this.taken = new Set();
  }

  add(text) {
    this.items.push(text);
    return this.items.length;
  }

  // The first free PoB slot of the given names; null when all are taken.
  freeSlot(names) {
    for (const name of names) {
      if (!this.taken.has(name)) {
        return name;
      }
    }
    return null;
  }

  // isActive: whether a flask slot is ticked active (only flask slots have the tick).
  put(slotName, itemId, isActive = true) {
    this.taken.add(slotName);
    this.slots.push({ name: slotName, itemId, isActive });
  }

  toXml() {
    const itemXml = this.items.map((text, position) => '<Item id="' + (position + 1) + '">' + escapeText(text) + '</Item>').join('');
    // A flask slot is written active unless a pasted build had it off: the generator plans its flasks as used, and Path of Building applies a flask's
    // effect only when its slot is ticked active (2026-12-10: without it our own export read back with no flask up).
    const slotXml = this.slots.map(slot => '<Slot ' + attributes({ name: slot.name, itemId: slot.itemId,
      active: POB_FLASK_SLOTS.has(slot.name) ? String(slot.isActive) : undefined }) + '/>').join('');
    return '<Items activeItemSet="1">' + itemXml + '<ItemSet id="1" title="Default">' + slotXml + '</ItemSet></Items>';
  }
}

// The solved rare items in their slots; a one-handed weapon held without a shield goes in both hands.
// The item that holds the main skill's links goes first, so of two weapons it takes Weapon 1, the slot the main
// skill's group names (mainSkillGroups): the other way round, the read-back build linked the wrong weapon and lost its
// "Socketed Skills deal 40% more Attack Damage" (the self test, 2026-12-10).
function placeGear(build, items, leftOut, index) {
  const worn = [...wornGearItems(build)].sort((first, second) => Number(second.links === true) - Number(first.links === true));
  for (const item of worn) {
    const slotName = items.freeSlot(pobSlotsFor(item.slot));
    if (slotName === null) {
      leftOut.push('a rare ' + item.slot);
      continue;
    }
    items.put(slotName, items.add(rareItemText(withNamedBase(item, index), build)));
  }
}

// A one-handed weapon held without a shield is held in both hands (buildgear.js, dualWields): when the gear has no
// second weapon, the first goes in the off hand too.
function placeSecondWeapon(build, items) {
  if (!dualWields(build) || items.freeSlot(['Weapon 2']) === null) {
    return;
  }
  const first = items.slots.find(slot => slot.name === 'Weapon 1');
  if (first) {
    items.put('Weapon 2', first.itemId);
  }
}

const SOCKET_LETTER_OF_COLOUR = { Red: 'R', Green: 'G', Blue: 'B', White: 'W' };

// The quality the engine gives every armour piece and weapon (public/buildgear.js, QUALITY): written on the item, so
// PoB and our reader count the same defences and weapon damage (2026-12-10; without it both read 0%).
const ASSUMED_QUALITY = 20;
const QUALITY_SLOTS = new Set(['weapon', 'offhand', 'helmet', 'body', 'gloves', 'boots']);

// A ring, amulet, belt or quiver the gear solver left without a chosen base (a plain one, no implicit): named after a
// base of its pool that has no implicit with a number in it (the Kalandra "Ring", Unset Amulet, Cord Belt), so Path of
// Building knows the item and counts what the engine counted. The empty name went out as is (the self test,
// 2026-12-11).
const HARMLESS_IMPLICIT = /^(Has 1 (Abyssal )?Socket|Can be Anointed|Properties are doubled while in a Breach)?$/;
function withNamedBase(item, index) {
  if (item.baseItem && item.baseItem.name) {
    return item;
  }
  const pool = index && index.gear && index.gear.bases ? index.gear.bases[item.key] : null;
  const candidates = ((pool && pool.baseItems) || []).filter(entry => !entry.exp && !entry.limit
    && (entry.implicit || []).length === 0 && HARMLESS_IMPLICIT.test(String(entry.implicitText || '').trim()));
  const named = candidates.find(entry => !entry.implicitText) || candidates[0] || null;
  if (!named) {
    return item;
  }
  return { ...item, baseItem: { ...(item.baseItem || {}), name: named.name, implicitText: named.implicitText || '' } };
}

function rareItemText(item, build) {
  const lines = ['Rarity: RARE', 'Ledger ' + (item.slot === 'offhand' ? 'Shield' : capitalised(item.slot)), item.baseItem.name,
    'Quality: ' + ASSUMED_QUALITY];
  const affixes = [...(item.prefixes || []), ...(item.suffixes || []), ...(item.implicits || [])];
  const influences = new Set();
  for (const affix of affixes) {
    if (INFLUENCE_SOURCES.has(affix.source)) {
      influences.add(AFFIX_SOURCE_WORDS[affix.source]);
    }
  }
  for (const influence of influences) {
    lines.push(influence + ' Item');
  }
  const implicitLines = splitStatLines(item.baseItem.implicitText || '');
  for (const affix of item.implicits || []) {
    const tag = affix.affix === 'r' ? '{exarch}' : '{eater}';
    for (const line of splitStatLines(affix.shown)) {
      implicitLines.push(tag + line);
    }
  }
  if (item.slot === 'amulet' && build.anointment) {
    implicitLines.unshift('{enchant}Allocates ' + build.anointment.name);
  }
  lines.push('Implicits: ' + implicitLines.length, ...implicitLines);
  for (const affix of [...(item.prefixes || []), ...(item.suffixes || [])]) {
    const tag = affix.source === 'bench' ? '{crafted}' : '';
    for (const line of splitStatLines(affix.shown)) {
      lines.push(tag + line);
    }
  }
  return lines.join('\n');
}

// The uniques in their slots, each with the stat lines of its version (mechanics' text); its abyss jewels in its
// abyssal sockets.
function placeUniques(build, index, items, leftOut) {
  for (const unique of build.uniques) {
    if (unique.slot === 'flask' || unique.slot === 'jewel') {
      continue; // flasks go with the flasks; jewels into the tree's sockets
    }
    const slotName = items.freeSlot(pobSlotsFor(unique.slot));
    if (slotName === null) {
      leftOut.push(unique.name);
      continue;
    }
    const text = uniqueItemText(unique, build);
    if (text === null) {
      leftOut.push(unique.name + ' (no item text in the data: rebuild it)');
      continue;
    }
    items.put(slotName, items.add(text));
    placeAbyssJewels(build, unique, slotName, items);
  }
}

function placeAbyssJewels(build, unique, slotName, items) {
  for (const jewel of build.abyssJewels || []) {
    if (jewel.unique !== unique.name) {
      continue;
    }
    const text = ['Rarity: RARE', 'Ledger Eye', jewel.base, 'Implicits: 0', ...jewel.mods].join('\n');
    const itemId = items.add(text);
    for (let socket = 1; socket <= (jewel.count || 1); socket += 1) {
      items.put(slotName + ' Abyssal Socket ' + socket, itemId);
    }
  }
}

function uniqueItemText(unique, build) {
  if (!unique.text) {
    return null;
  }
  const implicitLines = [...unique.text.implicit];
  if (unique.slot === 'amulet' && build && build.anointment) {
    implicitLines.unshift('{enchant}Allocates ' + build.anointment.name);
  }
  const lines = ['Rarity: UNIQUE', unique.baseName || unique.name, unique.base];
  if (QUALITY_SLOTS.has(unique.slot)) {
    lines.push('Quality: ' + ASSUMED_QUALITY);
  }
  // A version named by its socket's colour ("The Pariah (Blue socket)"): the socket, which the reader picks it by.
  const socketColour = SOCKET_LETTER_OF_COLOUR[(unique.name.match(/\((Red|Green|Blue|White) socket\)$/) || [])[1]];
  if (socketColour) {
    lines.push('Sockets: ' + socketColour);
  }
  const radiusLine = pobRadiusLine(unique.radius);
  if (radiusLine !== null) {
    lines.push(radiusLine);
  }
  lines.push('Implicits: ' + implicitLines.length, ...implicitLines, ...unique.text.explicit);
  return lines.join('\n');
}

// A radius jewel's "Radius:" line in PoB's size names (its data.jewelRadius labels). PoB reads the jewel's radius only
// from this line: without it, Impossible Escape's keystone area has no size and PoB's import fails
// (PassiveSpec.lua, NodesInIntuitiveLeapLikeRadius). A ring (Thread of Hope) is "Variable": PoB then reads the ring
// from the jewel's "Only affects Passives in ... Ring" line.
const POB_RADIUS_LABEL_OF = { Small: 'Small', Medium: 'Medium', Large: 'Large', VeryLarge: 'Very Large', Massive: 'Massive' };

function pobRadiusLine(radius) {
  if (!radius) {
    return null;
  }
  if (radius.ring) {
    return 'Radius: Variable';
  }
  const label = POB_RADIUS_LABEL_OF[radius.size];
  if (!label) {
    return null;
  }
  return 'Radius: ' + label;
}

// The flasks: the life flask, a unique flask with its lines, the utility flasks with the prefix and suffix the
// generator crafted (public/buildflasks.js), or as plain bases when it crafted none.
function placeFlasks(build, index, items) {
  const flaskNames = [];
  if (index.lifeFlaskName) {
    flaskNames.push({ name: index.lifeFlaskName, craft: build.lifeFlaskCraft || null });
  }
  for (const unique of build.uniques) {
    if (unique.slot === 'flask') {
      flaskNames.push({ unique });
    }
  }
  for (const flask of build.flasks || []) {
    flaskNames.push({ name: flask.name, craft: flask.craft || null });
  }
  // PoB's flask slots in order, from the shared slot definitions (POB_FLASK_SLOTS: "Flask 1" to "Flask 5").
  const slotNames = [...POB_FLASK_SLOTS];
  let slot = 0;
  for (const entry of flaskNames) {
    if (slot >= slotNames.length) {
      break;
    }
    const text = entry.unique ? uniqueItemText(entry.unique, null) : flaskItemText(entry.name, entry.craft);
    if (text === null) {
      continue;
    }
    items.put(slotNames[slot], items.add(text));
    slot += 1;
  }
}

// A pasted build's flasks (pastedFlasksOf in public/pobdps.js): each as pasted, in its own slot, unless a tried change
// took it out. Flasks the changes added go in the free slots.
function placePastedFlasks(build, items, leftOut) {
  const pastedNames = new Set();
  for (const pasted of build.pastedFlasks) {
    const isStillWorn = pasted.field === null || (build[pasted.field] || []).some(piece => piece.name === pasted.pieceName);
    if (!isStillWorn) {
      continue;
    }
    pastedNames.add(pasted.pieceName);
    items.put(pasted.slotName, items.add(pastedItemText(pasted.item)), pasted.active);
  }
  const added = [];
  for (const unique of build.uniques) {
    if (unique.slot === 'flask' && !pastedNames.has(unique.name)) {
      added.push({ name: unique.name, text: uniqueItemText(unique, null) });
    }
  }
  for (const flask of build.flasks || []) {
    if (!pastedNames.has(flask.name)) {
      added.push({ name: flask.name, text: flaskItemText(flask.name, flask.craft || null) });
    }
  }
  for (const flask of added) {
    const slotName = items.freeSlot([...POB_FLASK_SLOTS]);
    if (slotName === null || flask.text === null) {
      leftOut.push('the flask ' + flask.name + (slotName === null ? ' (no free flask slot)' : ''));
      continue;
    }
    items.put(slotName, items.add(flask.text));
  }
}

// An item read from a pasted build (readItemText in public/pobimport.js) as Path of Building's text again.
const LINE_MARKERS = ['enchant', 'crafted', 'fractured', 'custom'];

function pastedItemText(item) {
  const lines = ['Rarity: ' + item.rarity, item.name];
  if (item.base !== item.name) {
    lines.push(item.base);
  }
  if (item.quality > 0) {
    lines.push('Quality: ' + item.quality);
  }
  lines.push('Implicits: ' + item.implicits.length);
  for (const line of [...item.implicits, ...item.explicits]) {
    const markers = LINE_MARKERS.filter(marker => line[marker]).map(marker => '{' + marker + '}').join('');
    lines.push(markers + line.text);
  }
  if (item.corrupted) {
    lines.push('Corrupted');
  }
  return lines.join('\n');
}

// A flask as Path of Building reads it: magic with its crafted lines (each affix's text holds its lines, one per
// line), normal without.
function flaskItemText(name, craft) {
  const lines = [];
  for (const affix of [craft?.prefix, craft?.suffix]) {
    if (affix) {
      lines.push(...affix.shown.split('\n'));
    }
  }
  if (lines.length === 0) {
    return ['Rarity: NORMAL', name, 'Implicits: 0'].join('\n');
  }
  return ['Rarity: MAGIC', name, 'Implicits: 0', ...lines].join('\n');
}

// The tree's jewels in their sockets: radius and other uniques by their lines, rare jewels by their mods. Returns
// PoB's socket list.
function placeTreeJewels(build, index, items, leftOut) {
  const sockets = [];
  const used = new Set();
  for (const jewel of (build.tree && build.tree.jewels) || []) {
    const text = treeJewelText(jewel, index);
    if (text === null) {
      leftOut.push(jewel.name);
      continue;
    }
    const socket = { nodeId: jewel.socket, itemId: items.add(text) };
    if (jewel.kind === 'cluster') {
      socket.addedNodes = clusterNodeIds(jewel, index);
      sockets.push(...innerClusterSockets(jewel, index, items));
    }
    sockets.push(socket);
    used.add(jewel.socket);
  }
  // Unique jewels the build wears outside the planned radius jewels go in the tree's other allocated sockets.
  const freeSockets = ((build.tree && build.tree.nodes) || []).filter(id => index.tree.nodes.get(id)?.kind === 'jewel' && !used.has(id));
  for (const unique of build.uniques) {
    if (unique.slot !== 'jewel') {
      continue;
    }
    const socket = freeSockets.shift();
    const text = uniqueItemText(unique, null);
    if (!socket || text === null) {
      leftOut.push(unique.name);
      continue;
    }
    sockets.push({ nodeId: socket, itemId: items.add(text) });
  }
  return sockets;
}

function treeJewelText(jewel, index) {
  if (jewel.kind === 'rare') {
    if (!jewel.lines) {
      return null;
    }
    return ['Rarity: RARE', 'Ledger Jewel', RARE_JEWEL_BASE, 'Implicits: 0', ...jewel.lines].join('\n');
  }
  if (jewel.kind === 'timeless') {
    return timelessJewelText(jewel, index);
  }
  if (jewel.kind === 'cluster') {
    return clusterJewelText(jewel, index);
  }
  const unique = index.uniqueItems ? index.uniqueItems.get(jewel.name) : null;
  if (!unique) {
    return null;
  }
  return uniqueItemText(unique, null);
}

// ---------- large cluster jewels ----------
// The generator's large cluster (buildgen.js, largeClusterFor): 8 passives, 2 of them jewel sockets, 3 notables and 3
// small passives, all allocated. The text is the game's: "Adds 8 Passive Skills", the sockets, the small passive's
// lines as its enchant ("Added Small Passive Skills grant: ..."), one line per notable. PoB finds the type from the
// enchant (Item.lua joins two enchant lines into one); the "Cluster Jewel Skill" line names it by the game's tag too.
const LARGE_CLUSTER_PASSIVES = 8;
const LARGE_CLUSTER_INNER_SOCKETS = 2;

function clusterJewelText(jewel, index) {
  const type = (index.largeClusters || []).find(entry => entry.name === jewel.clusterType);
  if (!type || !type.tag || !(type.smallLines || []).length || !clusterSocketOf(jewel, index)) {
    return null;
  }
  const enchants = [
    'Adds ' + LARGE_CLUSTER_PASSIVES + ' Passive Skills',
    LARGE_CLUSTER_INNER_SOCKETS + ' Added Passive Skills are Jewel Sockets',
    ...enchantOrderOf(type).map(line => 'Added Small Passive Skills grant: ' + line),
  ];
  const notables = jewel.notables.map(name => '1 Added Passive Skill is ' + name);
  return ['Rarity: RARE', 'Ledger Cluster', 'Large Cluster Jewel', 'Cluster Jewel Skill: ' + type.tag,
    'Cluster Jewel Node Count: ' + LARGE_CLUSTER_PASSIVES, 'Implicits: ' + enchants.length,
    ...enchants.map(line => '{crafted}' + line), ...notables].join('\n');
}

// A two-line type's enchant in the game's order. PoB finds the type by both enchant lines joined in that order
// (ModParser.lua's clusterJewelSkills, Item.lua joining a line it can't read with the next), so lines in another
// order leave the jewel without a type. Our lines are the small passive's text (scripts/build_sources.py,
// large_cluster_types), whose order differs for two types: Mace and Staff, Dagger and Claw. The game's order, written
// by hand from poedb (https://poedb.tw/us/Large_Cluster_Jewel, read 2026-12-02; PoB's ClusterJewels.lua agrees).
const CLUSTER_ENCHANT_ORDER = {
  affliction_axe_and_sword_damage: ['Axe Attacks', 'Sword Attacks'],
  affliction_mace_and_staff_damage: ['Staff Attacks', 'Mace or Sceptre Attacks'],
  affliction_dagger_and_claw_damage: ['Claw Attacks', 'Dagger Attacks'],
  affliction_bow_damage: ['12% increased Damage with Bows', '12% increased Damage Over Time with Bow Skills'],
};

function enchantOrderOf(type) {
  const order = CLUSTER_ENCHANT_ORDER[type.tag];
  if (!order) {
    return type.smallLines;
  }
  const positionOf = line => {
    const position = order.findIndex(start => line.startsWith(start));
    return position === -1 ? order.length : position;
  };
  return [...type.smallLines].sort((first, second) => positionOf(first) - positionOf(second));
}

function clusterSocketOf(jewel, index) {
  const sockets = index.tree.pob && index.tree.pob.clusterSockets;
  return sockets ? sockets[jewel.socket] || null : null;
}

// The ids PoB gives this cluster's passives, to allocate all 8 (PoB's PassiveSpec.lua, BuildSubgraph, and
// ItemTools.lua, getClusterJewelNotableIndices; read 2026-12-02 for v2.69.0). PoB numbers a large cluster's 12
// places from 0x10000 + (outer socket's expansion index << 6) + (size index 2 << 4); with 2 sockets and 3 notables
// the sockets take places 4 and 8 (the proxy group's inner sockets 0 and 2), the notables 2, 6 and 10, and the small
// passives the first free places of 0, 4, 6, 8, 10, 2, 7, 5, ...: 0, 7 and 5. Which notable takes which of its
// places doesn't change the ids, since all three are allocated.
const LARGE_CLUSTER_SIZE_INDEX = 2;
const LARGE_CLUSTER_PASSIVE_PLACES = [0, 2, 5, 6, 7, 10];
const LARGE_CLUSTER_INNER_SOCKET_INDICES = ['0', '2'];

function clusterNodeIds(jewel, index) {
  const socket = clusterSocketOf(jewel, index);
  const first = 0x10000 + socket.index * 64 + LARGE_CLUSTER_SIZE_INDEX * 16;
  const ids = LARGE_CLUSTER_PASSIVE_PLACES.map(place => String(first + place));
  for (const innerIndex of LARGE_CLUSTER_INNER_SOCKET_INDICES) {
    if (socket.inner[innerIndex]) {
      ids.push(socket.inner[innerIndex]);
    }
  }
  return ids;
}

// The rare jewels the generator put in the cluster's inner sockets (buildgen.js, largeClusterFor), in the sockets
// PoB opens for it (the proxy group's inner sockets 0 and 2).
function innerClusterSockets(jewel, index, items) {
  const socket = clusterSocketOf(jewel, index);
  const placed = [];
  (jewel.innerJewels || []).forEach((inner, position) => {
    const nodeId = socket.inner[LARGE_CLUSTER_INNER_SOCKET_INDICES[position]];
    if (!nodeId || !inner.lines) {
      return;
    }
    placed.push({ nodeId, itemId: items.add(['Rarity: RARE', 'Ledger Jewel', RARE_JEWEL_BASE, 'Implicits: 0', ...inner.lines].join('\n')) });
  });
  return placed;
}

// ---------- timeless jewels ----------
// Which conqueror brings which keystone, written by hand from poedb (https://poedb.tw/us/Brutal_Restraint,
// /Lethal_Pride, /Glorious_Vanity, /Elegant_Hubris, /Militant_Faith; read 2026-12-01). The jewel's seed line names
// the conqueror; PoB reads the keystone from it. Glorious Vanity: poedb names Ahuana for Immortal Ambition where the
// wiki's item text lists Mazcotl, so either name is taken, whichever the item text lists.
// Exported for the Path of Building view's reader (public/pobdps.js), which finds the keystone by the conqueror named.
export const TIMELESS_CONQUERORS_OF_KEYSTONE = {
  'Dance with Death': ['Asenath'], 'The Traitor': ['Balbala'], 'Second Sight': ['Nasima'],
  'Chainbreaker': ['Akoya'], 'Strength of Blood': ['Kaom'], 'Tempered by War': ['Rakiata'],
  'Immortal Ambition': ['Ahuana', 'Mazcotl'], 'Corrupted Soul': ['Doryani'], 'Divine Flesh': ['Xibaqua'],
  'Supreme Decadence': ['Cadiro'], 'Supreme Grandstanding': ['Victario'], 'Supreme Ostentation': ['Caspiro'],
  'Transcendence': ['Maxarius'], 'Inner Conviction': ['Dominus'], 'Power of Purpose': ['Avarius'],
};
// Elegant Hubris seeds come in steps of 20 (poedb's range 2000-160000).
const TIMELESS_SEED_STEP = { 'Elegant Hubris': 20 };

// A timeless jewel as item text: the wiki's lines with the seed range filled by its middle and the conqueror list by
// the one whose keystone the build takes (any, for a jewel taken without one). PoB then works out that seed's own
// passives, where our plan counts a typical seed's. null when the item text doesn't name its conquerors (Heroic
// Tragedy's wiki text lost them) or the keystone's conqueror isn't in the list.
function timelessJewelText(jewel, index) {
  const unique = index.uniqueItems ? index.uniqueItems.get(jewel.jewel) : null;
  if (!unique || !unique.text) {
    return null;
  }
  const lines = [];
  let seedLineFilled = false;
  for (const line of unique.text.explicit) {
    const filled = filledSeedLine(line, jewel);
    if (filled === null) {
      return null;
    }
    if (filled !== line) {
      seedLineFilled = true;
    }
    lines.push(filled);
  }
  if (!seedLineFilled) {
    return null;
  }
  return ['Rarity: UNIQUE', unique.name, unique.base, 'Radius: Large', 'Limited to: 1 Historic', 'Implicits: 0', ...lines].join('\n');
}

// The seed line with its number and conqueror filled; the line unchanged when it has neither; null when its
// conqueror can't be chosen.
function filledSeedLine(line, jewel) {
  const rangeMatch = line.match(/\((\d+)-(\d+)\)/);
  const namesMatch = line.match(/<([^>]+)>/);
  if (!rangeMatch && !namesMatch) {
    return line;
  }
  if (!rangeMatch || !namesMatch) {
    return null;
  }
  const names = namesMatch[1].split('•').map(name => name.trim());
  const conqueror = conquerorFor(jewel.keystone, names);
  if (conqueror === null) {
    return null;
  }
  const step = TIMELESS_SEED_STEP[jewel.jewel] || 1;
  const middle = (Number(rangeMatch[1]) + Number(rangeMatch[2])) / 2;
  const seed = Math.round(middle / step) * step;
  return line.replace(rangeMatch[0], String(seed)).replace(namesMatch[0], conqueror);
}

function conquerorFor(keystone, names) {
  if (!keystone) {
    return names[0];
  }
  for (const candidate of TIMELESS_CONQUERORS_OF_KEYSTONE[keystone] || []) {
    if (names.includes(candidate)) {
      return candidate;
    }
  }
  return null;
}

// ---------- text ----------
// An item's or affix's lines: the gear data keeps a hybrid affix's lines one per line (scripts/build_gear_mods.py,
// mod_lines), as base implicits are.
function splitStatLines(text) {
  return String(text || '').split('\n').map(line => line.trim()).filter(Boolean);
}

function capitalised(word) {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

function attributes(values) {
  const parts = [];
  for (const [name, value] of Object.entries(values)) {
    if (value === undefined || value === null) {
      continue;
    }
    parts.push(name + '="' + escapeAttribute(String(value)) + '"');
  }
  return parts.join(' ');
}

function escapeAttribute(text) {
  return escapeText(text).replace(/"/g, '&quot;');
}

function escapeText(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

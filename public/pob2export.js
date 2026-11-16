// A PoE 2 plan as a Path of Building (PoE 2) build: the tree, the skill with its supports, the Spirit buffs, the curse,
// every item as text, and the Configuration set to the boss our engine fights. PoB works the build out itself; nothing of ours but
// the choices goes in. scripts/check_poe2_plans_with_pob.mjs compares its figures with ours.
//
// The XML follows what PoB's loaders read (PathOfBuilding-PoE2, src/Modules/Build.lua, src/Classes/PassiveSpec.lua,
// SkillsTab.lua, ItemsTab.lua and Item.lua). Path of Building Community is MIT licensed; nothing of its code is used here.
import { BOSS, GEAR_SLOTS2, jewelsWorn } from './build2gen.js';

const POB_TARGET_VERSION = '0_1';
const POB_TREE_VERSION = '1_0';
const RARE_QUALITY = 20;
const POB_SLOTS = {
  weapon: 'Weapon 1', offhand: 'Weapon 2', helmet: 'Helmet', body: 'Body Armour', gloves: 'Gloves', boots: 'Boots',
  amulet: 'Amulet', ring: 'Ring 1', ring2: 'Ring 2', ring3: 'Ring 3', belt: 'Belt',
};
// The game's own class numbers (integerId in PoB's src/TreeData/1_0/tree.lua).
const POB_CLASS_IDS = { Witch: 1, Ranger: 2, Duelist: 3, Shadow: 4, Warrior: 6, Sorceress: 7, Huntress: 8, Mercenary: 9, Monk: 10, Druid: 11 };
// Rares our planner makes on no base in particular (a caster weapon's base only decides the skill it grants): any base of
// the class carries their lines in PoB. Patch 1.0.1's Enriched amulets aren't in PoB 0.26 yet: the plain base stands in,
// with their own implicit written out.
const BASES_FOR_POB = {
  Staff: 'Ashen Staff', Wand: 'Withered Wand', Sceptre: 'Rattling Sceptre', Quiver: 'Broadhead Quiver',
  'Enriched Bloodstone Amulet': 'Bloodstone Amulet', 'Enriched Crimson Amulet': 'Crimson Amulet',
};
const ATTRIBUTE_LISTS = { str: 'strNodes', dex: 'dexNodes', int: 'intNodes' };
const ANY_ATTRIBUTE_LINE = '+5 to any Attribute';
const ANY_ATTRIBUTE_POINTS = 5;
// PoB's names for the campaign's choices (scripts/build_poe2_builds.py, QUEST_CHOICES): "quest", the act, the area, the task.
const POB_QUESTS = {
  'Venom Draught': 'questAct 3Venom CryptsVenom Draught',
  'Whakapanu Island': 'questAct 4Eye of HinekoraTribal Medicine',
  'Cold tattoo': "questAct 4Halls Of The DeadTasalio's Test",
  'Fire tattoo': "questAct 4Halls Of The DeadNgamahu's Test",
  'Lightning tattoo': "questAct 4Halls Of The DeadTawhoa's Test",
  'Goddess of Justice': 'questAct 4Abandoned PrisonGoddess of Justice',
  "Kochai's Pillar": 'questInterlude 2QimahSeven Pillars',
};

function escapeXml(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function element(name, attributes, content = '') {
  const written = Object.entries(attributes).map(([key, value]) => ' ' + key + '="' + escapeXml(value) + '"').join('');
  return '<' + name + written + '>' + content + '</' + name + '>';
}

// ---------- items ----------
// One affix can carry two lines, written "a, b" in our gear data.
function linesOfAffixes(affixes, level) {
  const lines = [];
  for (const affix of affixes) {
    lines.push(...affix.at[level].x.split(/, (?=[+\d])/));
  }
  return lines;
}

// What the sockets hold, as Path of Building writes it: the names, then their lines marked as a rune's.
function socketRows(augments) {
  if (augments.length === 0) {
    return [];
  }
  return ['Sockets: ' + augments.map(() => 'S').join(' '), ...augments.map(augment => 'Rune: ' + augment.name)];
}

function itemText({ rarity, name, base, quality, implicits, lines, augments = [] }) {
  const rows = ['Rarity: ' + rarity];
  if (rarity === 'NORMAL') {
    rows.push(base);
  } else {
    rows.push(name, base);
  }
  if (quality > 0) {
    rows.push('Quality: ' + quality);
  }
  const ofSockets = augments.flatMap(augment => augment.x.map(line => '{enchant}{rune}' + line));
  rows.push(...socketRows(augments), 'Implicits: ' + (ofSockets.length + implicits.length), ...ofSockets, ...implicits, ...lines);
  return rows.join('\n');
}

function gearText(item, slot) {
  if (item.unique) {
    return itemText({ rarity: 'UNIQUE', name: item.unique.name, base: item.unique.base, quality: 0, implicits: [], lines: item.unique.text, augments: item.augments });
  }
  const lines = linesOfAffixes(item.affixes, item.level);
  const quality = item.base.weapon || item.base.defences ? RARE_QUALITY : 0;
  return itemText({ rarity: lines.length === 0 ? 'NORMAL' : 'RARE', name: 'Planned ' + slot, base: BASES_FOR_POB[item.base.name] || item.base.name, quality,
    implicits: item.base.text || [], lines, augments: item.augments });
}

// A crafted "increased Effect of Prefixes" is left out: the lines already have it.
function jewelText(jewel) {
  if (jewel.unique) {
    return itemText({ rarity: 'UNIQUE', name: jewel.unique.name, base: jewel.unique.base, quality: 0, implicits: [], lines: jewel.unique.text });
  }
  return itemText({ rarity: 'RARE', name: 'Planned jewel', base: jewel.base.name, quality: 0, implicits: [], lines: linesOfAffixes(jewel.affixes.filter(affix => !affix.isCrafted), jewel.level) });
}

function flaskText(flask) {
  const lines = (flask.affixes || []).flatMap(affix => affix.text.split(', '));
  if (lines.length === 0) {
    return itemText({ rarity: 'NORMAL', base: flask.name, quality: 0, implicits: [], lines });
  }
  return itemText({ rarity: 'RARE', name: 'Planned flask', base: flask.name, quality: 0, implicits: [], lines });
}

// {items, slots, sockets}: the item list, the slots that wear them, and the tree's jewel sockets.
function itemElements(build) {
  const items = [];
  const slots = [];
  const sockets = [];
  const add = text => {
    items.push(element('Item', { id: items.length + 1 }, '\n' + escapeXml(text) + '\n'));
    return items.length;
  };
  for (const slot of GEAR_SLOTS2) {
    const item = build.gear[slot];
    if (item && POB_SLOTS[slot]) { // the Phylactery's jewel has a place of its own in PoB, which isn't written
      slots.push(element('Slot', { name: POB_SLOTS[slot], itemId: add(gearText(item, slot)) }));
    }
  }
  for (const [slot, flask] of [['Flask 1', build.lifeFlask], ['Flask 2', build.manaFlask]]) {
    if (flask?.name) {
      slots.push(element('Slot', { name: slot, itemId: add(flaskText(flask)) }));
    }
  }
  for (const { socket, item } of jewelsWorn(build)) {
    sockets.push(element('Socket', { nodeId: socket, itemId: add(jewelText(item)) }));
  }
  return { items: items.join(''), slots: slots.join(''), sockets: sockets.join('') };
}

// ---------- the tree ----------
function treeElement(build, index, sockets) {
  const ascendancyData = index.treeData.ascendancies[build.ascendancy.id].nodes;
  const ofAscendancy = build.ascendancyTree?.nodes || [];
  const nodes = [...(build.tree?.nodes || []), ...ofAscendancy.flatMap(id => ascendancyData[id].a?.nodes ?? [id])];
  const options = ofAscendancy.map(id => ascendancyData[id].a).filter(written => written?.option)
    .map(written => element('VariantOverride', { nodeId: written.nodes[0], effectId: written.option })).join('');
  const chosen = attributeNodes(build, index);
  const spec = element('Spec', { title: 'Plan', treeVersion: POB_TREE_VERSION, classInternalId: POB_CLASS_IDS[build.classData.name],
    ascendancyInternalId: build.ascendancy.id, nodes: nodes.join(',') },
  element('Sockets', {}, sockets) + element('Overrides', {}, element('AttributeOverride', chosen) + options));
  return element('Tree', { activeSpec: 1 }, spec);
}

// Which attribute each "+5 to any Attribute" passive gives: the engine shares the points out to what the gear and the gem
// ask for, then puts the rest in one attribute.
function attributeNodes(build, index) {
  const nodes = (build.tree?.nodes || []).filter(id => index.treeData.nodes[id]?.s === ANY_ATTRIBUTE_LINE);
  const lists = { strNodes: [], dexNodes: [], intNodes: [] };
  for (const [attribute, list] of Object.entries(ATTRIBUTE_LISTS)) {
    if (attribute !== build.anyAttribute) {
      lists[list] = nodes.splice(0, Math.ceil(build.figures.attributes.chosen[attribute] / ANY_ATTRIBUTE_POINTS));
    }
  }
  lists[ATTRIBUTE_LISTS[build.anyAttribute] ?? ATTRIBUTE_LISTS.str] = nodes; // PoB has no place for what Traveller's Wisdom makes of them
  return Object.fromEntries(Object.entries(lists).map(([list, ids]) => [list, ids.join(',')]));
}

// ---------- skills ----------
// Names that several gems in PoB share (its Data/Gems.lua, 0.26.0), the others being skills a unique item or another gem triggers: by name alone PoB
// may take the wrong one (a planned Lightning Bolt came out as a unique's, at 25 damage a second).
const POB_SKILL_IDS = {
  Spark: 'SparkPlayer', 'Lightning Bolt': 'LightningBoltPlayer', 'Ember Fusillade': 'EmberFusilladePlayer', Decompose: 'CorpseCloudPlayer',
  Unleash: 'SupportUnleashPlayer',
};

function gem(name, level, more = {}, content = '') {
  const exact = POB_SKILL_IDS[name] ? { skillId: POB_SKILL_IDS[name] } : {};
  return element('Gem', { nameSpec: name, ...exact, level, quality: 0, enabled: true, count: 1, ...more }, content);
}

// What PoB leaves at its least unless told: how many times a channelled skill has built up, and which of a gem's parts is used.
const POB_STAGES = { Bonestorm: 20 }; // its 20 spikes
const INFUSED_PART = 2;
const POB_INFUSED = { Spark: 'SparkPlayer', Comet: 'CometPlayer', 'Ice Nova': 'IceNovaPlayer' };
const MOSTLY = 0.5;

function mainGem(build) {
  const { name } = build.skill;
  const stages = POB_STAGES[name];
  const { own, uses } = build.figures.resources;
  const isInfused = POB_INFUSED[name] && uses > 0 && own.perSecond / uses >= MOSTLY;
  const part = isInfused ? ['StatSetIndex', 'StatSetCalcsIndex'].map(tag => element(tag, { grantedEffect: POB_INFUSED[name], index: INFUSED_PART })).join('') : '';
  return gem(build.skill.gem ?? name, build.gemLevel, stages ? { skillStageCount: stages, skillStageCountCalcs: stages } : {}, part);
}

function skillElements(build) {
  const groups = [[mainGem(build), ...build.supports.map(support => gem(support.name, 1))]];
  for (const buff of build.buffs.filter(piece => !piece.fromItem)) {
    groups.push([gem(buff.name, build.gemLevel), ...(buff.supports || []).map(name => gem(name, 1))]);
  }
  for (const helper of build.helpers || []) {
    groups.push([gem(helper.page ?? helper.name, helper.perPower || helper.leaves ? build.gemLevel : 1)]); // a Warcry, Exposure or Sigil gives more at a higher level
  }
  if (build.skill.stance) {
    groups.push([gem(build.skill.stance.entry, 1)]); // how a reader of the code knows of the stance
  }
  if (build.trigger) {
    groups.push([gem(build.trigger.gem.name, build.gemLevel), gem(build.trigger.spell.name, build.gemLevel)]);
  }
  for (const curse of build.curses || []) {
    groups.push([...(curse.aura ? [gem(curse.aura, build.gemLevel)] : []), gem(curse.name, curse.level)]);
  }
  // A totem gem holds two skills: summoning it, and the attack it makes.
  const skills = groups.map((gems, place) => element('Skill', { enabled: true, mainActiveSkill: place === 0 && build.skill.totem ? 2 : 1 }, gems.join('')));
  return element('Skills', { activeSkillSet: 1 }, element('SkillSet', { id: 1 }, skills.join('')));
}

// ---------- the Configuration ----------
// The boss, the campaign's choices and the shock our figures count (its average over the fight). PoB takes a shock as always
// there and at least as strong as it works out itself, so one that is down most of the fight isn't mentioned.
const LEAST_SHOCK_UPTIME = 0.5;

const POB_CHARGES = { endurance: 'Endurance', frenzy: 'Frenzy', power: 'Power' };

// The Rage held on average, and the charges the fight is spent with or a charged use consumes.
function resourceInputs({ resources }, { spends }) {
  const inputs = [];
  if (resources.rage.average >= 1) {
    inputs.push(element('Input', { name: 'multiplierRage', number: Math.round(resources.rage.average) }));
  }
  for (const [kind, name] of Object.entries(POB_CHARGES)) {
    const count = Math.round(spends?.kind === kind ? resources.own.spent : resources.amounts['charges ' + kind]);
    if (count > 0) {
      inputs.push(element('Input', { name: 'use' + name + 'Charges', boolean: true }), element('Input', { name: 'override' + name + 'Charges', number: count }));
    }
  }
  return inputs;
}

// PoB's switches for what a build keeps up are on or off: on here for what our figures count most of the fight.
const LEAST_KEPT_UP = 0.5;
// The Stages of Sigil of Power and the Demonflame our figures count on average, where the build has them.
function buildUpInputs({ keptUp, demonForm }) {
  const inputs = [];
  if (keptUp.sigil !== undefined) {
    inputs.push(element('Input', { name: 'sigilOfPowerStages', number: Math.round(SIGIL_STAGES * keptUp.sigil) }));
  }
  if (keptUp.demonflame !== undefined) {
    const held = keptUp.demonflameBeyond === undefined ? demonForm.capped : demonForm.endless;
    inputs.push(element('Input', { name: 'demonFormStacks', number: Math.round(DEMONFLAME_COUNTED * held.flames) }));
  }
  return inputs;
}

const SIGIL_STAGES = 4;
const DEMONFLAME_COUNTED = 10; // "flames" is in tens
const POB_CONDITIONS = {
  banner: 'bannerPlanted', recentHit: 'conditionHitRecently', recentCrit: 'conditionCritRecently', recentAttack: 'conditionAttackedRecently', recentSpell: 'conditionCastSpellRecently',
  recentShock: 'conditionShockedEnemyRecently', leeching: 'conditionLeechingLife', shapeshifted: 'conditionShapeshifted', hasEnergyShield: 'conditionHaveEnergyShield',
  manaFlask: 'conditionUsingManaFlask', enemyBleeding: 'conditionEnemyBleeding', enemyPoisoned: 'conditionEnemyPoisoned', enemyCursed: 'conditionEnemyCursed',
  enemyIgnited: 'conditionEnemyIgnited', enemyChilled: 'conditionEnemyChilled', enemyArmourBroken: 'conditionEnemyArmourBroken', enemyBlinded: 'conditionEnemyBlinded',
  enemyMaimed: 'conditionEnemyMaimed', 'spentRecently:infusion': 'conditionInfusionConsumedRecently',
};

function configElement(build) {
  const inputs = [element('Input', { name: 'enemyIsBoss', string: 'Pinnacle' })];
  for (const damageType of ['Fire', 'Cold', 'Lightning']) {
    inputs.push(element('Input', { name: 'enemy' + damageType + 'Resist', number: BOSS.elemental }));
  }
  inputs.push(element('Input', { name: 'enemyChaosResist', number: BOSS.chaos }));
  for (const pick of build.quests?.picks || []) {
    inputs.push(element('Input', { name: POB_QUESTS[pick.from], string: pick.text.join('\n\t').replace('increased Armour, Evasion', 'increased Global Armour, Evasion') }));
  }
  const { uptime, more } = build.figures.damage.shock;
  if (uptime >= LEAST_SHOCK_UPTIME) {
    inputs.push(element('Input', { name: 'conditionEnemyShocked', boolean: true }), element('Input', { name: 'conditionShockEffect', number: 100 * more }));
  }
  inputs.push(...resourceInputs(build.figures, build.skill), ...buildUpInputs(build.figures));
  for (const [condition, share] of Object.entries(build.figures.keptUp)) {
    if (POB_CONDITIONS[condition] && share >= LEAST_KEPT_UP) {
      inputs.push(element('Input', { name: POB_CONDITIONS[condition], boolean: true }));
    }
  }
  return element('Config', { activeConfigSet: 1 }, element('ConfigSet', { id: 1, title: 'Default' }, inputs.join('')));
}

export function pathOfBuilding2Xml(build, index) {
  const { items, slots, sockets } = itemElements(build);
  return '<?xml version="1.0" encoding="UTF-8"?>\n' + element('PathOfBuilding2', {},
    element('Build', { level: build.level, targetVersion: POB_TARGET_VERSION, className: build.classData.name, ascendClassName: build.ascendancy.name,
      mainSocketGroup: 1, viewMode: 'CALCS' })
    + treeElement(build, index, sockets) + skillElements(build)
    + element('Items', { activeItemSet: 1 }, items + element('ItemSet', { id: 1, title: 'Default' }, slots))
    + configElement(build));
}

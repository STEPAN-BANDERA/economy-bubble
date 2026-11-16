// Our engine's figures for a pasted Path of Building (PoE 2) build: translates what public/pobimport.js read into the pieces of
// public/build2gen.js, as public/pobdps.js does for PoE 1. No calculation is made here. The view (public/pob2view.js) and the check against
// Path of Building's saved figures (scripts/check_poe2_codes.mjs) both use it.
//
//   ourCalculation2(read, index, lineData) -> { build, figures, isStandIn, mainName, unread, outline }
//
// lineData is public/data/builds/lines-poe2.json. unread lists the lines that count for nothing here, each with the piece it is on.
// Where the main skill isn't one our data has, a plain attack or spell stands in and only the character's own figures mean something.
// Left out whole: radius jewels, charms, flasks and buffs the engine doesn't count.
import { evaluateBuild, contextOf, strikesBeside, hitsGrantedBy, armourEffects, rareWeaponFigures, weaponOf } from './build2gen.js';
import { ITEM_CLASSES_POE2 } from './definitions.js';
import { readLines } from './linereader2.js';

const SLOTS = { 'Weapon 1': 'weapon', 'Weapon 2': 'offhand', Helmet: 'helmet', 'Body Armour': 'body', Gloves: 'gloves', Boots: 'boots', Amulet: 'amulet',
  'Ring 1': 'ring', 'Ring 2': 'ring2', 'Ring 3': 'ring3', Belt: 'belt' };
// A line of an item's text that says something about it, not what it does.
const ITEM_FIELD = /^(Unique ID|Item Level|LevelReq|Implicits|Rune|Quality|Crafted|Sockets|Limited to|Catalyst|CatalystQuality|Grants Skill|Charm Slots|Radius|Base Type Id|Prefix|Suffix|Armour|Evasion|Energy Shield|Runic Ward): ?(.*)$/;
const ITEM_STATE = /^(Corrupted|Twice Corrupted|Mirrored|Sanctified|Unidentified)$/;
const OWN_DEFENCES = { Armour: 'armour', Evasion: 'evasion', 'Energy Shield': 'energyShield' };
// Which line tags each quality catalyst raises (PoB's names; the game shows them as "Quality (Life Modifiers)").
const CATALYST_TAGS = { Flesh: ['life'], Neural: ['mana'], Carapace: ['defences', 'armour', 'evasion', 'energyshield'], "Uul-Netol's": ['physical'],
  "Xoph's": ['fire'], "Tul's": ['cold'], "Esh's": ['lightning'], "Chayula's": ['chaos'], Reaver: ['attack'], Sibilant: ['caster'], Skittering: ['speed'],
  Adaptive: ['attribute'], Necrotic: ['minion'] };
const STAND_IN = { name: 'stand-in', levels: { 1: { mult: 100, base: { physical: [1, 1] } } }, castTime: 1 };
// The campaign's fixed rewards, which some codes list among the passives. Our engine counts them by itself.
const CAMPAIGN_PASSIVES = new Set(['Gemrot Skull', 'Gembloom Skull', 'Gemcrust Skull', 'Head of the Winter Wolf', 'The Flame Core', 'Sisters of Garukhan',
  "Candlemass' Essence", 'Eye of Hinekora', 'Mysterious Vial']);
const REFLECTING_RING = 'Reflects opposite Ring'; // Kalandra's Touch
// Runeforging and Runemastering turn a base into another of the same kind, which the wiki's item table hasn't.
const REFORGED = /^(Runeforged|Runemastered) /;

// ---------- items ----------
const WHOLE_NUMBERS = /\d+(?:\.\d+)?/g;

// The line as it counts: a roll the code doesn't give is the middle of its range, and the item's catalyst raises the lines of its kind.
function countedLine(mod, catalyst) {
  const line = mod.text.replace(/\((-?[\d.]+)-(-?[\d.]+)\)/g, (whole, low, high) => {
    const decimals = Math.max(low.split('.')[1]?.length || 0, high.split('.')[1]?.length || 0);
    return ((Number(low) + Number(high)) / 2).toFixed(decimals);
  });
  if (catalyst.quality > 0 && mod.tags.some(tag => (CATALYST_TAGS[catalyst.name] || []).includes(tag))) {
    return line.replace(WHOLE_NUMBERS, number => String(Math.floor(Number(number) * (1 + catalyst.quality / 100))));
  }
  return line;
}

// "+13 to Spirit per Socket filled" -> "+65 to Spirit" with five runes in the item.
function withSocketsCounted(line, filledSockets) {
  const match = line.match(/^(.*) per Socket filled$/);
  return match ? match[1].replace(/\d+/, number => String(Number(number) * filledSockets)) : line;
}

// {name, base, quality, lines, own}: own is the armour piece's defences as its text gives them, when it does.
function itemOutline(item) {
  const catalyst = { name: item.headers.Catalyst, quality: Number(item.headers.CatalystQuality) || 0 };
  let own = null;
  for (const [field, stat] of Object.entries(OWN_DEFENCES)) {
    if (item.headers[field] !== undefined) {
      own = { ...own, [stat]: Number(item.headers[field]) };
    }
  }
  const mods = [...item.implicits, ...item.explicits].filter(mod => !ITEM_FIELD.test(mod.text) && !ITEM_STATE.test(mod.text));
  const lines = mods.map(mod => withSocketsCounted(countedLine(mod, catalyst), item.runes.length));
  return { name: item.name, base: item.base, quality: item.quality, own, lines };
}

// The items that count: what is worn, with the weapon set in hand.
function wornItems(read) {
  const worn = [];
  for (const slot of read.slots) {
    let { name } = slot;
    if (name.startsWith('Weapon')) {
      if (name.endsWith(' Swap') !== (read.weaponSet === 2)) {
        continue;
      }
      name = name.replace(' Swap', '');
    }
    worn.push({ slot: SLOTS[name] || null, place: name, ...itemOutline(read.items.get(slot.itemId)) });
  }
  const rings = worn.filter(item => item.slot?.startsWith('ring'));
  for (const ring of rings.filter(item => item.lines.includes(REFLECTING_RING))) {
    ring.lines = rings.find(item => !item.lines.includes(REFLECTING_RING))?.lines || [];
  }
  return worn;
}

function sideOf(definition, classId) {
  if (classId === 'Sceptre') {
    return 'sceptre'; // its own Spirit
  }
  if (definition?.attack) {
    return 'weapon';
  }
  return definition?.armour ? 'armour' : null;
}

// {class, slot, weapon, defences} of the base and {e, local, u} of the lines.
function readingOfItem(item, lineData) {
  const base = lineData.bases[item.base.replace(REFORGED, '')] || {};
  const definition = ITEM_CLASSES_POE2[base.class];
  const found = readLines(item.lines, lineData, sideOf(definition, base.class));
  return { ...base, slot: definition?.slot, ...found, e: [...(base.e || []), ...found.e] };
}

// ---------- the tree ----------
// The passives that count with the weapon set in hand.
function countedPassives(read) {
  const inactive = new Set();
  for (const [number, nodes] of Object.entries(read.tree?.weaponSetNodes || {})) {
    if (Number(number) !== read.weaponSet) {
      nodes.forEach(id => inactive.add(id));
    }
  }
  return (read.tree?.nodes || []).filter(id => !inactive.has(id));
}

// What the campaign's choices give, where Path of Building's Configuration names them ("30% increased Global Armour, ..."). Codes made from a
// character have them among the passives instead.
function questEffects(config, quests) {
  const effects = [...quests.fixed.e];
  for (const [name, chosen] of Object.entries(config)) {
    if (!name.startsWith('quest') || typeof chosen !== 'string') {
      continue;
    }
    const text = chosen.replace(/ Global /g, ' ').split(/\s*\n\s*/).join('\n');
    const option = quests.choices.flatMap(choice => choice.options).find(candidate => candidate.text.join('\n') === text);
    effects.push(...(option?.e || []));
  }
  return effects;
}

// {e, u} of a passive: the option taken in it, where it has several.
function readingOfPassive(one, id) {
  const option = one.options[id]?.[one.tree.options[id]];
  return option ?? one.known[id] ?? { u: ['not in the tree export'] };
}

function passivesByName(index) {
  const named = new Map();
  for (const nodes of [index.treeData.notDrawn, ...Object.values(index.treeData.ascendancies).map(tree => tree.nodes), index.treeData.nodes]) {
    for (const node of Object.values(nodes)) {
      if (node.t === 'n' || node.t === 'k') {
        named.set(node.n, node);
      }
    }
  }
  return named;
}

// Everything the translation needs, by name: {header, config, items, tree, known, options, allocated, groups}.
function outlineOf(read, index, lineData) {
  const nodes = countedPassives(read);
  const taken = new Set(nodes);
  const jewels = (read.tree?.sockets || []).filter(socket => taken.has(socket.nodeId) && read.items.has(socket.itemId))
    .map(socket => ({ slot: 'jewel', place: 'jewel', ...itemOutline(read.items.get(socket.itemId)) }));
  const items = [...wornItems(read), ...jewels];
  for (const item of items) {
    item.read = readingOfItem(item, lineData);
  }
  const { treeData } = index;
  const known = { ...treeData.notDrawn, ...treeData.nodes, ...treeData.swaps[read.className], ...treeData.ascendancies[read.tree?.ascendancyId]?.nodes };
  const names = items.flatMap(item => item.lines).flatMap(line => (line.match(/^Allocates (.+)$/) || []).slice(1));
  const byName = names.length > 0 ? passivesByName(index) : new Map();
  return {
    header: { className: read.className, level: read.level || index.mechanics.level, mainSocketGroup: read.mainSocketGroup },
    config: read.config, items, known, options: treeData.options, allocated: names.map(name => byName.get(name) ?? { n: name, u: ['not in the tree export'] }),
    tree: { nodes, attributes: read.tree?.attributeChoices || {}, options: read.tree?.options || {} },
    groups: read.skillGroups.map(group => ({ isOn: group.enabled, gems: group.gems.filter(gem => gem.enabled) })),
  };
}

// ---------- the engine's build ----------
export function engineItem(item) {
  const { read } = item;
  const effects = [...read.e];
  let weapon = null;
  let own = null;
  if (read.class === 'Sceptre') {
    effects.push(...read.local.map(effect => ({ ...effect, stat: 'sceptreSpirit' })));
  }
  if (read.weapon) {
    weapon = rareWeaponFigures({ weapon: read.weapon }, read.local, item.quality);
  } else if (read.slot !== undefined && Object.keys(read.defences || {}).length > 0) {
    // The defences in the text are the finished item's: its own lines, runes and quality are in them.
    const defences = item.own ? [...DEFENCE_ORDER.filter(stat => item.own[stat] > 0).map(stat => ({ kind: 'flat', stat, value: item.own[stat] })),
      ...armourEffects({ block: read.defences.block }, read.local, 0).filter(effect => effect.stat === 'block')] : armourEffects(read.defences, read.local, item.quality);
    effects.push(...defences);
    own = { armour: 0, evasion: 0, energyShield: 0, plain: defences, baseBlock: read.defences.block || 0, blockFactor: 1 };
    for (const effect of defences) {
      own[effect.stat] = effect.value;
    }
  }
  return { slot: item.slot, name: item.name, class: read.class, base: { name: item.base }, affixes: [], effects, weapon, own };
}

const DEFENCE_ORDER = ['armour', 'evasion', 'energyShield'];

function treeEffects(one) {
  const effects = [];
  for (const id of one.tree.nodes) {
    if (CAMPAIGN_PASSIVES.has(one.known[id]?.n)) {
      continue;
    }
    for (const effect of readingOfPassive(one, id).e || []) {
      const attribute = effect.stat === 'anyAttribute' ? one.tree.attributes[id] : null;
      effects.push(attribute ? { ...effect, stat: attribute } : effect);
    }
  }
  return effects.concat(one.allocated.flatMap(passive => passive.e || []));
}

// What enters Blood Stance (public/data/builds/stances-poe2.json).
const BLOOD_STANCE = ['Bloodied Blade', "Gladiator's Prowess"];

// Flameblast with a Pyrophyte Staff in hand is the one on a Solar Orb, and Cyclone beside a skill that enters Blood Stance the one from there.
function throughSetUp(skill, weapon, index, names) {
  if (skill.blood && BLOOD_STANCE.some(name => names.has(name))) {
    return index.mechanics.skills.find(entry => entry.gem === skill.name && entry.stance);
  }
  const other = index.mechanics.skills.find(entry => entry.gem === skill.name && entry.weaponBase?.name === weapon?.base.name);
  return other ?? skill;
}

// "+3 to Level of all Ice Shot Skills" (Prism of Belief): counts when it names the build's own skill.
function levelsOfSkill(one, name) {
  const lines = one.items.flatMap(item => item.read.u);
  const found = lines.map(line => line.match(/^\+(\d+) to Level of all (.+) Skills$/)).filter(match => match && match[2] === name);
  return found.map(match => ({ kind: 'level', stat: 'gemLevel', value: Number(match[1]) }));
}

// "Remnants from Supported Skills have 40% increased effect", for the skill that makes the Flames of Chayula.
function flameEffects(one, index) {
  const names = one.groups.filter(group => group.isOn && group.gems.some(gem => gem.name === 'Into the Breach')).flatMap(group => group.gems.map(gem => gem.name));
  const texts = index.mechanics.supports.filter(support => names.includes(support.name)).map(support => support.text.join(' '));
  const found = texts.map(text => text.match(/Remnants from Supported Skills have (\d+)% increased effect/)).filter(match => match);
  return found.map(match => ({ kind: 'increased', stat: 'remnantEffect', value: Number(match[1]) }));
}

// The curses cast in the build, at gem level 20. Heightened Curse in the group counts; one in Blasphemy is an aura.
// A tamed beast's gem is named after the beast.
const TAMED = /^Companion: /;

// The companions kept beside the main skill. Wolf Pack is a piece of ours, with or without its Loyalty; of any other we know only that it is there.
function companionsOf(one, index, skill) {
  const found = [];
  for (const group of one.groups.filter(entry => entry.isOn)) {
    const names = group.gems.map(gem => gem.name);
    const name = names.find(candidate => TAMED.test(candidate) || index.mechanics.companions.includes(candidate));
    if (!name || name === skill.name) {
      continue;
    }
    const piece = index.mechanics.buffs.find(buff => buff.companion && buff.name === name);
    if (!piece) {
      found.push({ name, companion: true, spirit: 0, tags: [], text: [], e: [{ kind: 'flat', stat: 'companions', value: 1 }] });
    } else {
      found.push(piece.supports.every(support => names.includes(support)) ? piece : { ...piece, supports: [], e: piece.alone });
    }
  }
  return found;
}

function castInBuild(one, index) {
  const curses = [];
  for (const group of one.groups.filter(entry => entry.isOn)) {
    const names = group.gems.map(gem => gem.name);
    const isAura = names.includes('Blasphemy');
    const stronger = names.includes('Heightened Curse') ? 1.25 : 1;
    for (const name of names) {
      const curse = index.mechanics.curses.filter(entry => entry.name === name).at(-1);
      if (curse) {
        const resistance = Object.fromEntries(Object.entries(curse.resistance || {}).map(([type, value]) => [type, value * stronger]));
        curses.push({ ...curse, resistance, ...(isAura ? { aura: true, less: index.mechanics.curseAura.less, spirit: index.mechanics.curseAura.spirit } : {}) });
      }
    }
  }
  return curses;
}

// Frost Bomb and Sigil of Power as the build has them, and the Exposure its Potent Exposure makes stronger.
// A code doesn't say how many Molten Fissures a player keeps under the boss.
const FISSURES_TAKEN = 4;
const SLAMMING_TAKEN = 0.35; // nor how much of the time goes into the Slams that make them Aftershock
const BURYING_TAKEN = 0.5; // or into the skill that leaves Buried Blades for another to explode

function isStriking(helper, names, skill, weaponClass) {
  return (helper.hits || helper.readies) && names.has(helper.page) && strikesBeside(helper, skill, weaponClass) && (helper.fissures?.kept ?? FISSURES_TAKEN) === FISSURES_TAKEN;
}

function leavesBlades(helper, names, skill) {
  return Boolean(skill.blades?.release) && helper.sets === skill.page && helper.share === BURYING_TAKEN && names.has(helper.page);
}

function setsOffFissures(helper, names, skill, index) {
  return skill.molten && helper.sets === skill.page && helper.share === SLAMMING_TAKEN
    && [...names].some(name => name !== skill.name && index.skills.get(name)?.tags.includes('slam') && (index.skills.get(name).form ?? null) === (skill.form ?? null));
}

function secondSkills(one, index, skill, weaponClass) {
  const groups = one.groups.filter(group => group.isOn).map(group => group.gems.map(gem => gem.name));
  const names = new Set(groups.flat());
  const givesCharges = helper => names.has(helper.name) && helper.gives === skill.spends?.kind;
  const isShorterStorm = helper => helper.drain && index.mechanics.helpers.some(other => other.drain?.kept > helper.drain.kept); // Path of Building has it on always
  const helpers = index.mechanics.helpers.filter(helper => (givesCharges(helper) || isStriking(helper, names, skill, weaponClass) || setsOffFissures(helper, names, skill, index) || leavesBlades(helper, names, skill) || (helper.e && !helper.perPower && !helper.readies && names.has(helper.page)))
    && !(helper.supports === 'spell' && skill.attack) && !isShorterStorm(helper));
  const hasStronger = groups.some(group => group.includes('Frost Bomb') && group.includes('Potent Exposure'));
  return { helpers, effects: hasStronger ? [{ kind: 'increased', stat: 'exposureEffect', value: 30 }] : [] };
}

function engineBuild(one, index) {
  const main = one.groups[one.header.mainSocketGroup - 1] || { gems: [] };
  const gem = main.gems.find(entry => index.skills.has(entry.name));
  const worn = one.items.filter(item => item.slot !== null && item.slot !== 'jewel').map(engineItem);
  const gear = Object.fromEntries(worn.map(item => [item.slot, item]));
  const weaponClass = gear.weapon?.class;
  const names = new Set(one.groups.filter(group => group.isOn).flatMap(group => group.gems.map(entry => entry.name)));
  const known = gem ? throughSetUp(index.skills.get(gem.name), gear.weapon, index, names) : null;
  const isAttack = known ? known.attack : Boolean(ITEM_CLASSES_POE2[weaponClass]?.attack);
  const skill = known ?? { ...STAND_IN, attack: isAttack, tags: [isAttack ? 'attack' : 'spell'], types: [] };
  const offhandClass = gear.offhand?.class || null;
  const jewels = one.items.filter(item => item.slot === 'jewel').flatMap(item => item.read.e).concat(gem ? levelsOfSkill(one, gem.name) : [], flameEffects(one, index));
  const second = secondSkills(one, index, skill, weaponClass);
  const passives = treeEffects(one);
  return {
    isStandIn: !gem, mainName: gem?.name || main.gems[0]?.name,
    build: { skill, weaponClass, offhandClass, addedTags: [], classData: index.classes.get(one.header.className), level: one.header.level,
      gemLevel: gem?.level || 1, monster: index.monster, manaFlask: index.mechanics.manaFlask, lifeFlask: index.mechanics.lifeFlask, focus: 0.5,
      supports: gem ? main.gems.flatMap(entry => index.mechanics.supports.filter(support => support.name === entry.name)) : [],
      buffs: [...[...index.mechanics.buffs, ...index.mechanics.marks].filter(buff => !buff.companion && names.has(buff.name)), ...companionsOf(one, index, skill)],
      helpers: second.helpers, curses: castInBuild(one, index), gear, weapon: weaponOf(gear), jewel: null,
      tree: { nodes: one.tree.nodes, effects: [...passives, ...jewels, ...second.effects] }, ascendancyTree: null, anyAttribute: 'str',
      quests: { picks: [], effects: questEffects(one.config, index.mechanics.quests) }, context: contextOf(skill, weaponClass, offhandClass), grantedHits: hitsGrantedBy(passives, skill, index).map(hit => ({ hit, parts: [] })) },
  };
}

// Every line that counts for nothing here, after the piece it is on.
function unreadOf(one) {
  const lines = [];
  for (const item of one.items) {
    lines.push(...item.read.u.filter(line => !line.startsWith('Allocates ')).map(line => item.name + ': ' + line));
  }
  for (const id of one.tree.nodes) {
    lines.push(...(readingOfPassive(one, id).u || []).map(line => (one.known[id]?.n ?? 'passive ' + id) + ': ' + line));
  }
  return lines.concat(one.allocated.flatMap(passive => (passive.u || []).map(line => passive.n + ': ' + line)));
}

export function ourCalculation2(read, index, lineData) {
  const outline = outlineOf(read, index, lineData);
  const { build, isStandIn, mainName } = engineBuild(outline, index);
  return { build, figures: evaluateBuild(build), isStandIn, mainName, unread: unreadOf(outline), outline };
}

// What public/pob2changes.js must know of the pasted build beside the engine's: supports and items with lines we don't count, and the Spirit left
// over (Path of Building's own figure, since buffs we don't know take some too).
export function factsForChanges(read, outline) {
  const main = outline.groups[outline.header.mainSocketGroup - 1];
  return {
    supportsInGroup: main ? main.gems.filter(gem => gem.support).length : 0,
    freeSpirit: read.stats.find(entry => entry.stat === 'SpiritUnreserved')?.value ?? 0,
    unreadSlots: new Set(outline.items.filter(item => item.slot !== null && item.read.u.length > 0).map(item => item.slot)),
    taken: read.tree?.nodes || [],
  };
}

// The effects of every piece with its name, for a check that asks where a figure comes from: [[name, effects]].
export function effectsByPiece(outline) {
  return [...outline.items.map(item => [item.name + ' (' + item.place + ')', engineItem(item).effects]),
    ...outline.tree.nodes.map(id => [outline.known[id]?.n ?? 'passive ' + id, readingOfPassive(outline, id).e || []]),
    ...outline.allocated.map(passive => [passive.n, passive.e || []])];
}

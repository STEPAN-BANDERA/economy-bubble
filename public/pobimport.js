// Reads a Path of Building code pasted into the Build maker's "Path of Building" view (public/pobview.js): the
// character's class, level and ascendancy, the active tree spec, the active skill set's gem groups, the active item
// set's items in their slots, and the stats PoB calculated when it saved the build.
//
// A code is PoB's export format (src/Classes/ImportTab.lua): the build's XML, zlib-deflated, in URL-safe base64, the
// format public/pobexport.js writes. The XML is read with the small parser below (no DOM), so the same code runs in
// the page and in the tests (scripts/test_builds.mjs). Path of Building Community is MIT licensed; nothing of its
// code is used here, and nothing read from a pasted build enters our data or scores: the view only shows it.
//
//   await decodePathOfBuildingCode(code) -> the XML text (a pasted XML text is returned as it is)
//   readPathOfBuildingXml(xml) -> the build (see readPathOfBuildingXml)
//   await readPathOfBuildingCode(code) -> both in one
//   await encodePathOfBuildingCode(xml) -> the code, for the exports (pobexport.js, pob2export.js)
//
// Path of Building for PoE 2 writes the same format with a few parts more (weapon sets, runes, charms), so one reader serves both games; the
// build's game says which it is.

import { POB_SLOTS_OF } from './definitions.js';

// Path of Building's values for its Stance setting (ConfigOptions.lua, bloodSandStance), by our stance: the export
// writes them and the reader reads them back with this one map.
export const POB_STANCES = { blood: 'BLOOD', sand: 'SAND' };

// Path of Building's flask slots, from the shared slot definitions ("Flask 1" to "Flask 5").
export const POB_FLASK_SLOTS = new Set(POB_SLOTS_OF.flask);

// ---------- the code ----------
export async function decodePathOfBuildingCode(code) {
  const trimmed = String(code || '').trim();
  if (trimmed.startsWith('<')) {
    return trimmed;
  }
  if (/^https?:\/\//i.test(trimmed)) {
    throw new Error('that is a link: open it, copy the code it shows (or PoB\'s Import/Export "Generate" code) and paste that');
  }
  const base64 = trimmed.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
  if (base64 === '' || !/^[A-Za-z0-9+/]+=*$/.test(base64)) {
    throw new Error('this isn\'t a Path of Building code (it should be one long line of letters, digits, - and _)');
  }
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  let bytes;
  try {
    const binary = atob(padded);
    bytes = new Uint8Array(binary.length);
    for (let position = 0; position < binary.length; position += 1) {
      bytes[position] = binary.charCodeAt(position);
    }
  } catch {
    throw new Error('this isn\'t a Path of Building code (it isn\'t base64)');
  }
  try {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
    return await new Response(stream).text();
  } catch {
    throw new Error('the code didn\'t unpack: it may be cut short; copy it again from Path of Building');
  }
}

export async function encodePathOfBuildingCode(xml) {
  const bytes = new TextEncoder().encode(xml);
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
  const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
  let binary = '';
  for (const byte of compressed) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_');
}

export async function readPathOfBuildingCode(code) {
  return readPathOfBuildingXml(await decodePathOfBuildingCode(code));
}

// ---------- the XML ----------
// The document as elements: { name, attributes, children, text }. PoB's XML is plain: elements, attributes, text,
// the XML declaration and perhaps comments; entities are the five named ones and numeric ones.
export function parseXml(text) {
  const root = { name: '#document', attributes: {}, children: [], text: '' };
  const open = [root];
  let position = 0;
  while (position < text.length) {
    const tagStart = text.indexOf('<', position);
    if (tagStart < 0) {
      appendText(open[open.length - 1], text.slice(position));
      break;
    }
    if (tagStart > position) {
      appendText(open[open.length - 1], text.slice(position, tagStart));
    }
    position = readMarkup(text, tagStart, open);
  }
  if (open.length > 1) {
    throw new Error('the build\'s XML ends inside <' + open[open.length - 1].name + '>');
  }
  return root;
}

function appendText(element, raw) {
  element.text += decodeEntities(raw);
}

// One piece of markup starting at tagStart; returns where reading goes on.
function readMarkup(text, tagStart, open) {
  if (text.startsWith('<?', tagStart)) {
    return endOf(text, '?>', tagStart);
  }
  if (text.startsWith('<!--', tagStart)) {
    return endOf(text, '-->', tagStart);
  }
  if (text.startsWith('<![CDATA[', tagStart)) {
    const end = endOf(text, ']]>', tagStart);
    open[open.length - 1].text += text.slice(tagStart + '<![CDATA['.length, end - ']]>'.length);
    return end;
  }
  if (text.startsWith('<!', tagStart)) {
    return endOf(text, '>', tagStart);
  }
  const tagEnd = endOf(text, '>', tagStart);
  const inside = text.slice(tagStart + 1, tagEnd - 1);
  if (inside.startsWith('/')) {
    const name = inside.slice(1).trim();
    const element = open.pop();
    if (!element || element.name !== name) {
      throw new Error('the build\'s XML closes <' + name + '> where <' + (element ? element.name : '') + '> is open');
    }
    return tagEnd;
  }
  const selfClosing = inside.endsWith('/');
  const body = selfClosing ? inside.slice(0, -1) : inside;
  const nameMatch = body.match(/^\s*([^\s/>]+)/);
  if (!nameMatch) {
    throw new Error('the build\'s XML has an empty tag');
  }
  const element = { name: nameMatch[1], attributes: readAttributes(body.slice(nameMatch[0].length)), children: [], text: '' };
  open[open.length - 1].children.push(element);
  if (!selfClosing) {
    open.push(element);
  }
  return tagEnd;
}

function endOf(text, marker, from) {
  const found = text.indexOf(marker, from);
  if (found < 0) {
    throw new Error('the build\'s XML is cut short');
  }
  return found + marker.length;
}

function readAttributes(text) {
  const attributes = {};
  const pattern = /([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
  let match = pattern.exec(text);
  while (match !== null) {
    attributes[match[1]] = decodeEntities(match[3] !== undefined ? match[3] : match[4]);
    match = pattern.exec(text);
  }
  return attributes;
}

const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (whole, entity) => {
    if (entity.startsWith('#x')) {
      return String.fromCodePoint(parseInt(entity.slice(2), 16));
    }
    if (entity.startsWith('#')) {
      return String.fromCodePoint(parseInt(entity.slice(1), 10));
    }
    return NAMED_ENTITIES[entity] ?? whole;
  });
}

function childrenNamed(element, name) {
  if (!element) {
    return [];
  }
  return element.children.filter(child => child.name === name);
}

function childNamed(element, name) {
  return childrenNamed(element, name)[0] || null;
}

// ---------- the build ----------
// {
//   level, className, ascendancyName, bloodlineName, mainSocketGroup (1-based),
//   stats: [{ stat, value }] and minionStats: the figures PoB calculated when it saved the build (PlayerStat),
//   tree: { title, treeVersion, classId, ascendClassId, nodes: [id], masteries: [{ id, optionId }],
//           sockets: [{ nodeId, itemId }] } of the active spec, or null,
//   skillGroups: [{ label, slot, enabled, main, mainActiveSkill, gems: [{ name, skillId, level, quality, enabled, support }] }],
//   items: Map(itemId -> item, see readItemText), slots: [{ name, itemId }] of the active item set,
//   otherItemSets: [{ title, slots }] (the Animated Guardian's gear is often kept in one),
//   config: { inputName -> string, number or boolean } of the active configuration set (PoB's Configuration tab),
//   notes,
// }
export function readPathOfBuildingXml(xml) {
  const document = parseXml(xml);
  const rootOfPoe2 = childNamed(document, 'PathOfBuilding2');
  const root = rootOfPoe2 || childNamed(document, 'PathOfBuilding');
  if (!root) {
    throw new Error('the code unpacked, but not into a Path of Building build');
  }
  const buildElement = childNamed(root, 'Build');
  const attributes = buildElement ? buildElement.attributes : {};
  const mainSocketGroup = Number(attributes.mainSocketGroup) || 1;
  return {
    game: rootOfPoe2 ? 'poe2' : 'poe1',
    level: Number(attributes.level) || null,
    className: attributes.className || '',
    ascendancyName: attributes.ascendClassName && attributes.ascendClassName !== 'None' ? attributes.ascendClassName : '',
    bloodlineName: attributes.secondaryAscendClassName && attributes.secondaryAscendClassName !== 'None' ? attributes.secondaryAscendClassName : '',
    bandit: attributes.bandit || '',
    mainSocketGroup,
    stats: statsOf(buildElement, 'PlayerStat'),
    minionStats: statsOf(buildElement, 'MinionStat'),
    tree: activeSpecOf(childNamed(root, 'Tree')),
    skillGroups: skillGroupsOf(childNamed(root, 'Skills'), mainSocketGroup),
    ...itemsOf(childNamed(root, 'Items')),
    config: configOf(childNamed(root, 'Config')),
    notes: (childNamed(root, 'Notes')?.text || '').trim(),
  };
}

// PoB's Configuration answers. Older builds keep their Input elements in Config itself; newer ones in ConfigSet
// elements, of which activeConfigSet names the one in use.
function configOf(configElement) {
  const config = {};
  if (!configElement) {
    return config;
  }
  const sets = childrenNamed(configElement, 'ConfigSet');
  let inputParent = configElement;
  if (sets.length > 0) {
    const activeSetId = configElement.attributes.activeConfigSet || '1';
    inputParent = sets.find(set => set.attributes.id === activeSetId) || sets[0];
  }
  for (const input of childrenNamed(inputParent, 'Input')) {
    const inputName = input.attributes.name;
    if (!inputName) {
      continue;
    }
    if (input.attributes.string !== undefined) {
      config[inputName] = input.attributes.string;
    } else if (input.attributes.number !== undefined) {
      config[inputName] = Number(input.attributes.number);
    } else if (input.attributes.boolean !== undefined) {
      config[inputName] = input.attributes.boolean === 'true';
    }
  }
  return config;
}

function statsOf(buildElement, elementName) {
  const stats = [];
  for (const element of childrenNamed(buildElement, elementName)) {
    const value = Number(element.attributes.value);
    if (element.attributes.stat && Number.isFinite(value)) {
      stats.push({ stat: element.attributes.stat, value });
    }
  }
  return stats;
}

// The spec PoB had open (activeSpec counts from 1), or the first.
function activeSpecOf(treeElement) {
  const specs = childrenNamed(treeElement, 'Spec');
  if (specs.length === 0) {
    return null;
  }
  const activePosition = (Number(treeElement.attributes.activeSpec) || 1) - 1;
  const spec = specs[activePosition] || specs[0];
  const nodes = (spec.attributes.nodes || '').split(',').map(id => id.trim()).filter(id => id !== '');
  const masteries = [];
  for (const match of (spec.attributes.masteryEffects || '').matchAll(/\{\s*(\d+)\s*,\s*(\d+)\s*\}/g)) {
    masteries.push({ id: match[1], optionId: match[2] });
  }
  // Runegrafts and tattoos: an Override names the node it replaces and what replaces it.
  const overrides = [];
  for (const override of childrenNamed(childNamed(spec, 'Overrides'), 'Override')) {
    if (override.attributes.nodeId && override.attributes.dn) {
      overrides.push({ nodeId: override.attributes.nodeId, name: override.attributes.dn });
    }
  }
  const sockets = [];
  for (const socket of childrenNamed(childNamed(spec, 'Sockets'), 'Socket')) {
    if (socket.attributes.itemId && socket.attributes.itemId !== '0') {
      sockets.push({ nodeId: socket.attributes.nodeId, itemId: socket.attributes.itemId });
    }
  }
  // PoE 2: the passives that count only with one weapon set in hand (they are among the nodes too), and the ascendancy by its id.
  const weaponSetNodes = {};
  for (const number of ['1', '2', '3']) {
    const only = childNamed(spec, 'WeaponSet' + number)?.attributes.nodes || '';
    if (only !== '') {
      weaponSetNodes[number] = only.split(',').filter(id => id !== '');
    }
  }
  // PoE 2: the attribute each "any attribute" passive gives, and the option taken in a passive that has several.
  const chosen = childNamed(childNamed(spec, 'Overrides'), 'AttributeOverride')?.attributes || {};
  const attributeChoices = {};
  for (const [name, list] of [['strength', chosen.strNodes], ['dexterity', chosen.dexNodes], ['intelligence', chosen.intNodes]]) {
    for (const id of (list || '').split(',').filter(part => part !== '')) {
      attributeChoices[id] = name;
    }
  }
  const options = {};
  for (const option of childrenNamed(childNamed(spec, 'Overrides'), 'VariantOverride')) {
    options[option.attributes.nodeId] = option.attributes.effectId;
  }
  return {
    attributeChoices, options,
    ascendancyId: spec.attributes.ascendancyInternalId || '', weaponSetNodes,
    title: spec.attributes.title || '', treeVersion: spec.attributes.treeVersion || '',
    classId: Number(spec.attributes.classId) || 0, ascendClassId: Number(spec.attributes.ascendClassId) || 0,
    nodes, masteries, sockets, overrides,
  };
}

// The active skill set's groups (PoB 2.x keeps them in <SkillSet>s; older builds put <Skill>s under <Skills>).
function skillGroupsOf(skillsElement, mainSocketGroup) {
  if (!skillsElement) {
    return [];
  }
  const sets = childrenNamed(skillsElement, 'SkillSet');
  let groupElements = childrenNamed(skillsElement, 'Skill');
  if (sets.length > 0) {
    const activeId = skillsElement.attributes.activeSkillSet || '1';
    const active = sets.find(set => set.attributes.id === activeId) || sets[0];
    groupElements = childrenNamed(active, 'Skill');
  }
  return groupElements.map((element, position) => ({
    label: element.attributes.label || '',
    slot: element.attributes.slot || '',
    enabled: element.attributes.enabled !== 'false',
    main: position + 1 === mainSocketGroup,
    mainActiveSkill: Number(element.attributes.mainActiveSkill) || 1,
    gems: childrenNamed(element, 'Gem').map(gemOf),
    // An imbued support (a level 1 support the group carries without a gem, imbuedSupport="Power Charge On
    // Critical"), or ''.
    imbuedSupport: element.attributes.imbuedSupport && element.attributes.imbuedSupport !== 'nil' ? element.attributes.imbuedSupport : '',
  }));
}

function gemOf(element) {
  const attributes = element.attributes;
  const skillId = attributes.skillId || '';
  const gemId = attributes.gemId || '';
  const name = attributes.nameSpec || attributes.skillId || '';
  const support = skillId.startsWith('Support') || gemId.includes('/SupportGem') || / Support$/.test(name);
  return {
    name, skillId, support,
    level: Number(attributes.level) || null,
    quality: Number(attributes.quality) || 0,
    enabled: attributes.enabled !== 'false',
  };
}

// The items by id and the active item set's slots (PoB 2.x keeps slots in <ItemSet>s; older builds under <Items>).
function itemsOf(itemsElement) {
  const items = new Map();
  for (const element of childrenNamed(itemsElement, 'Item')) {
    items.set(element.attributes.id, readItemText(element.text));
  }
  const sets = childrenNamed(itemsElement, 'ItemSet');
  let slotElements = childrenNamed(itemsElement, 'Slot');
  // The other item sets, by title: players keep the Animated Guardian's gear in one ("Animate Guardian").
  const otherItemSets = [];
  if (sets.length > 0) {
    const activeId = itemsElement.attributes.activeItemSet || '1';
    const active = sets.find(set => set.attributes.id === activeId) || sets[0];
    slotElements = childrenNamed(active, 'Slot');
    for (const set of sets) {
      if (set !== active) {
        otherItemSets.push({ title: set.attributes.title || '', slots: filledSlotsOf(childrenNamed(set, 'Slot'), items) });
      }
    }
  }
  // PoE 2: which weapon set is in hand, 1 or 2.
  const weaponSet = itemsElement?.attributes.weaponSet === '2' ? 2 : 1;
  return { items, slots: filledSlotsOf(slotElements, items), otherItemSets, weaponSet };
}

function filledSlotsOf(slotElements, items) {
  const slots = [];
  for (const element of slotElements) {
    const itemId = element.attributes.itemId;
    if (itemId && itemId !== '0' && items.has(itemId)) {
      slots.push({ name: element.attributes.name, itemId, active: element.attributes.active === 'true' });
    }
  }
  return slots;
}

// ---------- an item's text ----------
// PoB's item text: "Rarity: RARE", the name, the base (rares, uniques and relics), header lines ("Item Level: 86",
// "Quality: 20", "Sockets: B-B-G", "Corrupted", "Shaper Item"), "Implicits: N", then the implicit lines and the
// explicit ones. A line may start with PoB's markers: {crafted}, {fractured}, {range:0.5} (how high its roll is),
// {variant:1,2} (which versions of a unique carry it). Lines of a variant the item isn't are left out.
// Returns { rarity, name, base, itemLevel, quality, sockets, influences, corrupted, implicits: [line], explicits:
// [line] } with each line { text, crafted, fractured, enchant }.
const HEADER_FLAGS = {
  'Shaper Item': 'Shaper', 'Elder Item': 'Elder', 'Crusader Item': 'Crusader', 'Redeemer Item': 'Redeemer',
  'Hunter Item': 'Hunter', 'Warlord Item': 'Warlord', 'Searing Exarch Item': 'Searing Exarch', 'Eater of Worlds Item': 'Eater of Worlds',
};
const NAMED_RARITIES = new Set(['RARE', 'UNIQUE', 'RELIC']);

export function readItemText(text) {
  const lines = String(text || '').split(/\r?\n/).map(line => line.trim()).filter(line => line !== '' && !/^-+$/.test(line));
  const item = { rarity: 'NORMAL', name: '', base: '', itemLevel: null, quality: 0, sockets: '', influences: [], corrupted: false, runes: [],
    mirrored: false, fractured: false, synthesised: false, implicits: [], explicits: [], headers: {} };
  let position = 0;
  const rarityMatch = (lines[0] || '').match(/^Rarity:\s*(\w+)/i);
  if (rarityMatch) {
    item.rarity = rarityMatch[1].toUpperCase();
    position = 1;
  }
  item.name = lines[position] || '';
  position += 1;
  if (NAMED_RARITIES.has(item.rarity) && position < lines.length && !isHeaderLine(lines[position])) {
    item.base = lines[position];
    position += 1;
  } else {
    item.base = item.name;
  }
  const implicitsAt = lines.findIndex((line, index) => index >= position && /^Implicits:\s*\d+/.test(line));
  const headerEnd = implicitsAt >= 0 ? implicitsAt : firstModLine(lines, position);
  for (let index = position; index < headerEnd; index += 1) {
    readHeaderLine(item, lines[index]);
  }
  const selectedVariant = item.headers['Selected Variant'] || null;
  const modLines = [];
  let implicitCount = 0;
  if (implicitsAt >= 0) {
    implicitCount = Number(lines[implicitsAt].match(/\d+/)[0]);
    modLines.push(...lines.slice(implicitsAt + 1));
  } else {
    modLines.push(...lines.slice(headerEnd));
  }
  modLines.forEach((line, index) => {
    // PoB writes "Corrupted" (and the other flags) after the mods.
    if (isFlagLine(line)) {
      readHeaderLine(item, line);
      return;
    }
    const mod = readModLine(line, selectedVariant);
    if (mod === null) {
      return;
    }
    if (index < implicitCount) {
      item.implicits.push(mod);
    } else {
      item.explicits.push(mod);
    }
  });
  return item;
}

function isHeaderLine(line) {
  return /^[A-Z][A-Za-z ]*:\s/.test(line) || /^[A-Z][A-Za-z ]*:$/.test(line) || isFlagLine(line);
}

function isFlagLine(line) {
  return HEADER_FLAGS[line] !== undefined || ['Corrupted', 'Mirrored', 'Fractured Item', 'Synthesised Item', 'Split'].includes(line);
}

// Without an "Implicits:" line, the header lines run up to the first line that isn't one.
function firstModLine(lines, from) {
  let index = from;
  while (index < lines.length && isHeaderLine(lines[index])) {
    index += 1;
  }
  return index;
}

function readHeaderLine(item, line) {
  if (HEADER_FLAGS[line]) {
    item.influences.push(HEADER_FLAGS[line]);
    return;
  }
  if (line === 'Corrupted') {
    item.corrupted = true;
    return;
  }
  if (line === 'Mirrored') {
    item.mirrored = true;
    return;
  }
  if (line === 'Fractured Item') {
    item.fractured = true;
    return;
  }
  if (line === 'Synthesised Item') {
    item.synthesised = true;
    return;
  }
  const match = line.match(/^([^:]+):\s*(.*)$/);
  if (!match) {
    return;
  }
  const [, key, value] = match;
  item.headers[key] = value;
  if (key === 'Item Level') {
    item.itemLevel = Number(value) || null;
  } else if (key === 'Quality') {
    item.quality = Number(value) || 0;
  } else if (key === 'Sockets') {
    item.sockets = value;
  } else if (key === 'Rune' && value !== 'None') {
    item.runes.push(value);
  }
}

// A mod line without PoB's markers, its roll filled in; null when it belongs to another variant of the item.
function readModLine(line, selectedVariant) {
  let rest = line;
  const markers = {};
  let marker = rest.match(/^\{([^}]*)\}/);
  while (marker) {
    const [key, value] = marker[1].split(':');
    markers[key.trim()] = value === undefined ? true : value.trim();
    rest = rest.slice(marker[0].length);
    marker = rest.match(/^\{([^}]*)\}/);
  }
  if (markers.variant && selectedVariant !== null) {
    const variants = String(markers.variant).split(',').map(entry => entry.trim());
    if (!variants.includes(String(selectedVariant))) {
      return null;
    }
  }
  const rolls = markers.range === undefined ? [] : String(markers.range).split(',').map(Number);
  return {
    text: withRolls(rest, rolls),
    crafted: Boolean(markers.crafted),
    fractured: Boolean(markers.fractured),
    enchant: Boolean(markers.enchant),
    custom: Boolean(markers.custom),
    rune: Boolean(markers.rune),
    tags: typeof markers.tags === 'string' ? markers.tags.split(',') : [], // what a quality catalyst goes by (PoE 2)
    // A Searing Exarch or Eater of Worlds implicit ({exarch}, {eater}).
    eldritch: Boolean(markers.exarch || markers.eater),
  };
}

// "(60-80) to maximum Life" at a roll of 0.5 reads "70 to maximum Life"; without a roll the range stays. A line of PoE 2 may have a roll for
// each of its ranges; one roll serves them all.
function withRolls(text, rolls) {
  if (rolls.length === 0 || !rolls.every(Number.isFinite)) {
    return text;
  }
  let place = 0;
  return text.replace(/\((-?[\d.]+)-(-?[\d.]+)\)/g, (whole, low, high) => {
    const lowValue = Number(low);
    const highValue = Number(high);
    const range = rolls[place] ?? rolls[0];
    place += 1;
    const value = lowValue + (highValue - lowValue) * range;
    const decimals = low.includes('.') || high.includes('.') ? 1 : 0;
    return decimals === 0 ? String(Math.round(value)) : value.toFixed(decimals);
  });
}

// ---------- reading the parts ----------
// The skill the build is about: the main group's chosen active gem (mainActiveSkill counts the group's enabled
// active gems from 1), or null.
export function mainSkillOf(build) {
  const group = build.skillGroups.find(entry => entry.main) || build.skillGroups[0];
  if (!group) {
    return null;
  }
  const actives = group.gems.filter(gem => !gem.support && gem.enabled);
  const chosen = actives[group.mainActiveSkill - 1] || actives[0];
  return chosen ? chosen.name : null;
}

// A stat by PoB's name, or null.
export function statValue(build, name) {
  const entry = build.stats.find(stat => stat.stat === name);
  return entry ? entry.value : null;
}

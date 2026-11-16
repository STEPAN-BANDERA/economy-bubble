// What the two Path of Building views share (public/pobview.js for PoE 1, public/pob2view.js for PoE 2): the box a code is
// pasted into, the character's gear on a body, the item read beside it, the stats Path of Building saved, and the gem groups.
//
// The parts that show a build take a view: { build (public/pobimport.js's), selectedSlot, select(slotName or null), pictureOf(item)
// and gemPictureOf(gem), each an element or null, gemNameOf(gem) }. gemPictureOf gives undefined where the game has no gem pictures here,
// and gemNameOf may be left out.
import { mainSkillOf, statValue } from './pobimport.js';

// The text area with its buttons. state: { code }, which typing changes; read(code) and clear() are the view's.
export function codeInput(X, state, read, clear) {
  const area = X.el('textarea', {
    class: 'pob-code', rows: 3, spellcheck: 'false', placeholder: 'Paste a Path of Building code',
    'aria-label': 'Path of Building code',
  });
  area.value = state.code;
  area.addEventListener('input', () => {
    state.code = area.value;
  });
  // A paste reads the build straight away.
  area.addEventListener('paste', () => {
    setTimeout(() => read(area.value), 0);
  });
  return X.el('div', { class: 'pob-input' }, area,
    X.el('div', { class: 'pob-input-buttons' },
      X.el('button', { type: 'button', onclick: () => read(state.code) }, 'Show build'),
      state.code ? X.el('button', { type: 'button', class: 'ghost', onclick: clear }, 'Clear') : null));
}

// The jewels in the tree's sockets as slots of their own ("Jewel <node id>"), beside the worn items' slots.
export function withTreeJewelSlots(build) {
  const slots = [...build.slots];
  for (const socket of (build.tree && build.tree.sockets) || []) {
    if (build.items.has(socket.itemId)) {
      slots.push({ name: 'Jewel ' + socket.nodeId, itemId: socket.itemId, active: true });
    }
  }
  return { ...build, slots };
}

// Copies text to the clipboard, then calls done.
export function copyText(text, done) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(done, () => copyBySelection(text, done));
    return;
  }
  copyBySelection(text, done);
}

// Older browsers and pages without clipboard access: copy through a selected text area.
function copyBySelection(text, done) {
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  const copied = document.execCommand('copy');
  document.body.removeChild(area);
  if (copied) {
    done();
  }
}

export function buildHeader(X, build) {
  const parts = [];
  if (build.level) {
    parts.push('Level ' + build.level);
  }
  parts.push(build.ascendancyName ? build.ascendancyName + ' (' + build.className + ')' : build.className || 'Unknown class');
  if (build.bloodlineName) {
    parts.push('bloodline ' + build.bloodlineName);
  }
  const skill = mainSkillOf(build);
  return X.el('div', { class: 'pob-header' },
    X.el('h3', {}, skill ? skill + ' ' : '', X.el('span', { class: 'pob-header-class' }, parts.join(' · '))),
    build.tree && build.tree.title ? X.el('span', { class: 'muted small' }, 'Tree: ' + build.tree.title) : null);
}

// ---------- the gear ----------
// The game's inventory: weapons at the sides, helmet over body armour, amulet and rings beside them, belt below,
// gloves and boots in the lower corners (grid areas in style.css, .pob-body).
const BODY_SLOTS = [
  { slot: 'Weapon 1', area: 'weapon1', label: 'Weapon' },
  { slot: 'Helmet', area: 'helmet', label: 'Helmet' },
  { slot: 'Amulet', area: 'amulet', label: 'Amulet' },
  { slot: 'Weapon 2', area: 'weapon2', label: 'Off hand' },
  { slot: 'Ring 1', area: 'ring1', label: 'Ring' },
  { slot: 'Body Armour', area: 'body', label: 'Body armour' },
  { slot: 'Ring 2', area: 'ring2', label: 'Ring' },
  { slot: 'Gloves', area: 'gloves', label: 'Gloves' },
  { slot: 'Belt', area: 'belt', label: 'Belt' },
  { slot: 'Boots', area: 'boots', label: 'Boots' },
];

export function itemInSlot(build, slotName) {
  const entry = build.slots.find(slot => slot.name === slotName);
  return entry ? build.items.get(entry.itemId) : null;
}

export function characterBody(X, view) {
  const tiles = BODY_SLOTS.map(place => slotTile(X, view, place.slot, place.label, place.area));
  return X.el('div', { class: 'pob-body' }, bodySilhouette(), ...tiles);
}

// A faint figure behind the slots, so the gear reads as worn.
function bodySilhouette() {
  const figure = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  figure.setAttribute('class', 'pob-silhouette');
  figure.setAttribute('viewBox', '0 0 100 140');
  figure.setAttribute('aria-hidden', 'true');
  figure.innerHTML = '<circle cx="50" cy="16" r="11"/>'
    + '<path d="M34 32 Q50 27 66 32 L72 74 Q62 80 50 80 Q38 80 28 74 Z"/>'
    + '<path d="M33 34 L18 70 L23 73 L38 44 Z M67 34 L82 70 L77 73 L62 44 Z"/>'
    + '<path d="M36 80 L32 132 L42 132 L49 84 Z M64 80 L68 132 L58 132 L51 84 Z"/>';
  return figure;
}

function slotTile(X, view, slotName, label, area) {
  const item = itemInSlot(view.build, slotName);
  const selected = view.selectedSlot === slotName;
  const style = area ? 'grid-area:' + area : null;
  if (!item) {
    return X.el('div', { class: 'pob-slot empty', style, title: label + ': empty' }, X.el('span', { class: 'pob-slot-label' }, label));
  }
  const picture = view.pictureOf(item);
  const content = picture
    ? X.el('span', { class: 'pob-slot-picture' }, picture)
    : X.el('span', { class: 'pob-slot-base' }, item.base || item.name);
  return X.el('button', {
    type: 'button', class: 'pob-slot rarity-' + item.rarity.toLowerCase() + (selected ? ' on' : ''), style,
    title: item.name + (item.base && item.base !== item.name ? ', ' + item.base : '') + ' (' + label + ')',
    'aria-pressed': selected ? 'true' : 'false',
    onclick: () => view.select(selected ? null : slotName),
  }, content, item.sockets ? socketLine(X, item.sockets) : null);
}

// "R-R-G B" as coloured dots, linked ones joined.
function socketLine(X, sockets) {
  const groups = sockets.trim().split(/\s+/);
  const parts = [];
  groups.forEach((group, groupIndex) => {
    if (groupIndex > 0) {
      parts.push(X.el('span', { class: 'pob-socket-gap' }));
    }
    group.split('-').forEach((colour, socketIndex) => {
      if (socketIndex > 0) {
        parts.push(X.el('span', { class: 'pob-socket-link' }));
      }
      parts.push(X.el('span', { class: 'pob-socket socket-' + colour.toLowerCase() }));
    });
  });
  return X.el('span', { class: 'pob-sockets', 'aria-label': 'Sockets ' + sockets }, parts);
}

// A row of tiles under the body: slots is [{ slot, label }]. className is 'pob-flasks' or 'pob-jewel-tiles'.
export function tileRow(X, view, slots, className) {
  return X.el('div', { class: className }, slots.map(place => slotTile(X, view, place.slot, place.label, null)));
}

export function labelledTiles(X, view, label, slots) {
  if (slots.length === 0) {
    return null;
  }
  return X.el('div', { class: 'pob-jewels' }, X.el('span', { class: 'muted small' }, label), tileRow(X, view, slots, 'pob-jewel-tiles'));
}

export function selectedItemPanel(X, view) {
  const item = view.selectedSlot ? itemInSlot(view.build, view.selectedSlot) : null;
  if (!item) {
    return X.el('div', { class: 'pob-item pob-item-none muted' }, 'Choose an item to read it.');
  }
  const details = [];
  if (item.itemLevel) {
    details.push('Item level ' + item.itemLevel);
  }
  if (item.quality) {
    details.push('Quality +' + item.quality + '%');
  }
  if (item.sockets) {
    details.push('Sockets ' + item.sockets);
  }
  for (const influence of item.influences) {
    details.push(influence);
  }
  if (item.runes.length > 0) {
    details.push('Holds ' + item.runes.join(', '));
  }
  if (item.headers['Grants Skill']) {
    details.push('Grants ' + item.headers['Grants Skill']);
  }
  const lineOf = mod => X.el('li', { class: modClass(mod) }, mod.text);
  return X.el('div', { class: 'pob-item rarity-' + item.rarity.toLowerCase() },
    X.el('div', { class: 'pob-item-name' }, item.name),
    item.base && item.base !== item.name ? X.el('div', { class: 'pob-item-base' }, item.base) : null,
    X.el('div', { class: 'pob-item-slot muted small' }, view.selectedSlot),
    details.length > 0 ? X.el('div', { class: 'pob-item-details small' }, details.join(' · ')) : null,
    item.implicits.length > 0 ? X.el('ul', { class: 'pob-item-mods pob-implicits' }, item.implicits.map(lineOf)) : null,
    item.explicits.length > 0 ? X.el('ul', { class: 'pob-item-mods' }, item.explicits.map(lineOf)) : null,
    item.corrupted ? X.el('div', { class: 'pob-item-corrupted' }, 'Corrupted') : null,
    item.mirrored ? X.el('div', { class: 'pob-item-details small' }, 'Mirrored') : null);
}

function modClass(mod) {
  if (mod.enchant || mod.rune) {
    return 'mod-enchant';
  }
  if (mod.crafted) {
    return 'mod-crafted';
  }
  if (mod.fractured) {
    return 'mod-fractured';
  }
  return null;
}

// ---------- the stats ----------
// PoB's own stat names (its sidebar's), in its order. format: 'number', 'decimal' (two places), 'percent' (the value is
// a percentage), 'multiplier' (1.5 reads 150%), 'moreLess' (1.3 reads +30%). keepZero shows the line at 0 too.
const STAT_SECTIONS = [
  { title: 'Offence', stats: [
    { stat: 'CombinedDPS', label: 'Combined DPS', format: 'number' },
    { stat: 'FullDPS', label: 'Full DPS', format: 'number' },
    { stat: 'TotalDPS', label: 'Hit DPS', format: 'number' },
    { stat: 'TotalDot', label: 'Damage over time DPS', format: 'number' },
    { stat: 'IgniteDPS', label: 'Ignite DPS', format: 'number' },
    { stat: 'BleedDPS', label: 'Bleed DPS', format: 'number' },
    { stat: 'PoisonDPS', label: 'Poison DPS', format: 'number' },
    { stat: 'ImpaleDPS', label: 'Impale DPS', format: 'number' },
    { stat: 'AverageHit', label: 'Average hit', format: 'number' },
    { stat: 'Speed', label: 'Uses per second', format: 'decimal' },
    { stat: 'HitChance', label: 'Hit chance', format: 'percent' },
    { stat: 'CritChance', label: 'Crit chance', format: 'percent' },
    { stat: 'CritMultiplier', label: 'Crit multiplier', format: 'multiplier' },
    { stat: 'ManaCost', label: 'Mana cost', format: 'number' },
    { stat: 'LifeCost', label: 'Life cost', format: 'number' },
  ] },
  { title: 'Attributes', stats: [
    { stat: 'Str', label: 'Strength', format: 'number' },
    { stat: 'Dex', label: 'Dexterity', format: 'number' },
    { stat: 'Int', label: 'Intelligence', format: 'number' },
  ] },
  { title: 'Pools', stats: [
    { stat: 'Life', label: 'Life', format: 'number', keepZero: true },
    { stat: 'LifeUnreserved', label: 'Life unreserved', format: 'number' },
    { stat: 'LifeRegenRecovery', label: 'Life recovery /s', format: 'decimal' },
    { stat: 'Mana', label: 'Mana', format: 'number' },
    { stat: 'ManaUnreserved', label: 'Mana unreserved', format: 'number' },
    { stat: 'ManaRegenRecovery', label: 'Mana recovery /s', format: 'decimal' },
    { stat: 'EnergyShield', label: 'Energy shield', format: 'number' },
    { stat: 'EnergyShieldRegenRecovery', label: 'Energy shield recovery /s', format: 'decimal' },
    { stat: 'Ward', label: 'Ward', format: 'number' },
    { stat: 'Spirit', label: 'Spirit', format: 'number' },
    { stat: 'SpiritUnreserved', label: 'Spirit unreserved', format: 'number' },
  ] },
  { title: 'Defences', stats: [
    { stat: 'Armour', label: 'Armour', format: 'number' },
    { stat: 'PhysicalDamageReduction', label: 'Physical reduction', format: 'percent' },
    { stat: 'Evasion', label: 'Evasion', format: 'number' },
    { stat: 'MeleeEvadeChance', label: 'Evade chance', format: 'percent' },
    { stat: 'DeflectChance', label: 'Deflect chance', format: 'percent' },
    { stat: 'EffectiveBlockChance', label: 'Block', format: 'percent' },
    { stat: 'EffectiveSpellBlockChance', label: 'Spell block', format: 'percent' },
    { stat: 'EffectiveSpellSuppressionChance', label: 'Spell suppression', format: 'percent' },
    { stat: 'FireResist', label: 'Fire resistance', format: 'percent', keepZero: true, overcap: 'FireResistOverCap' },
    { stat: 'ColdResist', label: 'Cold resistance', format: 'percent', keepZero: true, overcap: 'ColdResistOverCap' },
    { stat: 'LightningResist', label: 'Lightning resistance', format: 'percent', keepZero: true, overcap: 'LightningResistOverCap' },
    { stat: 'ChaosResist', label: 'Chaos resistance', format: 'percent', keepZero: true, overcap: 'ChaosResistOverCap' },
  ] },
  { title: 'Survival', stats: [
    { stat: 'TotalEHP', label: 'Effective hit pool', format: 'number' },
    { stat: 'PhysicalMaximumHitTaken', label: 'Largest physical hit', format: 'number' },
    { stat: 'FireMaximumHitTaken', label: 'Largest fire hit', format: 'number' },
    { stat: 'ColdMaximumHitTaken', label: 'Largest cold hit', format: 'number' },
    { stat: 'LightningMaximumHitTaken', label: 'Largest lightning hit', format: 'number' },
    { stat: 'ChaosMaximumHitTaken', label: 'Largest chaos hit', format: 'number' },
  ] },
  { title: 'Other', stats: [
    { stat: 'PowerChargesMax', label: 'Power charges', format: 'number' },
    { stat: 'FrenzyChargesMax', label: 'Frenzy charges', format: 'number' },
    { stat: 'EnduranceChargesMax', label: 'Endurance charges', format: 'number' },
    { stat: 'EffectiveMovementSpeedMod', label: 'Movement speed', format: 'moreLess' },
  ] },
];

export function formatStat(value, format) {
  if (format === 'percent') {
    return (Math.round(value * 10) / 10).toLocaleString() + '%';
  }
  if (format === 'multiplier') {
    return Math.round(value * 100).toLocaleString() + '%';
  }
  if (format === 'moreLess') {
    const percent = Math.round((value - 1) * 100);
    return (percent >= 0 ? '+' : '') + percent + '%';
  }
  if (format === 'decimal') {
    return value.toLocaleString(undefined, { maximumFractionDigits: 2 });
  }
  return Math.round(value).toLocaleString();
}

// The stats Path of Building saved in the code, by section; a stat a code doesn't have (or that is 0) has no row.
export function savedStatSections(X, build) {
  const sections = [];
  for (const section of STAT_SECTIONS) {
    const rows = [];
    for (const entry of section.stats) {
      const value = statValue(build, entry.stat);
      if (value === null || (value === 0 && !entry.keepZero)) {
        continue;
      }
      const overcap = entry.overcap ? statValue(build, entry.overcap) : null;
      rows.push(X.el('div', { class: 'pob-stat' + resistanceClass(entry, value) },
        X.el('span', { class: 'pob-stat-label' }, entry.label),
        X.el('span', { class: 'pob-stat-value' }, formatStat(value, entry.format),
          overcap ? X.el('span', { class: 'muted small' }, ' (+' + Math.round(overcap) + '%)') : null)));
    }
    if (rows.length > 0) {
      sections.push(X.el('div', { class: 'pob-stat-section' }, X.el('h4', {}, section.title), rows));
    }
  }
  return sections;
}

// An elemental resistance under the usual 75% cap, or chaos under 0, is marked.
function resistanceClass(entry, value) {
  if (!entry.stat.endsWith('Resist')) {
    return '';
  }
  const shortOf = entry.stat === 'ChaosResist' ? 0 : 75;
  return value < shortOf ? ' short' : '';
}

// ---------- the gems ----------
export function gemsPanel(X, view) {
  const { build } = view;
  if (build.skillGroups.length === 0) {
    return X.el('p', { class: 'muted' }, 'The code has no gems.');
  }
  const groups = build.skillGroups.filter(group => group.gems.length > 0).map(group => gemGroup(X, view, group));
  return X.el('div', { class: 'pob-gems' }, X.el('h4', {}, 'Gems'), X.el('div', { class: 'pob-gem-groups' }, groups));
}

function gemGroup(X, view, group) {
  const heading = [group.label, group.slot].filter(Boolean).join(' · ') || 'Socket group';
  const rows = group.gems.map(gem => {
    const picture = view.gemPictureOf(gem);
    const levelText = (gem.level || '?') + (gem.quality ? '/' + gem.quality : '');
    return X.el('li', { class: 'pob-gem' + (gem.support ? ' support' : '') + (gem.enabled ? '' : ' disabled') },
      picture === undefined ? null : X.el('span', { class: 'pob-gem-icon' }, picture),
      X.el('span', { class: 'pob-gem-name' }, view.gemNameOf ? view.gemNameOf(gem) : gem.name),
      X.el('span', { class: 'pob-gem-level muted small' }, levelText));
  });
  return X.el('div', { class: 'pob-gem-group' + (group.main ? ' main' : '') + (group.enabled ? '' : ' disabled') },
    X.el('div', { class: 'pob-gem-group-head small' }, heading, group.main ? X.el('span', { class: 'pob-main' }, 'main') : null),
    X.el('ul', {}, rows));
}

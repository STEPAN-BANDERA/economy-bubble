// The part of the site search that is built from the site's own lists: crafting bases, craft ideas and guides, farming
// cards, formulas, weapons to plan a build with, troops and exchange items. The written part is glossary.js. Pure
// functions: the caller (searchview.js, or scripts/test_search.mjs) loads the data files. See search.js for an entry's fields.
import { GUIDES, IDEAS } from './craft2ideas.js';
import { farmsForSearch } from './farming.js';
import { FORMULAS } from './formulas.js';
import { WEAPONS } from './buildsearch.js';

// What needs no data file.
export function listedEntries() {
  return [...ideaEntries(), ...guideEntries(), ...farmEntries(), ...formulaEntries(), ...weaponEntries()];
}

function ideaEntries() {
  return IDEAS.map(idea => ({
    kind: 'idea', game: 'poe2', name: idea.name, words: [idea.item ?? idea.base],
    text: idea.mods.map(([text]) => text).join(', '),
    place: { tab: 'craft2', view: 'ideas', heading: idea.name },
  }));
}

function guideEntries() {
  return GUIDES.map(guide => ({
    kind: 'guide', game: 'poe2', name: guide.title, words: [],
    text: guide.when + ' ' + guide.steps.join(' '),
    place: { tab: 'craft2', view: 'guides', heading: guide.title },
  }));
}

function farmEntries() {
  return farmsForSearch().map(farm => ({
    kind: 'farm', game: 'poe1', name: farm.name, words: farm.itemNames, text: farm.blurb,
    place: { tab: 'farming', farm: farm.key, heading: farm.name },
  }));
}

function formulaEntries() {
  return Object.entries(FORMULAS).map(([key, formula]) => ({
    kind: 'formula', game: null, name: formula.title, words: [], text: formula.text, place: { formula: key },
  }));
}

function weaponEntries() {
  return WEAPONS.map(weapon => ({
    kind: 'weapon', game: 'poe1', name: weapon.label + ' builds', words: [weapon.label],
    text: 'Sets this weapon as a limit in "Plan a build".',
    place: { tab: 'buildmaker', view: 'plan', weapon: weapon.id, heading: 'Limits' },
  }));
}

// A game's base types ("Two Hand Mace") and base items ("Abyssal Axe"), from its crafting index.
export function craftEntries(index, game) {
  const tab = game === 'poe2' ? 'craft2' : 'craft';
  const view = game === 'poe2' ? 'builder' : 'any';
  const entries = [];
  const entryFor = (kind, name, words, text, craftBase) => {
    const entry = { kind, game, name, words, text, place: { tab, view, craftBase } };
    if (game === 'poe1') {
      entry.more = [{ label: 'Ruthless', place: { tab: 'craftr', view, craftBase } }];
    }
    entries.push(entry);
  };
  for (const [id, base] of Object.entries(index.bases)) {
    entryFor('base', base.name, [index.groups[base.group].name], 'Its mods, their odds, and plans to craft one.', { id, item: '' });
  }
  for (const [name, id] of Object.entries(index.bitems)) {
    const typeName = index.bases[id]?.name;
    if (typeName) {
      entryFor('baseItem', name, [typeName], typeName, { id: String(id), item: name });
    }
  }
  return entries;
}

export function itemEntries(items, game) {
  return Object.entries(items).map(([id, item]) => ({
    kind: 'item', game, name: item.name, words: [item.cat ?? ''], text: item.cat ?? '', icon: item.icon, place: { item: id, name: item.name },
  }));
}

export function troopEntries(army) {
  return army.troops.map(troop => ({
    kind: 'troop', game: 'poe2', name: troop.name, words: [troop.faction, ...troop.tags, ...troop.traits],
    text: `${troop.faction}, Power ${troop.power}. ${troop.description ?? ''}`, place: { tab: 'battles' },
  }));
}

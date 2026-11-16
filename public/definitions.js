// The game's item classes, damage types, gear slots, permanent leagues, influences and affix sides, read from definitionsdata.js (written once there; the Python scripts read
// the same file through scripts/definitions.py). Each map and set below is derived from it, so a class or slot is
// added in one place.
import definitions from './definitionsdata.js';

const ITEM_CLASSES = definitions.itemClasses;
// Path of Exile 2's gear classes by their game-file ids: {label, slot, tag, hands, attack, armour, dualWield: two
// of the class can be held}.
export const ITEM_CLASSES_POE2 = definitions.itemClassesPoe2;
// Path of Exile 2's charges and Infusions: {label, maximum: how many can be held, seconds: how long they last, infusion}.
export const CHARGE_KINDS_POE2 = definitions.chargeKindsPoe2;
const SLOTS = definitions.slots;
const DAMAGE_TYPE_DEFINITIONS = definitions.damageTypes;
const PERMANENT_LEAGUE_DEFINITIONS = definitions.permanentLeagues;

// The two games by id, as the page names them ('poe2': 'PoE 2').
export const GAME_LABELS = Object.fromEntries(Object.entries(definitions.games).map(([game, definition]) => [game, definition.label]));

// The Realm menu's values: the exchange's names for its realms, where PoE 1 on PC is the empty string.
export const REALMS = Object.keys(definitions.realms);

export function gameOfRealm(realm) {
  return definitions.realms[realm]?.game ?? 'poe1';
}

export function isConsoleRealm(realm) {
  return definitions.realms[realm]?.console === true;
}

// A Foulborn unique (PoE 1) is a unique with a mutated modifier, named "Foulborn" and the unique's own name.
export const FOULBORN_PREFIX = definitions.foulbornPrefix;

export function withoutFoulborn(name) {
  if (name.startsWith(FOULBORN_PREFIX)) {
    return name.slice(FOULBORN_PREFIX.length);
  }
  return name;
}

// The leagues that never end, of both games.
export const PERMANENT_LEAGUES = new Set(Object.values(PERMANENT_LEAGUE_DEFINITIONS).flatMap(leagues => Object.keys(leagues)));

// What the League menu adds to a permanent league's name in a game ('poe1' or 'poe2'); null for most.
export function leagueMenuNote(game, league) {
  return PERMANENT_LEAGUE_DEFINITIONS[game]?.[league]?.menuNote ?? null;
}

// Whether the official trade site offers a league. Challenge leagues and most permanent ones are there.
export function isOnTradeSite(game, league) {
  return PERMANENT_LEAGUE_DEFINITIONS[game]?.[league]?.onTradeSite !== false;
}

// The tags that stand for several damage types: elemental (fire, cold, lightning) and nonChaos.
export const DAMAGE_TYPE_GROUPS = definitions.damageTypeGroups;

function classEntries() {
  return Object.entries(ITEM_CLASSES);
}

// An item class -> the equipment slot a unique of it takes ('Two Hand Sword': 'weapon', Quiver: 'offhand').
export const SLOT_OF_CLASS = Object.fromEntries(classEntries().map(([name, definition]) => [name, definition.slot]));

// A weapon class -> its weapon family (Sceptre: 'mace', 'Two Hand Sword': 'sword').
export const WEAPON_OF_CLASS = Object.fromEntries(classEntries()
  .filter(([, definition]) => definition.slot === 'weapon')
  .map(([name, definition]) => [name, definition.tag]));

// The classes held in both hands (staves, bows, two-handed swords, axes and maces).
export const TWO_HANDED_CLASSES = new Set(classEntries()
  .filter(([, definition]) => definition.hands === 2)
  .map(([name]) => name));

// The generator's weapon kinds by hands, and the family of a kind that isn't its own (twoHandSword: 'sword').
export const ONE_HANDED_KINDS = new Set(classEntries()
  .filter(([, definition]) => definition.hands === 1 && definition.attackBase)
  .map(([, definition]) => definition.kind));
export const TWO_HANDED_KINDS = new Set(classEntries()
  .filter(([, definition]) => definition.hands === 2)
  .map(([, definition]) => definition.kind));
export const FAMILY_OF_KIND = Object.fromEntries(classEntries()
  .filter(([, definition]) => definition.kind && definition.kind !== definition.tag)
  .map(([, definition]) => [definition.kind, definition.tag]));

// The gear slots: the armour ones, those a rare can fill, and what each is called on the build cards.
export const ARMOUR_SLOTS = Object.keys(SLOTS).filter(slot => SLOTS[slot].armour);
export const RARE_SLOTS = new Set(Object.keys(SLOTS).filter(slot => SLOTS[slot].rare));
export const SLOT_WORDS = Object.fromEntries(Object.keys(SLOTS).filter(slot => SLOTS[slot].words)
  .map(slot => [slot, SLOTS[slot].words]));

// Path of Building's slot names: ours -> PoB's, and PoB's -> ours (the first of our slots naming it: "Weapon 2" is
// the off hand; a bow build's is then its quiver).
export const POB_SLOTS_OF = Object.fromEntries(Object.keys(SLOTS).map(slot => [slot, SLOTS[slot].pob]));
export const SLOT_OF_POB_SLOT = {};
for (const slot of Object.keys(SLOTS)) {
  if (slot === 'flask' || slot === 'jewel') {
    continue;
  }
  for (const pobName of SLOTS[slot].pob) {
    if (!(pobName in SLOT_OF_POB_SLOT)) {
      SLOT_OF_POB_SLOT[pobName] = slot;
    }
  }
}

// The five damage types in the game's order, their words in item text, and the elements.
export const DAMAGE_TYPES = Object.keys(DAMAGE_TYPE_DEFINITIONS);
// The order damage is converted in: physical, then lightning, cold, fire, chaos (conversionStep).
export const CONVERSION_ORDER = [...DAMAGE_TYPES].sort((first, second) =>
  DAMAGE_TYPE_DEFINITIONS[first].conversionStep - DAMAGE_TYPE_DEFINITIONS[second].conversionStep);
export const DAMAGE_TYPE_LABEL = Object.fromEntries(DAMAGE_TYPES.map(type => [type, DAMAGE_TYPE_DEFINITIONS[type].label]));
export const ELEMENTS = DAMAGE_TYPE_GROUPS.elemental;
export const ELEMENT_LABELS = ELEMENTS.map(element => DAMAGE_TYPE_LABEL[element]);
// Every damage type tag: the types, then the groups ('elemental', 'nonChaos').
export const DAMAGE_TYPE_TAGS = [...DAMAGE_TYPES, ...Object.keys(DAMAGE_TYPE_GROUPS)];

// The six PoE 1 influences by id ('shaper' .. 'warlord'), in the crafting engine's order, and the word the game shows
// for each ('Shaper', as in "Shaper Item").
export const INFLUENCES = Object.keys(definitions.influences);
export const INFLUENCE_LABELS = Object.fromEntries(INFLUENCES.map(id => [id, definitions.influences[id].label]));

// Path of Exile 2's modifier families that need a rune in a socket: spawn tag -> {label, rune, slot}.
export const RUNE_MODIFIERS_POE2 = definitions.runeModifiersPoe2;
// The Bloodvials: id -> {name, tag (on the modifiers it can give), faction}.
export const BLOODVIALS_POE2 = definitions.bloodvialsPoe2;

// The game rewords modifiers between patches, and each source changes over on a day of its own: 3.30 turned "30% increased
// Rarity of Items found" into "+30% to Item Rarity" and "nearby Enemies" into "Enemies within 6 metres". The same modifier
// in any of its wordings comes back in one, so that two texts can be compared; only for comparing, never to show. Takes one
// line, with its numbers or with "#" for them. A distance is left out, so the line's numbers are the modifier's own.
const MODIFIER_REWORDINGS = definitions.modifierRewordings.map(([pattern, replacement]) => ({ pattern: new RegExp(pattern, 'gi'), replacement }));

export function comparableWording(line) {
  let comparable = line;
  for (const { pattern, replacement } of MODIFIER_REWORDINGS) {
    comparable = comparable.replace(pattern, replacement);
  }
  return comparable;
}

// An explicit mod's side by its id in the mod data: as a word in a sentence ('prefix') and as a label ('Prefix').
export const AFFIX_SIDE_WORDS = Object.fromEntries(Object.entries(definitions.affixSides).map(([side, definition]) => [side, definition.word]));
export const AFFIX_SIDE_LABELS = Object.fromEntries(Object.entries(definitions.affixSides).map(([side, definition]) => [side, definition.label]));

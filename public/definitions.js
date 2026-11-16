// The game's item classes, damage types, gear slots, permanent leagues, influences and affix sides, read from data/definitions.json (written once there; the Python scripts read
// the same file through scripts/definitions.py). Each map and set below is derived from it, so a class or slot is
// added in one place.
// The ?v= number skips copies that browsers cached for an hour before _headers had the file checked on every visit.
import definitions from './data/definitions.json?v=3' with { type: 'json' };

const ITEM_CLASSES = definitions.itemClasses;
// Path of Exile 2's gear classes by their game-file ids: {label, slot, tag, hands, attack, armour, dualWield: two
// of the class can be held}.
export const ITEM_CLASSES_POE2 = definitions.itemClassesPoe2;
// Path of Exile 2's charges and Infusions: {label, maximum: how many can be held, seconds: how long they last, infusion}.
export const CHARGE_KINDS_POE2 = definitions.chargeKindsPoe2;
const SLOTS = definitions.slots;
const DAMAGE_TYPE_DEFINITIONS = definitions.damageTypes;
const PERMANENT_LEAGUE_DEFINITIONS = definitions.permanentLeagues;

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

// An explicit mod's side by its id in the mod data: as a word in a sentence ('prefix') and as a label ('Prefix').
export const AFFIX_SIDE_WORDS = Object.fromEntries(Object.entries(definitions.affixSides).map(([side, definition]) => [side, definition.word]));
export const AFFIX_SIDE_LABELS = Object.fromEntries(Object.entries(definitions.affixSides).map(([side, definition]) => [side, definition.label]));

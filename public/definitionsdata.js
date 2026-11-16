// The data behind definitions.js and scripts/definitions.py. Everything after "export default" must stay strict JSON (double
// quotes, no comments, no trailing commas): Python parses it as JSON. It is a script and not a .json file because Firefox
// refuses a JSON import inside a worker when the file is sent with nosniff, as every file here is.
export default {
  "about": "The game's item classes, damage types, gear slots, permanent leagues, influences and affix sides, written once. Python reads them through scripts/definitions.py, the pages through public/definitions.js; every list of classes, weapon kinds or slots elsewhere is derived from these. itemClasses keeps the order of poewiki's base item query (its cache key). slot: the equipment slot a unique of the class takes. tag: the vocabulary's weapon tag (a skill's weapon rule, a line 'with Swords'). kind: the generator's weapon kind (a two-handed sword is a kind of its own). hands: 2 for two-handed weapons. attackBase: an attack build's weapon is crafted on the class (craftOfExileBase: its base id in Craft of Exile's data). wikiName: poewiki's spelling where it differs. itemClassesPoe2: Path of Exile 2's gear classes by their game-file ids, with the word shown; attack: a weapon attacks can use; craftOfExileBase(s): the base id in Craft of Exile's PoE 2 data, per defence type (str, dex, int and their pairs) for armour. damageTypes: the five damage types in the game's order, with their word in item text; damageTypeGroups: the tags that stand for several of them. conversionStep: the order damage converts in (physical, lightning, cold, fire, chaos; damage only converts to a later type). Slots: words on the build cards; pob, Path of Building's slot names; ninja, poe.ninja's inventory ids; targetsLabel, the slot's name in the Crafting tab's popular build targets. permanentLeagues: per game, the leagues that never end, by their names on the Currency Exchange; menuNote: what the League menu adds where a name alone misleads; onTradeSite: false where the official trade site doesn't offer the league (its league list, December 2026). PoE2's 1.0 (December 2026) moved every older character to the Early Access leagues and started Standard and Hardcore empty, so those are two separate economies. influences: the six PoE 1 influences, by their id in mod sources and item data (Craft of Exile's), in the crafting engine's order, with the word the game shows ('Shaper Item'). affixSides: an explicit mod's side by its id in the mod data (p, s), as a word in a sentence and as a label. runeModifiersPoe2: Path of Exile 2's modifier families that only roll on an item with their rune in a socket ('Gloves: Can roll Decay modifiers'), by the game's spawn tag: the word shown, the rune, and the gear slot it works on (modifierId: how the game's ids of its modifiers start). bloodvialsPoe2: the Bloodvials and the game's tag on the Bloodforged modifiers each can give; faction: the castle war faction whose vault has it.",
  "itemClasses": {
    "Ring": { "slot": "ring" },
    "Amulet": { "slot": "amulet" },
    "Belt": { "slot": "belt" },
    "Quiver": { "slot": "offhand" },
    "Shield": { "slot": "offhand", "armour": true, "tag": "shield" },
    "Body Armour": { "slot": "body", "armour": true },
    "Helmet": { "slot": "helmet", "armour": true },
    "Gloves": { "slot": "gloves", "armour": true },
    "Boots": { "slot": "boots", "armour": true },
    "Wand": { "slot": "weapon", "tag": "wand", "kind": "wand", "hands": 1, "attackBase": true, "craftOfExileBase": 18 },
    "Rune Dagger": { "slot": "weapon", "tag": "dagger", "kind": "dagger", "hands": 1 },
    "Sceptre": { "slot": "weapon", "tag": "mace", "kind": "mace", "hands": 1 },
    "Staff": { "slot": "weapon", "tag": "staff", "kind": "staff", "hands": 2, "attackBase": true, "craftOfExileBase": 21 },
    "Warstaff": { "slot": "weapon", "tag": "staff", "kind": "staff", "hands": 2 },
    "One Hand Sword": { "slot": "weapon", "tag": "sword", "kind": "sword", "hands": 1, "attackBase": true, "craftOfExileBase": 13, "wikiName": "One-Handed Sword" },
    "Thrusting One Hand Sword": { "slot": "weapon", "tag": "sword", "kind": "sword", "hands": 1, "attackBase": true, "craftOfExileBase": 14, "wikiName": "Thrusting One-Handed Sword" },
    "One Hand Axe": { "slot": "weapon", "tag": "axe", "kind": "axe", "hands": 1, "attackBase": true, "craftOfExileBase": 15, "wikiName": "One-Handed Axe" },
    "One Hand Mace": { "slot": "weapon", "tag": "mace", "kind": "mace", "hands": 1, "attackBase": true, "craftOfExileBase": 16, "wikiName": "One-Handed Mace" },
    "Claw": { "slot": "weapon", "tag": "claw", "kind": "claw", "hands": 1, "attackBase": true, "craftOfExileBase": 11 },
    "Dagger": { "slot": "weapon", "tag": "dagger", "kind": "dagger", "hands": 1, "attackBase": true, "craftOfExileBase": 12 },
    "Bow": { "slot": "weapon", "tag": "bow", "kind": "bow", "hands": 2, "attackBase": true, "craftOfExileBase": 20 },
    "Two Hand Sword": { "slot": "weapon", "tag": "sword", "kind": "twoHandSword", "hands": 2, "attackBase": true, "craftOfExileBase": 22, "wikiName": "Two-Handed Sword" },
    "Two Hand Axe": { "slot": "weapon", "tag": "axe", "kind": "twoHandAxe", "hands": 2, "attackBase": true, "craftOfExileBase": 24, "wikiName": "Two-Handed Axe" },
    "Two Hand Mace": { "slot": "weapon", "tag": "mace", "kind": "twoHandMace", "hands": 2, "attackBase": true, "craftOfExileBase": 23, "wikiName": "Two-Handed Mace" },
    "Jewel": { "slot": "jewel" },
    "Abyss Jewel": { "slot": "jewel" },
    "Utility Flask": { "slot": "flask" },
    "Life Flask": { "slot": "flask" },
    "Mana Flask": { "slot": "flask" },
    "Hybrid Flask": { "slot": "flask" }
  },
  "itemClassesPoe2": {
    "Claw": { "label": "Claw", "slot": "weapon", "tag": "claw", "hands": 1, "attack": true, "craftOfExileBase": 11 },
    "Dagger": { "label": "Dagger", "slot": "weapon", "tag": "dagger", "hands": 1, "attack": true, "dualWield": true, "craftOfExileBase": 12 },
    "One Hand Sword": { "label": "One-handed sword", "slot": "weapon", "tag": "sword", "hands": 1, "attack": true, "dualWield": true, "craftOfExileBase": 13 },
    "One Hand Axe": { "label": "One-handed axe", "slot": "weapon", "tag": "axe", "hands": 1, "attack": true, "dualWield": true, "craftOfExileBase": 15 },
    "One Hand Mace": { "label": "One-handed mace", "slot": "weapon", "tag": "mace", "hands": 1, "attack": true, "dualWield": true, "craftOfExileBase": 16 },
    "Spear": { "label": "Spear", "slot": "weapon", "tag": "spear", "hands": 1, "attack": true, "craftOfExileBase": 216 },
    "Flail": { "label": "Flail", "slot": "weapon", "tag": "flail", "hands": 1, "attack": true, "craftOfExileBase": 217 },
    "Two Hand Sword": { "label": "Two-handed sword", "slot": "weapon", "tag": "sword", "hands": 2, "attack": true, "craftOfExileBase": 22 },
    "Two Hand Axe": { "label": "Two-handed axe", "slot": "weapon", "tag": "axe", "hands": 2, "attack": true, "craftOfExileBase": 24 },
    "Two Hand Mace": { "label": "Two-handed mace", "slot": "weapon", "tag": "mace", "hands": 2, "attack": true, "craftOfExileBase": 23 },
    "Warstaff": { "label": "Quarterstaff", "slot": "weapon", "tag": "quarterstaff", "hands": 2, "attack": true, "craftOfExileBase": 25 },
    "Bow": { "label": "Bow", "slot": "weapon", "tag": "bow", "hands": 2, "attack": true, "craftOfExileBase": 20 },
    "Crossbow": { "label": "Crossbow", "slot": "weapon", "tag": "crossbow", "hands": 2, "attack": true, "craftOfExileBase": 228 },
    "TrapTool": { "label": "Trap", "slot": "weapon", "tag": "trap", "hands": 2, "attack": true, "itemTags": ["trap", "ranged", "two_hand_weapon", "twohand", "weapon"] },
    "Talisman": { "label": "Talisman", "slot": "weapon", "tag": "talisman", "hands": 2, "attack": true, "craftOfExileBase": 244 },
    "Wand": { "label": "Wand", "slot": "weapon", "tag": "wand", "hands": 1, "craftOfExileBase": 18 },
    "Sceptre": { "label": "Sceptre", "slot": "weapon", "tag": "sceptre", "hands": 1, "craftOfExileBase": 17 },
    "Staff": { "label": "Staff", "slot": "weapon", "tag": "staff", "hands": 2, "craftOfExileBase": 21 },
    "TowerShield": { "label": "Tower shield", "slot": "offhand", "tag": "shield", "armour": true, "craftOfExileBases": { "str": 5 } },
    "CrestShield": { "label": "Crest shield", "slot": "offhand", "tag": "shield", "armour": true, "craftOfExileBases": { "str_int": 9 } },
    "Targe": { "label": "Targe", "slot": "offhand", "tag": "shield", "armour": true, "craftOfExileBases": { "str_dex": 8 } },
    "Buckler": { "label": "Buckler", "slot": "offhand", "tag": "shield", "armour": true, "craftOfExileBases": { "dex": 6 } },
    "Focus": { "label": "Focus", "slot": "offhand", "tag": "focus", "armour": true, "craftOfExileBases": { "int": 229 } },
    "Quiver": { "label": "Quiver", "slot": "offhand", "tag": "quiver", "craftOfExileBase": 4 },
    "Body Armour": { "label": "Body Armour", "slot": "body", "armour": true, "craftOfExileBases": { "str": 45, "dex": 46, "int": 47, "str_dex": 48, "str_int": 49, "dex_int": 50 } },
    "Helmet": { "label": "Helmet", "slot": "helmet", "armour": true, "craftOfExileBases": { "str": 52, "dex": 53, "int": 54, "str_dex": 55, "str_int": 56, "dex_int": 57 } },
    "Gloves": { "label": "Gloves", "slot": "gloves", "armour": true, "craftOfExileBases": { "str": 33, "dex": 34, "int": 35, "str_dex": 36, "str_int": 37, "dex_int": 38 } },
    "Boots": { "label": "Boots", "slot": "boots", "armour": true, "craftOfExileBases": { "str": 39, "dex": 40, "int": 41, "str_dex": 42, "str_int": 43, "dex_int": 44 } },
    "Amulet": { "label": "Amulet", "slot": "amulet", "craftOfExileBase": 2 },
    "Ring": { "label": "Ring", "slot": "ring", "craftOfExileBase": 1 },
    "Belt": { "label": "Belt", "slot": "belt", "craftOfExileBase": 3 },
    "Jewel": { "label": "Jewel", "slot": "jewel", "craftOfExileBases": { "ruby": 26, "emerald": 27, "sapphire": 28 } }
  },
  "chargeKindsPoe2": {
    "endurance": { "label": "Endurance Charge", "maximum": 3, "seconds": 15 },
    "frenzy": { "label": "Frenzy Charge", "maximum": 3, "seconds": 15 },
    "power": { "label": "Power Charge", "maximum": 3, "seconds": 15 },
    "fireInfusion": { "label": "Fire Infusion", "maximum": 3, "seconds": 20, "infusion": true },
    "coldInfusion": { "label": "Cold Infusion", "maximum": 3, "seconds": 20, "infusion": true },
    "lightningInfusion": { "label": "Lightning Infusion", "maximum": 3, "seconds": 20, "infusion": true }
  },
  "damageTypes": {
    "physical": { "label": "Physical", "conversionStep": 1 },
    "fire": { "label": "Fire", "conversionStep": 4 },
    "cold": { "label": "Cold", "conversionStep": 3 },
    "lightning": { "label": "Lightning", "conversionStep": 2 },
    "chaos": { "label": "Chaos", "conversionStep": 5 }
  },
  "damageTypeGroups": {
    "elemental": ["fire", "cold", "lightning"],
    "nonChaos": ["physical", "fire", "cold", "lightning"]
  },
  "slots": {
    "body": { "words": "Body armour", "armour": true, "rare": true, "pob": ["Body Armour"], "ninja": ["BodyArmour"], "targetsLabel": "Body Armour" },
    "helmet": { "words": "Helmet", "armour": true, "rare": true, "pob": ["Helmet"], "ninja": ["Helm"], "targetsLabel": "Helmet" },
    "gloves": { "words": "Gloves", "armour": true, "rare": true, "pob": ["Gloves"], "ninja": ["Gloves"], "targetsLabel": "Gloves" },
    "boots": { "words": "Boots", "armour": true, "rare": true, "pob": ["Boots"], "ninja": ["Boots"], "targetsLabel": "Boots" },
    "belt": { "words": "Belt", "rare": true, "pob": ["Belt"], "ninja": ["Belt"], "targetsLabel": "Belt" },
    "amulet": { "words": "Amulet", "rare": true, "pob": ["Amulet"], "ninja": ["Amulet"], "targetsLabel": "Amulet" },
    "ring": { "words": "Ring", "rare": true, "pob": ["Ring 1", "Ring 2", "Ring 3"], "ninja": ["Ring", "Ring2"], "targetsLabel": "Ring" },
    "offhand": { "words": "Off hand", "rare": true, "pob": ["Weapon 2"], "ninja": ["Offhand", "Offhand2"], "targetsLabel": "Off-hand" },
    "quiver": { "words": "Quiver", "rare": true, "pob": ["Weapon 2"], "ninja": [] },
    "weapon": { "words": "Weapon", "rare": true, "pob": ["Weapon 1"], "ninja": ["Weapon", "Weapon2"], "targetsLabel": "Weapon" },
    "jewel": { "pob": [], "ninja": [] },
    "flask": { "pob": ["Flask 1", "Flask 2", "Flask 3", "Flask 4", "Flask 5"], "ninja": [] }
  },
  "influences": {
    "shaper": { "label": "Shaper" },
    "elder": { "label": "Elder" },
    "crusader": { "label": "Crusader" },
    "hunter": { "label": "Hunter" },
    "redeemer": { "label": "Redeemer" },
    "warlord": { "label": "Warlord" }
  },
  "runeModifiersPoe2": {
    "decay": { "label": "Decay", "rune": "Katla's Gloom", "slot": "gloves", "modifierId": "DecayInfluence" },
    "marksman": { "label": "Marksman", "rune": "Kolr's Hunt", "slot": "gloves", "modifierId": "MarksmanInfluence" },
    "chronomancy": { "label": "Chronomancy", "rune": "Uhtred's Sidereus", "slot": "boots", "modifierId": "TimeInfluence" },
    "soul": { "label": "Soul", "rune": "Medved's Tending", "slot": "body", "modifierId": "SoulInfluence" },
    "berserking": { "label": "Berserking", "rune": "Vorana's Carnage", "slot": "helmet", "modifierId": "BerserkInfluence" },
    "destruction": { "label": "Destruction", "rune": "Thrud's Might", "slot": "weapon", "modifierId": "DestructionInfluence" }
  },
  "bloodvialsPoe2": {
    "eldra": { "name": "Bloodvial of Eldra", "tag": "conquerors_ezomyte_mod", "faction": "Ezomyte" },
    "rithva": { "name": "Bloodvial of Rithva", "tag": "conquerors_maraketh_mod", "faction": "Maraketh" },
    "komaki": { "name": "Bloodvial of Komaki", "tag": "conquerors_karui_mod", "faction": "Karui" },
    "sevira": { "name": "Bloodvial of Sevira", "tag": "conquerors_vampire_mod" }
  },
  "modifierRewordings": [
    ["(^|\\s)\\+?(#|\\d+(?:\\.\\d+)?)% to Item (Rarity|Quantity)\\b", "$1$2% increased $3 of Items found"],
    ["(^|\\s)-(#|\\d+(?:\\.\\d+)?)% to Item (Rarity|Quantity)\\b", "$1$2% reduced $3 of Items found"],
    ["(^|\\s)\\+?(#|\\d+(?:\\.\\d+)?)% to (Rarity|Quantity) of ", "$1$2% increased $3 of "],
    ["(^|\\s)-(#|\\d+(?:\\.\\d+)?)% to (Rarity|Quantity) of ", "$1$2% reduced $3 of "],
    ["% (increased|reduced) Item (Rarity|Quantity)\\b", "% $1 $2 of Items found"],
    ["\\b(Enemy|Enemies|Ally|Allies|Corpse|Corpses|Targets) within (?:#|\\d+(?:\\.\\d+)?) metres?(?: of you)?\\b", "nearby $1"],
    ["\\bis within (?:#|\\d+(?:\\.\\d+)?) metres?(?: of you)?\\b", "is nearby"],
    ["\\b(Supported by Level (?:#|\\d+) [^,]+?) Support(?=,|$)", "$1"]
  ],
  "affixSides": {
    "p": { "word": "prefix", "label": "Prefix" },
    "s": { "word": "suffix", "label": "Suffix" }
  },
  "games": {
    "poe1": { "label": "PoE 1" },
    "poe2": { "label": "PoE 2" }
  },
  "realms": {
    "": { "label": "PoE 1 (PC)", "game": "poe1", "console": false },
    "poe2": { "label": "PoE 2", "game": "poe2", "console": false },
    "xbox": { "label": "PoE 1 (Xbox)", "game": "poe1", "console": true },
    "sony": { "label": "PoE 1 (PlayStation)", "game": "poe1", "console": true }
  },
  "foulbornPrefix": "Foulborn ",
  "permanentLeagues": {
    "poe1": {
      "Standard": {}, "Hardcore": {}, "Ruthless": {}, "Hardcore Ruthless": {},
      "Solo Self-Found": {}, "Hardcore SSF": {}, "SSF Standard": {}, "SSF Hardcore": {}
    },
    "poe2": {
      "Standard": { "menuNote": "new in 1.0" },
      "Hardcore": { "menuNote": "new in 1.0" },
      "Early Access": { "menuNote": "characters from before 1.0", "onTradeSite": false },
      "HC Early Access": { "menuNote": "characters from before 1.0", "onTradeSite": false }
    }
  }
};

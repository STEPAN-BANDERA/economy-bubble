"""The game's item classes, damage types, gear slots, permanent leagues and influences, read from public/definitionsdata.js (written once there; the pages read
the same file through public/definitions.js). Each list or map below is derived from it, so a class or slot is
added in one place.

    from definitions import WEAPON_CLASSES, ARMOUR_CLASSES, ...
"""
import json
import re
from pathlib import Path

from text_files import read_utf8

DEFINITIONS_FILE = Path(__file__).resolve().parent.parent / "public" / "definitionsdata.js"
EXPORT_START = "export default "


def read_definitions():
    """The object the script exports, which is written as strict JSON; anything else in it raises an error."""
    text = read_utf8(DEFINITIONS_FILE)
    start = text.index("\n" + EXPORT_START) + len("\n" + EXPORT_START)
    return json.loads(text[start:].rstrip().removesuffix(";"))


DEFINITIONS = read_definitions()
ITEM_CLASSES = DEFINITIONS["itemClasses"]
ITEM_CLASSES_POE2 = DEFINITIONS["itemClassesPoe2"]
SLOTS = DEFINITIONS["slots"]
DAMAGE_TYPE_DEFINITIONS = DEFINITIONS["damageTypes"]
DAMAGE_TYPE_GROUPS = DEFINITIONS["damageTypeGroups"]
# The leagues that never end, per game ("poe1", "poe2").
PERMANENT_LEAGUES = {game: set(leagues) for game, leagues in DEFINITIONS["permanentLeagues"].items()}


def classes_where(test):
    """The class names (in the file's order) whose definition passes the test."""
    names = []
    for name, definition in ITEM_CLASSES.items():
        if test(definition):
            names.append(name)
    return names


# Every class a base item of the gear can be (rings to two-handed maces; jewels and flasks aren't gear bases), in the
# order of poewiki's base item query.
BASE_ITEM_CLASSES = classes_where(lambda definition: definition["slot"] not in ("jewel", "flask"))
# Weapons and armour pieces: their damage and defence lines are local (the item's own numbers).
WEAPON_CLASSES = set(classes_where(lambda definition: definition["slot"] == "weapon"))
ARMOUR_CLASSES = set(classes_where(lambda definition: definition.get("armour", False)))
# A class -> the vocabulary's weapon tag (weapon rules of skills and supports): the weapons and the shield.
WEAPON_TAG_OF_CLASS = {name: definition["tag"] for name, definition in ITEM_CLASSES.items() if "tag" in definition}
# The two-handed sword, axe and mace classes -> the generator's two-handed weapon kinds.
TWO_HANDED_KIND_OF_CLASS = {name: definition["kind"] for name, definition in ITEM_CLASSES.items()
                            if definition.get("hands") == 2 and definition.get("kind") != definition.get("tag")}
# The classes an attack build's weapon is crafted on -> its weapon kind, and their Craft of Exile base ids.
ATTACK_BASE_KIND_OF_CLASS = {name: definition["kind"] for name, definition in ITEM_CLASSES.items()
                             if definition.get("attackBase")}
CRAFT_OF_EXILE_BASE_OF_CLASS = {name: definition["craftOfExileBase"] for name, definition in ITEM_CLASSES.items()
                                if "craftOfExileBase" in definition}
# The weapon kinds that take both hands.
TWO_HANDED_KINDS = {definition["kind"] for definition in ITEM_CLASSES.values() if definition.get("hands") == 2}
# poewiki's spelling of a class -> ours ("Two-Handed Sword" -> "Two Hand Sword").
CLASS_OF_WIKI_NAME = {definition["wikiName"]: name for name, definition in ITEM_CLASSES.items() if "wikiName" in definition}
# poe.ninja's inventory ids -> the slot's name in the Crafting tab's popular build targets.
TARGETS_LABEL_OF_NINJA_SLOT = {ninja: slot["targetsLabel"] for slot in SLOTS.values() if "targetsLabel" in slot
                               for ninja in slot["ninja"]}

# The five damage types in the game's order ("physical" .. "chaos"), and their words in item text ("Physical" ..).
DAMAGE_TYPES = list(DAMAGE_TYPE_DEFINITIONS)
# Path of Exile 2's charges and Infusions: {kind: {label, maximum, seconds, infusion}}.
CHARGE_KINDS_POE2 = DEFINITIONS["chargeKindsPoe2"]
DAMAGE_TYPE_LABELS = [definition["label"] for definition in DAMAGE_TYPE_DEFINITIONS.values()]
# The elements (fire, cold, lightning) and their words.
ELEMENTS = DAMAGE_TYPE_GROUPS["elemental"]
ELEMENT_LABELS = [DAMAGE_TYPE_DEFINITIONS[element]["label"] for element in ELEMENTS]
# Every damage type tag of the vocabulary: the types and the groups ("elemental", "nonChaos").
DAMAGE_TYPE_TAGS = set(DAMAGE_TYPES) | set(DAMAGE_TYPE_GROUPS)
# Regular expression alternations of the types, for patterns over stat ids and item text: "physical|fire|..." and
# "Physical|Fire|...".
DAMAGE_TYPE_PATTERN = "|".join(DAMAGE_TYPES)
DAMAGE_TYPE_LABEL_PATTERN = "|".join(DAMAGE_TYPE_LABELS)

# The six PoE 1 influences by id ("shaper" .. "warlord"), in the crafting engine's order, and the word the game shows.
INFLUENCES = list(DEFINITIONS["influences"])
INFLUENCE_LABELS = {influence: definition["label"] for influence, definition in DEFINITIONS["influences"].items()}

# Path of Exile 2's modifier families that need a rune in a socket (spawn tag -> label, rune, slot, modifierId), and the Bloodvials
# (id -> name, tag on the modifiers it can give).
RUNE_MODIFIERS_POE2 = DEFINITIONS["runeModifiersPoe2"]
BLOODVIALS_POE2 = DEFINITIONS["bloodvialsPoe2"]

# The same modifier in any of the game's wordings, in one ("+30% to Item Rarity" and "30% increased Rarity of Items found"):
# comparableWording in public/definitions.js, from the same list. re writes a group in a replacement as \\1, the list as $1.
MODIFIER_REWORDINGS = [(re.compile(pattern, re.IGNORECASE), re.sub(r"\$(\d)", r"\\\1", replacement))
                       for pattern, replacement in DEFINITIONS["modifierRewordings"]]


def comparable_wording(line):
    for pattern, replacement in MODIFIER_REWORDINGS:
        line = pattern.sub(replacement, line)
    return line

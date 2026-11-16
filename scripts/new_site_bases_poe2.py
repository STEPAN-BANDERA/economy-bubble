"""The PoE 2 base types from Craft of Exile's new site (craft_of_exile_new_site.py), for fetch_craft_data_poe2.py: the modifiers
each can have with their weights, its essences and its base items, in that script's row formats.

Beside what orbs, bones and essences give, the site has the modifiers an item only gets in a special way:
- a rune's family (Decay, Marksman, Chronomancy, Soul, Berserking, Destruction): with its rune in a socket ("Gloves: Can roll
  Decay modifiers") the item rolls them like any other modifier;
- Bloodforged modifiers: a Bloodvial marks a suffix, and the Reforging Bench turns it into one of them. All have the placeholder
  weight 1, so they count as equally likely.

A modifier's id is the game's, unless known_rows (the old site's rows) knows it on some base: then it keeps the old site's
number, because visitors' saved picks hold it.
"""
import re
from collections import defaultdict

from craft_of_exile_new_site import comparable_text, shown_text
from definitions import BLOODVIALS_POE2, RUNE_MODIFIERS_POE2

JEWELLERY, BODY, BOOTS, HELMETS, GLOVES, ONE_HANDED, TWO_HANDED, OFFHANDS, JEWELS = "1", "2", "3", "4", "5", "6", "7", "8", "9"
# {item group: (name, prefixes and suffixes a rare item can have)}
GROUPS = {
    JEWELLERY: ("Jewellery", 6), BODY: ("Body Armours", 6), BOOTS: ("Boots", 6), HELMETS: ("Helmets", 6), GLOVES: ("Gloves", 6),
    ONE_HANDED: ("One-Handed Weapons", 6), TWO_HANDED: ("Two-Handed Weapons", 6), OFFHANDS: ("Offhands", 6), JEWELS: ("Jewels", 4),
}
# {the new site's item class: (our base id, name, group)}. The ids are the old site's, and 1000 plus the class where it had none:
# never change one, the page saves it and definitionsdata.js names it (craftOfExileBase). Left out: flasks, charms, waystones,
# tablets and relics (the tab crafts gear and jewels), and the classes that only hold Golden items, which can't be crafted.
BASES = {
    1: (46, "Body Armour (DEX)", BODY), 2: (50, "Body Armour (DEX/INT)", BODY), 3: (47, "Body Armour (INT)", BODY),
    4: (45, "Body Armour (STR)", BODY), 5: (48, "Body Armour (STR/DEX)", BODY), 6: (1006, "Body Armour (STR/DEX/INT)", BODY),
    7: (49, "Body Armour (STR/INT)", BODY), 105: (246, "Grasping Mail", BODY),
    9: (40, "Boots (DEX)", BOOTS), 10: (44, "Boots (DEX/INT)", BOOTS), 11: (41, "Boots (INT)", BOOTS), 12: (39, "Boots (STR)", BOOTS),
    13: (42, "Boots (STR/DEX)", BOOTS), 14: (1014, "Boots (STR/DEX/INT)", BOOTS), 15: (43, "Boots (STR/INT)", BOOTS),
    17: (34, "Gloves (DEX)", GLOVES), 18: (38, "Gloves (DEX/INT)", GLOVES), 19: (35, "Gloves (INT)", GLOVES), 20: (33, "Gloves (STR)", GLOVES),
    21: (36, "Gloves (STR/DEX)", GLOVES), 22: (1022, "Gloves (STR/DEX/INT)", GLOVES), 23: (37, "Gloves (STR/INT)", GLOVES),
    25: (52, "Helmet (STR)", HELMETS), 26: (53, "Helmet (DEX)", HELMETS), 27: (54, "Helmet (INT)", HELMETS), 28: (55, "Helmet (STR/DEX)", HELMETS),
    29: (56, "Helmet (STR/INT)", HELMETS), 30: (57, "Helmet (DEX/INT)", HELMETS), 31: (1031, "Helmet (STR/DEX/INT)", HELMETS),
    33: (1, "Ring", JEWELLERY), 34: (2, "Amulet", JEWELLERY), 35: (3, "Belt", JEWELLERY),
    36: (4, "Quiver", OFFHANDS), 37: (5, "Shield (STR)", OFFHANDS), 38: (6, "Shield (DEX)", OFFHANDS), 39: (229, "Focus", OFFHANDS),
    40: (8, "Shield (STR/DEX)", OFFHANDS), 41: (9, "Shield (STR/INT)", OFFHANDS),
    43: (216, "Spear", ONE_HANDED), 44: (217, "Flail", ONE_HANDED), 45: (18, "Wand", ONE_HANDED), 46: (218, "Chaos Wand", ONE_HANDED),
    47: (219, "Physical Wand", ONE_HANDED), 48: (220, "Fire Wand", ONE_HANDED), 49: (221, "Lightning Wand", ONE_HANDED),
    50: (222, "Ice Wand", ONE_HANDED), 51: (12, "Dagger", ONE_HANDED), 52: (11, "Claw", ONE_HANDED), 53: (15, "One Hand Axe", ONE_HANDED),
    54: (13, "One Hand Sword", ONE_HANDED), 55: (16, "One Hand Mace", ONE_HANDED), 56: (17, "Sceptre", ONE_HANDED),
    57: (20, "Bow", TWO_HANDED), 58: (228, "Crossbow", TWO_HANDED), 103: (1103, "Trarthan Cannon", TWO_HANDED), 59: (21, "Staff", TWO_HANDED),
    60: (223, "Fire Staff", TWO_HANDED), 61: (224, "Ice Staff", TWO_HANDED), 62: (225, "Lightning Staff", TWO_HANDED),
    63: (227, "Physical Staff", TWO_HANDED), 64: (226, "Chaos Staff", TWO_HANDED), 65: (25, "Warstaff", TWO_HANDED),
    66: (24, "Two Hand Axe", TWO_HANDED), 67: (22, "Two Hand Sword", TWO_HANDED), 68: (23, "Two Hand Mace", TWO_HANDED),
    90: (244, "Talisman", TWO_HANDED), 107: (1107, "Trap", TWO_HANDED),
    71: (27, "Emerald", JEWELS), 72: (28, "Sapphire", JEWELS), 73: (26, "Ruby", JEWELS), 74: (1074, "Diamond", JEWELS),
    76: (1076, "Time-Lost Emerald", JEWELS), 77: (1077, "Time-Lost Sapphire", JEWELS), 78: (1078, "Time-Lost Ruby", JEWELS),
    79: (1079, "Time-Lost Diamond", JEWELS),
}
# Listed among those classes' items, but nothing to craft on: an event reward, a skill's weapon and a unique's base.
NOT_CRAFTABLE = {"Golden Mantle", "Energy Blade", "Timeless Jewel"}

# The site's essence types that swap a random mod of a rare item for theirs. The others make a magic item rare.
REPLACING_ESSENCES = {"Perfect", "Corrupted", "Alloy"}
SIDE_OF_TYPE = {1: "p", 2: "s"}
# What the site calls the source of a modifier (its groups' "influence"): the ordinary ones, and the Well of Souls'.
ORDINARY, DESECRATED = 6, 1000
# Weight 1 stands for "can roll, but how often isn't known".
PLACEHOLDER_WEIGHT = 1
# Jewels have nothing else, on either site: every tier of theirs counts as equally likely, with this weight (the old site's).
JEWEL_WEIGHT = 100
BLOODFORGED_ID = "Conquerors"
FIXED_NUMBER = re.compile(r"\d+(?:\.\d+)?")
# The site's text of this one is only "Legacy of #". The PoE 2 Wiki's Forgemark page explains it: one of Mageblood's Mage's
# Legacy modifiers.
TEXTS_IN_OUR_WORDS = {"ConquerorsBeltMagebloodLegacy1": "Grants a random Mage's Legacy modifier"}
# Tags that say no more than another tag beside them.
TAGS_LEFT_OUT = {"elemental_damage", "physical_damage", "resource", "block", "unveiled_mod"}


def number_text(value):
    return f"({value[0]}-{value[1]})" if isinstance(value, list) else str(value)


def with_numbers(text, values):
    """The text with its numbers in place of the #s."""
    for value in values:
        text = text.replace("#", number_text(value), 1)
    return text


def fixed_number_as_value(text, values):
    """("starts # second later", [1]) for "starts 1 second later": the lowest tier of such a mod has its number in the text."""
    if values:
        return text, values
    return FIXED_NUMBER.sub("#", text), [int(found) if found.isdigit() else float(found) for found in FIXED_NUMBER.findall(text)]


def size_and_sign(text, value):
    """("-#% to all Resistances", [15, 25]) for a range below zero: the page reads a value's size, not its sign. A range from
    below zero to above it stays in the text."""
    if not isinstance(value, list) or value[0] >= 0:
        return text, value
    if value[1] > 0:
        if "% reduced" in text:
            text, value = text.replace("% reduced", "% increased"), [-value[1], -value[0]]
        return text.replace("#", f"({value[0]} to {value[1]})", 1), None
    return text.replace("+#", "#", 1).replace("#", "-#", 1), sorted(abs(end) for end in value)


class NewSiteBases:
    """known_rows: [(base id, row), ...], every row of the old site's bases, for the ids."""

    def __init__(self, new_site, known_rows):
        self.site = new_site
        self.modifiers = new_site.modifiers
        self.class_weights = new_site.data["classmods"]
        self.rolled_somewhere = {number for weights in self.class_weights.values() for number in weights}
        self.essence_kind_of_class = {str(entry["id"]): str(entry["class"]) for entry in new_site.data["classes"]["entries"]}
        items = {item["id"]: item for item in new_site.data["items"]["entries"]}
        self.essence_names = {essence["id"]: shown_text(new_site.texts[items[essence["item"]]["label"]])
                              for essence in new_site.data["essences"]["entries"]}
        types = new_site.data["essences"]["types"]
        # {essence: "replace" or "upgrade"}
        self.essence_kinds = {self.essence_names[essence["id"]]: "replace" if types[essence["type"]]["id"] in REPLACING_ESSENCES else "upgrade"
                              for essence in new_site.data["essences"]["entries"]}
        self.known_rows = defaultdict(list)
        for base_id, row in known_rows:
            _, text, side, source, groups, _, _, _ = row
            self.known_rows[(comparable_text(text), side, tuple(sorted(groups)), source)].append((base_id, row))

    def base_items(self, item_class):
        """{name: {"level", "implicits"}}; of several items with one name (Runeforged ones) the first."""
        found = {}
        for item in self.site.data["items"]["entries"]:
            if item["class"] != item_class:
                continue
            name = shown_text(self.site.texts[item["label"]])
            if name not in NOT_CRAFTABLE and name not in found:
                found[name] = {"level": item["drop"], "implicits": self.implicit_lines(item)}
        return found

    def implicit_lines(self, item):
        lines = []
        for number in item["implicits"]:
            for text, values in self.site.modifier_lines(self.modifiers[str(number)]):
                lines.append(with_numbers(text, values))
        return lines

    # ---------- modifiers ----------
    def rows(self, item_class, is_jewel):
        """Every modifier orbs, bones, runes and Bloodvials can give this class."""
        tiers_of = {}
        for number, weight in self.class_weights[str(item_class)].items():
            modifier = self.modifiers[number]
            source = self.source_of(modifier, weight, is_jewel) if self.is_affix(modifier) else None
            if source is not None:
                counted = JEWEL_WEIGHT if is_jewel and source == "base" else weight
                self.collect(tiers_of, modifier, source, counted)
        return self.rows_of(tiers_of, item_class)

    def is_affix(self, modifier):
        group = self.site.groups[modifier["group"]]
        return group["type"] in SIDE_OF_TYPE and all(stat["label"] is not None for stat in modifier["stats"])

    def source_of(self, modifier, weight, is_jewel):
        """base, desecrated, a rune's family or bloodforged; None for what none of these give here."""
        if weight <= 0:
            return None
        for family, definition in RUNE_MODIFIERS_POE2.items():
            if modifier["key"].startswith(definition["modifierId"]):
                return family
        if modifier["key"].startswith(BLOODFORGED_ID):
            return "bloodforged" if self.is_of_a_bloodvial(modifier) else None
        influence = self.site.groups[modifier["group"]]["influence"]
        if influence == ORDINARY and (weight > PLACEHOLDER_WEIGHT or is_jewel):
            return "base"
        if influence == DESECRATED:
            return "desecrated"
        return None

    def is_of_a_bloodvial(self, modifier):
        vial_tags = {vial["tag"] for vial in BLOODVIALS_POE2.values()}
        return any(self.site.tags[tag] in vial_tags for tag in self.site.groups[modifier["group"]]["tags"])

    def text_and_values(self, modifier, source):
        if modifier["key"] in TEXTS_IN_OUR_WORDS:
            return TEXTS_IN_OUR_WORDS[modifier["key"]], []
        texts, all_values = [], []
        for text, values in self.site.modifier_lines(modifier):
            if source == "bloodforged":
                text, values = self.bloodforged_line(text, values)
            elif source in RUNE_MODIFIERS_POE2:
                text, values = fixed_number_as_value(text, values)
            texts.append(text)
            all_values += values
        return ", ".join(texts), all_values

    def bloodforged_line(self, text, values):
        """These have one tier each, so a fixed number stays in the text."""
        ranges = []
        for value in values:
            if not isinstance(value, list):
                text = text.replace("#", str(value), 1)
                continue
            text, size = size_and_sign(text, value)
            if size is not None:
                ranges.append(size)
        return text, ranges

    def collect(self, tiers_of, modifier, source, weight):
        """Adds the modifier as a tier of its row, the lowest level first."""
        group = self.site.groups[modifier["group"]]
        text, values = self.text_and_values(modifier, source)
        families = tuple(sorted(self.site.families[family] for family in group["families"]))
        tiers = tiers_of.setdefault(self.row_key(modifier, text, source) + (SIDE_OF_TYPE[group["type"]], families, source), [])
        tiers.append({"level": modifier["minlvl"], "weight": weight, "values": values, "text": text, "modifier": modifier})
        tiers.sort(key=lambda tier: tier["level"])

    def row_key(self, modifier, text, source):
        """What the tiers of one row share, beside side, groups and source: their text; for a rune's, whose texts can change
        from one tier to the next (second, seconds), the id without its number. Desecrated and Bloodforged modifiers have one
        tier each, and two lords can have the same one."""
        if source in RUNE_MODIFIERS_POE2:
            return (modifier["key"].rstrip("_0123456789"),)
        if source in ("desecrated", "bloodforged"):
            return (modifier["key"],)
        return (comparable_text(text),)

    def rows_of(self, tiers_of, item_class):
        rows = []
        taken = set()
        for (_, side, families, source), tiers in tiers_of.items():
            first = tiers[0]["modifier"]
            tier_rows = [[tier["level"], tier["weight"], tier["values"]] for tier in tiers]
            text = tiers[-1]["text"]
            row_id = self.known_id((comparable_text(text), side, families, source), tier_rows, taken, BASES[item_class][0]) or first["key"]
            taken.add(row_id)
            tags = [self.site.tags[tag] for tag in self.site.groups[first["group"]]["tags"]]
            rows.append([row_id, text, side, source, list(families) or [first["key"]],
                         [tag for tag in tags if tag not in TAGS_LEFT_OUT], tier_rows, {}])
        return rows

    def known_id(self, key, tier_rows, taken, base_id):
        """The old site has some mods twice (local and global, one- and two-handed): the one it has on this base, else the one
        sharing most tiers."""
        ours = [(level, values) for level, _, values in tier_rows]
        best, best_likeness = None, (False, -1)
        for known_base_id, row in self.known_rows.get(key, []):
            shared = sum(1 for level, _, values in row[6] if (level, values) in ours)
            likeness = (known_base_id == str(base_id), shared)
            if likeness > best_likeness and row[0] not in taken:
                best, best_likeness = row[0], likeness
        return best

    # ---------- essences ----------
    def lists_essences_for(self, item_class):
        return self.essence_kind_of_class[str(item_class)] in self.site.data["essences"]["classmods"]

    def essences(self, item_class, rows):
        """({essence: [[mod id, tier], ...]}, rows for the mods only an essence or alloy adds). More than one option means a
        random one. rows: the class's own, from rows()."""
        numbers_of = self.essence_modifiers(item_class)
        tiers_of = {}
        for numbers in numbers_of.values():
            for number in numbers:
                rolls_here = self.class_weights[str(item_class)].get(number, 0) > PLACEHOLDER_WEIGHT
                if not rolls_here and all(tier["modifier"]["id"] != int(number) for tiers in tiers_of.values() for tier in tiers):
                    self.collect(tiers_of, self.modifiers[number], "essence", 0)
        essence_rows = self.rows_of(tiers_of, item_class)
        options_of = {}
        for name, numbers in numbers_of.items():
            options_of[name] = [self.place_of(self.modifiers[number], rows, essence_rows) for number in numbers]
        return options_of, essence_rows

    def place_of(self, modifier, rows, essence_rows):
        """[mod id, tier] of the row that has this modifier: an ordinary one, else one only an essence adds."""
        group = self.site.groups[modifier["group"]]
        families = sorted(self.site.families[family] for family in group["families"])
        for source, candidates in (("base", rows), ("essence", essence_rows)):
            text, _ = self.text_and_values(modifier, source)
            for row in candidates:
                if row[3] != source or row[1].lower() != text.lower() or row[2] != SIDE_OF_TYPE[group["type"]] or row[4] not in (families, [modifier["key"]]):
                    continue
                for index, (level, _, values) in enumerate(row[6]):
                    if level == modifier["minlvl"] and values == self.text_and_values(modifier, source)[1]:
                        return [row[0], index]
        raise RuntimeError(f"no row has the essence's modifier {modifier['key']}")

    def essence_modifiers(self, item_class):
        """{essence: [modifier number, ...]}. The site lists every variant of an essence's modifier (each attribute, each kind
        of defence): of several only what this class rolls counts, or what no class rolls (only an essence or alloy adds
        those). An essence of which nothing is left is left out: what it does here isn't known."""
        rolled = self.class_weights[str(item_class)]
        listed = self.site.data["essences"]
        found = defaultdict(list)
        for modifiers in (listed["classmods"].get(self.essence_kind_of_class[str(item_class)], {}), listed["basemods"].get(str(item_class), {})):
            for number, essence_id in modifiers.items():
                name = self.essence_names[essence_id]
                if self.is_affix(self.modifiers[number]) and number not in found[name]:
                    found[name].append(number)
        result = {}
        for name, numbers in found.items():
            possible = [number for number in numbers if rolled.get(number, 0) > PLACEHOLDER_WEIGHT or number not in self.rolled_somewhere]
            if len(numbers) == 1:
                possible = numbers
            if possible:
                result[name] = possible
        return result

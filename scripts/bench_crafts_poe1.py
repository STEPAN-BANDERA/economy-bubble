"""The crafting bench's prices and 3.30's partial locks, from Craft of Exile's new site, for fetch_craft_data.py.

The old site, where the rest of the PoE 1 data comes from, still has the bench of before 3.30 (read 2026-12-31): 2 Divine Orbs for
"Prefixes cannot be changed" (4 and more now), Orbs of Chance (Orbs of Alteration now), Exalted crafts at 1 to 3 (4 now), no
price at all for some crafts, and no "1 Prefix Modifier cannot be changed". The new site agrees with GGG's patch notes on each.
"""
from collections import defaultdict

from craft_of_exile_new_site import comparable_text, shown_text

# {the old site's base id: the new site's item class}. (Flasks aren't here: the planner has no bench crafts for them.)
CLASS_OF_BASE = {
    "1": 94, "2": 97, "3": 98, "58": 95, "211": 96,                                            # jewellery
    "45": 4, "46": 1, "47": 3, "48": 5, "49": 7, "50": 2, "51": 148,                           # body armours
    "39": 11, "40": 8, "41": 10, "42": 12, "43": 14, "44": 9, "201": 15,                       # boots
    "33": 30, "34": 27, "35": 29, "36": 31, "37": 33, "38": 28, "202": 34,                     # gloves
    "52": 69, "53": 70, "54": 71, "55": 72, "56": 73, "57": 74, "203": 76,                     # helmets
    "4": 113, "5": 114, "6": 115, "7": 116, "8": 118, "9": 119, "10": 120, "212": 117,         # quivers, shields
    "11": 126, "12": 124, "13": 128, "14": 129, "15": 127, "16": 130, "17": 131, "18": 122, "19": 125, "67": 123,  # one-handed
    "20": 141, "21": 142, "22": 145, "23": 146, "24": 144, "25": 143,                          # two-handed
}
SIDE_OF_TYPE = {1: "p", 2: "s"}
# {start of the modifier's id: (its flag in public/craft.js, how many modifiers it holds)}. (The ids end in A, B or C: one craft each
# for weapons, armour and jewellery.)
PARTIAL_LOCKS = {
    "StrMasterItemGenerationCannotChangeOnePrefixes": ("nchg_pre1", 1),
    "StrMasterItemGenerationCannotChangeTwoPrefixes": ("nchg_pre2", 2),
    "DexMasterItemGenerationCannotChangeOneSuffixes": ("nchg_suf1", 1),
    "DexMasterItemGenerationCannotChangeTwoSuffixes": ("nchg_suf2", 2),
}


def sizes(values):
    """A tier's numbers without their signs and order: the sites write "-15" and "15 reduced", and a mod's lines, differently."""
    found = []
    for value in values:
        if isinstance(value, list):
            found += [abs(end) for end in value]
        else:
            found += [abs(value), abs(value)]
    return tuple(sorted(found))


def words_of(text):
    """The text for comparing: without signs and commas, "# to #" as one number, and in any order of its lines."""
    text = comparable_text(text).replace("# to #", "#").replace("+", "").replace("-#", "#").replace(",", " ")
    return tuple(sorted(text.split()))


class BenchCrafts:
    """new_site: NewSite("poe1")."""

    def __init__(self, new_site):
        self.site = new_site
        items = new_site.data["items"]["entries"]
        self.item_names = {str(item["id"]): shown_text(new_site.texts[item["label"]]) for item in items if item["label"] is not None}
        self.families = {family["id"]: family["key"] for family in new_site.data["families"]["entries"]}
        self.crafts_of_class = defaultdict(list)
        for craft in new_site.data["methods"]["bench"]["crafts"]:
            for item_class in set(CLASS_OF_BASE.values()):
                # (Without a modifier: colouring sockets, rerolling, ...)
                if craft["mod"] is not None and str(craft["mod"]) in new_site.data["classmods"][str(item_class)]:
                    self.crafts_of_class[item_class].append(craft)

    def modifier_of(self, craft):
        return self.site.modifiers[str(craft["mod"])]

    def price_of(self, craft):
        return {self.item_names[item]: amount for item, amount in craft["costs"].items()}

    def price_key(self, craft):
        """What tells the craft's tier apart on its item class: side, text and numbers."""
        modifier = self.modifier_of(craft)
        lines = self.site.modifier_lines(modifier)
        triggers = any("trigger" in text.lower() for text, _ in lines)
        texts, values = [], []
        for text, line_values in lines:
            # ("Trigger Level 10 ... on Kill" comes with a line "Grants Level 10 ...", which the item doesn't show.)
            if triggers and text.startswith("Grants Level"):
                continue
            texts.append(text)
            values += line_values
        side = SIDE_OF_TYPE[self.site.groups[modifier["group"]]["type"]]
        return side, words_of(", ".join(texts)), sizes(values)

    def reprice(self, base_id, rows):
        """Gives the base's bench rows the new site's price for each tier. Returns the tiers it has none for: they keep the
        old price."""
        prices = {self.price_key(craft): self.price_of(craft) for craft in self.crafts_of_class[CLASS_OF_BASE[base_id]]}
        unknown = []
        for row in rows:
            _, text, side, source, _, _, tiers, extra = row
            if source != "bench":
                continue
            old_prices = extra.get("cost") or []
            new_prices = []
            for index, (_, _, values) in enumerate(tiers):
                price = prices.get((side, words_of(text), sizes(values)))
                if price is None:
                    unknown.append(text)
                    price = old_prices[index] if index < len(old_prices) else {}
                new_prices.append(price)
            extra["cost"] = new_prices
        return unknown

    def partial_locks(self, base_id):
        """Rows for "1 (or 2) Prefix (or Suffix) Modifiers cannot be changed"."""
        rows = []
        for craft in self.crafts_of_class[CLASS_OF_BASE[base_id]]:
            modifier = self.modifier_of(craft)
            for start, (flag, count) in PARTIAL_LOCKS.items():
                if not modifier["key"].startswith(start):
                    continue
                group = self.site.groups[modifier["group"]]
                text = self.site.modifier_lines(modifier)[0][0].replace("#", str(count))
                families = [self.families[family] for family in group["families"]]
                rows.append([flag, text, SIDE_OF_TYPE[group["type"]], "bench", families, [], [[modifier["minlvl"], 0, []]],
                             {"meta": flag, "cost": [self.price_of(craft)]}])
        return rows

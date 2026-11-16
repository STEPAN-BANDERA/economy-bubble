"""Craft of Exile's new site (beta.craftofexile.com), for both games: its data files and how to read their texts, items, prices and
patch. new_site_bases_poe2.py turns its PoE 2 item classes into base types; bench_crafts_poe1.py reads PoE 1's crafting bench.

The site loads its data as "variable = {...};" files whose paths carry the game version, so the paths are read from its page.
"""
import re

from craft_of_exile_files import cached_file, parse_site_file

NEW_SITE = "https://beta.craftofexile.com/"
DATA, TEXTS, PRICES = "data", "localization/english", "prices"
# "Current POE2 patch data : 1.0.1.1 (Conquerors of Wraeclast)"; the page says the same of PoE 1.
LEAGUE = r"{game}\s*(?:</span>)?\s*patch data\s*:\s*<span[^>]*>[^<]*</span>\s*<span[^>]*>\(([^)<]+)\)"
# "[Attack|Attacks]" in its texts is a link: the game's word for the thing, then the words shown.
LINK = re.compile(r"\[(?:[^\]|]*\|)?([^\]]*)\]")


def shown_text(text):
    return LINK.sub(r"\1", text).replace("\\n", " ").strip()


def comparable_text(text):
    return shown_text(text).lower()


class NewSite:
    """game: "poe1" or "poe2"."""

    def __init__(self, game):
        self.game = game
        self.page_address = f"{NEW_SITE}?game={game}"
        self.page = cached_file(self.page_address, f"{game}_new_page.html")
        self.data = self.file(DATA, "data")
        self.texts = self.file(TEXTS, "texts")
        self.modifiers = {str(modifier["id"]): modifier for modifier in self.data["mods"]["entries"]}
        self.groups = {group["id"]: group for group in self.data["modgroups"]["entries"]}
        self.families = {family["id"]: family["key"] for family in self.data["families"]["entries"]}
        self.tags = {tag["id"]: tag["key"] for tag in self.data["tags"]["entries"]}

    def file(self, name, cache_name):
        found = re.search(rf'src="(json/{self.game}/[^"]*/{re.escape(name)}\.json[^"]*)"', self.page)
        if found is None:
            raise RuntimeError(f"Craft of Exile's new site no longer names its file {name}.json: look at {self.page_address}")
        return parse_site_file(cached_file(NEW_SITE + found.group(1), f"{self.game}_new_{cache_name}.json"))

    def league(self):
        """The league its data is for; None when the page no longer says."""
        found = re.search(LEAGUE.format(game=self.game.upper()), self.page)
        return found.group(1) if found else None

    def modifier_lines(self, modifier):
        """[(text, [value, ...]), ...]: a line with two numbers ("Adds # to #") is listed once for each, one after the other.
        A value is a range as a pair [low, high] or a fixed number alone."""
        lines = []
        for stat in modifier["stats"]:
            text = shown_text(self.texts[stat["label"]])
            if not lines or lines[-1][0] != text:
                lines.append((text, []))
            if stat["values"] and stat["range"]:  # (False: a line without a number)
                low, high = stat["range"]
                lines[-1][1].append(low if low == high else [low, high])
        return lines

    def prices_in_exalted(self):
        """{item: price} of its softcore league snapshot (poe.ninja's prices, one Divine Orb as 1), in Exalted Orbs."""
        names = {item["key"]: shown_text(self.texts[item["label"]]) for item in self.data["items"]["entries"] if item["label"] is not None}
        listed = self.file(PRICES, "prices")["leagueSoftcore"]
        prices = {names[key]: value for key, value in listed.items() if key in names and value}
        exalted = prices.get("Exalted Orb")
        if not exalted:
            return {}
        return {name: value / exalted for name, value in prices.items()}

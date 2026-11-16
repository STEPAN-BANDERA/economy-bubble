#!/usr/bin/env python3
"""Build public/data/craft/poe2/: the PoE 2 modifier data the Crafting (PoE 2) tab runs on.

    python3 scripts/fetch_craft_data_poe2.py

Source: Craft of Exile's new site (craft_of_exile_new_site.py, new_site_bases_poe2.py). Its old site's files, which the
PoE 1 build also reads (fetch_craft_data.py), only fill what the new one lacks: the ids visitors' saved picks hold, the essences
of a class the new one lists none for (Tower Shields), and some fallback prices. The rows have the PoE 1 format, so
public/craft.js's prepareBase reads both games.

Output:
- craft/poe2/index.json      base groups, base types, base items (implicits, level), the base items whose
                             implicits change the affix limits, fallback prices in Exalted Orbs
- craft/poe2/base-<id>.json  mods: [id, text, affix, source, groups, tags, tiers, extra], source one of
                             base (rolled by orbs), desecrated (only the Well of Souls offers them),
                             essence (only an essence or alloy adds them), a rune's family (decay, marksman, ...:
                             rolled by orbs with its rune in a socket) and bloodforged (only a Bloodvial)
                             essences: what each essence and alloy does on this base type
"""
import json
import time

from craft_of_exile_files import fetch_site_file
from craft_of_exile_new_site import NewSite
from fetch_craft_data import OUT as CRAFT_OUT, ROOT, experimented_info, jload, num
from new_site_bases_poe2 import (
    BASES, BODY, BOOTS, GLOVES, GROUPS, HELMETS, JEWELLERY, JEWELS, OFFHANDS, ONE_HANDED, TWO_HANDED, NewSiteBases,
)
from text_files import use_utf8_console, write_utf8

OUT = CRAFT_OUT / "poe2"
OLD_FILES = {
    "data": "json/poe2/main/poec_data.json",
    "prices": "json/poe2/prices/poec_prices.json",
}
# The old files' codes.
OLD_SOURCES = {"1": "base", "10": "desecrated", "13": "essence"}
OLD_AFFIX = {"prefix": "p", "suffix": "s"}
OLD_PRICE_GROUPS = ("currency", "essences", "omens", "catalysts", "abyss", "runes")

QUIVER = 4
# The bone that desecrates each item (poe2db.tw/us/Desecrated_Modifiers): Jawbones weapons and quivers,
# Ribs armour, Collarbones amulets, rings and belts, the Preserved Cranium jewels.
BONE_OF_GROUP = {JEWELLERY: "Collarbone", BODY: "Rib", BOOTS: "Rib", HELMETS: "Rib", GLOVES: "Rib", OFFHANDS: "Rib",
                 ONE_HANDED: "Jawbone", TWO_HANDED: "Jawbone", JEWELS: "Cranium"}
# Omens of the Sovereign, Liege and Blackblooded work on weapons and jewellery only (same page).
LORD_OMEN_GROUPS = {JEWELLERY, ONE_HANDED, TWO_HANDED}
# The mark Essence of the Abyss leaves is replaced by the next desecration: not a mod to aim for.
ABYSS_ESSENCE = "Essence of the Abyss"
# Adds its mod already fractured (1.0.0 patch notes).
FRACTURING_ESSENCE = "Essence of the Breach"


# ---------- what the old site's files still fill ----------
def fetch_old(key):
    return fetch_site_file(OLD_FILES[key], f"poe2_{key}.json")


class OldSite:
    def __init__(self):
        self.data = fetch_old("data")
        self.mods = {mod["id_modifier"]: mod for mod in self.data["modifiers"]["seq"]}

    def rows(self, base_id):
        """Every prefix and suffix of a base type. (Without tags: only the ids and what tells the mods apart are used.)"""
        rows = []
        for mod_id in self.data["basemods"].get(base_id, []):
            mod = self.mods.get(mod_id)
            tiers = self.data["tiers"].get(mod_id, {}).get(base_id)
            if not mod or not tiers or mod["id_mgroup"] not in OLD_SOURCES or mod["affix"] not in OLD_AFFIX:
                continue
            tier_rows = [[int(tier["ilvl"]), num(tier["weighting"]), jload(tier["nvalues"], [])] for tier in tiers]
            tier_rows.sort(key=lambda row: row[0])
            groups = jload(mod["modgroups"], None) or [mod["modgroup"] or f"mod-{mod_id}"]
            rows.append([int(mod_id), mod["name_modifier"], OLD_AFFIX[mod["affix"]], OLD_SOURCES[mod["id_mgroup"]], groups, [], tier_rows, {}])
        return rows

    def all_rows(self):
        return [(base_id, row) for base_id in self.data["basemods"] for row in self.rows(base_id)]

    def essences(self, base_id, rows):
        """Like NewSiteBases.essences: ({essence: [[mod id, tier], ...]}, rows for the mods only an essence adds)."""
        essence_rows = {row[0]: row for row in self.rows(base_id) if row[3] == "essence"}
        rows_by_id = {**essence_rows, **{row[0]: row for row in rows}}
        found = {}
        used = set()
        for essence in self.data["essences"]["seq"]:
            entries = (jload(essence["tiers"], {}) or {}).get(base_id)
            # (Each entry of the list is one mod the essence adds; every essence adds exactly one.)
            if not entries or len(entries) != 1:
                continue
            options = []
            for option in entries[0]:
                row = rows_by_id.get(int(option["mod"]))
                levels = [tier[0] for tier in row[6]] if row else []
                if int(option["ilvl"]) in levels:
                    options.append([row[0], levels.index(int(option["ilvl"]))])
            # With an option missing from the data the odds would be wrong, so the essence is left out.
            if len(options) == len(entries[0]):
                found[essence["name_essence"]] = options
                used.update(mod_id for mod_id, _ in options)
        return found, [row for mod_id, row in essence_rows.items() if mod_id in used]

    def prices_in_exalted(self):
        """Its price snapshot (poe.ninja, in Chaos) in Exalted Orbs."""
        league = next(iter((fetch_old("prices").get("data") or {}).values()), {})
        exalted = (league.get("currency") or {}).get("Exalted Orb")
        if not exalted:
            return {}
        found = {}
        for group in OLD_PRICE_GROUPS:
            for name, value in (league.get(group) or {}).items():
                if value:
                    found[name] = value / exalted
        return found


def fallback_prices(new_site, old_site):
    """The new site's snapshot in Exalted Orbs, the unit PoE 2 trades in, and the old site's for what that one lacks."""
    prices = {}
    for site in (old_site, new_site):
        try:
            prices.update(site.prices_in_exalted())
        except Exception as error:  # prices are only a fallback
            print("prices:", error)
    return {name: float(f"{price:.4g}") for name, price in sorted(prices.items())}


# ---------- the files ----------
def essence_entries(options_of, kinds):
    """[{name, kind, options: [[mod id, tier], ...], fractures?}]: more than one option means a random one."""
    entries = []
    for name, options in options_of.items():
        entry = {"name": name, "kind": kinds[name], "options": options}
        if name == FRACTURING_ESSENCE:
            entry["fractures"] = True
        entries.append(entry)
    return entries


def base_file(item_class, bases, old_site):
    """The content of a base's file."""
    base_id, _, group = BASES[item_class]
    rows = bases.rows(item_class, group == JEWELS)
    if bases.lists_essences_for(item_class):
        options_of, essence_rows = bases.essences(item_class, rows)
    else:
        options_of, essence_rows = old_site.essences(str(base_id), rows)
    options_of.pop(ABYSS_ESSENCE, None)
    placed = {mod_id for options in options_of.values() for mod_id, _ in options}
    rows += [row for row in essence_rows if row[0] in placed]
    return {"id": base_id, "mods": rows, "essences": essence_entries(options_of, bases.essence_kinds)}


def index_entry(item_class, number_of_mods):
    base_id, name, group = BASES[item_class]
    return {
        "name": name, "group": int(group), "mods": number_of_mods,
        "bone": "Jawbone" if base_id == QUIVER else BONE_OF_GROUP[group],
        "lordOmens": group in LORD_OMEN_GROUPS,
        # Nobody has their real weights: the page says so above the plans.
        "equalWeights": group == JEWELS,
    }


def main():
    new_site = NewSite("poe2")
    old_site = OldSite()
    bases = NewSiteBases(new_site, old_site.all_rows())
    # (All built before the old files go, so that a site that doesn't answer or changed leaves them as they were.)
    files = {item_class: base_file(item_class, bases, old_site) for item_class in BASES}
    prices = fallback_prices(new_site, old_site)

    base_items = {}
    limits_changed = {}
    for item_class, (base_id, _, _) in BASES.items():
        for name, item in bases.base_items(item_class).items():
            base_items[name] = {"base": base_id, **item}
            changes = experimented_info(item["implicits"])
            if changes:
                limits_changed[name] = changes

    index = {
        "source": "Craft of Exile's new site (beta.craftofexile.com)",
        "built": time.strftime("%Y-%m-%d"),
        "dataLeague": new_site.league(),
        "groups": {group: {"name": name, "maxAffix": affixes} for group, (name, affixes) in GROUPS.items()},
        "bases": {str(BASES[item_class][0]): index_entry(item_class, len(file["mods"])) for item_class, file in files.items()},
        "bitems": {name: item["base"] for name, item in sorted(base_items.items())},
        "baseItems": dict(sorted(base_items.items())),
        # Base items whose implicits change the affix limits (Dusk Ring: one more prefix, one fewer suffix),
        # in the shape public/craft.js's forBaseItem reads.
        "experimented": dict(sorted(limits_changed.items())),
        "fallbackPrices": prices,
    }

    OUT.mkdir(parents=True, exist_ok=True)
    for old in OUT.glob("base-*.json"):
        old.unlink()
    for file in files.values():
        write_utf8(OUT / f"base-{file['id']}.json", json.dumps(file, separators=(",", ":")))
    write_utf8(OUT / "index.json", json.dumps(index, separators=(",", ":")))
    size = sum(path.stat().st_size for path in OUT.glob("*.json"))
    print(f"PoE 2 craft data ({index['dataLeague']}): {len(files)} base types, {len(base_items)} base items, "
          f"{len(limits_changed)} with other affix limits, {size / 1e6:.1f} MB in {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    use_utf8_console()
    main()

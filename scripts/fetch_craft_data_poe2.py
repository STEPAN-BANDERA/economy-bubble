#!/usr/bin/env python3
"""Build public/data/craft/poe2/: the PoE 2 modifier data the Crafting (PoE 2) tab runs on.

    python3 scripts/fetch_craft_data_poe2.py

Source: Craft of Exile's public PoE 2 data files (craftofexile.com/json/poe2/...), the same site the
PoE 1 build reads (fetch_craft_data.py, whose helpers this uses). The rows have the PoE 1 format, so
public/craft.js's prepareBase reads both games.

Output:
- craft/poe2/index.json      base groups, base types, base items (implicits, level), the base items whose
                             implicits change the affix limits, fallback prices in Exalted Orbs
- craft/poe2/base-<id>.json  mods: [id, text, affix, source, groups, tags, tiers, extra], source one of
                             base (rolled by orbs), desecrated (only the Well of Souls offers them) and
                             essence (only an essence or alloy adds them);
                             essences: what each essence and alloy does on this base type

Left out: flasks, charms, waystones and tablets (the tab crafts gear and jewels).
"""
import json
import time

from fetch_craft_data import OUT as CRAFT_OUT, ROOT, experimented_info, fetch_site_file, jload, num
from text_files import use_utf8_console, write_utf8

OUT = CRAFT_OUT / "poe2"
FILES = {
    "data": "json/poe2/main/poec_data.json",
    "common": "json/poe2/poec_common.json",
    "prices": "json/poe2/prices/poec_prices.json",
}

SOURCES = {"1": "base", "10": "desecrated", "13": "essence"}
AFFIX = {"prefix": "p", "suffix": "s"}
JEWELLERY, BODY, BOOTS, HELMETS, GLOVES, ONE_HANDED, TWO_HANDED, OFFHANDS, JEWELS = "1", "2", "3", "4", "5", "6", "7", "8", "9"
GROUPS = {JEWELLERY, BODY, BOOTS, HELMETS, GLOVES, ONE_HANDED, TWO_HANDED, OFFHANDS, JEWELS}
QUIVER = "4"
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
PRICE_GROUPS = ("currency", "essences", "omens", "catalysts", "abyss")
# Craft of Exile's PoE 2 file gives every tier on these weapon bases the placeholder weight 1 (checked
# 2026-12-22), so a Chaos Orb would count each tier as equally likely. Their prefixes and suffixes borrow the
# weights of the mace of the same hand: One Hand Mace (16) for one-handers, Two Hand Mace (23) for two-handers.
# A mod the mace can't roll borrows from another base (see borrowed_tier_weights).
ONE_HAND_MACE, TWO_HAND_MACE = "16", "23"
WEIGHTS_BORROWED_FROM = {
    "11": ONE_HAND_MACE,  # Claw
    "12": ONE_HAND_MACE,  # Dagger
    "13": ONE_HAND_MACE,  # One Hand Sword
    "15": ONE_HAND_MACE,  # One Hand Axe
    "217": ONE_HAND_MACE,  # Flail
    "22": TWO_HAND_MACE,  # Two Hand Sword
    "24": TWO_HAND_MACE,  # Two Hand Axe
}
PLACEHOLDER_WEIGHT = 1


def fetch(key):
    return fetch_site_file(FILES[key], f"poe2_{key}.json")


def essence_kind(name):
    """'upgrade': Lesser, normal and Greater essences make a magic item rare. 'replace': Perfect and corrupted
    essences and alloys swap a random mod of a rare item. (Item texts on poe2db.tw/us/Essence.)"""
    if name.endswith("Alloy") or name.startswith("Perfect "):
        return "replace"
    corrupted = ("Essence of Hysteria", "Essence of Delirium", "Essence of Horror", "Essence of Insanity",
                 ABYSS_ESSENCE, FRACTURING_ESSENCE)
    if name in corrupted:
        return "replace"
    return "upgrade"


def has_real_weights(tier_list):
    return any(num(tier["weighting"]) > PLACEHOLDER_WEIGHT for tier in tier_list)


def weights_by_level(tier_list):
    return {int(tier["ilvl"]): num(tier["weighting"]) for tier in tier_list}


def donor_order(data, base_id, bases_by_id):
    """The bases to borrow weights from, best first: the mace of the same hand, then the other weapons, then
    everything else (an attribute or a resistance is weighted the same on jewellery as on weapons)."""
    mace = WEIGHTS_BORROWED_FROM[base_id]
    weapons, others = [], []
    for other_id, other in bases_by_id.items():
        if other_id == mace or other_id in WEIGHTS_BORROWED_FROM or other.get("is_legacy") == "1":
            continue
        if other["id_bgroup"] in (ONE_HANDED, TWO_HANDED):
            weapons.append(other_id)
        else:
            others.append(other_id)
    return [mace] + sorted(weapons, key=int) + sorted(others, key=int)


def borrowed_tier_weights(data, mod_id, own_tiers, donors):
    """(donor base id, {item level: weight}) from the first donor that weights every tier this base can roll,
    or (None, None)."""
    wanted_levels = [int(tier["ilvl"]) for tier in own_tiers if num(tier["weighting"]) > 0]
    for donor in donors:
        donor_tiers = data["tiers"].get(mod_id, {}).get(donor)
        if not donor_tiers or not has_real_weights(donor_tiers):
            continue
        donor_weights = weights_by_level(donor_tiers)
        if all(donor_weights.get(level, 0) > PLACEHOLDER_WEIGHT for level in wanted_levels):
            return donor, donor_weights
    return None, None


def base_mod_rows(data, base_id, mods, tags, borrowing=None):
    """Every prefix and suffix of a base type, in the PoE 1 files' row format.
    borrowing: for a base in WEIGHTS_BORROWED_FROM, {"donors": [...], "from": {}, "unknown": []}; the base mods'
    weights are taken from the donors, and it records where each came from."""
    rows = []
    for mod_id in data["basemods"].get(base_id, []):
        mod = mods.get(mod_id)
        if not mod or mod["id_mgroup"] not in SOURCES or mod["affix"] not in AFFIX:
            continue
        source = SOURCES[mod["id_mgroup"]]
        tiers = data["tiers"].get(mod_id, {}).get(base_id)
        if not tiers:
            continue
        tier_rows = [[int(t["ilvl"]), num(t["weighting"]), jload(t["nvalues"], [])] for t in tiers]
        tier_rows.sort(key=lambda row: row[0])
        # Desecrated mods keep their placeholder weight everywhere (the Well of Souls handles it); essence
        # mods are placed, not rolled.
        if borrowing is not None and source == "base" and not has_real_weights(tiers):
            borrow_weights(data, mod_id, mod, tiers, tier_rows, borrowing)
        # Orbs and bones roll by weight; an essence places its mod.
        if source != "essence" and not any(row[1] for row in tier_rows):
            continue
        if "Mark of the Abyssal Lord" in mod["name_modifier"]:
            continue
        mod_tags = [tags[t] for t in (mod["mtypes"] or "").strip("|").split("|") if t in tags]
        groups = jload(mod["modgroups"], None) or [mod["modgroup"] or f"mod-{mod_id}"]
        rows.append([int(mod_id), mod["name_modifier"], AFFIX[mod["affix"]], source, groups, mod_tags, tier_rows, {}])
    return rows


def borrow_weights(data, mod_id, mod, own_tiers, tier_rows, borrowing):
    """Puts a donor's weights into tier_rows (weight 0 stays 0), or records the mod as unknown."""
    donor, donor_weights = borrowed_tier_weights(data, mod_id, own_tiers, borrowing["donors"])
    if donor is None:
        borrowing["unknown"].append(mod["name_modifier"])
        return
    for row in tier_rows:
        if row[1] > 0:
            row[1] = donor_weights[row[0]]
    borrowing["from"][donor] = borrowing["from"].get(donor, 0) + 1


def borrowed_weights_note(borrowing, bases_by_id):
    """{"from": {base name: number of mods}, "unknown": [mod texts left at the placeholder weight]}, for the page."""
    counts = {bases_by_id[donor]["name_base"]: number for donor, number in borrowing["from"].items()}
    return {"from": counts, "unknown": sorted(borrowing["unknown"])}


def essences_on_base(data, base_id, rows):
    """[{name, kind, options: [[mod id, tier], ...], fractures?}]: more than one option means a random one."""
    rows_by_id = {str(row[0]): row for row in rows}
    found = []
    for essence in data["essences"]["seq"]:
        name = essence["name_essence"]
        entries = (jload(essence["tiers"], {}) or {}).get(base_id)
        if not entries or name == ABYSS_ESSENCE:
            continue
        # (Each entry of the list is one mod the essence adds; every essence adds exactly one.)
        if len(entries) != 1:
            print(f"skipped {name} on base {base_id}: adds {len(entries)} mods")
            continue
        options = []
        for option in entries[0]:
            row = rows_by_id.get(option["mod"])
            if row is None:
                continue
            levels = [tier[0] for tier in row[6]]
            if int(option["ilvl"]) in levels:
                options.append([row[0], levels.index(int(option["ilvl"]))])
        # With an option missing from the data the odds would be wrong, so the essence is left out.
        if len(options) != len(entries[0]):
            continue
        item = {"name": name, "kind": essence_kind(name), "options": options}
        if name == FRACTURING_ESSENCE:
            item["fractures"] = True
        found.append(item)
    return found


def implicit_lines(base_item):
    lines = []
    for line in jload(base_item.get("implicits"), []) or []:
        if isinstance(line, str):
            lines.extend(line.split("SEP"))
    return lines


def fallback_prices(prices):
    """Craft of Exile's price snapshot (poe.ninja, in Chaos) in Exalted Orbs, the unit PoE 2 trades in."""
    league = next(iter((prices.get("data") or {}).values()), {})
    exalted = (league.get("currency") or {}).get("Exalted Orb")
    if not exalted:
        return {}
    found = {}
    for group in PRICE_GROUPS:
        for name, value in (league.get(group) or {}).items():
            if value:
                found[name] = float(f"{value / exalted:.4g}")
    return dict(sorted(found.items()))


def main():
    data = fetch("data")
    common = fetch("common")
    try:
        prices = fetch("prices")
    except Exception as error:  # prices are only a fallback
        print("prices:", error)
        prices = {}

    mods = {m["id_modifier"]: m for m in data["modifiers"]["seq"]}
    tags = {t["id_mtype"]: t["poedb_id"] for t in data["mtypes"]["seq"]}
    groups = {g["id_bgroup"]: g for g in data["bgroups"]["seq"] if g["id_bgroup"] in GROUPS}

    OUT.mkdir(parents=True, exist_ok=True)
    for old in OUT.glob("base-*.json"):
        old.unlink()

    bases_by_id = {base["id_base"]: base for base in data["bases"]["seq"]}
    bases = {}
    for base in data["bases"]["seq"]:
        base_id, group = base["id_base"], base["id_bgroup"]
        if group not in groups or base.get("is_legacy") == "1":
            continue
        borrowing = None
        if base_id in WEIGHTS_BORROWED_FROM:
            borrowing = {"donors": donor_order(data, base_id, bases_by_id), "from": {}, "unknown": []}
        rows = base_mod_rows(data, base_id, mods, tags, borrowing)
        if not any(row[3] == "base" for row in rows):
            continue
        essences = essences_on_base(data, base_id, rows)
        # An essence-only mod no essence adds here (its essence was left out above) can't be made.
        placed = {option[0] for essence in essences for option in essence["options"]}
        rows = [row for row in rows if row[3] != "essence" or row[0] in placed]
        write_utf8(OUT / f"base-{base_id}.json",
                   json.dumps({"id": int(base_id), "mods": rows, "essences": essences}, separators=(",", ":")))
        bases[base_id] = {
            "name": base["name_base"], "group": int(group), "mods": len(rows),
            "bone": "Jawbone" if base_id == QUIVER else BONE_OF_GROUP[group],
            "lordOmens": group in LORD_OMEN_GROUPS,
        }
        if borrowing is not None:
            bases[base_id]["borrowedWeights"] = borrowed_weights_note(borrowing, bases_by_id)
            print(f"{base['name_base']}: weights borrowed {bases[base_id]['borrowedWeights']}")

    base_items = {}
    limits_changed = {}
    for item in data["bitems"]["seq"]:
        if item["id_base"] not in bases or item.get("is_legacy") == "1":
            continue
        implicits = implicit_lines(item)
        base_items[item["name_bitem"]] = {"base": int(item["id_base"]), "level": int(item["drop_level"] or 0), "implicits": implicits}
        changes = experimented_info(implicits)
        if changes:
            limits_changed[item["name_bitem"]] = changes

    index = {
        "source": "Craft of Exile (craftofexile.com) PoE 2 data files",
        "built": time.strftime("%Y-%m-%d"),
        "dataLeague": (common.get("leagues") or [{}])[0].get("name"),
        "groups": {g: {"name": v["name_bgroup"], "maxAffix": int(v["max_affix"])} for g, v in groups.items()},
        "bases": bases,
        "bitems": {name: item["base"] for name, item in sorted(base_items.items())},
        "baseItems": dict(sorted(base_items.items())),
        # Base items whose implicits change the affix limits (Dusk Ring: one more prefix, one fewer suffix),
        # in the shape public/craft.js's forBaseItem reads.
        "experimented": dict(sorted(limits_changed.items())),
        "fallbackPrices": fallback_prices(prices),
    }
    write_utf8(OUT / "index.json", json.dumps(index, separators=(",", ":")))
    size = sum(p.stat().st_size for p in OUT.glob("*.json"))
    print(f"PoE 2 craft data ({index['dataLeague']}): {len(bases)} base types, {len(base_items)} base items, "
          f"{len(limits_changed)} with other affix limits, {size / 1e6:.1f} MB in {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    use_utf8_console()
    main()

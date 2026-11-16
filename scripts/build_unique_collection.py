#!/usr/bin/env python3
"""Build public/data/uniques-poe1.json and uniques-poe2.json: every unique item of the game's unique stash tab, in the
tab's own categories, for the Unique collection tab.

    python3 scripts/build_unique_collection.py [poe1] [poe2]

- The categories and their items: GGG's game files (UniqueStashTypes, UniqueStashLayout), read with pathofexile-dat.
  An item is listed when the game shows its empty place in a challenge league, so old league rewards and alternate art
  are left out. The list must be as long as the game's own count for each category, or the script stops.
- Base types: the official trade site's item list. "noTrade" marks a unique it doesn't know.
- Pictures: PoE 1's from the art path in the game files (web.poecdn.com serves it as a PNG). It doesn't for PoE 2, and
  a PoE 1 flask's file is a sheet of three layers (glass, shadow, liquid), so those are the web.poecdn.com addresses in
  poe.ninja's unique lists, matched by art path, then by name. An item without one has no "icon", and the page shows its first letter.

An item's "id" is its picture's id in the game files, not its name: names get corrected, and the visitors' marks are
kept by id. Ids must therefore stay as they are (see item_ids).
"""
import base64
import json
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

from game_files import export_tables
from text_files import use_utf8_console, write_utf8

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "public" / "data"
USER_AGENT = "build-data-fetcher/1.0 (Python urllib)"
TABLES = [
    {"name": "UniqueStashTypes", "columns": ["Id", "Name", "Order", "ChallengeLeagueCount", "IsDisabled"]},
    {"name": "UniqueStashLayout", "columns": ["WordsKey", "ItemVisualIdentityKey", "UniqueStashTypesKey",
                                              "ShowIfEmptyChallengeLeague", "RenamedVersion"]},
    {"name": "Words", "columns": ["Text2"]},
    {"name": "ItemVisualIdentity", "columns": ["Id", "DDSFile"]},
]
TRADE_ITEMS_URL = {
    "poe1": "https://www.pathofexile.com/api/trade/data/items",
    "poe2": "https://www.pathofexile.com/api/trade2/data/items",
}
TRADE_LEAGUES_URL = {
    "poe1": "https://www.pathofexile.com/api/trade/data/leagues",
    "poe2": "https://www.pathofexile.com/api/trade2/data/leagues",
}
POE1_IMAGE_URL = "https://web.poecdn.com/image/{path}.png"
NINJA_URL = "https://poe.ninja/{game}/api/economy/stash/current/item/overview?"
NINJA_TYPES = {
    "poe1": ["UniqueFlask"],
    "poe2": ["UniqueWeapons", "UniqueArmours", "UniqueAccessories", "UniqueFlasks", "UniqueCharms", "UniqueJewels"],
}
# The PoE 1 category whose pictures come from poe.ninja too.
LAYERED_ART_CATEGORY = "Flask"
SIGNED_IMAGE = "/gen/image/"
SECONDS_BETWEEN_REQUESTS = 1
# PoE 2's upgraded copies of a base ("Runemastered Steel Plate"); the unique drops on the plain one.
UPGRADED_BASE_PREFIXES = ("Runemastered ", "Runeforged ")


def fetch_json(url):
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=60) as response:
        return json.load(response)


# ---------- the game files ----------
def art_path(dds_file):
    """'Art/2DItems/Rings/Ring1Unique.dds' -> 'Art/2DItems/Rings/Ring1Unique'."""
    return dds_file.rsplit(".", 1)[0]


def item_ids(rows):
    """Each row's id: its picture's id without the underscores GGG pads some with. Two uniques can share a picture:
    the first in the table, which only grows at its end, has the plain id, and a later one adds its name."""
    used = set()
    for row in rows:
        item_id = row["visual"].rstrip("_")
        if item_id in used:
            item_id = f"{item_id}:{row['name']}"
        if item_id in used:
            raise SystemExit(f"two uniques would both be {item_id}")
        used.add(item_id)
        row["id"] = item_id


def stash_rows(tables):
    """The places the game shows. A row with RenamedVersion is another state of an item already listed."""
    rows = []
    for row in tables["UniqueStashLayout"]:
        category = tables["UniqueStashTypes"][row["UniqueStashTypesKey"]]
        if not row["ShowIfEmptyChallengeLeague"] or row["RenamedVersion"] is not None or category["IsDisabled"]:
            continue
        visual = tables["ItemVisualIdentity"][row["ItemVisualIdentityKey"]]
        rows.append({
            "category": category["Id"],
            "name": tables["Words"][row["WordsKey"]]["Text2"],
            "visual": visual["Id"],
            "art": art_path(visual["DDSFile"]),
        })
    item_ids(rows)
    return rows


# ---------- base types ----------
def trade_bases(game):
    """{unique name: its base types} on the trade site."""
    bases = {}
    for group in fetch_json(TRADE_ITEMS_URL[game])["result"]:
        for entry in group["entries"]:
            if entry.get("name"):
                bases.setdefault(entry["name"], set()).add(entry["type"])
    return bases


def only_base(types):
    """The one base a unique drops on, or None when the trade site has several (an old base beside the current)."""
    plain = [base for base in types if not base.startswith(UPGRADED_BASE_PREFIXES)]
    if len(plain) == 1:
        return plain[0]
    return None


# ---------- pictures from poe.ninja ----------
def art_of_signed_image(url):
    """The art path inside a signed web.poecdn.com address, whose first part is base64 of [_, _, {"f": path}]."""
    if SIGNED_IMAGE not in url:
        return None
    encoded = url.split(SIGNED_IMAGE)[1].split("/")[0]
    padded = encoded + "=" * (-len(encoded) % 4)
    return "Art/" + json.loads(base64.urlsafe_b64decode(padded))[2]["f"]


def ninja_pictures(game):
    """({art path: line}, {name: line}) of poe.ninja's uniques, in the current challenge league."""
    league = fetch_json(TRADE_LEAGUES_URL[game])["result"][0]["id"]
    by_art = {}
    by_name = {}
    for item_type in NINJA_TYPES[game]:
        lines = fetch_json(NINJA_URL.format(game=game) + urllib.parse.urlencode({"league": league, "type": item_type}))["lines"]
        if not lines:
            raise SystemExit(f"poe.ninja lists no {item_type} in {league}; try again later")
        for line in lines:
            art = art_of_signed_image(line["icon"])
            if art is not None:
                by_art.setdefault(art, line)
                by_name.setdefault(line["name"], line)
        time.sleep(SECONDS_BETWEEN_REQUESTS)
    return by_art, by_name


# ---------- the file ----------
def item_entry(row, game, bases, by_art, by_name):
    entry = {"id": row["id"], "name": row["name"]}
    same_art = by_art.get(row["art"])
    base = only_base(bases.get(row["name"], ()))
    if base is None and same_art is not None and same_art["name"] == row["name"]:
        base = same_art["baseType"]
    if base is not None:
        entry["base"] = base
    if game == "poe1" and row["category"] != LAYERED_ART_CATEGORY:
        entry["icon"] = POE1_IMAGE_URL.format(path=urllib.request.quote(row["art"]))
    else:
        line = same_art or by_name.get(row["name"])
        if line is not None:
            entry["icon"] = line["icon"]
    if row["name"] not in bases:
        entry["noTrade"] = True
    return entry


def alphabetical_place(item):
    """As the game sorts: capitals don't matter, so "Crown of the Victor" comes before "Crown of Thorns"."""
    return item["name"].casefold(), item["id"]


def categories_of(tables, rows, game):
    bases = trade_bases(game)
    by_art, by_name = ninja_pictures(game)
    categories = []
    for category in sorted(tables["UniqueStashTypes"], key=lambda row: row["Order"]):
        items = [item_entry(row, game, bases, by_art, by_name) for row in rows if row["category"] == category["Id"]]
        if not items:
            continue
        if len(items) != category["ChallengeLeagueCount"]:
            raise SystemExit(f"{game} {category['Name']}: {len(items)} items, but the game counts "
                             f"{category['ChallengeLeagueCount']}: the tables must have changed")
        items.sort(key=alphabetical_place)
        categories.append({"id": category["Id"], "name": category["Name"], "items": items})
    return categories


def file_text(patch, categories):
    """One item per line, so a patch's changes read well in a diff."""
    parts = []
    for category in categories:
        lines = ",\n".join("   " + json.dumps(item, ensure_ascii=False) for item in category["items"])
        parts.append(f'  {{"id": {json.dumps(category["id"])}, "name": {json.dumps(category["name"])}, "items": [\n{lines}\n  ]}}')
    return f'{{\n "patch": {json.dumps(patch)},\n "categories": [\n' + ",\n".join(parts) + "\n ]\n}\n"


def build(game):
    patch, tables = export_tables(f"{game}-unique-collection", TABLES, game)
    categories = categories_of(tables, stash_rows(tables), game)
    if not categories:
        raise SystemExit(f"{game}: the game files gave no uniques: the tables must have changed")
    text = file_text(patch, categories)
    json.loads(text)
    output = DATA / f"uniques-{game}.json"
    write_utf8(output, text)
    items = [item for category in categories for item in category["items"]]
    without_picture = [item["name"] for item in items if "icon" not in item]
    print(f"{game} patch {patch}: {len(items)} uniques in {len(categories)} categories -> {output.relative_to(ROOT)}")
    if without_picture:
        print(f"  no picture for {len(without_picture)}: {', '.join(without_picture)}")


def main():
    for game in sys.argv[1:] or ["poe1", "poe2"]:
        build(game)


if __name__ == "__main__":
    use_utf8_console()
    main()

#!/usr/bin/env python3
"""Build public/data/items-<game>.json: everything the frontend needs to turn
the Currency Exchange API's raw "Metadata/Items/..." ids into readable rows.

    python3 scripts/fetch_exchange_items.py [poe1] [poe2]

Per item: name, exchange category/sub-category, gold fee (CurrencyExchange.
GoldPurchaseFee -- the gold you pay per unit *received*; when the unnamed
column 6 is set the fee is inverted, "1 gold per N units", e.g. Rogue's
Marker = 1/1000 as poedb shows it), whether it is
enabled in challenge/standard leagues, and an icon URL.

Sources:
- Game files (via the pathofexile-dat CLI): the
  CurrencyExchange, CurrencyExchangeCategories and BaseItemTypes tables.
- Icons, in this order:
  1. the official trade site's static data (name -> web.poecdn.com image), matched by item name;
  2. PoE1 only: the item's art path in the game files (BaseItemTypes -> ItemVisualIdentity.DDSFile),
     served by GGG's image server at web.poecdn.com/image/<path>.png. That older address needs no
     signature, but it only has PoE1 art (PoE2 paths answer 404), and each one is checked before use.
     Divination cards get the one card icon they all share in game;
  3. PoE2 only: poe.ninja's exchange overview, which has an image for most items (on assets.poe.ninja,
     so visitors' browsers load those from poe.ninja).
  Items none of these cover get no icon.
"""
import json
import os
import re
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

from definitions import PERMANENT_LEAGUES
from text_files import read_utf8, use_utf8_console, write_utf8

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / ".cache" / "dat"
CDN_FIX = ROOT / "scripts" / "dat_preload.mjs"
UA = "faustus-ledger/0.1 (currency exchange viewer)"

GAMES = {
    "poe1": {"patch_server": ("patch.pathofexile.com", 12995),
             "static": "https://www.pathofexile.com/api/trade/data/static"},
    "poe2": {"patch_server": ("patch.pathofexile2.com", 13060),
             "static": "https://www.pathofexile.com/api/trade2/data/static"},
}
TABLES = [
    {"name": "CurrencyExchange", "columns": ["Item", "Category", "SubCategory", "EnabledInStandardLeague",
                                             "EnabledInChallengeLeague", "GoldPurchaseFee", "Unk6", "Unk7"]},
    {"name": "CurrencyExchangeCategories", "columns": ["Id", "Name"]},
    {"name": "BaseItemTypes", "columns": ["Id", "Name", "ItemVisualIdentity"]},
    {"name": "ItemVisualIdentity", "columns": ["Id", "DDSFile"]},
]
# GGG's image server: the unsigned address for an art file from the game files (PoE1 only).
GAME_FILE_IMAGE = "https://web.poecdn.com/image/{path}.png"
# poe.ninja's PoE2 exchange overview, one list per type. The types are the ones its economy pages use;
# a type it doesn't know answers with an empty list, so a renamed one only loses its icons.
NINJA_EXCHANGE = "https://poe.ninja/poe2/api/economy/exchange/current/overview?league={league}&type={type}"
NINJA_POE2_TYPES = [
    "Currency", "Fragments", "Abyss", "UncutGems", "LineageSupportGems", "Essences", "SoulCores", "Idols", "Runes",
    "Ritual", "Expedition", "Delirium", "Breach", "Forgemarks", "Verisium",
]
NINJA_INDEX = "https://poe.ninja/poe2/api/data/index-state"
# A pause between poe.ninja requests, so the rebuild doesn't hit it with a burst.
NINJA_PAUSE_SECONDS = 0.5


def dat_cli_path():
    # npm puts a shell script in node_modules/.bin on Linux and macOS, but on Windows that file can't be
    # started directly (WinError 193); npm writes a pathofexile-dat.cmd wrapper next to it for Windows.
    bin_directory = ROOT / "node_modules" / ".bin"
    if sys.platform == "win32":
        return bin_directory / "pathofexile-dat.cmd"
    return bin_directory / "pathofexile-dat"


# The major version PoE2's patch server reported ("0" or "1"), before current_patch() swapped it for "4".
POE2_REAL_MAJOR = ["0"]


def current_patch(game):
    host, port = GAMES[game]["patch_server"]
    with socket.create_connection((host, port), timeout=15) as s:
        s.sendall(bytes([1, 7]))
        data = s.recv(1024)
    start = data.find("https".encode("utf-16-le"))
    text = data[start:].decode("utf-16-le", errors="ignore") if start >= 0 else ""
    m = re.search(r"https://[^/]+/([\d.]+)/", text)
    if not m:
        raise RuntimeError(f"Couldn't read a patch version from {host}:{port}")
    # PoE2 reports its own version ("0.x" in early access, "1.x" since 1.0), but pathofexile-dat only
    # treats "4.x" as PoE2. We hand it "4.x", and dat_preload.mjs puts the real major version back
    # when the CDN answers 404 (it reads that version from POE2_REAL_MAJOR, set in export()).
    version = m.group(1)
    if game == "poe2" and not version.startswith("4."):
        major, rest = version.split(".", 1)
        POE2_REAL_MAJOR[0] = major
        return "4." + rest
    return version


def export(game, patch):
    work = CACHE / game
    work.mkdir(parents=True, exist_ok=True)
    write_utf8(work / "config.json", json.dumps({"patch": patch, "translations": ["English"], "tables": TABLES}, indent=1))
    env = {**os.environ, "NODE_OPTIONS": f"--import {CDN_FIX.as_uri()}", "POE2_REAL_MAJOR": POE2_REAL_MAJOR[0]}
    cli = dat_cli_path()
    if not cli.exists():
        raise RuntimeError(f"{cli} is missing; run npm install first")
    subprocess.run([str(cli)], cwd=work, check=True, env=env)
    out = work / "tables" / "English"
    return {t["name"]: json.loads(read_utf8(out / f"{t['name']}.json")) for t in TABLES}


def trade_icons(game):
    req = urllib.request.Request(GAMES[game]["static"], headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=30) as r:
        data = json.load(r)["result"]
    icons = {}
    for group in data:
        for e in group.get("entries", []):
            if e.get("image") and e.get("text"):
                img = e["image"]
                icons.setdefault(e["text"], img if img.startswith("http") else "https://web.poecdn.com" + img)
    return icons


def game_file_icon_path(row, bases, visuals):
    """The art path for an item ("Art/2DItems/Currency/Ancestors/NavaliCoin"), or None."""
    visual_index = bases[row["Item"]].get("ItemVisualIdentity")
    if visual_index is None:
        return None
    dds_file = visuals[visual_index].get("DDSFile")
    if not dds_file or not dds_file.endswith(".dds"):
        return None
    return dds_file[: -len(".dds")]


def image_exists(url):
    request = urllib.request.Request(url, method="HEAD", headers={"User-Agent": UA})
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            return response.status == 200
    except urllib.error.URLError:
        return False


def game_file_icons(missing_paths):
    """Icons from GGG's image server for items the trade site has none for: {name: url}. Each address
    is checked, since an art file the server doesn't have would show as a broken image. Items sharing
    one art file (every divination card) are checked once."""
    checked = {}
    icons = {}
    for name, path in missing_paths.items():
        url = GAME_FILE_IMAGE.format(path=path)
        if url not in checked:
            checked[url] = image_exists(url)
        if checked[url]:
            icons[name] = url
    return icons


def current_ninja_league():
    """poe.ninja's current PoE2 challenge league: the first economy league that isn't a permanent one."""
    request = urllib.request.Request(NINJA_INDEX, headers={"User-Agent": UA})
    with urllib.request.urlopen(request, timeout=30) as response:
        leagues = json.load(response).get("economyLeagues", [])
    for league in leagues:
        if league.get("name") not in PERMANENT_LEAGUES["poe2"] and not league.get("isPrivate"):
            return league["name"]
    return None


def ninja_icons(wanted_names):
    """Images from poe.ninja's PoE2 exchange overview for the names asked for: {name: url}."""
    league = current_ninja_league()
    if league is None:
        return {}
    icons = {}
    for item_type in NINJA_POE2_TYPES:
        url = NINJA_EXCHANGE.format(league=urllib.parse.quote(league), type=item_type)
        request = urllib.request.Request(url, headers={"User-Agent": UA})
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                listed = json.load(response).get("items", [])
        except urllib.error.URLError as error:
            print(f"  poe.ninja {item_type}: {error}")
            continue
        for item in listed:
            name = item.get("name")
            image = item.get("image")
            if name in wanted_names and image:
                if image.startswith("/"):
                    image = "https://web.poecdn.com" + image
                icons.setdefault(name, image)
        time.sleep(NINJA_PAUSE_SECONDS)
    return icons


def keep_retired_items(items, previous_file, patch):
    """Adds to `items` the entries of the previous list that this patch no longer has, marked with the patch that
    retired them, and gives back an icon the trade site stopped listing. Past leagues' exchange hours still name
    those items: 3.30 removed every scarab, and without their names a replay of 3.29 priced its scarabs as free.
    Returns how many retired items were kept."""
    if not previous_file.exists():
        return 0
    previous = json.loads(read_utf8(previous_file)).get("items", {})
    retired_count = 0
    for item_id, entry in previous.items():
        if item_id in items:
            if not items[item_id].get("icon") and entry.get("icon"):
                items[item_id]["icon"] = entry["icon"]
            continue
        kept = dict(entry)
        if "retiredIn" not in kept:
            kept["retiredIn"] = patch
        items[item_id] = kept
        retired_count += 1
    return retired_count


def fallback_icons_for(game, exchange_rows, bases, visuals, trade_icon_by_name):
    """Icons for the exchange items the trade site has none for, from the game files (PoE1) or
    poe.ninja (PoE2): {name: url}."""
    missing_paths = {}
    for row in exchange_rows:
        if row["Item"] is None:
            continue
        name = bases[row["Item"]]["Name"]
        if name in trade_icon_by_name:
            continue
        missing_paths[name] = game_file_icon_path(row, bases, visuals)
    if not missing_paths:
        return {}
    if game == "poe1":
        with_paths = {name: path for name, path in missing_paths.items() if path}
        found = game_file_icons(with_paths)
        print(f"  game files: icons for {len(found)} of {len(missing_paths)} items the trade site has none for")
        return found
    found = ninja_icons(set(missing_paths))
    print(f"  poe.ninja: icons for {len(found)} of {len(missing_paths)} items the trade site has none for")
    return found


def fill_retired_icons(items, bases, visuals):
    """Retired items (kept for past leagues) that never had an icon get their game-file art, when the
    item is still in the game files: they aren't exchange rows, so fallback_icons_for doesn't see them."""
    row_by_id = {}
    for index, base in enumerate(bases):
        row_by_id[base["Id"]] = {"Item": index}
    missing_paths = {}
    for item_id, entry in items.items():
        if entry.get("icon") or item_id not in row_by_id:
            continue
        path = game_file_icon_path(row_by_id[item_id], bases, visuals)
        if path:
            missing_paths[entry["name"]] = path
    found = game_file_icons(missing_paths)
    for entry in items.values():
        if not entry.get("icon") and entry["name"] in found:
            entry["icon"] = found[entry["name"]]
    if missing_paths:
        print(f"  game files: icons for {len(found)} of {len(missing_paths)} retired items without one")


def build(game):
    patch = current_patch(game)
    t = export(game, patch)
    bases, cats = t["BaseItemTypes"], t["CurrencyExchangeCategories"]
    visuals = t["ItemVisualIdentity"]
    icons = trade_icons(game)
    fallback_icons = fallback_icons_for(game, t["CurrencyExchange"], bases, visuals, icons)
    items, no_icon = {}, []
    for row in t["CurrencyExchange"]:
        if row["Item"] is None:
            continue
        base = bases[row["Item"]]
        cat = cats[row["Category"]]["Name"] if row["Category"] is not None else None
        sub = cats[row["SubCategory"]]["Name"] if row["SubCategory"] is not None else None
        icon = icons.get(base["Name"]) or fallback_icons.get(base["Name"])
        if not icon:
            no_icon.append(base["Name"])
        items[base["Id"]] = {
            "name": base["Name"], "cat": cat, "sub": sub, "fee": 1 / row["GoldPurchaseFee"] if row["Unk6"] else row["GoldPurchaseFee"],
            "league": bool(row["EnabledInChallengeLeague"]), "std": bool(row["EnabledInStandardLeague"]),
            "icon": icon,
        }
    out = ROOT / "public" / "data" / f"items-{game}.json"
    retired = keep_retired_items(items, out, patch)
    if retired:
        print(f"  kept {retired} items no longer on the exchange, for replays of past leagues")
    if game == "poe1":
        fill_retired_icons(items, bases, visuals)
    out.parent.mkdir(parents=True, exist_ok=True)
    write_utf8(out, json.dumps({"patch": patch, "items": items}, separators=(",", ":"), ensure_ascii=False))
    print(f"[{game}] patch {patch}: {len(items)} exchange items, {len(no_icon)} without icon -> {out.relative_to(ROOT)}")
    if no_icon:
        print("  no icon:", ", ".join(sorted(no_icon)[:30]), "..." if len(no_icon) > 30 else "")


if __name__ == "__main__":
    use_utf8_console()
    for g in sys.argv[1:] or ("poe1", "poe2"):
        build(g)

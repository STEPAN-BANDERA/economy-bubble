#!/usr/bin/env python3
"""Build what the Field battles tab needs to read a screenshot: each troop's portrait as a small colour grid, and
the shapes of the game's digits (scripts/screenshot_shapes.py); and each troop's portrait as a small picture for its card.

    python3 scripts/build_army_portraits.py

Writes public/data/army-portraits-poe2.json and public/img/troops/<troop id>.webp. The game's cards show a portrait and a number, no name, so
public/armyscreenshot.js compares a card with these grids. Sources: the unit list of vaal.tools (the page
scripts/build_army_troops.py reads) for the portraits, and the game's typeface for the digits. For
the reader a portrait is kept as 20 x 26 averaged colours; the pictures are for the page (public/fieldbattles.js). Needs Pillow (python3 -m pip install pillow). About 80 small requests,
one at a time.

The Catapult is included although it isn't a troop, so that a siege engine's card is recognised and left out.
"""
import io
import json
import re
from pathlib import Path

from PIL import Image

from build_army_troops import CARD_PATTERN, SOURCE_PAGE, first_match, read_page, troop_id
from screenshot_shapes import FONT_ADDRESS, as_text, blank_glyph, download, game_font, glyph, glyph_data
from text_files import read_utf8, use_utf8_console, write_utf8

ROOT = Path(__file__).resolve().parent.parent
TROOPS_FILE = ROOT / "public" / "data" / "army-poe2.json"
OUTPUT = ROOT / "public" / "data" / "army-portraits-poe2.json"
SITE = "https://vaal.tools"
PORTRAIT_PATTERN = re.compile(r'<header[^>]*><img src="(/images/[^"]+)"')
CATAPULT_ID = "catapult"
PICTURES = ROOT / "public" / "img" / "troops"
# Twice the size the page draws them at (.battle-portrait in public/style.css), for sharp screens.
PICTURE_SIZE = (88, 114)
PICTURE_QUALITY = 82

PORTRAIT_COLUMNS = 20
PORTRAIT_ROWS = 26

# The game separates thousands as the player's system does: "1,417" or "1 417". Its space falls between three and four
# cells of this grid, so both are kept, the narrower as " " and the wider as a non-breaking space.
SPACES = {" ": 3, "\u00a0": 4}
CHARACTERS = "0123456789,"


def portrait_addresses(page):
    """Troop id -> its portrait's address; a veteran shares the regular troop's id ending, so only regulars match."""
    addresses = {}
    for card in CARD_PATTERN.findall(page):
        match = PORTRAIT_PATTERN.search(card)
        if match is not None:
            addresses[troop_id(first_match(r"<h3[^>]*>(.*?)</h3>", card))] = SITE + match.group(1)
    return addresses


def read_portrait(address):
    return Image.open(io.BytesIO(download(address))).convert("RGB")


def portrait_grid(portrait):
    return as_text(portrait.resize((PORTRAIT_COLUMNS, PORTRAIT_ROWS), Image.Resampling.BOX))


def write_picture(identifier, portrait):
    picture = portrait.resize(PICTURE_SIZE, Image.Resampling.LANCZOS)
    picture.save(PICTURES / f"{identifier}.webp", quality=PICTURE_QUALITY, method=6)


def main():
    addresses = portrait_addresses(read_page([]))
    wanted = [troop["id"] for troop in json.loads(read_utf8(TROOPS_FILE))["troops"]] + [CATAPULT_ID]
    missing = [identifier for identifier in wanted if identifier not in addresses]
    if missing:
        raise SystemExit("no portrait for " + ", ".join(missing) + f" on {SOURCE_PAGE}: its markup must have changed")
    PICTURES.mkdir(parents=True, exist_ok=True)
    portraits = {}
    for identifier in wanted:
        portrait = read_portrait(addresses[identifier])
        portraits[identifier] = portrait_grid(portrait)
        if identifier != CATAPULT_ID:
            write_picture(identifier, portrait)
    font = game_font()
    characters = {character: glyph(font, character) for character in CHARACTERS}
    for space, columns in SPACES.items():
        characters[space] = blank_glyph(columns)
    data = {
        "sources": [SOURCE_PAGE, FONT_ADDRESS],
        "columns": PORTRAIT_COLUMNS,
        "rows": PORTRAIT_ROWS,
        "portraits": portraits,
        "glyphs": glyph_data(characters),
    }
    write_utf8(OUTPUT, json.dumps(data, ensure_ascii=False, indent=1) + "\n")
    print(f"{len(portraits)} portraits, {len(CHARACTERS)} characters -> {OUTPUT.relative_to(ROOT)}")


if __name__ == "__main__":
    use_utf8_console()
    main()

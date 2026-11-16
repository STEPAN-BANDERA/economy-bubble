#!/usr/bin/env python3
"""Build what the Field battles tab needs to read a screenshot: each troop's portrait as a small colour grid, and
the shapes of the game's digits.

    python3 scripts/build_army_portraits.py

Writes public/data/army-portraits-poe2.json. The game's cards show a portrait and a number, no name, so
public/armyscreenshot.js compares a card with these grids. Sources: the unit list of vaal.tools (the page
scripts/build_army_troops.py reads) for the portraits, and the Fontin Regular file pathofexile.com serves for the
digits, the typeface the game writes its counts in. No image is stored: a portrait is kept as 20 x 26 averaged
colours. Needs Pillow (python3 -m pip install pillow). About 80 small requests, one at a time.

The Catapult is included although it isn't a troop, so that a siege engine's card is recognised and left out.
"""
import base64
import io
import json
import re
import urllib.request
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

from build_army_troops import CARD_PATTERN, REQUEST_TIMEOUT_SECONDS, SOURCE_PAGE, USER_AGENT, first_match, read_page, troop_id
from text_files import read_utf8, use_utf8_console, write_utf8

ROOT = Path(__file__).resolve().parent.parent
TROOPS_FILE = ROOT / "public" / "data" / "army-poe2.json"
OUTPUT = ROOT / "public" / "data" / "army-portraits-poe2.json"
SITE = "https://vaal.tools"
FONT_ADDRESS = "https://web.poecdn.com/font/fontin-regular-webfont.woff"
PORTRAIT_PATTERN = re.compile(r'<header[^>]*><img src="(/images/[^"]+)"')
CATAPULT_ID = "catapult"

PORTRAIT_COLUMNS = 20
PORTRAIT_ROWS = 26

# The digits are drawn large, softened as a screenshot softens them, and averaged down to this grid. FONT_SIZE is in
# pixels; the rows kept run from just above the tallest digit (6 and 8) to just below the deepest (7 and 9).
FONT_SIZE = 256
GLYPH_TOP = 48
GLYPH_BOTTOM = 272
GLYPH_CELL = 16
GLYPH_SOFTENING = 8
# The game separates thousands as the player's system does: "1,417" or "1 417". Its space falls between three and four
# cells of this grid, so both are kept, the narrower as " " and the wider as a non-breaking space.
SPACES = {" ": 3, "\u00a0": 4}
CHARACTERS = "0123456789,"


def download(address):
    request = urllib.request.Request(address, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=REQUEST_TIMEOUT_SECONDS) as response:
        return response.read()


def as_text(image):
    return base64.b64encode(image.tobytes()).decode("ascii")


def portrait_addresses(page):
    """Troop id -> its portrait's address; a veteran shares the regular troop's id ending, so only regulars match."""
    addresses = {}
    for card in CARD_PATTERN.findall(page):
        match = PORTRAIT_PATTERN.search(card)
        if match is not None:
            addresses[troop_id(first_match(r"<h3[^>]*>(.*?)</h3>", card))] = SITE + match.group(1)
    return addresses


def portrait_grid(address):
    portrait = Image.open(io.BytesIO(download(address))).convert("RGB")
    return as_text(portrait.resize((PORTRAIT_COLUMNS, PORTRAIT_ROWS), Image.Resampling.BOX))


def glyph(font, character):
    """One character as {columns, pixels}: brightness 0-255, row by row, over its advance width."""
    columns = round(font.getlength(character) / GLYPH_CELL)
    rows = (GLYPH_BOTTOM - GLYPH_TOP) // GLYPH_CELL
    drawing = Image.new("L", (columns * GLYPH_CELL, GLYPH_BOTTOM))
    ImageDraw.Draw(drawing).text((0, 0), character, font=font, fill=255)
    softened = drawing.filter(ImageFilter.GaussianBlur(GLYPH_SOFTENING)).crop((0, GLYPH_TOP, drawing.width, GLYPH_BOTTOM))
    return {"columns": columns, "pixels": as_text(softened.resize((columns, rows), Image.Resampling.BOX))}


def blank_glyph(columns):
    rows = (GLYPH_BOTTOM - GLYPH_TOP) // GLYPH_CELL
    return {"columns": columns, "pixels": as_text(Image.new("L", (columns, rows)))}


def main():
    addresses = portrait_addresses(read_page([]))
    wanted = [troop["id"] for troop in json.loads(read_utf8(TROOPS_FILE))["troops"]] + [CATAPULT_ID]
    missing = [identifier for identifier in wanted if identifier not in addresses]
    if missing:
        raise SystemExit("no portrait for " + ", ".join(missing) + f" on {SOURCE_PAGE}: its markup must have changed")
    portraits = {identifier: portrait_grid(addresses[identifier]) for identifier in wanted}
    font = ImageFont.truetype(io.BytesIO(download(FONT_ADDRESS)), FONT_SIZE)
    characters = {character: glyph(font, character) for character in CHARACTERS}
    for space, columns in SPACES.items():
        characters[space] = blank_glyph(columns)
    data = {
        "sources": [SOURCE_PAGE, FONT_ADDRESS],
        "columns": PORTRAIT_COLUMNS,
        "rows": PORTRAIT_ROWS,
        "portraits": portraits,
        "glyphs": {
            # Cells per em, so the page can size the grid from the height of the text.
            "cellsPerEm": FONT_SIZE / GLYPH_CELL,
            "rows": (GLYPH_BOTTOM - GLYPH_TOP) // GLYPH_CELL,
            "characters": characters,
        },
    }
    write_utf8(OUTPUT, json.dumps(data, ensure_ascii=False, indent=1) + "\n")
    print(f"{len(portraits)} portraits, {len(CHARACTERS)} characters -> {OUTPUT.relative_to(ROOT)}")


if __name__ == "__main__":
    use_utf8_console()
    main()

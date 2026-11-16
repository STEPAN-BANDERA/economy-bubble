#!/usr/bin/env python3
"""Build what the Expedition runes tab needs to read a screenshot of the game's "Runeshape Combinations" book: each
rune's drawing as a small grid of ink, and the shapes of the letters its rewards are written in.

    python3 scripts/build_expedition_rune_shapes.py

Writes public/data/expedition-rune-shapes-poe2.json, read by public/runescreenshot.js. Run it after
build_expedition_runes.py (npm run runes:build does both): that file says which art each rune has. The drawings come
from poe2db.tw's copies of the game's art, because the game files hold them in a format that needs ImageMagick; the
letters are drawn by scripts/screenshot_shapes.py. No image
is stored: a drawing is kept as 16 x 16 cells, each saying how much of it is ink. Needs Pillow
(python3 -m pip install pillow). About 35 small requests, one at a time.
"""
import io
import json
from pathlib import Path

from PIL import Image

from screenshot_shapes import FONT_ADDRESS, GLYPH_CELL, as_text, blank_glyph, download, game_font, glyph, glyph_data
from text_files import read_utf8, use_utf8_console, write_utf8

ROOT = Path(__file__).resolve().parent.parent
RUNES_FILE = ROOT / "public" / "data" / "expedition-runes-poe2.json"
OUTPUT = ROOT / "public" / "data" / "expedition-rune-shapes-poe2.json"
ART_ADDRESS = "https://cdn.poe2db.tw/image/{art}.webp"
SHAPE_CELLS = 16
SPACE_COLUMNS = 4


def ink_grid(address):
    """The drawing is ink on a transparent ground, so its opacity is the ink."""
    drawing = Image.open(io.BytesIO(download(address))).convert("RGBA").getchannel("A")
    return as_text(drawing.resize((SHAPE_CELLS, SHAPE_CELLS), Image.Resampling.BOX))


def reward_characters(recipes):
    """Every character a reward line can hold: "3x Orb of Chance"."""
    characters = set("0123456789x")
    for recipe in recipes:
        characters.update(recipe["reward"])
    characters.discard(" ")
    return sorted(characters)


def main():
    data = json.loads(read_utf8(RUNES_FILE))
    grid_by_art = {}
    shapes = {}
    for rune in data["runes"]:
        art = rune["bookArt"]
        if art not in grid_by_art:  # Bait and Power share a drawing
            grid_by_art[art] = ink_grid(ART_ADDRESS.format(art=art))
        shapes[rune["id"]] = grid_by_art[art]
    font = game_font()
    characters = {character: glyph(font, character) for character in reward_characters(data["recipes"])}
    characters[" "] = blank_glyph(SPACE_COLUMNS)
    for character, shape in characters.items():
        # The exact width, in cells: a long reward's rounded widths would add up to a letter's error.
        shape["advance"] = round(font.getlength(character) / GLYPH_CELL, 3)
    shapes_data = {
        "sources": ["https://poe2db.tw/us/Runeshape_Combinations", FONT_ADDRESS],
        "cells": SHAPE_CELLS,
        "shapes": shapes,
        "glyphs": glyph_data(characters),
    }
    write_utf8(OUTPUT, json.dumps(shapes_data, ensure_ascii=False, indent=1) + "\n")
    print(f"{len(shapes)} runes, {len(characters)} characters -> {OUTPUT.relative_to(ROOT)}")


if __name__ == "__main__":
    use_utf8_console()
    main()

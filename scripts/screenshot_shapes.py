"""What the builders of the screenshot readers' data share (build_army_portraits.py, build_expedition_rune_shapes.py):
fetching a picture, storing a grid as text, and the shapes of the game's letters. The letters come from the Fontin
Regular file pathofexile.com serves, the typeface the game writes in. Needs Pillow (python3 -m pip install pillow).
"""
import base64
import io
import urllib.request

from PIL import Image, ImageDraw, ImageFilter, ImageFont

from build_army_troops import REQUEST_TIMEOUT_SECONDS, USER_AGENT

FONT_ADDRESS = "https://web.poecdn.com/font/fontin-regular-webfont.woff"

# The letters are drawn large, softened as a screenshot softens them, and averaged down to this grid. FONT_SIZE is in
# pixels; the rows kept run from just above the tallest digit (6 and 8) to just below the deepest (7 and 9).
FONT_SIZE = 256
GLYPH_TOP = 48
GLYPH_BOTTOM = 272
GLYPH_CELL = 16
GLYPH_SOFTENING = 8
GLYPH_ROWS = (GLYPH_BOTTOM - GLYPH_TOP) // GLYPH_CELL


def download(address):
    request = urllib.request.Request(address, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=REQUEST_TIMEOUT_SECONDS) as response:
        return response.read()


def as_text(image):
    """An image's bytes as base64, which public/imagematch.js unpacks."""
    return base64.b64encode(image.tobytes()).decode("ascii")


def game_font():
    return ImageFont.truetype(io.BytesIO(download(FONT_ADDRESS)), FONT_SIZE)


def glyph(font, character):
    """One character as {columns, pixels}: brightness 0-255, row by row, over its advance width."""
    columns = round(font.getlength(character) / GLYPH_CELL)
    drawing = Image.new("L", (columns * GLYPH_CELL, GLYPH_BOTTOM))
    ImageDraw.Draw(drawing).text((0, 0), character, font=font, fill=255)
    softened = drawing.filter(ImageFilter.GaussianBlur(GLYPH_SOFTENING)).crop((0, GLYPH_TOP, drawing.width, GLYPH_BOTTOM))
    return {"columns": columns, "pixels": as_text(softened.resize((columns, GLYPH_ROWS), Image.Resampling.BOX))}


def blank_glyph(columns):
    return {"columns": columns, "pixels": as_text(Image.new("L", (columns, GLYPH_ROWS)))}


def glyph_data(characters):
    """The "glyphs" part of a data file. Cells per em, so the page can size the grid from the height of the text."""
    return {"cellsPerEm": FONT_SIZE / GLYPH_CELL, "rows": GLYPH_ROWS, "characters": characters}

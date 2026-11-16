#!/usr/bin/env python3
"""Build the Field battles tab's troop data: every troop of PoE 2's Conquerors of Wraeclast armies.

    python3 scripts/build_army_troops.py [--page <saved html file>]

Writes public/data/army-poe2.json from vaal.tools' public unit list, which is read from the game's own data: each
troop's tags, Power, life, damage, prices, traits and elemental weaknesses. One request; --page reads a saved copy of
the page instead. Run it again when a patch changes troops.

Veteran and Elite copies are left out: the game data gives them the same figures as the regular troop. So is the
Catapult, a siege weapon that takes a slot of its own and doesn't fight.
"""
import html
import json
import re
import sys
import urllib.request
from pathlib import Path

from text_files import read_utf8, use_utf8_console, write_utf8

ROOT = Path(__file__).resolve().parent.parent
OUTPUT = ROOT / "public" / "data" / "army-poe2.json"
SOURCE_PAGE = "https://vaal.tools/mechanics/conquerors-of-wraeclast/"
USER_AGENT = "Mozilla/5.0 (compatible; troop-data-build)"
REQUEST_TIMEOUT_SECONDS = 60
# Fewer than this means the page changed its markup, not that GGG deleted half the armies.
FEWEST_TROOPS_EXPECTED = 70

CARD_PATTERN = re.compile(r'<article class="conquerors-overview-card conquerors-unit-overview-card".*?</article>', re.DOTALL)
ABILITY_PATTERN = re.compile(r'<div class="conquerors-card-ability"><h5>(.*?)</h5>(.*?)</div>', re.DOTALL)
ELEMENT_PATTERN = re.compile(r"(Vulnerable|Resistance) to (fire|cold|lightning|physical attacks)", re.IGNORECASE)


def plain_text(markup):
    without_tags = re.sub(r"<[^>]+>", " ", markup)
    return re.sub(r"\s+", " ", html.unescape(without_tags)).strip()


def first_match(pattern, markup):
    match = re.search(pattern, markup, re.DOTALL)
    if match is None:
        return ""
    return plain_text(match.group(1))


def whole_number(text):
    digits = re.sub(r"[^0-9]", "", text)
    if not digits:
        return None
    return int(digits)


def read_price(card, stat):
    """A price such as "133 Gold" as {amount, currency}; None where the game data has none."""
    text = first_match(r'data-stat="' + stat + r'">(.*?)</dd>', card)
    match = re.search(r"([\d,]+)\s*(Gold|Jade)", text)
    if match is None:
        return None
    return {"amount": whole_number(match.group(1)), "currency": match.group(2)}


def read_elements(card):
    """The elements a troop is vulnerable to and the ones it resists, from its weaknesses section only."""
    section = re.search(r"Resistances &(?:amp;)? Vulnerabilities</h4>(.*?)</section>", card, re.DOTALL)
    weak_to = []
    resists = []
    if section is None:
        return weak_to, resists
    for kind, element in ELEMENT_PATTERN.findall(plain_text(section.group(1))):
        name = element.lower().replace(" attacks", "")
        if kind.lower() == "vulnerable":
            weak_to.append(name)
        else:
            resists.append(name)
    return weak_to, resists


def troop_id(name):
    return re.sub(r"[^a-z]+", "-", name.lower()).strip("-")


def read_troop(card, trait_texts):
    traits = []
    for raw_name, raw_text in ABILITY_PATTERN.findall(card):
        name = plain_text(raw_name)
        traits.append(name)
        trait_texts[name] = plain_text(raw_text)
    weak_to, resists = read_elements(card)
    name = first_match(r"<h3[^>]*>(.*?)</h3>", card)
    return {
        "id": troop_id(name),
        "name": name,
        "faction": first_match(r'class="conquerors-card-faction">(.*?)</span>', card),
        "tags": first_match(r'class="conquerors-card-tags">(.*?)</span>', card).split(),
        "power": whole_number(first_match(r'data-stat="power">(.*?)</dd>', card)),
        "life": whole_number(first_match(r'data-stat="baseLife">(.*?)</dd>', card)),
        "damage": whole_number(first_match(r'data-stat="baseDamage">(.*?)</dd>', card)),
        "price": read_price(card, "bastionCost"),
        "outpostPrice": read_price(card, "atlasCost"),
        "weakTo": weak_to,
        "resists": resists,
        "traits": traits,
        "description": first_match(r'class="conquerors-card-description">(.*?)</p>', card),
    }


def is_regular_troop(troop):
    if troop["name"].endswith("(Veteran)") or troop["name"].endswith("(Elite)"):
        return False
    return troop["power"] is not None and troop["life"] is not None and troop["damage"] is not None


def read_page(arguments):
    if "--page" in arguments:
        return read_utf8(Path(arguments[arguments.index("--page") + 1]))
    request = urllib.request.Request(SOURCE_PAGE, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=REQUEST_TIMEOUT_SECONDS) as response:
        return response.read().decode("utf-8")


def main():
    page = read_page(sys.argv[1:])
    trait_texts = {}
    troops = []
    for card in CARD_PATTERN.findall(page):
        troop = read_troop(card, trait_texts)
        if is_regular_troop(troop):
            troops.append(troop)
    if len(troops) < FEWEST_TROOPS_EXPECTED:
        raise SystemExit(f"only {len(troops)} troops read from {SOURCE_PAGE}: its markup must have changed")
    data = {"source": SOURCE_PAGE, "patch": "1.0.0", "traits": trait_texts, "troops": troops}
    write_utf8(OUTPUT, json.dumps(data, ensure_ascii=False, indent=1) + "\n")
    print(f"{len(troops)} troops, {len(trait_texts)} traits -> {OUTPUT.relative_to(ROOT)}")


if __name__ == "__main__":
    use_utf8_console()
    main()

#!/usr/bin/env python3
"""Build public/data/expedition-runes-poe2.json: Path of Exile 2's Expedition runes, and what every combination of
them gives (the game's "Runeshape Combinations").

    python3 scripts/build_expedition_runes.py

The source is the game's own files, read with pathofexile-dat: Expedition2Runes and Expedition2Recipes, with the
tables they point at. https://poe2db.tw/us/Runeshape_Combinations shows the same recipes, to look one up by eye.

A rune: its id, the name the game shows, and the path of its art in the Runeshape Combinations book.
A recipe: its id, the reward's tab in the game, the reward's name, how many, the runes in the order they stand, and
where they apply:
- "item": the reward's "Metadata/Items/..." id, as in items-poe2.json. Missing for a reward that isn't one fixed item
  ("Unique Ring", "Uncut Skill Gem").
- "gemLevel": the level of a gem reward, when the recipe fixes it.
- "minLevel" and "maxLevel": when the recipe exists for some levels only. The files don't say whose level it is.
- "needsQuest": the recipe stays locked until the Runeseeker's Quest is done.
"""
import json
import re
from pathlib import Path

from game_files import export_tables
from text_files import use_utf8_console, write_utf8

ROOT = Path(__file__).resolve().parent.parent
OUTPUT = ROOT / "public" / "data" / "expedition-runes-poe2.json"

TABLES = [
    {"name": "Expedition2Runes", "columns": ["Id", "TomeArt"]},
    {"name": "Expedition2Recipes", "columns": [
        "Id", "Runes", "Description", "RuneCountRequired", "MinLevelReq", "MaxLevelReq", "Reward", "RewardCount",
        "RewardGemLevel", "Category", "DisabledText",
    ]},
    {"name": "ExpeditionCategory", "columns": ["Id", "Name"]},
    {"name": "ClientStrings", "columns": ["Id", "Text"]},
    {"name": "BaseItemTypes", "columns": ["Id", "Name"]},
]
# The files call one rune by another name than the game shows (its text says "Volcanic Rune").
SHOWN_RUNE_NAMES = {"Gasp": "Volcanic"}
# The levels of a recipe that has no limit.
LOWEST_LEVEL = 1
HIGHEST_LEVEL = 100
QUEST_TEXT = "Runeseeker's Quest"
# Descriptions may carry the game's text markup: "[Unique|unique]" shows "unique", "[Unique]" shows "Unique".
MARKUP_PATTERN = re.compile(r"\[(?:[^\]|]*\|)?([^\]]*)\]")


def rune_entry(row):
    return {
        "id": row["Id"],
        "name": SHOWN_RUNE_NAMES.get(row["Id"], row["Id"]),
        "bookArt": row["TomeArt"],
    }


def reward_name(row, base_items):
    """The recipe's own text where it has one, else the reward item's name."""
    description = MARKUP_PATTERN.sub(r"\1", row["Description"]).strip()
    if description:
        return description
    if row["Reward"] is None:
        raise SystemExit(f"recipe {row['Id']} names no reward: the tables must have changed")
    return base_items[row["Reward"]]["Name"]


def recipe_entry(row, tables):
    if len(row["Runes"]) != row["RuneCountRequired"]:
        raise SystemExit(f"recipe {row['Id']} lists {len(row['Runes'])} runes but needs {row['RuneCountRequired']}")
    entry = {
        "id": row["Id"],
        "category": tables["ExpeditionCategory"][row["Category"]]["Name"],
        "reward": reward_name(row, tables["BaseItemTypes"]),
        "count": row["RewardCount"],
        "runes": [tables["Expedition2Runes"][rune]["Id"] for rune in row["Runes"]],
    }
    if row["Reward"] is not None:
        entry["item"] = tables["BaseItemTypes"][row["Reward"]]["Id"]
    if row["RewardGemLevel"] > 0:
        entry["gemLevel"] = row["RewardGemLevel"]
    if row["MinLevelReq"] > LOWEST_LEVEL or row["MaxLevelReq"] < HIGHEST_LEVEL:
        entry["minLevel"] = row["MinLevelReq"]
        entry["maxLevel"] = row["MaxLevelReq"]
    if row["DisabledText"] is not None:
        reason = tables["ClientStrings"][row["DisabledText"]]["Text"]
        if QUEST_TEXT not in reason:
            raise SystemExit(f"recipe {row['Id']} is locked for a reason this script doesn't know: {reason}")
        entry["needsQuest"] = True
    return entry


def as_lines(entries):
    """One entry per line, so a patch's changes read well in a diff."""
    return ",\n".join("  " + json.dumps(entry, ensure_ascii=False) for entry in entries)


def main():
    patch, tables = export_tables("poe2-expedition-runes", TABLES, "poe2")
    runes = [rune_entry(row) for row in tables["Expedition2Runes"]]
    recipes = [recipe_entry(row, tables) for row in tables["Expedition2Recipes"]]
    if not runes or not recipes:
        raise SystemExit("the game files gave no runes or no recipes: the tables must have changed")
    text = f'{{\n "patch": {json.dumps(patch)},\n "runes": [\n{as_lines(runes)}\n ],\n "recipes": [\n{as_lines(recipes)}\n ]\n}}\n'
    json.loads(text)
    write_utf8(OUTPUT, text)
    print(f"patch {patch}: {len(runes)} runes, {len(recipes)} combinations -> {OUTPUT.relative_to(ROOT)}")


if __name__ == "__main__":
    use_utf8_console()
    main()

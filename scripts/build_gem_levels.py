#!/usr/bin/env python3
"""Build public/data/builds/gem-levels-poe1.json: every skill's figures at every level from 0 to 40.

    python3 scripts/build_gem_levels.py [--refresh] [--csv path]

The source is poewiki.net's Cargo tables (CC BY-NC-SA 3.0, like the rest of public/data/builds/), through
scripts/poewiki.py, cached in .cache/poewiki/:

- skill_levels: per skill and level, the gem's own columns (damage effectiveness, attack speed multiplier, critical
  strike chance, costs and reservation, cooldown and stored uses, duration, requirements, experience, the stat text).
- skill_stats_per_level: per skill and level, every raw game stat the level sets (spell_minimum_base_cold_damage,
  supported_active_skill_gem_level_+, ...), by the game's stat id.

The wiki keeps the values that are the same at every level on a "level 0" row and the rest per level, so index 0 of
each list is that row and indexes 1 to 40 are the levels; a missing value is null. A skill is keyed by its skill id
(the wiki page "Skill:<id>"), with the gem's name beside it when a gem grants it. Only skills a player can use are
kept: those a gem grants, and those an item modifier grants (the mods table's granted_skill: Heavy Strike of
Trarthus's gem, Animate Guardian's Weapon, Aspect of the Spider). The wiki's tables also hold some 12,000 monster
skills, which would take the file past Cloudflare's 25 MiB limit for nothing.

The whole fetch is about 570 pages of 500 rows, one a second, so about ten minutes the first time; later runs read the
cache (--refresh asks the wiki again). --csv also writes the table as one row per skill and figure, levels as columns,
for reading in a spreadsheet.
"""
import csv
import io
import json
import sys
from pathlib import Path

from build_sources import ALL_LEVEL_FIELDS, fetch_all_skill_levels, fetch_all_skill_stats, fetch_gems
from poewiki import cargo_rows
from text_files import read_utf8, use_utf8_console, write_utf8

ROOT = Path(__file__).resolve().parent.parent
OUTPUT = ROOT / "public" / "data" / "builds" / "gem-levels-poe1.json"
LAST_LEVEL = 40
LEVEL_COUNT = LAST_LEVEL + 1

# skill_levels columns kept as text (costs list several amounts and types); the rest of ALL_LEVEL_FIELDS are numbers.
TEXT_FIELDS = ["cost_amounts", "cost_types", "stat_text"]
NUMBER_FIELDS = [field for field in ALL_LEVEL_FIELDS if field not in TEXT_FIELDS]


# ---------- fetching ----------
def fetch_item_granted_skills(refresh):
    rows = cargo_rows("mod-granted-skills", tables="mods", fields=["mods.id", "mods.granted_skill"],
                      where='mods.granted_skill IS NOT NULL AND mods.granted_skill<>""', order_by="mods.id",
                      refresh=refresh)
    granted = set()
    for row in rows:
        granted.add(row["granted_skill"])
    return granted


# ---------- reading the rows ----------
def skill_id_of_page(page):
    if page.startswith("Skill:"):
        return page[len("Skill:"):]
    return page


def level_of(row):
    try:
        level = int(row.get("level"))
    except (TypeError, ValueError):
        return None
    if level < 0 or level > LAST_LEVEL:
        return None
    return level


def number_or_none(text):
    if text is None or text == "":
        return None
    try:
        value = float(text)
    except ValueError:
        return None
    if value.is_integer():
        return int(value)
    return value


def empty_levels():
    return [None] * LEVEL_COUNT


def skill_entry(skills, skill_id):
    if skill_id not in skills:
        skills[skill_id] = {"gem": None, "levels": {}, "stats": {}}
    return skills[skill_id]


def add_level_rows(skills, rows):
    for row in rows:
        level = level_of(row)
        if level is None:
            continue
        entry = skill_entry(skills, skill_id_of_page(row["page"]))
        for field in NUMBER_FIELDS:
            value = number_or_none(row.get(field))
            if value is None:
                continue
            entry["levels"].setdefault(field, empty_levels())[level] = value
        for field in TEXT_FIELDS:
            text = row.get(field)
            if not text:
                continue
            entry["levels"].setdefault(field, empty_levels())[level] = text


def add_stat_rows(skills, rows):
    for row in rows:
        level = level_of(row)
        if level is None or not row.get("id"):
            continue
        value = number_or_none(row.get("value"))
        if value is None:
            continue
        entry = skill_entry(skills, skill_id_of_page(row["page"]))
        entry["stats"].setdefault(row["id"], empty_levels())[level] = value


def add_gem_names(skills, gems):
    """The gem's name beside the skill it grants (a transfigured gem has a skill of its own)."""
    for gem in gems:
        skill_id = gem.get("skill_id")
        if skill_id in skills and skills[skill_id]["gem"] is None:
            skills[skill_id]["gem"] = gem.get("name")


def player_skills_of(skills, item_granted):
    kept = {}
    for skill_id, entry in skills.items():
        if entry["gem"] is not None or skill_id in item_granted:
            kept[skill_id] = entry
    return kept


def highest_level_of(entry):
    highest = 0
    for values in list(entry["levels"].values()) + list(entry["stats"].values()):
        for level in range(LEVEL_COUNT - 1, 0, -1):
            if values[level] is not None:
                highest = max(highest, level)
                break
    return highest


# ---------- writing ----------
def csv_text(skills):
    buffer = io.StringIO()
    writer = csv.writer(buffer, lineterminator="\n")
    writer.writerow(["skill", "gem", "kind", "figure"] + [str(level) for level in range(LEVEL_COUNT)])
    for skill_id in sorted(skills):
        entry = skills[skill_id]
        for kind in ("levels", "stats"):
            for figure in sorted(entry[kind]):
                values = []
                for value in entry[kind][figure]:
                    values.append("" if value is None else str(value).replace("\n", " / "))
                writer.writerow([skill_id, entry["gem"] or "", kind, figure] + values)
    return buffer.getvalue()


def main():
    refresh = "--refresh" in sys.argv
    csv_path = None
    if "--csv" in sys.argv:
        csv_path = Path(sys.argv[sys.argv.index("--csv") + 1]).resolve()
    skills = {}
    add_level_rows(skills, fetch_all_skill_levels(refresh))
    add_stat_rows(skills, fetch_all_skill_stats(refresh))
    gems, _levels = fetch_gems(refresh=False)
    add_gem_names(skills, gems)
    skills = player_skills_of(skills, fetch_item_granted_skills(refresh))
    for entry in skills.values():
        entry["highestLevel"] = highest_level_of(entry)
    output = {
        "source": "poewiki.net Cargo tables skill_levels and skill_stats_per_level (CC BY-NC-SA 3.0)",
        "levels": "index 0 holds the values the same at every level; indexes 1 to 40 are the gem levels; null: none",
        "skills": {skill_id: skills[skill_id] for skill_id in sorted(skills)},
    }
    write_utf8(OUTPUT, json.dumps(output, separators=(",", ":"), ensure_ascii=False))
    with_gem = sum(1 for entry in skills.values() if entry["gem"])
    stat_count = sum(len(entry["stats"]) for entry in skills.values())
    size_mib = OUTPUT.stat().st_size / 1024 / 1024
    print(f"{len(skills)} skills ({with_gem} from gems, the rest from items), {stat_count} stat rows by level: "
          f"{OUTPUT.relative_to(ROOT)} ({size_mib:.1f} MiB)")
    if csv_path is not None:
        write_utf8(csv_path, csv_text(skills))
        print(f"table: {csv_path}")


if __name__ == "__main__":
    use_utf8_console()
    main()

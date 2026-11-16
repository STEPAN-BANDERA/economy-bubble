#!/usr/bin/env python3
"""How the vocabulary reads every passive tree line: tree nodes (small, notable, keystone), mastery options and
ascendancy notables, straight from GGG's tree export (.cache/skilltree/data.json, which scripts/build_sources.py
downloads). For each line it reports one of:

    unread     nothing read it (it is left out of the effects)
    leftover   it was read, but some words were not, so the reading isn't trusted and it is left out
    unused     it was read into a stat, flag or condition no engine file names, so it changes nothing
    not scored read into a name the engine leaves out on purpose (NOT_SCORED says why)
    ok         read into effects the engine knows

    python3 scripts/audit_tree_reading.py [--all]      (--all also lists the ok lines)

"Unused" catches misreadings that the coverage numbers count as understood: "12% increased Area of Effect" once
became effect:areaOf, a stat nothing reads, instead of area. The engine files are searched for each name in quotes
or as a property, which is how they refer to stats, flags and conditions. The report is saved to
.cache/tree-reading.json. It reads public sources only, like the rest of the build data.
"""
import json
import re
import sys
from pathlib import Path

from mechanics_vocabulary import read_line_effects, split_lines
from text_files import read_utf8, use_utf8_console, write_utf8

ROOT = Path(__file__).resolve().parent.parent
TREE_EXPORT = ROOT / ".cache" / "skilltree" / "data.json"
REPORT = ROOT / ".cache" / "tree-reading.json"
ENGINE_FILES = ["buildgen.js", "buildstages.js", "buildgear.js", "buildtree.js", "buildsearch.js", "buildtags.js",
                "buildflasks.js"]

# Effect kinds whose stat is a name the engine looks up; "minor" and "unknown" have none.
NAMED_KINDS = {"increased", "more", "flat", "limit", "chance", "flag", "level", "resistance", "exposure",
               "penetration", "conversion", "extra", "added", "lucky"}
# Names every reading may carry that aren't stats the engine has to know.
ALWAYS_KNOWN = {"minor", "damage", "other"}
# Names the engine matches by their start, not whole (public/buildgen.js): every "frenzyCharge..." line is a charge
# source (isChargeSource), every "perAttribute:dex:25" condition is counted per attribute (perAttributeTimes). They
# were listed as unused until 2026-12-04.
KNOWN_PREFIXES = ("frenzyCharge", "powerCharge", "enduranceCharge", "minimumFrenzyCharges", "minimumPowerCharges",
                   "minimumEnduranceCharges", "perAttribute:", "perOwnMinion:", "exertedBy:")


# Stats read correctly that the engine leaves out on purpose, and why (2026-12-04). A line whose only unknown names
# are these is "not scored", not "unused"; anything new still shows as unused.
NOT_SCORED = {
    # Ailments, curses and stun on you: the flask crafting covers the ailments as needs (public/buildflasks.js), and
    # the fights the defence measures (a pinnacle boss) put no curses on you; map modifiers aren't modelled.
    "ailmentDurationOnYou": "ailments on you are a need the flasks meet, not scored",
    "avoid": "ailments and stun on you are a need the flasks meet, not scored",
    "stunImmune": "stun on you isn't measured",
    "chillImmune": "chill on you is covered by the freeze flask suffix (public/buildflasks.js)",
    "effect:cursesOnYou": "the measured fights put no curses on you",
    "effect:chillAndShockOnYou": "ailments on you are a need the flasks meet, not scored",
    "effect:shockOnYou": "ailments on you are a need the flasks meet, not scored",
    "effect:chillOnYou": "ailments on you are a need the flasks meet, not scored",
    "effect:nonDamagingAilmentsOnYou": "ailments on you are a need the flasks meet, not scored",
    # Movement and reach: a boss stands within reach, and clear counts area, projectiles and chains.
    "projectileSpeed": "a boss stands within reach; clear counts projectiles, not their speed",
    "maim": "Maim slows enemy movement only (the tree's reminder text)",
    "hinder": "Hinder slows enemy movement only (the tree's reminder text)",
    # Totems are counted as always standing (TOTEM_DURATION_SECONDS re-placed in time).
    "totemPlacement": "totems are counted as always standing",
    "totemLife": "totems are counted as always standing",
    # The enemy the offence is measured against has no physical damage reduction (resistanceFactorOfType).
    "ignoreArmour": "the measured enemy has no physical damage reduction",
    # Buffs the generator doesn't plan, or plans another way.
    "effect:warcryBuff": "warcries count their exerts (exertOf), not their buffs",
    "effect:buffsGrantedByYourGolems": "the generator plans no golems",
    "effect:shrineBuffs": "the measured fights have no shrines",
    "effect:cruelty": "Cruelty's own damage isn't in our sources",
    "permanentCurses": "curses count as always on",
    "auraOnlySelf": "allies aren't modelled",
    "necromanticAegis": "shield bonuses are counted as the reference shield",
    "instantLeech": "leech counts its rate, not how fast each instance lands",
    "instantMeleeLeech": "leech counts its rate, not how fast each instance lands",
    "cooldownUses": "trap cooldowns count their recovery rate (trapCooldownShare), not stored uses",
    # Markers beside the lines that carry the value (the keystone's more damage, the block it grants).
    "needsStrength": "a marker; the keystone's more damage is the value",
    "needsShield": "a marker; the block line beside it is the value",
    "needsDualWield": "a marker; the lines beside it are the value",
    # Scion and Chieftain rules about where the tree may go and jewels in a radius: the tree planner doesn't take them.
    "startFromWitch": "the tree planner starts from the class's own start",
    "startFromTemplar": "the tree planner starts from the class's own start",
    "startFromShadow": "the tree planner starts from the class's own start",
    "startFromRanger": "the tree planner starts from the class's own start",
    "startFromMarauder": "the tree planner starts from the class's own start",
    "startFromDuelist": "the tree planner starts from the class's own start",
    "timelessLikeConversion": "the tree planner doesn't plan jewels in that radius",
    "unencumberedDualWield": "unarmed builds aren't generated",
    # Gear, gem and unique lines the same reasons cover (2026-12-05).
    "effect:freezeOnYou": "ailments on you are a need the flasks meet, not scored",
    "ward": "Ward isn't modelled: no build the generator plans keeps it",
    "wardEvasion": "Ward isn't modelled", "wardArmour": "Ward isn't modelled",
    "effect:battlemageSCryBuff": "warcries count their exerts (exertOf), not their buffs",
    "effect:rallyingCryBuff": "warcries count their exerts (exertOf), not their buffs",
    "effect:theBuffGrantedByYourCarrionGolems": "the generator plans no golems",
    "effect:theBuffGrantedByYourChaosGolems": "the generator plans no golems",
    "effect:theBuffGrantedByYourFlameGolems": "the generator plans no golems",
    "effect:theBuffGrantedByYourIceGolems": "the generator plans no golems",
    "effect:theBuffGrantedByYourLightningGolems": "the generator plans no golems",
    "effect:theBuffGrantedByYourStoneGolems": "the generator plans no golems",
    "effect:buffsGrantedBySocketedGolemSkills": "the generator plans no golems",
    "effect:crueltyGrantedBySupportedSkills": "Cruelty's own damage isn't in our sources",
    "weaponLimited": "a marker; the support's weapon list (its gem data) limits it",
    # Flat added damage on a spell counts against one reference hit (REFERENCE_HIT_DAMAGE, 250), not the spell's own
    # base hit (its "Deals X to Y" line, unread). Against 250, 135% of a rare sword's hit made Spellblade the best
    # support of every one-handed spell, Arc included (2026-12-05).
    "spellbladeWeaponShare": "a weapon's share needs the spell's own base hit, which the engine doesn't read yet",
    "auraEffect": "Generosity is a support the generator skips (SUPPORT_FLAGS_SKIPPED)",
    "effect:chilledGround": "chilled ground slows enemies only",
    "effect:blindFromMeleeWeapons": "blind's effect isn't scored, only its chance",
    "effect:nonCurseAurasFromYourSkillsOnYourMinions": "auras reach minions at their own value",
    "effect:aspectOfTheAvianBuff": "the generator plans no Aspects",
    "effect:cursesOnThem": "Dying Breath's curse effect on enemies near it: a niche the generator doesn't plan",
    "effect:chargesGainedByOtherFlasks": "flask charges count their own recovery",
    "allDamageCanFreeze": "freeze counts as a condition only",
    "gloriousVanity": "Glorious Vanity's seeds are read by the timeless jewel rules",
    "manaToArmour": "a timeless seed's line the timeless rules handle",
    "hollowPalm": "unarmed builds aren't generated",
    "ignoreAttributes": "a timeless keystone the timeless rules handle",
    "poisonEnabler": "a marker; the item's poison chance is the value",
    "intimidate": "read as increased attack damage taken where its line says so",
    # Summon Triggerbots: how often the bots trigger isn't in our sources (Primal Aegis is read, see primalAegisPerNotable).
    "ascendancyGrant": "the granted skill's own lines carry the value; Summon Triggerbots' trigger rate isn't in our sources",
}


def engine_names():
    """Every quoted word and property name in the engine files: the stats, flags and conditions they read."""
    names = set()
    for file_name in ENGINE_FILES:
        text = read_utf8(ROOT / "public" / file_name)
        for match in re.finditer(r"['\"`]([A-Za-z][\w:]*)['\"`]", text):
            names.add(match.group(1))
        for match in re.finditer(r"\b([A-Za-z]\w*)\s*:", text):
            names.add(match.group(1))
        for match in re.finditer(r"\.([A-Za-z]\w*)\b", text):
            names.add(match.group(1))
    return names


def name_is_known(name, known):
    if name is None or name in ALWAYS_KNOWN or name in known:
        return True
    if name.startswith(KNOWN_PREFIXES):
        return True
    # "affectedBy:Hatred" and "effect:aura" style names: the engine checks the prefix and the rest separately.
    if ":" in name:
        prefix, rest = name.split(":", 1)
        if prefix == "affectedBy":
            return True
        if prefix == "effect":
            return name in known or rest in known
    return False


def unknown_names(found, known):
    """The names in one effect that no engine file mentions."""
    unknown = []
    if found.get("kind") in NAMED_KINDS and not name_is_known(found.get("stat"), known):
        unknown.append("stat " + str(found.get("stat")))
    condition = found.get("condition")
    if condition and not name_is_known(condition, known):
        unknown.append("condition " + condition)
    return unknown


def verdict_of(effects, known):
    unread = []
    leftover = []
    unused = []
    not_scored = []
    for found in effects:
        if found.get("kind") == "unknown":
            unread.append(found)
            continue
        if not found.get("understood"):
            leftover.append(" ".join(found.get("leftover") or []))
            continue
        for name in unknown_names(found, known):
            if name.startswith("stat ") and name[len("stat "):] in NOT_SCORED:
                not_scored.append(name + ": " + NOT_SCORED[name[len("stat "):]])
            else:
                unused.append(name)
    if unread:
        return "unread", ""
    if leftover:
        return "leftover", "; ".join(leftover)
    if unused:
        return "unused", ", ".join(unused)
    if not_scored:
        return "not scored", "; ".join(not_scored)
    return "ok", ""


def tree_lines(export):
    """(where, line) for every stat line on the tree: nodes, mastery options, ascendancy nodes."""
    lines = []
    for node in export["nodes"].values():
        if node.get("isBloodline") or node.get("isProxy"):
            continue
        name = node.get("name") or ""
        if node.get("ascendancyName"):
            where = "ascendancy " + node["ascendancyName"] + ": " + name
        elif node.get("isMastery"):
            for option in node.get("masteryEffects") or []:
                for line in split_lines("\n".join(option.get("stats", []))):
                    lines.append(("mastery " + name, line))
            continue
        elif node.get("isKeystone"):
            where = "keystone " + name
        elif node.get("isNotable"):
            where = "notable " + name
        else:
            where = "small " + name
        for line in split_lines("\n".join(node.get("stats", []))):
            lines.append((where, line))
    return lines


def describe(effects):
    parts = []
    for found in effects:
        text = f"{found.get('kind')} {found.get('stat')} {found.get('value')}"
        if found.get("tags"):
            text += " [" + ",".join(found["tags"]) + "]"
        if found.get("condition"):
            text += " if " + found["condition"]
        if found.get("requires"):
            text += " needs " + ",".join(found["requires"])
        if found.get("subject") and found.get("subject") != "self":
            text += " (" + found["subject"] + ")"
        parts.append(text)
    return "; ".join(parts)


def main():
    show_all = "--all" in sys.argv[1:]
    export = json.loads(read_utf8(TREE_EXPORT))
    known = engine_names()
    seen = {}
    for where, line in tree_lines(export):
        if line in seen:
            seen[line]["where"].append(where)
            continue
        effects = read_line_effects(line)
        verdict, detail = verdict_of(effects, known)
        seen[line] = {"line": line, "where": [where], "verdict": verdict, "detail": detail, "reading": describe(effects)}
    counts = {}
    for entry in seen.values():
        counts[entry["verdict"]] = counts.get(entry["verdict"], 0) + 1
    for verdict in ("unread", "leftover", "unused", "not scored", "ok"):
        if verdict == "ok" and not show_all:
            continue
        entries = [entry for entry in seen.values() if entry["verdict"] == verdict]
        if not entries:
            continue
        print(f"== {verdict} ({len(entries)})")
        for entry in sorted(entries, key=lambda item: item["where"][0]):
            detail = f"  <{entry['detail']}>" if entry["detail"] else ""
            print(f"  {entry['where'][0]}: {entry['line']}{detail}")
            if verdict != "unread":
                print(f"      -> {entry['reading']}")
    total = len(seen)
    summary = ", ".join(f"{verdict} {counts.get(verdict, 0)}" for verdict in ("ok", "not scored", "unused", "leftover", "unread"))
    print(f"{total} distinct tree lines: {summary}")
    write_utf8(REPORT, json.dumps({"counts": counts, "lines": list(seen.values())}, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    use_utf8_console()
    main()

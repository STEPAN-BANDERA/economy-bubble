#!/usr/bin/env python3
"""Build public/data/builds/mechanics-poe1.json: everything the build generator knows about Path of Exile 1's
pieces, read into effects it can reason with.

    python3 scripts/build_mechanics.py [--refresh]

Sources (all public, gathered by scripts/build_sources.py): GGG's passive tree export for keystones, notables and
ascendancy notables; poewiki.net's data tables (CC BY-NC-SA 3.0) for gems and uniques; GGG's game files for the
skill types of every skill and each support's rules (which skill types it supports, adds and excludes). The
rules are exact, so which support fits which skill is never guessed from text.

Every stat line goes through scripts/mechanics_vocabulary.py (our own reading of the game's wording). The lines it
couldn't read go to .cache/mechanics-unread.json, and a coverage report is printed and saved in the file, so the
vocabulary can be taught what it misses. --refresh asks the wiki and GGG again even when their answers are recent.
"""
import json
import re
import sys
import time
from pathlib import Path

from build_sources import load_build_sources, ruthless_sources
from radius_jewels import radius_rules_of, rule_of_line
from build_sources import armour_base_defences
from definitions import (ARMOUR_CLASSES, CLASS_OF_WIKI_NAME, DAMAGE_TYPE_LABEL_PATTERN, DAMAGE_TYPES,
                         TWO_HANDED_KIND_OF_CLASS, WEAPON_CLASSES, WEAPON_TAG_OF_CLASS)
from mechanics_statements import SHRINE_BUFFS_WITHOUT_FLASKS
from spectre_monsters import MAIN_SPECTRES, SUPPORT_SPECTRES
from timeless_conquest import conquests_of
from mechanics_vocabulary import is_buff_line, read_line_effects, split_lines
from text_files import use_utf8_console, write_utf8

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "data" / "builds" / "mechanics-poe1.json"
TREE_OUT = ROOT / "public" / "data" / "builds" / "tree-poe1.json"
# Ruthless (GGG's ruthless.json): its ascendancies, bloodlines, keystones and notables, and its tree. Gems, uniques and
# the rest are the main game's; the engine swaps these in for a Ruthless plan (ruthlessMechanics in buildgen.js).
RUTHLESS_OUT = ROOT / "public" / "data" / "builds" / "ruthless-poe1.json"
RUTHLESS_TREE_OUT = ROOT / "public" / "data" / "builds" / "tree-poe1-ruthless.json"

# Skill types (GGG's names) -> the scope tags of the vocabulary. A skill's tags decide which effects reach it.
TYPE_TAGS = {
    "Attack": "attack", "Spell": "spell", "Projectile": "projectile", "Area": "area", "Minion": "minion",
    "CreatesMinion": "minion", "SummonsTotem": "totem", "Trapped": "trap", "RemoteMined": "mine", "Brand": "brand",
    "Aura": "aura", "AppliesCurse": "curse", "Hex": "curse", "Warcry": "warcry", "Herald": "herald",
    "Channel": "channel", "Slam": "slam", "Melee": "melee", "Vaal": "vaal", "Golem": "golem", "DamageOverTime": "dot",
    "Fire": "fire", "Cold": "cold", "Lightning": "lightning", "Chaos": "chaos", "Physical": "physical",
    "CausesBurning": "ignite", "Duration": "duration", "Chains": "chain", "Orb": "orb", "Strike": "strike",
    # The tree's "Retaliation Skills deal 30% increased Damage", "Link Skills have ...", "Mark Skills have ..." and
    # "... of Stance Skills" lines reach only skills of that type.
    "Retaliation": "retaliation", "Link": "link", "Mark": "mark", "Stance": "stance",
}
# Types that mark a skill as one a build is made around (not a buff, aura, movement skill or curse).
MAIN_SKILL_TYPES = {"Damage", "Attack", "DamageOverTime", "CreatesMinion", "CausesBurning"}
NOT_MAIN_SKILL_TYPES = {"Aura", "Herald", "Blink", "Travel", "Hex", "AppliesCurse", "Warcry", "Guard", "Vaal",
                        "Banner", "Link", "Golem", "Buff"}


# ---------- GGG's game files ----------
def type_names(indexes, skill_types):
    names = []
    for index in indexes or []:
        names.append(skill_types[index]["Id"])
    return names


def weapon_tags(indexes, item_classes):
    tags = []
    for index in indexes or []:
        # The class id ("One Hand Mace"), not its display name, which is plural ("One Hand Maces") and matched nothing.
        name = item_classes[index]["Id"]
        tag = WEAPON_TAG_OF_CLASS.get(name)
        if tag is not None and tag not in tags:
            tags.append(tag)
    return tags


def two_handed_weapon_kinds(indexes, item_classes):
    kinds = []
    for index in indexes or []:
        kind = TWO_HANDED_KIND_OF_CLASS.get(item_classes[index]["Id"])
        if kind is not None and kind not in kinds:
            kinds.append(kind)
    return kinds


def rules_by_effect_id(tables):
    """GrantedEffects id -> its skill types and, for supports, which skill types it supports, adds and excludes.
    Allowed and excluded lists are GGG's postfix expressions: OR, AND and NOT combine the entries before them."""
    skill_types = tables["ActiveSkillType"]
    item_classes = tables["ItemClasses"]
    active_skills = tables["ActiveSkills"]
    rules = {}
    for granted in tables["GrantedEffects"]:
        rule = {
            "isSupport": bool(granted["IsSupport"]),
            "allowed": type_names(granted["AllowedActiveSkillTypes"], skill_types),
            "added": type_names(granted["AddedActiveSkillTypes"], skill_types),
            "excluded": type_names(granted["ExcludedActiveSkillTypes"], skill_types),
            "addedMinion": type_names(granted["AddedMinionActiveSkillTypes"], skill_types),
            "gemsOnly": bool(granted["SupportsGemsOnly"]),
            "cannotBeSupported": bool(granted["CannotBeSupported"]),
            "ignoreMinionTypes": bool(granted["IgnoreMinionTypes"]),
            "supportWeapons": weapon_tags(granted["SupportWeaponRestrictions"], item_classes),
        }
        if granted["ActiveSkill"] is not None:
            active = active_skills[granted["ActiveSkill"]]
            rule["types"] = type_names(active["ActiveSkillTypes"], skill_types)
            rule["minionTypes"] = type_names(active["MinionActiveSkillTypes"], skill_types)
            rule["weapons"] = weapon_tags(active["WeaponRestriction_ItemClassesKeys"], item_classes)
            rule["twoHandedWeapons"] = two_handed_weapon_kinds(active["WeaponRestriction_ItemClassesKeys"], item_classes)
        rules[granted["Id"]] = rule
    return rules


# ---------- reading stat text ----------
class Coverage:
    """Counts how many stat lines of each source were understood, and keeps the ones that weren't."""

    def __init__(self):
        self.read = {}
        self.total = {}
        self.unread = {}

    def count(self, source, line, understood):
        self.total[source] = self.total.get(source, 0) + 1
        if understood:
            self.read[source] = self.read.get(source, 0) + 1
            return
        self.unread.setdefault(source, {})
        self.unread[source][line] = self.unread[source].get(line, 0) + 1

    def report(self):
        summary = {}
        for source, total in self.total.items():
            summary[source] = round(100 * self.read.get(source, 0) / total, 1)
        return summary


# Lines read for the Path of Building view only (cluster notables of every size) are counted here, apart from the
# coverage report.
NO_COVERAGE = Coverage()


# Item categories whose damage and defence lines are local: they raise that item's own numbers, not the
# character's. A unique's local lines are left out, because a good rare item of the same kind offers about as
# much; what makes a unique worth building around is its other lines.
LOCAL_WEAPON_LINE = re.compile(
    r"^(?:\+?\(?[\d.-]+\)?%? (?:increased|reduced) (?:Physical Damage|Attack Speed|Critical Strike Chance|Elemental Damage)"
    r"|Adds \(?[\d.-]+\)? to \(?[\d.-]+\)? (?:" + DAMAGE_TYPE_LABEL_PATTERN + r") Damage"
    r"|\+?\(?[\d.-]+\)?% to Critical Strike Chance"
    r"|Gain \(?[\d.-]+\)?% of Weapon Physical Damage as Extra Damage of (?:a random Element|each Element))$", re.IGNORECASE)
LOCAL_ARMOUR_LINE = re.compile(
    # "Armour, Evasion and Energy Shield" lists them with a comma too (Shadowstitch; read as a global line until
    # 2026-11-27).
    r"^(?:\+?\(?[\d.-]+\)?%? increased (?:Armour|Evasion Rating|Evasion|Energy Shield|Ward)(?:(?:,| and) (?:Armour|Evasion Rating|Evasion|Energy Shield))*"
    r"|\+?\(?[\d.-]+\)? to (?:Armour|Evasion Rating|maximum Energy Shield|Ward))$", re.IGNORECASE)


DEFENCE_RATINGS = ("armour", "evasion", "energyShield")
_armour_base_defences = None


def ARMOUR_BASE_DEFENCES():
    """Every armour base's defences by name, read once (build_sources.armour_base_defences)."""
    global _armour_base_defences
    if _armour_base_defences is None:
        _armour_base_defences = armour_base_defences()
    return _armour_base_defences


def local_defences_of(category, text):
    """An armour unique's own defence lines ("200% increased Armour and Energy Shield", "+40 to maximum Energy
    Shield"), at the middle of their rolls: {rating: {flat, increased}}. They are local, so they aren't among its
    effects; public/buildgen.js (uniqueDefenceEffectsOf) puts them on the unique's base, as a rare's are on its own.
    None for a unique that isn't armour or has none."""
    if category not in ARMOUR_CLASSES:
        return None
    found = {rating: {"flat": 0, "increased": 0} for rating in DEFENCE_RATINGS}
    any_line = False
    for line in split_lines(text):
        if LOCAL_ARMOUR_LINE.match(line) is None:
            continue
        effects, _unread = effects_of(line, "unique local", "roll", NO_COVERAGE)
        for effect in effects:
            ratings = DEFENCE_RATINGS if effect["stat"] == "defences" else (effect["stat"],)
            for rating in ratings:
                if rating not in found or effect["kind"] not in ("flat", "increased"):
                    continue
                found[rating][effect["kind"]] += effect.get("value") or 0
                any_line = True
    if not any_line:
        return {}
    return {rating: values for rating, values in found.items() if values["flat"] or values["increased"]}


def is_local_line(category, line):
    if category in WEAPON_CLASSES:
        return LOCAL_WEAPON_LINE.match(line) is not None
    if category in ARMOUR_CLASSES:
        return LOCAL_ARMOUR_LINE.match(line) is not None
    return False


# ---------- line readings for pasted items ----------
# Every line of the wiki's item and jewel modifiers (build_sources.fetch_item_mod_lines), read once, by its template:
# the line at the middle of its ranges with each number written "#", in lower case, as public/pobdps.js writes a
# pasted line's (templateOf). Each entry is [the line's numbers at the middle, its effects]; a line read as minor has
# no effects but is known. Lines nothing understood are left out, so the view lists them as unread. The Path of
# Building view adds a unique's lines that aren't its own (a corrupted implicit, its random modifier, Watcher's Eye's
# mods) through these.
RANGE_IN_LINE = re.compile(r"\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)")
NUMBER_IN_LINE = re.compile(r"\d+(?:\.\d+)?")


def middle_of_ranges(line):
    def middle(match):
        value = (float(match.group(1)) + float(match.group(2))) / 2
        return f"{value:g}"
    return RANGE_IN_LINE.sub(middle, line)


def line_template(line):
    return NUMBER_IN_LINE.sub("#", line).strip().lower()


def shrine_buff_lines():
    """Screams of the Desiccated's random shrine lines, which the wiki's item mods table doesn't hold: one per shrine
    our statements read (mechanics_statements.SHRINE_BUFFS_WITHOUT_FLASKS), so a pasted belt's lines are read."""
    lines = []
    for name in SHRINE_BUFFS_WITHOUT_FLASKS:
        lines.append(f"You have {name} Shrine Buff while affected by no Flasks")
    return lines


# Item lines the game has that the wiki's mods table doesn't list as lines of their own, seen on pasted 3.30 items
# (2026-12-10): Foulborn Victario's Flight's mutation, and the second line of The Covenant's vestigial modifier, which
# Path of Building writes apart.
ITEM_LINES_NOT_ON_THE_WIKI = ["12% increased Action Speed", "at 50% of the value"]

# A quality enchantment's "Grants 1% increased Accuracy per 2% Quality": the Path of Building view (public/pobdps.js)
# reads it as the line it comes to at the item's quality, "10% increased Accuracy".
PER_QUALITY_LINE = re.compile(r"^(?:Grants )?(.*?) per \d+% Quality$")


def per_quality_lines(texts):
    """The line each "... per N% Quality" item mod line comes to, without its "per N% Quality"."""
    lines = []
    for text in texts:
        for line in split_lines(text):
            match = PER_QUALITY_LINE.match(line)
            if match:
                lines.append(match.group(1))
    return lines


def with_numbers_to_scale(line):
    """The line with its zeros as ones when it has no other number: a roll from below zero ("(-40-40)% to Item Rarity")
    has 0 in its middle, and a reading of 0 can't be scaled to a pasted line's number (it read as nothing)."""
    numbers = [float(number) for number in NUMBER_IN_LINE.findall(line)]
    if any(numbers):
        return line
    return NUMBER_IN_LINE.sub("1", line)


def line_readings(texts):
    readings = {}
    for text in texts:
        for line in split_lines(text):
            line = with_numbers_to_scale(middle_of_ranges(line))
            template = line_template(line)
            if template in readings:
                continue
            effects = []
            understood = True
            for found in read_line_effects(line, "roll"):
                if not found.get("understood"):
                    understood = False
                    break
                found = dict(found)
                found.pop("understood", None)
                found.pop("leftover", None)
                if found["kind"] != "minor":
                    effects.append(compact_effect(found))
            if understood:
                numbers = [float(number) for number in NUMBER_IN_LINE.findall(line)]
                readings[template] = [numbers, effects]
    return readings


def effects_of(text, source, range_mode, coverage, category=None):
    """All effects of a stat text block, plus the lines nothing understood. With a unique's category, its local
    lines are counted as read and left out."""
    effects = []
    unread = []
    for line in split_lines(text):
        if category is not None and is_local_line(category, line):
            coverage.count(source, line, True)
            continue
        line_effects = read_line_effects(line, range_mode)
        understood = True
        for found in line_effects:
            if not found.get("understood"):
                understood = False
                continue
            found = dict(found)
            found.pop("understood", None)
            found.pop("leftover", None)
            if found["kind"] == "minor":
                continue
            effects.append(compact_effect(found))
        coverage.count(source, line, understood)
        if not understood:
            unread.append(line)
    # The lines nothing understood go to the coverage report (.cache/mechanics-unread.json), not the shipped file.
    return effects, unread


def compact_effect(found):
    """Drops empty fields so the shipped file stays small."""
    compact = {"kind": found["kind"], "stat": found["stat"]}
    if found.get("tags"):
        compact["tags"] = found["tags"]
    if found.get("value") is not None:
        compact["value"] = round(found["value"], 2)
    if found.get("subject") and found["subject"] != "self":
        compact["subject"] = found["subject"]
    if found.get("condition"):
        compact["condition"] = found["condition"]
    if found.get("requires"):
        compact["requires"] = found["requires"]
    if found.get("from"):
        compact["from"] = found["from"]
    if found.get("socketed"):
        compact["socketed"] = True
    if found.get("skill"):
        compact["skill"] = found["skill"]
    # "perDefence" lines (damage from a defence): how they count, which defence, and how much of it one value needs.
    # plusBase: base damage the skill deals besides the defence's share (Dark Bargain of Trarthus's own hit).
    for key in ("as", "defence", "per", "plusBase"):
        if found.get(key) is not None:
            compact[key] = found[key]
    # A line counted per mine or per totem with its own maximum ("up to a maximum of 100%").
    if found.get("cap") is not None:
        compact["cap"] = found["cap"]
    # The buff or debuff whose effect increases scale the line (mechanics_statements.py, scaled_by). Dropped here
    # until 2026-12-05, so the scaling never reached the generator.
    if found.get("scaledBy"):
        compact["scaledBy"] = found["scaledBy"]
    return compact


# ---------- gems ----------
def cost_type_of(wiki_cost_type):
    """The wiki's cost type ("Mana", "Life", "Energy Shield", "Mana per second") as 'mana', 'life' or 'es'."""
    lowered = (wiki_cost_type or "mana").lower()
    if lowered.startswith("life"):
        return "life"
    if lowered.startswith("energy shield"):
        return "es"
    return "mana"


def skill_tags(types, weapons):
    tags = []
    for type_name in types:
        tag = TYPE_TAGS.get(type_name)
        if tag is not None and tag not in tags:
            tags.append(tag)
    for weapon in weapons:
        if weapon not in tags:
            tags.append(weapon)
    return tags


def damage_types_of(types, effects, stat_text):
    """The damage types a skill deals before any conversion: its own type tags, and the types named in its
    "Deals ... Damage" lines."""
    found = []
    for damage_type in DAMAGE_TYPES:
        if damage_type.capitalize() in types:
            found.append(damage_type)
    lowered = (stat_text or "").lower()
    for damage_type in DAMAGE_TYPES:
        if damage_type in found:
            continue
        if f"{damage_type} damage" in lowered and ("deals" in lowered or "base" in lowered):
            found.append(damage_type)
    if not found and "Attack" in types:
        found.append("physical")  # attacks deal their weapon's damage, which is physical on most bases
    return found


# Skills typed as a Buff that are still a build's main damage: Righteous Fire burns enemies for a share of your life
# and energy shield, and whole builds are made around it.
MAIN_BUFF_SKILL_IDS = {"RighteousFire"}
MINE_AURA_TYPES = {"Aura"}
# Mirror Arrow's and Blink Arrow's clone versions ("Maximum of 3 Clones that fire Arrows upwards"): their clones are
# minions that fire arrows with your bow, and players build on them (Mirror Arrow of Bombarding Clones, mostly as
# Necromancers). The plain gems summon one clone as a movement skill, so only these are main skills; their types
# (Travel, a Blink for Blink Arrow) would otherwise rule them out. They are planned like the other minion skills
# whose minions the engine doesn't count.
MAIN_CLONE_SKILL_IDS = {"MirrorArrowAltX", "MirrorArrowAltY", "BlinkArrowAltX", "BlinkArrowAltY"}


def is_main_skill(types, skill_id=None):
    if skill_id in MAIN_BUFF_SKILL_IDS or skill_id in MAIN_CLONE_SKILL_IDS:
        return True
    if not (MAIN_SKILL_TYPES & set(types)):
        return False
    blocking = NOT_MAIN_SKILL_TYPES & set(types)
    # A mine's aura (Pyroclast Mine's exposure, Icicle Mine's critical strike chance) is on the mines, for the
    # enemies near them; it isn't a buff the character reserves for. Read as one, the damaging mine skills were
    # never main skills (until 2026-12-01).
    if "RemoteMined" in types:
        blocking = blocking - MINE_AURA_TYPES
    if blocking:
        return False
    return True


# Skills a build runs beside its main skill for what they grant: of these only the lines worded as the buff or the
# curse are kept (a herald's own burning damage or summoned minions aren't something it gives the main skill).
BUFF_SKILL_TYPES = {"Aura", "Herald", "Hex", "AppliesCurse", "Banner"}


def is_buff_skill(types, skill_id=None):
    return not is_main_skill(types, skill_id) and bool(BUFF_SKILL_TYPES & set(types))


# "Exerts the next 6 Melee Slam Attacks you perform" (the warcry gems' text): the count, and the attacks it exerts as
# the vocabulary's scope tags (every warcry exerts melee attacks only; Seismic Cry slams, Ancestral Cry strikes).
EXERT_LINE = re.compile(r"^Exerts the next (\d+) (Melee )?(Slam |Strike )?Attacks you perform$", re.IGNORECASE)


def exert_of(stat_text):
    """{"count": N, "requires": [tags]} for a warcry that exerts attacks; None for one that doesn't."""
    for line in split_lines(stat_text):
        match = EXERT_LINE.match(line.strip())
        if match is None:
            continue
        requires = ["attack", "melee"]
        if match.group(3):
            requires.append(match.group(3).strip().lower())
        return {"count": int(match.group(1)), "requires": requires}
    return None


# ---------- effects at every gem level ----------
# The gems' effects are read from their level-20 text. A gem set at another level (a pasted Path of Building build's
# level 1 Cast when Damage Taken, a level 21 Concentrated Effect) has other values: each level's own text (poewiki's
# skill_levels, scripts/build_sources.py gem_texts_by_level) is read the same way, and where its effects are the same
# ones as level 20's (same kind, stat, tags, subject and condition; the n-th of a kind matched to the n-th, since
# the wiki orders a level's lines apart from the lines the same at every level, and a line the same at every level
# may be missing from a level's text) their values are kept per level,
# as "byLevel": index = level, 1 to 40, null where that level's text isn't on the wiki or doesn't line up. Only
# effects whose value changes get one. The generator plans every gem at level 20 and never reads them; the Build
# maker's Path of Building view does (effectsAtGemLevel in public/buildgen.js).
LAST_EFFECT_LEVEL = 40
# An Awakened gem's top level without corruption.
AWAKENED_TOP_LEVEL = 5


def effect_shape(effect):
    shape = dict(effect)
    shape.pop("value", None)
    return json.dumps(shape, sort_keys=True)


def with_values_by_level(effects, texts_by_level, prepare_text):
    if not effects or not texts_by_level:
        return effects
    shapes = [effect_shape(effect) for effect in effects]
    values_by_level = [[None] * (LAST_EFFECT_LEVEL + 1) for _ in effects]
    for level in range(1, LAST_EFFECT_LEVEL + 1):
        text = texts_by_level.get(level)
        if not text:
            continue
        level_effects, _unread = effects_of(prepare_text(text), "level", "level", Coverage())
        matched = matched_by_shape(shapes, level_effects)
        if matched is None:
            continue
        for position, level_effect in enumerate(matched):
            if level_effect is not None:
                values_by_level[position][level] = level_effect.get("value")
    with_levels = []
    for position, effect in enumerate(effects):
        values = values_by_level[position]
        known = [value for value in values if value is not None]
        if not known or all(value == effect.get("value") for value in known):
            with_levels.append(effect)
            continue
        # The level-20 row must say what the gem's own text says: where they disagree (Fork's 9 against 10, Blood
        # and Sand's stances, Awakened Empower, whose levels end at 5) the rows aren't trusted.
        if values[20] is not None and values[20] != effect.get("value"):
            with_levels.append(effect)
            continue
        with_levels.append({**effect, "byLevel": values})
    return with_levels


def matched_by_shape(shapes, level_effects):
    """The level's effects in the order of the level-20 shapes (None for a shape the level's text doesn't have: a
    line the same at every level, which the wiki sometimes keeps only in the gem's whole text), or None when the
    level has an effect level 20 hasn't, so the two don't line up."""
    waiting = {}
    for effect in level_effects:
        waiting.setdefault(effect_shape(effect), []).append(effect)
    matched = []
    for shape in shapes:
        candidates = waiting.get(shape)
        if candidates:
            matched.append(candidates.pop(0))
        else:
            matched.append(None)
    for leftover in waiting.values():
        if leftover:
            return None
    return matched


def planned_level_of(effects):
    """The gem level whose values the effects hold: 20 for most gems; a Greater gem's 3 or an Awakened gem's 5, whose
    text ranges end at their own top level. None when no effect changes with level, or when no level fits."""
    levelled = [effect for effect in effects if effect.get("byLevel")]
    if not levelled:
        return None
    if all(effect["byLevel"][20] == effect.get("value") for effect in levelled):
        return 20
    for level in range(1, LAST_EFFECT_LEVEL + 1):
        if all(effect["byLevel"][level] == effect.get("value") for effect in levelled):
            return level
    return None


def unchanged_text(text):
    return text


def buff_lines_of(text):
    """A buff skill's lines about the buff only (is_buff_line)."""
    return "\n".join(line for line in split_lines(text) if is_buff_line(line))


def read_gems(gems, rules, coverage, texts_by_skill=None):
    texts_by_skill = texts_by_skill or {}
    skills = {}
    supports = {}
    missing_rules = []
    for gem in gems:
        if not gem["current"]:
            continue
        rule = rules.get(gem["skillId"])
        if rule is None:
            missing_rules.append(gem["name"])
            continue
        if gem["isSupport"]:
            effects, unread = effects_of(gem["statText"], "support", "level", coverage)
            effects = with_values_by_level(effects, texts_by_skill.get(gem["skillId"]), unchanged_text)
            planned_level = planned_level_of(effects)
            supports[gem["name"]] = {
                "id": gem["skillId"],
                "allowed": rule["allowed"], "added": rule["added"], "excluded": rule["excluded"],
                "addedMinion": rule["addedMinion"], "gemsOnly": rule["gemsOnly"],
                "ignoreMinionTypes": rule["ignoreMinionTypes"], "weapons": rule["supportWeapons"],
                "attributes": gem["requires"], "level": gem["levelRequirement"],
                "awakened": gem["name"].startswith("Awakened "),
                # Trigger supports (Cast on Death, Cast when Damage Taken...) need a second skill or an event the
                # generator doesn't model yet.
                "trigger": "Triggered" in rule["added"] or "InbuiltTrigger" in rule["added"],
                # An Exceptional gem (the wiki's gem tag): its top level is 3 (Awakened gems 5), which the Path of
                # Building export writes. Not "drop restricted": Elemental Penetration and Block Chance Reduction are
                # drop restricted but go to level 20, and Enlighten is Exceptional but not drop restricted (2026-12-11).
                "exceptional": "Exceptional" in gem["tags"],
                # The cost of a supported skill is multiplied by this, in percent (100 when the wiki has none).
                "costMultiplier": gem.get("costMultiplier") or 100,
                "effects": effects,
            }
            # The level the effects are read at when it isn't 20 (public/buildgen.js, plannedLevelOf). Awakened
            # Empower has no values per level (its wiki rows disagree with its text): its top level, 5.
            if planned_level is not None and planned_level != 20:
                supports[gem["name"]]["plannedLevel"] = planned_level
            elif planned_level is None and gem["name"].startswith("Awakened "):
                supports[gem["name"]]["plannedLevel"] = AWAKENED_TOP_LEVEL
            continue
        if gem["isVaal"]:
            continue
        types = rule.get("types", [])
        weapons = rule.get("weapons", [])
        stat_text = gem["statText"]
        prepare_text = unchanged_text
        if is_buff_skill(types, gem["skillId"]):
            prepare_text = buff_lines_of
        effects, unread = effects_of(prepare_text(stat_text), "skill", "level", coverage)
        effects = with_values_by_level(effects, texts_by_skill.get(gem["skillId"]), prepare_text)
        skills[gem["name"]] = {
            "id": gem["skillId"],
            "types": types, "minionTypes": rule.get("minionTypes", []), "weapons": weapons,
            "twoHandedWeapons": rule.get("twoHandedWeapons", []),
            "tags": skill_tags(types, weapons),
            "damageTypes": damage_types_of(types, effects, gem["statText"]),
            "main": is_main_skill(types, gem["skillId"]),
            "cannotBeSupported": rule["cannotBeSupported"],
            "attributes": gem["requires"], "level": gem["levelRequirement"],
            "castTime": gem["castTime"],
            "effectiveness": gem["effectiveness"],
            "attackSpeedMultiplier": gem["attackSpeedMultiplier"],
            "baseCrit": gem["baseCrit"],
            "transfigured": gem["transfigured"],
            "effects": effects,
        }
        # The skill's own damage at level 20 (the wiki's per-level stats): a hit's base damage by type, the flat damage
        # an attack adds to its weapon's, and a damage over time's base per second. The engine's damage figures start
        # from these (public/buildgen.js, damageBreakdownOf); the power score doesn't read them.
        for field in ("baseDamage", "attackAddedDamage", "baseDotPerSecond", "baseDamageByLevel", "baseDotByLevel",
                      "baseDamagePerCharge", "baseDamagePerChargeByLevel", "corpseLifeShare"):
            if gem.get(field):
                skills[gem["name"]][field] = gem[field]
        if gem.get("reservation"):
            skills[gem["name"]]["reservation"] = gem["reservation"]
        if gem.get("reservationFlat"):
            skills[gem["name"]]["reservationFlat"] = gem["reservationFlat"]
        # A warcry's exerts (2026-12-02): how many of the next attacks it exerts and of which kind, and the lines about
        # those attacks, kept apart from the rest (the engine counts them at the share of attacks this warcry exerts).
        if "Warcry" in types:
            exert = exert_of(gem["statText"])
            if exert is not None:
                exert["effects"] = [effect for effect in effects if "exerted" in (effect.get("tags") or [])]
                skills[gem["name"]]["exert"] = exert
                skills[gem["name"]]["effects"] = [effect for effect in effects if "exerted" not in (effect.get("tags") or [])]
        # A cooldown (seconds) and the uses it stores: they limit how often a trap skill is thrown.
        if gem.get("cooldown"):
            skills[gem["name"]]["cooldown"] = gem["cooldown"]
            skills[gem["name"]]["storedUses"] = gem.get("storedUses") or 1
        # What one use costs at gem level 20, and whether in mana or life; skills without a cost have none here.
        if gem.get("cost"):
            skills[gem["name"]]["cost"] = {"amount": gem["cost"], "type": cost_type_of(gem["costType"])}
    return skills, supports, missing_rules


# ---------- main skills that a unique gives ----------
# Archetypes built around a skill no gem gives: the unique grants or triggers it, and the support gems socketed in
# that unique support it (the game's rule for item-granted skills). Each entry names the unique, the skill's
# GrantedEffects id in GGG's game files (its types come from there) and what the set-up needs besides.
#
# Soulwrest (poewiki): "Trigger Level 25 Summon Phantasm Skill when you Consume a corpse". The Phantasms are the
# build's damage, supported by the gems in the staff's six sockets. The skill isn't a gem, so it takes no socket
# and costs nothing; corpses are made and consumed by other gems, two of them as a player's report has it
# (2026-11-21: "cyclone+desecrate+offering"; Desecrate makes corpses, an Offering consumes one), which take sockets
# the buffs would otherwise have. Its level is the item's, so lines that raise gem levels don't reach it.
UNIQUE_MAIN_SKILLS = [
    {"unique": "Soulwrest", "name": "Summon Phantasm (Soulwrest)", "effectId": "TriggeredSummonGhostOnKill",
     "weapon": "staff", "level": 25, "setupGems": 2, "damageTypes": ["physical"]},
]


def read_unique_main_skills(uniques, rules):
    """The UNIQUE_MAIN_SKILLS whose unique and game-file skill both exist, as main skills like the gems'."""
    unique_names = {unique["name"] for unique in uniques}
    skills = {}
    for spec in UNIQUE_MAIN_SKILLS:
        rule = rules.get(spec["effectId"])
        if spec["unique"] not in unique_names or rule is None or "types" not in rule:
            print(f"  {spec['name']}: no {spec['unique']} or no game-file skill {spec['effectId']}, left out")
            continue
        weapons = [spec["weapon"]]
        skills[spec["name"]] = {
            "id": spec["effectId"],
            "types": rule["types"], "minionTypes": rule["minionTypes"], "weapons": weapons,
            "tags": skill_tags(rule["types"], weapons),
            "damageTypes": spec["damageTypes"],
            "main": True,
            "cannotBeSupported": rule["cannotBeSupported"],
            "attributes": [], "level": 1,
            "castTime": None, "effectiveness": 100.0, "attackSpeedMultiplier": 100.0, "baseCrit": None,
            "transfigured": False,
            "effects": [],
            "grantedBy": spec["unique"],
            "fixedLevel": spec["level"],
            "setupGems": spec["setupGems"],
        }
    return skills


# ---------- passives and uniques ----------
def read_passives(passives, class_of_ascendancy, coverage, anoint_recipes=None):
    """Ascendancy notables, keystones and tree notables from GGG's tree export, and the notables an amulet can be
    anointed with (those with a recipe in the game files, anoint_recipes: name -> its three oils), tree notables and
    blighted ones alike. Bloodline nodes aren't pieces the generator picks."""
    anoint_recipes = anoint_recipes or {}
    ascendancies = {}
    keystones = []
    notables = []
    anointments = []
    for node in passives:
        if node["bloodline"]:
            continue
        if node["anointOnly"]:
            if node["notable"] and node["name"] in anoint_recipes:
                effects, unread = effects_of(node["statText"], "notable", "roll", coverage)
                anointments.append({"name": node["name"], "effects": effects, "oils": anoint_recipes[node["name"]],
                                    "anointOnly": True})
            continue
        if node["ascendancy"]:
            if not node["notable"]:
                continue
            effects, unread = effects_of(node["statText"], "ascendancy", "roll", coverage)
            ascendancy = ascendancies.setdefault(node["ascendancy"], {"class": class_of_ascendancy.get(node["ascendancy"]), "notables": []})
            ascendancy["notables"].append({"name": node["name"], "effects": effects})
            continue
        if node["keystone"]:
            effects, unread = effects_of(node["statText"], "keystone", "roll", coverage)
            keystones.append({"name": node["name"], "effects": effects})
            continue
        effects, unread = effects_of(node["statText"], "notable", "roll", coverage)
        notables.append({"name": node["name"], "effects": effects})
        if node["notable"] and node["name"] in anoint_recipes:
            anointments.append({"name": node["name"], "effects": effects, "oils": anoint_recipes[node["name"]]})
    return ascendancies, keystones, notables, anointments


def attach_ascendancy_extras(ascendancies, extras):
    """The small ascendancy passives (smallPassives, by node id) and a choice notable's options (its choices: Knife in
    the Back and For the Jugular under Assassination Style), for reading a pasted build's allocated ones
    (public/pobdps.js). The generator plans neither, so they stay out of the coverage report."""
    for extra in extras:
        ascendancy = ascendancies.get(extra["ascendancy"])
        if ascendancy is None:
            continue
        effects, unread = effects_of(extra["statText"], "ascendancy small", "roll", NO_COVERAGE)
        if extra["choiceOf"]:
            for notable in ascendancy["notables"]:
                if notable["name"] == extra["choiceOf"]:
                    notable.setdefault("choices", []).append({"id": extra["id"], "name": extra["name"], "effects": effects})
            continue
        if effects:
            ascendancy.setdefault("smallPassives", {})[extra["id"]] = effects


def read_runegrafts(runegrafts, coverage):
    """Each runegraft as a piece the generator can put on an allocated mastery: its name and effects."""
    read = []
    for runegraft in runegrafts:
        effects, unread = effects_of(runegraft["text"], "runegraft", "roll", coverage)
        read.append({"name": runegraft["name"], "effects": effects})
    return read


def read_bloodlines(graphs, coverage):
    """Each bloodline's notables as pieces the generator can pick: a notable's effects with those of the small
    passives on the path to it, and its cost in ascendancy points (the nodes on that path, the free start left out).
    Leaves past a notable (skills it grants, jewel-conditional smalls) aren't offered.
    The small passives on a notable's path are offered on their own too (2026-12-02), named after the notable they
    lead to ("Life (path to Unlight Silhouette)"): a Cyclone Slayer took Unlight Silhouette, whose own lines did nothing
    for it, to reach the 8% life before it (a player's report). Each piece names its node (nodeId) and the nodes before
    it (pathNodeIds), so the generator never takes a notable with a small on its path, which it already counts."""
    bloodlines = {}
    for bloodline, nodes in graphs.items():
        start = next((node_id for node_id, node in nodes.items() if node["start"]), None)
        if start is None:
            continue
        parent = {start: None}
        queue = [start]
        while queue:
            current = queue.pop(0)
            for other in nodes[current]["out"]:
                if other in nodes and other not in parent:
                    parent[other] = current
                    queue.append(other)
        notables = []
        smalls = {}
        for node_id, node in sorted(nodes.items(), key=lambda item: item[1]["name"]):
            if not node["notable"] or node_id not in parent:
                continue
            path = []
            step = node_id
            while step is not None and step != start:
                path.append(step)
                step = parent[step]
            path.reverse()
            effects = []
            for position, step in enumerate(path):
                step_effects, unread = effects_of(nodes[step]["statText"], "bloodline", "roll", coverage)
                effects.extend(step_effects)
                if step != node_id and step not in smalls and effects:
                    smalls[step] = {"name": nodes[step]["name"] + " (path to " + node["name"] + ")", "points": position + 1,
                                    "effects": list(effects), "nodeId": step, "pathNodeIds": path[:position]}
            if effects:
                notables.append({"name": node["name"], "points": len(path), "effects": effects, "nodeId": node_id,
                                 "pathNodeIds": path[:-1]})
        notables.extend(smalls.values())
        if notables:
            notables.sort(key=lambda notable: notable["name"])
            bloodlines[bloodline] = {"notables": notables}
    return bloodlines


def read_flasks(flasks, coverage):
    """Utility flasks with their buff read into effects, and the best life flask. A flask none of whose buff lines
    could be read is left out: the generator can't value it."""
    utility = []
    for flask in flasks["utility"]:
        effects, unread = effects_of(flask["buffText"], "flask", "roll", coverage)
        if not effects:
            continue
        utility.append({"name": flask["name"], "level": flask["level"], "duration": flask["duration"],
                        "chargesMax": flask["chargesMax"], "chargesPerUse": flask["chargesPerUse"], "effects": effects})
    life = flasks["life"]
    return {"utility": utility, "life": {"name": life["name"], "life": life["life"], "duration": life["duration"]} if life else None}


def read_jewels(jewel_mods, large_clusters, coverage, cluster_notables=()):
    """Rare jewel modifiers and large cluster jewel types, read into effects. A modifier or notable none of whose
    lines could be read is left out; a cluster type keeps the notables that were read."""
    mods = []
    seen = set()
    for mod in jewel_mods:
        if mod["statText"] in seen:
            continue
        seen.add(mod["statText"])
        effects, unread = effects_of(mod["statText"], "jewel mod", "roll", coverage)
        if effects:
            # The text without wiki markup ("[[Life]]"), one line per stat, for showing.
            mods.append({"id": mod["id"], "side": mod["side"], "text": "\n".join(split_lines(mod["statText"])), "effects": effects})
    clusters = []
    for cluster in large_clusters:
        small, unread = effects_of(cluster["smallText"], "cluster small", "roll", coverage)
        notables = []
        for notable in cluster["notables"]:
            effects, unread = effects_of(notable["statText"], "cluster notable", "roll", coverage)
            if effects:
                notables.append({"name": notable["name"], "effects": effects})
        if small or notables:
            # tag: the game's id of the cluster's small passive ("affliction_axe_and_sword_damage"), and smallLines its
            # lines: the jewel's enchant, for exporting it to Path of Building (public/pobexport.js).
            clusters.append({"name": cluster["name"], "small": small, "notables": notables,
                             "tag": cluster.get("tag"), "smallLines": split_lines(cluster["smallText"])})
    # Every cluster notable by name (any size), for reading a pasted medium or small cluster jewel. Not counted in the
    # coverage report: the large ones are counted above, and the rest only show in the Path of Building view.
    notables_by_name = {}
    for notable in cluster_notables:
        effects, unread = effects_of(notable["statText"], "cluster notable (any size)", "roll", NO_COVERAGE)
        if effects:
            notables_by_name[notable["name"]] = effects
    return {"mods": mods, "largeClusters": clusters, "notables": notables_by_name}


# GGG's tree export is drawn at 1.2 times the game's jewel radius units since 3.16: the game files' Large radius 1500
# reaches 1800 tree units. (Path of Building's radius tables, 960 / 1440 / 1800 for 800 / 1200 / 1500, agree; it is
# a check, not the source.)
TREE_UNITS_PER_RADIUS_UNIT = 1.2
def jewel_radii_on_tree(radii):
    """Every jewel size's radius and ring in tree units, for the planner's areas (public/buildradius.js)."""
    sizes = {}
    for size, entry in radii.items():
        sizes[size] = {"radius": round(entry["radius"] * TREE_UNITS_PER_RADIUS_UNIT),
                       "ringInner": round(entry["ringInner"] * TREE_UNITS_PER_RADIUS_UNIT),
                       "ringOuter": round(entry["ringOuter"] * TREE_UNITS_PER_RADIUS_UNIT)}
    return sizes


# Timeless jewels conquer passives in a Large radius.
TIMELESS_RADIUS = "Large"


def read_timeless(timeless_keystones, timeless_jewels, radii, tree_keystone_names, conquest_sources, coverage):
    """The keystones timeless jewels grant, grouped by jewel: a timeless jewel in a socket turns a keystone in its
    radius into one of its conquerors' keystones. Keystones of a family no jewel here brings (the Abyss ones) and
    keystones none of whose lines could be read are left out, and so are keystones the tree has anyway (the wiki
    files Glancing Blows, Eternal Youth, The Agnostic and Wind Dancer under a family too)."""
    jewel_of_family = {jewel["family"]: jewel["name"] for jewel in timeless_jewels}
    jewels = {}
    for keystone in timeless_keystones:
        jewel_name = jewel_of_family.get(keystone["jewel"])
        if jewel_name is None or keystone["name"] in tree_keystone_names:
            continue
        effects, unread = effects_of(keystone["statText"], "timeless keystone", "roll", coverage)
        if not effects:
            continue
        entry = jewels.setdefault(jewel_name, {"name": jewel_name, "family": keystone["jewel"], "keystones": []})
        entry["keystones"].append({"name": keystone["name"], "effects": effects})
    # What each jewel does to the small passives and notables in its radius, for a typical seed (scripts/timeless_conquest.py).
    conquests = conquests_of(conquest_sources, lambda line: effects_of(line, "timeless passive", "roll", coverage))
    for entry in jewels.values():
        if entry["family"] in conquests:
            entry["conquest"] = conquests[entry["family"]]
    radius = radii.get(TIMELESS_RADIUS, {}).get("radius")
    return {"radius": round(radius * TREE_UNITS_PER_RADIUS_UNIT) if radius else None,
            "jewels": sorted(jewels.values(), key=lambda jewel: jewel["name"])}


# "Has no Sockets", "Has 1 Socket", "Has 6 Sockets": a unique with a fixed number of sockets (Kaom's Heart has none,
# so no six-link in the body). These are local lines, left out of the effects, so they are kept as a field.
FIXED_SOCKETS = re.compile(r"^Has (no|\d+) Sockets?$", flags=re.IGNORECASE)


def fixed_sockets_of(text):
    for line in split_lines(text):
        match = FIXED_SOCKETS.match(line.strip())
        if match:
            if match.group(1).lower() == "no":
                return 0
            return int(match.group(1))
    return None


# "Has 4 Abyssal Sockets" (Wraithlord), "Has 1 Abyssal Socket" (Darkness Enthroned): sockets that take abyss jewels
# only. Also local and left out of the effects, so kept as a field: the generator plans an abyss jewel in each
# (public/buildgen.js, abyssJewelsOf), and Wraithlord counts the Ghastly Eye ones as extra spectres.
ABYSSAL_SOCKETS = re.compile(r"^Has (\d+) Abyssal Sockets?$", flags=re.IGNORECASE)


def abyssal_sockets_of(text):
    for line in split_lines(text):
        match = ABYSSAL_SOCKETS.match(line.strip())
        if match:
            return int(match.group(1))
    return None


# poewiki's table of random modifiers ("<Random Keystone>", "<Two or Three random aura modifiers>"): the item rolls one
# or a few of the alternatives listed, separated by <hr>. They were read as if the item had every one of them, so Skin
# of the Lords carried all 49 keystones at once (it was in half the generated builds) and Sublime Vision every aura
# bonus. The table is left out of the reading; the item's other lines are read as usual (2026-11-23).
RANDOM_MODIFIER_TABLE = re.compile(r'<table class="random-modifier-stats.*?</table>', flags=re.DOTALL)
RANDOM_ALTERNATIVE_SEPARATOR = re.compile(r"<hr[^>]*>")
# Uniques that roll exactly one keystone, which players buy for the keystone they want: each keystone is a version of
# the unique of its own ("Skin of the Lords (Iron Reflexes)"), named apart so cards rebuild the right one, with the
# keystone's effects as the tree reads them. baseName is the item, for prices and for wearing only one.
KEYSTONE_CHOICE_UNIQUES = {"Skin of the Lords"}


def random_alternatives(text):
    """The alternatives listed in the text's random modifier tables, each as the names it links (wiki markup gone)."""
    alternatives = []
    for table in RANDOM_MODIFIER_TABLE.findall(text or ""):
        body = re.sub(r"^.*?<td>", "", table, flags=re.DOTALL)
        body = re.sub(r"</td>.*$", "", body, flags=re.DOTALL)
        for piece in RANDOM_ALTERNATIVE_SEPARATOR.split(body):
            alternatives.append(split_lines(piece))
    return alternatives


# "+600 Strength and Intelligence Requirement" (Garb of the Ephemeral) raises the item's own requirements, which the
# wiki's required_* fields leave at the base's. The line reads as minor (it is no effect), so it is added here.
ATTRIBUTE_REQUIREMENT_LINE = re.compile(
    r"^\+(\d+) (Strength|Dexterity|Intelligence)(?: and (Strength|Dexterity|Intelligence))? Requirements?$")
ATTRIBUTE_KEY = {"Strength": "str", "Dexterity": "dex", "Intelligence": "int"}


def requirements_with_lines(requirements, text):
    """The item's attribute requirements with its "+N <attribute> Requirement" lines added."""
    raised = dict(requirements)
    for line in split_lines(text):
        match = ATTRIBUTE_REQUIREMENT_LINE.match(line)
        if not match:
            continue
        amount = int(match.group(1))
        for attribute in (match.group(2), match.group(3)):
            if attribute:
                key = ATTRIBUTE_KEY[attribute]
                raised[key] = raised.get(key, 0) + amount
    return raised


# An attack weapon's local lines, as weapon stats: its physical damage (increased and flat), attack speed and crit
# chance (increased and flat), and its flat elemental or chaos damage as added attack damage (it hits with the weapon;
# "weaponHand" marks it as that hand's own, so a dual-wielded weapon's counts for half the hits).
LOCAL_PHYSICAL_INCREASED = re.compile(r"^([\d.]+)% increased Physical Damage$")
LOCAL_FLAT_DAMAGE = re.compile(r"^Adds ([\d.]+) to ([\d.]+) (" + DAMAGE_TYPE_LABEL_PATTERN + r") Damage$")
LOCAL_ATTACK_SPEED = re.compile(r"^([\d.]+)% increased Attack Speed$")
LOCAL_CRIT_INCREASED = re.compile(r"^([\d.]+)% increased Critical Strike Chance$")
LOCAL_CRIT_FLAT = re.compile(r"^\+([\d.]+)% to Critical Strike Chance$")


def attack_weapon_local_effects(line):
    """The weapon stats of one local line of an attack weapon, or None when it isn't one this knows."""
    match = LOCAL_PHYSICAL_INCREASED.match(line)
    if match:
        return [{"kind": "increased", "stat": "weaponPhysical", "value": float(match.group(1)), "local": True}]
    match = LOCAL_FLAT_DAMAGE.match(line)
    if match:
        average = (float(match.group(1)) + float(match.group(2))) / 2
        damage_type = match.group(3).lower()
        if damage_type == "physical":
            return [{"kind": "flat", "stat": "weaponPhysical", "value": round(average, 2), "local": True}]
        return [{"kind": "added", "stat": "damage", "tags": ["attack", damage_type], "value": round(average, 2),
                 "weaponHand": True}]
    match = LOCAL_ATTACK_SPEED.match(line)
    if match:
        return [{"kind": "increased", "stat": "weaponAttackSpeed", "value": float(match.group(1)), "local": True}]
    match = LOCAL_CRIT_INCREASED.match(line)
    if match:
        return [{"kind": "increased", "stat": "weaponCrit", "value": float(match.group(1)), "local": True}]
    match = LOCAL_CRIT_FLAT.match(line)
    if match:
        return [{"kind": "flat", "stat": "weaponCrit", "value": float(match.group(1)), "local": True}]
    return None


# A unique weapon's own hit: its base's damage, speed and crit with its local lines at the middle of their rolls. Its
# local lines used to be left out on the view that a good rare gives about as much, and the engine counted every
# unique weapon as hitting like its reference rare; then The Grey Spire (a staff without physical damage lines, with
# 350% increased global damage) carried that 350% on top of a rare's hit and melee builds took staves for it
# (2026-11-25). The engine weighs this hand against the reference rare as it does a solved one.
ROLL_RANGE = re.compile(r"\((-?[\d.]+)-(-?[\d.]+)\)")


def middle_of_rolls(line):
    """The line with each "(a-b)" roll replaced by its middle, as the game would show one roll."""
    def middle(match):
        value = (float(match.group(1)) + float(match.group(2))) / 2
        return f"{value:g}"
    return ROLL_RANGE.sub(middle, line)


def weapon_hand_of(unique, text, base_stats):
    """The unique weapon's hand for the engine, or None when its base isn't a known weapon base."""
    base = base_stats.get(unique["base"])
    if unique["category"] not in WEAPON_CLASSES or base is None:
        return None
    hand = dict(base)
    hand.update({"physicalFlat": 0, "physicalIncreased": 0, "attackSpeedIncreased": 0, "critIncreased": 0, "critFlat": 0})
    for line in split_lines(text):
        effects = attack_weapon_local_effects(middle_of_rolls(line))
        for effect in effects or []:
            if effect["stat"] == "weaponPhysical" and effect["kind"] == "flat":
                hand["physicalFlat"] += effect["value"]
            elif effect["stat"] == "weaponPhysical":
                hand["physicalIncreased"] += effect["value"]
            elif effect["stat"] == "weaponAttackSpeed":
                hand["attackSpeedIncreased"] += effect["value"]
            elif effect["stat"] == "weaponCrit" and effect["kind"] == "increased":
                hand["critIncreased"] += effect["value"]
            elif effect["stat"] == "weaponCrit":
                hand["critFlat"] += effect["value"]
    return hand


# "Implicit Modifier Magnitudes are Doubled" (The Grey Spire: 50% chance to block, not 25%) and "(80-100)% increased
# Implicit Modifier magnitudes" scale the item's implicit lines. Read as nothing, the implicit counted once.
IMPLICIT_DOUBLED = re.compile(r"^Implicit Modifier Magnitudes are Doubled$", re.IGNORECASE)
IMPLICIT_INCREASED = re.compile(r"^([\d.]+)% increased Implicit Modifier magnitudes$", re.IGNORECASE)


def implicit_magnitude_of(text):
    """How much the item's lines scale its implicit: 1 when they don't."""
    factor = 1.0
    for line in split_lines(text):
        line = middle_of_rolls(line)
        if IMPLICIT_DOUBLED.match(line):
            factor *= 2
        match = IMPLICIT_INCREASED.match(line)
        if match:
            factor *= 1 + float(match.group(1)) / 100
    return factor


def scaled_implicit_effects(implicit_text, explicit_text, category, coverage):
    """The implicit's effects (its random modifier tables left out), scaled by the item's implicit magnitude lines."""
    effects, unread = effects_of(implicit_text, "unique", "roll", coverage, category)
    factor = implicit_magnitude_of(explicit_text)
    if factor != 1:
        for effect in effects:
            if effect.get("value") is not None:
                effect["value"] = round(effect["value"] * factor, 2)
    return effects, unread


# poewiki names melee weapon classes "One-Handed Sword", "Two-Handed Axe"; GGG's item class ids, which the
# categories here and the generator's slots use, are "One Hand Sword", "Two Hand Axe". Under the wiki's names the 119
# sword, axe and mace uniques had no slot, so the generator never held one, and their local lines were read as global
# ones (Starforge's increased physical damage as the character's) (2026-11-25).



def unique_item_text(implicit_text, explicit_text):
    """The item's lines as the game shows them, for a Path of Building export (public/pobexport.js, 2026-12-01):
    PoB reads a unique's stats only from its text, not from its own list. Rolls stay as ranges ("(60-80)"), which
    PoB sets to their middle; lines from a random modifier table (one of several) are left out, and a version made
    here (a keystone, a ring, a stance) adds its own line where the version functions name it."""
    return {"implicit": split_lines(implicit_text), "explicit": split_lines(explicit_text)}


# ---------- unique utility flasks ----------
# A unique utility flask is a flask: its buff lasts its base flask's duration (Replica Rumi's Concoction is a Granite
# Flask) changed by its own duration lines, and the engine counts the buff for the share of a fight it is up, like a
# utility flask (flaskUptime in public/buildgen.js). Its own duration and charges lines are about the flask, not the
# skill: "90% reduced Duration" was read as skill duration (2026-12-01, a player's report). Its "during Effect"
# lines are the buff; Sin's Rebirth's "Unholy Might during Effect" had read as always on.
FLASK_LOCAL_DURATION = re.compile(r"^(\(?[\d.]+(?:-[\d.]+)?\)?)% (increased|reduced|more|less) Duration$")
FLASK_LOCAL_CHARGES_PER_USE = re.compile(r"^(\(?[\d.]+(?:-[\d.]+)?\)?)% (increased|reduced) Charges per use$")


def rolled_number(text):
    """The middle of a rolled number ("(30-15)" is 22.5), or the number."""
    numbers = [float(number) for number in re.findall(r"[\d.]+", text)]
    return sum(numbers) / len(numbers)


def unique_flask_of(explicit_text, base, category, coverage):
    """A unique utility flask's own figures and buff: {duration, chargesMax, chargesPerUse, effects} and the effects
    of its lines that aren't about the flask or its buff (always on), and the lines left unread. None for a flask
    whose base isn't a utility flask the data has."""
    if base is None:
        return None
    increased_duration = 0.0
    more_duration = 1.0
    increased_charges_per_use = 0.0
    buff_effects = []
    other_effects = []
    unread = []
    for line in split_lines(explicit_text):
        duration_match = FLASK_LOCAL_DURATION.match(line)
        charges_match = FLASK_LOCAL_CHARGES_PER_USE.match(line)
        if duration_match:
            value = rolled_number(duration_match.group(1))
            word = duration_match.group(2)
            if word == "increased":
                increased_duration += value
            elif word == "reduced":
                increased_duration -= value
            elif word == "more":
                more_duration *= 1 + value / 100
            else:
                more_duration *= 1 - value / 100
            coverage.count("unique", line, True)
            continue
        if charges_match:
            value = rolled_number(charges_match.group(1))
            if charges_match.group(2) == "increased":
                increased_charges_per_use += value
            else:
                increased_charges_per_use -= value
            coverage.count("unique", line, True)
            continue
        effects, line_unread = effects_of(line, "unique", "roll", coverage, category)
        unread.extend(line_unread)
        if "during effect" in line.lower():
            for effect in effects:
                buff_effect = dict(effect)
                if buff_effect.get("condition") == "flask":
                    buff_effect["condition"] = None
                buff_effects.append(buff_effect)
        else:
            other_effects.extend(effects)
    duration = base["duration"] * max(0.0, 1 + increased_duration / 100) * more_duration
    charges_per_use = base["chargesPerUse"] * max(0.0, 1 + increased_charges_per_use / 100)
    flask = {"base": base["name"], "duration": round(duration, 3), "chargesMax": base["chargesMax"],
             "chargesPerUse": round(charges_per_use, 2), "effects": buff_effects}
    return flask, other_effects, unread


def read_uniques(uniques, coverage, keystones, base_stats, jewel_radii=None, flask_bases=None):
    keystone_effects = {keystone["name"]: keystone["effects"] for keystone in keystones}
    jewel_radii = jewel_radii or {}
    flask_bases = flask_bases or {}
    read = []
    for wiki_unique in uniques:
        if not wiki_unique["current"]:
            continue
        unique = dict(wiki_unique)
        unique["category"] = CLASS_OF_WIKI_NAME.get(unique["category"], unique["category"])
        combined = "\n".join(part for part in (unique["implicitText"], unique["explicitText"]) if part)
        alternatives = random_alternatives(combined)
        fixed_text = RANDOM_MODIFIER_TABLE.sub("", combined)
        implicit_text = RANDOM_MODIFIER_TABLE.sub("", unique["implicitText"] or "")
        explicit_text = RANDOM_MODIFIER_TABLE.sub("", unique["explicitText"] or "")
        item_text = unique_item_text(implicit_text, explicit_text)
        implicit_effects, implicit_unread = scaled_implicit_effects(implicit_text, explicit_text, unique["category"], coverage)
        radius = radius_of_jewel(unique, jewel_radii, explicit_text, alternatives, coverage)
        if radius is not None:
            explicit_text = "\n".join(radius["otherLines"])
        unique_flask = None
        if unique["category"] == "Utility Flask":
            unique_flask = unique_flask_of(explicit_text, flask_bases.get(unique["base"]), unique["category"], coverage)
        if unique_flask is not None:
            explicit_effects = unique_flask[1]
            unread = unique_flask[2]
        else:
            explicit_text, keystone_grant_effects = with_granted_keystones(explicit_text, keystone_effects, coverage)
            explicit_effects, unread = effects_of(explicit_text, "unique", "roll", coverage, unique["category"])
            explicit_effects = keystone_grant_effects + explicit_effects
        effects = implicit_effects + explicit_effects
        unread = implicit_unread + unread
        entry = {
            "name": unique["name"], "category": unique["category"], "base": unique["base"],
            "level": unique["levelRequirement"], "requirements": requirements_with_lines(unique["requirements"], fixed_text),
            "effects": effects,
            "text": item_text,
        }
        if unique_flask is not None:
            entry["flask"] = unique_flask[0]
        if unique.get("version"):
            # One of several current versions of the item (scripts/build_sources.py, normalise_uniques): named apart,
            # with the item's name as baseName for its price and so that a build wears only one of them.
            entry["name"] = f"{unique['name']} ({unique['version']})"
            entry["baseName"] = unique["name"]
            entry["version"] = unique["version"]
        sockets = fixed_sockets_of(fixed_text)
        if sockets is not None:
            entry["sockets"] = sockets
        abyssal_sockets = abyssal_sockets_of(explicit_text) or abyssal_sockets_of(unique["implicitText"] or "")
        if abyssal_sockets:
            entry["abyssalSockets"] = abyssal_sockets
        hand = weapon_hand_of(unique, fixed_text, base_stats)
        if hand is not None:
            entry["weaponHand"] = hand
        local_defences = local_defences_of(unique["category"], fixed_text)
        if local_defences is not None:
            entry["localDefences"] = local_defences
            # Its base's own defences (poewiki's armours table, at their average): the engine puts its local lines on
            # them (public/buildgen.js, uniqueDefenceEffectsOf).
            base_defences = ARMOUR_BASE_DEFENCES().get(unique["base"])
            if base_defences is not None:
                entry["baseDefences"] = base_defences
        if alternatives:
            entry["randomModifiersLeftOut"] = len(alternatives)
        if radius is not None:
            read.extend(radius_jewel_versions(entry, radius, keystone_effects))
            continue
        if unique["name"] in KEYSTONE_CHOICE_UNIQUES:
            read.extend(keystone_versions(entry, alternatives, keystone_effects))
            continue
        if names_stances(fixed_text):
            read.extend(stance_versions(entry, fixed_text, unique["category"]))
            continue
        if entry.get("sockets") == 1 and names_socket_colours(fixed_text):
            read.extend(socket_colour_versions(entry, fixed_text, unique["category"]))
            continue
        read.append(entry)
    return read


# ---------- jewels that work on the passives in their radius (scripts/radius_jewels.py) ----------
# The rules' own stats are read with a coverage of their own: each radius line is counted once, as read.
RADIUS_RULE_COVERAGE = Coverage()
# Thread of Hope's ring is a roll the item names ("Only affects Passives in Large Ring"): one version per ring, like
# Skin of the Lords' keystones. The ring sizes are the game files' (PassiveJewelRadii).
THREAD_OF_HOPE_RINGS = [("Small", "Small"), ("Medium", "Medium"), ("Large", "Large"), ("VeryLarge", "Very Large"),
                        ("Massive", "Massive")]
# Impossible Escape names a random keystone, round which its area lies: one version per keystone of the tree.
KEYSTONE_AREA_UNIQUES = {"Impossible Escape"}
# The Light of Meaning rolls one "Passive Skills in Radius also grant ..." line: one version per line.
RADIUS_LINE_CHOICE_UNIQUES = {"The Light of Meaning"}


def read_radius_rule_text(text):
    return effects_of(text, "radius rule", "roll", RADIUS_RULE_COVERAGE)


def radius_of_jewel(unique, jewel_radii, explicit_text, alternatives, coverage):
    """A unique jewel's radius and the rules its radius lines describe, or None for a jewel without a radius, one none
    of whose radius lines could be read (it stays an ordinary unique, as before), and a timeless jewel (those are
    read_timeless's). otherLines are the lines left for the usual reading."""
    size = jewel_radii.get(unique["name"], {}).get("radius")
    if size is None or "Historic" in explicit_text:
        return None
    lines = split_lines(explicit_text)
    rules, other_lines = radius_rules_of(lines, read_radius_rule_text)
    choices = []
    if unique["name"] in RADIUS_LINE_CHOICE_UNIQUES:
        for alternative in alternatives:
            choice_rules, unread_lines = radius_rules_of(alternative, read_radius_rule_text)
            if choice_rules and not unread_lines:
                choices.append({"text": alternative[0], "rules": choice_rules})
    if not rules and not choices:
        return None
    for line in lines:
        if line not in other_lines:
            coverage.count("unique", line, True)
    limit = jewel_radii[unique["name"]].get("limit")
    return {"size": size, "rules": rules, "choices": choices, "otherLines": other_lines,
            "limit": int(limit) if limit and limit.isdigit() else None}


# The radius lines a pasted jewel can carry that its unique's wiki text doesn't (a Foulborn mutation: Unnatural
# Instinct granting unallocated notables), in both node kinds.
MUTATED_RADIUS_LINES = [
    "Grants all bonuses of Unallocated {kind} Passive Skills in Radius",
    "Allocated {kind} Passive Skills in Radius grant nothing",
    "{kind} Passive Skills in Radius grant nothing",
]


def radius_line_rules(uniques):
    """Every radius line of the unique jewels with a radius, and the mutated wordings, with the rule it describes: for
    the Path of Building view (public/pobdps.js), which reads a pasted Foulborn jewel's own lines with them, so the
    rules are read here once, by scripts/radius_jewels.py."""
    lines = []
    for unique in uniques:
        if not unique.get("radius"):
            continue
        lines.extend(split_lines("\n".join(unique["text"]["explicit"])))
    for template in MUTATED_RADIUS_LINES:
        for kind in ("Small", "Notable"):
            lines.append(template.format(kind=kind))
    rules = {}
    for line in lines:
        rule = rule_of_line(line, read_radius_rule_text)
        if isinstance(rule, dict):
            rules[line] = rule
    return rules


def radius_jewel_versions(entry, radius, keystone_effects):
    """The jewel as the planner places it. entry["radius"] holds its area and its rules: {size} in the game's size
    names, a ring instead ({ring}, Thread of Hope), or a size round a keystone ({size, around}, Impossible Escape). A
    jewel whose area or radius line is a roll comes in one version per roll."""
    base = dict(entry)
    base["radius"] = {"size": radius["size"], "rules": radius["rules"]}
    if radius["limit"] is not None:
        base["limit"] = radius["limit"]
    if entry["name"] == "Thread of Hope":
        versions = []
        for ring, label in THREAD_OF_HOPE_RINGS:
            version = version_of(base, label + " Ring")
            with_text_line(version, f"Only affects Passives in {label} Ring")
            version["radius"] = {"ring": ring, "rules": radius["rules"]}
            versions.append(version)
        return versions
    if entry["name"] in KEYSTONE_AREA_UNIQUES:
        versions = []
        for keystone in sorted(keystone_effects):
            version = version_of(base, keystone)
            with_text_line(version, f"Passives in Radius of {keystone} can be Allocated without being connected to your tree")
            version["radius"] = {"size": radius["size"], "around": keystone, "rules": radius["rules"]}
            versions.append(version)
        return versions
    if radius["choices"]:
        versions = []
        for choice in radius["choices"]:
            version = version_of(base, choice["text"].replace("Passive Skills in Radius also grant ", ""))
            with_text_line(version, choice["text"])
            version["radius"] = {"size": radius["size"], "rules": radius["rules"] + choice["rules"]}
            versions.append(version)
        return versions
    return [base]


def with_text_line(version, line):
    """The version's own rolled line added to its item text (unique_item_text), which leaves the roll's table out."""
    if "text" not in version:
        return
    # The wiki's Thread of Hope shows one ring as an example; the version's ring replaces it.
    kept = [old for old in version["text"]["explicit"] if not (RING_LINE.match(old) and RING_LINE.match(line))]
    version["text"] = {"implicit": list(version["text"]["implicit"]), "explicit": kept + [line]}


RING_LINE = re.compile(r"^Only affects Passives in .+ Ring$")


def version_of(base, variant):
    version = dict(base)
    version.pop("randomModifiersLeftOut", None)
    version["name"] = f"{base['name']} ({variant})"
    version["baseName"] = base.get("baseName", base["name"])
    version["variant"] = variant
    return version


# "+(100-200) to Maximum Life per Red Socket" (The Pariah): the item's own sockets, and it has one, so a player gets
# exactly one of its colour lines, picked by the colour of that socket. They were read as "per stack" at three stacks
# each (450 life, mana and energy shield at once), and The Pariah sat in 49% of builds (2026-11-25). Each colour is a
# version of its own, like Skin of the Lords' keystones, with that line counted once and the others left out. Only for
# one-socket items: on Crown of the Tyrant or Scaeva the colours of several sockets add up.
SOCKET_COLOUR_LINE = re.compile(r" per (Red|Green|Blue|White) Socket$")


def names_socket_colours(text):
    for line in split_lines(text):
        if SOCKET_COLOUR_LINE.search(line):
            return True
    return False


def socket_colour_versions(entry, text, category):
    """One version of the unique per socket colour its lines name. The item's lines were counted in the coverage
    already, so the versions are read with a coverage of their own."""
    lines = split_lines(text)
    colours = []
    for line in lines:
        match = SOCKET_COLOUR_LINE.search(line)
        if match and match.group(1) not in colours:
            colours.append(match.group(1))
    versions = []
    for colour in colours:
        kept = []
        for line in lines:
            match = SOCKET_COLOUR_LINE.search(line)
            if match is None:
                kept.append(line)
            elif match.group(1) == colour:
                kept.append(line[:match.start()])
        effects, unread = effects_of("\n".join(kept), "unique", "roll", Coverage(), category)
        version = dict(entry)
        version["name"] = f"{entry['name']} ({colour} socket)"
        version["baseName"] = entry["name"]
        version["variant"] = f"{colour} socket"
        version["effects"] = effects
        versions.append(version)
    return versions


# Doppelgänger Guise's Unhinge is a buff the player keeps on (Insane) or off (Sane), with a 5-second cooldown between
# (poedb: "Grants Insanity", Buff, HasReservation): a build is one or the other, not each half the time. Its "while
# Sane" lines (30-40% less Physical and Chaos Damage Taken, regeneration when hit) and "while Insane" lines (40-60%
# more Critical Strike Chance) were read as conditions that hold half the time, which halved both. Each stance is a
# version of the item of its own, with that stance's lines counted in full and the other's left out (2026-12-01).
STANCE_LINE = re.compile(r" while (Sane|Insane)$")


def names_stances(text):
    stances = set()
    for line in split_lines(text):
        match = STANCE_LINE.search(line)
        if match:
            stances.add(match.group(1))
    return stances == {"Sane", "Insane"}


def stance_versions(entry, text, category):
    """One version of the unique per stance, its lines read without "while Sane"/"while Insane"."""
    lines = split_lines(text)
    versions = []
    for stance in ("Sane", "Insane"):
        kept = []
        for line in lines:
            match = STANCE_LINE.search(line)
            if match is None:
                kept.append(line)
            elif match.group(1) == stance:
                kept.append(line[:match.start()])
        effects, unread = effects_of("\n".join(kept), "unique", "roll", Coverage(), category)
        version = dict(entry)
        version["name"] = f"{entry['name']} ({stance})"
        version["baseName"] = entry.get("baseName", entry["name"])
        version["version"] = stance
        version["effects"] = effects
        versions.append(version)
    return versions


def with_granted_keystones(text, keystone_effects, coverage):
    """A unique's line that is a keystone's name ("Blood Magic" on Malachai's Simula, "Immortal Ambition" on Soul
    Tether) grants that keystone: the line becomes the keystone's effects, as Skin of the Lords' versions get theirs.
    These lines were unread until 2026-12-04, so 15 uniques had neither the keystone's gain nor its cost. Returns the
    text without those lines and the effects they grant."""
    kept = []
    granted = []
    for line in split_lines(text):
        if line in keystone_effects:
            granted.extend(keystone_effects[line])
            coverage.count("unique", line, True)
        else:
            kept.append(line)
    return "\n".join(kept), granted


def keystone_versions(entry, alternatives, keystone_effects):
    """One version of a keystone-rolling unique per keystone the tree reads."""
    versions = []
    for lines in alternatives:
        if len(lines) != 1 or lines[0] not in keystone_effects:
            continue
        keystone = lines[0]
        version = dict(entry)
        version.pop("randomModifiersLeftOut", None)
        version["name"] = f"{entry['name']} ({keystone})"
        version["baseName"] = entry["name"]
        version["variant"] = keystone
        version["effects"] = entry["effects"] + keystone_effects[keystone]
        with_text_line(version, keystone)
        versions.append(version)
    return versions


# The planner's budget: a level 92 character with every quest point. Ascendancy points are separate. The level goes
# in the tree file too, for the Path of Building export (public/pobexport.js).
TREE_POINT_BUDGET = 110
TREE_CHARACTER_LEVEL = 92


def read_tree_graph(graph, coverage):
    """public/data/builds/tree-poe1.json: every allocatable main-tree node with its effects and neighbours, for the
    tree planner (public/buildtree.js). Kinds: s small, n notable, k keystone, j jewel socket, c class start.
    s is GGG's own wording of the node, shown when hovering it on the drawn tree; the planner reads only e."""
    kind_letter = {"small": "s", "notable": "n", "keystone": "k", "jewel": "j", "start": "c"}
    source_of_kind = {"small": "tree small", "notable": "notable", "keystone": "keystone"}
    nodes = {}
    for node_id, node in graph["nodes"].items():
        effects = []
        if node["kind"] in source_of_kind and node["statText"]:
            effects, unread = effects_of(node["statText"], source_of_kind[node["kind"]] + " (tree)", "roll", coverage)
        entry = {"t": kind_letter[node["kind"]], "l": node["neighbours"]}
        if node["name"]:
            entry["n"] = node["name"]
        if effects:
            entry["e"] = effects
        if node["statText"]:
            entry["s"] = node["statText"]
        if node.get("largeCluster"):
            entry["c"] = 1  # a socket that takes a large cluster jewel
        if node.get("clusterRing"):
            entry["cr"] = node["clusterRing"]  # where a large cluster's passives are drawn
        if node.get("position"):
            position = node["position"]
            entry["p"] = [position["x"], position["y"], position["group"], position["orbit"]]  # for drawing the tree
        nodes[node_id] = entry
    masteries = {}
    for node_id, mastery in graph["masteries"].items():
        masteries[node_id] = {"n": mastery["name"], "on": mastery["unlockedBy"]}
        if mastery.get("position"):
            masteries[node_id]["p"] = list(mastery["position"])
    mastery_options = read_mastery_options(graph["masteryOptions"], coverage)
    return {"budget": TREE_POINT_BUDGET, "level": TREE_CHARACTER_LEVEL, "starts": graph["starts"], "nodes": nodes, "masteries": masteries,
            "groups": graph["groups"], "orbitRadii": graph["orbitRadii"],
            "masteryOptions": mastery_options, "pob": graph.get("pob")}


def pob_tree_version(patch, ruthless=False):
    """Path of Building's name for the tree of a patch ("3.30.0.4" -> "3_30", Ruthless "3_30_ruthless"; its
    GameVersions.lua). Without it PoB opens an export on its 3.6 tree."""
    parts = str(patch or "").split(".")
    if len(parts) < 2 or not parts[0].isdigit() or not parts[1].isdigit():
        return None
    version = parts[0] + "_" + parts[1]
    if ruthless:
        version = version + "_ruthless"
    return version


def read_mastery_options(options_of_type, coverage):
    """Each mastery type's options with their effects (i id, s GGG's stat text for showing, e effects). An option
    none of whose lines could be read is left out: the planner can't value it."""
    read = {}
    for name, options in options_of_type.items():
        kept = []
        for option in options:
            if not option["statText"]:
                continue
            effects, unread = effects_of(option["statText"], "mastery (tree)", "roll", coverage)
            if effects:
                kept.append({"i": option["id"], "s": option["statText"], "e": effects})
        if kept:
            read[name] = kept
    return read


# An abyss jewel mod's family: its id without the tier number ("AbyssFlatEnergyShieldJewel4" -> "...Jewel").
ABYSS_MOD_TIER = re.compile(r"\d+_*$")


def read_abyss_jewels(mods_by_base, coverage):
    """mechanics-poe1.json's jewels.abyss: for each eye jewel, one mod per family at the tier below its best (the
    generator's gear level, as for rare items; the only tier when there is one), read by the vocabulary."""
    abyss = {}
    for base, mods in mods_by_base.items():
        families = {}
        for mod in mods:
            family = ABYSS_MOD_TIER.sub("", mod["id"] or "")
            families.setdefault(family, []).append(mod)
        read = []
        for family in sorted(families):
            tiers = sorted(families[family], key=lambda mod: mod["level"])
            chosen = tiers[-2] if len(tiers) >= 2 else tiers[-1]
            effects, _ = effects_of(chosen["statText"], "abyss jewel mod", "roll", coverage)
            if effects:
                # The text without wiki markup, one line per stat, for showing (as read_jewels does).
                read.append({"text": "\n".join(split_lines(chosen["statText"])), "side": chosen["side"], "effects": effects})
        abyss[base] = read
    return abyss


def read_spectres(coverage):
    """public/data/builds/mechanics-poe1.json's "spectres": the named spectres of scripts/spectre_monsters.py, their
    aura lines read by the vocabulary like any other line."""
    support = []
    for monster in SUPPORT_SPECTRES:
        effects = [dict(found) for found in monster.get("effects", [])]
        if monster.get("lines"):
            read, _ = effects_of("\n".join(monster["lines"]), "spectre", "roll", coverage)
            effects.extend(read)
        entry = {"name": monster["name"], "effects": effects, "source": monster["source"]}
        if monster.get("sameAuraAs"):
            entry["sameAuraAs"] = monster["sameAuraAs"]
        support.append(entry)
    main_spectres = [dict(monster) for monster in MAIN_SPECTRES]
    return {"main": main_spectres, "support": support}


def write_ruthless(patch, refresh):
    """public/data/builds/ruthless-poe1.json and tree-poe1-ruthless.json: Ruthless's own passives, read by the same
    vocabulary. Their coverage is counted apart, so the main report stays the main game's."""
    ruthless = ruthless_sources(refresh)
    coverage = Coverage()
    ascendancies, keystones, notables, anointments = read_passives(ruthless["passives"], ruthless["classOfAscendancy"], coverage)
    bloodlines = read_bloodlines(ruthless["bloodlineGraphs"], coverage)
    tree = read_tree_graph(ruthless["treeGraph"], coverage)
    tree["patch"] = patch
    if tree.get("pob"):
        tree["pob"]["treeVersion"] = pob_tree_version(patch, ruthless=True)
    write_utf8(RUTHLESS_TREE_OUT, json.dumps(tree, ensure_ascii=False, separators=(",", ":")))
    data = {"patch": patch, "built": time.strftime("%Y-%m-%d"),
            "source": "GGG's Ruthless passive tree export (ruthless.json); effects read by scripts/mechanics_vocabulary.py",
            "coverage": coverage.report(), "ascendancies": ascendancies, "bloodlines": bloodlines, "keystones": keystones,
            "notables": notables, "anointments": anointments}
    write_utf8(RUTHLESS_OUT, json.dumps(data, ensure_ascii=False, separators=(",", ":")))
    print(f"  Ruthless: {len(ascendancies)} ascendancies, {len(bloodlines)} bloodlines, {len(keystones)} keystones, "
          f"{len(notables)} notables, tree {len(tree['nodes'])} nodes -> {RUTHLESS_OUT.relative_to(ROOT)}, "
          f"{RUTHLESS_TREE_OUT.relative_to(ROOT)}")
    print("  Ruthless lines understood: " + ", ".join(f"{source} {percent}%" for source, percent in coverage.report().items()))


def main():
    sources = load_build_sources(refresh="--refresh" in sys.argv[1:])
    rules = rules_by_effect_id(sources["skillTables"])
    coverage = Coverage()
    skills, supports, missing_rules = read_gems(sources["gems"], rules, coverage, sources.get("gemTextsByLevel"))
    ascendancies, keystones, notables, anointments = read_passives(sources["passives"], sources["classOfAscendancy"], coverage,
                                                                   sources["anointRecipes"])
    attach_ascendancy_extras(ascendancies, sources["ascendancyExtras"])
    flask_bases = {flask["name"]: flask for flask in sources["flasks"]["utility"]}
    uniques = read_uniques(sources["uniques"], coverage, keystones, sources["weaponBaseStats"], sources["uniqueJewelRadii"],
                           flask_bases)
    skills.update(read_unique_main_skills(uniques, rules))
    bloodlines = read_bloodlines(sources["bloodlineGraphs"], coverage)
    flasks = read_flasks(sources["flasks"], coverage)
    jewels = read_jewels(sources["jewelMods"], sources["largeClusters"], coverage, sources["clusterNotables"])
    jewels["abyss"] = read_abyss_jewels(sources["abyssJewelMods"], coverage)
    # The game's order of cluster notables (build_sources.py, cluster_notable_order), for the Path of Building view.
    jewels["notableOrder"] = sources["clusterNotableOrder"]
    tree_keystone_names = {keystone["name"] for keystone in keystones}
    timeless = read_timeless(sources["timelessKeystones"], sources["timelessJewels"], sources["jewelRadii"], tree_keystone_names,
                             sources["timelessConquests"], coverage)
    tree = read_tree_graph(sources["treeGraph"], coverage)
    tree["patch"] = sources["patch"]
    if tree.get("pob"):
        tree["pob"]["treeVersion"] = pob_tree_version(sources["patch"])
    write_utf8(TREE_OUT, json.dumps(tree, ensure_ascii=False, separators=(",", ":")))
    print(f"  tree: {len(tree['nodes'])} nodes, {len(tree['starts'])} class starts -> {TREE_OUT.relative_to(ROOT)} "
          f"({TREE_OUT.stat().st_size // 1024} KB)")
    summary = coverage.report()
    patch = sources["patch"]
    data = {
        "patch": patch, "built": time.strftime("%Y-%m-%d"),
        "source": sources["source"] + "; effects read by scripts/mechanics_vocabulary.py",
        "coverage": summary,
        "skills": skills, "supports": supports, "ascendancies": ascendancies, "bloodlines": bloodlines,
        "keystones": keystones, "notables": notables, "anointments": anointments,
        "runegrafts": read_runegrafts(sources["runegrafts"], coverage), "uniques": uniques, "flasks": flasks,
        "weaponBases": sources["weaponBases"], "jewels": jewels, "timeless": timeless,
        "jewelRadii": jewel_radii_on_tree(sources["jewelRadii"]),
        "spectres": read_spectres(coverage),
        # The minions' damage figures (scripts/minion_monsters.py, fetched by build_sources.py): only the damage
        # figure reads them (public/buildgen.js, minionDamageInNumbers), never the power score.
        "minions": sources["minionDamage"],
        "lineReadings": line_readings(sources["itemModTexts"] + shrine_buff_lines() + per_quality_lines(sources["itemModTexts"])
                                      + ITEM_LINES_NOT_ON_THE_WIKI),
        "radiusLineRules": radius_line_rules(uniques),
    }
    write_utf8(OUT, json.dumps(data, ensure_ascii=False, separators=(",", ":")))
    print(f"patch {patch}: {len(skills)} skills ({sum(1 for s in skills.values() if s['main'])} main), "
          f"{len(supports)} supports, {len(ascendancies)} ascendancies, {len(bloodlines)} bloodlines, {len(keystones)} keystones, "
          f"{len(notables)} notables, {len(uniques)} uniques -> {OUT.relative_to(ROOT)} ({OUT.stat().st_size // 1024} KB)")
    if missing_rules:
        print(f"  no game-file rules for {len(missing_rules)} gems: {', '.join(missing_rules[:10])}")
    print("  stat lines understood: " + ", ".join(f"{source} {percent}%" for source, percent in summary.items()))
    report = ROOT / ".cache" / "mechanics-unread.json"
    write_utf8(report, json.dumps(coverage.unread, ensure_ascii=False, indent=1))
    print(f"  unread lines by source: {report.relative_to(ROOT)}")
    write_ruthless(patch, "--refresh" in sys.argv[1:])


if __name__ == "__main__":
    use_utf8_console()
    main()

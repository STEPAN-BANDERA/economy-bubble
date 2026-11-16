"""Our own reading of Path of Exile 2 stat text, for the Build maker (PoE 2) tab.

    effects, unread = read_text(["12% increased Critical Hit Chance", "+30 to Spirit"])

An effect has the shape scripts/mechanics_vocabulary.py describes ({"kind", "stat", "tags", "value", "subject",
"condition", "requires"}). That module reads PoE 1's wording, and most PoE 2 lines are worded the same, so this one is
a layer on top of it: PoE 2's own stats and wordings are read here, and every other line is passed on. The PoE 1
vocabulary itself is never changed for PoE 2, so PoE 1's builds can't move.

The rule is the same as there: a line that can't be read fully stays unread and is reported, never guessed. The engine
(public/build2gen.js) counts only what was read, and doesn't pick a piece by itself when some of its text is unread.
"""
import re

from definitions import CHARGE_KINDS_POE2, DAMAGE_TYPES
from mechanics_vocabulary import both_defences, NUMBER, clean_line, read_line, split_lines

# "[Hit|Hits]" in GGG's texts: the word before the bar is the glossary entry, the one after it is shown.
# "[[Hit|Hits]]" in the wiki's: the same idea with the page's name first.
WIKI_LINK = re.compile(r"\[\[(?:[^\]|]*\|)?([^\]]*)\]\]")
GAME_MARKUP = re.compile(r"\[([^\]|]+)(?:\|([^\]]+))?\]")
SIGNED = r"([+-]?" + NUMBER + r")"

# PoE 2's weapon classes the PoE 1 vocabulary has no word for, and the tag each requires. "Quarterstaff" is the game
# files' Warstaff.
NEW_WEAPON_WORDS = [
    (r"Quarterst(?:aff|aves)", "quarterstaff"), (r"Crossbows?", "crossbow"), (r"Spears?", "spear"),
    (r"Flails?", "flail"), (r"Talismans?", "talisman"),
]
# Who a line is about, when it isn't the character. What companion_reading can't read of a companion's or an ally's line is nobody's gain here.
OTHER_OWNERS = re.compile(r"^(?:Companions?|Your Companions?|Shades|Stags|Offerings?|Allies|Totems|Remnants?(?! you create have [\d.]+% (?:increased|reduced) [eE]ffect$)|Runes?)\b")

# Lines that are understood but change nothing the engine counts. Each is a mechanic the plan says it leaves out, or a
# convenience with no number behind it. Nothing that lowers a build's damage or defences may be listed here.
UNCOUNTED = [
    r"\b(?:Stun|Freeze|Electrocute|Immobilisation|Pin|Heavy Stun|Daze) Buildup\b",
    r"\bMagnitude of (?:Chill|Daze|Impale)\b", r"\bMagnitude of Shock you inflict with Critical Hits$",
    r"\bShock Chance against Electrocuted Enemies$", r"\b(?:Impale|Parried Debuff) Magnitude\b",
    r"\bPresence Area of Effect\b", r"\bSlowing Potency\b", r"\b(?:Ailment|Stun|Freeze) Threshold\b", r"\bThorns\b",
    r"^(?!.*\b[Rr]equires? [\d.]+ Glory\b).*\bGlory\b",  # what a skill needs to be used is a price
    r"\bCharm\b", r"\bCharms\b", r"\bPin Duration\b", r"^(?!Remnants you create have [\d.]+% (?:increased|reduced) [eE]ffect$).*\bRemnants\b", r"\bInfusion duration\b",
    r"\bRecouped as Mana$", r"\bLife Flask Charges\b", r"\bDebuff Duration\b", r"\bDodge Roll distance\b", r"\bLight Radius\b",
    r"\bArchon\b.*\b(?:duration|expires)\b", r"\bSlow Magnitude\b", r"\bRunic Ward\b", r"\bfrom terrain\b",
    r"\bMovement Speed Penalty\b", r"\bEnergy Shield Recharge\b.*\bdelay\b", r"\bRecoup Effects\b", r"\bPuppet Master\b",
    r"^Enemies (?:Pinned|Immobilised|Electrocuted|Frozen|Heavy Stunned|Parried|Maimed|Hindered) by you deal [\d.]+% (?:reduced|less) Damage$",
    r"^Hits Break .* on targets with Ailments$", r"^Break your Armour\b", r"\b(?:Chill|Shock|Freeze|Ignite|Bleeding|Poison) [Dd]uration on you\b",
    r"\bMagnitude of Ignite on you\b", r"^You have no Accuracy Penalty at Distance$", r"\bCurse (?:Duration|zones)\b",
    r"\b[Ee]xplode\b",  # on a kill: nothing dies in the boss fight the damage is worked out for
    r"\bSkill Mana Costs Converted to Life\b", r"\bMana Cost Converted to Life\b",
    # Only ever a gain, for a kind of skill no build here is planned around, or in a mechanic left out above.
    r"^[\d.]+% increased (?:Hazard (?:Area of Effect|Duration|Immobilisation [Bb]uildup)|Decay inflicted|"
    r"Shade duration|damage with Shades|Parry Hit Area of Effect|Mana Flask Charges gained|Magnitude of Jagged Ground you create)\b",
    r"^(?:Aura Skills have [\d.]+% increased Magnitudes|Invocated Spells deal [\d.]+% increased Damage)$",
    r"^Minions (?:Revive [\d.]+% faster|have [\d.]+% increased .*)$", r"^Hazards have [\d.]+% Surpassing Chance to Rearm$",
    # Where a projectile or beam goes after the boss. "Enemies cannot be targeted more than once in the same Chain" (poe2db.tw/us/Chain), and one
    # enemy leaves nobody to pierce, fork or split to. A line that also changes damage is not this kind, nor is one about returning (unanswered).
    r"^(?:(?:Left|Right) ring slot: )?(?:[\d.]+% chance for )?(?:Arrows|Bolts|Attacks|Projectile Attacks|Lightning Skills|Projectiles)"
    r"(?: from (?:Spells|Dagger Skills|Supported Skills))?(?: have [\d.]+% additional chance)?(?: to| can| cannot)? (?:Chain|Fork|Split|Pierce)\b(?!.*(?:Damage|Ignited|Return)).*$",
    r"^Projectiles fired by Supported Skills Fork, Chain an additional time, or Pierce an additional time at random$",
    r"^Projectiles from Supported Skills deal [\d.]+% less Damage (?:if they've Pierced an enemy|for each Enemy they Pierce)$",
    r"^Attack Projectiles Return if they Pierced at least \d+ times$",
    # Traps: how many may lie there (their cooldowns allow fewer), how fast they are armed, and the use a trap base saves up.
    r"^\+\d+ to Trap Limit$", r"^[\d.]+% reduced Trap Detonation Time$", r"^Trap Rearm time is [\d.]+ seconds$",
    # What a trap base does besides (its hidden conversion is in its damage already).
    r"^Physical Damage is Pinning$", r"^Snares targets Hit$", r"^Impaling Hits with this Weapon Impale \+1 time$",
    r"^[\d.]+% of this Weapon's base Physical Damage Converted to \w+ Damage \(Hidden\)$",
    r"\bSurpassing [Cc]hance to (?:Pierce|extract an additional|create an additional(?! Fissure))\b",
    r"^[\d.]+% increased (?:Cost Efficiency|Mana Cost Efficiency) of Skills used by Totems$", r"^Mark Skills have [\d.]+% increased Use Speed$",
    r"^Buffs on you expire [\d.]+% slower$", r"^\+[\d.]+% to Quality of all Skills$",
    r"^Chaos Damage from Fire Spells Contributes to Flammability and Ignite Magnitudes$",
    r"^Ignite inflicted with Fire Spells deals Chaos Damage instead of Fire Damage$",
    r"^Enemies have an Accuracy Penalty against you based on Distance$",
]
UNCOUNTED_PATTERNS = [re.compile(pattern) for pattern in UNCOUNTED]

SCOPE_WORDS = {
    "attack": "attack", "attacks": "attack", "attack damage": "attack", "spell": "spell", "spells": "spell",
    "spell damage": "spell", "projectile": "projectile", "projectiles": "projectile", "melee": "melee",
    "melee hits": "melee", "fire": "fire", "cold": "cold", "lightning": "lightning", "chaos": "chaos",
    "physical": "physical", "elemental": "elemental", "minion": "minion", "curse": "curse",
}
SCOPE = "(" + "|".join(sorted(SCOPE_WORDS, key=len, reverse=True)) + ")"


def shown_text(text):
    """The wiki's links and GGG's markup replaced by the words the game shows."""
    without_links = WIKI_LINK.sub(r"\1", text)
    return GAME_MARKUP.sub(lambda match: match.group(2) or match.group(1), without_links)


def effect(kind, stat, value, tags=(), condition=None, requires=(), subject="self"):
    return {"kind": kind, "stat": stat, "tags": list(tags), "value": value, "subject": subject,
            "condition": condition, "requires": list(requires)}


def signed_change(number_text, word):
    """"12", "reduced" -> -12.0."""
    value = float(number_text)
    if word.lower() in ("reduced", "less"):
        return -value
    return value


def scope_tags(words):
    """"Cold Spell" -> ["cold", "spell"], or None when a word isn't a known scope."""
    if not words:
        return []
    lowered = words.strip().lower()
    if lowered in SCOPE_WORDS:
        return [SCOPE_WORDS[lowered]]
    tags = []
    for word in lowered.split():
        if word not in SCOPE_WORDS:
            return None
        tags.append(SCOPE_WORDS[word])
    return tags


# ---------- PoE 2's own stats ----------
# Each pattern matches a whole line (its condition already taken off), so nothing in it can go unnoticed.
CHANGE = r"([\d.]+)% (increased|reduced|more|less) "
CRITICAL_STATS = {"hit chance": "critChance", "damage bonus": "critBonus"}
KIND_OF_WORD = {"increased": "increased", "reduced": "increased", "more": "more", "less": "more"}


def changed_stat(match, stat, tags=()):
    return [effect(KIND_OF_WORD[match.group(2).lower()], stat, signed_change(match.group(1), match.group(2)), tags)]


def scoped_change(match, stat):
    tags = scope_tags(match.group(3))
    if tags is None:
        return None
    return changed_stat(match, stat, tags)


def flat_stat(match, stat, tags=()):
    return [effect("flat", stat, float(match.group(1)), tags)]


def supported_minion_level(match):
    return [effect("level", "gemLevel", float(match.group(1)), ["minion"])]


def level_line(match):
    tags = scope_tags(match.group(2))
    if tags is None:
        return None
    return [effect("level", "gemLevel", float(match.group(1)), tags)]


def two_defences(match):
    stat_of = {"Armour": "armour", "Evasion": "evasion", "Energy": "energyShield"}
    named = [stat_of[words.replace("maximum ", "").split()[0]] for words in match.groups()[-2:]]
    return [change for stat in named for change in changed_stat(match, stat)]


def all_defences(match):
    changes = []
    for stat in ("armour", "evasion", "energyShield"):
        changes.extend(changed_stat(match, stat))
    return changes


def ailment_magnitude(match, names):
    tags = {"Poison": ["poison"], "Bleeding": ["bleed"], "Ignite": ["ignite"], "Ailments": [], "Damaging Ailments": []}
    return changed_stat(match, "ailmentMagnitude", tags[names])


AILMENTS_NAMED = {"Damaging Ailments": ["poison", "bleed", "ignite"], "Ignites": ["ignite"], "Ignite": ["ignite"], "Poisons": ["poison"], "Poison": ["poison"],
                  "Bleeding": ["bleed"]}


def damaging_ailments(match, stat, name):
    """A change for one or all of Poison, Bleeding and Ignite: its tags are ailments, not kinds of skill."""
    return changed_stat(match, stat, AILMENTS_NAMED[name])


def named_types(words):
    """"Cold and Lightning" -> ["cold", "lightning"], or None."""
    names = words.lower().split(" and ")
    return names if all(name in DAMAGE_TYPES for name in names) else None


def for_skills(match, stat, tag):
    return changed_stat(match, stat, [tag])


def for_hands(match, tag):
    """"with One Handed Melee Weapons": a bonus that needs such a weapon."""
    build = flat_stat if match.group(0).startswith(("+", "-")) else changed_stat
    found = build(match, "critBonus")
    found[0]["requires"] = ["meleeWeapon", tag]
    return found


WORN_DEFENCES = {"Armour": "armour", "Evasion Rating": "evasion", "Energy Shield": "energyShield"}
WORN_PIECES = {"Body Armour": "body", "Helmet": "helmet", "Gloves": "gloves", "Boots": "boots"}


def worn_defence(match):
    """"100% increased Evasion Rating from Equipped Body Armour": that piece's own amount only."""
    return changed_stat(match, "slotDefence", [WORN_DEFENCES[match.group(3)], WORN_PIECES[match.group(4)]])


def added_attack_damage(match):
    """"5 to 10 Added Attack Fire Damage": the average, for attacks."""
    average = (float(match.group(1)) + float(match.group(2))) / 2
    return [effect("added", "damage", average, tags=[match.group(3).lower(), "attack"])]


# ---------- charges, infusions and Rage ----------
# public/build2resources.js works out how many a build gains and spends. "chargeX" stats carry the kind as their tag.
# {"frenzy": "frenzy", "fire infusion": "fireInfusion", ...}: the words of a line and the kind's id.
CHARGE_KINDS = {kind["label"].lower().removesuffix(" charge"): name for name, kind in CHARGE_KINDS_POE2.items()}
INFUSIONS = [name for name, kind in CHARGE_KINDS_POE2.items() if kind.get("infusion")]
PLAIN_CHARGES = [name for name in CHARGE_KINDS_POE2 if name not in INFUSIONS]
CHARGE = r"(Endurance|Frenzy|Power) Charges?"


def charge_stat(match, stat, kind, value=None):
    return [effect("flat", stat, float(match.group(1)) if value is None else value, [CHARGE_KINDS[kind.lower()]])]


def for_infusions(match, stat):
    return [effect("flat", stat, float(match.group(1)), [kind]) for kind in INFUSIONS]


def every_rage(match):
    """"Every 10 Rage also grants 12% increased Physical Damage": counted for each whole step of the Rage held."""
    found = read_one(match.group(2)[0].upper() + match.group(2)[1:])
    if not found or any(one.get("condition") or not one.get("value") for one in found):
        return None
    steps = {"five": "5"}.get(match.group(1) or "1", match.group(1) or "1")
    return [{**one, "condition": f"per:rage:{steps}"} for one in found]


def with_spent_charge(match):
    found = read_one(match.group(2))
    if not found or any(one.get("condition") for one in found):
        return None
    return [{**one, "condition": f"spent:{CHARGE_KINDS[match.group(1).lower()]}"} for one in found]


def spent_change(match, stat):
    kind = CHARGE_KINDS[match.group(2).lower()]
    return [effect("more", stat, float(match.group(1)), condition=f"spent:{kind}")]


# Close Combat: all of it within 1 metre of the enemy, none from 3.5 metres. Judged: a melee attack is made from 2 metres; others from further.
CLOSE_COMBAT_SHARE = (3.5 - 2) / (3.5 - 1)
# Point Blank gives all of it for the first 3.5 metres and none after 7, Far Shot the other way round. A projectile is fired from 4 metres, as
# for thrown skills (THROW_DISTANCE in public/build2gen.js).
FAR_SHOT_SHARE = (4 - 3.5) / (7 - 3.5)

CHARGE_PATTERNS = [
    (r"([+-][\d.]+) to Maximum " + CHARGE, lambda m: charge_stat(m, "chargeMaximum", m.group(2))),
    (r"\+([\d.]+) to maximum (Fire|Cold|Lightning) Infusions?", lambda m: charge_stat(m, "chargeMaximum", m.group(2) + " infusion")),
    (r"\+([\d.]+) to maximum number of Elemental Infusions", lambda m: for_infusions(m, "chargeMaximum")),
    (r"([\d.]+)% chance when you gain an? " + CHARGE + r" to gain an additional (?:Endurance|Frenzy|Power) Charge",
     lambda m: charge_stat(m, "chargeExtra", m.group(2))),
    (r"([\d.]+)% chance when collecting an Elemental Infusion to gain an additional Elemental Infusion of the same type",
     lambda m: for_infusions(m, "chargeExtra")),
    (r"([\d.]+)% chance to gain an? " + CHARGE + r" on Critical Hit", lambda m: charge_stat(m, "chargeOnCrit", m.group(2))),
    (r"([\d.]+)% chance to gain an? " + CHARGE + r" on Hit", lambda m: charge_stat(m, "chargeOnHit", m.group(2))),
    # Spent and still there: more uses out of the same charges.
    (r"(?:Skills have )?([\d.]+)% chance to not remove Charges but still count as consuming them",
     lambda m: [effect("flat", "chargeKept", float(m.group(1)), [kind]) for kind in PLAIN_CHARGES]),
    (r"Skills have ([\d.]+)% chance to not remove Elemental Infusions but still count as consuming them", lambda m: for_infusions(m, "chargeKept")),
    (r"Benefits from consuming Charges for Supported Skill have ([\d.]+)% chance to be doubled",
     lambda m: [effect("flat", "chargeDoubled", float(m.group(1)), [kind]) for kind in PLAIN_CHARGES]),
    (r"Benefits from consuming Frenzy Charges for your Skills have ([\d.]+)% chance to be doubled", lambda m: charge_stat(m, "chargeDoubled", "frenzy")),
    (r"Will consume a " + CHARGE + r" on use if possible", lambda m: charge_stat(m, "chargeSpentByUse", m.group(1), 1.0)),
    (r"Cannot generate " + CHARGE, lambda m: charge_stat(m, "chargeNotGained", m.group(1), 1.0)),
    (r"([\d.]+)% more Skill Speed when consuming " + CHARGE, lambda m: spent_change(m, "speed")),
    (r"([\d.]+)% more chance to Critically Hit when consuming " + CHARGE, lambda m: spent_change(m, "critChance")),
    # Rage. A gain on hit comes at most twice a second, however many hits land (poe2wiki.net/wiki/Rage).
    (SIGNED + r" to Maximum Rage", lambda m: flat_stat(m, "rageMaximum")),
    (r"\+([\d.]+) maximum Rage", lambda m: flat_stat(m, "rageMaximum")),
    (r"([\d.]+)% more Maximum Rage", lambda m: [effect("more", "rageMaximum", float(m.group(1)))]),
    (r"(?:Gain|Grant) ([\d.]+) Rage on Melee Hit", lambda m: flat_stat(m, "rageOnHit", ["melee"])),
    (r"Gain ([\d.]+) Rage on Melee Axe Hit", lambda m: flat_stat(m, "rageOnHit", ["melee", "axe"])),
    (r"(?:Gain|Grant) ([\d.]+) Rage on Hit", lambda m: flat_stat(m, "rageOnHit")),
    (r"Gain ([\d.]+) Valour every ([\d.]+) seconds while a Rare or Unique monster is in your Presence",
     lambda m: [effect("flat", "valourRegeneration", float(m.group(1)) / float(m.group(2)))]),
    (r"Regenerate ([\d.]+) Darkness per second", lambda m: flat_stat(m, "darknessRegeneration")),
    (r"Skills that consume Darkness count as consuming ([\d.]+)% increased amount of Darkness", lambda m: [effect("increased", "darknessEffect", float(m.group(1)))]),
    (r"([\d.]+)% increased Damage with Ambushing Skills", lambda m: [effect("increased", "damage", float(m.group(1)), condition="spent:darkness")]),
    (r"Regenerate ([\d.]+) Rage per second", lambda m: flat_stat(m, "rageRegeneration")),
    (r"Regenerate ([\d.]+)% of your maximum Rage per second", lambda m: flat_stat(m, "rageRegenerationShare")),
    (r"(?:Grants )?([\d.]+)% increased Rage effect", lambda m: [effect("increased", "rageEffect", float(m.group(1)))]),
    (r"Lose ([\d.]+)% of maximum Life per Rage per second while not losing Rage",
     lambda m: [effect("flat", "lifeRegenPercent", -float(m.group(1)), condition="per:rageHeld:1")]),
    (r"Spend ([\d.]+) Rage if possible to deal ([\d.]+)% more Damage",
     lambda m: [effect("flat", "rageSpent", float(m.group(1))), effect("more", "damage", float(m.group(2)), condition="spent:rage")]),
    (r"([\d.]+)% chance to gain the benefits of this Support without spending additional Rage", lambda m: flat_stat(m, "rageNotSpent")),
    (r"Every (?:([\d.]+|five) )?Rage also grants (?:you )?(.+)", every_rage),
    (r"Get ([\d.]+)% increased Critical Hit chance per ([\d.]+) Rage",
     lambda m: [effect("increased", "critChance", float(m.group(1)), condition=f"per:rage:{m.group(2)}")]),
    (r"Skills that have consumed a " + CHARGE + r" (Gain .+)", with_spent_charge),
]


STAT_PATTERNS = CHARGE_PATTERNS + [
    (r"(?:Hits with this Weapon have )?([\d.]+) to ([\d.]+) Added (?:Attack )?(Physical|Fire|Cold|Lightning|Chaos) Damage", added_attack_damage),
    (CHANGE + r"Weapon Damage", lambda m: [{**one, "requires": ["attack"]} for one in changed_stat(m, "damage")]),
    (r"\+([\d.]+) (?:to Maximum )?(Life|Spirit)", lambda m: flat_stat(m, m.group(2).lower())),
    # Kinds of skill, by the tags scripts/build_poe2_builds.py gives them.
    (CHANGE + r"Grenade Damage", lambda m: for_skills(m, "damage", "grenade")),
    (CHANGE + r"Damage with (Plant|Storm|Grenade) Skills", lambda m: for_skills(m, "damage", m.group(3).lower())),
    (r"Skills which create Fissures deal " + CHANGE + r"Damage", lambda m: for_skills(m, "damage", "fissure")),
    (CHANGE + r"Cooldown Recovery Rate for Grenade Skills", lambda m: for_skills(m, "cooldown", "grenade")),
    (CHANGE + r"Skill Speed with Channelling Skills", lambda m: for_skills(m, "speed", "channel")),
    (CHANGE + r"Critical Damage Bonus with One Handed Melee Weapons", lambda m: for_hands(m, "oneHand")),
    (SIGNED + r"% to Critical Damage Bonus with Two Handed Melee Weapons", lambda m: for_hands(m, "twoHand")),
    # Bleeding (poe2wiki.net/wiki/Bleeding): what makes one, what it is made of, and whether it is aggravated.
    (r"The final bolt of Crossbow Attacks inflicts Bleeding on Hit", lambda m: [effect("flag", "finalBoltBleeds", None)]),
    (r"Physical Spell Hits inflict Bleeding", lambda m: [effect("chance", "bleed", 100.0, (), None, ("spell", "physical"))]),
    (r"Always Poison on Hit with Attacks", lambda m: [effect("chance", "poison", 100.0, (), None, ("attack",))]),
    (r"(Elemental|Fire|Cold) Damage also Contributes to Bleeding Magnitude", lambda m: [effect("flag", "bleedBy" + m.group(1), None)]),
    (r"Bleeding you inflict is Aggravated", lambda m: [effect("flag", "aggravatedBleeding", None)]),
    (r"([\d.]+)% chance to Aggravate Bleeding on (?:Hit|targets you Hit with Attacks)", lambda m: flat_stat(m, "aggravateChance")),
    (r"Aggravate Bleeding on targets you Critically Hit with Attacks", lambda m: [effect("flag", "aggravateOnCrit", None)]),
    (r"([\d.]+)% (increased|reduced|more|less) Magnitude of (Damaging Ailments|Bleeding|Poison|Ignite) you inflict with Critical Hits",
     lambda m: changed_stat(m, "critAilmentMagnitude", AILMENTS_NAMED[m.group(3)])),
    # Maligaro's Virtuosity: whatever else changes the bonus, it is this much, and no crit is rolled twice.
    (r"Your Critical Damage Bonus is ([\d.]+)%", lambda m: flat_stat(m, "critBonusSet")),
    (r"Your Critical Hit Chance cannot be Rerolled", lambda m: [effect("flag", "noCritReroll", None)]),
    (r"Base Bleeding Duration is 1 second", lambda m: [effect("flag", "shortBleeding", None)]),
    # Crossbows: how many bolts a clip holds, which shots cost none, and how long loading takes (reloadOf in public/build2gen.js).
    (CHANGE + r"(?:Crossbow )?Reload speed", lambda m: changed_stat(m, "reloadSpeed")),
    (r"Loads? an additional bolt", lambda m: [effect("flat", "bolts", 1.0)]),
    (r"Loads? ([\d.]+) additional bolts", lambda m: flat_stat(m, "bolts")),
    (r"Ammunition Skills load ([\d.]+)% increased number of Bolts", lambda m: [effect("increased", "bolts", float(m.group(1)))]),
    (r"([\d.]+)% chance when you Reload a Crossbow to be immediate", lambda m: flat_stat(m, "instantReload")),
    (r"Bolts fired by (?:Supported )?Crossbow Attacks have ([\d.]+)% chance to not expend Ammunition", lambda m: flat_stat(m, "keptBolts")),
    (r"Bolts fired by Crossbow Attacks have ([\d.]+)% chance to not expend Ammunition if you've Reloaded Recently",
     lambda m: [effect("flat", "keptBolts", float(m.group(1)), (), "recentReload")]),
    # "for each bolt Reloaded ... in the past 8 seconds" is eight times the bolts reloaded in one: the condition gives those.
    (r"Supported Crossbow Skills deal ([\d.]+)% more Damage for each bolt Reloaded by that Skill in the past ([\d.]+) seconds",
     lambda m: [effect("more", "damage", float(m.group(1)) * float(m.group(2)), (), "boltsReloaded")]),
    # What one worn item gives, changed. The engine works these out from the item ("gear rules").
    (CHANGE + r"Armour, Evasion and Energy Shield from Equipped Shield", lambda m: changed_stat(m, "shieldDefences")),
    (r"([\d.]+)% (increased|reduced) (Armour|Evasion Rating|Energy Shield) from Equipped (Body Armour|Helmet|Gloves|Boots)", worn_defence),
    (CHANGE + r"Energy Shield from Equipped Focus", lambda m: changed_stat(m, "focusEnergyShield")),
    (r"([\d.]+)% more Armour from Equipped Body Armour", lambda m: flat_stat(m, "bodyArmourMore")),
    (r"Gain additional maximum Life equal to ([\d.]+)% of the Item Energy Shield on Equipped Body Armour",
     lambda m: flat_stat(m, "lifeOfBodyEnergyShield")),
    (r"([\d.]+)% increased bonuses gained from Equipped Rings and Amulets", lambda m: flat_stat(m, "jewelleryBonus")),
    (r"Gain ([\d.]+)% Base Chance to Block from Equipped Shield instead of the Shield's value", lambda m: flat_stat(m, "shieldBaseBlock")),
    (r"([\d.]+)% of your current Energy Shield is added to your Armour for determining your Physical Damage Reduction from Armour",
     lambda m: flat_stat(m, "energyShieldAsArmour")),
    (r"Modifiers to Fire Resistance also grant Cold and Lightning Resistance at ([\d.]+)% of their value",
     lambda m: flat_stat(m, "fireResistanceToOthers")),
    (r"([\d.]+)% (more|less) Attributes", lambda m: [effect("more", "attributes", signed_change(m.group(1), m.group(2)))]),
    (r"Persistent Buffs have ([\d.]+)% less Reservation", lambda m: [effect("more", "reservation", -float(m.group(1)))]),
    # 100% is the usual.
    (r"Defend with ([\d.]+)% of Armour", lambda m: [effect("flat", "defendArmour", float(m.group(1)) - 100)]),
    (r"Maximum Chance to Evade is ([\d.]+)%", lambda m: flat_stat(m, "evadeLimit")),
    (r"Maximum Physical Damage Reduction is ([\d.]+)%", lambda m: flat_stat(m, "reductionLimit")),
    (SIGNED + r"% to amount of Damage Prevented by Deflection", lambda m: flat_stat(m, "deflectedDamage")),
    (r"Lose ([\d.]+)% of maximum Life per second", lambda m: [effect("flat", "lifeRegenPercent", -float(m.group(1)))]),
    (CHANGE + r"Global Defences", all_defences),
    (r"([\d.]+)% of Damage taken bypasses Energy Shield", lambda m: flat_stat(m, "shieldBypass")),
    # Archmage. "Extra" is what a hit gains, so spells that deal none get nothing.
    (r"Non-Channelling Spells Gain ([\d.]+)% of Damage as extra Lightning damage for each 100 maximum Mana you have",
     lambda m: [effect("extra", "damage", float(m.group(1)), ["lightning"], "per:mana:100", ["spell", "nonChannelling"])]),
    (r"Non-Channelling Spells cost an additional ([\d.]+)% of your maximum Mana", lambda m: [effect("flat", "costOfMana", float(m.group(1)), requires=["spell", "nonChannelling"])]),
    (CHANGE + r"(Armour|Evasion(?: Rating)?) and (Evasion(?: Rating)?|(?:maximum )?Energy Shield)", two_defences),
    (r"([\d.]+)% (increased) maximum Life, Mana and Energy Shield",
     lambda m: changed_stat(m, "life") + changed_stat(m, "mana") + changed_stat(m, "energyShield")),
    (SIGNED + r" to any Attribute", lambda m: flat_stat(m, "anyAttribute")),
    (SIGNED + r" to Spirit", lambda m: flat_stat(m, "spirit")),
    (CHANGE + r"Spirit", lambda m: changed_stat(m, "spirit")),
    (CHANGE + r"(?:Spirit )?Reservation Efficiency(?: of Skills)?", lambda m: changed_stat(m, "spiritEfficiency")),
    (CHANGE + r"Block chance", lambda m: changed_stat(m, "block")),
    (SIGNED + r"% to Block chance", lambda m: flat_stat(m, "block")),
    (SIGNED + r"% to maximum Block chance", lambda m: flat_stat(m, "maxBlock")),
    (r"Gain Deflection Rating equal to ([\d.]+)% of Evasion Rating", lambda m: flat_stat(m, "deflectionOfEvasion")),
    (r"Gain Deflection Rating equal to ([\d.]+)% of Armour", lambda m: flat_stat(m, "deflectionOfArmour")),
    (CHANGE + r"Deflection Rating", lambda m: changed_stat(m, "deflection")),
    (r"Prevent \+?([\d.]+)% of Damage from Deflected Hits", lambda m: flat_stat(m, "deflectedDamage")),
    (CHANGE + r"Critical Damage Bonus", lambda m: changed_stat(m, "critBonus")),
    (CHANGE + r"Critical Damage Bonus (?:for|with) " + SCOPE + r"(?: Damage)?s?", lambda m: scoped_change(m, "critBonus")),
    (CHANGE + r"Critical " + SCOPE + r" Damage Bonus", lambda m: scoped_change(m, "critBonus")),
    (SIGNED + r"% to Critical Damage Bonus", lambda m: flat_stat(m, "critBonus")),
    (CHANGE + r"Critical Hit Chance", lambda m: changed_stat(m, "critChance")),
    (CHANGE + r"Critical Hit Chance (?:for|with) " + SCOPE, lambda m: scoped_change(m, "critChance")),
    (r"Attacks have " + SIGNED + r"% to Critical Hit Chance", lambda m: flat_stat(m, "critChance", ["attack"])),
    (SIGNED + r"% to Critical Hit Chance", lambda m: flat_stat(m, "critChance")),
    (CHANGE + r"Skill Speed", lambda m: changed_stat(m, "speed")),
    (CHANGE + r"Magnitude of (Poison|Bleeding|Ignite|Ailments|Damaging Ailments) you inflict",
     lambda m: ailment_magnitude(m, m.group(3))),
    (CHANGE + r"Magnitude of (Poison|Bleeding|Ignite) inflicted (?:with|by) Supported Skills",
     lambda m: ailment_magnitude(m, m.group(3))),
    # What the boss suffers: shock, exposure and curses.
    (CHANGE + r"chance to Shock", lambda m: changed_stat(m, "shockChance")),
    (CHANGE + r"chance to inflict Ailments", lambda m: changed_stat(m, "shockChance") + changed_stat(m, "flammability")),
    (r"(?:Inflicts )?" + CHANGE + r"(?:Flammability Magnitude|chance to Ignite)", lambda m: changed_stat(m, "flammability")),
    (CHANGE + r"(Ignite|Poison|Bleeding) [Dd]uration(?: on Enemies)?", lambda m: damaging_ailments(m, "damagingAilmentDuration", m.group(3))),
    (CHANGE + r"Duration of (Bleeding|Poison|Ignite|Damaging Ailments)(?: on Enemies)?", lambda m: damaging_ailments(m, "damagingAilmentDuration", m.group(3))),
    (CHANGE + r"duration of Ailments you inflict", lambda m: damaging_ailments(m, "damagingAilmentDuration", "Damaging Ailments") + changed_stat(m, "shockDuration")),
    (r"(Damaging Ailments|Ignites|Poisons|Bleeding)(?: you inflict| from Supported Skills)? deals? [Dd]amage ([\d.]+)% faster",
     lambda m: [effect("increased", "damagingAilmentSpeed", float(m.group(2)), AILMENTS_NAMED[m.group(1)])]),
    (CHANGE + r"Magnitude of Damaging Ailments inflicted(?: with Supported Skills)?", lambda m: ailment_magnitude(m, "Damaging Ailments")),
    (CHANGE + r"Duration of Supported Skills and Damaging Ailments they inflict",
     lambda m: damaging_ailments(m, "damagingAilmentDuration", "Damaging Ailments")),  # area or debuff of damage over time: counted as always there
    # Banners and curses.
    (CHANGE + r"Glory generation for Banner Skills", lambda m: changed_stat(m, "bannerGlory")),
    (r"Banners gain ([\d.]+) Glory per second", lambda m: flat_stat(m, "bannerGloryPerSecond")),
    (r"Banner Skills have " + CHANGE + r"Aura Magnitudes", lambda m: changed_stat(m, "bannerMagnitude")),
    (r"Banner Skills have " + CHANGE + r"Duration", lambda m: changed_stat(m, "bannerDuration")),
    (r"([\d.]+)% faster Curse Activation", lambda m: [effect("increased", "curseActivation", float(m.group(1)))]),
    # Broken Armour, Blind, Maim and Withered (poe2wiki.net has a page for each).
    (r"(?:Hits |Attacks )?Breaks? ([\d.]+) Armour(?: on Hit)?", lambda m: flat_stat(m, "breakArmour")),
    (r"(?:Hits )?Breaks? Armour equal to ([\d.]+)% of (Hit|Physical|Fire|Cold|Lightning|Chaos) Damage dealt(?: by Supported Skills)?",
     lambda m: [effect("flat", "breakOfDamage", float(m.group(1)), list(DAMAGE_TYPES) if m.group(2) == "Hit" else [m.group(2).lower()])]),
    (r"Break ([\d.]+)% (increased|more) Armour", lambda m: changed_stat(m, "breakAmount")),
    (CHANGE + r"Armour Break Duration", lambda m: changed_stat(m, "breakDuration")),
    (CHANGE + r"effect of Fully Broken Armour", lambda m: changed_stat(m, "brokenEffect")),
    (r"Fully Broken Armour you inflict(?: with Supported Skills?)? also increases (.+) Damage Taken from Hits",
     lambda m: [effect("flag", "brokenTakes", None, tags)] if (tags := named_types(m.group(1))) else None),
    (r"([\d.]+)% chance to Blind Enemies on Hit(?: with (Attacks|Spells))?",
     lambda m: [effect("flat", "blindChance", float(m.group(1)), requires=[SCOPE_WORDS[m.group(2).lower()]] if m.group(2) else [])]),
    # Companions (poe2wiki.net/wiki/Companion): public/build2gen.js counts one kept beside the character, or the pack a build is planned around.
    (CHANGE + r"Reservation Efficiency of Companion Skills", lambda m: changed_stat(m, "companionEfficiency")),
    (r"([\d.]+)% of Damage (?:you take )?from Hits is taken from (?:your Damageable Companion's|Supported Companions') Life before you",
     lambda m: flat_stat(m, "companionBeforeLife")),
    (CHANGE + r"Life and Mana Regeneration Rate", lambda m: changed_stat(m, "lifeRegen") + changed_stat(m, "manaRegen")),
    (CHANGE + r"Blind Effect", lambda m: changed_stat(m, "blindEffect")),
    (r"Remnants you create have " + CHANGE + r"effect", lambda m: changed_stat(m, "remnantEffect")),
    (r"(Attacks have )?([\d.]+)% chance to Maim on Hit",
     lambda m: [effect("flat", "maimChance", float(m.group(2)), requires=["attack"] if m.group(1) else [])]),
    (r"(Spells have a |Attacks have a )?([\d.]+)% chance to (?:inflict Withered|Wither)(?: for 4 seconds)? on Hit(?: for 4 seconds)?",
     lambda m: [effect("flat", "witherChance", float(m.group(2)), requires=[m.group(1).split()[0].lower()[:-1]] if m.group(1) else [])]),
    (CHANGE + r"Withered Magnitude", lambda m: changed_stat(m, "witherMagnitude")),
    (CHANGE + r"chance to inflict Ailments with Projectiles", lambda m: for_skills(m, "shockChance", "projectile")),
    (CHANGE + r"Magnitude of Shocks? (?:you inflict|inflicted)(?: with Supported Skills)?", lambda m: changed_stat(m, "shockMagnitude")),
    (CHANGE + r"Shock Duration", lambda m: changed_stat(m, "shockDuration")),
    (CHANGE + r"Duration of (?:Ignite, Shock and Chill|Elemental Ailments) on Enemies",
     lambda m: changed_stat(m, "shockDuration") + damaging_ailments(m, "damagingAilmentDuration", "Ignite")),
    (CHANGE + r"Exposure Effect", lambda m: changed_stat(m, "exposureEffect")),
    (r"Exposure applied by Supported Skills has " + CHANGE + r"effect", lambda m: changed_stat(m, "exposureEffect")),
    (r"Exposure you inflict lowers Resistances by an additional ([\d.]+)%", lambda m: flat_stat(m, "exposureAdded")),
    (CHANGE + r"Curse Magnitudes", lambda m: changed_stat(m, "curseMagnitude")),
    (CHANGE + r"Poison Duration", lambda m: changed_stat(m, "poisonDuration")),
    (r"Base Critical Hit Chance for Spells is ([\d.]+)%", lambda m: flat_stat(m, "spellBaseCrit")),
    (r"You take ([\d.]+)% of damage from Blocked Hits", lambda m: flat_stat(m, "blockedTaken")),
    (r"Gain additional Critical Hit Chance equal to ([\d.]+)% of excess chance to Hit with Attacks",
     lambda m: flat_stat(m, "excessHitToCrit")),
    (CHANGE + r"(Ignite) Magnitude", lambda m: ailment_magnitude(m, m.group(3))),
    (CHANGE + r"(?:Global )?Armour, Evasion and Energy Shield", all_defences),
    (r"(?:Regenerate )?([\d.]+) Life (?:Regeneration )?per second", lambda m: flat_stat(m, "lifeRegenFlat")),
    (r"Regenerate ([\d.]+)% of maximum Life per second", lambda m: flat_stat(m, "lifeRegenPercent")),
    (CHANGE + r"amount of Life Leeched", lambda m: changed_stat(m, "leech")),
    # On a weapon it is that weapon's hits, elsewhere "Attack Damage": attacks both ways.
    (r"Leech(?:es)? ([\d.]+)% of Physical (?:Attack )?Damage(?: from Supported Skills)? as (Life|Mana)",
     lambda m: flat_stat(m, "leechPhysical" if m.group(2).lower() == "life" else "manaLeechPhysical", ["attack"])),
    (CHANGE + r"amount of Mana Leeched", lambda m: changed_stat(m, "manaLeech")),
    # Counted as so much more damage taken of every type they deal: chaos damage finds less resistance, so it is a little worse in truth.
    (r"Enemies in your Presence Gain ([\d.]+)% of Damage as Extra Chaos Damage", lambda m: [effect("increased", "damageTaken", float(m.group(1)))]),
    (r"Enemies in your Presence Gain ([\d.]+)% of their Physical Damage as Extra Fire Damage", lambda m: [effect("increased", "damageTaken", float(m.group(1)), ["physical"])]),
    # What a use costs besides mana: a share of maximum life, or of the mana it costs.
    (r"Non-Channelling Spells cost an additional ([\d.]+)% of your maximum Life", lambda m: [effect("flat", "costOfLife", float(m.group(1)), requires=["spell", "nonChannelling"])]),
    (r"\+(\d+) to Level of Supported (Fire|Cold|Lightning|Chaos|Physical) Skills", lambda m: [effect("level", "gemLevel", float(m.group(1)), [m.group(2).lower()])]),
    (r"Require ([\d.]+) fewer enemies to be Surrounded", lambda m: flat_stat(m, "fewerToSurround")),
    (r"(?:Supported )?(?:Skills )?(?:deal )?([\d.]+)% more Maximum Physical Hit Damage", lambda m: [effect("more", "maximumPhysical", float(m.group(1)))]),
    (r"(?:Supported )?(?:Skills )?(?:deal )?([\d.]+)% more Attack Damage to enemies within 1 metre of you, scaling down to no bonus at 3\.5 metres or further",
     lambda m: [effect("more", "damage", CLOSE_COMBAT_SHARE * float(m.group(1)), ["melee"])]),
    (r"Skills Gain ([\d.]+)% of Mana Cost as Extra Life Cost", lambda m: flat_stat(m, "manaCostAsLife")),
    (r"Take ([\d.]+)% of Mana Costs you pay for Skills as Physical Damage", lambda m: flat_stat(m, "manaCostAsLife")),
    (r"Attacks cost an additional ([\d.]+)% of your maximum Mana", lambda m: [effect("flat", "costOfMana", float(m.group(1)), requires=["attack"])]),
    # "per 100 maximum Life" of a spell that isn't channelled.
    (r"Non-Channelling Spells (?:have|deal) ([\d.]+)% increased (Critical Hit Chance|Damage) per 100 maximum Life",
     lambda m: [effect("increased", "damage" if m.group(2) == "Damage" else "critChance", float(m.group(1)), condition="per:life:100", requires=["spell", "nonChannelling"])]),
    # A maximum alone: half of it on average.
    (r"Attacks have Added maximum Lightning Damage equal to ([\d.]+)% of maximum Mana",
     lambda m: [effect("added", "damage", float(m.group(1)) / 2, ["lightning"], condition="per:mana:100", requires=["attack"])]),
    (r"Attacks with this Weapon have Added Cold Damage equal to ([\d.]+)% to ([\d.]+)% of maximum Mana",
     lambda m: [effect("added", "damage", (float(m.group(1)) + float(m.group(2))) / 2, ["cold"], condition="per:mana:100", requires=["attack"])]),
    (r"Gain ([\d.]+)% of Maximum Mana as Armour", lambda m: [effect("flat", "armour", float(m.group(1)), condition="per:mana:100")]),
    (CHANGE + r"Flask Mana Recovery rate", lambda m: changed_stat(m, "flaskManaRate")),
    (CHANGE + r"Flask Life Recovery rate", lambda m: changed_stat(m, "flaskLifeRate")),
    (CHANGE + r"Flask Charges used", lambda m: changed_stat(m, "manaFlaskChargesUsed") + changed_stat(m, "lifeFlaskChargesUsed")),
    # An Exposure of its own strength instead of the usual 30 points (EXPOSURE in build2gen.js).
    (r"Inflict Elemental Exposure on Hit, lowering Total Elemental Resistances by ([\d.]+)%",
     lambda m: [effect("flag", "exposure", None), effect("flat", "exposureAdded", float(m.group(1)) - 30)]),
    (r"Attacks have added Physical damage equal to ([\d.]+)% of maximum Life",
     lambda m: [effect("added", "damage", float(m.group(1)), ["physical"], condition="per:life:100", requires=["attack"])]),
    (r"Gain ([\d.]+)% of Damage as Extra Damage of all Elements",
     lambda m: [effect("extra", "damage", float(m.group(1)), [element]) for element in ("fire", "cold", "lightning")]),
    (r"Attacks with this Weapon gain ([\d.]+)% of Physical damage as Extra damage of each Element",
     lambda m: [{**effect("extra", "damage", float(m.group(1)), [element], requires=["attack"]), "from": ["physical"]} for element in ("fire", "cold", "lightning")]),
    # It adds to other "increased damage taken" (shock) in the game and multiplies here: with a shock on, up to 5% too much.
    (r"Enemies take ([\d.]+)% increased Damage for each Elemental Ailment type among your Ailments on them",
     lambda m: [effect("increased", "enemyTakes", float(m.group(1)), condition=condition) for condition in ("enemyIgnited", "enemyShocked", "enemyChilled")]),
    (CHANGE + r"Mana Recovery from Flasks", lambda m: changed_stat(m, "flaskMana")),
    (CHANGE + r"Life Recovery from Flasks", lambda m: changed_stat(m, "flaskLife")),
    (CHANGE + r"Life and Mana Recovery from Flasks", lambda m: changed_stat(m, "flaskMana") + changed_stat(m, "flaskLife")),
    (CHANGE + r"Flask Charges used from Mana Flasks", lambda m: changed_stat(m, "manaFlaskChargesUsed")),
    (r"Mana Flasks gain ([\d.]+) charges per Second", lambda m: flat_stat(m, "manaFlaskCharges")),
    (r"Life Flasks gain ([\d.]+) charges per Second", lambda m: flat_stat(m, "lifeFlaskCharges")),
    (r"Flasks gain ([\d.]+) charges per Second", lambda m: flat_stat(m, "manaFlaskCharges") + flat_stat(m, "lifeFlaskCharges")),
    (SIGNED + r" to (Strength|Dexterity) and (Dexterity|Intelligence)",
     lambda m: [effect("flat", m.group(2).lower(), float(m.group(1))), effect("flat", m.group(3).lower(), float(m.group(1)))]),
    # Aftershocks (poe2wiki.net/wiki/Aftershock) and Ancestral Boosts, as how often they come: the engine knows what one does.
    (r"([\d.]+)% (?:Surpassing )?chance for (Mace )?Slam Skills(?: you use yourself)? to cause an Aftershock",
     lambda m: [effect("flat", "aftershock", float(m.group(1)), ["slam"], requires=["mace"] if m.group(2) else [])]),
    (r"([\d.]+)% chance for Empowered Slams to cause an Aftershock", lambda m: [effect("flat", "aftershock", float(m.group(1)), ["slam"], "empowered")]),
    (r"Supported [Ss]kills have ([\d.]+)% Surpassing chance to cause an Aftershock", lambda m: flat_stat(m, "aftershock")),
    (r"Slams have ([\d.]+)% chance to cause an additional Aftershock", lambda m: flat_stat(m, "aftershock", ["slam"])),  # PoE 1's reader finds "shock" in it
    (r"Slam Skills you use yourself cause an additional Aftershock", lambda m: [effect("flat", "aftershock", 100.0, ["slam"])]),
    (r"(?:(?:Attacks with Supported Skill|Supported Skills) are|Are) Ancestrally Boosted,?(?: no more than)? once every ([\d.]+) seconds",
     lambda m: [effect("flat", "boostsPerSecond", 1 / float(m.group(1)))]),
    (r"Supported Fire Spells are Ancestrally Boosted, no more than once every ([\d.]+) seconds",
     lambda m: [effect("flat", "boostsPerSecond", 1 / float(m.group(1)), ["fire", "spell"])]),
    (r"Strikes are Ancestrally Boosted, no more than once every ([\d.]+) seconds", lambda m: [effect("flat", "boostsPerSecond", 1 / float(m.group(1)), ["strike"])]),
    (r"Every second (Slam|Strike) Skill you use (yourself|while Shapeshifted) is Ancestrally Boosted",
     lambda m: [effect("flat", "boostedShare", 50.0, [m.group(1).lower()], "shapeshifted" if "while" in m.group(2) else None)]),
    (r"Ancestral Boost has double effect on Supported Skills", lambda m: [effect("flag", "doubleBoost", None)]),
    # Warcries: how many attacks one empowers, and how often it comes.
    (r"Warcries Empower an additional Attack", lambda m: [effect("flat", "warcryExtra", 1.0)]),
    (r"Warcries have ([\d.]+)% chance to Empower ([\d.]+) additional Attacks", lambda m: [effect("flat", "warcryExtra", float(m.group(1)) * float(m.group(2)) / 100)]),
    (CHANGE + r"Warcry Speed", lambda m: changed_stat(m, "warcrySpeed")),
    (CHANGE + r"Warcry Cooldown Recovery Rate", lambda m: changed_stat(m, "warcryCooldown")),
    (CHANGE + r"total Power counted by Warcries", lambda m: changed_stat(m, "warcryPower")),
    (r"Warcries have a minimum of ([\d.]+) Power", lambda m: [effect("minor", "minor", None)]),  # a boss has 20
    (r"Warcries do not expend their Cooldown when used", lambda m: [effect("flag", "warcryNoCooldown", None)]),
    (r"All Attacks count as Empowered Attacks", lambda m: [effect("flag", "allEmpowered", None)]),
    (r"Cannot use Warcries", lambda m: [effect("flag", "noWarcries", None)]),
    (r"Meta Skills gain ([\d.]+)% (increased|more) Energy", lambda m: [effect(m.group(2), "energy", float(m.group(1)))]),
    (r"Energy Generation is doubled", lambda m: [effect("more", "energy", 100.0)]),
    (SIGNED + r" to Ballista Totem Limit", lambda m: [effect("limit", "totems", float(m.group(1)), ["ballista"])]),
    (CHANGE + r"Ballista damage", lambda m: changed_stat(m, "damage", ["ballista"])),
    (CHANGE + r"Ballista Critical Damage Bonus", lambda m: changed_stat(m, "critBonus", ["ballista"])),
    (r"Attacks used by Ballistas have " + CHANGE + r"Attack Speed", lambda m: changed_stat(m, "attackSpeed", ["attack", "ballista"])),
    (SIGNED + r" to Level of Supported Minion Skills", lambda m: supported_minion_level(m)),
    # Fissures, Combo and Final Strikes (docs/build-maker-poe2.md, "Final Strikes, Combo and Molten Fissures").
    # Jagged Ground, Detonation Time and Buried Blades (docs/build-maker-poe2.md, "Jagged Ground, Buried Blades and extra projectiles").
    (r"Enemies in Jagged Ground (?:you create|created by Supported Skills) take ([\d.]+)% increased Damage", lambda m: [effect("increased", "enemyTakes", float(m.group(1)), condition="jagged")]),
    (r"([\d.]+)% chance for Bleeding to be Aggravated when Inflicted against Enemies on Jagged Ground", lambda m: [effect("flat", "aggravateChance", float(m.group(1)), condition="jagged")]),
    (CHANGE + r"Jagged Ground Duration", lambda m: changed_stat(m, "jaggedDuration")),
    (CHANGE + r"Detonation Time", lambda m: changed_stat(m, "detonationTime")),
    (r"Melee Skills have " + CHANGE + r"Detonation Time", lambda m: changed_stat(m, "detonationTime", ["melee"])),
    (r"Detonations from [Ss]upported Skills deal ([\d.]+)% more Damage", lambda m: [effect("more", "detonationDamage", float(m.group(1)))]),
    (SIGNED + r" to Buried Blade Limit", lambda m: flat_stat(m, "bladeLimit")),
    # Extra projectiles: "Surpassing" chances add up past 100%, so each is that share of a projectile.
    (r"\+?([\d.]+)% Surpassing chance to fire an additional Projectile", lambda m: [effect("flat", "projectiles", float(m.group(1)) / 100, ["projectile"])]),
    (r"Bow Attacks have \+?([\d.]+)% Surpassing chance to fire an additional Projectile", lambda m: [effect("flat", "projectiles", float(m.group(1)) / 100, ["projectile"], requires=["bow"])]),
    (r"([\d.]+)% chance for Spell Skills to fire 2 additional Projectiles", lambda m: [effect("flat", "projectiles", 2 * float(m.group(1)) / 100, ["projectile"], requires=["spell"])]),
    (r"([\d.]+)% Surpassing Chance to create an additional Fissure", lambda m: flat_stat(m, "moreFissures")),
    (SIGNED + r" to Limit of Fissure Skills|Fissure Skills have " + SIGNED + r" to Limit", lambda m: [effect("flat", "fissureLimit", float(m.group(1) or m.group(2)))]),
    (r"Your Molten Fissures Aftershock every ([\d.]+) seconds", lambda m: [effect("flat", "fissureAftershocks", 1 / float(m.group(1)))]),
    (r"Your Warcries cause your Molten Fissures to Aftershock", lambda m: [effect("flag", "warcryFissures", None)]),
    (r"(?:Supported Strike Skills have a )?([\d.]+)% [Cc]hance to build an additional Combo on Hit", lambda m: flat_stat(m, "comboExtra")),
    (r"When you gain Combo, gain an additional Combo", lambda m: [effect("flat", "comboExtra", 100.0)]),
    (r"Final Strikes?(?: of Supported Skills?)? can be performed twice in succession", lambda m: [effect("flag", "finalTwice", None)]),
    (r"Attacks with Supported Skills that are not Final Strikes have ([\d.]+)% increased Attack Speed", lambda m: flat_stat(m, "otherStrikesSpeed")),
    (r"Final Strike of Supported Skills? is Ancestrally Boosted", lambda m: [effect("flag", "finalBoosted", None)]),
    (SIGNED + r" to Level of all Skills with an? (Strength|Dexterity|Intelligence) requirement",
     lambda m: [effect("level", "gemLevel", float(m.group(1)), requires=["requires " + m.group(2)[:3].lower()])]),
    (r"Projectiles deal ([\d.]+)% more Hit damage to targets in the first 3\.5 metres of their movement, scaling down with distance travelled to reach 0% after 7 metres",
     lambda m: [effect("more", "damage", (1 - FAR_SHOT_SHARE) * float(m.group(1)), ["projectile"])]),
    (r"Projectiles deal 0% more Hit damage to targets in the first 3\.5 metres of their movement, scaling up with distance travelled to reach ([\d.]+)% after 7 metres",
     lambda m: [effect("more", "damage", FAR_SHOT_SHARE * float(m.group(1)), ["projectile"])]),
    (r"Gain added (Fire|Cold|Lightning) Attack damage equal to ([\d.]+)% of thrown weapon's \1 damage",
     lambda m: [effect("flat", "thrownShare", float(m.group(2)), [m.group(1).lower()], requires=["attack"])]),
    (SIGNED + r" to Level of all (?:" + SCOPE + r" )?Skills", lambda m: level_line(m)),
    # Traps and Hazards (docs/build-maker-poe2.md, "Trap weapons").
    (r"Traps have ([\d.]+)% Surpassing Chance to Rearm", lambda m: flat_stat(m, "trapRearm", ["trap"])),
    (r"-(\d+) Cooldown use", lambda m: flat_stat(m, "usesTaken")),
    (r"Throw (\d+) additional Traps", lambda m: flat_stat(m, "extraTraps", ["trap"])),
    (r"([\d.]+)% increased Critical (Hit Chance|Damage Bonus) with Traps", lambda m: [effect("increased", CRITICAL_STATS[m.group(2).lower()], float(m.group(1)), ["trap"])]),
    (r"([\d.]+)% increased Hazard Critical (Hit Chance|Damage Bonus)", lambda m: [effect("increased", CRITICAL_STATS[m.group(2).lower()], float(m.group(1)), ["hazard"])]),
    (r"\+([\d.]+)% to Critical Damage Bonus with Traps", lambda m: [effect("flat", "critBonus", float(m.group(1)), ["trap"])]),
    (r"([\d.]+)% increased Hazard Damage", lambda m: [effect("increased", "damage", float(m.group(1)), ["hazard"])]),
    (SIGNED + r" to Level of all Trap Skills", lambda m: [effect("level", "gemLevel", float(m.group(1)), ["trap"])]),
    (SIGNED + r" to Level of all (Slam|Strike|Nova|Storm|Wind|Plant|Hazard|Grenade) Skill Gems", lambda m: [effect("level", "gemLevel", float(m.group(1)), [m.group(2).lower()])]),
    (SIGNED + r" to Level of all ((?:Fire|Cold|Lightning|Chaos|Physical) Spell) Skills", lambda m: level_line(m)),
    (r"([\d.]+)% (more|less) (?:" + SCOPE + r" )?Damage", lambda m: more_damage(m)),
    (r"Hits have ([\d.]+)% reduced Critical Hit Chance against you", lambda m: flat_stat(m, "critTakenLess")),
    (r"Hits against you have ([\d.]+)% reduced Critical Damage Bonus", lambda m: flat_stat(m, "critTakenLess")),
    (r"([\d.]+)% chance to (?:inflict )?(Poison|Bleeding)(?: on Hit)?", lambda m: ailment_chance(m)),
    (r"([\d.]+)% chance to (Poison|cause Bleeding|inflict Bleeding) on Hit(?: with Attacks)?", lambda m: ailment_chance(m)),
    (r"Targets can be affected by \+?(\d+) of your Poisons at the same time", lambda m: flat_stat(m, "poisonStacks")),
    (r"\+?([\d.]+)% of Armour also applies to Elemental Damage", lambda m: flat_stat(m, "armourToElemental")),
    (r"([\d.]+)% of Evasion Rating also grants Elemental Damage reduction", lambda m: flat_stat(m, "evasionToElemental")),
]
COMPILED_STATS = [(re.compile("^" + pattern + r"\.?$", re.IGNORECASE), build) for pattern, build in STAT_PATTERNS]


def more_damage(match):
    tags = scope_tags(match.group(3))
    if tags is None:
        return None
    return [effect("more", "damage", signed_change(match.group(1), match.group(2).lower()), tags)]


def ailment_chance(match):
    name = "poison" if "oison" in match.group(2) else "bleed"
    return [effect("chance", name, float(match.group(1)))]


# ---------- lines that change a rule ----------
# Whole texts of the keystones and notables whose rule the engine applies (public/build2gen.js, "flags"). Everything a
# text costs is in its entry with what it gives: a keystone read for its upside alone would be picked wrongly.
# Ascendancy rules, whole (docs/build-maker-poe2.md, "Ascendancy mechanics"). Shares judged here say why.
UNHOLY_MIGHT = 30.0  # percent of damage gained as chaos (poe2wiki.net/wiki/Unholy_Might)
# Up to 40% more as Concentration goes, which is 30% of the enemy's life and comes back only 5 seconds after it is gone: 20% on average over
# the first 30% of the boss's life, then 40%, so 1 / (0.3 / 1.2 + 0.7 / 1.4) = 1.33, less a little for the 10% that comes back.
NO_MERCY = 32.0
# The Shade that takes 20% is made by a hit on you and lasts 6 seconds, so there isn't one for the first: half.
NEAREST_SHADE = 20.0 / 2
# "Enemies in your Presence" as an aura of yours: the boss stands in it for 75% of the fight (IN_AURA_SHARE in build2gen.js).
IN_PRESENCE = 75.0
THROWING = 8.0  # percent of the time: one attack of 0.8 seconds for every 10
# Three Adaptations at a time, each of the highest element of a hit: one of each on average (poe2wiki.net/wiki/Adaptation).
ONE_ADAPTATION = 10.0
# Its debuff of 12 seconds (cast in 0.7) gives a quarter of the hits' damage again when it ends: 24 of the fight's 30 seconds are under one that ends.
INEVITABLE_AGONY = [effect("flat", "hitDamageAgain", 25.0 * 24 / 30), effect("flat", "timeTaken", 100 * 0.7 / 12), effect("flat", "manaSpent", 178 / 12)]
ASCENDANCY_LINES = {
    "Reveal Weaknesses against Rare and Unique enemies": [effect("flag", "revealsWeakness", None)],
    # The opposite of Blind's effect (poe2wiki.net/wiki/Stolen_Sight).
    "You have Stolen Sight while a Blinded enemy is in your Presence": [
        effect("more", "accuracy", 20.0, condition="enemyBlinded"), effect("more", "evasion", 20.0, condition="enemyBlinded"),
        effect("increased", "critChance", 30.0, condition="enemyBlinded")],
    "Gain the benefits of Bonded modifiers on Runes and Idols": [effect("flag", "bondedAugments", None)],
    # Its other lines are the list of sockets: Helmet, Gloves and Boots one each, Body Armour two (RUNE_TATTOOS in build2gen.js).
    "Can tattoo Runes onto your body, gaining additional Rune-only sockets:": [effect("flag", "runeTattoos", None)],
    **{f"• {sockets}": [effect("minor", "minor", None)] for sockets in ("1 Helmet socket", "2 Body Armour sockets", "1 Gloves socket", "1 Boots socket")},
    "Gain a stack of Jade every second": [effect("flag", "gainsJade", None)],
    "Attacks using your Weapons have Added Physical Damage equal to 25% of the Accuracy Rating on the Weapon": [effect("flat", "weaponAccuracyAsDamage", 25.0)],
    "+1 Ring Slot": [effect("flag", "ringSlot", None)],
    "Can Socket a non-Unique Basic Jewel into the Phylactery": [effect("flag", "jewelSlot", None)],
    "100% increased Effect of bonuses gained from Socketed Jewel": [effect("minor", "minor", None)],  # what "jewelSlot" is worth
    "+1 to Spirit for every 8 Item Energy Shield on Equipped Body Armour": [effect("flat", "spirit", 1.0, condition="per:item energyShield body:8")],
    "+1 to Spirit for every 20 Evasion Rating on Equipped Body Armour": [effect("flat", "spirit", 1.0, condition="per:item evasion body:20")],
    "Cannot gain Spirit from Equipment": [effect("flag", "noGearSpirit", None)],
    "While you are not on Low Mana, you and Allies in your Presence have Unholy Might": [effect("flat", "unholyMight", UNHOLY_MIGHT)],
    "4% increased Magnitude of Unholy Might Buffs you grant per 100 maximum Mana": [effect("increased", "unholyMight", 4.0, condition="per:mana:100")],
    "Lose 5% of maximum Mana per Second": [effect("flat", "manaLost", 5.0)],
    "No inherent Mana Regeneration": [effect("flag", "noManaRegen", None)],
    "Regenerate Mana equal to 6% of maximum Life per second": [effect("flat", "manaRegenOfLife", 6.0)],
    "Curses you inflict have infinite Duration": [effect("flag", "endlessCurses", None)],
    "Skills gain a Base Life Cost equal to Base Mana Cost": [effect("flag", "costsLifeToo", None)],
    "Apply 10 Critical Weakness to Enemies when Consuming a Mark on them": [effect("flat", "totalCrit", 10.0, condition="markConsumed")],
    "Attribute Passive Skills can instead grant 5% increased Damage": [effect("flag", "attributePassivesChange", None)],
    "Attribute Passive Skills can instead grant 5% increased Armour, Evasion and Energy Shield": [effect("minor", "minor", None)],  # the same choice
    "Attribute Passive Skills can instead grant 5% increased Cost Efficiency": [effect("minor", "minor", None)],
    "Cascadable Spells have 20% chance to Echo": [effect("flat", "echoChance", 20.0, requires=["spell"])],
    "Repeatable Spells have 20% chance to Repeat an additional time": [effect("flat", "repeatChance", 20.0, requires=["spell"])],
    "Repeatable Attacks have 20% chance to Repeat an additional time": [effect("flat", "repeatChance", 20.0, requires=["attack"])],
    "Physical Damage with Hits is Lucky": [effect("flag", "luckyPhysical", None)],
    # Purple Flames of Chayula held when a fight is opened (poe2wiki.net/wiki/Flame_of_Chayula): one comes about every 1.2 seconds and lasts
    # 8, so 6 with all of them purple, a count the user agreed to on 2026-12-25; a third of that while the colour is left to chance.
    "Grants Skill: {Into the Breach}": [effect("flat", "purpleFlames", 2.0)],
    "All Flames of Chayula that you manifest are Purple": [effect("flat", "purpleFlames", 4.0)],
    # Inspiring Ally.
    "Increases and Reductions to Companion Damage also apply to you": [effect("flag", "companionDamageToYou", None)],
    # Unleash: a Seal every two cast times, each a repeat for half the damage (sealedRepeats in public/build2gen.js).
    "Supported Spells gain a Seal every 200% of cast time": [effect("flat", "sealCastTimes", 2.0)],
    "A Seal every 200% of cast time": [effect("flat", "sealCastTimes", 2.0)],
    "A maximum of 2 Seals": [effect("minor", "minor", None)],
    "Repeat 1 time per Seal broken": [effect("minor", "minor", None)],
    # Atalui's Bloodletting.
    "Supported Skills have Mana Costs Converted to Life Costs": [effect("flag", "costsLifeInstead", None)],
    "Mana Costs Converted to Life Costs": [effect("flag", "costsLifeInstead", None)],
    "Supported Skills Gain 2% of Damage as extra Physical Damage per 20 Life cost, up to 40%": [effect("flat", "physicalPerLifeCost", 2.0)],
    "Gain 2% of Damage as extra Physical Damage per 20 Life cost, up to 40%": [effect("flat", "physicalPerLifeCost", 2.0)],
    # A boss breaks at once what comes back: the passive after this one, No Mercy, carries what it is worth.
    "Enemies have Maximum Concentration equal to 30% of their Maximum Life": [effect("minor", "minor", None)],
    "Break enemy Concentration on Hit equal to 100% of Damage Dealt": [effect("minor", "minor", None)],
    "Enemies regain 10% of Concentration every second if they haven't lost Concentration in the past 5 seconds": [effect("minor", "minor", None)],
    "Deal up to 40% more Damage to Enemies based on their missing Concentration": [effect("more", "damage", NO_MERCY, condition="recentHit")],
    "20% of Damage from Hits is taken from your nearest Shade's Life before you": [effect("more", "damageTaken", -NEAREST_SHADE)],
    "Grants Skill: {Scapegoat}": [effect("minor", "minor", None)],  # makes that Shade
    "Adapt to the highest Elemental Damage Type of each Hit you take": [effect("minor", "minor", None)],
    "10% less Damage taken of each Elemental Damage Type per matching Adaptation": [effect("more", "damageTaken", -ONE_ADAPTATION, ["elemental"])],
    "Grants Skill: {Sorcery Ward}": [effect("flat", "defenceWard", 30.0)],
    "Sorcery Ward's Barrier can also take Physical and Chaos Damage from Hits": [effect("flag", "wardTakesAll", None)],
    # Twice as much of both at High Mana, which isn't counted; half the mana is the usual state of a pool that is being spent.
    "Grants Skill: {Pyromantic Pact}": [effect("extra", "damage", 4.0 / 2, ["fire"], "per:mana:100", ["spell", "nonChannelling"]),
                                        effect("flat", "costOfMana", 6.1, requires=["spell", "nonChannelling"])],
    "Grants Skill: {Inevitable Agony}": INEVITABLE_AGONY,
    # Master at Arms (GRANTED_HITS in scripts/build_poe2_builds.py). A thrown weapon stands for 10 seconds; throwing it takes one attack, about 8% of them.
    "Grants Skill: {Forge of the Molten One}": [effect("flag", "grantsForge", None), effect("flat", "timeTaken", THROWING)],
    "Grants Skill: {Tempest of the Snowy Peaks}": [effect("flag", "grantsTempest", None), effect("flat", "timeTaken", THROWING)],
    "Grants Skill: {Conduit of the Stormy Seas}": [effect("flag", "grantsConduit", None), effect("flat", "timeTaken", THROWING)],
    "Conduit of the Stormy Seas also Triggers Brinerot Arc when you use a Strike within its radius": [effect("flag", "conduitArcs", None)],
    "Consuming Redblade-Forged causes a Forged Mirage to Echo the Strike": [effect("flag", "strikeEchoes", None)],
    "Grants Skill: {Blades of the Blackguard}": [effect("flag", "grantsBlackguardBlades", None)],
    # Bait and Switch: the hits that come alone, at most one every 4 seconds. Of a boss's, half is judged; and with 40% of the fight "hit recently",
    # the next hit after those 4 seconds comes 8 seconds later on average.
    "Deflect Hits you take if you haven't Deflected Recently": [effect("flat", "deflectsFirst", 50.0)],
    "Deflecting grants a Frenzy Charge if you haven't Deflected Recently": [effect("flat", "chargePerSecond", 1 / 12, ["frenzy"])],
    # The buffs of the two champions (poe2db.tw/us/Champion_of_Sarn and /Champion_of_Theopolis), for 8 seconds each time the stance is entered.
    "Gain Champion of Sarn for 8 seconds when you enter a Sand Stance": [effect("increased", "speed", 10.0, condition="enteredSand"),
                                                                       effect("increased", "evasion", 30.0, condition="enteredSand")],
    "Gain Champion of Theopolis for 8 seconds when you enter a Blood Stance": [effect("increased", "damagingAilmentSpeed", 10.0, ["bleed"], "enteredBlood"),
                                                                              effect("increased", "armour", 30.0, condition="enteredBlood")],
    "You are Blood-Soaked": [effect("flag", "bloodSoaked", None)],
    "Grants Skill: {Elemental Expression}": [effect("flag", "grantsElementalExpression", None)],
    "Trigger Elemental Expression on Melee Critical Hit": [effect("minor", "minor", None)],
    "Grants Skill: {Elemental Storm}": [effect("flag", "grantsElementalStorm", None)],
    "Trigger Elemental Storm on Critical Hit with Spells": [effect("minor", "minor", None)],
    # Demon Form at gem level 20 (poe2wiki.net/wiki/Demon_Form), ten Demonflame at 3% more Spell damage each. "demonflame" is how many of the ten
    # burn on average, "demonflameBeyond" what having no maximum adds to them: demonFormHeld in public/build2gen.js, with the life they cost.
    "Grants Skill: {Demon Form}": [effect("flag", "demonForm", None), effect("increased", "castSpeed", 25.0, ["spell"], "demonForm"),
                                   effect("more", "damage", 30.0, ["spell"], "demonflame")],
    "Demonflame has no maximum": [effect("flag", "endlessDemonflame", None), effect("more", "damage", 30.0, ["spell"], "demonflameBeyond")],
    "Grants Skill: {Hollow Resonance}": [effect("flag", "grantsHollowResonance", None)],
    "For each colour of Socketed Support Gem that is most numerous, gain:": [effect("minor", "minor", None)],
    "•Blue: Skills have 30% less cost": [effect("more", "cost", -30.0, condition="mostSupports:blue")],
    "•Green: 40% less Movement Speed Penalty from using Skills while Moving": [effect("minor", "minor", None)],
    # Darkness (poe2wiki.net/wiki/Darkness): 3% more damage for each point an ambushing attack spends.
    "Spend 30 Darkness if possible to count as Attacking from Stealth": [effect("flat", "darknessSpent", 30.0)],
    "30% less effect of Darkness": [effect("more", "darknessEffect", -30.0)],
}
RULE_LINES = {
    # Uniques.
    "Chaos Resistance is zero": [effect("flat", "resistanceGone", 100.0, ["chaos"])],
    "You have no Elemental Resistances": [effect("flat", "resistanceGone", 100.0, ["fire", "cold", "lightning"])],
    "You have no Lightning Resistance": [effect("flat", "resistanceGone", 100.0, ["lightning"])],
    "Life Recharges": [effect("flag", "lifeRecharges", None)],
    "Inevitable Attack Critical Hits": [effect("flag", "inevitableCrits", None, requires=["attack"])],
    "Flasks do not recover Life": [effect("flag", "noFlaskLife", None)],
    "Mana Recovery other than Regeneration cannot Recover Mana": [effect("flag", "onlyRegeneratedMana", None)],
    "You lose 5% of maximum Energy Shield per second": [effect("flat", "energyShieldLost", 5.0)],
    "+0.1 second to Total Cast Time": [effect("flat", "castSeconds", 0.1)],
    "Evasion Rating is doubled if you have not been Hit Recently": [effect("more", "evasion", 100.0, condition="notRecentlyHit")],
    "Ignite you inflict deals Chaos Damage instead of Fire Damage": [effect("flag", "igniteIsChaos", None)],
    "Bleeding you inflict deals Fire Damage instead of Physical Damage": [effect("flag", "bleedIsFire", None)],
    "Always Poison on Hit with this weapon": [effect("chance", "poison", 100.0, requires=["attack"])],
    # A boss has 50% elemental resistance (BOSS in build2gen.js); no more than that can be penetrated.
    "Hits with this weapon Penetrate infinite Lightning Resistance of Shocked monsters": [effect("penetration", "resistance", 50.0, ["lightning"], condition="enemyShocked", requires=["attack"])],
    "Hits with this weapon Penetrate infinite Cold Resistance of Chilled monsters": [effect("penetration", "resistance", 50.0, ["cold"], condition="enemyChilled", requires=["attack"])],
    "Your maximum Energy Shield is equal to 250% of your Strength": [effect("flat", "shieldOfStrength", 250.0)],
    "Gain no inherent bonus from Intelligence": [effect("flag", "noInherentIntelligence", None)],
    "Regenerate 2 Life per second for every 10 Intelligence": [effect("flat", "lifeRegenFlat", 2.0, condition="per:int:10")],
    "30% increased Life and Mana Regeneration Rate": [effect("increased", "lifeRegen", 30.0), effect("increased", "manaRegen", 30.0)],
    # Ten seconds without a hit don't come in a boss fight: no recharge at all, however fast it would be.
    "Your base Energy Shield Recharge Delay is 10 seconds": [effect("flag", "noRecharge", None)],
    "You have no Spirit": [effect("more", "spirit", -100.0)],
    "Modifiers to Maximum Block Chance instead apply to Maximum Resistances": [effect("flag", "blockMaximumToResistances", None)],
    "Armour is increased by Uncapped Fire Resistance": [effect("flag", "armourOfFire", None)],
    "Energy Shield is increased by Uncapped Cold Resistance": [effect("flag", "shieldOfCold", None)],
    "Evasion Rating is increased by Uncapped Lightning Resistance": [effect("flag", "evasionOfLightning", None)],
    "Convert All Armour to Evasion Rating": [effect("flag", "armourToEvasion", None)],
    "Cannot use Projectile Attacks": [effect("more", "damage", -100.0, requires=["attack", "projectile"])],
    # The Three Dragons: three lines, one rule.
    "Fire Damage from Hits Contributes to Shock Chance instead of Flammability and Ignite Magnitudes": [effect("flag", "swappedAilments", None)],
    "Cold Damage from Hits Contributes to Flammability and Ignite Magnitudes instead of Chill Magnitude or Freeze Buildup": [effect("flag", "swappedAilments", None)],
    "Lightning Damage from Hits Contributes to Freeze Buildup instead of Shock Chance": [effect("flag", "swappedAilments", None)],
    # Less damage taken from hits, between 40% and 10% and back every 20 seconds (poe2wiki.net/wiki/Runic_Influx): the middle on average, but the largest
    # hit survived counts the 10% that is always there (0.9 of the hit instead of 0.75: a fifth more).
    "Runic Influx": [effect("more", "damageTaken", -25.0), effect("more", "worstTaken", 20.0)],
    "Bear Skills Convert 80% of Physical Damage to Fire Damage": [{**effect("conversion", "damage", 80.0, ["fire"], requires=["bear"]), "from": ["physical"]}],
    "Convert 100% of Fire Damage with Mace Skills to Cold Damage": [{**effect("conversion", "damage", 100.0, ["cold"], requires=["attack", "mace"]), "from": ["fire"]}],
    "25% increased bonuses gained from left Equipped Ring": [effect("flat", "ringBonus", 25.0)],
    "25% increased bonuses gained from right Equipped Ring": [effect("flat", "ring2Bonus", 25.0)],
    "Enemies in your Presence have no Elemental Resistances": [effect("flat", "elementalRemoved", IN_PRESENCE)],
    "Chaos Resistance of Enemies in your Presence is 0": [effect("flat", "chaosRemoved", IN_PRESENCE)],
    "Always Hits": [effect("flag", "alwaysHits", None)],
    "Flammability Magnitude is doubled": [effect("more", "flammability", 100.0)],
    "Gain 1% of damage as Fire damage per 1% Chance to Block": [effect("extra", "damage", 1.0, ["fire"], condition="per:block:1")],
    # Resonance, whole.
    "Gain Power Charges instead of Frenzy Charges": [effect("flag", "frenzyBecomesPower", None)],
    "Gain Frenzy Charges instead of Endurance Charges": [effect("flag", "enduranceBecomesFrenzy", None)],
    "Gain Endurance Charges instead of Power Charges": [effect("flag", "powerBecomesEndurance", None)],
    # Elemental Equilibrium, whole.
    "Create Cold Infusion Remnants instead of Lightning": [effect("flag", "lightningBecomesCold", None)],
    "Create Fire Infusion Remnants instead of Cold": [effect("flag", "coldBecomesFire", None)],
    "Create Lightning Infusion Remnants instead of Fire": [effect("flag", "fireBecomesLightning", None)],
    "When collecting an Elemental Infusion, gain another different Elemental Infusion": [effect("flag", "anotherInfusion", None)],
    "Gain a Power Charge when you consume an Elemental Infusion": [effect("flag", "powerFromInfusion", None)],
    "Gain an additional Charge when you gain a Charge": [effect("flat", "chargeExtra", 100.0, [kind]) for kind in PLAIN_CHARGES],
    "Quarterstaff Skills that consume Power Charges count as consuming an additional Power Charge": [
        effect("flat", "chargeCountedMore", 1.0, ["power"], requires=["quarterstaff"])],
    "Spells which do not already consume Power Charges consume a Power Charge if able to deal 40% more Damage": [
        effect("flat", "chargeSpentByUse", 1.0, ["power"], requires=["spell"]),
        effect("more", "damage", 40.0, ["spell"], condition="spent:power")],
    "Consumes one of each Charge every 10 seconds": [effect("flag", "chargeRegulation", None)],
    "No Rage effect": [effect("flag", "noRageEffect", None)],
    "Cannot consume Charges": [effect("flag", "chargesNotSpent", None)],
    "Cannot consume Infusions": [effect("flag", "infusionsNotSpent", None)],
    **{f"Cannot consume {name.title()}s": [effect("flat", "chargeNotSpent", 1.0, [kind])] for name, kind in CHARGE_KINDS.items() if "infusion" in name},
    # The plans use one weapon set.
    "Must be active in both Weapon Sets": [effect("minor", "minor", None)],
    # Nothing here counts Rage as lost: the gains the plans count come more often than every 4 seconds.
    "No Inherent loss of Rage": [effect("minor", "minor", None)],
    "Cannot inflict Bleeding": [effect("flag", "noBleed", None)],
    "You can apply an additional Curse": [effect("flag", "extraCurse", None)],
    "Double Activation Delay of Curses": [effect("flat", "curseDelayTimes", 1.0)],
    "Curses have no Activation Delay": [effect("flag", "noCurseDelay", None)],
    "Cannot Shock": [effect("flag", "noShock", None)],
    "Cannot Ignite": [effect("flag", "noIgnite", None)],
    "Cannot inflict Ignite": [effect("flag", "noIgnite", None)],
    "Cannot Break Armour": [effect("flag", "noBreak", None)],
    "Fully Broken Armour you inflict increases all Damage Taken from Hits instead": [effect("flag", "brokenTakes", None, list(DAMAGE_TYPES))],
    "Enemies in your Presence are Blinded": [effect("flat", "blindChance", 100.0)],
    "Blind enemies on Hit": [effect("flat", "blindChance", 100.0)],
    "Maim on Hit": [effect("flat", "maimChance", 100.0)],
    "Always Maim on Hit": [effect("flat", "maimChance", 100.0)],
    "Withered you inflict also increases Chaos Hit Damage Taken": [effect("flag", "witherChaosHits", None)],
    "You deal no Damage over Time": [effect("flag", "noDamageOverTime", None)],
    "Cold Damage from Hits also Contributes to Flammability and Ignite Magnitudes": [effect("flag", "igniteByCold", None)],
    "Chaos Damage from Hits also Contributes to Flammability and Ignite Magnitudes": [effect("flag", "igniteByChaos", None)],
    "Cannot inflict Shock": [effect("flag", "noShock", None)],
    "Cannot inflict Elemental Ailments": [effect("flag", "noShock", None), effect("flag", "noIgnite", None), effect("flag", "noChill", None)],
    "Cannot inflict Freeze, Shock or Ignite": [effect("flag", "noShock", None), effect("flag", "noIgnite", None)],
    "All Damage from Hits Contributes to Shock Chance": [effect("flag", "shockByAllDamage", None)],
    "Targets can be affected by two of your Shocks at the same time": [effect("flag", "twoShocks", None)],
    "Inflict Exposure for 8 seconds on Shocking a target": [effect("flag", "exposureOnShock", None)],
    "Enemies in your Presence have Exposure": [effect("flag", "exposure", None)],
    "Life Leech recovers based on your Elemental damage as well as Physical damage": [effect("flag", "lifeLeechElemental", None)],
    "Leech recovers based on Chaos Damage as well as Physical Damage": [effect("flag", "leechChaos", None)],
    "Can only use a Normal Body Armour": [effect("flag", "normalBody", None)],
    **ASCENDANCY_LINES,
    "Grants Skill: {Fire Spell on Hit}": [effect("flag", "grantsFireSpellOnHit", None)],
    "Evasion Rating from Equipped Helmet, Gloves and Boots is doubled": [effect("flat", "smallPiecesEvasion", 100.0)],
    "Evasion Rating from Equipped Body Armour is halved": [effect("flat", "bodyEvasion", -50.0)],
    "Physical Damage Reduction from Armour is based on your combined Armour and Evasion Rating": [effect("flag", "evasionAsArmour", None)],
    "Modifiers to Maximum Fire Resistance also grant Maximum Cold and Lightning Resistance": [effect("flag", "fireMaximumToOthers", None)],
    "Inherent bonuses gained from Attributes are doubled": [effect("flag", "doubleInherent", None)],
    "Inevitable Critical Hits": [effect("flag", "inevitableCrits", None)],
    "Chaos Resistance is doubled": [effect("flag", "doubleChaosResistance", None)],
    "Inherent Life granted by Strength is halved": [effect("flag", "halfStrengthLife", None)],
    "Chance to Evade is Unlucky": [effect("flag", "evadeUnlucky", None)],
    "Chance to Deflect is Lucky": [effect("flag", "deflectLucky", None)],
    "Energy Shield does not Recharge": [effect("flag", "noRecharge", None)],
    "Life Recharges instead of Energy Shield": [effect("flag", "lifeRecharges", None)],
    # Regeneration is counted for life and energy shield together already.
    "Excess Life Recovery from Regeneration is applied to Energy Shield": [effect("minor", "minor", None)],
    "Mana Costs are Doubled": [effect("more", "cost", 100.0)],
    "Fire Spells Convert 100% of Fire Damage to Chaos Damage": [
        {**effect("conversion", "damage", 100.0, ["chaos"], requires=["spell", "fire"]), "from": ["fire"]}],
    "Cannot have Energy Shield": [effect("more", "energyShield", -100.0)],
    "You have no Critical Damage Bonus": [effect("more", "critBonus", -100.0)],
    "Hits with this Weapon have no Critical Damage Bonus": [effect("more", "critBonus", -100.0, ["attack"])],
    "Causes Bleeding on Hit": [effect("chance", "bleed", 100.0, ["attack"])],
    "Never deal Critical Hits": [effect("flag", "noCrit", None)],
    "Accuracy Rating is Doubled": [effect("more", "accuracy", 100.0)],
    "Maximum Life is 1": [effect("flag", "lifeIsOne", None)],
    "Immune to Chaos Damage and Bleeding": [effect("flag", "chaosImmune", None)],
    "Converts all Evasion Rating to Armour": [effect("flag", "evasionToArmour", None)],
    "75% of Damage Converted to Fire Damage": [effect("conversion", "damage", 75.0, ["fire"])],
    "Deal no Non-Fire Damage": [effect("flag", "onlyFire", None)],
    "Convert 100% of maximum Energy Shield to maximum Mana": [effect("flag", "energyShieldToMana", None)],
    "50% more Magnitude of Bleeding you inflict": [effect("more", "ailmentMagnitude", 50.0, ["bleed"])],
    "No Elemental Damage": [effect("more", "damage", -100.0, ["elemental"])],
    "No Chaos Damage": [effect("more", "damage", -100.0, ["chaos"])],
    "Critical Hits ignore non-negative Enemy Monster Elemental Resistances": [effect("flag", "critIgnoresElemental", None)],
    "Double the number of your Poisons that targets can be affected by at the same time": [effect("flag", "doublePoisons", None)],
    # 25 above the usual 50.
    "Maximum Block chance is 75%": [effect("flat", "maxBlock", 25.0)],
    # Says only that "excess chance to Hit" below exists; the number is in that line.
    "Chance to Hit with Attacks can exceed 100%": [effect("minor", "minor", None)],
    # The buff's own figures, poe2wiki.net/wiki/Arcane_Surge.
    "You have Arcane Surge": [effect("increased", "castSpeed", 15.0, ["spell"]), effect("more", "manaRegen", 20.0)],
    # 2% skill speed, 10% evasion and 1% movement speed a stack (poe2wiki.net/wiki/Tailwind). Every stack goes when a
    # hit lands, so three are counted.
    "Gain Tailwind on Skill use": [effect("increased", "speed", 6.0), effect("increased", "evasion", 30.0),
                                   effect("increased", "movementSpeed", 3.0)],
    # A unique enemy dies at 5% life (poe2wiki.net/wiki/Culling_Strike); PoE 1's vocabulary counts its 10%.
    "Culling Strike": [effect("more", "damage", 5.0)],
}


# ---------- one line ----------
def required_weapon(line):
    """Takes "with Spears" or "while wielding a Quarterstaff" off the line: (the rest, the tag), or (line, None)."""
    for words, tag in NEW_WEAPON_WORDS:
        match = re.search(r" (?:with|while wielding an?) " + words + r"\b", line)
        if match:
            return line[:match.start()] + line[match.end():], tag
    return line, None


# What each legacy on a Mageblood gives (poe2wiki.net/wiki/Mageblood). Two of the same don't add up: each spare one raises
# the effect of all.
LEGACIES = {
    "Amethyst": ["+45% to Chaos Resistance"], "Basalt": ["150% increased Armour"], "Bismuth": ["+45% to all Elemental Resistances"],
    "Diamond": ["75% increased Critical Hit Chance"], "Gold": ["45% increased Rarity of Items found"], "Granite": ["+2000 to Armour"],
    "Jade": ["+2000 to Evasion Rating"], "Quicksilver": ["30% increased Movement Speed"],
    "Ruby": ["+60% to Fire Resistance", "+5% to Maximum Fire Resistance"],
    "Sapphire": ["+60% to Cold Resistance", "+5% to Maximum Cold Resistance"],
    "Topaz": ["+60% to Lightning Resistance", "+5% to Maximum Lightning Resistance"],
    "Silver": ["30% increased Skill Speed"], "Stibnite": ["150% increased Evasion Rating"], "Sulphur": ["60% increased Damage"],
}


RANDOM_ELEMENTS = ("fire", "cold", "lightning")


def taken_as(value, taken_type, from_type):
    return {**effect("flat", "damageTakenAs", value, [taken_type]), "from": [from_type]}


# Defences the engine counts, tried before UNCOUNTED, whose words (Runic Ward, the recharge's delay) cover the lines it doesn't.
DEFENCE_PATTERNS = [
    (r"([\d.]+)% of Damage is taken from Mana before Life", lambda m: flat_stat(m, "manaBeforeLife")),
    (r"([\d.]+)% of Damage is taken from Mana before Life if you've used a Mana Flask in the past 8 seconds",
     lambda m: [effect("flat", "manaBeforeLife", float(m.group(1)), condition="manaFlask")]),
    (r"([\d.]+)% of Elemental Damage is taken from Mana before Life", lambda m: flat_stat(m, "manaBeforeLife", ["elemental"])),
    (r"All Damage is taken from Mana before Life", lambda m: [effect("flat", "manaBeforeLife", 100.0)]),
    (r"Hit damage is taken from Mana before Life if your current Mana is higher than your current Life",
     lambda m: [effect("flag", "manaBeforeLifeWhenHigher", None)]),
    (r"([\d.]+)% slower start of Energy Shield Recharge", lambda m: [effect("increased", "esRechargeStart", -float(m.group(1)))]),
    (r"([+-][\d.]+) seconds? to base Energy Shield Recharge delay", lambda m: flat_stat(m, "rechargeDelay")),
    (r"([\d.]+)% (increased|reduced) speed of Recoup Effects",
     lambda m: [effect("increased", "recoupSpeed", signed_change(m.group(1), m.group(2)))]),
    (r"([\d.]+)% of Damage Taken Recouped as Life, Mana and Energy Shield", lambda m: flat_stat(m, "recoup")),
    (r"([\d.]+)% of Physical Damage from Hits taken as Damage of a Random Element",
     lambda m: [taken_as(float(m.group(1)) / len(RANDOM_ELEMENTS), element, "physical") for element in RANDOM_ELEMENTS]),
    (r"([\d.]+)% of Chaos Damage from Hits taken as Damage of a random Element",
     lambda m: [taken_as(float(m.group(1)) / len(RANDOM_ELEMENTS), element, "chaos") for element in RANDOM_ELEMENTS]),
    (r"([\d.]+)% of Non-Fire Damage is taken as Fire damage",
     lambda m: [taken_as(float(m.group(1)), "fire", source) for source in ("physical", "cold", "lightning", "chaos")]),
    # Runic Ward (poe2wiki.net/wiki/Runic_Ward).
    (r"\+([\d.]+) to maximum Runic Ward", lambda m: flat_stat(m, "runicWard")),
    (r"([\d.]+)% (increased|reduced) (?:maximum )?Runic Ward", lambda m: [effect("increased", "runicWard", signed_change(m.group(1), m.group(2)))]),
    (r"Gain ([\d.]+)% of maximum Life as Extra maximum Runic Ward", lambda m: flat_stat(m, "lifeToRunicWard")),
    (r"([\d.]+)% (increased|reduced) Runic Ward Regeneration Rate", lambda m: [effect("increased", "runicWardRegen", signed_change(m.group(1), m.group(2)))]),
]
COMPILED_DEFENCES = [(re.compile("^" + pattern + r"\.?$", re.IGNORECASE), build) for pattern, build in DEFENCE_PATTERNS]


def defence_reading(line):
    for pattern, build in COMPILED_DEFENCES:
        match = pattern.match(line)
        if match:
            return build(match)
    return None


def is_uncounted(line):
    for pattern in UNCOUNTED_PATTERNS:
        if pattern.search(line):
            return True
    return False


def split_when(line):
    """(core, condition words) of "12% increased Damage while on Full Life", or (line, None)."""
    match = re.search(r"\s+(?:while|if|when|during|against|for each|per(?! second))\b.*$", line)
    if match is None:
        return line, None
    return line[:match.start()], match.group(0).strip()


def own_reading(line):
    """The PoE 2 stat this line is, or None. A condition keeps its words when the PoE 1 vocabulary doesn't know it:
    condition "other" is never counted by the engine."""
    # A line that is one of the patterns whole comes first: "Hits against you have ..." isn't cut at "against".
    core, when = split_when(line)
    return matched_stat(line, None) or (matched_stat(core, when) if when is not None else None)


def matched_stat(text, when):
    for pattern, build in COMPILED_STATS:
        match = pattern.match(text)
        if match is None:
            continue
        found = build(match)
        if found is None:
            continue
        if when is not None:
            condition = condition_id(when)
            for one in found:
                one["condition"] = condition
        return found
    return None


# PoE 2's own condition clauses, and those PoE 1's vocabulary takes for another one ("when not on Full Life", "while
# Bleeding", which is about you). public/build2gen.js says how much of a fight each holds: from the build's own figures where
# it can (FIGURE_CONDITIONS), else by CONDITION_UPTIME.
YOU_HAVE = r"if you(?:'ve| have) "
CONDITION_CLAUSES = [
    *[(YOU_HAVE + rf"consumed an? {kind} (?:charge )?(?:in the past (?:8|eight) seconds)", f"spentLately:{name}") for kind, name in CHARGE_KINDS.items()],
    *[(YOU_HAVE + rf"consumed an? {kind} (?:charge )?recently", f"spentRecently:{name}") for kind, name in CHARGE_KINDS.items()],
    *[(YOU_HAVE + rf"gained an? {kind} (?:charge )?recently", f"gainedRecently:{name}") for kind, name in CHARGE_KINDS.items()],
    *[(rf"(?:while|if) you have an? {kind}(?: charge)?", f"has:{name}") for kind, name in CHARGE_KINDS.items()],
    *[(YOU_HAVE + rf"spent an? {kind} (?:charge )?recently", f"spentRecently:{name}") for kind, name in CHARGE_KINDS.items()],
    # Not the same as a boss that bleeds: consuming the bleeding ends it, and a boss dies once.
    (YOU_HAVE + r"consumed bleeding recently", "other"),
    (r"while a buried blade is in your presence", "bladeNear"),
    (r"while at least 5 buried blades are in your presence", "fiveBladesNear"),
    (YOU_HAVE + r"killed a bleeding enemy recently", "recentKill"),
    (YOU_HAVE + r"consumed an elemental infusion recently", "spentRecently:infusion"),
    (r"if you have a charge", "has:charge"),
    (r"if you have an infusion", "has:infusion"),
    (r"while you are not at maximum rage", "belowMaximumRage"),
    (r"while at maximum rage", "maximumRage"),
    (r"while your companion is in your presence", "companionNear"),
    (r"while you have an ally in your presence", "allyNear"),
    (r"while shapeshifted", "shapeshifted"),
    (r"while moving", "moving"),
    (r"while stationary", "stationary"),
    (r"while surrounded", "surrounded"),
    (r"while wielding a martial weapon", "martialWeapon"),
    (r"while you have energy shield", "hasEnergyShield"),
    (r"(?:while|when) not on full life", "notFullLife"),
    (YOU_HAVE + r"hit an enemy recently", "recentHit"),
    (YOU_HAVE + r"dealt a critical hit recently", "recentCrit"),
    (r"if you haven't dealt a critical hit recently", "noRecentCrit"),
    (YOU_HAVE + r"attacked recently", "recentAttack"),
    (YOU_HAVE + r"dealt a melee hit in the past eight seconds", "recentMeleeHit"),
    (YOU_HAVE + r"dealt a projectile attack hit in the past eight seconds", "recentProjectileHit"),
    (YOU_HAVE + r"shocked an enemy recently", "recentShock"),
    (r"against enemies affected by elemental ailments", "enemyElementalAilment"),
    (r"against enemies affected by ailments", "enemyAilment"),
    (r"against enemies with exposure", "enemyExposed"),
    (YOU_HAVE + r"used a (?:mana )?flask in the past 8 seconds", "manaFlask"),
    (YOU_HAVE + r"used a life flask in the past 8 seconds", "lifeFlask"),
    (r"while you have no life flask uses left", "noLifeFlask"),
    (r"while (?:bleeding|poisoned|shocked|chilled|ignited|frozen|on (?:shocked|chilled|ignited) ground)", "ownAilment"),
    (r"against enemies with fully broken armour", "enemyArmourBroken"),
    (r"while affected by a herald", "affectedBy:Herald"),
    (r"against enemies with an open weakness", "openWeakness"),
    (r"while an enemy with an open weakness is in your presence", "openWeaknessNear"),
    (r"if you have no energy shield", "noEnergyShield"),
    (r"against blinded enemies", "enemyBlinded"),
    (r"against maimed enemies", "enemyMaimed"),
]
COMPILED_CLAUSES = [(re.compile(pattern), name) for pattern, name in CONDITION_CLAUSES]


def own_condition(words):
    """PoE 2's id for a condition clause, or None."""
    lowered = words.lower()
    for pattern, name in COMPILED_CLAUSES:
        if pattern.fullmatch(lowered):
            return name
    return None


def condition_id(words):
    """The clause's id: PoE 2's own, else the PoE 1 vocabulary's, which reads "10% increased Damage <clause>"."""
    own = own_condition(words)
    if own is not None:
        return own
    read = read_line("10% increased Damage " + words)
    if read.get("understood"):
        return read.get("condition") or "other"
    return "other"


def poe1_reading(line):
    """The PoE 1 vocabulary's reading of the line, with PoE 2's words for the same stats put into PoE 1's. A line about
    two defences ("Armour and Evasion Rating") gives an effect for each."""
    wording = line.replace("Critical Hit Chance", "Critical Strike Chance").replace("Critical Hit", "Critical Strike")
    read = read_line(wording)
    if not read.get("understood"):
        return None
    if read["kind"] == "level" and read["stat"] != "gemLevel":
        return None
    kept = [kept_fields(found) for found in both_defences(line, read)]
    clause = split_when(line)[1]
    own = own_condition(clause) if clause is not None else None
    if own is not None:
        for one in kept:
            one["condition"] = own
    return kept


def kept_fields(read):
    kept = {key: read.get(key) for key in ("kind", "stat", "tags", "value", "subject", "condition", "requires")}
    for extra in ("from", "defence", "per", "as", "skill"):
        if read.get(extra):
            kept[extra] = read[extra]
    kept["tags"] = kept["tags"] or []
    kept["requires"] = kept["requires"] or []
    return kept


# "Attacks Gain 5% of Damage as Extra Fire Damage", "Projectiles deal 25% increased Damage with Hits against ...": the
# words after who does it are read as usual, and hold only for a skill of that kind.
KIND_PREFIX = re.compile(r"^(Attacks|Spells|Projectiles) (?:deal |have |(?=Gain ))")
PREFIX_TAGS = {"Attacks": "attack", "Spells": "spell", "Projectiles": "projectile"}


def reading_of_kind(line):
    match = KIND_PREFIX.match(line)
    if match is None:
        return None
    rest = line[match.end():].replace(" with Hits against ", " against ").replace(" as extra ", " as Extra ")
    found = own_reading(rest) or poe1_reading(rest)
    if found is None:
        return None
    for one in found:
        one["requires"] = list(one["requires"]) + [PREFIX_TAGS[match.group(1)]]
    return found


# "3% increased Spell Damage per 100 maximum Mana": what the build has is known to the engine, which counts the whole steps
# (scalingSteps in public/build2gen.js). The condition is "per:<amount's name>:<one step>", with ":<most steps>" after a cap.
SCALING_AMOUNTS = [
    (r"maximum life", "life"), (r"maximum mana(?: you have)?", "mana"), (r"maximum energy shield", "energyShield"), (r"spirit", "spirit"),
    (r"strength", "str"), (r"dexterity", "dex"), (r"intelligence", "int"), (r"of your lowest attribute", "lowestAttribute"),
    (r"(?:player )?levels?", "level"), (r"(?:chance to block(?: attack damage)?|block chance)", "block"),
    (r"(?:capped )?chaos resistance", "chaosResistance"), (r"fire resistance you have", "fireResistance"), (r"cold resistance you have", "coldResistance"),
    (r"rage", "rage"), (r"endurance charge", "charges endurance"), (r"frenzy charge", "charges frenzy"), (r"power charge", "charges power"),
    (r"(?:total )?item armour on equipped armour items", "item armour"), (r"(?:total )?item evasion on equipped armour items", "item evasion"),
    (r"(?:total )?item energy shield on equipped armour items", "item energyShield"),
    (r"(?:connected )?red support gems?(?: socketed)?", "supports red"), (r"(?:connected )?green support gems?(?: socketed)?", "supports green"),
    (r"(?:connected )?blue support gems?(?: socketed)?", "supports blue"),
    (r"item armour and evasion on equipped shield", "item armour+evasion offhand"), (r"minion in your presence", "minions"), (r"buried blade in your presence", "blades"),
]
ITEM_DEFENCES = {"armour": "armour", "evasion": "evasion", "evasion rating": "evasion", "energy shield": "energyShield"}
ITEM_PIECES = {"body armour": "body", "helmet": "helmet", "gloves": "gloves", "boots": "boots", "shield": "offhand"}
ITEM_AMOUNT = re.compile("(?:item )?(" + "|".join(ITEM_DEFENCES) + ") on equipped (" + "|".join(ITEM_PIECES) + ")")
SCALING_LINE = re.compile(r"^(.+?) per (?:([\d.]+)%? )?((?:(?! per ).)+?)(?:, up to (?:a maximum of )?([\d.]+)%?)?$", re.IGNORECASE)


def scaling_amount(words):
    lowered = words.lower()
    for pattern, name in SCALING_AMOUNTS:
        if re.fullmatch(pattern, lowered):
            return name
    item = ITEM_AMOUNT.fullmatch(lowered)
    return f"item {ITEM_DEFENCES[item.group(1)]} {ITEM_PIECES[item.group(2)]}" if item else None


def scaling_reading(line):
    """The effects of a line that grows with something the build has, or None when it isn't one."""
    match = SCALING_LINE.match(line.replace(" for each Minion in your Presence", " per Minion in your Presence"))
    amount = scaling_amount(match.group(3)) if match else None
    if amount is None:
        return None
    found = own_reading(match.group(1)) or poe1_reading(match.group(1)) or reading_of_kind(match.group(1))
    if found is None:
        return None
    for one in found:
        if one.get("condition") or not one.get("value"):
            return None
        one["condition"] = f"per:{amount}:{match.group(2) or 1}"
        if match.group(4):
            one["condition"] += f":{int(float(match.group(4)) / abs(one['value']))}"
    return found


BODY_ARMOUR_GRANTS = "Body Armour grants "


# "Empowered Attacks deal 16% increased Damage": counted for the share of the attacks a Warcry empowers or an ancestor boosts.
SOME_ATTACKS = re.compile(r"^(Empowered|Ancestrally Boosted) Attacks (?:deal |have |(?=Gain ))")
SOME_ATTACKS_CONDITION = {"Empowered": "empowered", "Ancestrally Boosted": "boosted"}


def some_attacks_reading(line):
    match = SOME_ATTACKS.match(line)
    if match is None:
        return None
    rest = line[match.end():].replace(" as extra ", " as Extra ").replace(" of damage ", " of Damage ").replace(" damage as ", " Damage as ")
    rest = re.sub(r"(Extra \w+) damage$", r"\1 Damage", rest)
    found = own_reading(rest) or poe1_reading(rest)
    if found is None or any(one.get("condition") for one in found):
        return None
    for one in found:
        one["condition"] = SOME_ATTACKS_CONDITION[match.group(1)]
        one["requires"] = list(one["requires"]) + ["attack"]
    return found


# "Minions have 5% increased Attack Speed", "Minions from Supported Skills deal 30% more Damage": the words after who does it are
# read as usual and belong to the minions (subject "minion").
MINION_PREFIX = re.compile(r"^(?:Your |Supported )?Minions (?:from Supported Skills )?(?:have |deal |gain |(?=Gain |Convert ))")


def minion_reading(line):
    """What the line gives minions, or None. A Command skill is another skill than the minion's own attack."""
    match = MINION_PREFIX.match(line)
    if match is None or "Command" in line or "Minions'" in line:
        return None
    rest = line[match.end():]
    found = scaling_reading(rest) or own_reading(rest) or poe1_reading(rest[0].upper() + rest[1:])
    if found is None:
        return None
    for one in found:
        one["subject"] = "minion"
    return found


# "Companions deal 12% increased Damage", "Allies in your Presence have 6% increased Attack Speed" (minions and companions are allies; the
# character isn't its own). An ally has to be near: IN_AURA_SHARE of the time, like a boss in an aura.
COMPANION_PREFIX = re.compile(r"^(?:Your )?Companions (?:have |deal |gain |(?=Gain ))")
ALLY_PREFIX = re.compile(r"^Allies in your Presence (?:have |deal |gain |(?=Gain ))")


def companion_reading(line):
    """What the line gives companions or allies, or None."""
    for prefix, subject, condition in ((COMPANION_PREFIX, "companion", None), (ALLY_PREFIX, "ally", "allyNear")):
        match = prefix.match(line)
        if match is None:
            continue
        rest = re.sub(r"^([\d.]+%) Damage as Extra", r"Gain \1 of Damage as Extra", line[match.end():])
        rest = rest.replace("increased damage", "increased Damage")
        found = own_reading(rest) or poe1_reading(rest[0].upper() + rest[1:])
        if found is None or any(one.get("condition") for one in found) and condition:
            return None
        for one in found:
            one["subject"] = subject
            one["condition"] = one.get("condition") or condition
        return found
    return None


# What a totem passive takes. A line about totems is nobody's gain here, but these must be seen: unread, they mark the passive.
TOTEM_COSTS = re.compile(r"^Totems (?:reserve [\d.]+ Spirit each|only use Skills when .*)$")


def read_one(line):
    """The effects of one line, or None when it can't be read whole."""
    if line in RULE_LINES:
        return [dict(found) for found in RULE_LINES[line]]
    if line.startswith(BODY_ARMOUR_GRANTS):
        rest = line[len(BODY_ARMOUR_GRANTS):]
        return read_one(rest[0].upper() + rest[1:])
    if TOTEM_COSTS.match(line):
        return None
    of_minions = minion_reading(line)
    if of_minions is not None:
        return of_minions
    of_defence = defence_reading(line)
    if of_defence is not None:
        return of_defence
    if is_uncounted(line):
        return [effect("minor", "minor", None)]
    of_companions = companion_reading(line)
    if of_companions is not None:
        return of_companions
    if OTHER_OWNERS.match(line):
        return [effect("minor", "minor", None, subject="other")]
    if line.startswith("Skills have ") and line.endswith("Support Gem"):
        line = line[len("Skills have "):]
    without_weapon, weapon = required_weapon(line)
    found = (scaling_reading(without_weapon) or own_reading(without_weapon) or poe1_reading(without_weapon)
             or reading_of_kind(without_weapon) or some_attacks_reading(without_weapon))
    if found is None:
        return None
    if weapon is not None:
        for one in found:
            one["requires"] = list(one["requires"]) + [weapon]
    return found


def read_with_commas(line):
    """A craft mod with two stats in one text ("+12 to Armour, +9 to Evasion Rating"): both read, or None."""
    parts = re.split(r", (?=[+\d]|Gain |Adds |Minions )", line)
    if len(parts) < 2:
        return None
    effects = []
    for part in parts:
        found = read_one(part)
        if found is None:
            return None
        effects.extend(found)
    return effects


def read_stat_line(line):
    whole = read_one(line)
    if whole is not None:
        return whole
    return read_with_commas(line)


def lines_of(texts):
    lines = []
    for text in texts:
        for line in split_lines(shown_text(text)):
            lines.append(clean_line(line))
    return lines


def read_text(texts):
    """(effects, unread lines) of a piece's stat texts. Uncounted lines give no effect and aren't reported."""
    effects = []
    unread = []
    for line in lines_of(texts):
        found = read_stat_line(line)
        if found is None:
            unread.append(line)
            continue
        for one in found:
            if one["kind"] != "minor":
                effects.append(one)
    return effects, unread


def compact(found):
    """An effect without its empty fields, as the data files store it."""
    kept = {}
    for key, value in found.items():
        if value is None or value == [] or (key == "subject" and value == "self"):
            continue
        if isinstance(value, float) and value.is_integer():
            value = int(value)
        kept[key] = value
    return kept


def damage_range(line):
    """"Deals 266 to 399 Fire Damage" -> ("fire", 266.0, 399.0), or None."""
    types = "|".join(name.capitalize() for name in DAMAGE_TYPES)
    match = re.match(r"^Deals (" + NUMBER + r") to (" + NUMBER + r") (" + types + r") Damage$", line)
    if match is None:
        return None
    return match.group(3).lower(), float(match.group(1)), float(match.group(2))


def damage_per_second(line):
    """"Deals 93.9 Chaos damage per second" -> ("chaos", 93.9), or None."""
    types = "|".join(name.capitalize() for name in DAMAGE_TYPES)
    match = re.match(r"^Deals (" + NUMBER + r") (?:base )?(" + types + r") damage per second$", line, re.IGNORECASE)
    if match is None:
        return None
    return match.group(2).lower(), float(match.group(1))

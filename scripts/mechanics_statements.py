"""Hand-written readings of stat lines that are rules rather than numbers: keystones, ascendancy mechanics and
build-defining unique lines. The general grammar in mechanics_vocabulary.py can't read "Hits always Ignite" or
"Strength's Damage bonus applies to all Spell Damage as well", so each such mechanic is written here once, in our
own terms, as one or more effects the generator understands.

Each entry is (pattern, effects). The pattern is a regular expression matched case-insensitively against the
whole line; its first group, when it has one, is the number in the line. Each effect is a dict like those
mechanics_vocabulary.effect() makes; "value": "#" means "the pattern's number", and a plain number is our own
estimate of what the rule is worth (each one says why in a comment).

"minor" effects mark lines we read and deliberately ignore: they don't change how strong a build is in the ways
the generator measures (side systems like Mercenaries, Tinctures and Barks, or pure convenience).
"""

# A number, or a "(low-high)" range (gem text gives level 1 to level 20, unique text gives the roll range).
NUMBER = r"([+-]?(?:\(\d+(?:\.\d+)?-\d+(?:\.\d+)?\)|\d+(?:\.\d+)?))"


def more(stat, tags=None, value="#", condition=None, subject="self"):
    return {"kind": "more", "stat": stat, "tags": tags or [], "value": value, "subject": subject, "condition": condition}


def flat(stat, tags=None, value="#", condition=None, subject="self"):
    return {"kind": "flat", "stat": stat, "tags": tags or [], "value": value, "subject": subject, "condition": condition}


def flag(name, tags=None, subject="self"):
    return {"kind": "flag", "stat": name, "tags": tags or [], "value": None, "subject": subject, "condition": None}


def gemless_flag(name, slot):
    """A flag that holds while the named armour piece has no socketed gems (Precursor's Release)."""
    return {"kind": "flag", "stat": name, "tags": [], "value": None, "subject": "self", "condition": "gemless:" + slot}


def minor():
    return {"kind": "minor", "stat": "minor", "tags": [], "value": None, "subject": "self", "condition": None}


def chance(stat, value="#"):
    return {"kind": "chance", "stat": stat, "tags": [], "value": value, "subject": "self", "condition": None}


def double_damage(tags=None, value="#", condition=None, subject="self"):
    """A chance to deal Double Damage, in percent (100 for "deal Double Damage"). It reads as that much more damage,
    so code that only weighs lines sees about the right size, and the engine (public/buildgen.js, offenceOfView) adds
    the chances of every source up to 100% as the game does instead of multiplying them."""
    found = more("damage", tags, value, condition, subject)
    found["as"] = "doubleDamage"
    return found


def triple_damage(tags=None, value="#", condition=None, subject="self", requires=None):
    """A chance to deal Triple Damage, in percent: twice the hit more on that share. The engine adds the chances up
    to 100% and takes them out of the double damage chance (a triple damage hit isn't also doubled)."""
    found = more("damage", tags, value, condition, subject)
    found["as"] = "tripleDamage"
    if requires:
        found["requires"] = list(requires)
    return found


def lucky(stat, tags=None, value=100, condition=None, subject="self"):
    """A Lucky roll (the better of two; 'value' is the share of rolls it covers, 100 for all of them, negative for
    Unlucky, the worse of two). stat is what is rolled: "critChance" (the chance to crit), "damage" (a hit's damage
    between its least and most, of the tags' damage types) or "critDamage" (the same for critical strikes only). The
    engine works out what the extra roll is worth for the build (public/buildgen.js, luckyRollFactor)."""
    return {"kind": "lucky", "stat": stat, "tags": tags or [], "value": value, "subject": subject, "condition": condition}


def increased(stat, tags=None, value="#", condition=None, subject="self", requires=None):
    found = {"kind": "increased", "stat": stat, "tags": tags or [], "value": value, "subject": subject, "condition": condition}
    if requires:
        found["requires"] = list(requires)
    return found


# Exposure lowers the enemy's resistance to one element by 10%: our understanding of the game's base value, not
# checked against a source (poewiki.net refused an automated read on 2026-11-23; the patch notes only give the
# exceptions, such as Avatar of the Veil's -20% outside Ruthless). The vocabulary writes enemy resistance as a
# negative value.
EXPOSURE_RESISTANCE = 10

# Dark Bargain of Trarthus (its gem text, 3.30): the seventh Ruin sacrifices 50% of life, and the gem's own hit at
# level 20 is 241 to 362 chaos damage, about 300 on average.
RUIN_TO_SACRIFICE = 7
RUIN_SACRIFICED_SHARE = 0.5
RUIN_SKILL_OWN_HIT = 300


def own_resistance(kind, element):
    """"50% less Cold Resistance" (kind "more", the value negated) or "reduced" (kind "increased"): your own
    resistance to the element is multiplied, unlike "-20% to Cold Resistance", which is added."""
    return {"kind": kind, "stat": "ownResistance", "tags": [element], "value": "-#", "subject": "self", "condition": None}


def exposure(element, value=-EXPOSURE_RESISTANCE, condition=None):
    return {"kind": "exposure", "stat": "resistance", "tags": [element], "value": value, "subject": "enemy",
            "condition": condition}


def enemy_takes(value, tags=None, condition=None, requires=None):
    """"Enemies take N% increased Damage", as the vocabulary reads "Nearby Enemies take ..."."""
    found = {"kind": "increased", "stat": "damage", "tags": tags or [], "value": value, "subject": "enemy",
             "condition": condition}
    if requires:
        found["requires"] = list(requires)
    return found


# Malediction on an enemy: "10% reduced Damage" dealt and "10% increased Damage taken" (poedb,
# https://poedb.tw/us/Malediction). Less damage dealt by the enemy is read as less damage taken by you.
MALEDICTION_REDUCED_DAMAGE_DEALT = 10
MALEDICTION_INCREASED_DAMAGE_TAKEN = 10
# Occultist's Malediction starts once 33% of the curse's duration has expired: two thirds of each curse.
MALEDICTION_AFTER_A_THIRD_OF_THE_CURSE = 2 / 3


def malediction_effects(condition, share=1.0):
    less_damage_taken = round(MALEDICTION_REDUCED_DAMAGE_DEALT * share, 1)
    enemy_damage_taken = round(MALEDICTION_INCREASED_DAMAGE_TAKEN * share, 1)
    return [flat("damageTakenLess", value=less_damage_taken, condition=condition),
            enemy_takes(enemy_damage_taken, condition=condition)]


# Shrine buffs (poedb, https://poedb.tw/us/Shrine): Impenetrable is 100% increased Armour, Evasion and Energy Shield;
# the Lesser Brutal and Lesser Massive ones Blunderbore grants are 20% each.
IMPENETRABLE_SHRINE_PERCENT = 100
LESSER_SHRINE_PERCENT = 20


def shrine_buff_effects(condition):
    """Each shrine buff a line grants ("You have Resonating Shrine Buff while affected by no Flasks", Screams of the
    Desiccated's random lines), by name, as its effects while the condition holds. The values are poedb's
    (https://poedb.tw/us/Shrine, read 2026-12-09; Replenishing's mana regeneration as the 3.30 patch notes give it).
    Resonating is poedb's Charged Shrine (its icon is the Resonating Shrine's). Echoing ("Skills Repeat an additional
    time") and Diamond ("All Hits are Critical Strikes") aren't in here: the engine has no reading of either yet, so
    their lines stay unread. The nova shrines (Freezing, Lightning, Skeletal) deal damage of their own we don't count."""
    # "increased Effect of Shrine Buffs on you" (The Gull, Blunderbore) raises each of them (family shrineBuffs).
    def at(effect):
        return scaled_by({**effect, "condition": condition}, "shrineBuffs")
    all_elements = at({"kind": "resistance", "stat": "resistance", "tags": ["elemental"], "value": 50, "subject": "self"})
    gloom_chaos = at({"kind": "extra", "stat": "damage", "tags": ["chaos"], "value": 10, "subject": "self", "from": ["nonChaos"]})
    charge_maximum = [at({"kind": "limit", "stat": kind + "Charges", "tags": [], "value": 1, "subject": "self"})
                      for kind in ("power", "frenzy", "endurance")]
    return {
        "Acceleration": [at(increased("speed", value=50))],
        "Massive": [at(increased("life", value=40)), at(increased("area", value=40))],
        "Impenetrable": [at(increased(stat, value=IMPENETRABLE_SHRINE_PERCENT)) for stat in ("armour", "evasion", "energyShield")],
        "Resistance": [at(flat("maxResistance", value=10)), all_elements],
        "Brutal": [at(increased("damage", value=50))],
        "Gloom": [gloom_chaos],
        "Replenishing": [at(increased("manaRegen", value=200)), at(flat("lifeRegen", value=6.67))],
        "Resonating": charge_maximum,
        "Charged": charge_maximum,
        "Freezing": [minor()],
        "Lightning": [minor()],
        "Shocking": [minor()],
        "Skeletal": [minor()],
    }

# Velka's Brine Ground (poedb, https://poedb.tw/us/Velka_Bloodline): 10% of Physical Damage as Extra Cold and as
# Extra Lightning Damage for allies standing in it.
BRINE_GROUND_EXTRA_PERCENT = 10
# Time of Need's burst, valued as a fixed share of life a second (see its statement): less than its plain 25% a
# second, because it only helps when you aren't on full life and the damage lands in the 4-second window it covers
# (the user's valuation, 2026-11-30).
TIME_OF_NEED_LIFE_PERCENT_PER_SECOND = 15


# Character figures some tree lines are read against: our estimates for a level 90-95 character, not measurements.
# Strength or intelligence of a character that invests in it (base, tree and gear), and dexterity for accuracy.
TYPICAL_MAIN_ATTRIBUTE = 200
TYPICAL_DEXTERITY = 150
# Maximum life of a finished life build (the "ready" threshold is 3,000; most finished builds carry more).
TYPICAL_LIFE = 4500
# Armour plus evasion of a hybrid armour/evasion build.
TYPICAL_ARMOUR_AND_EVASION = 20000


# ---------- Withered, Unholy Might and Chaotic Might ----------
# Withered (the tree's reminder text): each debuff makes the enemy take 6% increased Chaos Damage, up to 15 debuffs,
# and each one expires on its own 2 seconds after it was inflicted. So the debuffs an enemy carries are what arrives
# in 2 seconds: hits a second x the chance to wither on hit x 2. The fight doesn't hold the full 15 unless about 30
# withering hits land every 2 seconds; when the hits pause, the debuffs fall off within 2 seconds (a player's report
# of Phantasms with Command of the Pit, 2026-11-21: "wither fades very fast").
WITHERED_INCREASED_TAKEN = 6
WITHERED_MAXIMUM = 15
WITHERED_SECONDS = 2
# Hits a second on one enemy. A minion army's: our estimate, from a player's report of Phantasms each hitting
# "multiple times per second" (2026-11-21), several of them at once. Your own: our estimate of a fast attack or cast
# on a boss. Not measurements.
MINION_HITS_PER_SECOND = 10
SELF_HITS_PER_SECOND = 4
# Events a second for "chance to gain ... for N seconds on Kill / on Critical Strike", while they happen at all (the
# line's condition says how often that is): our estimates. Kills while clearing a map; crits for a crit build, about
# half of its hits.
KILLS_PER_SECOND_WHILE_KILLING = 2
CRITS_PER_SECOND = 2
# How often public/buildgen.js holds these conditions (CONDITION_UPTIME there). The generator converts damage whatever
# a conversion's condition, so a buff's conversion is written already scaled by how often the buff is up.
CONDITION_SHARE = {None: 1.0, "recentCrit": 0.95, "recentBlock": 0.2, "recentKill": 0.7, "flask": 0.8, "other": 0.5,
                   "minionUnholyMightOnHit": 0.85, "noEnergyShieldPool": 1.0}


def withered_held(chance_percent, hits_per_second=MINION_HITS_PER_SECOND):
    """How many Withered debuffs an enemy carries when every hit has this chance to inflict one."""
    return min(WITHERED_MAXIMUM, hits_per_second * chance_percent / 100 * WITHERED_SECONDS)


def chance_uptime(chance_percent, seconds, events_per_second):
    """How much of the time a buff gained "for N seconds" at a chance on each event is up: the share of N-second
    windows with at least one success."""
    return 1 - (1 - chance_percent / 100) ** (seconds * events_per_second)


# A statement's value as a multiple of its number ("1.2*#"): the more chaos damage each 1% chance to wither is worth
# to minions, linear below the 15-debuff cap (up to a 75% chance at 10 hits a second).
MINION_WITHER_PER_CHANCE_POINT = str(WITHERED_INCREASED_TAKEN * MINION_HITS_PER_SECOND * WITHERED_SECONDS / 100) + "*#"


def wither_more(chance_percent, subject="minion", tags=None, condition=None, share=1.0):
    """A chance to wither on hit as what it is worth: the increased chaos damage taken of the debuffs held, counted as
    more chaos damage (it is the enemy's multiplier, apart from the attacker's own increases). share: how much of the
    time the chance is there (a buff that comes and goes)."""
    hits = MINION_HITS_PER_SECOND if subject == "minion" else SELF_HITS_PER_SECOND
    value = round(WITHERED_INCREASED_TAKEN * withered_held(chance_percent, hits) * share, 1)
    return scaled_by(more("damage", ["chaos"] + (tags or []), value=value, condition=condition, subject=subject), "withered")


def scaled_by(found, family):
    """A line whose size is the effect of a buff or debuff that other lines raise: "20% increased Effect of Withered"
    scales every Withered line the build has (public/buildgen.js, withFamilyScales). The increases were read into
    stats nothing used until 2026-12-04."""
    return dict(found, scaledBy=family)


# The shrine buffs a "while affected by no Flasks" line grants (shrine_buff_effects above).
SHRINE_BUFFS_WITHOUT_FLASKS = shrine_buff_effects("noFlask")


# Your own chance to wither on hit, with an optional cap on the debuffs it keeps up ("if there are 5 or fewer Withered
# Debuffs on Enemy"): read as a chance of nothing until 2026-12-04 (Pathfinder's Nature's Reprisal, Eternal Suffering).
def own_wither_more(chance_percent, debuff_cap=WITHERED_MAXIMUM):
    held = min(debuff_cap, withered_held(chance_percent, SELF_HITS_PER_SECOND))
    return scaled_by(more("damage", ["chaos"], value=round(WITHERED_INCREASED_TAKEN * held, 1)), "withered")


# Elusive: the Assassin's "Gain Elusive on Critical Strike" counts as 8% less damage taken while it is up (our
# estimate of its chance to avoid hits as it decays, written beside that line). A chance to gain it lasts about
# ELUSIVE_SECONDS before it has decayed to little (our estimate), so its uptime is chance_uptime over those seconds.
ELUSIVE_LESS_TAKEN = 8
ELUSIVE_SECONDS = 4
# Tailwind's action speed and Intimidate's increased attack damage taken, from the tree's reminder texts; Intimidate
# lasts the 4 seconds its lines say. Scorch: see Oath of Summer.
TAILWIND_ACTION_SPEED = 8
INTIMIDATE_ATTACK_DAMAGE_TAKEN = 10
INTIMIDATE_SECONDS = 4
SCORCH_RESISTANCE = 10


def elusive_at_chance(events_per_second):
    """The statement value of "N% chance to gain Elusive on <event>": its damage taken less at the uptime the chance
    keeps."""
    def value_of(chance_percent):
        return round(ELUSIVE_LESS_TAKEN * chance_uptime(chance_percent, ELUSIVE_SECONDS, events_per_second), 2)
    return value_of


def one_third(number):
    """A third of the line's number (one of three outcomes)."""
    return round(number / 3, 2)


def intimidate_at_chance(events_per_second):
    """The statement value of "N% chance to Intimidate Enemies for 4 seconds on <event>": the increased attack damage
    taken at the uptime the chance keeps."""
    def value_of(chance_percent):
        return round(INTIMIDATE_ATTACK_DAMAGE_TAKEN * chance_uptime(chance_percent, INTIMIDATE_SECONDS, events_per_second), 2)
    return value_of


def own_wither_line(debuff_cap=WITHERED_MAXIMUM):
    """The statement of a chance to wither on your own hits: the number is the chance."""
    found = own_wither_more(0, debuff_cap)

    def value_of(chance_percent):
        return own_wither_more(chance_percent, debuff_cap)["value"]
    found["value"] = value_of
    return found


# The two buffs, as the 3.24 patch notes and the tree's reminder text word them. They are different buffs:
#   Unholy Might: "100% of Physical Damage converted to Chaos Damage and 25% chance to apply Withered on Hit".
#   Chaotic Might: "30% of Physical Damage as extra Chaos Damage" (Unholy Might's old effect, which 3.24 gave this
#   new buff; until 2026-11-22 we read Unholy Might as it).
# subject: who has the buff; condition: when it can be up (the line's event, as a condition of the generator's);
# share: how much of that time it is up, for buffs gained at a chance (chance_uptime); tags=["spell"] limits a minion
# buff to minions that hit with spells (Command of the Pit).
UNHOLY_MIGHT_WITHER_CHANCE = 25
CHAOTIC_MIGHT_EXTRA = 30


def might_buff(buff, subject="self", condition=None, share=1.0, tags=None):
    tags = tags or []
    if buff == "Unholy Might":
        converted = round(100 * share * CONDITION_SHARE[condition], 1)
        conversion = {"kind": "conversion", "stat": "damage", "tags": ["chaos"] + tags, "value": converted,
                      "subject": subject, "condition": None, "from": ["physical"]}
        return [conversion, wither_more(UNHOLY_MIGHT_WITHER_CHANCE, subject, tags, condition, share)]
    if buff == "Chaotic Might":
        return [{"kind": "extra", "stat": "damage", "tags": ["chaos"] + tags, "value": round(CHAOTIC_MIGHT_EXTRA * share, 1),
                 "subject": subject, "condition": condition, "from": ["physical"]}]
    raise ValueError("not a Might buff: " + buff)


STATEMENTS = [
    # ---------- defensive self buffs (not auras, not guard skills) ----------
    # Arctic Armour: less physical and fire damage from hits while stationary. The buff lasts 2.5-4.4 seconds after you
    # move, so it holds more often than "stationary" alone (condition "stationaryLingering").
    (r"^Buff grants " + NUMBER + r"% less Physical Damage taken from Hits while stationary$",
     [scaled_by(more("damageTaken", ["physical"], value="-#", condition="stationaryLingering"), "arcticArmourBuff")]),
    (r"^Buff grants " + NUMBER + r"% less Fire Damage taken from Hits while stationary$",
     [scaled_by(more("damageTaken", ["fire"], value="-#", condition="stationaryLingering"), "arcticArmourBuff")]),
    # Frost Shield: a shield with up to 4 stages of 910 life at gem level 20 takes a share of each hit before your life
    # or energy shield; it gains stages only while you lose energy shield (public/buildgen.js, frostShieldPool).
    (r"^Frost Shield has " + NUMBER + r" maximum Life per Stage$", [flat("frostShieldPool", value="4*#")]),
    (r"^Maximum 4 Stages$", [minor()]),
    (r"of Damage dealt to you or Allies in Area with Hits by Enemies (?:in|outside) Area is taken from Frost Shield", [minor()]),
    (r"^Gains 1 Stage every 0.3 seconds while you are losing Energy Shield$", [minor()]),
    # Its drain is what grows it, and it is energy shield spent: public/buildgen.js (effectiveHp) takes off what the
    # full shield costs. Read as minor until 2026-12-05 (and its line was left out as "about the caster"), so the
    # shield was free and sat in 78% of kept builds.
    (r"^You lose " + NUMBER + r" Energy Shield per second$", [flat("frostShieldDrain")]),
    # ---------- attributes ----------
    # Two-attribute lines give those two only; they read as "+# to all Attributes" (the gear solver meets attribute
    # requirements, so the third one mattered).
    (r"^\+" + NUMBER + r" to Strength and Dexterity$", [flat("strength"), flat("dexterity")]),
    (r"^\+" + NUMBER + r" to Strength and Intelligence$", [flat("strength"), flat("intelligence")]),
    (r"^\+" + NUMBER + r" to Dexterity and Intelligence$", [flat("dexterity"), flat("intelligence")]),
    # ---------- bloodlines ----------
    # Breachlord: the gem levels need four Foulborn uniques worn and the resistance lines all rings of one base, which
    # the generator doesn't plan, so they get no credit (the gem levels read as a generic condition, half on).
    (r"if at least \d+ Foulborn Unique Items are Equipped$", [minor()]),
    (r"^Your Hits ignore Enemy Monster (?:Lightning|Cold|Fire) Resistances if all Equipped Rings are", [minor()]),
    # Oath of the Maji (Warden of the Maji): each line wants a slot without gems. Builds take it for gloves and boots
    # left empty (life and movement speed), giving up their eight sockets (public/buildgen.js, socketsOf). The body
    # holds the six-link and the helmet a four-link, so those two lines aren't counted.
    (r"^Defences from Equipped Body Armour are doubled if it has no Socketed Gems$", [minor()]),
    (r"^\+50% to all Elemental Resistances if you have an Equipped Helmet with no Socketed Gems$", [minor()]),
    (r"^" + NUMBER + r"% increased Maximum Life if you have Equipped Gloves with no Socketed Gems$",
     [{"kind": "increased", "stat": "life", "tags": [], "value": "#", "subject": "self", "condition": None}, flag("gemlessGloves")]),
    (r"^" + NUMBER + r"% increased Movement Speed if you have Equipped Boots with no Socketed Gems$",
     [{"kind": "increased", "stat": "movementSpeed", "tags": [], "value": "#", "subject": "self", "condition": None}, flag("gemlessBoots")]),
    # ---------- damage from defences ----------
    # Overcapped fire resistance: gear is taken to cap resistances exactly, so the build's own "+% to Fire Resistance"
    # lines are what goes over the cap (public/buildgen.js, overcappedFire).
    (r"^Armour is increased by Overcapped Fire Resistance$", [flag("armourFromOvercappedFire")]),
    (r"^Damage Penetrates Fire Resistance equal to your Overcapped Fire Resistance", [flag("penetrationFromOvercappedFire")]),
    # Versatile Combatant: spell block only from attack block above its cap (defenceHit in public/buildgen.js works
    # out the overcap, after the keystone's own -10% to the cap). It read as "per stack", three stacks of 2% spell
    # block for any build, so a build with no attack block took it for free spell block (a player's report, 2026-12-01).
    (r"^\+" + NUMBER + r"% Chance to Block Spell Damage for each 1% Overcapped Chance to Block Attack Damage$",
     [flat("spellBlockPerOvercappedBlock", value="#")]),
    # Tasalio: fire resistance lines also count for cold and lightning at half their value, which frees gear the
    # solver would spend on resistances (public/buildgear.js).
    (r"^Modifiers to Fire Resistance also apply to Cold and Lightning Resistances at 50% of their Value$", [flag("fireResistanceShared")]),
    # "perDefence" lines scale with the build's own life, energy shield, armour or evasion (public/buildgen.js reads
    # them after its defences): "as" is how the line counts ("increased" or "added" damage, or "base" for a skill
    # whose base damage is a share of the pool), "per" how much of the defence one "value" needs.
    # Righteous Fire: its base damage is 70% of maximum life plus 70% of maximum energy shield a second.
    (r"^Deals " + NUMBER + r"% of your Maximum Life as Base Fire Damage per second$",
     [{"kind": "perDefence", "stat": "damage", "as": "base", "defence": "life", "per": 100, "value": "#", "tags": ["fire"], "subject": "self", "condition": None}]),
    (r"^Deals " + NUMBER + r"% of your Maximum Energy Shield as Base Fire Damage per second$",
     [{"kind": "perDefence", "stat": "damage", "as": "base", "defence": "energyShield", "per": 100, "value": "#", "tags": ["fire"], "subject": "self", "condition": None}]),
    # The Ivory Tower: flat energy shield for the life the build reserves (an Arrogance aura); it read as three stacks
    # of 30 until 2026-12-03, whatever the build reserved. The engine adds it before increases to energy shield.
    (r"^\+" + NUMBER + r" to maximum Energy Shield per 100 Reserved Life$", [flat("esPerReservedLife")]),
    # Dark Bargain of Trarthus (gem text): each cast gains one Ruin, and the seventh sacrifices 50% of life to deal
    # 600% of the sacrificed life as chaos damage. Averaged over the seven casts, each cast sacrifices 50/7% of life
    # and deals 600% x 50% / 7 of life as chaos damage, on top of the gem's own hit (RUIN_SKILL_OWN_HIT). The life
    # sacrificed has to come back between sacrifices (the engine's upkeep). The two lines are one sentence in the gem
    # text, so the second holds the first's 50% as a constant.
    (r"^Gain one Ruin on use$", [minor()]),
    (r"^Reaching seven Ruin will Sacrifice " + NUMBER + r"% of your Life to deal$",
     [flat("lifeSacrificedPerUse", value=f"{1 / RUIN_TO_SACRIFICE}*#")]),
    (r"^" + NUMBER + r"% of Sacrificed Life as Chaos Damage$",
     [{"kind": "perDefence", "stat": "damage", "as": "base", "defence": "life", "per": 100,
       "value": f"{RUIN_SACRIFICED_SHARE / RUIN_TO_SACRIFICE}*#", "plusBase": RUIN_SKILL_OWN_HIT,
       "tags": ["chaos"], "subject": "self", "condition": None}]),
    # ...and it burns you for 90% of life and 70% of energy shield a second, which fire resistance reduces: why RF
    # builds stack maximum fire resistance and regeneration.
    (r"^You Burn for " + NUMBER + r"% of your Maximum Life per second as Fire Damage$", [flat("selfBurnLife", value="#")]),
    (r"^You Burn for " + NUMBER + r"% of your Maximum Energy Shield per second as Fire Damage$", [flat("selfBurnEnergyShield", value="#")]),
    # Echoes of Creation (2026-12-02): life lost on each attack, once per warcry exerting it; the engine takes it out of
    # the recovery at the build's attack rate (attackSelfDamagePerSecond in public/buildgen.js). It was unread.
    (r"^When you Attack, take " + NUMBER + r"% of Life as Physical Damage for each Warcry Exerting the Attack$",
     [flat("lifeTakenPerAttack", condition="perExertingWarcry")]),
    # Ephemeral Edge: added maximum lightning damage of 10-15% of energy shield, so 0 to 12.5% of it, about 6.25 per
    # 100 energy shield on average.
    (r"^Attacks with this Weapon have Added Maximum Lightning Damage equal to " + NUMBER + r"% of Player's Maximum Energy Shield$",
     [{"kind": "perDefence", "stat": "damage", "as": "added", "defence": "energyShield", "per": 100, "value": 6.25, "tags": ["lightning", "attack"], "subject": "self", "condition": None}]),
    # Dreamfeather and Replica Dreamfeather: attack damage per 450 evasion or armour. It read as 3 stacks.
    (r"^1% increased Attack Damage per 450 Evasion Rating$",
     [{"kind": "perDefence", "stat": "damage", "as": "increased", "defence": "evasion", "per": 450, "value": 1, "tags": ["attack"], "subject": "self", "condition": None}]),
    (r"^1% increased Attack Damage per 450 Armour$",
     [{"kind": "perDefence", "stat": "damage", "as": "increased", "defence": "armour", "per": 450, "value": 1, "tags": ["attack"], "subject": "self", "condition": None}]),
    # Explosions on kill clear packs; they were a flat 4% more damage. Hinekora's (10% of kills for 250% of their life)
    # is the Chieftain's.
    (r"^Enemies you or your Totems Kill have " + NUMBER + r"% chance to Explode", [flag("explodeOnKill")]),
    # Ramako: -20% fire resistance against damage over time near you while stationary, so fire damage over time gains
    # as if it penetrated; it was 10% more fire damage of any kind.
    (r"^Nearby Enemy Monsters' Fire Resistance against Damage over Time is " + NUMBER + r"% while you are Stationary$",
     [{"kind": "resistance", "stat": "resistance", "tags": ["fire", "dot"], "value": "#", "subject": "enemy", "condition": "stationary"}]),
    # Righteous Fire's buff: more spell damage while it burns, its own burning included.
    (r"^Grants " + NUMBER + r"% more Spell Damage$", [more("damage", ["spell"])]),
    # ---------- keystones that change how damage works ----------
    # Lucky and Unlucky rolls (2026-12-11): the engine rolls them (public/buildgen.js, luckyRollFactor) for the
    # build's own crit chance and damage spread, as Path of Building does. Fixed sizes stood in until then: lucky crit
    # chance as 40% more crit chance (98% lucky chance is 99.96%, not 137%), lucky damage as 10% more, unlucky 15% less.
    (r"^Your Critical Strike Chance is Lucky$", [lucky("critChance")]),
    # Diamond Shrine, the bench's "while Focused" (Focus is up its share of the time) and Foulborn uniques' low life.
    (r"^Your Critical Strike Chance is Lucky while on Low Life$", [lucky("critChance", condition="lowLife")]),
    (r"^Your Critical Strike Chance is Lucky while Focus?sed$", [lucky("critChance", condition="focused")]),
    (r"^Your Damage with Critical Strikes is Lucky$", [lucky("critDamage")]),
    (r"^Damage with Hits is Unlucky$", [lucky("damage", value=-100)]),
    # Bound Fate gives one of six states at a time, this among them (Path of Building counts it always on).
    (r"^Your Damage with Hits is Lucky$", [lucky("damage", condition="other")]),
    (r"^Your Damage with Hits is Lucky while on Low Life$", [lucky("damage", condition="lowLife")]),
    (r"^Fire Damage with Hits is Lucky if you've Blocked an Attack Recently$", [lucky("damage", ["fire"], condition="recentBlock")]),
    # "while you are Shocked": the character shocked, which a build doesn't plan; a condition the engine weighs low.
    (r"^Elemental Damage with Hits is Lucky while you are Shocked$", [lucky("damage", ["elemental"], condition="other")]),
    # Every fourth cast of each spell: a quarter of the spell's hits.
    (r"^Every fourth time you cast each Spell, Damage of its Hits is Lucky$", [lucky("damage", ["spell"], value=25)]),
    # Azadi Crest: the better (or worse) of three rolls instead of two.
    (r"^Your Lucky or Unlucky effects use the best or worst from three rolls instead of two$", [flag("extremeLuck")]),
    # Runegraft of Stability: the middle of three rolls instead, which for a chance p is 3p^2 - 2p^3 and for damage the
    # average roll.
    (r"^Your Lucky or Unlucky effects are instead Unexciting$", [flag("unexcitingLuck")]),
    (r"^Skills that have dealt a Critical Strike in the past 8 seconds deal " + NUMBER + r"% more Elemental Damage",
     [more("damage", ["elemental"], condition="recentCrit"), flag("elementalOverload")]),
    (r"^Non-Critical Strikes Penetrate " + NUMBER + r"% of Enemy Elemental Resistances",
     [{"kind": "penetration", "stat": "resistance", "tags": ["elemental"], "value": "#", "subject": "self", "condition": "nonCrit"}]),
    (r"^Critical Strikes ignore Enemy Monster Elemental Resistances$",
     [{"kind": "penetration", "stat": "resistance", "tags": ["elemental"], "value": 40, "subject": "self", "condition": "onCrit"}]),
    # Banishing Blade's implicit (an Experimented base, 2026-12-10): the same, for attacks only.
    (r"^Attack Critical Strikes ignore Enemy Monster Elemental Resistances$",
     [{"kind": "penetration", "stat": "resistance", "tags": ["elemental", "attack"], "value": 40, "subject": "self",
       "condition": "onCrit"}]),
    (r"^Non-Critical Strikes cannot inflict Ailments$", [flag("critOnlyAilments")]),
    (r"^Damage over Time Multiplier for Ailments is equal to Critical Strike Multiplier$", [flag("perfectAgony")]),
    # Iron Will, Iron Grip: Strength's damage bonus (1% increased damage per 5 Strength, as public/buildgen.js counts it
    # for melee physical damage, ATTRIBUTE_BONUS_EFFECTS) reaches spells, or physical projectile attacks, too. Written
    # as 15% and 25% more damage whatever the build's Strength until 2026-12-05, which put Iron Will in 26% of kept
    # builds (players' 5%) and Iron Grip in 15% (players' none): a caster with 100 Strength gains 20% increased now.
    (r"^Strength's Damage bonus applies to all Spell Damage as well$",
     [increased("damage", ["spell"], value=1, condition="perAttribute:str:5"), flag("needsStrength")]),
    (r"^Strength's Damage bonus applies to Projectile Attack Damage as well as Melee Damage$",
     [increased("damage", ["physical", "projectile", "attack"], value=1, condition="perAttribute:str:5"), flag("needsStrength")]),
    (r"^Base Critical Strike Chance for Attacks with Weapons is " + NUMBER + r"%$", [flat("baseCritAttacks", ["attack"])]),
    (r"^Base Spell Critical Strike Chance of Spells is equal to that of Main Hand Weapon$", [flag("spellCritFromWeapon")]),
    # Mystical Infusion (3.30): the spell's crit chance is rolled twice; either roll crits, and both double the extra
    # damage (patch notes), so the average hit gains 2 x chance x (multiplier - 1). The engine works it out
    # (offenceOf); it was read as 30% more crit chance until 2026-12-09.
    (r"^Spell Critical Strike Chance Bifurcates$", [flag("bifurcatedSpellCrit")]),
    (r"^Battlemage$", [flag("battlemage")]),
    (r"^Cannot deal non-(Fire|Cold|Lightning) Damage$", [flag("pureElement")]),
    # Replica Alberon's Warpath: only chaos damage is dealt, so the build's other damage is lost (it was unread until
    # 2026-12-03, so the boots' chaos per Strength came with no downside).
    (r"^Cannot deal non-Chaos Damage$", [flag("onlyChaos")]),
    (r"^You can't deal Damage with Skills yourself$", [flag("noSelfDamage")]),
    (r"^Hits always Ignite$", [flat("ailmentChance", ["ignite"], value=100), more("damage", ["ignite"], value=10)]),
    # Shaper of Storms: every hit shocks, which the engine's shock (shockFactorOf) counts at full uptime; until
    # 2026-12-04, when shocks counted nothing by themselves, it was written as 15% more damage.
    (r"^Hits always Shock$", [flat("ailmentChance", ["shock"], value=100)]),
    (r"^Your Hits always inflict Freeze, Shock and Ignite while Unbound$", [more("damage", [], value=15, condition="unbound")]),
    # The least a shock does (shockFactorOf takes the larger of this and the build's own shock effect); counted as
    # more damage while shocked until 2026-12-04, beside the shock itself.
    (r"^Shocks from your Hits always increase Damage taken by at least " + NUMBER + r"%$", [flat("shockEffectFloor")]),
    (r"^Exposure you inflict applies an extra " + NUMBER + r"% to the affected Resistance$",
     [{"kind": "exposure", "stat": "resistance", "tags": ["elemental"], "value": "#", "subject": "enemy", "condition": "exposure"}]),
    (r"^Hits have " + NUMBER + r"% chance to deal 50% more Area Damage$", [more("damage", ["area"], value=12)]),
    (r"^Kill Enemies that have 20% or lower Life when Hit by your Skills$", [more("damage", value=25)]),
    (r"^Culling Strike$", [more("damage", value=10)]),
    (r"^Critical Strikes have Culling Strike$", [more("damage", value=8, condition="onCrit")]),
    (r"^Deal 1% more Damage with Hits and Ailments to Rare and Unique Enemies for each second", [more("damage", value=60, condition="rareOrUnique")]),
    (r"^Deal 1% more Damage with Hits and Ailments to Rare and Unique Enemies for every 2 seconds", [more("damage", value=30, condition="rareOrUnique")]),
    (r"^Deal up to " + NUMBER + r"% more Melee Damage to Enemies, based on proximity$", [more("damage", ["melee"], value=10)]),
    (r"^Projectiles gain Damage as they travel farther", [more("damage", ["projectile"], value=20)]),
    (r"^Projectile Attack Hits deal up to " + NUMBER + r"% more Damage to targets at the start", [more("damage", ["projectile", "attack"], value=10)]),
    (r"^Projectiles that have Chained gain " + NUMBER + r"% of Non-Chaos Damage as extra Chaos Damage$",
     [{"kind": "extra", "stat": "damage", "tags": ["chaos"], "value": "#", "subject": "self", "condition": "chained", "from": ["nonChaos"]}]),
    (r"^Poison you inflict with Critical Strikes deals " + NUMBER + r"% more Damage$", [more("damage", ["poison"], condition="onCrit")]),
    (r"^Poisons you inflict during any Flask Effect have 20% chance to deal 100% more Damage$", [more("damage", ["poison"], value=20, condition="flask")]),
    (r"^You can inflict an additional Ignite on each Enemy$", [more("damage", ["ignite"], value=40)]),
    # Crimson Dance: the engine counts the bleeds a build's hit rate keeps up (offenceOf in public/buildgen.js), so the
    # line is only a flag; the keystone's "50% less Damage with Bleeding" is read as written.
    (r"^You can inflict Bleeding on an Enemy up to 8 times$", [flag("crimsonDance")]),
    # Aggravated bleeding deals damage as though the enemy were moving; Crimson Dance's bleeding cannot be Aggravated,
    # so the line holds only without it (the "aggravatedBleed" condition).
    (r"^Bleeding you inflict is Aggravated$", [more("damage", ["bleed"], value=50, condition="aggravatedBleed")]),
    # The Bleeding mastery's aggravation of bleeds older than 4 seconds: a bleed lasts 5 (the engine's AILMENT_RULES),
    # so its last fifth deals the 50% more above: 10% more on average. Unread until 2026-12-04.
    (r"^Attack Hits Aggravate any Bleeding on targets which is older than 4 seconds$",
     [more("damage", ["bleed"], value=10, condition="aggravatedBleed")]),
    # Reliquarian and mastery rules unread until 2026-12-04 (public/buildgen.js reads each flag): crits deal nothing,
    # crits don't ignite by themselves, ignite deals chaos damage, crit chance from overcapped lightning resistance.
    (r"^Critical Strikes deal no Damage$", [flag("critsDealNoDamage")]),
    (r"^Critical Strikes do not inherently Ignite$", [flag("noCritIgnite")]),
    (r"^Enemies Ignited by you take Chaos Damage instead of Fire Damage from Ignite$", [flag("igniteDealsChaos")]),
    (r"^Critical Strike Chance is increased by Overcapped Lightning Resistance$", [flag("critFromOvercappedLightning")]),
    # Foulborn Choir of the Storm (2026-12-10): 1% increased mana for every few % of lightning resistance over the cap
    # (public/buildgen.js, MANA_PER_OVERCAPPED_LIGHTNING: 3.30's items say every 3%, the wiki's mod still 4%).
    (r"^Mana is increased by 1% per \d+% Overcapped Lightning Resistance$", [flag("manaFromOvercappedLightning")]),
    # A quality enchantment's "Grants 1% increased Accuracy per 2% Quality" comes to "N% increased Accuracy" at the
    # item's quality (public/pobdps.js); it is the accuracy rating line.
    (r"^" + NUMBER + r"% increased Accuracy$", [increased("accuracy")]),
    (r"^Your Bleeding does not deal extra Damage while the Enemy is moving", [flag("crimsonDance")]),
    (r"^You can apply up to 50 Shocks to each Enemy$", [more("damage", [], value=20, condition="enemyShocked")]),
    (r"^Skills Chain \+" + NUMBER + r" times$", [flat("chains", ["projectile"])]),
    (r"^Projectiles Pierce " + NUMBER + r" additional Targets$", [flat("pierce", ["projectile"])]),
    (r"^Projectiles cannot Pierce, Fork or Chain$", [flag("noChain")]),
    (r"^Projectiles have 50% chance to Return to you$", [more("damage", ["projectile"], value=15)]),
    (r"^Projectiles have " + NUMBER + r"% increased Critical Strike Chance against Targets they Pierce$",
     [{"kind": "increased", "stat": "critChance", "tags": ["projectile"], "value": "#", "subject": "self", "condition": "pierced"}]),
    (r"^Projectiles have " + NUMBER + r"% chance to be able to Chain when colliding with terrain$", [minor()]),
    (r"^Projectile Barrages have no spread$", [more("damage", ["projectile"], value=20)]),
    (r"^Projectiles are fired in random directions$", [more("damage", ["projectile"], value=-20)]),
    # Crave the Slaughter. Rage itself is modelled by the engine (public/buildgen.js, rageOf): this line makes each Rage
    # also give attack speed, so it scales with Rage effect like the damage. The small passive before it gains 1 Rage
    # on Attack Hit (3.2x patch notes: "The small Passive prior now causes you to Gain 1 Rage on Attack Hit"), and the
    # generator only picks notables, so the notable carries that Rage source too.
    (r"^Every Rage also grants 1% increased Attack Speed$", [flag("rageGrantsAttackSpeed"), flag("rageSource", ["attack"])]),
    # Rage sources: a build with one hits often enough to keep its Rage up (public/buildgen.js, RAGE_ASSUMED).
    (r"^Gain " + NUMBER + r" Rage on (?:Attack )?Hit$", [flag("rageSource", ["attack"])]),
    (r"^Gain " + NUMBER + r" Rage on Melee (?:Weapon )?Hit$", [flag("rageSource", ["melee"])]),
    (r"^Gain " + NUMBER + r" Rage on Hit with Axes or Swords$", [flag("rageSource", ["attack"])]),
    (r"^Gain " + NUMBER + r" Rage on Hit with Axes$", [flag("rageSource", ["axe"])]),
    (r"^Gain " + NUMBER + r" Rage when Hit by an Enemy$", [flag("rageSource")]),
    (r"^Gain Accuracy Rating equal to twice your Strength$", [flat("accuracy", value=400)]),
    # Dual wielding's inherent bonuses are +20% chance to block attack damage and 10% more attack speed (3.25 patch
    # notes; public/buildgen.js gives them to every dual wielder), so doubled is another +20% block and 10% more speed.
    # It was the speed alone.
    (r"^Inherent Bonuses from Dual Wielding are doubled$", [flat("block", value=20, condition="dualWield"),
                                                            more("speed", ["attack"], value=10, condition="dualWield"), flag("needsDualWield")]),
    (r"^You count as Dual Wielding while you are Unencumbered$", [flag("unencumberedDualWield")]),
    (r"^Adds " + NUMBER + r" to \d+ Attack Physical Damage to Melee Skills per \d+ Dexterity while you are Unencumbered$",
     [{"kind": "added", "stat": "damage", "tags": ["physical", "melee", "attack"], "value": 80, "subject": "self", "condition": "unencumbered"}]),
    (r"^Gain Spirit Infusion every 0.5 seconds while Channelling a Spell$", [more("damage", ["spell", "channel"], value=20)]),
    (r"^Gain (?:Chilling|Shocking|Igniting|Chilling, Shocking and Igniting) Conflux", [more("damage", ["elemental"], value=10)]),
    (r"^Gain Convergence when you Hit a Unique Enemy", [more("damage", ["elemental"], value=10, condition="rareOrUnique")]),
    (r"^Gain Arcane Surge when you or your Totems Hit an Enemy with a Spell$", [more("damage", ["spell"], value=10), more("castSpeed", ["spell"], value=10)]),
    (r"^Gain a Power Charge after Spending a total of 200 Mana$", [flag("powerChargeGenerator")]),
    (r"^Gain a Frenzy Charge (?:each second|every 3 seconds) while Moving$", [flag("frenzyChargeGenerator")]),
    (r"^Gain 1 Endurance Charge every second if you've been Hit Recently$", [flag("enduranceChargeGenerator")]),
    (r"^Gain 1 Fanatic Charge every second if you've Attacked in the past second$", [more("damage", ["attack"], value=15)]),
    (r"^\+" + NUMBER + r" to Maximum Fanatic Charges$", [minor()]),
    (r"^Gain Fanaticism for 5 seconds on reaching Maximum Fanatic Charges$", [more("castSpeed", ["spell"], value=20)]),
    (r"^Gain 1 Gale Force when you use a Skill$", [minor()]),
    (r"^Gain 1 Unbound Fury when you inflict an Elemental Ailment", [flag("unboundAvatar")]),
    (r"^Auras from your Skills grant " + NUMBER + r"% increased Attack and Cast", [{"kind": "increased", "stat": "speed", "tags": [], "value": 6, "subject": "self", "condition": "perAura"}]),
    # Berserker's War Bringer (3.25 patch notes: "Warcries Exert twice as many Attacks"): the engine doubles each warcry's
    # exerts (exertOf in public/buildgen.js). It was 15% more damage under the generic warcry condition until 2026-12-02.
    (r"^Warcries Exert twice as many Attacks$", [flag("doubleExerts")]),
    (r"^Warcries have infinite Power$", [more("damage", ["attack"], value=10, condition="warcry")]),
    (r"^Using Warcries is Instant$", [minor()]),
    (r"^Warcries have no Cost$", [minor()]),
    (r"^Warcry Skills' Cooldown Time is 4 seconds$", [minor()]),
    (r"^Melee Hits have " + NUMBER + r"% chance to Fortify$", [flat("damageTakenLess", value=8)]),
    (r"^You have your maximum Fortification$", [flat("damageTakenLess", value=10)]),
    (r"^Your Hexes have infinite Duration$", [flag("permanentCurses")]),
    (r"^Your Hexes can affect Hexproof Enemies$", [more("damage", value=5, condition="curse")]),
    (r"^You can have an additional Brand Attached to an Enemy$", [more("damage", ["brand"], value=40)]),
    # 3.30.0.4's tree export gives the range: "your Traps within 2 metres also Trigger".
    (r"^When your Traps Trigger, your (?:nearby Traps|Traps within [\d.]+ metres) also Trigger$", [more("damage", ["trap"], value=10)]),
    (r"^Mines Hinder Enemies near them", [minor()]),
    # Impale is modelled by the engine (public/buildgen.js, impaleFactor): these lines are inputs to it, the hits an
    # Impale lasts and the Impales each impaling hit inflicts. They were a flat "more damage" for every physical
    # attack, impale or not. Lines that hold "when you impale" take the build's chance to impale (condition "impale").
    (r"^Impales you inflict last " + NUMBER + r" additional Hits?$", [flat("impaleHits", value="#")]),
    (r"^Inflict " + NUMBER + r" additional Impales? on Enemies you Impale$", [flat("impaleExtra", value="#")]),
    # The Impaler's downside: after an impaling hit the enemy can't be impaled for these seconds, so its burst of
    # Impales is spent in the next few hits and the enemy stays bare for the rest of the lockout. The engine counts
    # the share of hits the burst covers (impaleFactorOf). Left unread it made the keystone all upside (2026-12-01).
    # "Impales cannot be Called from them" only matters to Call skills, which the generator doesn't plan.
    (r"^For " + NUMBER + r" seconds after you Impale Enemies, they cannot be Impaled again, and Impales cannot be Called from them$",
     [flat("impaleLockout", value="#")]),
    # Master of Metal: armour while impaling, and added damage per Impale on the enemy. Five Impales are on an enemy
    # you keep impaling, so 6 to 12 per Impale is about 45 in all.
    (r"^If you've Impaled an Enemy Recently, you\s+and nearby Allies have \+" + NUMBER + r" to Armour$",
     [flat("armour", value="#", condition="impale")]),
    (r"^You and nearby Allies deal \d+ to \d+ added Physical Damage for\s+each Impale on Enemy$",
     [{"kind": "added", "stat": "damage", "tags": ["physical"], "value": 45, "subject": "self", "condition": "impale"}]),
    # Unstoppable Hero: only Fortification above the usual 20 counts, which needs gear or passives that raise the
    # maximum. The generator doesn't plan those, so the lines get no credit; they read as 3 stacks before.
    (r"^" + NUMBER + r"% more Armour and Evasion Rating per Fortification above 20$",
     [more("armour", value="#", condition="fortificationAbove20"), more("evasion", value="#", condition="fortificationAbove20")]),
    (r"^" + NUMBER + r"% increased Attack Speed per Fortification above 20$",
     [{"kind": "increased", "stat": "attackSpeed", "tags": ["attack"], "value": "#", "subject": "self", "condition": "fortificationAbove20"}]),
    (r"^When your Hits Impale Enemies, also Impale other Enemies near them$", [minor()]),
    # Oath of Summer: no ignite (public/buildgen.js stops its damage), but scorch: "Elemental Resistances lowered by up
    # to 30%, based on the Fire Damage of the Hit" (the tree's reminder text). Like a shock, it is small against a
    # pinnacle boss's ailment threshold: 10%, as the engine's AILMENT_EFFECT_ON_PINNACLE, while the enemy is scorched
    # (as often as an ignite would be up).
    (r"^Hits that would Ignite instead Scorch$",
     [flag("noIgniteDamage"), {"kind": "resistance", "stat": "resistance", "tags": ["elemental"], "value": -SCORCH_RESISTANCE,
                               "subject": "enemy", "condition": "scorched", "scaledBy": "scorch"}]),
    (r"^You can inflict an additional Scorch on each Enemy$", [minor()]),
    # Legacy of Fury: the enemies around the wearer are always scorched, at the same 10% as Oath of Summer's scorch
    # (raised by its "increased Effect of Scorch"). Worn by an Animated Guardian, it reaches the enemies the guardian
    # stands by (public/pobdps.js reads a guardian's lines about enemies).
    (r"^nearby Enemies are Scorched$",
     [{"kind": "resistance", "stat": "resistance", "tags": ["elemental"], "value": -SCORCH_RESISTANCE, "subject": "enemy",
       "condition": None, "scaledBy": "scorch"}]),
    # Starlight Chalice: exposure to each element on the enemies around you when the flask is used, part of its buff
    # (counted at the flask's uptime, as the rest of it).
    (r"^Inflict Fire, Cold and Lightning Exposure on nearby Enemies when used$",
     [exposure("fire"), exposure("cold"), exposure("lightning")]),
    # Elemental Equilibrium: the -25% exposure lands on the elements a hit didn't deal, and the hit removes exposure to
    # those it did. A build of one element gains nothing (it may lose its own exposure); one that hits with a second
    # element first gains. The engine has no "several elements" condition, so the 10% is under "other". It was
    # unconditional, and once Skin of the Lords came in one version per keystone, the Elemental Equilibrium version
    # went on pure lightning builds (2026-11-23).
    (r"^Hits that deal Elemental Damage remove Exposure to those Elements", [more("damage", ["elemental"], value=10, condition="other")]),
    (r"^Critical Strikes inflict Scorch, Brittle and Sapped$", [more("damage", ["elemental"], value=8, condition="onCrit")]),
    (r"^Enemies Chilled by your Hits have Cold Damage taken increased by Chill Effect$", [more("damage", ["cold"], value=15)]),
    (r"^Enemies in your Chilling Areas have Cold Damage taken increased by Chill Effect$", [more("damage", ["cold"], value=15)]),
    (r"^Enemies Ignited by you have 40% of Physical Damage they deal converted to Fire$", [minor()]),
    (r"^Nearby Enemies Convert 25% of their Physical Damage to Fire$", [minor()]),
    (r"^Every second, inflict Withered on nearby Enemies for 15 seconds$", [scaled_by(more("damage", ["chaos"], value=30), "withered")]),
    (r"^Cover Enemies in (?:Ash|Frost)", [more("damage", [], value=5)]),
    (r"^Your Chills can reduce Action Speed by up to a maximum of 40%$", [minor()]),
    (r"^Chills from your Hits always reduce Action Speed by at least 10%$", [minor()]),
    (r"^Enemies you Freeze remain Frozen for at least 2 seconds$", [minor()]),
    (r"^Hits that fail to Freeze due to insufficient Freeze Duration inflict Hoarfrost$", [more("damage", ["cold"], value=10)]),
    (r"^With at least one nearby corpse, you and nearby Allies deal " + NUMBER + r"% more Damage$", [more("damage", condition="corpse")]),
    # ---------- Unholy Might and Chaotic Might (might_buff above) ----------
    # Unnatural Strength: every minion has Unholy Might all the time. The flag tells the generator the buff is always
    # there, so a chance to gain it (Command of the Pit) adds nothing.
    (r"^Minions have Unholy Might$", might_buff("Unholy Might", "minion") + [flag("minionsHaveUnholyMight", subject="minion")]),
    # Command of the Pit: each minion gains Unholy Might for 4 seconds with a 25% chance on each of its spell hits.
    # The buff is the minion's own, not shared: every newly summoned minion starts without it and has to hit to roll
    # it (condition "minionUnholyMightOnHit"). The Ghastly Eye goes in one of the gloves' two abyssal sockets, which
    # nothing else uses, so that requirement always holds.
    (r"^With a Ghastly Eye Jewel Socketed, Minions have 25% chance to gain Unholy Might on Hit with Spells$",
     might_buff("Unholy Might", "minion", "minionUnholyMightOnHit", tags=["spell"])),
    # A tree mastery: minions roll it on their own kills.
    (r"^Minions have 25% chance to gain Unholy Might for 4 seconds on Kill$",
     might_buff("Unholy Might", "minion", "recentKill", share=chance_uptime(25, 4, KILLS_PER_SECOND_WHILE_KILLING))),
    # Death's Hand: every crit refreshes it, so a crit build has it whenever it has crit recently.
    (r"^Gain Unholy Might for 4 seconds on Critical Strike$", might_buff("Unholy Might", condition="recentCrit")),
    # Overwhelming Malice (cluster notable): a 10% chance on each of about 2 crits a second keeps it up 57% of the time.
    (r"^10% chance to gain Unholy Might for 4 seconds on Critical Strike$",
     might_buff("Unholy Might", condition="recentCrit", share=chance_uptime(10, 4, CRITS_PER_SECOND))),
    # Malicious Intent: melee kills only, so only melee builds.
    (r"^5% chance to Gain Unholy Might for 4 seconds on Melee Kill$",
     [dict(found, requires=["melee"]) for found in
      might_buff("Unholy Might", condition="recentKill", share=chance_uptime(5, 4, KILLS_PER_SECOND_WHILE_KILLING))]),
    # Shadows and Dust: Rampage counts a kill streak, and we take an "on Rampage" effect to come about every 20 kills
    # (our assumption, unchecked): at 2 kills a second, 3 seconds of every 10.
    (r"^Gain Unholy Might for 3 seconds on Rampage$",
     might_buff("Unholy Might", condition="recentKill", share=3 / (20 / KILLS_PER_SECOND_WHILE_KILLING))),
    # A tree mastery: up for 3 seconds after each block.
    (r"^Gain Unholy Might on Block for 3 seconds$", might_buff("Unholy Might", condition="recentBlock")),
    # Broken Faith: holds for a build with no energy shield (condition "noEnergyShieldPool", the build's own pool).
    # Its conversion can't wait for the pool (the generator converts whatever the condition), so it is counted whole:
    # the shield is worn by life builds.
    (r"^You have Unholy Might while you have no Energy Shield$",
     might_buff("Unholy Might")[:1] + might_buff("Unholy Might", condition="noEnergyShieldPool")[1:]),
    # Sin's Rebirth: while its flask is up.
    (r"^Unholy Might during Effect$", might_buff("Unholy Might", condition="flask")),
    # The Iron Mass: its wielder has Unholy Might (3.24 took its own wither line away "as this is provided by the
    # Unholy Might Buff"); the item's only bare "Unholy Might" line.
    (r"^Unholy Might$", might_buff("Unholy Might")),
    # Extractor Mentis: a 10% chance on each of about 2 kills a second, for 10 seconds, holds 88% of the time.
    (r"^10% chance to gain Chaotic Might for 10 seconds on Kill$",
     might_buff("Chaotic Might", condition="recentKill", share=chance_uptime(10, 10, KILLS_PER_SECOND_WHILE_KILLING))),
    # Extractor Mentis again: Chaotic Might for enemies makes them stronger, which the generator doesn't score.
    (r"^5% chance to grant Chaotic Might to nearby Enemies on Kill$", [minor()]),
    # Bitter Heresy (Lycia bloodline): while you stand in your own Profane Ground, which needs a way to make
    # Consecrated Ground; you and your minions both have it, half the time by our estimate. Without such a way it
    # gives nothing (condition ownConsecratedGround); it was counted for every build and sat in 26% of them.
    (r"^Profane Ground you create also affects you and your Allies, granting Chaotic Might$",
     might_buff("Chaotic Might", condition="ownConsecratedGround")
     + might_buff("Chaotic Might", "minion", condition="ownConsecratedGround")),
    # Lycia bloodline: enemies in your Profane Ground have Malediction (poedb's values, malediction_effects), under
    # the same condition as Bitter Heresy above.
    (r"^Profane Ground you create inflicts Malediction on Enemies$",
     malediction_effects(condition="ownConsecratedGround")),
    # Velka bloodline (poedb, https://poedb.tw/us/Velka_Bloodline): allies on your Brine Ground gain 10% of Physical
    # Damage as Extra Cold and as Extra Lightning Damage. You drop it while moving and it lasts 4 seconds, so you
    # stand in it for a while after each move: the mirror of Arctic Armour's "while stationary" lingering, with the
    # same uptime (condition movingLingering). The enemy side (25% reduced Armour and Evasion, 30% increased effect of
    # Lightning and Cold Ailments) is on enemies standing in it, which the generator doesn't place: not counted.
    (r"^Drop Brine Ground while moving, lasting " + NUMBER + r" seconds$",
     [{"kind": "extra", "stat": "damage", "tags": ["cold"], "value": BRINE_GROUND_EXTRA_PERCENT, "subject": "self",
       "condition": "movingLingering", "from": ["physical"]},
      {"kind": "extra", "stat": "damage", "tags": ["lightning"], "value": BRINE_GROUND_EXTRA_PERCENT,
       "subject": "self", "condition": "movingLingering", "from": ["physical"]}]),
    # Velka bloodline: Barnacles make enemies convert 5% of their Physical Damage to Cold per stack (up to 10) and
    # lengthen Chill and Freeze on them by 5% (poedb). The generator scores neither enemy damage types nor chill
    # duration, so it is minor; it was unread only because the wiki didn't say what Barnacles do.
    (r"^Inflict Barnacles on ", [minor()]),
    # Ghastly Gaze of the Lich (Abyssal bloodline): only "While you have at least 3 Ghastly Eye Jewels socketed", which
    # the generator doesn't plan (it places no abyss jewels). Its penetration line was read as always on.
    (r"^Unholy Might you grant also ", [minor()]),
    # Severed in Sleep and the like: the debuffs held at the army's hit rate (withered_held), which is linear in the
    # chance below the 15-debuff cap (up to a 75% chance at 10 hits a second).
    (r"^Minions have " + NUMBER + r"% chance to inflict Withered on Hit$",
     [scaled_by(more("damage", ["chaos"], value=MINION_WITHER_PER_CHANCE_POINT, subject="minion"), "withered")]),
    (r"^Each Summoned Phantasm grants you Phantasmal Might$", [more("damage", value=10, condition="phantasm")]),
    (r"^Summoned Golems are", [minor()]),
    (r"^Link Skills have infinite Attachment Duration$", [minor()]),
    (r"^Your Mark Transfers", [minor()]),
    (r"^Mark Skills Cost no Mana$", [minor()]),
    (r"^Strike Skills also target the previous location they were used$", [more("damage", ["strike"], value=30)]),
    (r"^Inflict Hallowing Flame on Melee Hit$", [more("damage", ["melee", "fire"], value=15)]),
    (r"^You can inflict \+1 Hallowing Flame on Enemies$", [more("damage", ["fire"], value=10)]),
    # The Squire: its sockets hold supports for the main-hand weapon's skill too, so a one-handed weapon's link takes the
    # shield's three supports (public/buildgen.js, linkLimitOf). The engine counts them only when the main skill is
    # linked in that weapon.
    (r"^Socketed Support Gems can also Support Skills from your Main Hand$", [flag("socketedSupportsMainHand")]),
    (r"^Skills from Equipped Body Armour are Supported by Level \d+ (.+)$",
     [{"kind": "socketedSupport", "stat": "#name", "tags": [], "value": 20, "subject": "self", "condition": None}]),
    (r"^Triggers Level 20 (Primal Aegis|Summon Triggerbots) when Allocated$", [flag("ascendancyGrant")]),
    (r"^Transfiguration of Mind$", [flag("transfigurationOfMind")]),
    (r"^Transfiguration of Body$", [flag("transfigurationOfBody")]),
    # Petrified Blood (its gem text): life sits at low life, and the lower half of it loses less to hits at once. The
    # amounts are the level 20 ones, in PETRIFIED_* in public/buildgen.js; the life cost line changes nothing we score.
    (r"^Life Recovery other than Flasks cannot Recover Life to above Low Life$", [flag("lifeCappedAtLowLife")]),
    (r"^When taking Damage from Hits, " + NUMBER + r"% of Life loss below half Life is Prevented", [flag("lowerHalfLifeProtected")]),
    (r"^Skills gain a Base Life Cost equal to " + NUMBER + r"% of Base Mana Cost while not on Low Life$", [minor()]),
    # Unlight Silhouette (Nameless Bloodline): every use of the skill also costs life, as much as its mana cost, paid
    # from life regeneration and leech like a skill paid with life (public/buildgen.js, manaUpkeepOf); the skill then
    # costs life for "with Skills that Cost Life" lines. A Cyclone Slayer took it for the Life passive before it, with
    # the cost unread (a player's report, 2026-12-02).
    (r"^Skills gain a Base Life Cost equal to " + NUMBER + r"% of Base Mana Cost$",
     [flat("lifeCostOfManaCost"), flag("skillGainsLifeCost")]),
    # Its added chaos is 25% of that life cost: a few points of chaos per use (a cost of a few dozen), under a percent of
    # an endgame hit, and nothing for a skill that deals no chaos damage (Brutality). Too small to count.
    (r"^Skills gain Added Chaos Damage equal to " + NUMBER + r"% of Life Cost, if Life Cost is not higher than the maximum you could spend$",
     [minor()]),

    # ---------- keystones and ascendancies that change defences ----------
    (r"^Removes all mana", [flag("bloodMagic")]),
    (r"^Skills (?:Cost|Reserve) Life instead of Mana$", [flag("bloodMagic")]),
    (r"^Spend Energy Shield before Mana for Skill Mana Costs$", [flag("eldritchBattery")]),
    (r"^Energy Shield protects Mana instead of Life$", [flag("eldritchBattery")]),
    # Corrupted Soul: half of non-chaos damage goes past energy shield. It was a flag nothing read, so the keystone's
    # 15% of life as energy shield came with no downside (37% of builds, 2026-11-25); the engine now limits the pool.
    (r"^" + NUMBER + r"% of Non-Chaos Damage taken bypasses Energy Shield$", [flat("nonChaosEsBypass")]),
    (r"^All Damage taken bypasses Energy Shield$", [flag("esBypass")]),
    # Precursor's Release (the Aul bloodline): each line holds only while that armour piece has no gems in it
    # (gemless:<slot>, which the engine works out from the sockets the build's gems need). Only the stun line was read,
    # as "other", and the notable was taken for its path's 15% increased Defences in nearly every build (a player's
    # report, 2026-12-06).
    (r"^Cannot be Stunned if you have an Equipped Helmet with no Socketed Gems$", [gemless_flag("stunImmune", "helmet")]),
    (r"^Elemental Ailments cannot be inflicted on you if you have an Equipped Body Armour with no Socketed Gems$",
     [gemless_flag(name, "body") for name in ("freezeImmune", "chillImmune", "shockImmune", "igniteImmune")]),
    (r"^Take no Extra Damage from Critical Strikes if you have Equipped Gloves with no Socketed Gems$",
     [gemless_flag("noExtraCritDamage", "gloves")]),
    (r"^Action Speed cannot be modified to below Base Value if you have Equipped Boots with no Socketed Gems$",
     [gemless_flag("actionSpeedFloor", "boots")]),
    # Chaos damage goes past energy shield (the game's rule; until 2026-12-05 the engine let energy shield take it, so
    # a Blood Magic Hierophant with 226 life and 9,000 energy shield looked safe and died to any chaos hit). These
    # lines keep chaos on the energy shield: Shavronne's Wrappings and Solaris Lorica wholly, the 3.30 energy shield
    # mastery and The Burden of Truth in part. Esh's Visage holds off Low Life, which the engine counts at 5% of a
    # fight, so it counts whole.
    (r"^Chaos Damage taken does not bypass Energy Shield$", [flat("chaosEsProtected", value=100)]),
    (r"^Chaos Damage taken does not bypass Energy Shield while not on Low Life$", [flat("chaosEsProtected", value=100)]),
    (r"^" + NUMBER + r"% of Chaos Damage taken does not bypass Energy Shield$", [flat("chaosEsProtected")]),
    (r"^Cannot Recharge or Regenerate Energy Shield$", [flag("noEsRecharge")]),
    (r"^Life Regeneration is applied to Energy Shield instead$", [flag("zealotsOath")]),
    (r"^Energy Shield Recharge instead applies to Life$", [flag("painAttunementEs")]),
    (r"^Leech Energy Shield instead of Life$", [flag("ghostReaver")]),
    (r"^Life Leech effects Recover Energy Shield instead while on Full Life$", [flag("ghostReaver")]),
    (r"^Cannot Recover Life other than from Leech$", [flag("vaalPact")]),
    (r"^Life Recovery from Non-Instant Leech is not applied$", [flag("vaalPact")]),
    (r"^Life Leech effects are not removed when Unreserved Life is Filled$", [flag("vaalPact")]),
    (r"^Maximum total Energy Shield Recovery per second from Leech is doubled$", [minor()]),
    (r"^Energy Shield Leech effects are not removed", [flag("ghostReaver")]),
    (r"^Mana Recovery from Regeneration is not applied$", [flag("noManaRegen")]),
    (r"^Converts all Evasion Rating to Armour", [flag("ironReflexes")]),
    # Magebane: Dexterity's own evasion bonus is gone (public/buildgen.js leaves it out of the attribute bonuses). It
    # read as Iron Reflexes until 2026-12-05, turning the build's evasion into armour: Magebane sat in 21% of kept
    # builds (players' 1.4%).
    (r"^Dexterity provides no inherent bonus to Evasion Rating$", [flag("noDexterityEvasion")]),
    # Wicked Ward: recharge goes on through hits once it began, for the "Recently" of the game (4 seconds), not always:
    # it read as never interrupted until 2026-12-05 (share 1 against 0.15), and sat in 22% of kept builds (players'
    # 0.5%). public/buildgen.js, esRechargePerSecond.
    (r"^Energy Shield Recharge is not interrupted by Damage if Recharge began Recently$", [flag("rechargeKeptRecently")]),
    (r"^Intelligence provides no inherent bonus to Energy Shield$", [minor()]),
    (r"^Gain no inherent bonuses from Attributes$", [flag("gloriousVanity")]),
    (r"^Armour applies to Fire, Cold and Lightning Damage taken from Hits instead of Physical Damage$", [flag("hollowPalm")]),
    (r"^Physical Damage Reduction from Hits is based off of 200% of your Ward", [flag("wardArmour")]),
    (r"^Chance to Evade Hits is based off of " + NUMBER + r"% of your Ward", [flag("wardEvasion")]),
    (r"^Ward has a 60% chance to not Break$", [minor()]),
    (r"^While you have Unbroken Ward, your next non-channelling Attack", [more("damage", ["attack", "cold"], value=10)]),
    # Divine Shield and Ghost Dance: energy shield lost isn't recovered above the rating, so in a fight the pool holds
    # no more than it (public/buildgen.js, effectiveHp). One flag for both until 2026-12-04, which nothing used.
    (r"^Cannot Recover Energy Shield to above Armour$", [flag("esCappedByArmour")]),
    (r"^Cannot Recover Energy Shield to above Evasion Rating$", [flag("esCappedByEvasion")]),
    (r"^" + NUMBER + r"% of Maximum Mana is Converted to twice that much Armour$", [flag("manaToArmour")]),
    (r"^Gain " + NUMBER + r"% of Maximum Mana as Extra Maximum Energy Shield$", [flat("manaToEnergyShield")]),
    # The Apostate, and The Covenant's vestigial line: the armour pieces' own energy shield is life instead
    # (public/buildgen.js, esToLifeShareOf).
    (r"^Gain Maximum Life instead of Maximum Energy Shield from Equipped Armour Items$", [flag("esToLife")]),
    # Radiant Faith gives 25% / 10% of reserved mana. A Guardian running auras reserves about 1000 mana (its level 92
    # mana, intelligence and some gear: CHARACTER_MANA in public/buildgen.js), so about 250 armour and 100 energy shield. (It was 3000 /
    # 300, which needs 12000 reserved mana and pushed Guardian to the top for most skills.)
    (r"^Grants Armour equal to " + NUMBER + r"% of your Reserved Mana", [flat("armour", value=250)]),
    (r"^Grants maximum Energy Shield equal to " + NUMBER + r"% of your Reserved Mana", [flat("energyShield", value=100)]),
    (r"^Maximum Energy Shield is increased by Chance to Block Spell Damage$", [{"kind": "increased", "stat": "energyShield", "tags": [], "value": 40, "subject": "self", "condition": None}]),
    # Glancing Blows doubles block but blocked hits still deal 65%. The engine works out the trade (defenceHit in
    # public/buildgen.js): block chance doubled up to the cap, each block preventing only what the blocked hit doesn't
    # deal. That prevents less damage than the block it doubles (2 x 35% = 70% of it), so the keystone pays only
    # through more blocks (recovery on block). It was a flat +6% block and +4% spell block with the 65% left unread,
    # all upside (2026-12-01).
    (r"^Chance to Block Attack Damage is doubled$", [flag("blockDoubled")]),
    (r"^Chance to Block Spell Damage is doubled$", [flag("spellBlockDoubled")]),
    (r"^Gain 50% Chance to Block from Equipped Shield instead of the Shield's value$", [flat("block", value=25), flag("needsShield")]),
    # A build that blocks has almost always blocked in the past four seconds of a fight, so this is lucky block; one
    # without block gains nothing from it, as the luck rolls a chance of nothing. It was a flat +10% block (2026-12-11).
    (r"^Chance to Block Attack or Spell Damage is Lucky if you've Blocked Recently$", [flag("blockLucky")]),
    # The share of a blocked hit's damage still taken (Glancing Blows: 65%); defenceHit counts each block as
    # preventing the rest.
    (r"^You take " + NUMBER + r"% of Damage from Blocked Hits$", [flat("blockedHitTaken", value="#")]),
    # Unbreakable: the body armour holds about half of a life build's base armour, so doubling it is about 50% more
    # armour (after increases, since it doubles the body's local total). It was 60% increased, which the tree's
    # increases dilute.
    (r"^Armour from Equipped Body Armour is doubled$", [more("armour", value=50)]),
    # Untiring: life back from physical damage armour stopped. Against a boss hitting a 5,000-life armour build for a
    # few thousand physical every two seconds with half of it prevented, 1.5% of ten seconds' prevented damage a
    # second is about 1.5% of life a second.
    (r"^" + NUMBER + r"% of Physical Damage prevented from Hits in the past 10 seconds is Regenerated as Life per second$",
     [flat("lifeRegen", value=1.5)]),
    # Undeniable: 500 flat, twice Strength (about 300) and the level's own accuracy put a Juggernaut near 2,300
    # accuracy, so 1% attack speed per 150 is about 15%.
    (r"^1% increased Attack Speed per 150 Accuracy Rating$",
     [{"kind": "increased", "stat": "attackSpeed", "tags": ["attack"], "value": 15, "subject": "self", "condition": None}]),
    (r"^Take " + NUMBER + r"% less damage from Critical Strikes$", [minor()]),
    (r"^Take " + NUMBER + r"% more damage from Non-Critical Strikes$", [flat("damageTakenLess", value=-10)]),
    (r"^Take 50% less Damage over Time if you've started taking Damage over Time in the past second$", [minor()]),
    (r"^Take 50% less Damage (?:from Hits|over Time) for 5 seconds$", [flat("damageTakenLess", value=8)]),
    # An enemy's unlucky damage roll: the worse of two, a third of the way up its range instead of the middle. If a
    # monster's hit spreads about a fifth either side of its average (our estimate; we have no source for monster
    # damage ranges) that is about 8% less damage taken, and lucky 8% more. Path of Building doesn't count these lines.
    # The conditional ones were unread until 2026-12-11.
    (r"^Damage of Enemies Hitting you is Unlucky$", [flat("damageTakenLess", value=8)]),
    (r"^Damage of Enemies Hitting you is Unlucky while you are on (?:Full|Low) Life$",
     [flat("damageTakenLess", value=8, condition="other")]),
    (r"^Damage of Enemies Hitting you is Unlucky while you are Cursed with Vulnerability$",
     [flat("damageTakenLess", value=8, condition="other")]),
    # Viridi's Veil: the builds wear rare or unique rings, never a magic one.
    (r"^Damage of Enemies Hitting you is Unlucky while you have a Magic Ring Equipped$", [minor()]),
    (r"^Physical Damage of Enemies Hitting you is Unlucky$",
     [{"kind": "more", "stat": "damageTaken", "tags": ["physical"], "value": -8, "subject": "self", "condition": None}]),
    (r"^Lightning Damage of Enemies Hitting you is Lucky$",
     [{"kind": "more", "stat": "damageTaken", "tags": ["lightning"], "value": 8, "subject": "self", "condition": None}]),
    # Bound Fate: one of six states at a time.
    (r"^Damage of Hits against you is Lucky$", [flat("damageTakenLess", value=-8, condition="other")]),
    (r"^You take no Extra Damage from Critical Strikes while Elusive$", [minor()]),
    (r"^Elemental Resistances are capped by your highest Maximum Elemental Resistance instead$", [minor()]),
    (r"^Modifiers to (?:Maximum )?Fire Resistance also apply to Cold and Lightning Resistances", [minor()]),
    (r"^Modifiers to Chance to Suppress Spell Damage instead apply to Chance to Dodge Spell Hits", [flag("acrobatics")]),
    (r"^Maximum Chance to Dodge Spell Hits is " + NUMBER + r"%$", [flag("acrobatics")]),
    (r"^Maximum Damage Reduction for any Damage Type is " + NUMBER + r"%$", [minor()]),
    # Tempered by War's "50% less Cold Resistance" and "50% less Lightning Resistance": the resistance itself is
    # multiplied (public/buildgen.js, maximumResistanceOf), so capping it needs twice the resistance on gear. They read
    # as minor until 2026-12-03, so the keystone's fire conversion came without its cost.
    (r"^" + NUMBER + r"% less Cold Resistance$", [own_resistance("more", "cold")]),
    (r"^" + NUMBER + r"% less Lightning Resistance$", [own_resistance("more", "lightning")]),
    (r"^" + NUMBER + r"% less Fire Resistance$", [own_resistance("more", "fire")]),
    (r"^" + NUMBER + r"% reduced Cold Resistance$", [own_resistance("increased", "cold")]),
    (r"^" + NUMBER + r"% reduced Lightning Resistance$", [own_resistance("increased", "lightning")]),
    (r"^" + NUMBER + r"% reduced Fire Resistance$", [own_resistance("increased", "fire")]),
    (r"^Unaffected by (?:Damaging Ailments|Ignite)$", [minor()]),
    (r"^Immune to Ignite and Shock$", [minor()]),
    (r"^Cannot take Reflected", [minor()]),
    (r"^Damage cannot be Reflected$", [minor()]),
    (r"^Cannot be (?:Blinded|Knocked Back)$", [minor()]),
    (r"^You are Blind$", [minor()]),
    (r"^You are Unaffected by Bleeding while Leeching$", [minor()]),
    (r"^Every 4 seconds, remove Curses and Ailments from you$", [minor()]),
    # Guardian's Time of Need: 100% of life over one second every 4 seconds is valued as a fixed 15% of life a second
    # (TIME_OF_NEED_LIFE_PERCENT_PER_SECOND, the user's valuation, 2026-11-30). As plain regeneration it was multiplied by the Recovery Mastery and other
    # regeneration modifiers until it gave more than the character's life a second, and Guardian outscored the
    # ascendancies players pick (docs/build-calibration.md, the spectres run of 2026-11-29). Other "Every 4 seconds" bursts are still
    # averaged by mechanics_vocabulary.py's special shapes.
    (r"^Every 4 seconds, Regenerate 100% of Life over one second$",
     [flat("lifeRegenFixed", value=TIME_OF_NEED_LIFE_PERCENT_PER_SECOND)]),
    # "Every 4 seconds, Regenerate X% of Life over one second" is read by mechanics_vocabulary.py's special shapes as its
    # average over a fight (X / 4 a second); it was a flat 8% a second here, without a reason.
    # The Agnostic: the share of mana a second that becomes life while hurt (a flag nothing used until 2026-12-04;
    # public/buildgen.js counts it from the unreserved mana, in the recovery).
    (r"^While not on Full Life, Sacrifice " + NUMBER + r"% of Mana per Second to Recover that much Life$", [flat("manaToLifeRecovery")]),
    (r"^Life Recoup also recovers Mana$", [minor()]),
    (r"^Life Recovery from Flasks also applies to Energy Shield$", [minor()]),
    (r"^Lose " + NUMBER + r"% of Energy Shield per second$", [minor()]),
    (r"^Energy Shield starts at zero$", [minor()]),
    (r"^Every second, Consume a nearby Corpse to Recover", [minor()]),
    (r"^Gain Adrenaline for 20 seconds when you reach Low Life$", [minor()]),
    (r"^Remove all Ailments and Burning when you gain Adrenaline$", [minor()]),
    (r"^Gain Elusive on Critical Strike$", [scaled_by(flat("damageTakenLess", value=ELUSIVE_LESS_TAKEN, condition="onCrit"), "elusive")]),
    # A chance to gain Elusive (2026-12-04; read as a chance of nothing): its uptime over ELUSIVE_SECONDS at the
    # event's rate, crits and kills as for the other buffs gained on them.
    (r"^" + NUMBER + r"% chance to gain Elusive on Critical Strike$",
     [scaled_by(flat("damageTakenLess", value=elusive_at_chance(CRITS_PER_SECOND), condition="onCrit"), "elusive")]),
    (r"^" + NUMBER + r"% chance to gain Elusive on Kill$",
     [scaled_by(flat("damageTakenLess", value=elusive_at_chance(KILLS_PER_SECOND_WHILE_KILLING), condition="onKill"), "elusive")]),
    # Intimidate (2026-12-04; read as a chance of nothing): the enemy takes 10% increased attack damage while it holds,
    # its uptime from your hits (on hit) or kills (on kill, while clearing).
    (r"^" + NUMBER + r"% chance to Intimidate Enemies for 4 seconds on Hit(?: with Attacks)?$",
     [enemy_takes(intimidate_at_chance(SELF_HITS_PER_SECOND), ["attack"])]),
    # Watcher's Eye's Pride mod "Your Hits Intimidate Enemies for 4 seconds" (2026-12-10): every hit, so always up.
    (r"^Your Hits Intimidate Enemies for 4 seconds$", [enemy_takes(INTIMIDATE_ATTACK_DAMAGE_TAKEN, ["attack"])]),
    (r"^" + NUMBER + r"% chance to Intimidate (?:nearby )?Enemies(?: within [\d.]+ metres)? for 4 seconds on Melee Kill$",
     [enemy_takes(intimidate_at_chance(KILLS_PER_SECOND_WHILE_KILLING), ["attack"], condition="onKill")]),
    # Your own chance to wither (see own_wither_more).
    (r"^" + NUMBER + r"% chance to inflict Withered for (?:2|two) seconds on Hit if there are 5 or fewer Withered Debuffs on Enemy$",
     [own_wither_line(debuff_cap=5)]),
    (r"^" + NUMBER + r"% chance to inflict Withered for (?:2|two) seconds on Hit$", [own_wither_line()]),

    (r"^Gain " + NUMBER + r"% of Missing Unreserved Life before being Hit by an Enemy Per Defiance$", [minor()]),
    (r"^Lose all Defiance when you reach 10 Defiance$", [minor()]),
    (r"^Gain Defiance for 10 seconds on losing Life", [minor()]),
    (r"^Evasion Rating is Doubled against Projectile Attacks$", [minor()]),
    (r"^" + NUMBER + r"% more chance to Evade Attacks if you have been Hit by an Attack Recently$", [minor()]),
    (r"^Every \d+ seconds, gain a Ghost Shroud", [minor()]),
    (r"^When Hit, lose a Ghost Shroud", [minor()]),
    (r"^" + NUMBER + r"% chance for Energy Shield Recharge to start when you (?:Block|Suppress Spell Damage)$", [minor()]),
    (r"^Prevent \+?" + NUMBER + r"% of Suppressed Spell Damage", [flat("suppressPrevent")]),
    # Impenetrable Shrine is 100% increased Armour, Evasion Rating and maximum Energy Shield (poedb,
    # https://poedb.tw/us/Shrine); it was a hand-set 3000 armour. The generator plans flasks, so "no Flasks" holds
    # only when they are down (condition noFlask).
    # Screams of the Desiccated (3.30) rolls one or two of these (poedb lists the line as "1-2 Random Shrine Buff").
    *[(r"^You have " + name + r" Shrine Buff while affected by no Flasks$", effects)
      for name, effects in SHRINE_BUFFS_WITHOUT_FLASKS.items()],
    # Kalandra's Touch copies the other ring's modifiers (public/buildgen.js, reflectedRingPieceOf).
    (r"^Reflects (?:opposite|your other) Ring$", [flag("reflectsOtherRing")]),
    # Blunderbore's shrine buffs (poedb, https://poedb.tw/us/Lesser_Brutal_Shrine and Lesser_Massive_Shrine): 20%
    # increased Damage (and Stun Duration, minor); 20% increased maximum Life and Area of Effect (and size, minor).
    # The item's own "increased Effect of Shrine Buffs on you" isn't applied to them, so these are the floor.
    (r"^You have Lesser Brutal Shrine Buff$", [increased("damage", value=LESSER_SHRINE_PERCENT)]),
    (r"^You have Lesser Massive Shrine Buff$",
     [increased("life", value=LESSER_SHRINE_PERCENT), increased("area", value=LESSER_SHRINE_PERCENT)]),
    (r"^Nearby Allies count as having Fortification equal to yours$", [minor()]),
    # Both keep enemies blinded (flag blindsEnemies, for "Enemies Blinded by you" lines: blindedEnemyUptime in
    # public/buildgen.js).
    (r"^Nearby Enemies are Blinded$", [flat("damageTakenLess", value=5), flag("blindsEnemies")]),
    (r"^Blind Enemies on Hit$", [flat("damageTakenLess", value=4), flag("blindsEnemies")]),
    # Malediction on enemies you blind (poedb's values, malediction_effects), while they are blinded (condition
    # enemyBlinded: none for a build that doesn't blind).
    (r"^Enemies Blinded by you have Malediction$", malediction_effects(condition="enemyBlinded")),
    (r"^Taunt on Hit$", [minor()]),
    (r"^Enemies Taunted by you cannot Evade Attacks$", [minor()]),
    (r"^Your Hits permanently Intimidate Enemies that are on Full Life$", [more("damage", ["attack"], value=5)]),
    (r"^Nearby Enemy Monsters' Action Speed is at most 90% of base value$", [minor()]),
    # An action speed floor (Unstoppable, One Step Ahead, Kaom's Roots, The Balance of Terror): the build keeps acting
    # while Petrified (poewiki's "Petrified", a player's paste, 2026-12-01). "at least 90%" leaves 90% of action, as
    # good as whole for that. Movement speed alone doesn't stop Petrified.
    (r"^Action Speed cannot be modified to below Base Value$", [flag("actionSpeedFloor")]),
    # Self-chill (The Arkhon's Tools with Winterweave, a player's report 2026-12-09): the Skitterbots' chill reaches
    # you, and reversed it is action speed of the chill's effect (contextOf, selfChillActionSpeed).
    (r"^Summoned Skitterbots' Auras affect you as well as Enemies$", [flag("skitterbotAurasOnSelf")]),
    (r"^The Effect of Chill on you is reversed$", [flag("chillOnYouReversed")]),
    (r"^Movement Speed cannot be modified to below Base Value$", [minor()]),
    # "at least 90%" or more (One Step Ahead's 105%).
    (r"^Your Action Speed is at least (?:9\d|[1-9]\d{2})% of base value$", [flag("actionSpeedFloor")]),
    # Replica Rumi's Concoction: Petrified sets action speed to zero, no moving or acting (instant skills too), and
    # gives no damage reduction (poewiki). So while the flask is up the build deals nothing, unless an action speed
    # floor cancels it. The flask scales this by its uptime (unique_flask_of in scripts/build_mechanics.py).
    (r"^Petrified during Effect$", [more("damage", value=-100, condition="actionSpeedLost")]),
    (r"^Gain a random Shrine buff every 10 seconds$", [more("damage", value=5)]),
    # Tailwind: "increases Action Speed by 8%" (the tree's reminder text), counted as increased speed; the Deadeye's
    # "increased Effect of Tailwind on you per Gale Force" scales it (scaled_by). It was minor until 2026-12-04.
    (r"^You and nearby Allies have Tailwind$", [scaled_by(increased("speed", value=TAILWIND_ACTION_SPEED), "tailwind")]),
    (r"^Maximum Effect of Shock is 2% increased Damage taken$", [minor()]),

    # ---------- limits and rules on minions, totems, auras, heralds, flasks ----------
    (r"^Maximum number of raised Spectres, Skeletons and Zombies is " + NUMBER + r"$", [flag("necromanticAegisLike")]),
    # Spectre counts (2026-11-29): the engine counts a spectre build's spectres (minionCountOf in public/buildgen.js),
    # so a fixed cap is a rule of its own. "Maximum number of Raised Spectres is 1" (a bloodline) caps the count.
    (r"^Maximum number of Raised Spectres is " + NUMBER + r"$", [flat("spectreCap", ["spectre"])]),
    # Wraithlord: only spectres. The unique is offered to spectre builds only (uniqueAllowed); a buff that summons
    # other minions can't sit beside it.
    (r"^You cannot have Non-Spectre Minions$", [flag("spectreMinionsOnly")]),
    # The gem's own maximum ("Maximum (1-2) Raised Spectres", 2 at level 20 and 3 from level 25) is a table in the
    # engine (SPECTRES_BY_GEM_LEVEL), since gem levels from items move it, which a level-20 value can't show.
    (r"^Maximum " + NUMBER + r" Raised Spectres$", [minor()]),
    # Perfect Spirit of Fortune's aura (scripts/spectre_monsters.py): a Lucky damage roll is the better of two. On a
    # roll spread like the Wretched Defiler's spiral (2,648 to 6,178), the average of the better of two uniform rolls
    # is 5,001 against 4,413, 13% more (our arithmetic: min + 2/3 of the range, against the middle).
    (r"^Lightning Damage of nearby allies is Lucky$", [lucky("damage", ["lightning"])]),
    # Perquil's Toe: allies only; a minion build's minions are its allies.
    (r"^Nearby Allies' Damage with Hits is Lucky$", [lucky("damage", subject="minion")]),
    # Bonemeld: the minions' resistances. Minion survival isn't scored.
    (r"^Minions gain added Resistances equal to " + NUMBER + r"% of your Resistances$", [minor()]),
    (r"^All bonuses from an Equipped Shield apply to your Minions instead of you$", [flag("necromanticAegis")]),
    (r"^Minions Explode when reduced to Low Life", [minor()]),
    (r"^Minions take " + NUMBER + r"% less Damage while you have a Zombie$", [minor()]),
    (r"^" + NUMBER + r"% of Damage Dealt by your Minions is Leeched to you as Life$", [minor()]),
    (r"^Auras from your Skills can only affect you$", [flag("auraOnlySelf")]),
    (r"^Your Aura Skills are Disabled$", [flag("noAuras")]),
    (r"^You can only have one Herald$", [flag("oneHerald")]),
    (r"^" + NUMBER + r"% more Effect of Herald Buffs on you$", [more("damage", ["herald"], value=10)]),
    (r"^Herald of Thunder has", [minor()]),
    (r"^Skills Cost \+" + NUMBER + r" Rage$", [minor()]),
    (r"^Regenerate " + NUMBER + r"% of Mana per second (?:for each|if)", [minor()]),
    (r"^Regenerate " + NUMBER + r"% of Energy Shield per second (?:for each|if)", [flat("esRegen", value=1)]),
    (r"^Regenerate " + NUMBER + r"% of Life per second (?:for each|if)", [flat("lifeRegen", value=2)]),
    (r"^Regenerate " + NUMBER + r"% of (?:Life|Mana|Energy Shield) per Second for each", [flat("lifeRegen", value=2)]),
    (r"^You and your Totems Regenerate", [flat("lifeRegen", value=2)]),
    (r"^Regenerate " + NUMBER + r"% of (?:Mana|Energy Shield) over 2 seconds when you Consume a corpse$", [minor()]),
    (r"^For each nearby corpse", [minor()]),
    (r"^Flasks Gain \d+ Charges per empty Flask Slot", [minor()]),
    (r"^Life Flask Effects", [minor()]),
    (r"^" + NUMBER + r"% chance for Flasks you use to not consume Charges$", [minor()]),
    (r"^Gain a Flask Charge when you deal a Critical Strike$", [minor()]),
    (r"^Removes (?:Bleeding|Elemental Ailments) when you use a Flask$", [minor()]),
    (r"^Grant bonuses to Non-Channelling Skills you use by consuming 3 Charges", [more("damage", value=10)]),
    (r"^Gain (?:10% increased Attack Speed|10% increased Movement Speed) for 20 seconds", [minor()]),
    (r"^Ignore Attribute Requirements$", [flag("ignoreAttributes")]),
    (r"^Can't use Helmets$", [flag("noHelmet")]),
    # The Bringer of Rain closes the body armour slot as Dance with Death closes the helmet's (forbiddenSlots in
    # public/buildgear.js). Unread until 2026-12-04, so its builds also wore a rare body armour.
    (r"^Can't use Chest armour$", [flag("noBodyArmour")]),
    # Midnight Bargain: life reserved by the item, beside what the build's buffs reserve (reservedPercentOf in
    # public/buildgen.js), so it isn't there to take hits and leaves less room for auras on life. Unread until
    # 2026-12-04, while 447 kept builds wore one of its two versions.
    (r"^Reserves " + NUMBER + r"% of Life$", [flat("lifeReservedByItem")]),
    # Dance with Death (Brutal Restraint). Lucky crit damage against you takes the higher of two rolls on every enemy
    # critical strike, and pinnacle bosses crit often: without immunity to extra crit damage one hit can take a full
    # life pool, so it isn't a percentage of damage taken but a condition. The generator refuses the keystone unless
    # the build has noExtraCritDamage (problemsOf in public/buildgen.js).
    (r"^Enemies' Damage with Critical Strikes against you is Lucky$", [flag("critTakenLucky")]),
    # The Brass Dome, Zana's Ingenuity's "100% reduced" roll: enemy crits deal no more than a normal hit, which is what
    # makes critTakenLucky survivable. Partial (Belt of the Deceiver's 30%) and conditional versions (Viridi's Veil's
    # magic ring, Mistwalker while Elusive) are other lines and stay unread.
    (r"^(?:You )?[Tt]ake no Extra Damage from Critical Strikes$", [flag("noExtraCritDamage")]),
    (r"^You take 100% reduced Extra Damage from Critical Strikes$", [flag("noExtraCritDamage")]),
    # Hidden Potential: "for each Magic Item Equipped" counts the character's own worn items, not the tree or jewels,
    # and a magic item has two mods: the builds wear rares and uniques, so it gives nothing. Read as "for each"
    # (a charge or stack, STACKS_ASSUMED) it was free damage on a jewel.
    (r"for each Magic Item Equipped$", [minor()]),
    (r"^Gain Power Charges instead of Frenzy Charges$", [minor()]),
    # Masterful Form (Slayer): the build's Endurance Charges come to its Frenzy Charges' maximum, when it has a way to
    # gain Endurance Charges (public/buildgen.js, chargesOf).
    (r"^Your Maximum Endurance Charges is equal to your Maximum Frenzy Charges$", [flag("enduranceMaxEqualsFrenzy")]),
    # Badge of the Brotherhood: the Frenzy Charges' maximum follows the Power Charges' (contextOf).
    (r"^Your Maximum Frenzy Charges is equal to your Maximum Power Charges$", [flag("frenzyMaxEqualsPower")]),
    # Ralakesh's Impatience's charge modifier: the build counts as holding its maximum of that charge, whatever it gains.
    (r"^Count as having maximum number of Frenzy Charges$", [flag("countAsMaximumFrenzy")]),
    (r"^Count as having maximum number of Power Charges$", [flag("countAsMaximumPower")]),
    (r"^Count as having maximum number of Endurance Charges$", [flag("countAsMaximumEndurance")]),
    # The Annihilating Light: Triple Damage on every hit (a 100% chance), for a skill of an element. Chances to deal
    # Triple Damage read as a chance of nothing until 2026-12-11.
    (r"^Deal Triple Damage with Elemental Skills$", [triple_damage(value=100, requires=["fire|cold|lightning"])]),
    (r"^" + NUMBER + r"% chance to deal Triple Damage$", [triple_damage()]),
    (r"^" + NUMBER + r"% chance to deal Triple Damage while you have at least \d+ Strength$", [triple_damage(condition="other")]),
    (r"^Minions have " + NUMBER + r"% chance to deal Triple Damage$", [triple_damage(subject="minion")]),
    # A sure charge on each hit, crit or kill: a source at a 100% chance, kept as often as its trigger comes
    # (public/buildgen.js, chargesGainedPerDuration). "Gain a Frenzy Charge on Critical Strike" was unread (2026-12-02).
    (r"^Gain a Frenzy Charge on Hit$", [dict(chance("frenzyCharge", value=100), condition="onHit")]),
    (r"^Gain a Frenzy Charge on Critical Strike$", [dict(chance("frenzyCharge", value=100), condition="onCrit")]),
    (r"^Gain a Frenzy Charge on Kill$", [dict(chance("frenzyCharge", value=100), condition="onKill")]),
    (r"^Gain a Power Charge on Hit$", [dict(chance("powerCharge", value=100), condition="onHit")]),
    (r"^Gain a Power Charge on Critical Strike$", [dict(chance("powerCharge", value=100), condition="onCrit")]),
    (r"^Gain a Power Charge on Kill$", [dict(chance("powerCharge", value=100), condition="onKill")]),
    (r"^Gain an Endurance Charge on Hit$", [dict(chance("enduranceCharge", value=100), condition="onHit")]),
    (r"^Gain an Endurance Charge on Critical Strike$", [dict(chance("enduranceCharge", value=100), condition="onCrit")]),
    (r"^Gain an Endurance Charge on Kill$", [dict(chance("enduranceCharge", value=100), condition="onKill")]),
    (r"^\+" + NUMBER + r" to Maximum Power Charges and Maximum Endurance Charges$", [more("damage", value=4)]),
    (r"^" + NUMBER + r"% chance that if you would gain Endurance Charges", [minor()]),
    (r"^Share (?:Endurance, Frenzy and Power )?Charges", [minor()]),
    (r"^Nearby Allies and Enemies Share Charges with you$", [minor()]),
    (r"^Brand Recall has", [minor()]),
    (r"^Banner Skills have", [minor()]),
    (r"^Having a placed Banner does not prevent you gaining Valour$", [minor()]),
    (r"^When you leave your Banner's Area", [minor()]),
    (r"^You and Allies near your Banner Regenerate", [minor()]),
    (r"^" + NUMBER + r"% chance for used Retaliation Skills", [minor()]),
    (r"^(?:Damaging )?Retaliation Skills become Usable", [minor()]),
    (r"^Cannot Summon Mirage Archers while near your Mirage Archers$", [minor()]),
    (r"^Mirage Archers are not attached to you$", [minor()]),
    (r"^Other Aegis Skills are Disabled$", [minor()]),
    # Bastion of Elements: Primal Aegis takes elemental damage before you, this much per notable allocated (counted
    # in public/buildgen.js, defenceTotals). Minor until 2026-12-04.
    (r"^Primal Aegis can take " + NUMBER + r" Elemental Damage per Allocated Notable Passive Skill$", [flat("primalAegisPerNotable")]),
    (r"^Gain Spirit Infusion", [more("damage", ["spell"], value=15)]),

    # ---------- systems the generator doesn't model (Mercenaries, Tinctures, Barks, Rage details, Offerings) ----------
    (r"[Mm]ercenar", [minor()]),
    (r"Tincture", [minor()]),
    (r"\bBarks?\b", [minor()]),
    (r"Inherent (?:Rage )?Loss", [minor()]),
    (r"^Does not delay Inherent Loss of Rage$", [minor()]),
    (r"^Lose 0.1% of Life per second per Rage", [minor()]),
    (r"Rage Regenerated", [minor()]),
    (r"Increases and reductions to Maximum Life also apply to Maximum Rage", [minor()]),
    (r"^Your Offering", [minor()]),
    (r"Grasping Vines", [minor()]),
    (r"Fungal Ground", [minor()]),
    (r"Consecrated Ground you create", [minor()]),
    (r"^Effects that interact with Mana Burn", [minor()]),
    (r"^For \d+ seconds after you Impale Enemies", [minor()]),
    (r"^Non-Unique Jewels cause", [flag("timelessLikeConversion")]),
    (r"^Cannot gain Unbound Fury while Unbound$", [minor()]),
    (r"^Lose all (?:Gale Force|Fanatic Charges)", [minor()]),
    (r"^Enemies Taunted by your Warcries Explode", [more("damage", value=5)]),
    (r"Explode", [more("damage", value=4)]),
    (r"^Your Warcries do not grant Buffs or Charges to You$", [minor()]),
    (r"^You can hire a Mercenary permanently$", [minor()]),
    (r"^Every \d+ seconds:$", [minor()]),
    (r"^Base Ignite Duration is \d+ second$", [more("damage", ["ignite"], value=0)]),
    (r"^Damage over Time is -20% while you are Stationary$", [minor()]),
    (r"^-" + NUMBER + r" Maximum Life per Level$", [flat("life", value=-600)]),
    (r"^Enemies near corpses you Spawned Recently are Chilled and Shocked$",
     [more("damage", value=10), flag("chillSource"), flag("shockSource")]),
    (r"^Nearby (?:Chilled|Hindered) Enemies deal", [flat("damageTakenLess", value=4)]),
    (r"^With at least one nearby corpse, nearby Enemies deal " + NUMBER + r"% reduced Damage$", [flat("damageTakenLess", value=4)]),
    (r"^" + NUMBER + r"% reduced Damage taken from Blinded Enemies$", [flat("damageTakenLess", value=5)]),
    (r"^" + NUMBER + r"% less Damage taken from other Enemies near your Marked Enemy$", [flat("damageTakenLess", value=5)]),
    (r"^Enemies Chilled by your Hits lessen their Damage dealt by half of Chill Effect$", [flat("damageTakenLess", value=5)]),
    (r"^Nearby Enemy Monsters' Fire Resistance", [more("damage", ["fire"], value=10)]),
    (r"^" + NUMBER + r"% of (?:Leech is Instant|Physical Damage prevented)", [minor()]),
    (r"^" + NUMBER + r"% (?:increased|reduced) Maximum Recovery per (?:Life|Energy Shield) Leech$", [minor()]),
    (r"^" + NUMBER + r"% of Attack Damage Leeched as Life and Mana", [flat("leech")]),
    (r"^" + NUMBER + r"% of Damage from Hits is taken from your Sentinel", [flat("damageTakenLess", value=10)]),
    # Anchored: a trailing scope or condition ("with Attacks if Attack Time is longer than 1 second") must not be
    # dropped, so longer lines go to the general reader, which keeps or rejects them.
    (r"^" + NUMBER + r"% chance to deal Double Damage$", [double_damage()]),
    # Blood Magic and life-cost skills (a tree mastery, 2026-12-11): read as nothing until then.
    (r"^Skills that Cost Life have " + NUMBER + r"% chance to deal Double Damage$", [double_damage(condition="skillCostsLife")]),

    # ---------- Ruthless's own ascendancy lines (GGG's ruthless.json, 2026-11-29) ----------
    # Ruthless words some notables differently from the main game (its weaker versions). Each is valued like the main
    # game's line it replaces, scaled to what Ruthless gives.
    # Plaguebringer: 1% more per corpse nearby, up to 10%, for you and your minions. Corpses are about half the time
    # around (CONDITION_UPTIME.corpse), and then usually several: 5% (our estimate) while they are.
    (r"^For each corpse (?:within \d+ metres|nearby), you and nearby Allies deal 1% more Damage, up to a maximum of 10%$",
     [more("damage", value=5, condition="corpse"), more("damage", value=5, condition="corpse", subject="minion")]),
    # Corpse Pact: chill and shock on enemies close to you while you stand near a corpse. The main game's version
    # (chill and shock near corpses you made) reads as 10% more damage from the shock; close range and the corpse
    # make this one hold about half as often (our estimate).
    (r"^(?:Nearby Enemies|Enemies within \d+ metres) are Chilled and Shocked while you are near a corpse$",
     [more("damage", value=5), flag("chillSource"), flag("shockSource")]),
    # Champion's Fortitude: "You have 20 Fortification". Read like the main game's Fortitude line (10% less damage
    # taken), since the engine doesn't count Fortification itself.
    (r"^You have " + NUMBER + r" Fortification$", [flat("damageTakenLess", value=10)]),
    # Adrenaline on reaching low life: rarely, and only to save a dying character.
    (r"^Gain Adrenaline for " + NUMBER + r" seconds when you reach Low Life$", [minor()]),
    # Undeniable: accuracy equal to Strength; a Juggernaut has about 400 (our estimate, like the main game's line).
    (r"^Gain Accuracy Rating equal to your Strength$", [flat("accuracy", value=400)]),
    # Vile Bastion: recoup to energy shield too. Needs recoup the build rarely plans; left out.
    (r"^Damage taken Recouped as Life is also Recouped as Energy Shield$", [minor()]),
    # Heart of Destruction: resisted by the lowest elemental resistance. A boss's resistances are mostly equal.
    (r"^Elemental Damage you Deal with Hits is Resisted by lowest Elemental Resistance instead$", [minor()]),
    # Shaper of Flames: ignited enemies' physical damage taken as fire. Mitigation the defence index doesn't split.
    (r"^Enemies Ignited by you have " + NUMBER + r"% of Physical Damage they deal converted to Fire$", [minor()]),
    # Determined Survivor: the shield blocks 40% instead of its own (25% assumed, SHIELD_BLOCK), so 15% more.
    (r"^Gain 40% Chance to Block from Equipped Shield instead of the Shield's value$", [flat("block", value=15), flag("needsShield")]),
    # Master Alchemist and Master Toxicist: flask charges during effect, poison spreading on kill. Convenience and
    # clear, not power.
    (r"^Utility Flasks can gain Charges During their Flask Effect$", [minor()]),
    (r"^When you kill a Poisoned Enemy, (?:Nearby Enemies|Enemies within [\d.]+ metres) are Poisoned$", [minor()]),
    # Shrapnel Specialist: projectiles returning. A second hit only sometimes reaches the target.
    (r"^Projectiles have " + NUMBER + r"% chance to Return to you$", [minor()]),
    # Focal Point: the marked enemy (the boss) hits for 20% less, others near it for 10% more. In a boss fight the
    # boss's hits are most of it: 15% less damage taken (our estimate).
    (r"^20% less Damage taken from Marked Enemy$", [flat("damageTakenLess", value=15)]),
    (r"^10% more Damage taken from other Enemies near your Marked Enemy$", [minor()]),
    # Ramako, Sun's Light: no fire resistance against damage over time for enemies close by while you stand still
    # (the main game's version is read as -20% for the same situation): their 40% (ENEMY_ELEMENTAL_RESISTANCE) gone.
    (r"^(?:Nearby Enemy Monsters|Enemy Monsters within \d+ metres) have no Fire Resistance against Damage over Time while you are Stationary$",
     [{"kind": "resistance", "stat": "resistance", "tags": ["fire", "dot"], "value": -40, "subject": "enemy", "condition": "stationary"}]),

    # ---------- passive tree, masteries and ascendancies (scripts/audit_tree_reading.py, 2026-11-23) ----------
    # Lines the general grammar can't read, from the audit of every tree line. Values are our estimates unless the
    # line gives its own number; each group says why.

    # Exposure and enemy damage taken.
    (r"^Nearby Enemies have Cold Exposure while you are affected by Herald of Ice$",
     [exposure("cold", condition="affectedBy:Herald of Ice")]),
    (r"^Nearby Enemies have Fire Exposure while you are affected by Herald of Ash$",
     [exposure("fire", condition="affectedBy:Herald of Ash")]),
    (r"^Nearby Enemies have Lightning Exposure while you are affected by Herald of Thunder$",
     [exposure("lightning", condition="affectedBy:Herald of Thunder")]),
    (r"^Nearby Enemies have Fire Exposure$", [exposure("fire", condition="nearby")]),
    # Corrosive Elements: a 25% chance on each hit keeps a 4-second exposure up nearly all the time on a boss.
    (r"^Fire Skills have a " + NUMBER + r"% chance to apply Fire Exposure on Hit$", [exposure("fire")]),
    (r"^Cold Skills have a " + NUMBER + r"% chance to apply Cold Exposure on Hit$", [exposure("cold")]),
    (r"^Lightning Skills have a " + NUMBER + r"% chance to apply Lightning Exposure on Hit$", [exposure("lightning")]),
    (r"^Fire Exposure you inflict applies an extra " + NUMBER + r"% to Fire Resistance$",
     [{"kind": "exposure", "stat": "resistance", "tags": ["fire"], "value": "#", "subject": "enemy", "condition": "exposure"}]),
    # A floor on exposure the build already inflicts: only above our 10% base, and only with a source of exposure.
    (r"^Exposure you inflict applies at least " + NUMBER + r"% to the affected Resistance$",
     [{"kind": "exposure", "stat": "resistance", "tags": ["elemental"], "value": -8, "subject": "enemy", "condition": "exposure"}]),
    # Elemental Equilibrium's exposure lands on the elements you didn't hit with, which a build of one element never uses.
    (r"^Exposure inflicted this way applies " + NUMBER + r"% to Resistances$", [minor()]),
    # Exposure while you suppress, or near a linked ally: neither is planned.
    (r"^Inflict Fire, Cold and Lightning Exposure on Enemies when you Suppress their Spell Damage$", [minor()]),
    (r"^Enemies near your Linked targets have Fire, Cold and Lightning Exposure$", [minor()]),
    # Ramako, Sun's Light: -20% fire resistance to damage over time while you stand still (Righteous Fire builds often do).
    (r"^(?:Nearby Enemy Monsters|Enemy Monsters within [\d.]+ metres) have Fire Resistance against Damage over Time is " + NUMBER + r"% while you are Stationary$",
     [{"kind": "resistance", "stat": "resistance", "tags": ["fire", "dot"], "value": "#", "subject": "enemy", "condition": "other"}]),
    # Brands attached to the boss: one or two at a time.
    (r"^Enemies take " + NUMBER + r"% increased Damage for each of your Brands Attached to them$",
     [enemy_takes("1.5*#", requires=["brand"])]),
    # Surveillance: each of the build's totems (the engine counts them, condition perTotem) stands near the boss.
    (r"^Each Totem applies " + NUMBER + r"% increased Damage taken to (?:nearby Enemies|Enemies near (?:them|it)|Enemies within [\d.]+ metres)$",
     [enemy_takes("#", condition="perTotem", requires=["totem"])]),
    # Mine Mastery and the other "Each Mine applies ..." lines: each of the mines near the enemy when one detonates
    # (the engine counts them, condition perMine), up to the line's own maximum (cap).
    (r"^Each Mine applies " + NUMBER + r"% increased Damage taken to (?:nearby Enemies|Enemies near (?:them|it)|Enemies within [\d.]+ metres), up to (?:a maximum of )?" + NUMBER + r"%$",
     [dict(enemy_takes("#", condition="perMine", requires=["mine"]), cap="#2", scaledBy="aurasFromMines")]),
    # Pyroclast Mine: the placed mines' aura, the number its own (not the usual 10% of Exposure).
    (r"^Fire Exposure Aura applies " + NUMBER + r"% to Fire Resistance$", [exposure("fire", value="#")]),
    # High-Impact Mine: a chance to deal double damage is that much more damage on average.
    (r"^Each Mine from Supported Skills applies " + NUMBER + r"% chance to deal Double Damage to Hits against Enemies near it, up to a maximum of " + NUMBER + r"%$",
     [dict(double_damage(["mine"], condition="perMine", subject="supported"), cap="#2")]),
    # Icicle Mine.
    (r"^Each Mine applies " + NUMBER + r"% increased Critical Strike Chance to Hits against Enemies near it, up to a maximum of " + NUMBER + r"%$",
     [{"kind": "increased", "stat": "critChance", "tags": ["mine"], "value": "#", "subject": "self", "condition": "perMine",
       "cap": "#2", "scaledBy": "aurasFromMines"}]),
    # Multiple Traps, Cluster Traps: each trap thrown deals the skill's damage (the engine counts them, trapsOf).
    (r"^(?:Supported Skills|Skills which throw Traps) throw up to " + NUMBER + r" additional Traps?\b",
     [{"kind": "flat", "stat": "additionalTraps", "tags": ["trap"], "value": "#", "subject": "self", "condition": None}]),
    # A Wickerman's viscera (3.30, "You and nearby Allies deal 50 to 75 additional Cold Damage"): flat damage added to
    # your hits, as "Adds 50 to 75 Cold Damage" reads (#group1 is the type).
    (r"^(?:You and nearby Allies|You) deal " + NUMBER + r" to " + NUMBER + r" additional (Physical|Fire|Cold|Lightning|Chaos) Damage$",
     [{"kind": "added", "stat": "damage", "tags": ["#type3"], "value": "#average", "subject": "self", "condition": None}]),
    # Summon Skitterbots and golems grant their summoner these (unread until 2026-12-09, found on a pasted trap build).
    (r"^Skitterbots grant " + NUMBER + r"% more Trap and Mine Damage$", [more("damage", ["trap|mine"])]),
    (r"^Golems grant " + NUMBER + r"% increased Attack and Cast Speed$", [increased("speed")]),
    (r"^Golems grant " + NUMBER + r" Mana Regenerated per second$", [flat("manaRegenFlat")]),
    # Bonechill: an enemy its supported skill chills takes as much more cold damage as the chill's effect (the
    # engine's perChillEffect: a pinnacle chill, or the configured one of a pasted build). A support's line about the
    # enemy, so it reaches the main skill's hits whichever skill chills.
    (r"^Enemies Chilled by Supported Skills increase Cold Damage taken by Chill Effect$",
     [enemy_takes(1, ["cold"], condition="perChillEffect")]),
    (r"^Enemies in Chilling Areas from Supported Skills increase Cold Damage taken by Chill Effect$", [minor()]),
    # Architect's Hand: a chance to throw up to that many more traps is, on average, the chance times the traps.
    (r"^" + NUMBER + r"% chance to throw up to " + NUMBER + r" additional Traps?$",
     [{"kind": "flat", "stat": "additionalTraps", "tags": ["trap"], "value": "#1*#2/100", "subject": "self", "condition": None}]),
    # Architect's Hand: cast speed lines speed up trap throwing too (trapsOf reads them with this flag).
    (r"^Increases and Reductions to Cast Speed also Apply to Trap Throwing Speed$", [flag("castSpeedAppliesToTraps")]),
    # Bear Trap's debuff on the enemy it locks: its own hits, and those of other traps and mines.
    (r"^Enemies take " + NUMBER + r"% increased Damage from Trap or Mine Hits$", [enemy_takes("#", ["trap|mine"])]),
    # How long an unsprung trap waits: a boss stands on it at once.
    (r"^Traps? lasts? " + NUMBER + r" seconds?$", [minor()]),
    # Minefield, Locus Mine, Curtain Call: each mine thrown deals the skill's damage (the engine counts them). An
    # attribute threshold ("if you have at least 800 Dexterity") becomes the line's condition.
    (r"^(?:Supported Skills|Skills which throw Mines) throw up to " + NUMBER + r" additional Mines?\b",
     [{"kind": "flat", "stat": "additionalMines", "tags": ["mine"], "value": "#", "subject": "self", "condition": None}]),
    # Minefield: more mines placed at a time (a higher mine limit), as "+1 to maximum number of Remote Mines".
    (r"^(?:Supported Skills )?(?:can )?have up to " + NUMBER + r" additional Remote Mines? placed at a time$",
     [{"kind": "limit", "stat": "mines", "tags": ["mine"], "value": "#", "subject": "self", "condition": None}]),
    (r"^Each Mine applies " + NUMBER + r"% reduced Damage dealt to ", [flat("damageTakenLess", value=5, condition="other")]),
    # Marks: the generator plans marks as curses only for some builds; "other" says they may not be there.
    (r"^Marked Enemy takes " + NUMBER + r"% increased Damage$", [enemy_takes("#", condition="other")]),
    (r"^Culling Strike against Marked Enemy$", [more("damage", value=10, condition="other")]),
    (r"^(?:You have )?Culling Strike against Cursed Enemies$", [more("damage", value=10, condition="enemyCursed")]),
    (r"^Hits that Stun Enemies have Culling Strike$", [minor()]),
    # Settling Ash: Covered in Ash makes enemies take 20% increased fire damage; it needs you to stand still.
    (r"^Nearby Enemies are Covered in Ash if you haven't moved in the past 2 seconds$",
     [enemy_takes(20, ["fire"], condition="other")]),

    # Double damage, extra damage, lucky damage.
    (r"^Your Critical Strikes have a " + NUMBER + r"% chance to deal Double Damage$", [double_damage(condition="onCrit")]),
    # A 3% chance to add 300% of physical as one element: 9% of physical damage on average.
    (r"^" + NUMBER + r"% chance for Hits to deal 300% of Physical Damage as Extra Damage of a random Element$",
     [{"kind": "extra", "stat": "damage", "tags": ["elemental"], "value": "3*#", "subject": "self", "condition": None, "from": ["physical"]}]),
    (r"^Lightning Damage with Non-Critical Strikes is Lucky$", [lucky("damage", ["lightning"], condition="nonCrit")]),
    # Roiling Tempest: on lightning's range more maximum and less minimum come to about 20% more damage.
    (r"^" + NUMBER + r"% more Maximum Lightning Damage$", [more("damage", ["lightning"], value=20)]),
    (r"^" + NUMBER + r"% less Minimum Lightning Damage$", [minor()]),
    (r"^Ignites from Stunning Melee Hits deal " + NUMBER + r"% more Damage$", [more("damage", ["ignite"], condition="other")]),
    # Traps and mines that go off again deal their damage again.
    (r"^(?:Traps from Supported Skills have )?" + NUMBER + r"% Chance for Traps? to Trigger an additional time$", [more("damage", ["trap"])]),
    (r"^Traps from Supported Skills have " + NUMBER + r"% chance to Trigger an additional time$",
     [more("damage", ["trap"], subject="supported")]),
    (r"^Mines have a " + NUMBER + r"% chance to be Detonated an Additional Time$", [more("damage", ["mine"])]),
    (r"^Mines can be Detonated an additional time$", [more("damage", ["mine"], value=100)]),
    # Brands: a second brand doubles that brand's damage; the brand limit allows it most of the time.
    (r"^Skills which create Brands have " + NUMBER + r"% chance to create an additional Brand$", [more("damage", ["brand"])]),
    (r"^You can Cast " + NUMBER + r" additional Brands$", [more("damage", ["brand"], value=20)]),
    # Projectiles: damage over distance at a typical distance, half the maximum.
    (r"^Arrows gain Damage as they travel farther, dealing up to " + NUMBER + r"% increased Damage with Hits to targets$",
     [increased("damage", ["bow", "projectile"], value="0.5*#")]),
    (r"^Projectiles gain Damage as they travel farther, dealing up to " + NUMBER + r"% increased Damage with Hits to targets$",
     [increased("damage", ["projectile"], value="0.5*#")]),
    (r"^Projectiles deal " + NUMBER + r"% increased Damage with Hits to targets at the start of their movement, reducing to 0% as they travel farther$",
     [increased("damage", ["projectile"], value="0.3*#")]),
    (r"^Arrows gain Critical Strike Chance as they travel farther, up to " + NUMBER + r"% increased Critical Strike Chance$",
     [increased("critChance", ["bow", "projectile"], value="0.5*#")]),
    (r"^Projectiles deal " + NUMBER + r"% increased Damage with Hits against (?:nearby Enemies|Enemies near them|Enemies within [\d.]+ metres)$",
     [increased("damage", ["projectile"], condition="other")]),
    # One pierce or one chain before the hit that matters, on average, for builds that pierce or chain.
    (r"^Projectiles deal " + NUMBER + r"% increased Damage with Hits and Ailments for each Enemy Pierced$",
     [increased("damage", ["projectile"], condition="pierced")]),
    (r"^Projectiles deal " + NUMBER + r"% increased Damage with Hits and Ailments for each time they have Chained$",
     [increased("damage", ["projectile", "chain"])]),
    (r"^Projectiles deal " + NUMBER + r"% increased Damage with Hits and Ailments for each remaining Chain, up to a maximum of " + NUMBER + r"%$",
     [increased("damage", ["projectile", "chain"], value="2*#")]),
    (r"^Projectiles Pierce an additional Target$", [flat("pierce", ["projectile"], value=1)]),
    # Bow Mastery: bow builds carry about 50% increased projectile speed.
    (r"^Increases and Reductions to Projectile Speed also apply to Damage with Bows$", [increased("damage", ["bow"], value=50)]),
    (r"^Poisons you inflict on non-Poisoned Enemies deal " + NUMBER + r"% increased Damage$", [minor()]),
    # Inherent dual wielding speed (10% more attack speed) doubled.
    (r"^Inherent Attack Speed bonus from Dual Wielding is doubled while wielding two Claws$",
     [{"kind": "more", "stat": "attackSpeed", "tags": ["attack"], "value": 10, "subject": "self", "condition": None,
       "requires": ["claw", "dualWield"]}]),
    (r"^\+" + NUMBER + r"% to Off Hand Critical Strike Chance while Dual Wielding$",
     [{"kind": "flat", "stat": "baseCrit", "tags": [], "value": "0.5*#", "subject": "self", "condition": None, "requires": ["dualWield"]}]),
    # Main-hand or off-hand lines reach half the hits of a dual wielder.
    (r"^" + NUMBER + r"% increased Attack Damage with Main Hand while Dual Wielding$",
     [increased("damage", ["attack"], value="0.5*#", requires=["dualWield"])]),
    (r"^" + NUMBER + r"% increased Attack Speed with Off Hand while Dual Wielding$",
     [increased("attackSpeed", ["attack"], value="0.5*#", requires=["dualWield"])]),
    (r"^" + NUMBER + r"% increased Main Hand Attack Damage while wielding two different Weapon Types$",
     [increased("damage", ["attack"], value="0.5*#", condition="other", requires=["dualWield"])]),
    (r"^" + NUMBER + r"% increased Off Hand Attack Speed while wielding two different Weapon Types$",
     [increased("attackSpeed", ["attack"], value="0.5*#", condition="other", requires=["dualWield"])]),
    # Damage taken from mana before life, as the share of the hit it covers (manaBeforeLife, summed by the engine's
    # defence). Every such line read as the Mind over Matter flag, the keystone's full 40%, until 2026-12-04: the rare
    # helmet's "13% ... while Focused" gave any mana build the whole keystone, and so did The Aylardex's 1% per Power
    # Charge. A line about one damage type covers that type's share of the reference hit (the engine's shareOfHit).
    (r"^" + NUMBER + r"% of Damage is taken from Mana before Life$", [flat("manaBeforeLife")]),
    (r"^" + NUMBER + r"% of Damage is taken from Mana before Life while Focused$", [flat("manaBeforeLife", condition="focused")]),
    (r"^" + NUMBER + r"% of Damage is taken from Mana before Life per Power Charge$",
     [flat("manaBeforeLife", condition="perPowerCharge")]),
    (r"^" + NUMBER + r"% of Fire Damage is taken from Mana before Life$", [flat("manaBeforeLife", ["fire"])]),
    (r"^" + NUMBER + r"% of Cold Damage is taken from Mana before Life$", [flat("manaBeforeLife", ["cold"])]),
    (r"^" + NUMBER + r"% of Lightning Damage is taken from Mana before Life$", [flat("manaBeforeLife", ["lightning"])]),
    (r"^" + NUMBER + r"% of Chaos Damage is taken from Mana before Life$", [flat("manaBeforeLife", ["chaos"])]),
    (r"^" + NUMBER + r"% of Physical Damage is taken from Mana before Life$", [flat("manaBeforeLife", ["physical"])]),
    (r"^Chaos Damage is taken from Mana before Life$", [flat("manaBeforeLife", ["chaos"], value=100)]),
    # Keystones that uniques grant but the tree doesn't hold (build_mechanics.py gives a unique a tree keystone's own
    # effects; these two have none to give, so they read as their names until 2026-12-04). Far Shot (Lioneye's Glare,
    # Beltimber Blade, The Fledgling): projectile damage up to 30% more as projectiles travel farther, counted at half,
    # as the other "gain damage as they travel" lines are. Immortal Ambition (Soul Tether, Mahuxotl's Machination):
    # energy shield can't recharge or regenerate; its leech onto energy shield isn't modelled.
    (r"^Far Shot$", [more("damage", ["projectile"], value=15)]),
    (r"^Immortal Ambition$", [flag("noEsRecharge")]),
    # Shaper's Touch: its attribute conversions, counted per the build's own attributes (perAttribute, as "per 16
    # Intelligence" lines are). All three were unread until 2026-12-04, while 86 kept builds wore it.
    (r"^" + NUMBER + r" Accuracy Rating per 2 Intelligence$", [flat("accuracy", condition="perAttribute:int:2")]),
    (r"^" + NUMBER + r" Life per 4 Dexterity$", [flat("life", condition="perAttribute:dex:4")]),
    (r"^" + NUMBER + r" Mana per 4 Strength$", [flat("mana", condition="perAttribute:str:4")]),
    # Unread downsides and plain stats PoB reads and we didn't (reading audit, 2026-12-04):
    # life lost each second is negative flat regeneration; a share of life taken as chaos damage each second burns
    # like Righteous Fire's (selfBurnLife); "Cannot Leech Life" turns the build's life leech off (noLifeLeech in
    # public/buildgen.js); "per Level" lines count at the planner's level 92 character; "Your Maximum Resistances are
    # 78%" moves each maximum from the usual 75%.
    (r"^Lose " + NUMBER + r" Life per second$", [flat("lifeRegenFlat", value="-#")]),
    (r"^" + NUMBER + r"% of Maximum Life taken as Chaos Damage per second$", [flat("selfBurnLife")]),
    (r"^Cannot Leech Life$", [flag("noLifeLeech")]),
    (r"^" + NUMBER + r" Maximum Life per Level$", [flat("life", value="92*#")]),
    (r"^" + NUMBER + r" Maximum Mana per Level$", [flat("mana", value="92*#")]),
    (r"^" + NUMBER + r" Maximum Energy Shield per Level$", [flat("energyShield", value="92*#")]),
    (r"^Your Maximum Resistances are " + NUMBER + r"%$",
     [{"kind": "flat", "stat": "maxResistance", "tags": ["elemental", "chaos"], "value": "#-75", "subject": "self", "condition": None}]),
    # "Spells have a 10% chance to deal Double Damage": on average that share more damage, as "chance to deal Double
    # Damage" lines are read.
    (r"^Spells have a " + NUMBER + r"% chance to deal Double Damage$", [double_damage(["spell"])]),
    (r"^Attacks have a " + NUMBER + r"% chance to deal Double Damage$", [double_damage(["attack"])]),
    # "35% increased maximum Life and reduced Fire Resistance": one number both ways, a pool for a resistance; a reduced
    # resistance is the resistance itself made smaller (ownResistance).
    (r"^" + NUMBER + r"% increased maximum Life and reduced Fire Resistance$",
     [increased("life"), increased("ownResistance", ["fire"], value="-#")]),
    (r"^" + NUMBER + r"% increased maximum Mana and reduced Cold Resistance$",
     [increased("mana"), increased("ownResistance", ["cold"], value="-#")]),
    (r"^" + NUMBER + r"% increased maximum Energy Shield and reduced Lightning Resistance$",
     [increased("energyShield"), increased("ownResistance", ["lightning"], value="-#")]),
    # Unique lines unread until 2026-12-04: a flask's shock on you is more damage taken while it is up; "Cannot gain
    # Energy Shield" is the same as having none; being immune to chill or unaffected by shock is the immunity the
    # flask choice reads (ailmentImmunitiesOf); blind on you isn't modelled.
    (r"^You are Shocked during Effect, causing " + NUMBER + r"% increased Damage taken$", [increased("damageTaken", condition="flask")]),
    (r"^Cannot gain Energy Shield$", [flag("noEnergyShield")]),
    (r"^Immune to Chill$", [flag("chillImmune")]),
    (r"^Unaffected by Shock$", [flag("shockImmune")]),
    (r"^Unaffected by Blind$", [minor()]),
    # Unique lines worn by kept builds and unread until 2026-12-04 (the second part of the audit):
    # Dissolution of the Flesh: damage reserves life instead of taking it, so the unreserved life never falls and
    # nothing that recovers life helps (public/buildgen.js, effectiveHp); the life comes back only after 2 seconds
    # without life damage, which a boss hitting every second rarely allows.
    (r"^Life that would be lost by taking Damage is instead Reserved until you take no Damage to Life for 2 seconds$",
     [flag("lifeLossReserved")]),
    # Midnight Bargain: a rule the build must keep (a problem beside Chaos Inoculation).
    (r"^Cannot be used with Chaos Inoculation$", [flag("notWithChaosInoculation")]),
    # Primordial Might: the generator plans no golems, so "if you Summoned a Golem in the past 8 seconds" never holds
    # (it read as a generic condition, half the time, so 79 kept builds wore the item for 14% increased damage).
    (r"^" + NUMBER + r"% increased Damage if you Summoned a Golem in the past 8 seconds$", [increased("damage", condition="recentGolem")]),
    (r"^Golems Summoned in the past 8 seconds deal|^Golems have " + NUMBER + r"% increased Maximum Life$|^Primordial$", [minor()]),
    # Skin of the Lords' sockets, Sunblast's traps (thrown at once, detonated by the skill), minion defences the
    # generator doesn't measure (Unwilling Embrace), a debuff's area (Fenumus' Shroud), Arn's Anguish's Brutal
    # Charges, Speaker's Wreath's kill rule: nothing the generator measures.
    (r"^Sockets cannot be modified$", [minor()]),
    (r"^Traps from Skills are thrown randomly around targeted location$|^Traps cannot be triggered by Enemies$", [minor()]),
    (r"^Your Minions gain your chance to Suppress Spell Damage$|^Your Minions have no Armour or Maximum Energy Shield$", [minor()]),
    (r"^" + NUMBER + r"% increased Aspect of the Spider Area of Effect$", [minor()]),
    (r"Brutal Charges", [minor()]),
    (r"^Minions' Hits can only Kill Ignited Enemies$", [minor()]),
    # Flat damage added to minions: a minion's own base damage isn't in our sources, so the engine counts minions' added
    # damage as nothing (offenceOf's hit factor is 1 for minions).
    (r"^Minions deal " + NUMBER + r" to " + NUMBER + r" additional (?:Physical|Fire|Cold|Lightning|Chaos) Damage$", [minor()]),
    # Voll's Vision: the builds we plan wear no corrupted items (the gear solver's rares and the uniques as read are
    # clean), so the life always counts. It read as minor until 2026-12-04.
    (r"^" + NUMBER + r"% increased Maximum Life if no Equipped Items are Corrupted$", [increased("life")]),
    # A melee hit is always at close range.
    (r"^" + NUMBER + r"% increased Melee Damage with Hits at Close Range$", [increased("damage", ["melee"])]),
    # Close range: always for melee, now and then for a ranged build (the engine's closeRange).
    (r"^" + NUMBER + r"% more Accuracy Rating at Close Range$", [more("accuracy", condition="closeRange")]),
    (r"^Deal " + NUMBER + r"% more Chaos Damage to enemies which have Energy Shield$", [more("damage", ["chaos"], condition="other")]),
    (r"^Critical Strikes with Daggers Poison the Enemy$",
     [{"kind": "chance", "stat": "poison", "tags": [], "value": 100, "subject": "self", "condition": "onCrit", "requires": ["dagger"]}]),
    # Perfect Crime's drawback reaches triggered spells (Cast on Critical Strike and the like).
    (r"^" + NUMBER + r"% less Damage with Triggered Spells$", [more("damage", ["spell", "triggered"], value="-#")]),
    # Void Sceptre's implicit (2026-12-10).
    (r"^Triggered Spells deal " + NUMBER + r"% increased Spell Damage$", [increased("damage", ["spell", "triggered"])]),
    # A curse on hit from an item (a corrupted implicit, Hrimsorrow): the Path of Building view applies the curse as one
    # of the build's curses (public/pobdps.js, curseOnHitNamesOf); the generator doesn't plan it.
    (r"^Curse Enemies with [A-Z][A-Za-z ]+ on Hit$", [minor()]),
    # Ritual's vestigial lines (2026-12-10). The Covenant's "Gain Maximum Life instead of Maximum Energy Shield from
    # Equipped Armour Items" (esToLife, as The Apostate's) goes on "at 50% of the value" on the next line: the armour
    # pieces' energy shield counts as life at half its value (public/buildgen.js, esToLifeShareOf).
    (r"^at 50% of the value$", [flag("esToLifeAtHalf")]),
    (r"^All Sockets Linked$", [minor()]),
    # Watcher's Eye cores (2026-12-10): Phasing and immunity to Enfeeble change nothing the engine counts; recovery
    # rate of both pools is the recovery rate the engine weighs.
    (r"^You have Phasing$|^Unaffected by Enfeeble$", [minor()]),
    (r"^" + NUMBER + r"% increased Recovery rate of Life and Energy Shield$", [increased("recovery")]),
    (r"^Retaliation Skills have " + NUMBER + r"% increased Speed$", [increased("speed", ["retaliation"])]),
    # Wand Mastery: Arcane Might makes spell damage increases apply to attacks (3.30 patch notes); the engine has no
    # such rule, so it is a flag it doesn't read.
    # Arcane Might "causes Increases and Reductions to Spell Damage to also apply to Attack Damage at that percentage
    # of their value" (the tree's reminder text): the share, for attacks with a wand (public/buildgen.js,
    # spellIncreasesForAttacks). A bare flag nothing used until 2026-12-04.
    (r"^Attacks have " + NUMBER + r"% Arcane Might while wielding a Wand$",
     [{"kind": "flat", "stat": "arcaneMight", "tags": ["attack"], "value": "#", "subject": "self", "condition": None, "requires": ["wand"]}]),
    # Intensity (public/buildgen.js, intensityOf): a spell holds about half its maximum while the build moves; the
    # mastery raises the maximum, Apex Mode keeps it up and Nadir Mode drains it, which feeds Overloaded Intensity
    # (overloadedStacksOf). Players who use Intensify commit to these (a player's report, 2026-12-06); the mastery was
    # minor and the jewels' lines unread until then, and Intensity counted the generic three stacks.
    (r"^Spells which can gain Intensity have \+1 to maximum Intensity$", [flat("maximumIntensity", value=1)]),
    (r"^Spells which have gained Intensity Recently gain 1 Intensity every " + NUMBER + r" Seconds$", [flag("intensityKeptUp")]),
    (r"^Spells which have gained Intensity Recently lose 1 Intensity every " + NUMBER + r" Seconds$", [flag("intensityDrained")]),
    (r"^Skills supported by Unleash have \+1 to maximum number of Seals$", [minor()]),
    (r"^Skills Supported by Unleash have " + NUMBER + r"% increased Seal gain frequency$", [minor()]),
    (r"^Summoned Skeletons have " + NUMBER + r"% of Physical Damage Converted to Chaos Damage$",
     [{"kind": "conversion", "stat": "damage", "tags": ["chaos"], "value": "#", "subject": "minion", "condition": None,
       "from": ["physical"], "skill": "Summon Skeletons"}]),
    (r"^Summoned Skeletons have " + NUMBER + r"% chance to Wither Enemies for 2 seconds on Hit$",
     [dict(wither_more(10), skill="Summon Skeletons")]),

    # Defences.
    (r"^Gain " + NUMBER + r"% of Maximum Life as Extra Armour$", [flat("armour", value=str(TYPICAL_LIFE / 100) + "*#")]),
    (r"^\+1 Armour per 2 Strength$", [flat("armour", value=TYPICAL_MAIN_ATTRIBUTE / 2)]),
    (r"^\+1 Armour per 10 Unreserved Maximum Mana$", [flat("armour", value=50)]),
    (r"^\+" + NUMBER + r" Armour if you've Blocked Recently$", [flat("armour", condition="recentBlock")]),
    (r"^Every Rage also grants 1% increased Armour$", [increased("armour", value=30, condition="rage")]),
    (r"^" + NUMBER + r"% increased Defences while wielding a Staff$", [increased("defences", requires=["staff"])]),
    (r"^Chaos Resistance is doubled$", [{"kind": "resistance", "stat": "resistance", "tags": ["chaos"], "value": 20,
                                         "subject": "self", "condition": None}]),
    (r"^\+" + NUMBER + r"% to all Elemental Resistances and maximum Elemental Resistances while affected by a Non-Vaal Guard Skill$",
     [{"kind": "resistance", "stat": "resistance", "tags": ["elemental"], "value": "#", "subject": "self", "condition": "guard"},
      {"kind": "flat", "stat": "maxResistance", "tags": ["elemental"], "value": "#", "subject": "self", "condition": "guard"}]),
    # Item-local increases on one slot: the share of the build's base that slot holds (body armour about half of armour
    # or evasion, a helmet about a sixth of energy shield, boots and gloves together about a fifth), so 100% on it is
    # about that share more.
    (r"^" + NUMBER + r"% increased Evasion Rating from Equipped Body Armour$", [more("evasion", value="0.4*#")]),
    (r"^" + NUMBER + r"% increased Armour from Equipped Body Armour$", [more("armour", value="0.4*#")]),
    (r"^" + NUMBER + r"% increased Armour and Energy Shield from Equipped Body Armour if Equipped Helmet, Gloves and Boots all have Armour and Energy Shield$",
     # The engine checks the worn helmet, gloves and boots (armourEnergyShieldGear); it was "other", half the time.
     [more("armour", value="0.4*#", condition="armourEnergyShieldGear"),
      more("energyShield", value="0.4*#", condition="armourEnergyShieldGear")]),
    (r"^" + NUMBER + r"% increased Energy Shield from Equipped Helmet$", [more("energyShield", value="0.15*#")]),
    (r"^" + NUMBER + r"% increased Armour from Equipped Boots and Gloves$", [more("armour", value="0.2*#")]),
    (r"^" + NUMBER + r"% increased Energy Shield from Equipped Shield$", [increased("shieldDefences", ["shield"], requires=["shield"])]),
    (r"^" + NUMBER + r"% increased maximum Life, Mana and Global Energy Shield$",
     [increased("life"), increased("mana"), increased("energyShield")]),
    (r"^" + NUMBER + r"% increased maximum Life and Mana if your equipped Staff has a Red and Blue Socket$",
     [increased("life", requires=["staff"]), increased("mana", requires=["staff"])]),
    # 120% of armour against projectile attacks, about a quarter of the hits a build takes.
    (r"^Defend with 120% of Armour against Projectile Attacks$", [more("armour", value=5)]),
    # Every 4 seconds, 1% of armour and evasion over a second: a quarter of that a second on average.
    (r"^Every 4 seconds, Regenerate Life equal to 1% of Armour and Evasion Rating over 1 second$",
     [flat("lifeRegenFlat", value=TYPICAL_ARMOUR_AND_EVASION / 100 / 4)]),
    (r"^Every 4 seconds, Regenerate Energy Shield equal to 1% of Evasion Rating over 1 second$",
     [flat("esRegenFlat", value=TYPICAL_ARMOUR_AND_EVASION / 2 / 100 / 4)]),
    # Recovery Mastery: regeneration stops, and every 4 seconds you recover ten times its rate a second, so 2.5 times
    # the regeneration on average (150% more), in bursts.
    (r"^Life Recovery from Regeneration is not applied$", [minor()]),
    (r"^Every 4 seconds, Recover 1 Life for every 0.1 Life Recovery per second from Regeneration$", [more("lifeRegen", value=150)]),
    (r"^" + NUMBER + r"% of Damage from Hits is taken from your nearest Totem's Life before you$",
     [{"kind": "flat", "stat": "damageTakenLess", "tags": [], "value": "#", "subject": "self", "condition": None, "requires": ["totem"]}]),
    (r"^" + NUMBER + r"% (?:less Damage over Time taken|less Damage Taken from Damage over Time|reduced Damage over Time Taken)", [minor()]),
    # Chance to suppress rolled twice (public/buildgen.js, defenceHit): 50% becomes 75%, a capped 100% stays. It was
    # a flat 15 points until 2026-12-11, which a build at 70% read as 85% instead of 91%.
    (r"^Chance to Suppress Spell Damage is Lucky$", [flag("suppressLucky")]),
    (r"^Auras from your Skills have " + NUMBER + r"% increased Effect on you$", [increased("effect:aurasFromYourSkills")]),
    (r"^Auras from your Skills have " + NUMBER + r"% increased Effect on you for each Herald affecting you", [increased("effect:aurasFromYourSkills", condition="other")]),
    (r"^Aura Skills have 1% more Aura Effect per 2% of maximum Mana they Reserve$",
     # Supreme Ego: an aura reserving a quarter to a half of mana (most Supreme Ego auras do, as the other line makes
     # them dearer) is about 20% stronger.
     [more("effect:aura", ["aura"], value=20)]),
    (r"^" + NUMBER + r"% more Mana Reservation of Aura Skills$", [more("reservation", ["aura"])]),
    (r"^" + NUMBER + r"% increased Life Reservation Efficiency of Skills$", [increased("lifeReservation")]),
    (r"^" + NUMBER + r"% increased Mana Reservation Efficiency of Skills Supported by Spellslinger$", [minor()]),
    (r"^Life Leech from Melee Damage is Instant$", [more("leechRate", value=100, subject="self"), flag("instantMeleeLeech")]),
    (r"^Gain Alchemist's Genius when you use a Flask$", [increased("flaskEffect", value=20)]),

    # Accuracy from attributes.
    (r"^Gain Accuracy Rating equal to your Intelligence$", [flat("accuracy", value=TYPICAL_MAIN_ATTRIBUTE)]),
    (r"^Intelligence is added to Accuracy Rating with Wands$",
     [{"kind": "flat", "stat": "accuracy", "tags": [], "value": TYPICAL_MAIN_ATTRIBUTE, "subject": "self", "condition": None, "requires": ["wand"]}]),
    (r"^Dexterity's Accuracy Bonus instead grants \+3 to Accuracy Rating per Dexterity$", [flat("accuracy", value=TYPICAL_DEXTERITY)]),
    (r"^" + NUMBER + r"% increased Attributes$", [increased("attributes")]),
    (r"^Gain Arcane Surge", [minor()]),
    # One chance for three ailments (a flask's suffix, 2026-12-01): the first ailment named won, so it read as ignite
    # alone.
    (r"^" + NUMBER + r"% chance to Freeze, Shock and Ignite", [chance("freeze"), chance("shock"), chance("ignite")]),
    (r"^You have (?:Onslaught|\[Onslaught\]) if you've", [minor()]),
    (r"^When you Warcry, you and nearby Allies gain (?:Onslaught|\[Onslaught\])", [minor()]),

    # Rules the generator doesn't measure: what enemies can't do to you, ailments removed or avoided, stun and
    # crit details on you, flask charges, minion upkeep, corpses, links, banners and Valour, warcry power and
    # exertion, Fortification details (the engine counts Fortify as a condition), forks, chain range, trap and mine
    # counts and timings, brand attachment, hexproof enemies (bosses aren't), destroyed corpses, stealth, Elusive and
    # Nightblade details, Call of Steel, impale bookkeeping, Hallowing Flame, low and full life thresholds, reflected
    # damage, and skills costing life for part of their mana cost.
    (r"can affect Hexproof Enemies$", [minor()]),
    (r"^Enemies (?:Cannot|cannot) Leech Life From you$", [minor()]),
    (r"^(?:Bleeding|Ignited) enemies cannot inflict (?:Bleeding|Ignite) on you$", [minor()]),
    (r"^Ignited enemies cannot Ignite you$", [minor()]),
    (r"^Unaffected by (?:Shocked|Chilled|Burning) Ground$", [minor()]),
    (r"^Unaffected by Chill while Channelling$", [minor()]),
    (r"^Remove (?:Bleeding|Maim and Hinder|a Curse|Elemental Ailments|all Damaging Ailments|Damaging Ailments|a random (?:Elemental |Non-Elemental )?Ailment)", [minor()]),
    (r"^Removes Ailments when you use a Flask$", [minor()]),
    # Avoiding an ailment on you (2026-12-01): "Chilled" matched the chance to chill enemies, so a flask's "chance to
    # Avoid being Chilled" read as an offensive chill chance; the engine doesn't measure ailments on you.
    (r"^" + NUMBER + r"% chance to Avoid being (?:Chilled|Frozen|Ignited|Shocked|Poisoned|Bleeding|Chilled or Frozen)\b",
     [minor()]),
    (r"^(?:Damaging|Non-Damaging) Ailments Cannot Be inflicted on you while you already have one$", [minor()]),
    (r"^You cannot be (?:Maimed|Hindered|Impaled)$", [minor()]),
    (r"^Bleeding cannot be inflicted on you$", [minor()]),
    (r"^Immune to (?:Bleeding|Poison) if Equipped Helmet has", [minor()]),
    (r"^Your Elemental Resistances cannot be lowered by Curses$", [minor()]),
    (r"^Prevent \+" + NUMBER + r"% of Reflected", [minor()]),
    (r"^Critical Strikes against you do not inherently inflict Elemental Ailments$", [minor()]),
    (r"^Suppressed Spell Damage cannot inflict Elemental Ailments on you$", [minor()]),
    (r"^Hits against you Cannot be Critical Strikes if you've been Stunned Recently$", [minor()]),
    (r"^You take " + NUMBER + r"% reduced Extra Damage from Critical Strikes", [minor()]),
    (r"^Take no Extra Damage from Critical Strikes$", [minor()]),
    (r"^Debuffs on you expire " + NUMBER + r"% faster$", [minor()]),
    (r"^Non-Damaging Ailments have " + NUMBER + r"% reduced Effect on you while you have Arcane Surge$", [minor()]),
    (r"^Lightning Damage of Enemies Hitting you while you're Shocked is Unlucky$", [minor()]),
    (r"^Moving while Bleeding doesn't cause (?:you|Minions) to take extra Damage$", [minor()]),
    (r"^The first \d+ Mana Burn applied to you have no effect$", [minor()]),
    (r"^Modifiers to (?:Chance to Avoid being Shocked|Ignite Duration on you) apply to all Elemental Ailments$", [minor()]),
    (r"^Unaffected by Ignite or Shock if Maximum Life and Maximum Mana are within", [minor()]),
    (r"^When you Kill an Enemy Cursed with a Non-Aura Hex, become Immune to Curses", [minor()]),
    (r"^Curses are inflicted on you instead of Linked targets$", [minor()]),
    (r"^(?:Nearby Enemies|Enemies near your Marked Enemy) (?:cannot gain|are Blind)", [minor()]),
    (r"^(?:Recover|Regenerate) " + NUMBER + r"% of (?:Energy Shield|Life|Mana) over 1 second when", [minor()]),
    (r"^" + NUMBER + r" (?:Life|Mana) gained when you Block$", [minor()]),
    (r"^Recover " + NUMBER + r" Life for each Fortification lost$", [minor()]),
    (r"^" + NUMBER + r"% of Damage taken from Stunning Hits is Recovered as Life$", [minor()]),
    (r"^Every 3 seconds, Consume a Corpse", [minor()]),
    (r"^Life Recoup Effects instead occur over 3 seconds$", [minor()]),
    (r"^Lose " + NUMBER + r"% of Life and Energy Shield when you use a Chaos Skill$", [minor()]),
    (r"^-" + NUMBER + r" Physical Damage taken from Hits", [minor()]),
    (r"^You count as on (?:Low|Full) Life while at", [minor()]),
    (r"^(?:Attack )?Skills Cost Life instead of " + NUMBER + r"% of Mana Cost$", [minor()]),
    (r"^Strength provides no bonus to Maximum Life$", [minor()]),
    (r"^Count as Blocking Attack Damage from the first target Hit with each Shield Attack$", [minor()]),
    (r"^Dual Wielding does not inherently grant chance to Block Attack Damage$",
     [{"kind": "flat", "stat": "block", "tags": [], "value": -15, "subject": "self", "condition": None, "requires": ["dualWield"]}]),
    (r"^Off Hand Accuracy is equal to Main Hand Accuracy while wielding a Sword$", [minor()]),
    (r"^" + NUMBER + r"% reduced Enemy Chance to Block Sword Attacks$", [minor()]),
    (r"^" + NUMBER + r"% more chance to Evade Melee Attacks$", [minor()]),
    (r"^Gain an Endurance Charge when you Stun an Enemy with a Melee Hit$", [minor()]),
    (r"^Gain a Power Charge each second while Channelling a Spell$", [minor()]),
    (r"^Gain \d+ (?:Endurance|Frenzy) Charges when you consume maximum Valour", [minor()]),
    (r"^(?:\+\d+ to maximum Valour|\d+% increased Valour gained|Gain \d+ Valour when you Warcry)", [minor()]),
    (r"^Banners also grant", [minor()]),
    (r"^Enemies near your Banner", [minor()]),
    (r"^(?:[+-]\d+ to maximum Fortification$|Fortifying Hits|Melee Hits Fortify$|Retaliation Skills Fortify|Melee Hits with [\w ,]+ Fortify for)", [minor()]),
    (r"^(?:Warcries (?:cannot Exert|have a minimum of|Debilitate|Exert \d+ additional)|\d+% increased total Power counted by Warcries$|Enemies Taunted by your Warcries are Intimidated$|Gain \d+% increased Armour per \d+ Power for \d+ seconds when you Warcry)", [minor()]),
    (r"^Hallowing Flame you inflict|inflict Hallowing Flame$", [minor()]),
    (r"^(?:Link Skills have " + NUMBER + r"% increased Buff Effect|Link Skills Link to|Link Skills can target|Links take twice|Linked targets share|Enemies in your Link Beams)", [minor()]),
    (r"^Link Skills have " + NUMBER + r"% increased Buff Effect if you have Linked to a target Recently$", [minor()]),
    (r"of your Links ", [minor()]),
    (r"Call of Steel|Impales removed this way|remove all Impales|all Impales on that Enemy|Impale Damage dealt to Enemies Impaled by you", [minor()]),
    (r"^Impales you inflict gain " + NUMBER + r"% increased Effect once 1 second of Duration has expired$", [increased("effect:impale", value="0.6*#")]),
    (r"^Minions have a " + NUMBER + r"% chance to Impale on Hit with Attacks$",
     [{"kind": "chance", "stat": "impale", "tags": [], "value": "#", "subject": "minion", "condition": None}]),
    (r"Fork(?:ing\b| angle| 1 additional)|^Projectiles from Attacks Fork$", [minor()]),
    (r"Chaining range", [minor()]),
    (r"Projectiles that Return|^Returning Projectiles", [minor()]),
    (r"^Strike Skills which target additional Enemies|^Non-Vaal Strike Skills target", [minor()]),
    (r"^Melee Strike Skills deal Splash Damage to surrounding targets$", [minor()]),
    (r"^Final Repeat of Spells has", [minor()]),
    # Traps: more of them out at once (a higher trap limit), as mines' "additional Remote Mines" above.
    (r"^(?:Supported Skills )?(?:can )?have up to " + NUMBER + r" additional Traps? placed at a time$",
     [{"kind": "limit", "stat": "traps", "tags": ["trap"], "value": "#", "subject": "self", "condition": None}]),
    (r"^Mines have " + NUMBER + r"% increased Detonation Speed$", [minor()]),
    (r"^(?:Mines|Traps) cannot be Damaged$", [minor()]),
    (r"^Detonate Mines is Triggered while you are moving$", [minor()]),
    # A trap skill with a cooldown throws one trap per stored use: one more use (the engine counts them, trapsOf).
    (r"^Skills which Throw Traps have \+" + NUMBER + r" Cooldown Uses?$",
     [{"kind": "limit", "stat": "cooldownUses", "tags": ["trap"], "value": "#", "subject": "self", "condition": None}]),
    (r"^Mines Hinder\b", [minor()]),
    (r"^Totems' Action Speed cannot be modified to below Base Value$", [minor()]),
    # "+500 Armour per Summoned Totem" (no "to", which the vocabulary's flat lines need): armour for each of the
    # build's totems (the engine counts them).
    (r"^\+" + NUMBER + r" Armour per Summoned Totem$",
     [{"kind": "flat", "stat": "armour", "tags": [], "value": "#", "subject": "self", "condition": "perTotem"}]),
    # Cadigan's Authority: its own "+(3-5) to maximum number of Summoned Totems" serves several totem skills, but the
    # main skill keeps at most this many (the engine's totemsOf caps the count).
    (r"^You cannot have more than " + NUMBER + r" Summoned Totems of the same type$",
     [{"kind": "limit", "stat": "totemCap", "tags": ["totem"], "value": "#", "subject": "self", "condition": None}]),
    (r"^Totems (?:Taunt|Hinder) Enemies", [minor()]),
    (r"^" + NUMBER + r"% increased Totem Placement range$", [minor()]),
    (r"^" + NUMBER + r"% of Physical Attack Damage dealt by your Totems is Leeched to you as Life$", [minor()]),
    (r"Brand Attachment [Rr]ange|^Brands Attach to a new Enemy", [minor()]),
    (r"^Minions created Recently|^Minions Recover|^Minions Leech|^Raised Zombies have|^Summoned Sentinels have|^Convocation has|^Desecrate and Unearth", [minor()]),
    (r"^Corpses you Spawn have", [minor()]),
    (r"^Increases and Reductions to Minion (?:Damage|Attack Speed) also affect you$", [minor()]),
    (r"^Plague Bearer has|Maximum Virulence", [minor()]),
    (r"^Withered you Inflict expires|^" + NUMBER + r"% chance when you inflict Withered to inflict up to", [minor()]),
    (r"(?:Killed by your Hits|Cursed Enemies you Kill) are destroyed$", [minor()]),
    (r"increased Stealth if|^Skills Supported by Nightblade have|^Elusive also grants|^Elusive on you reduces|^Elusive is removed from you", [minor()]),
    (r"^Enemies Poisoned by you cannot|^Disease Vector|^Enemies Poisoned by you cannot Regenerate", [minor()]),
    (r"^Marked Enemy (?:cannot|has|grants)", [minor()]),
    (r"^Every fourth Retaliation Skill|Retaliation Skill to become Usable|^Retaliation Skills (?:Debilitate|Fortify)|^Gain \d+ Rage on Hit with Retaliation", [minor()]),
    (r"^Warcries grant \d+ Rage|^Nearby Enemies are Intimidated while you have Rage|^Ruthless Hits Intimidate|^Intimidate Enemies for", [minor()]),
    (r"^Enemies you Curse are (?:Unnerved|Hindered)|^Non-Cursed Enemies you inflict|^Refresh Duration of Chill and Shock", [minor()]),
    # Occultist: Malediction (poedb's values, malediction_effects) once a third of the curse's duration has passed,
    # so for two thirds of each curse. It was 3% less damage taken, a guess made before poedb was a source.
    (r"^Enemies Cursed by you have Malediction if 33% of Curse Duration expired$",
     malediction_effects(condition="enemyCursed", share=MALEDICTION_AFTER_A_THIRD_OF_THE_CURSE)),
    (r"^Your Curses have " + NUMBER + r"% increased Effect if 50% of Curse Duration expired$", [increased("effect:curses", value="0.5*#", condition="other")]),
    (r"^(?:All Damage with Maces and Sceptres inflicts Chill|Crush Enemies)", [minor()]),
    (r"^Enemies Become Chilled as they Unfreeze|^(?:Freezes|Ignites|Shocks) you inflict spread to other (?:nearby )?Enemies", [minor()]),
    (r"^Chaos Skills ignore interruption from Stuns|^Hits Stun as though", [minor()]),
    (r"^Life Flasks gain|^Enemies you Kill that are affected by Elemental Ailments grant " + NUMBER + r"% increased Flask Charges$", [minor()]),
    (r"^" + NUMBER + r"% reduced Flask Charges used$", [minor()]),
    (r"^\+" + NUMBER + r"% to Maximum Effect of Shock$", [minor()]),
    # The share of the build's maximum mana increases its shocks gain (public/buildgen.js, elementalAilmentTermsOf);
    # minor until 2026-12-04, when shocks counted nothing by themselves.
    (r"^Increases and reductions to Maximum Mana also apply to Shock Effect at " + NUMBER + r"% of their value$", [flat("manaIncreasesToShock")]),
    (r"^Your Movement Speed is equal to the highest", [minor()]),
    (r"^Blink Arrow and Mirror Arrow have|^" + NUMBER + r"% increased bonuses gained from Equipped Quiver$", [minor()]),
    (r"^You have Phasing if|^Stuns from Critical Strikes have", [minor()]),
    (r"^Recover " + NUMBER + r"% of Mana over 1 second when you use a Guard Skill$", [minor()]),
    (r"^(?:For each corpse within [\d.]+ metres|For each nearby corpse)", [minor()]),
    (r"^When you kill a Poisoned Enemy during any Flask Effect", [minor()]),
    (r"^Barrage|First and Final shots of Barrage", [minor()]),
    (r"^" + NUMBER + r"% chance for Energy Shield Recharge to start when you Link", [minor()]),
    # Other floors ("at least 70% of base value"): kept as minor; only a floor near base cancels Petrified's cost.
    (r"^Your Action Speed is at least " + NUMBER + r"% of base value$", [minor()]),
    (r"^Take 75% less Damage over Time for 5 seconds$", [minor()]),
    (r"^Summon Skitterbots also summons|^Skills Supported by Spell Totem are|Draugurflame", [minor()]),
    (r"^Gain \d+ Fortification on Melee Kill|^Melee Hits which Stun have " + NUMBER + r"% chance to Fortify$", [minor()]),
    (r"^" + NUMBER + r"% increased Buff Effect of your Links", [minor()]),
    # Lines that put an ailment on enemies by themselves, not through the main skill's hits: with Elemental Focus on the
    # main skill ("Supported Skills cannot inflict Elemental Ailments") they are what keeps enemies chilled or shocked
    # (chillSource, shockSource; public/buildgen.js, ailmentFromOtherSource).
    (r"^Nearby Enemies are Chilled$", [flag("chillSource")]),
    (r"^Shocks nearby Enemies during Effect, causing " + NUMBER + r"% increased Damage taken$", [flag("shockSource")]),
    # A way to make Consecrated Ground (consecratedGroundSource) is what Bitter Heresy's Profane Ground needs.
    (r"^You have Consecrated Ground around you while stationary$",
     [flat("lifeRegen", value=2, condition="other"), flag("consecratedGroundSource")]),
    (r"^" + NUMBER + r"% chance to create Consecrated Ground (?:when you Hit|on)", [flag("consecratedGroundSource")]),
    (r"^Creates Consecrated Ground on Use$", [flag("consecratedGroundSource")]),
    # Claw Mastery: life or mana on hit with one hand's claw attacks, half the hits of a claw dual wielder. The general
    # shape read "Gain 25 Life per Enemy Hit" and dropped the rest, so spell builds took it (found 2026-11-23).
    (r"^Gain " + NUMBER + r" Life per Enemy Hit with (?:Main|Off) Hand Claw Attacks$",
     [{"kind": "flat", "stat": "onHitRecovery", "tags": ["attack"], "value": "0.5*#", "subject": "self", "condition": None, "requires": ["claw"]}]),
    (r"^Gain " + NUMBER + r" Mana per Enemy Hit with (?:Main|Off) Hand Claw Attacks$",
     [{"kind": "flat", "stat": "manaOnHit", "tags": ["attack"], "value": "0.5*#", "subject": "self", "condition": None, "requires": ["claw"]}]),
    # A build that takes this keeps about 300% increased armour, a fifth of which speeds its energy shield recharge.
    (r"^Increases and Reductions to Armour also apply to Energy Shield Recharge Rate at 20% of their value$",
     [increased("esRecharge", value=60)]),
    (r"^Stance Skills have \+\d+ seconds to Cooldown$", [minor()]),
    (r"^Maximum Recovery per Energy Shield Leech is Doubled$|^Energy Shield Leech Effects from Attacks are not removed", [minor()]),
    (r"^" + NUMBER + r"% increased Defences while you have at least four Linked targets$", [minor()]),
    (r"^Totems Hinder\b|^Projectiles have " + NUMBER + r"% chance for an additional Projectile when Forking$", [minor()]),
    # Only when the main skill is paid with life (Blood Magic, Lifetap): the engine's skillCostsLife.
    (r"^" + NUMBER + r"% increased Physical Damage with Skills that Cost Life$", [increased("damage", ["physical"], condition="skillCostsLife")]),

    # ---------- unique lines whose plain reading would mislead ----------
    # Pragmatism: +12 socketed levels, then -2 per socketed gem; a six-link nets nothing.
    (r"^-2 to level of Socketed Skill Gems per Socketed Gem$", [{"kind": "level", "stat": "gemLevel", "tags": [], "value": -12,
                                                                 "subject": "self", "condition": None, "socketed": True}]),
    # Ryslatha's Coil: "more maximum" and "less minimum" average out to about the same damage, only swingier.
    (r"^" + NUMBER + r"% (?:more Maximum|less Minimum) Physical Attack Damage$", [minor()]),
    # Volatility: much more maximum, much less minimum damage; on average about a tenth more.
    # Runegraft of Treachery: your auras that reach allies reach enemies too (public/buildgen.js, treacheryPieceOf).
    (r"^Auras from your Skills which affect Allies also affect Enemies$", [flag("aurasAffectEnemies")]),
    # Runegrafts (2026-12-01), each on an allocated mastery in place of its option:
    # the Fortress's attributes loss beside its defences ("reduced Attributes" read like "increased Attributes");
    (r"^" + NUMBER + r"% reduced Attributes$", [increased("attributes", value="-#")]),
    # the Sinistral's off-hand attack speed: dual wielding alternates hands, so half the attacks are faster;
    (r"^" + NUMBER + r"% more Attack speed with Offhand$", [more("attackSpeed", ["attack"], value="0.5*#", condition="dualWield")]),
    # Restitching's recoup of damage from critical strikes: crits are a small share of what hits a build, so 40% of
    # them counts as 5% of all damage taken recouped (our estimate).
    (r"^" + NUMBER + r"% of Damage taken from Critical Strikes Recouped as Life$", [flat("recoup", value=5)]),
    # Cinderswallow Urn: its lines are about enemies you ignite during the flask's effect. "take increased Damage" was
    # read as every enemy taking it all the time, so the Urn paid off without any ignite (2026-12-01); they hold only
    # against ignited enemies, which a skill that can't ignite gets from a second skill (the igniter buff).
    (r"^Enemies Ignited by you during Effect take " + NUMBER + r"% increased Damage$", [enemy_takes("#", condition="enemyIgnited")]),
    (r"^Enemies Ignited by you during Effect have Malediction$", malediction_effects(condition="enemyIgnited")),
    # Doppelgänger Guise (Sane): 10% of life back over a second each time you are hit. Hits come often in a fight, but
    # the life only matters when you aren't full and it doesn't stack with itself; our estimate counts it as 4% of
    # life a second that recovery modifiers don't scale, like Time of Need (2026-12-01).
    (r"^Regenerate 10% Life over one second when Hit$", [flat("lifeRegenFixed", value=4)]),
    # Elemental Focus: the main skill inflicts no shock, chill, freeze or ignite (2026-12-01). Its more damage stays, so
    # without this flag a build counted its own shocks and ignites beside it; now another source must put them on the
    # enemy, and an ignite build can't take it (public/buildgen.js).
    (r"^Supported Skills cannot inflict Elemental Ailments$", [flag("noElementalAilmentsFromSkill", subject="supported")]),
    # Eldritch implicits (Searing Exarch, Eater of Worlds) and other rare gear lines unread until 2026-12-05. The
    # "While a Unique Enemy / Pinnacle Atlas Boss is in your Presence" form is the same line with that condition
    # (mechanics_vocabulary.py, with_presence_condition).
    (r"^" + NUMBER + r"% increased Action Speed$", [increased("speed")]),
    (r"^Inflict (Fire|Cold|Lightning) Exposure on Hit, applying " + NUMBER + r"% to (?:Fire|Cold|Lightning) Resistance$",
     [{"kind": "exposure", "stat": "resistance", "tags": ["#name"], "value": "#2", "subject": "enemy", "condition": None}]),
    (r"^\+" + NUMBER + r"% to Critical Strike Multiplier for Attack Damage$", [flat("critMulti", ["attack"])]),
    (r"^\+" + NUMBER + r"% to Spell Critical Strike Chance$", [flat("baseCrit", ["spell"])]),
    # A named buff's own effect ("Herald of Ash has 20% increased Buff Effect", "Flesh Offering has 15% increased
    # Effect"): that buff's lines scale (public/buildgen.js, buffEffectScale, by name).
    (r"^((?:Herald of \w+|Tempest Shield|Arctic Armour|(?:Bone|Flesh|Spirit) Offering)) has " + NUMBER + r"% increased (?:Buff )?Effect$",
     [{"kind": "increased", "stat": "effect:aura", "tags": [], "value": "#2", "subject": "self", "condition": None, "skill": "#group1"}]),
    # A warcry's own cooldown (exertOf, by name) and the damage of the attacks it exerts.
    (r"^((?:Enduring|General's|Intimidating|Seismic|Ancestral|Infernal|Rallying|Battlemage's) Cry) has " + NUMBER + r"% increased Cooldown Recovery Rate$",
     [{"kind": "increased", "stat": "cooldown", "tags": ["warcry"], "value": "#2", "subject": "self", "condition": None, "skill": "#group1"}]),
    (r"^Attacks Exerted by ((?:Ancestral|Seismic) Cry) deal " + NUMBER + r"% increased Damage$",
     [{"kind": "increased", "stat": "damage", "tags": ["attack"], "value": "#2", "subject": "self", "condition": "exertedBy:#group1"}]),
    # A charge every N seconds: a chance of 100/N each second, as the charge count reads chances (chargesKept).
    (r"^Gain an? (Frenzy|Power|Endurance) Charge every " + NUMBER + r" seconds$",
     [{"kind": "chance", "stat": "#lowerCharge", "tags": [], "value": "#per2", "subject": "self", "condition": "other"}]),
    (r"^You have (Chilling|Shocking|Igniting) Conflux for 3 seconds every 8 seconds$", [more("damage", ["elemental"], value=3.75)]),
    (r"^You have Tailwind if you have dealt a Critical Strike Recently$",
     [scaled_by(increased("speed", value=TAILWIND_ACTION_SPEED, condition="recentCrit"), "tailwind")]),
    (r"^You gain Onslaught for " + NUMBER + r" seconds when Hit$", [increased("speed", value=20, condition="recentlyHit")]),
    (r"^You gain Onslaught for " + NUMBER + r" seconds on Kill$", [increased("speed", value=20, condition="recentKill")]),
    (r"^You have Onslaught during Soul Gain Prevention$", [increased("speed", value=20, condition="soulGainPrevention")]),
    # More rare gear lines (2026-12-05): increased chance to block (it multiplies the block chance, public/buildgen.js
    # hitDefencesOf); a damage increase for each aura (perAura, as the speed line beside it); armour against elemental
    # hits after a block; charges on block (one of three); lines about the gems socketed in the item, which reach the
    # main skill only from a six-link (the gear solver's socketed rule).
    (r"^" + NUMBER + r"% increased Chance to Block$", [increased("blockIncreased")]),
    (r"^" + NUMBER + r"% increased Armour from Equipped Helmet and Gloves$", [increased("slotDefence", ["armour", "helmet", "gloves"])]),
    (r"^" + NUMBER + r"% increased Evasion Rating from Equipped Helmet and Boots$", [increased("slotDefence", ["evasion", "helmet", "boots"])]),
    (r"^" + NUMBER + r"% increased Maximum Energy Shield from Equipped Gloves and Boots$",
     [increased("slotDefence", ["energyShield", "gloves", "boots"])]),
    (r"^" + NUMBER + r"% increased Energy Shield from Equipped Body Armour$", [increased("slotDefence", ["energyShield", "body"])]),
    (r"^Auras from your Skills grant " + NUMBER + r"% increased Damage to you and Allies$", [increased("damage", condition="perAura")]),
    (r"^" + NUMBER + r"% of Armour applies to Fire, Cold and Lightning Damage taken from Hits if you have Blocked Recently$",
     [flat("armourAppliesTo", ["elemental"], condition="recentBlock")]),
    (r"^Gain an Endurance, Frenzy or Power charge when you Block$",
     [dict(chance("enduranceCharge", value=33.33), condition="onBlock"), dict(chance("frenzyCharge", value=33.33), condition="onBlock"),
      dict(chance("powerCharge", value=33.33), condition="onBlock")]),
    (r"^Hits with this Weapon have " + NUMBER + r"% chance to ignore Enemy Physical Damage Reduction$", [dict(chance("ignoreArmour"), tags=["physical"])]),
    (r"^Socketed Skills deal " + NUMBER + r"% more Attack Damage$", [dict(more("damage", ["attack"]), socketed=True)]),
    (r"^Socketed Skills deal " + NUMBER + r"% more Spell Damage$", [dict(more("damage", ["spell"]), socketed=True)]),
    (r"^Socketed (Attack|Spell)s have \+" + NUMBER + r"% to Critical Strike Multiplier$", [dict(flat("critMulti", ["#name"], value="#2"), socketed=True)]),
    (r"^Socketed (Attack|Spell)s have \+" + NUMBER + r"% to Critical Strike Chance$", [dict(flat("baseCrit", ["#name"], value="#2"), socketed=True)]),
    (r"^Socketed Gems deal " + NUMBER + r"% more Damage over Time$", [dict(more("damage", ["dot"]), socketed=True)]),
    (r"^Socketed Gems have " + NUMBER + r"% more Attack and Cast Speed$", [dict(more("speed"), socketed=True)]),
    # Dialla's Malefaction: a gem in a red socket. Which socket a gem sits in isn't planned, so it holds only when a
    # pasted build says so (socketedRed, public/pobdps.js); unread until 2026-12-09.
    (r"^Gems Socketed in Red Sockets have \+" + NUMBER + r" to Level$",
     [{"kind": "level", "stat": "gemLevel", "tags": [], "value": "#", "subject": "self", "condition": "socketedRed",
       "socketed": True}]),
    (r"^Gems Socketed in (?:Green|Blue) Sockets (?:have|gain) .+$", [minor()]),
    (r"^Socketed Gems deal " + NUMBER + r"% more Elemental Damage$", [dict(more("damage", ["elemental"]), socketed=True)]),
    (r"^Socketed Gems have \+" + NUMBER + r"% Critical Strike Chance$", [dict(flat("baseCrit"), socketed=True)]),
    (r"^You are Immune to Ailments while Focused$|^Chill Nearby Enemies when you Block$|^Cast Level 20 Fire Burst on Hit$", [minor()]),
    # Not measured: the area of buffs, ground left where you moved (a boss rarely stands in it), reflected damage (the
    # measured fights reflect none), damage over time taken (the defence measures hits), Focus's own effects, crafting
    # rules, movement debuffs.
    (r"^(?:Infernal Cry|Flesh and Stone) has " + NUMBER + r"% increased Area of Effect$|^Drops \w+ Ground while moving"
     r"|Reflected (?:Physical |Elemental )?Damage|^" + NUMBER + r"% reduced (?:Chaos )?Damage taken (?:from Damage Over Time|over time)$"
     r"|^\+" + NUMBER + r" to maximum Fortification while Focused$|^Recover " + NUMBER + r"% of Mana and Energy Shield when you Focus$"
     r"|^Can have up to 3 Crafted Modifiers$|^(?:Prefixes|Suffixes) Cannot Be Changed$|^\+" + NUMBER + r"% to Quality of Socketed Gems$"
     r"|^Attacks always Maim on Hit$|^Hinder Enemies on Hit with Spells$|^Unaffected by Desecrated Ground$", [minor()]),
    # Uniques many players wear (poe.ninja's builds), lines unread until 2026-12-05:
    # Mageblood: its leftmost magic utility flasks are always up (public/buildgen.js gives that many of the planned
    # flasks full uptime); the roll's middle is three. Its other two lines are the same rule.
    (r"^Leftmost " + NUMBER + r" Magic Utility Flasks constantly apply their Flask Effects to you$", [flat("constantFlasks")]),
    # Foulborn Mageblood's mutation (2026-12-10): the same rule from the other end, its rightmost magic utility flasks
    # (public/buildgen.js counts them from the last planned flask).
    (r"^Rightmost " + NUMBER + r" Magic Utility Flasks constantly apply their Flask Effects to you$",
     [flat("constantFlasksRightmost")]),
    (r"^Magic Utility Flasks cannot be Used$|^Magic Utility Flask Effects cannot be removed$", [minor()]),
    # A tincture's mana burn rate: how fast its stacks build, which our tincture uptime estimate already stands for
    # (public/buildgen.js, TINCTURE_UPTIME).
    (r"^" + NUMBER + r"% (?:increased|reduced) Mana Burn rate$", [minor()]),
    # Svalinn, The Iron Fortress: a lucky chance rolls twice and keeps the better, an unlucky one the worse.
    (r"^Chance to Block is Lucky$", [flag("blockLucky")]),
    (r"^Chance to Block Spell Damage is Unlucky$", [flag("spellBlockUnlucky")]),
    # Aegis Aurora: energy shield back on each block, from the armour (public/buildgen.js, effectiveHp).
    (r"^Recover Energy Shield equal to " + NUMBER + r"% of Armour when you Block$", [flat("energyShieldOnBlockFromArmour")]),
    # Willclash: a Power Charge every second keeps the maximum (a charge source); losing them all on block is left
    # out, as the generator's charges count no losses.
    (r"^Gain a Power Charge every Second if you haven't lost Power Charges Recently$", [flag("powerChargeGenerator")]),
    # Bottled Faith: its consecrated ground's debuff on enemies, while the flask is up (its buff's uptime).
    (r"^Consecrated Ground created during Effect applies " + NUMBER + r"% increased Damage taken to Enemies$", [enemy_takes("#")]),
    (r"^Consecrated Ground created by this Flask has Tripled Radius$", [minor()]),
    # Voidforge, Yoke of Suffering: every elemental type shocks (public/buildgen.js, causesElementalAilment).
    (r"^Your Elemental Damage can Shock$", [flag("elementalDamageCanShock")]),
    # Crown of Eyes: Arcane Might for every attack (spellIncreasesForAttacks).
    (r"^Attacks have " + NUMBER + r"% Arcane Might$",
     [{"kind": "flat", "stat": "arcaneMight", "tags": ["attack"], "value": "#", "subject": "self", "condition": None}]),
    # Paradoxica: its attacks deal double damage (twice the damage, every hit).
    (r"^Attacks with this Weapon deal Double Damage$", [double_damage(["attack"], value=100)]),
    (r"^Attacks with this Weapon deal Double Damage to Chilled Enemies$", [double_damage(["attack"], value=100, condition="enemyChilled")]),
    # The Golden Charlatan: its crits deal no extra damage (the Elemental Overload rule, read as that flag).
    (r"^Critical Strikes with this Weapon do not deal extra Damage$", [flag("noCritDamage")]),
    # Maligaro's Virtuosity: the multiplier is fixed (public/buildgen.js, offenceOf); increases to it do nothing.
    (r"^Your Critical Strike Multiplier is " + NUMBER + r"%$", [flat("critMultiplierFixed")]),
    # The Formless Flame: less of each hit's fire part, a flat amount (hitDefencesOf; the roll's number is negative).
    (r"^" + NUMBER + r" Fire Damage taken from Hits$", [flat("flatDamageTakenFromHits", ["fire"])]),
    # Taste of Hate: fire and lightning taken as cold during the flask (its uptime scales the line).
    (r"^" + NUMBER + r"% of Fire and Lightning Damage from Hits taken as Cold Damage during Effect$",
     [{"kind": "flat", "stat": "damageTakenAs", "tags": ["cold"], "from": ["fire", "lightning"], "value": "#", "subject": "self", "condition": None}]),
    # Aul's Uprising: a boss stands near a build most of the fight ("nearby", as conditionUptime holds it).
    (r"^Hits against Nearby Enemies have " + NUMBER + r"% increased Critical Strike Chance$", [increased("critChance", condition="nearby")]),
    # Yoke of Suffering: increased damage taken per ailment type on the enemy. It makes elemental damage shock, so a
    # build carries that shock and its own ailment or chill: two types (our estimate).
    (r"^Enemies take " + NUMBER + r"% increased Damage for each type of Ailment you have inflicted on them$", [enemy_takes("2*#")]),
    # Lavianga's Spirit: no mana cost while the flask is up (its uptime scales the line).
    (r"^Skills Cost no Mana during Effect$", [more("cost", value=-100)]),
    (r"^Unaffected by Temporal Chains$", [minor()]),
    # Descriptions and rules the generator doesn't measure: class requirements, timeless jewels' conquest (their
    # passives are read by the radius rules), flask recharges, clearing (Headhunter), gem quality, movement, culling.
    (r"^Requires Class|^Passives in radius are Conquered by|^Recharges " + NUMBER + r" Charges when you Consume an Ignited corpse$"
     r"|^When you Kill a Rare monster, you gain its Modifiers|^\+" + NUMBER + r"% to Quality of all Skill Gems$"
     r"|^Your Movement Speed is " + NUMBER + r"% of its base value$|^Bow Attacks have Culling Strike$", [minor()]),
    # Unique downsides unread until 2026-12-04, which made their items look better than they are once worn. Each is
    # read into a flag or stat public/buildgen.js applies (regeneratedLifePerSecond, hitDefencesOf, offenceOf,
    # problemsOf, DAMAGE_TYPES_STOPPED_BY_FLAG, shockFactorOf, chillSlowOf).
    (r"^You cannot Regenerate or Recoup Life$", [flag("noLifeRegen"), flag("noLifeRecoup")]),
    (r"^You have no Life Regeneration$", [flag("noLifeRegen")]),
    (r"^(?:No Chance to Block|Cannot Block)$", [flag("noBlock")]),
    (r"^Cannot Block Attack Damage$", [flag("noAttackBlock")]),
    (r"^Non-Critical Strikes deal " + NUMBER + r"% less Damage$", [flat("nonCritDamageLess")]),
    (r"^Non-Critical Strikes deal no Damage$", [flat("nonCritDamageLess", value=100)]),
    (r"^(?:Spell Skills deal no Damage|Your Spells are disabled)$", [flag("noSpellDamage")]),
    (r"^Deal no Physical or Elemental Damage$", [flag("noPhysical"), flag("noElemental")]),
    (r"^Deal no Cold Damage$", [flag("noCold")]),
    (r"^Deal no Non-Physical Damage$", [flag("onlyPhysical")]),
    (r"^Cannot inflict Ignite$", [flag("cannotIgnite")]),
    (r"^Cannot inflict Shock$", [flag("cannotShock")]),
    (r"^Cannot inflict Freeze or Chill$", [flag("cannotChill")]),
    (r"^Your Hits cannot Penetrate or ignore Elemental Resistances$", [flag("noElementalPenetration")]),
    (r"^You have no Armour or Maximum Energy Shield$", [flag("noArmour"), flag("noEnergyShield")]),
    (r"^" + NUMBER + r"% reduced Elemental Resistances$", [increased("ownResistance", ["elemental"], value="-#")]),
    (r"^Armour also applies to (Lightning|Chaos) Damage taken from Hits$", [flat("armourAppliesTo", ["#name"], value=100)]),
    (r"^Lose " + NUMBER + r"% of Life per second if you have been Hit Recently$", [flat("lifeRegen", value="-#", condition="recentlyHit")]),
    (r"^Lightning Resistance does not affect Lightning Damage taken$", [flag("noLightningResistance")]),
    (r"^Chance to Block is Unlucky$", [flag("blockUnlucky")]),
    # Buff gems that read as nothing until 2026-12-05. Pride: a boss stays in the aura, so its debuff reaches the
    # maximum. Flesh and Stone: each stance's line under its stance (bloodStance, sandStance); the generator offers the
    # gem in either stance and the export sets Path of Building's Stance to match. Until 2026-12-06 it was half of each
    # at once, and Path of Building, left on its default Blood Stance, dropped the less damage taken a build was
    # planned with (a player's report). Each stance counts a fixed 7.5%: the line is strongest
    # on the nearest enemies and fades to nothing at the aura's edge, so a fight averages well under the gem's "up to"
    # 19-20% (a player's estimate, 2026-12-06). Skitterbots: their auras shock
    # and chill the enemy near them (the engine's shock and chill from another source). Temporal Chains: a rare or
    # unique enemy's slower actions are fewer hits a second. Punishment: the enemy is on low life for about the last
    # third of a fight (enemyLowLife, our estimate).
    (r"^Nearby Enemies take at least " + NUMBER + r"% more Physical Damage, raising up to " + NUMBER + r"% as they stay in the Aura",
     [more("damage", ["physical"], value="#2")]),
    (r"^While in Blood Stance, Aura makes Enemies take up to " + NUMBER + r"% more Physical Damage from Hits$",
     [more("damage", ["physical"], value=7.5, condition="bloodStance")]),
    (r"^While in Sand Stance, Buff makes you take up to " + NUMBER + r"% less Damage from Enemies in Aura$",
     [flat("damageTakenLess", value=7.5, condition="sandStance")]),
    (r"^Shocking Skitterbot's Aura Shocks Enemies near it$", [flag("shockSource")]),
    (r"^Chilling Skitterbot's Aura Chills Enemies near it$", [flag("chillSource")]),
    (r"^Nearby Enemies have " + NUMBER + r"% less Action Speed$", [flat("damageTakenLess")]),
    (r"^Cursed Enemies take " + NUMBER + r"% increased Damage while on Low Life$", [enemy_takes("#", condition="enemyLowLife")]),
    # Rathpith Globe: its sacrifice on each spell (public/buildgen.js, lifeSacrificeShareOf) and its lines per 100 of
    # the build's maximum life (perDefence); both were misread until 2026-12-05 (the sacrifice unread, the lines as
    # three stacks).
    (r"^Sacrifice " + NUMBER + r"% of your Life when you Use or Trigger a Spell Skill$", [flat("lifeSacrificedPerSpell")]),
    (r"^" + NUMBER + r"% increased Spell Damage per 100 Player Maximum Life$",
     [{"kind": "perDefence", "stat": "damage", "as": "increased", "defence": "life", "per": 100, "value": "#", "tags": ["spell"],
       "subject": "self", "condition": None}]),
    (r"^" + NUMBER + r"% increased Spell Critical Strike Chance per 100 Player Maximum Life$",
     [{"kind": "perDefence", "stat": "critChance", "as": "increased", "defence": "life", "per": 100, "value": "#", "tags": ["spell"],
       "subject": "self", "condition": None}]),
    (r"^Physical Damage Reduction is zero$", [flag("noPhysicalReduction")]),
    # A weapon whose crit chance is fixed: its attacks' base, as Overwhelm's 8% is written (attackBaseCritOf).
    (r"^This Weapon's Critical Strike Chance is " + NUMBER + r"%$", [flat("baseCritAttacks", ["attack"])]),
    (r"^" + NUMBER + r"% more Damage with Arrow Hits at Close Range$", [more("damage", ["bow"], condition="closeRange")]),
    (r"^Curses have " + NUMBER + r"% reduced effect on Monsters$", [increased("effect:curses", value="-#")]),
    # Rare gear lines unread until 2026-12-04 that the generator doesn't measure: support gem quality (a few percent of
    # a support's own lines), the bench's trigger craft and its cost, Focus's cooldown (focused holds its share),
    # Spectral Spirits, culling strike against bleeding enemies.
    (r"^\+" + NUMBER + r"% to Quality of Socketed Support Gems$", [minor()]),
    (r"^Spells Triggered this way have " + NUMBER + r"% more Cost$|^Trigger a Socketed Spell when you Use a Skill", [minor()]),
    (r"^Focus has " + NUMBER + r"% increased Cooldown Recovery Rate$", [minor()]),
    (r"^Triggers Level " + NUMBER + r" Spectral Spirits when Equipped$|^\+" + NUMBER + r" to maximum number of Spectral Spirits$", [minor()]),
    (r"^Hits with this Weapon have Culling Strike against Bleeding Enemies$", [minor()]),
    # An essence's "chance to gain a Power, Frenzy or Endurance Charge on Kill": one of the three, so a third of the
    # chance for each (read as a chance of nothing until 2026-12-04, when the crafting text split it at the comma).
    (r"^" + NUMBER + r"% chance to gain a Power, Frenzy or Endurance Charge on Kill$",
     [dict(chance("powerCharge", value=one_third), condition="onKill"), dict(chance("frenzyCharge", value=one_third), condition="onKill"),
      dict(chance("enduranceCharge", value=one_third), condition="onKill")]),
    # Bloodline, runegraft and flask lines unread until 2026-12-04:
    # a bloodline that disables utility flasks (public/buildgen.js leaves the build's flasks out);
    (r"^Utility Flasks are Disabled$", [flag("noUtilityFlasks")]),
    # heralds' more buff effect for the mana they reserve (public/buildgen.js, collectPieces, from each herald's
    # reservation after efficiency);
    (r"^Herald Skills have " + NUMBER + r"% more Buff Effect for every 1% of Maximum Mana they Reserve$", [flat("heraldEffectPerReservedMana")]),
    # minions that live: they reach the line's maximum after five seconds and keep it, as the generator's minions do
    # (the extra damage they take isn't measured: minions' defences aren't);
    (r"^Damageable Minions deal " + NUMBER + r"% increased Damage for each second they have been alive, up to a maximum of " + NUMBER + r"%$",
     [increased("damage", value="#2", subject="minion")]),
    (r"^Damageable Minions take " + NUMBER + r"% increased Damage for each second", [minor()]),
    # Onslaught (the tree's reminder text: 20% increased Attack, Cast, and Movement Speed), on a flask that grants it
    # during its effect; Phasing only lets you move through enemies.
    (r"^Onslaught$", [increased("speed", value=20)]),
    (r"^Phasing$", [minor()]),
    # runegrafts: added chaos damage to spells from maximum life; a chain more.
    (r"^Spells deal added Chaos Damage equal to " + NUMBER + r"% of your maximum Life$",
     [{"kind": "perDefence", "stat": "damage", "as": "added", "defence": "life", "per": 100, "value": "#", "tags": ["spell", "chaos"],
       "subject": "self", "condition": None}]),
    (r"^Projectiles Chain an additional time$", [flat("chains", ["projectile"], value=1)]),
    # Skill gem lines unread until 2026-12-04 that change a skill's damage against its own bare version: a penalty to
    # its projectiles, hits that can't be evaded, its own Arcane Might (the Wand mastery's, spellIncreasesForAttacks).
    # A skill's base damage, durations and radii are the gem's own data (not read from its text), and the generator
    # compares a skill's builds with each other, so those lines stay unread.
    (r"^Projectiles deal " + NUMBER + r"% less Damage with Hits and Ailments$", [more("damage", ["projectile"], value="-#")]),
    (r"^Can't be Evaded$", [flag("neverMiss")]),
    (r"^" + NUMBER + r"% Arcane Might$", [{"kind": "flat", "stat": "arcaneMight", "tags": ["attack"], "value": "#", "subject": "self", "condition": None}]),
    # Support lines unread until 2026-12-04 (the support part of the audit):
    # Multistrike and Greater Multistrike: their repeats deal 22%, 44% and 66% more damage (their own lines), so over
    # the skill's uses (the first and its repeats) the average is 22% more for two repeats and 33% for three. Counted on
    # the "Repeat" line, which says how many; the ladder's own lines are that same count.
    (r"^Supported Skills Repeat 2 additional times$", [more("damage", ["attack", "melee"], value=22, subject="supported")]),
    (r"^Supported Skills Repeat 3 additional times$", [more("damage", ["attack", "melee"], value=33, subject="supported")]),
    (r"^(?:First|Second|Third) Repeat of Supported Skills deals " + NUMBER + r"% more Damage$", [minor()]),
    # Spell Echo's repeats: its more cast speed is how the generator counts them; their count is that.
    (r"^Supported Skills Repeat an additional (?:time|2 times)$", [minor()]),
    # Ailments from melee hits (Pulverise-like supports of the 3.25 set): the ailment part of a melee build.
    (r"^Supported Skills deal " + NUMBER + r"% more Damage with Ailments caused by Melee Hits$",
     [more("damage", ["ailment", "melee"], subject="supported")]),
    (r"^Supported Skills deal " + NUMBER + r"% more Damage with Bleeding and Poison caused by Melee Hits$",
     [more("damage", ["bleed", "melee"], subject="supported"), more("damage", ["poison", "melee"], subject="supported")]),
    (r"^Projectiles from Supported Skills Pierce " + NUMBER + r" additional Targets$", [flat("pierce", ["projectile"], subject="supported")]),
    # Nightblade: Elusive on crit as the Assassin's line (ELUSIVE_LESS_TAKEN), and its crit multiplier while Elusive,
    # which a crit build keeps up about as often as it has crit recently.
    (r"^Supported Skills grant Elusive on Critical Strike$",
     [scaled_by(flat("damageTakenLess", value=ELUSIVE_LESS_TAKEN, condition="onCrit"), "elusive")]),
    (r"^Elusive from Supported Skills also grants \+" + NUMBER + r"% to Critical Strike Multiplier for Skills Supported by Nightblade$",
     [flat("critMulti", condition="recentCrit", subject="supported")]),
    (r"^While Channelling a Supported Skill, take " + NUMBER + r"% less Damage from Hits$", [flat("damageTakenLess", condition="channel")]),
    # Fortify from every melee hit: as "Melee Hits have N% chance to Fortify" above.
    (r"^Melee Hits from Supported Skills Fortify$", [flat("damageTakenLess", value=8)]),
    # A support that stops bleeding: a problem for a bleed build (public/buildgen.js, problemsOf).
    (r"^Supported Attacks cannot cause Bleeding$", [flag("noBleedFromSkill", subject="supported")]),
    (r"^Supported Skills Cost nothing$", [more("cost", value=-100, subject="supported")]),
    # The Iron Grip and Iron Will keystones' rule for one skill, read as the keystones are.
    (r"^Strength's Damage bonus applies to Projectile Attack Damage as well for Supported Skills$",
     [increased("damage", ["physical", "projectile", "attack"], value=1, condition="perAttribute:str:5", subject="supported")]),
    (r"^Strength's Damage bonus applies to all Spell Damage as well for Supported Skills$",
     [increased("damage", ["spell"], value=1, condition="perAttribute:str:5", subject="supported")]),
    # Point Blank's rule on one skill: up to 30% more near the start of a projectile's flight, held at close range.
    (r"^Supported Skills' Projectile Attack Hits deal up to 30% more Damage to targets at the start of their movement",
     [more("damage", ["projectile", "attack"], value=30, condition="closeRange", subject="supported")]),
    # Placement, duration and targeting rules of mines, totems, traps and repeats: the generator counts mines and
    # traps by their throws (minesOf, trapsOf), totems as standing (TOTEM_DURATION_SECONDS), and a boss within reach.
    (r"^(?:Mine lasts|Totem lasts) " + NUMBER + r" seconds$|^Supported Skills have a Base Mine Detonation Time|^Skills is Detonated targeting"
     r"|^Supported Skills throw (?:Traps randomly|Mines in an Arc)|^Mines (?:from|using) Supported Skills|^Using Supported Skills is Instant$"
     r"|^Supported Skills always fire at least 1 Projectile$|^Supported Skills Fire Projectiles (?:in a circle|sequentially)$", [minor()]),
    (r"^Supported Skills deal " + NUMBER + r"% more Maximum Attack Damage$", [more("damage", ["attack"], value=10, subject="supported")]),
    (r"^Supported Skills deal " + NUMBER + r"% less Minimum Attack Damage$", [minor()]),
    # Momentum: stacks while standing still and is lost on moving, so it mostly helps channelled or stationary play.
    (r"^Supported Skills have " + NUMBER + r"% increased Attack Speed per Momentum$",
     [{"kind": "increased", "stat": "attackSpeed", "tags": [], "value": 50, "subject": "supported", "condition": "stationary"}]),
    (r"Momentum", [minor()]),
    (r"^Swiftness grants", [minor()]),
    (r"^Deal no Non-Elemental Damage$", [flag("noNonElemental")]),
    # Echoes of Creation and Overexertion: once for each warcry exerting the attack (perExertingWarcry, which the
    # engine works out from the warcries the build plans). A fixed 12% under the generic warcry condition until
    # 2026-12-02.
    (r"^(?:Supported Attacks|Skills) deal " + NUMBER + r"% more Damage for each Warcry Exerting them$",
     [more("damage", ["attack", "melee"], condition="perExertingWarcry")]),
    # Intimidating Cry's exerted attacks: double damage is twice the damage, as 100% more.
    (r"^Exerted Attacks deal Double Damage$", [double_damage(["attack", "exerted"], value=100)]),
    (r"^Socketed Skills deal Double Damage$", [double_damage(value=100, condition="socketedSkill")]),

    # ---------- support gems: what the supported skill gains (subject "supported") ----------
    # Archmage: its added damage grows with unreserved mana. 35% more at 1000 unreserved mana (our estimate), scaled by
    # the build's own unreserved mana (condition "unreservedMana", public/buildgen.js), so auras reserving most of the
    # mana leave it little. The reserved-mana form (Manaforged Arrows' kin) keeps the fixed figure.
    (r"^Supported Skills gain Added (?:Lightning|Cold) Damage equal to " + NUMBER + r"% of Unreserved Maximum Mana$",
     [more("damage", ["spell"], value=35, condition="unreservedMana", subject="supported"), flag("scalesWithMana", subject="supported")]),
    # The reserved-mana form (Frostmage): the same 35% more at 1000 reserved mana, scaled by the build's reserved mana
    # (condition "reservedMana"). A fixed 35% for every spell until 2026-12-05, whatever it reserved: Frostmage sat in
    # 24% of kept builds.
    (r"^Supported Skills gain Added (?:Lightning|Cold) Damage equal to " + NUMBER + r"% of Reserved Maximum Mana$",
     [more("damage", ["spell"], value=35, condition="reservedMana", subject="supported"), flag("scalesWithMana", subject="supported")]),
    # Its cost line: each use costs a share of the unreserved mana on top of the skill's own base cost, which the
    # supports' multipliers then raise; the generator's mana upkeep adds it. It was read as minor until 2026-11-13,
    # so Archmage looked free to cast. Another form of the line (reserved mana) stays minor.
    (r"^Supported Skills gain Base Mana Cost equal to " + NUMBER + r"% of Unreserved Maximum Mana$",
     [flat("costPerUnreservedMana", subject="supported")]),
    (r"^Supported Skills gain Base Mana Cost equal to", [minor()]),
    (r"^\+?" + NUMBER + r"% to Quality of Supported Skill Gems$", [minor()]),
    (r"^Supported Attacks will Trigger a Supported Spell when you Crit an Enemy$", [flag("castOnCrit", subject="supported")]),
    (r"^Supported Melee Attacks will Trigger a Supported Spell on Kill$", [flag("castOnKill", subject="supported")]),
    (r"^(?:Supported Skills )?deal up to " + NUMBER + r"% more Melee Damage to Enemies, based on proximity$",
     [more("damage", ["melee"], value=25, subject="supported")]),
    (r"^Supported Skills grant Combat Rush on Hit$", [more("attackSpeed", ["attack"], value=10, subject="supported")]),
    (r"^Combat Rush (?:lasts|grants)", [minor()]),
    (r"^Minions from Supported Skills take", [minor()]),
    # Congregation: more minions, not more damage per minion. The engine counts a spectre build's spectres
    # (minionCountOf in public/buildgen.js: the gem's maximum and the "+N to maximum" lines, times this, rounded down);
    # a minion skill whose count it doesn't model takes it as that much more damage, as the line read before
    # 2026-11-29 (then at a flat 30%). "(30-38)" is levels 1 to 3, and level 3 is the most an Exceptional gem reaches
    # without corruption (poedb, https://poedb.tw/us/Congregation_Support), so the top value is read.
    (r"^" + NUMBER + r"% more maximum number of Minions from Supported Skills$", [more("minionCount", ["minion"], subject="supported")]),
    (r"^Supported Skills have \+?" + NUMBER + r"% Damage over Time Multiplier for Ailments from Critical Strikes$",
     [flat("dotMulti", ["ailment"], value="#", condition="onCrit", subject="supported")]),
    (r"^Supported Skills will Trigger .+? on (?:Hit|Melee Hit|Killing Blow)$", [more("damage", value=10, subject="supported")]),
    (r"^Supported Skills trigger .+? on Killing Blow$", [more("damage", value=8, subject="supported")]),
    (r"^Supported Attacks Trigger Windburst on Hit", [more("damage", value=6, subject="supported")]),
    (r"^Kill Normal and Magic Rarity Enemies that have " + NUMBER + r"% Life or lower", [more("damage", value=10, subject="supported")]),
    (r"^Supported Skills inflict Decay on Hit", [more("damage", ["chaos"], value=10, subject="supported")]),
    (r"^Killing Blows with Supported Skills Consume corpses", [minor()]),
    (r"^Consuming a Corpse with Supported Skills", [minor()]),
    (r"^Attacks with Supported Skill are Ancestrally Boosted", [minor()]),
    (r"^Ancestral Boost does not apply", [minor()]),
    (r"^Ancestrally Boosted Slams deal " + NUMBER + r"% more Damage", [more("damage", ["slam"], value=30, subject="supported")]),
    (r"^Ancestrally Boosted Slams have", [minor()]),
    (r"^Totems from Supported Skills gain the Avenging Flame$", [more("damage", ["totem", "fire"], value=10, subject="supported")]),
    (r"^Skill and Trigger it when Hit by an Enemy$", [minor()]),
    (r"^Supported Skills can Cast " + NUMBER + r" additional Brands$", [more("damage", ["brand"], value=30, subject="supported")]),
    (r"^Supported Brands Trigger", [minor()]),
    (r"^Minions created by Supported Skills gain Wakened Fury", [more("damage", ["minion"], value=20, subject="supported")]),
    (r"^Wakened Fury grants", [minor()]),
    (r"^Supported Skills Damage and Chill Enemies between you and Linked Targets$", [flag("linkDamage", subject="supported")]),
    (r"^Supported Skills deal " + NUMBER + r" Base (?:Cold|Fire|Physical|Chaos|Lightning) Damage per second$", [minor()]),
    (r"^Damage and Chill Linger", [minor()]),
    (r"^Modifiers to Spell", [minor()]),
    (r"^Supported Auras do not affect you$", [flag("generosity", subject="supported")]),
    (r"^Non-Curse Auras from Supported Skills have " + NUMBER + r"% increased Effect$",
     [{"kind": "increased", "stat": "auraEffect", "tags": ["aura"], "value": "#", "subject": "supported", "condition": None}]),
    (r"^Supported Strike Skills target " + NUMBER + r" additional nearby Enemies$", [more("damage", ["strike"], value=20, subject="supported")]),
    (r"^Extra Targets for Supported Skills", [minor()]),
    (r"^Supported Skills Chain \+?" + NUMBER + r" times$", [flat("chains", ["projectile"], value="#", subject="supported")]),
    (r"^Supported Skills Chain " + NUMBER + r"% more times$", [minor()]),
    (r"^Supported Skills have " + NUMBER + r"% increased Chaining range$", [minor()]),
    (r"^Projectiles from Supported Skills (?:can )?Fork", [more("damage", ["projectile"], value=10, subject="supported")]),
    (r"^Projectiles from Supported Skills have " + NUMBER + r"% chance for an additional", [minor()]),
    (r"^Projectile when Forking$", [minor()]),
    (r"^" + NUMBER + r"% increased magnitude of Hallowing Flame", [minor()]),
    (r"^Supported Skills inflict Hallowing Flame on Melee Hit$", [more("damage", ["melee", "fire"], value=10, subject="supported")]),
    (r"^Supported Skills have " + NUMBER + r"% increased Hex Transfer range$", [minor()]),
    (r"^Hexes from Supported Skills (?:Transfer|have no Duration)", [minor()]),
    (r"^Supported Skills create Cursed Ground", [flag("curseOnGround", subject="supported")]),
    (r"^Enemies on the Cursed Ground", [minor()]),
    (r"^Maximum 1 area", [minor()]),
    (r"^Supported Skills apply supported Curses on Hit$", [flag("curseOnHit", subject="supported")]),
    (r"^Supported Offerings Trigger", [minor()]),
    (r"^Minions from Supported Skills deal " + NUMBER + r" Fire Damage per second to Enemies near them$",
     [more("damage", ["minion", "fire"], value=15, subject="supported")]),
    (r"^Hits from Supported Skills have " + NUMBER + r"% chance to treat Enemy Monster Elemental Resistance values as inverted$",
     [more("damage", ["elemental"], value=15, subject="supported")]),
    (r"^Supported Skills have " + NUMBER + r"% chance to (?:cause Monsters to Flee|Knock Enemies Back)", [minor()]),
    (r"^" + NUMBER + r" Life gained per Enemy Hit with Supported Attacks$", [flat("onHitRecovery", subject="supported")]),
    # Mirage Archer Support: a clone that uses the supported skill with the character's stats (the engine counts it,
    # proxiesOf). Its own lines are read as the clone's ("mirageArcher"), not the character's: it deals less damage
    # and attacks more slowly. It used to be read as 25% more bow damage, our estimate.
    (r"^Maximum " + NUMBER + r" Summoned Mirage Archers?$",
     [{"kind": "limit", "stat": "mirageArchers", "tags": [], "value": "#", "subject": "self", "condition": None}]),
    (r"^When you Hit an Enemy with an Arrow from a Supported Skill, Summon a Mirage Archer", [flag("mirageArcher", subject="supported")]),
    (r"^Mirage Archer uses Supported Skill with " + NUMBER + r"% less Attack Speed$",
     [more("attackSpeed", value="-#", subject="mirageArcher")]),
    (r"^Mirage Archer deals " + NUMBER + r"% less Damage with Supported Skills$", [more("damage", value="-#", subject="mirageArcher")]),
    (r"^Mirage Archer", [minor()]),
    # Mirror Arrow's and Blink Arrow's clone versions: the engine counts only spectres among minions, so the clones'
    # number is read and set aside, as Raise Zombie's is.
    (r"^Maximum of \d+ Clones that fire ", [minor()]),
    (r"^Supported Skills consume all Fortification on use", [more("damage", ["ailment"], value=15, subject="supported")]),
    (r"^Ailments per \d+ Fortification consumed$", [minor()]),
    (r"^Hits froms? Supported Skills cannot kill Enemies$", [flag("cannotKill", subject="supported")]),
    (r"^Projectiles from Supported Skills Return to you$", [more("damage", ["projectile"], value=25, subject="supported")]),
    (r"^Projectiles from Supported Skills (?:deal " + NUMBER + r"% less Damage with Hits and Ailments while Returning|Pierce all Targets while Returning)", [minor()]),
    (r"^Critical Strikes with Supported Skills that inflict Bleeding also inflict Rupture$",
     [more("damage", ["bleed"], value=40, condition="onCrit", subject="supported")]),
    (r"^Targets take " + NUMBER + r"% more Damage from Bleeding per Rupture", [minor()]),
    (r"^Bleeding expires", [minor()]),
    (r"^Every third Attack with Supported Melee Attacks deals a Ruthless Blow$", [minor()]),
    (r"^Ruthless Blows with Supported Skills deal " + NUMBER + r"% more", [more("damage", ["melee"], value=25, subject="supported")]),
    (r"^Supported Spells Sacrifice", [more("damage", ["spell", "chaos"], value=15, subject="supported")]),
    (r"^Supported Skills can only be used with", [flag("weaponLimited", subject="supported")]),
    # Spellblade: added spell damage, a share of the one-handed melee weapon's damage. Read, but not scored (the audit's
    # NOT_SCORED says why).
    (r"^Supported Skills have Added Spell Damage equal to " + NUMBER + r"% of", [flat("spellbladeWeaponShare", ["spell"], subject="supported")]),
    (r"^Damage of Equipped One Handed Melee Weapons$", [minor()]),
    (r"^If two Weapons are Equipped, each contributes", [minor()]),
    (r"^Supported Skills have " + NUMBER + r"% reduced Enemy Stun Threshold$", [minor()]),
    (r"^Supported Skills Cost Life instead of Mana$", [flag("costLife", subject="supported")]),
    # Slavedriver's Hand (2026-12-10): only skills that throw traps pay with life, so its own flag, which the engine
    # checks against the skill's trap tag (flags are kept without their tags).
    (r"^Skills which throw Traps Cost Life instead of Mana$", [flag("trapsCostLife")]),
    (r"^A nearby Minion gains a Soul", [minor()]),
    (r"^Costs with Supported Spells$", [minor()]),
    (r"^Supported Skills have " + NUMBER + r"% increased Warcry Speed$", [minor()]),
    (r"^Using Supported Vaal Skills inflicts Vaal Temptation", [more("damage", ["vaal"], value=30, subject="supported")]),
    (r"^Supported Banners inflict Corrupted Blood", [minor()]),
    (r"^Corrupted Blood inflicted by Supported", [minor()]),
    (r"^Supported Warcries Trigger", [minor()]),
    (r"^Overpowered applies", [minor()]),
    (r"^Supported Skills inflict Overpowered", [minor()]),
    (r"^Enemies have -?" + NUMBER + r"% chance to Block Attack or Spell Damage from Supported Skills$", [minor()]),
]

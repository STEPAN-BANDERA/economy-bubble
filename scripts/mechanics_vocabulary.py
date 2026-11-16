"""Our own reading of Path of Exile stat text: turns a line like "Supported Skills deal 39% more Spell Damage" into
an effect the build generator can reason with:

    {"kind": "more", "stat": "damage", "tags": ["spell"], "value": 39, "subject": "self", "condition": None}

kind       what the line does: increased, more, added, flat, level, conversion, extra, penetration, exposure,
           resistance, chance, grants, trigger, limit, flag, minor
stat       what it changes (damage, castSpeed, critChance, life, block, ...); "minor" lines are understood but
           don't matter for a build's power (light radius, stun on enemies, ...). Item rarity and quantity are read
           (itemRarity, itemQuantity) for the build planner's rarity stage; they aren't part of the power score
tags       the scope: which damage types, skill kinds and weapons the line applies to. An effect only helps a
           build whose own tags include them all.
subject    who gets it: self, minion, totem, enemy (an enemy debuff), supported (a support gem's skill)
condition  None when always on, else a short id (recentKill, lowLife, ...) the engine weighs by how often it holds
requires   tags that must hold for the line to work at all ("while wielding a Staff" -> staff)

The dictionaries below are hand-written from how the game words its stats. The game data only supplies the text;
a line this module can't read is reported, never guessed, so the coverage report shows what to teach it next.
"""
import html
import re

from definitions import DAMAGE_TYPE_LABEL_PATTERN, DAMAGE_TYPES
from mechanics_statements import STATEMENTS

# ---------- reading numbers ----------
NUMBER = r"[+-]?\d+(?:\.\d+)?"
RANGE = r"\(\s*" + NUMBER + r"\s*[-–]\s*" + NUMBER + r"\s*\)"
VALUE = "(?:[+-]?" + RANGE + "|" + NUMBER + ")"


def read_value(text, range_mode):
    """A number or a "(low-high)" range, maybe signed ("-(20-10)"). range_mode "level" takes the last value (gem
    text runs level 1 to 20), "roll" takes the middle (a unique's roll range)."""
    text = text.strip()
    sign = 1
    if text.startswith("-("):
        sign = -1
        text = text[1:]
    elif text.startswith("+("):
        text = text[1:]
    range_match = re.fullmatch(r"\(\s*(" + NUMBER + r")\s*[-–]\s*(" + NUMBER + r")\s*\)", text)
    if range_match is None:
        return sign * float(text)
    low = float(range_match.group(1))
    high = float(range_match.group(2))
    if range_mode == "level":
        return sign * high
    return sign * (low + high) / 2


# Text on items and areas that says nothing about a character's power: understood, and ignored.
MINOR_PATTERNS = [
    r"\bfish", r"^map has\b", r"^area (?:contains|has|is)\b", r"^monster level", r"\(hidden\)", r"\buses remaining\b",
    r"^has \d+ (?:abyssal )?sockets?\b", r"^has \d+ socket", r"\brequirements?\b", r"^cannot be used with forbidden tomes",
    r"\bimplicit modifier magnitudes\b", r"\bcharges per use\b", r"\bcharge recovery\b", r"\bcharacter size\b",
    r"^empowers\b", r"^duplicates\b", r"^found items\b", r"\bnumber of rare monsters\b", r"^monsters\b",
    r"^reflects\b", r"\bdamage taken from attack hits\b", r"\bitems dropped by\b", r"\brarity of\b", r"\bquantity of\b",
    r"\blight radius\b", r"^\d+ ring slot", r"^<", r"\bexperience\b",
    r"\bcorrupted\b", r"\bkills? (?:count|with)\b.*\btowards\b", r"\bstun threshold\b", r"\bstun duration\b",
    r"\bstun recovery\b", r"\bblock recovery\b", r"\bknock(?:s|back| back)\b", r"\bto flee\b", r"\bbeyond\b.*\bportal",
    r"^\+?\d+(?:\.\d+)? to charge$", r"\bmaximum charges\b", r"\bweapon range\b",
    r"^historic$", r"^extra gore$", r"\bdestroyed when applied\b", r"^has no sockets$", r"^passives affected\b",
    r"\bveiled \((?:prefix|suffix)\)$", r"^cannot roll\b", r"^primordial$", r"^no physical damage$", r"^rampage$",
    r"\bmovement penalties\b", r"\bmana flasks? gain\b",
    r"\bcharge duration\b", r"\bmaximum rage\b", r"\bminimum rage\b", r"\bbanner buffs linger\b",
]


def is_minor(line):
    lowered = line.lower()
    for pattern in MINOR_PATTERNS:
        if re.search(pattern, lowered):
            return True
    return False


# ---------- cleaning the wiki's text ----------
def clean_line(text):
    """Drops wiki markup: [[Page|shown words]] -> shown words, [[Page]] -> Page, and any HTML tags. Then the HTML
    entities left in the text are decoded ("&lt;random Keystone&gt;" -> "<random Keystone>", "&nbsp;&bull;" -> " •"):
    only after the tags are gone, so the game's own angle brackets aren't taken for a tag."""
    without_links = re.sub(r"\[\[(?:[^\]|]*\|)?([^\]]*)\]\]", r"\1", text)
    without_tags = re.sub(r"<[^>]+>", "", without_links)
    decoded = html.unescape(without_tags)
    return re.sub(r"\s+", " ", decoded).strip()


# Words a stat never ends on. GGG's tree export wraps a long stat inside its string ("... Arcane Surge on you per\n200
# Mana spent Recently, up to 50%"), and when the second half starts with a capital or a number only the first half's
# last word shows that the line goes on. Read apart, the first half was taken as a whole stat (Arcane Capacitor's
# became effect:arcaneSurgeOnYouPer) and the second half went unread. Every such break in the 3.30.0.4 export ends on
# one of these; a stat that really ends on one doesn't exist there.
DANGLING_LAST_WORDS = {"a", "an", "the", "to", "than", "past", "per", "against", "from", "of", "for", "and", "or",
                       "with", "cast", "energy"}
# "... for each Mine Detonated\nRecently, up to 100%": a second half that starts with these words continues the first.
CONTINUING_FIRST_WORDS = re.compile(r"^Recently\b")


def continues_previous_line(previous, line):
    if line[0].islower():
        return True
    if previous.endswith(","):
        return True
    last_word = previous.rsplit(" ", 1)[-1].lower()
    if last_word in DANGLING_LAST_WORDS:
        return True
    return CONTINUING_FIRST_WORDS.match(line) is not None


def split_lines(text):
    """One stat per line. The wiki and GGG's tree export break long stats over two lines; a line continues the one
    before it when it starts in lower case or the one before stops mid-sentence (continues_previous_line)."""
    if not text:
        return []
    pieces = re.split(r"<br\s*/?>|\n", str(text))
    lines = []
    for piece in pieces:
        line = clean_line(piece)
        if not line:
            continue
        if lines and continues_previous_line(lines[-1], line):
            lines[-1] = lines[-1] + " " + line
            continue
        lines.append(line)
    return lines


# ---------- what a phrase is about: stats (longest phrases first) ----------
STAT_PHRASES = [
    ("critical strike multiplier", "critMulti"),
    ("critical strike chance", "critChance"),
    ("attack and cast speed", "speed"),
    ("attack, cast and movement speed", "speed"),
    ("cast speed", "castSpeed"),
    ("attack speed", "attackSpeed"),
    ("activation frequency", "speed"),
    ("trap throwing speed", "speed"),
    ("mine throwing speed", "speed"),
    ("totem placement speed", "totemPlacement"),
    ("brand attachment range", "minor"),
    ("movement speed", "movementSpeed"),
    ("projectile speed", "projectileSpeed"),
    ("area of effect", "area"),
    ("skill effect duration", "duration"),
    ("damage over time multiplier", "dotMulti"),
    ("damage taken", "damageTaken"),
    ("damage over time", "damage"),
    ("damage", "damage"),
    ("maximum energy shield", "energyShield"),
    # "faster start" shortens the wait before recharge begins; "recharge rate" speeds the recharge itself.
    ("start of energy shield recharge", "esRechargeStart"),
    ("energy shield recharge rate", "esRecharge"),
    ("energy shield recharge", "esRecharge"),
    ("energy shield", "energyShield"),
    ("maximum life", "life"),
    ("maximum mana", "mana"),
    ("life regeneration rate", "lifeRegen"),
    ("mana regeneration rate", "manaRegen"),
    ("armour and evasion rating", "armour"),
    ("evasion rating and armour", "armour"),
    ("armour and evasion", "armour"),
    ("strength and intelligence", "attributes"),
    ("strength and dexterity", "attributes"),
    ("dexterity and intelligence", "attributes"),
    ("armour and energy shield", "armour"),
    ("evasion and energy shield", "evasion"),
    ("evasion rating", "evasion"),
    ("armour", "armour"),
    ("accuracy rating", "accuracy"),
    ("ward", "ward"),
    ("all attributes", "attributes"),
    ("strength", "strength"),
    ("dexterity", "dexterity"),
    ("intelligence", "intelligence"),
    # The names public/buildgen.js scales auras and curses by (addBuffEffectTerm). These were "auraEffect" and
    # "curseEffect", which nothing read, so "20% less Effect of your Curses" (Hex Master) cost nothing.
    ("effect of non-curse auras", "effect:nonCurseAurasFromYourSkills"),
    ("aura effect", "effect:aura"),
    ("effect of auras", "effect:aurasFromYourSkills"),
    ("curse effect", "effect:curses"),
    ("effect of your curses", "effect:curses"),
    ("effect of curses on you", "effect:cursesOnYou"),
    ("effect of curses", "effect:curses"),
    ("effect of shock", "shockEffect"),
    ("effect of chill", "chillEffect"),
    ("shock effect", "shockEffect"),
    ("chill effect", "chillEffect"),
    # How long ailments last on you is a defence ("30% reduced Ignite Duration on you"); it was read as the duration of
    # the ailments you inflict. Listed before "ignite duration" so a tie in length goes to this one.
    ("duration of ailments on you", "ailmentDurationOnYou"),
    # The Fortify mastery's "reduced Duration of Ailments inflicted on you per Fortification" read as the duration of
    # your own ailments until 2026-12-04.
    ("duration of ailments inflicted on you", "ailmentDurationOnYou"),
    ("duration of elemental ailments on you", "ailmentDurationOnYou"),
    ("duration on you", "ailmentDurationOnYou"),
    # How close an enemy must come to set a trap off: not something the generator measures.
    ("trap trigger area of effect", "minor"),
    ("ignite duration", "ailmentDuration"),
    ("bleeding duration", "ailmentDuration"),
    ("poison duration", "ailmentDuration"),
    ("duration of ailments", "ailmentDuration"),
    # Shocks, chills and freezes: "50% increased Duration of Lightning Ailments" read as the skill's own duration
    # until 2026-12-04. The engine's shock and chill hold by the hit rate (shockFactorOf), not by how long each lasts.
    ("duration of lightning ailments", "elementalAilmentDuration"),
    ("duration of cold ailments", "elementalAilmentDuration"),
    ("duration of elemental ailments", "elementalAilmentDuration"),
    ("chill and freeze duration", "elementalAilmentDuration"),
    ("shock duration", "elementalAilmentDuration"),
    ("chill duration", "elementalAilmentDuration"),
    ("freeze duration", "elementalAilmentDuration"),
    ("duration", "duration"),
    ("mana reservation efficiency", "reservation"),
    ("reservation efficiency", "reservation"),
    ("mana reserved", "reservation"),
    ("reservation", "reservation"),
    # Cost efficiency divides a cost (cost x 100 / (100 + efficiency)); "increased cost" multiplies it. Since 3.26 the
    # tree's "reduced Cost" lines are cost efficiency (GGG's patch notes).
    ("mana cost efficiency", "costEfficiency"),
    ("cost efficiency", "costEfficiency"),
    ("mana cost", "cost"),
    ("cost", "cost"),
    # Flask lines say different things: how long, how strong, how often, how much life (they were all "flask").
    ("flask effect duration", "flaskDuration"),
    ("flask charges gained", "flaskCharges"),
    ("effect of flasks", "flaskEffect"),
    ("flask effect", "flaskEffect"),
    ("life recovery from flasks", "flaskRecovery"),
    ("life and mana recovery from flasks", "flaskRecovery"),
    # "Flask Recovery rate" gives the same life back sooner: more life a second from the flask, which is what
    # flaskRecovery measures.
    ("flask recovery rate", "flaskRecovery"),
    # The generator plans no mana flask (mana is paid by regeneration and leech), so these change nothing it measures.
    ("mana recovery from flasks", "minor"),
    ("mana recovery rate", "manaRegen"),
    ("mana regeneration", "manaRegen"),
    # Leech (public/buildgen.js, leechRecoveryRate): how fast leeched life comes back, and the cap on it. Energy shield and
    # mana leech have no rate of their own there.
    ("total recovery per second from life leech", "leechRate"),
    ("total recovery per second from life, mana, or energy shield leech", "leechRate"),
    ("maximum total life recovery per second from leech", "leechCap"),
    ("maximum total life, mana and energy shield recovery per second from leech", "leechCap"),
    ("total recovery per second from energy shield leech", "minor"),
    ("total recovery per second from mana leech", "minor"),
    ("maximum total energy shield recovery per second from leech", "minor"),
    ("maximum total mana recovery per second from leech", "minor"),
    # How long buffs and debuffs last that the generator counts as always up (Fortify, curses) or doesn't plan (taunt,
    # Mirage Archer, impale lasts long enough for the hits it counts).
    ("fortification duration", "minor"),
    ("curse duration", "minor"),
    ("taunt duration", "minor"),
    ("mirage archer duration", "minor"),
    ("impale duration", "minor"),
    ("blind duration", "minor"),
    ("energy shield recovery rate", "esRecharge"),
    # Master Surgeon in 3.30.0.4: "50% less Flask Life Recovery rate" (it was read as all life recovery).
    ("flask life recovery rate", "flaskRecovery"),
    ("life recovery rate", "recovery"),
    ("recovery rate", "recovery"),
    ("stun and block recovery", "minor"),
    ("stun threshold", "minor"),
    ("stun duration", "minor"),
    ("enemy stun threshold", "minor"),
    ("rarity of items", "minor"),
    ("quantity of items", "minor"),
    ("light radius", "minor"),
    ("experience gain", "minor"),
    ("maps found", "minor"),
    ("knockback distance", "minor"),
    ("cooldown recovery rate", "cooldown"),
    ("cooldown recovery speed", "cooldown"),
    ("warcry speed", "minor"),
    ("warcry cooldown", "minor"),
    ("totem life", "totemLife"),
    ("totem duration", "minor"),
    ("projectiles", "projectiles"),
    ("life", "life"),
    ("mana", "mana"),
    ("block", "block"),
    ("rarity", "minor"),
]

# ---------- scope words (longest first): which damage, skills and weapons a phrase is about ----------
TAG_PHRASES = [
    ("damage over time", ["dot"]),
    ("with hits and ailments", []),
    ("hits and ailments", []),
    ("non-chaos", ["nonChaos"]),
    ("elemental", ["elemental"]),
    ("physical", ["physical"]),
    ("fire", ["fire"]),
    ("cold", ["cold"]),
    ("lightning", ["lightning"]),
    ("chaos", ["chaos"]),
    ("spell skills", ["spell"]),
    ("spells", ["spell"]),
    ("spell", ["spell"]),
    ("attack skills", ["attack"]),
    ("attacks", ["attack"]),
    ("attack", ["attack"]),
    ("melee", ["melee"]),
    ("projectile", ["projectile"]),
    ("area skills", ["area"]),
    ("area", ["area"]),
    ("totems", ["totem"]),
    ("totem", ["totem"]),
    # "Trap and Mine Damage", "Trap and Mine Throwing Speed": a build throws traps or mines, never both, so either
    # (read as both, Trap and Mine Damage Support's 49% more reached neither).
    ("traps and mines", ["trap|mine"]),
    ("trap and mine", ["trap|mine"]),
    ("traps or mines", ["trap|mine"]),
    ("trap or mine", ["trap|mine"]),
    ("traps", ["trap"]),
    ("trap", ["trap"]),
    ("mines", ["mine"]),
    ("mine", ["mine"]),
    ("brand skills", ["brand"]),
    ("brands", ["brand"]),
    ("brand", ["brand"]),
    ("minions", ["minion"]),
    ("minion", ["minion"]),
    ("aura skills", ["aura"]),
    ("auras", ["aura"]),
    ("aura", ["aura"]),
    ("curse skills", ["curse"]),
    ("curses", ["curse"]),
    ("hex", ["curse"]),
    ("warcries", ["warcry"]),
    ("warcry", ["warcry"]),
    ("herald skills", ["herald"]),
    ("herald", ["herald"]),
    ("channelling skills", ["channel"]),
    ("channelling", ["channel"]),
    ("slam skills", ["slam"]),
    ("slams", ["slam"]),
    ("strike skills", ["strike"]),
    ("vaal skills", ["vaal"]),
    ("movement skills", ["movement"]),
    ("travel skills", ["movement"]),
    ("guard skills", ["guard"]),
    ("non-vaal", []),
    ("hits", []),
    ("hit", []),
    ("weapons", []),
    ("weapon", []),
    ("enemies", []),
    ("enemy", []),
    ("damaging", []),
    ("effects", []),
    ("effect", []),
    ("rating", []),
    ("rate", []),
    ("in", []),
    ("on", []),
    ("as", []),
    ("are", []),
    ("is", []),
    ("non-curse", []),
    ("melee weapons", ["melee"]),
    ("ranged", ["projectile"]),
    ("arrows", ["bow", "projectile"]),
    ("arrow", ["bow", "projectile"]),
    ("ailments", ["ailment"]),
    ("damage over time skills", ["dot"]),
    ("vaal", ["vaal"]),
    ("golems", ["golem"]),
    ("golem", ["golem"]),
    ("bow", ["bow"]),
    ("bows", ["bow"]),
    ("wands", ["wand"]),
    ("wand", ["wand"]),
    ("staves", ["staff"]),
    ("staff", ["staff"]),
    ("swords", ["sword"]),
    ("sword", ["sword"]),
    ("axes", ["axe"]),
    ("axe", ["axe"]),
    ("maces or sceptres", ["mace"]),
    ("mace or sceptre", ["mace"]),
    ("maces", ["mace"]),
    ("mace", ["mace"]),
    ("sceptres", ["mace"]),
    ("claws", ["claw"]),
    ("claw", ["claw"]),
    ("daggers", ["dagger"]),
    ("dagger", ["dagger"]),
    # "with Claws or Daggers": either weapon will do. The engine reads a tag with "|" as any of its parts; written as
    # two tags it would need both (no build wields a claw that is a dagger), and "or" was left over, so these went unread.
    ("claws or daggers", ["claw|dagger"]),
    ("claw or dagger", ["claw|dagger"]),
    ("axes or swords", ["axe|sword"]),
    ("axe or sword", ["axe|sword"]),
    ("maces, sceptres or staves", ["mace|staff"]),
    ("mace, sceptre or staff", ["mace|staff"]),
    # Skill types from GGG's game files (TYPE_TAGS in scripts/build_mechanics.py gives skills these tags).
    ("retaliation skills", ["retaliation"]),
    ("retaliation", ["retaliation"]),
    ("link skills", ["link"]),
    ("links", ["link"]),
    ("mark skills", ["mark"]),
    ("marks", ["mark"]),
    ("stance skills", ["stance"]),
    # Attacks a warcry exerts: the engine counts these lines at the share of attacks the build's warcries exert
    # (exertOf in public/buildgen.js); without warcries, none.
    ("exerted attacks", ["attack", "exerted"]),
    ("spells cast by totems", ["spell", "totem"]),
    # Curses cast as auras (Blasphemy): no curse the generator plans is one, so no build has the tag.
    ("curse aura skills", ["curseAura"]),
    ("for spell damage", ["spell"]),
    ("skills that throw mines", ["mine"]),
    ("throwing traps", ["trap"]),
    ("freezes", ["freeze"]),
    ("freeze", ["freeze"]),
    ("two handed melee weapons", ["twoHand", "melee"]),
    ("two handed weapons", ["twoHand"]),
    ("two handed weapon", ["twoHand"]),
    ("one handed melee weapons", ["oneHand", "melee"]),
    ("one handed weapons", ["oneHand"]),
    ("one handed weapon", ["oneHand"]),
    ("dual wielding", ["dualWield"]),
    ("shield", ["shield"]),
    ("unarmed", ["unarmed"]),
    ("ignites", ["ignite"]),
    ("ignite", ["ignite"]),
    ("poisons", ["poison"]),
    ("bleeds", ["bleed"]),
    # Burning damage is fire damage over time: ignite and burning skills (Righteous Fire, burning ground) alike.
    # It was read as ignite only, which left burning skills without it (found by scripts/check_against_pob.py).
    ("burning", ["fire", "dot"]),
    ("bleeding", ["bleed"]),
    ("bleed", ["bleed"]),
    ("poison", ["poison"]),
    ("ailments", ["ailment"]),
    ("ailment", ["ailment"]),
    ("global", []),
    ("supported", []),
    # "Ignites you inflict", "Damage with Bleeding you inflict on Maimed Enemies": who inflicts it, which is you.
    ("you inflict", []),
    ("inflicted", []),
    ("inflict", []),
    ("skills", []),
    ("skill", []),
    ("with", []),
    ("your", []),
    ("of", []),
    ("to", []),
    ("and", []),
    ("the", []),
    ("for", []),
    ("from", []),
    ("by", []),
    ("you", []),
    ("all", []),
    ("a", []),
    ("an", []),
    ("increased", []),
    ("added", []),
    ("base", []),
    ("dealt", []),
    ("deal", []),
    ("have", []),
    ("has", []),
    ("total", []),
]

# Weapons in a "while wielding ..." clause: the line only works with that weapon, so the build must use it.
WEAPON_REQUIREMENTS = [
    # Checked in order with startswith, so a pair goes before its first weapon alone ("a claw or dagger" was read as
    # "a claw", leaving dagger builds out). A "|" tag is any of its parts (see TAG_PHRASES).
    ("a claw or dagger", ["claw|dagger"]),
    ("a mace, sceptre or staff", ["mace|staff"]),
    ("a two handed melee weapon", ["twoHand", "melee"]),
    ("a two handed weapon", ["twoHand"]),
    ("a one handed weapon", ["oneHand"]),
    ("a mace or sceptre", ["mace"]),
    ("a staff", ["staff"]),
    ("a bow", ["bow"]),
    ("a wand", ["wand"]),
    ("a sword", ["sword"]),
    ("an axe", ["axe"]),
    ("a claw", ["claw"]),
    ("a dagger", ["dagger"]),
    ("a shield", ["shield"]),
]

# Conditions: phrase fragment -> id. The engine weighs each id by how often it holds for a given build. Order
# matters: "per"/"for each" come first, since "per Frenzy Charge" stacks while "while you have no Frenzy
# Charges" is a state that holds some of the time.
CONDITION_PHRASES = [
    ("masteries allocated", "masteryCount"),
    # Item mods the gear solver now uses (2026-11-27); "other" counted them half the time. Soul Gain Prevention
    # follows a Vaal skill, which the generator doesn't plan; Focus is a short buff on a long cooldown; the eldritch
    # implicits' "in your Presence" ones hold against a boss.
    ("during soul gain prevention", "soulGainPrevention"),
    ("while focused", "focused"),
    ("pinnacle atlas boss is in your presence", "pinnaclePresence"),
    ("unique enemy is in your presence", "rareOrUnique"),
    # Precise Technique: the engine compares the build's accuracy with its life.
    ("accuracy rating is higher than maximum life", "accuracyAboveLife"),
    ("cannot have life leeched", "unleechable"),
    # "per Raised Zombie", "per Summoned Skeleton": how many of your own minions of a kind you have. They read as 3
    # stacks once (Umbral Army gave every attack build 45%). The kind is kept ("perOwnMinion:spectre"), since the
    # engine counts the minions of the main skill (a spectre build's spectres) and no others; a line about any minion
    # ("per Minion from your Non-Vaal Skills", Bonemeld) counts them all. Typed phrases go before the plain ones.
    ("per raised spectre", "perOwnMinion:spectre"),
    ("per raised zombie", "perOwnMinion:zombie"),
    ("per summoned skeleton", "perOwnMinion:skeleton"),
    ("per summoned raging spirit", "perOwnMinion:ragingSpirit"),
    ("per summoned phantasm", "perOwnMinion:phantasm"),
    # Wraithlord: "+1 to maximum number of Raised Spectres per Socketed Ghastly Eye Jewel". The engine counts the
    # Ghastly Eye jewels in the item's own abyssal sockets.
    ("per socketed ghastly eye", "perSocketedGhastlyEye"),
    # Totems are counted by the engine (the main skill's, proxiesOf); they aren't minions.
    ("per summoned totem", "perTotem"),
    ("per summoned", "perOwnMinion"),
    ("per minion", "perOwnMinion"),
    ("per raised", "perOwnMinion"),
    # Endurance Charges are counted by the engine (the build's maximum, when it has a source), not assumed.
    ("per endurance charge", "perEnduranceCharge"),
    ("for each endurance charge", "perEnduranceCharge"),
    # Frenzy and Power Charges likewise (2026-12-02): they read as 3 stacks for every build, with or without a way to
    # gain them, and Masterful Form's added maximum fed nothing (a player's report).
    # Being stunned (Arcane Retaliation's "if you've been Stunned while Casting Recently"): read as "other", half the
    # time, so every spell build took 12.5% more damage from it (a player's report, 2026-12-06). Only a build that
    # gets stunned on purpose has it, and the generator plans none (stunnedRecently in public/buildgen.js).
    ("stunned while casting recently", "stunnedRecently"),
    # Stance skills (Blood and Sand, Flesh and Stone, Lacerate, Bladestorm, Perforate): read as "other", half of each
    # stance at once. A build stands in one stance (public/buildgen.js, stanceOf).
    ("in blood stance", "bloodStance"),
    ("in sand stance", "sandStance"),
    ("been stunned recently", "stunnedRecently"),
    # Intensity: the build's own count (public/buildgen.js, intensityOf), not the generic three stacks.
    ("per intensity", "perIntensity"),
    ("per overloaded intensity", "perOverloadedIntensity"),
    ("per frenzy charge", "perFrenzyCharge"),
    ("for each frenzy charge", "perFrenzyCharge"),
    ("per power charge", "perPowerCharge"),
    ("for each power charge", "perPowerCharge"),
    # Enemies close to you: a boss fight has one, and only melee stands that close (the engine weighs both by the
    # build's reach). These read as 3 stacks and "nearby", so bow builds took the close-range masteries (2026-11-25).
    ("per enemy in close range", "perEnemyInCloseRange"),
    ("at close range", "closeRange"),
    # "against Enemies that are on Full Life": only the first hit on each enemy, not your own full life.
    ("enemies that are on full life", "enemyFullLife"),
    ("enemies on full life", "enemyFullLife"),
    # "with Skills that Cost Life": only when the main skill is paid with life (the engine's mana upkeep knows).
    ("skills that cost life", "skillCostsLife"),
    # "for each different Non-Instant Spell you've Cast Recently": the main skill and whatever else the build casts,
    # about two, not three stacks.
    ("different non-instant spell", "perDifferentSpellRecently"),
    ("per empty socket", "perEmptySocket"),
    # Mines in a detonation sequence: the engine counts them (Blastchain Mine's "5% more Damage for each prior Mine in
    # Detonation Sequence").
    ("for each prior mine in detonation sequence", "perPriorMine"),
    # "+1 to Minimum Power Charges per Grand Spectrum": the Grand Spectrums the build wears, counted by the engine
    # (grandSpectrumCountOf). Read as three stacks until 2026-12-09, and a minimum ignored its condition.
    ("per grand spectrum", "perGrandSpectrum"),
    # Heatshiver: "Gain 1% of Cold Damage as Extra Fire Damage per 1% Chill Effect on Enemy": the chill's effect in
    # percent (the engine's perChillEffect). Read as three stacks until 2026-12-09.
    ("per 1% chill effect on enemy", "perChillEffect"),
    ("for each", "perStack"),
    (" per ", "perStack"),
    ("guard skill", "guard"),
    ("guard buff", "guard"),
    ("dual wielding", "dualWield"),
    ("holding a shield", "shield"),
    # "against Enemies that are (not) on Low Life" (Assassin's Knife in the Back and For the Jugular) is about the enemy,
    # not your own life: read as your low life until 2026-12-09, and the "not" was lost.
    ("enemies that are not on low life", "enemyNotLowLife"),
    ("enemies that are on low life", "enemyLowLife"),
    ("enemies on low life", "enemyLowLife"),
    ("on low life", "lowLife"),
    ("at full life", "fullLife"),
    ("on full life", "fullLife"),
    ("on full energy shield", "fullEnergyShield"),
    ("killed recently", "recentKill"),
    ("killed an enemy recently", "recentKill"),
    ("on kill", "onKill"),
    ("crit recently", "recentCrit"),
    ("dealt a critical strike recently", "recentCrit"),
    # "chance to gain a Power Charge on Non-Critical Strike" (Unstable Infusion, Wind-up) read as on crit until 2026-12-04.
    ("non-critical strike", "nonCrit"),
    # Impales "on Non-Impaled Enemies" (Harpooner, the Impale mastery): only the first of a stack, see enemyNotImpaled.
    ("non-impaled", "enemyNotImpaled"),
    ("critical strike", "onCrit"),
    ("blocked recently", "recentBlock"),
    ("blocked", "recentBlock"),
    ("when you block", "onBlock"),
    ("been hit recently", "recentlyHit"),
    ("when hit", "onHit"),
    ("using a flask", "flask"),
    ("affected by a flask", "flask"),
    # "during Effect of any Mana Flask", "if you've used a Life Flask in the past 10 seconds": a flask the build keeps up.
    ("mana flask", "flask"),
    ("life flask", "flask"),
    ("during flask effect", "flask"),
    ("during any flask effect", "flask"),
    ("frenzy charge", "chargeState"),
    ("power charge", "chargeState"),
    ("endurance charge", "chargeState"),
    ("arcane surge", "arcaneSurge"),
    ("onslaught", "onslaught"),
    ("fortif", "fortify"),
    ("you have a totem", "totem"),
    ("near a totem", "totem"),
    ("you have a spectre", "spectre"),
    ("unencumbered", "unencumbered"),
    ("channelling", "channel"),
    ("cast a spell recently", "recentSpell"),
    ("used a skill recently", "recentSkill"),
    # "if you've used a Retaliation Skill Recently" (Careful Counterattack): held only by a build whose skill is one
    # (retaliationUsed in public/buildgen.js). It read as "other", half the time, for builds with none (2026-12-01).
    ("used a retaliation skill recently", "retaliationUsed"),
    # "Supported Attacks deal 14% more Damage if Exerted" (Overexertion): the share of attacks the build's warcries
    # exert. It read as "other", half the time, until 2026-12-02.
    ("if exerted", "exerted"),
    # "40% increased Attack Damage while Leeching" (Gladiator's Perseverance): held only by a build with life leech
    # (leeching in public/buildgen.js). It read as "other", half the time, until 2026-12-02.
    ("while leeching", "leeching"),
    # "if you've Shattered an Enemy Recently": held as often as the build freezes (shattered in public/buildgen.js). It
    # read as "other", half the time, until 2026-12-03.
    ("shattered an enemy", "shattered"),
    ("rare or unique", "rareOrUnique"),
    ("rare and unique", "rareOrUnique"),
    ("unique enemies", "rareOrUnique"),
    ("chilled", "enemyChilled"),
    ("frozen", "enemyFrozen"),
    ("shocked", "enemyShocked"),
    ("ignited", "enemyIgnited"),
    ("poisoned", "enemyPoisoned"),
    ("bleeding", "enemyBleeding"),
    ("cursed", "enemyCursed"),
    ("hindered", "enemyHindered"),
    ("intimidated", "enemyIntimidated"),
    ("taunted", "enemyTaunted"),
    ("nearby", "nearby"),
]

# Conditions that hold when something has NOT happened ("if you haven't dealt a Critical Strike Recently"): the
# plain phrase table would read them as their opposite. Checked first; a negated clause none of these names is
# "other", never the plain reading.
NEGATION_WORDS = ("haven't", "have not", "hasn't", "has not", "not been", "not dealt", "not blocked", "not killed")
NEGATED_CONDITION_PHRASES = [
    ("critical strike", "noRecentCrit"),
    ("crit", "noRecentCrit"),
    ("been hit", "notRecentlyHit"),
    ("blocked", "noRecentBlock"),
    ("killed", "noRecentKill"),
]


def negated_condition(clause_text):
    """The condition id of a clause that says something hasn't happened; None when the clause isn't negated."""
    lowered = clause_text.lower()
    negated = False
    for words in NEGATION_WORDS:
        if words in lowered:
            negated = True
            break
    if not negated:
        return None
    for words, condition_id in NEGATED_CONDITION_PHRASES:
        if words in lowered:
            return condition_id
    return "other"


# Whole statements that change how a build works rather than adding a number. Keyed by a lower-case phrase the
# line contains; the id is what the engine's conflict and enabler rules look for.
FLAG_PHRASES = [
    ("critical strikes do not deal extra damage", "noCritDamage"),
    ("never deal critical strikes", "neverCrit"),
    ("cannot deal critical strikes", "neverCrit"),
    ("ailments never count as being from critical strikes", "minor"),
    ("maximum life becomes 1", "chaosInoculation"),
    ("immune to chaos damage", "chaosImmune"),
    ("cannot evade enemy attacks", "noEvasion"),
    ("cannot recharge energy shield", "noEsRecharge"),
    ("removes all energy shield", "noEnergyShield"),
    ("ignore attribute requirements", "ignoreAttributes"),
    ("cannot ignite, chill, freeze or shock", "noElementalAilments"),
    ("damage is taken from mana before life", "mindOverMatter"),
    ("of damage is taken from mana before life", "mindOverMatter"),
    ("of damage taken from mana before life", "mindOverMatter"),
    ("your hits can't be evaded", "neverMiss"),
    ("hits can't be evaded", "neverMiss"),
    ("your hits can not be evaded", "neverMiss"),
    ("all damage from hits with this weapon can poison", "poisonEnabler"),
    ("totems cannot be stunned", "minor"),
    ("cannot be stunned", "stunImmune"),
    ("spell skills cannot deal critical strikes", "neverCritSpells"),
    ("auras from your skills do not affect allies", "minor"),
    ("supported auras do not affect you", "minor"),
    ("you can have an additional curse", "extraCurse"),
    ("can apply an additional curse", "extraCurse"),
    # Multiple Totems places two totems at once: fewer placements, not a higher limit (its "+2" line is the limit).
    ("summon two totems instead of one", "extraTotem"),
    ("deal no physical damage", "noPhysical"),
    ("deal no non-fire damage", "onlyFire"),
    ("deal no non-cold damage", "onlyCold"),
    ("deal no non-lightning damage", "onlyLightning"),
    ("deal no elemental damage", "noElemental"),
    ("deal no chaos damage", "noChaos"),
    ("life leech is instant", "instantLeech"),
    ("energy shield recharge is not interrupted", "constantRecharge"),
    ("do not inherit", "minor"),
    ("projectiles pierce all", "pierceAll"),
    # "fire an additional Projectile" is read as the projectiles stat (read_special_shapes).
    ("modifiers to maximum fire resistance also apply", "maxResSync"),
    ("cannot be frozen", "freezeImmune"),
    ("cannot be shocked", "shockImmune"),
    ("cannot be ignited", "igniteImmune"),
    ("cannot be chilled", "chillImmune"),
    ("cannot be poisoned", "poisonImmune"),
    ("cannot be inflicted with bleeding", "bleedImmune"),
]

# "chance to Freeze Enemies which are Chilled", "chance to Ignite Cursed Enemies": the chance holds only against
# enemies in that state. Both read as always on until 2026-12-04 (Fingers of Frost, the Cursed-enemies mastery).
ENEMY_STATES = {
    "cursed": "enemyCursed", "chilled": "enemyChilled", "frozen": "enemyFrozen", "shocked": "enemyShocked",
    "ignited": "enemyIgnited", "poisoned": "enemyPoisoned", "bleeding": "enemyBleeding", "blinded": "enemyBlinded",
    "hindered": "enemyHindered", "intimidated": "enemyIntimidated", "taunted": "enemyTaunted",
}


def enemy_state_condition(object_text):
    """The condition of a chance line's target ("... Cursed Enemies", "... Enemies which are Chilled"), or None."""
    states = "|".join(ENEMY_STATES)
    match = re.search(r"\b(" + states + r") enem", object_text) or re.search(r"\benem\w* (?:which|that|who) are (" + states + r")\b", object_text)
    if match:
        return ENEMY_STATES[match.group(1)]
    return None


# Ailments and charges in "N% chance to X" lines.
CHANCE_OBJECTS = [
    ("ignite", "ignite"),
    ("freeze", "freeze"),
    ("shock", "shock"),
    ("chill", "chill"),
    ("poison", "poison"),
    ("cause bleeding", "bleed"),
    ("inflict bleeding", "bleed"),
    ("bleed", "bleed"),
    ("blind", "blind"),
    ("maim", "maim"),
    ("impale", "impale"),
    ("hinder", "hinder"),
    ("intimidate", "intimidate"),
    ("double damage", "doubleDamage"),
    ("deal double damage", "doubleDamage"),
    ("gain a power charge", "powerCharge"),
    ("gain a frenzy charge", "frenzyCharge"),
    ("gain an endurance charge", "enduranceCharge"),
    ("gain onslaught", "onslaught"),
    ("avoid", "avoid"),
    ("suppress spell damage", "suppress"),
    ("block", "block"),
    ("knock", "minor"),
    ("flee", "minor"),
    ("stun", "minor"),
]


# ---------- the grammar ----------
def limit_kind_of(what):
    """What a "+N to maximum number of ..." line raises: totems, mines and Mirage Archers, which the engine counts as
    proxies, or minions ("Raised Spectres", "Summoned Skeletons")."""
    lowered = what.lower()
    if "totem" in lowered:
        return "totems"
    if "remote mine" in lowered:
        return "mines"
    # Occupying Force's "+2 to maximum number of Summoned Mirage Archers": clones, not minions (it was read as two
    # more minions of any kind).
    if "mirage archer" in lowered:
        return "mirageArchers"
    return "minions"


def phrase_tags(phrase):
    """Scope tags in a phrase, plus the words nothing recognised (to judge how well the phrase was read)."""
    rest = " " + phrase.lower() + " "
    tags = []
    for words, phrase_tag_list in sorted(TAG_PHRASES, key=lambda entry: -len(entry[0])):
        pattern = r"(?<![a-z-])" + re.escape(words) + r"(?![a-z])"
        if re.search(pattern, rest):
            rest = re.sub(pattern, " ", rest)
            for tag in phrase_tag_list:
                if tag not in tags:
                    tags.append(tag)
    leftover = []
    for word in rest.split():
        if re.fullmatch(r"[\W\d]*", word):
            continue
        leftover.append(word)
    return tags, leftover


def phrase_stat(phrase):
    """(stat, phrase without the stat words). The longest stat phrase found wins."""
    lowered = phrase.lower()
    best = None
    for words, stat in STAT_PHRASES:
        position = lowered.find(words)
        if position < 0:
            continue
        if best is None or len(words) > len(best[0]):
            best = (words, stat, position)
    if best is None:
        return None, phrase
    words, stat, position = best
    remaining = phrase[:position] + " " + phrase[position + len(words):]
    if words == "damage over time":
        remaining = remaining + " damage over time"
    # "Trap Throwing Speed" and "Mine Throwing Speed" speed up traps or mines only: the word stays as the line's scope
    # (both read as every skill's speed until 2026-11-27), in its place, so "Trap and Mine Throwing Speed" keeps
    # "trap and mine" together (either, not both).
    if words in ("trap throwing speed", "mine throwing speed"):
        remaining = phrase[:position] + words.split()[0] + " " + phrase[position + len(words):]
    return stat, remaining


def split_subject(line):
    """Who the line is about, and the line without that part."""
    patterns = [
        (r"^Supported Skills (?:have |deal |gain |are |fire |can )?", "supported"),
        (r"^Supported (Spells|Attacks|Skills) ", "supported"),
        (r"^Minions from Supported Skills (?:have |deal |gain )?", "minion"),
        (r"^Minions (?:have |deal |gain |are )?", "minion"),
        (r"^Your Minions (?:have |deal )?", "minion"),
        (r"^Totems (?:have |deal |gain )?", "totem"),
        # What enemies deal is about your defence, what they take or have is about your offence.
        (r"^Nearby Enemies deal ", "enemyDealt"),
        (r"^Enemies [^,]*? deal ", "enemyDealt"),
        (r"^Nearby Enemies (?:have |take )?", "enemy"),
        (r"^Enemies [^,]*? (?:have |take )", "enemy"),
    ]
    for pattern, subject in patterns:
        match = re.match(pattern, line)
        if match:
            remainder = line[match.end():]
            if subject == "supported" and match.groups():
                remainder = match.group(1) + " " + remainder
            return subject, remainder
    if re.search(r"\bwith Supported Skills\b|\bfrom Supported Skills\b|\bby Supported Skills\b", line):
        return "supported", line
    return "self", line


def split_condition(text):
    """Pulls weapon requirements and conditions out of the line. Returns (core text, requires, condition)."""
    requires = []
    lowered = text.lower()
    weapon_clause = re.search(r"\s+while (?:you are )?(?:wielding|holding) (.+?)$", lowered)
    if weapon_clause:
        weapon_words = weapon_clause.group(1)
        for words, tags in WEAPON_REQUIREMENTS:
            if weapon_words.startswith(words):
                requires = list(tags)
                text = text[:weapon_clause.start()]
                lowered = text.lower()
                break
    if re.search(r"\s+while dual wielding$", lowered):
        requires = ["dualWield"]
        text = re.sub(r"\s+while dual wielding$", "", text, flags=re.IGNORECASE)
        lowered = text.lower()
    # "while affected by Hatred" holds exactly when the build runs that aura (or herald): the engine checks the build's
    # auras. "while affected by a Guard Skill" names no skill and goes through the phrase table below.
    affected = re.search(r"\s+while affected by (?!a |an |any |your )([A-Z][\w']*(?: (?:of )?[A-Z][\w']*)*)$", text)
    if affected:
        return text[:affected.start()], requires, "affectedBy:" + affected.group(1)
    # "+15% Chance to Block Attack Damage from Cursed Enemies": a defence against some enemies only.
    from_enemies = re.search(r"\s+from (\w+) Enemies$", text, flags=re.IGNORECASE)
    if from_enemies:
        return text[:from_enemies.start()], requires, condition_of_clause(from_enemies.group(1))
    # "on you" says whose ailment or curse it is ("Ignite Duration on you", "Effect of Curses on you"), not when it
    # holds: it stays in the line for the stat phrases that name it.
    # "Recovery per second" is a rate, not a "per" stack (every leech cap line was read as "per stack"); "per second
    # Channelled" does stack (Focused Channelling).
    clause = re.search(r"\s+(while|if|when|during|against|on(?! you\b)|for each|per(?! second\b(?!\s+(?:channel|you)))|after|to enemies that|for \d+ seconds)\b(.*)$",
                       text, flags=re.IGNORECASE)
    if clause is None:
        return text, requires, None
    clause_text = clause.group(0).lower()
    condition = negated_condition(clause_text)
    if condition is None:
        condition = per_attribute_condition(clause_text)
    if condition is None:
        condition = "other"
        for words, condition_id in CONDITION_PHRASES:
            if words in clause_text:
                condition = condition_id
                break
    if clause.group(1).lower() == "on" and re.match(r"\s+on (hit|kill)", clause_text) is None:
        # "Damage on Kill" style is handled above; "Adds X to Y Damage to Spells and Attacks on ..." is rare.
        pass
    return text[:clause.start()], requires, condition


# Minion kinds a "maximum number of ..." line can name, as the engine's minion counts call them.
MINION_KIND_WORDS = [("spectre", "spectre"), ("zombie", "zombie"), ("skeleton", "skeleton"),
                     ("raging spirit", "ragingSpirit"), ("phantasm", "phantasm")]


def minion_kinds_named(phrase):
    kinds = []
    lowered = phrase.lower()
    for words, kind in MINION_KIND_WORDS:
        if words in lowered:
            kinds.append(kind)
    return kinds


def effect(kind, stat, tags, value, subject, condition, requires):
    return {"kind": kind, "stat": stat, "tags": tags, "value": value, "subject": subject,
            "condition": condition, "requires": requires}


def damage_taken_as(source_words, target_words, value, subject, condition, requires):
    """"50% of Physical Damage taken as Fire Damage": the types taken (tags) and the types they come from (from), for
    the card. The defence index doesn't count these lines yet."""
    target, _ = phrase_tags(target_words)
    source, _ = phrase_tags(source_words)
    found = effect("flat", "damageTakenAs", target, value, subject, condition, requires)
    found["from"] = source
    return found


def immunity_condition(lowered, words):
    """The condition of an immunity line's other words: "Cannot be Chilled while Burning", "Cannot be Shocked while at
    maximum Power Charges" held always until 2026-12-04, so the flask crafting left out the ailment's flask. None when
    the line is the immunity alone ("You cannot be Frozen")."""
    rest = lowered.replace(words, " ", 1).strip(" .")
    rest = re.sub(r"^you\b", "", rest).strip()
    if not rest:
        return None
    return condition_of_clause(rest) or "other"


def read_flag(line, subject):
    lowered = line.lower()
    for words, flag in FLAG_PHRASES:
        if words in lowered:
            if flag == "minor":
                return effect("minor", "minor", [], None, subject, None, [])
            condition = None
            if flag.endswith("Immune"):
                condition = immunity_condition(lowered, words)
            return effect("flag", flag, [], None, subject, condition, [])
    return None


def read_grant_or_trigger(line, subject, range_mode):
    match = re.match(r"^Grants (?:Level (" + VALUE + r") )?(.+?)(?: Skill)?$", line)
    if match and not re.search(r"\b(Life|Mana|Charge|Onslaught|Armour|Evasion)\b", match.group(2)):
        level = read_value(match.group(1), range_mode) if match.group(1) else None
        name = re.sub(r"^Skill:\s*", "", match.group(2))
        return effect("grants", name, [], level, subject, None, [])
    match = re.match(r"^Trigger (?:a Socketed |Level (" + VALUE + r") )?(.+?)(?: when | on | every |$)", line)
    if match:
        name = match.group(2).strip()
        return effect("trigger", name, [], None, subject, None, [])
    return None


def read_numeric(core, subject, condition, requires, range_mode):
    """The patterns with a number in them. Returns an effect, or None when no pattern fits."""
    patterns = [
        (r"^(" + VALUE + r")% (increased|reduced) (.+)$", "increased"),
        (r"^(" + VALUE + r")% (more|less) (.+)$", "more"),
        (r"^(?:deal |have )?(" + VALUE + r")% (more|less) (.+)$", "more"),
    ]
    for pattern, kind in patterns:
        match = re.match(pattern, core, flags=re.IGNORECASE)
        if match is None:
            continue
        value = read_value(match.group(1), range_mode)
        if match.group(2).lower() in ("reduced", "less"):
            value = -value
        stat, remaining = phrase_stat(match.group(3))
        if stat is None:
            return None
        tags, leftover = phrase_tags(remaining)
        found = effect(kind, stat, tags, value, subject, condition, requires)
        found["leftover"] = leftover
        return found

    match = re.match(r"^(?:Adds |have )?(" + VALUE + r") to (" + VALUE + r") (?:added )?(" + DAMAGE_TYPE_LABEL_PATTERN + r") Damage(.*)$",
                     core, flags=re.IGNORECASE)
    if match:
        average = (read_value(match.group(1), range_mode) + read_value(match.group(2), range_mode)) / 2
        tags, leftover = phrase_tags(match.group(3) + " " + match.group(4))
        return effect("added", "damage", tags, average, subject, condition, requires)

    match = re.match(r"^\+?(" + VALUE + r") to Level of (?:all )?(.*?)(?:Skill )?Gems$", core, flags=re.IGNORECASE)
    if match:
        tags, leftover = phrase_tags(match.group(2))
        socketed = "socketed" in match.group(2).lower()
        found = effect("level", "gemLevel", tags, read_value(match.group(1), range_mode), subject, condition, requires)
        if socketed:
            found["socketed"] = True
            leftover = [word for word in leftover if word != "socketed"]
        if leftover:
            # "+5 to Level of all Cyclone Gems": the words nothing recognised name one skill, which alone gains it.
            found["skill"] = " ".join(match.group(2).split()).replace(" Skill", "").strip()
        return found

    match = re.match(r"^\+?(" + VALUE + r")% to (?:all )?maximum (.*?)Resistances?$", core, flags=re.IGNORECASE)
    if match:
        tags, leftover = phrase_tags(match.group(2))
        return effect("flat", "maxResistance", tags, read_value(match.group(1), range_mode), subject, condition, requires)

    # "+5% Elemental Resistances while holding a Shield" says the same without "to" (a few tree nodes).
    match = re.match(r"^\+?(" + VALUE + r")% (?:to )?(?:all )?(.*?)Resistances?$", core, flags=re.IGNORECASE)
    if match:
        tags, leftover = phrase_tags(match.group(2))
        # "-2% to all Resistances" (Bonemeld) names no element: it is every resistance, the elemental ones and chaos.
        # Without tags the line reached no resistance at all (2026-11-29).
        if not match.group(2).strip():
            tags = ["elemental", "chaos"]
        kind = "exposure" if subject == "enemy" else "resistance"
        found = effect(kind, "resistance", tags, read_value(match.group(1), range_mode), subject, condition, requires)
        found["leftover"] = leftover
        return found

    match = re.match(r"^(?:.*? )?Penetrates? (" + VALUE + r")% (?:of )?(?:Enemy )?(.*?)Resistances?$", core, flags=re.IGNORECASE)
    if match:
        tags, leftover = phrase_tags(match.group(2))
        prefix_tags, prefix_leftover = phrase_tags(core.split("Penetrat")[0])
        for tag in prefix_tags:
            if tag not in tags and tag not in DAMAGE_TYPES and tag != "elemental":
                tags.append(tag)
        return effect("penetration", "resistance", tags, read_value(match.group(1), range_mode), subject, condition, requires)

    match = re.match(r"^(" + VALUE + r")% of (.*?)Damage (?:is )?Converted to (.*?)Damage$", core, flags=re.IGNORECASE)
    if match:
        source, _ = phrase_tags(match.group(2))
        target, _ = phrase_tags(match.group(3))
        found = effect("conversion", "damage", target, read_value(match.group(1), range_mode), subject, condition, requires)
        found["from"] = source
        return found

    match = re.match(r"^(?:Gain |Gains? )?(" + VALUE + r")% of (.*?)Damage (?:as Extra|Gained as Extra|as extra) (.*?)Damage$", core, flags=re.IGNORECASE)
    if match:
        source, _ = phrase_tags(match.group(2))
        target, _ = phrase_tags(match.group(3))
        found = effect("extra", "damage", target, read_value(match.group(1), range_mode), subject, condition, requires)
        found["from"] = source
        return found

    match = re.match(r"^(" + VALUE + r")% of (.*?)Damage taken as (.*?)Damage$", core, flags=re.IGNORECASE)
    if match:
        return damage_taken_as(match.group(2), match.group(3), read_value(match.group(1), range_mode), subject, condition, requires)

    match = re.match(r"^\+?(" + VALUE + r")% (?:to )?(?:Global )?(.*?)Critical Strike Multiplier(.*)$", core, flags=re.IGNORECASE)
    if match:
        # "+10% to Melee Critical Strike Multiplier": the words before name the scope, those after it too.
        tags, leftover = phrase_tags(match.group(2) + " " + match.group(3))
        found = effect("flat", "critMulti", tags, read_value(match.group(1), range_mode), subject, condition, requires)
        found["leftover"] = leftover
        return found

    match = re.match(r"^\+?(" + VALUE + r")% to (?:Global )?Critical Strike Chance(.*)$", core, flags=re.IGNORECASE)
    if match:
        tags, leftover = phrase_tags(match.group(2))
        return effect("flat", "baseCrit", tags, read_value(match.group(1), range_mode), subject, condition, requires)

    match = re.match(r"^\+?(" + VALUE + r")% (?:Chance to Block|chance to Block) (Spell )?(?:Attack )?Damage(.*)$", core, flags=re.IGNORECASE)
    if match:
        stat = "spellBlock" if match.group(2) else "block"
        return effect("flat", stat, [], read_value(match.group(1), range_mode), subject, condition, requires)

    match = re.match(r"^\+?(" + VALUE + r")% Chance to Block$", core, flags=re.IGNORECASE)
    if match:
        return effect("flat", "block", [], read_value(match.group(1), range_mode), subject, condition, requires)

    match = re.match(r"^\+?(" + VALUE + r")% chance to Suppress Spell Damage$", core, flags=re.IGNORECASE)
    if match:
        return effect("flat", "suppress", [], read_value(match.group(1), range_mode), subject, condition, requires)

    # "12% Global chance to Blind Enemies on hit": "Global" only says the line isn't local to its item (unread until 2026-12-04).
    match = re.match(r"^\+?(" + VALUE + r")% (?:Global )?chance to (.+)$", core, flags=re.IGNORECASE)
    if match:
        object_text = match.group(2).lower()
        double_damage = re.match(r"^deal (double|triple) damage(.*)$", object_text)
        if double_damage:
            # Double damage on N% of hits is N% more damage on average. The words after it are its scope ("with
            # Attacks"); a line with a scope or a condition used to stay a chance nothing read. "as" tells the engine
            # it is a chance, which it adds up with the others to 100% (public/buildgen.js, offenceOfView); Triple
            # Damage was a chance of nothing until 2026-12-11.
            tags, leftover = phrase_tags(double_damage.group(2))
            found = effect("more", "damage", tags, read_value(match.group(1), range_mode), subject, condition, requires)
            found["as"] = double_damage.group(1) + "Damage"
            found["leftover"] = leftover
            return found
        if condition is None:
            condition = enemy_state_condition(object_text)
        for words, chance_object in CHANCE_OBJECTS:
            if words in object_text:
                if chance_object == "minor":
                    return effect("minor", "minor", [], None, subject, condition, requires)
                return effect("chance", chance_object, [], read_value(match.group(1), range_mode), subject, condition, requires)
        return effect("chance", "other", [], read_value(match.group(1), range_mode), subject, condition, requires)

    match = re.match(r"^\+?(" + VALUE + r") to maximum number of (.+)$", core, flags=re.IGNORECASE)
    if match:
        tags, leftover = phrase_tags(match.group(2))
        what = limit_kind_of(match.group(2))
        if what == "minions":
            # Which minions the limit is for ("Raised Spectres", "Raised Zombies, Skeletons and Spectres"): the engine
            # counts the main skill's minions, so a spectre limit must not raise a zombie build's count.
            for kind in minion_kinds_named(match.group(2)):
                if kind not in tags:
                    tags.append(kind)
        return effect("limit", what, tags, read_value(match.group(1), range_mode), subject, condition, requires)

    match = re.match(r"^\+?(" + VALUE + r") to Maximum (Power|Frenzy|Endurance) Charges?$", core, flags=re.IGNORECASE)
    if match:
        return effect("limit", match.group(2).lower() + "Charges", [], read_value(match.group(1), range_mode), subject, condition, requires)

    match = re.match(r"^(?:Supported Skills )?(?:fire |Skills fire )?\+?(" + VALUE + r") additional Projectiles?$", core, flags=re.IGNORECASE)
    if match:
        return effect("flat", "projectiles", ["projectile"], read_value(match.group(1), range_mode), subject, condition, requires)

    match = re.match(r"^Regenerate (" + VALUE + r")(%)? (?:of )?(Life|Mana|Energy Shield) per second$", core, flags=re.IGNORECASE)
    if match:
        # "Regenerate 2% of Life per second" and "Regenerate 100 Life per second" are different stats: the first
        # grows with the pool, the second is small at endgame.
        stat = {"life": "lifeRegen", "mana": "manaRegen", "energy shield": "esRegen"}[match.group(3).lower()]
        if not match.group(2):
            stat = stat + "Flat"
        return effect("flat", stat, [], read_value(match.group(1), range_mode), subject, condition, requires)

    match = re.match(r"^(" + VALUE + r")% of (.*?)Damage (?:is )?Leeched as (Life|Mana|Energy Shield)$", core, flags=re.IGNORECASE)
    if match:
        # Overkill leech only recovers on a kill: it doesn't keep you alive or casting in a fight.
        if "overkill" in match.group(2).lower():
            return effect("minor", "minor", [], None, subject, condition, requires)
        if match.group(3).lower() == "mana":
            # Mana leech pays for skills. Its scope matters: "Physical Attack Damage" leeches nothing for a spell or
            # for an attack that deals no physical damage, so the damage type and attack/spell words are kept as tags.
            tags, leftover = phrase_tags(match.group(2))
            found = effect("flat", "manaLeech", tags, read_value(match.group(1), range_mode), subject, condition, requires)
            if leftover:
                found["leftover"] = leftover
            return found
        # Life leech has the same scope: "Physical Attack Damage Leeched as Life" keeps nothing alive on a spell
        # (read without it, a weapon's attack leech counted for every caster).
        tags, leftover = phrase_tags(match.group(2))
        found = effect("flat", "leech", tags, read_value(match.group(1), range_mode), subject, condition, requires)
        if leftover:
            found["leftover"] = leftover
        return found

    # Mana gained per hit or per kill, which pays for skills as they are used.
    match = re.match(r"^(?:Gain|\+)?\s*(" + VALUE + r") Mana (?:per Enemy Hit|gained for each Enemy hit|gained on Hit)( with Attacks| with Spells| by your Attacks| by your Spells)?$", core, flags=re.IGNORECASE)
    if match:
        scope = (match.group(2) or "").lower()
        tags = ["attack"] if "attack" in scope else ["spell"] if "spell" in scope else []
        return effect("flat", "manaOnHit", tags, read_value(match.group(1), range_mode), subject, condition, requires)
    match = re.match(r"^(?:Gain|\+)?\s*(" + VALUE + r") Mana (?:per Enemy Killed|gained on Kill|on Kill)$", core, flags=re.IGNORECASE)
    if match:
        return effect("flat", "manaOnKill", [], read_value(match.group(1), range_mode), subject, condition, requires)
    match = re.match(r"^Recover (" + VALUE + r")% of (?:maximum )?Mana (?:on Kill|when you Kill an Enemy)$", core, flags=re.IGNORECASE)
    if match:
        return effect("flat", "manaOnKillPercent", [], read_value(match.group(1), range_mode), subject, condition, requires)

    match = re.match(r"^\+?(" + VALUE + r") to (.+)$", core, flags=re.IGNORECASE)
    if match:
        stat, remaining = phrase_stat(match.group(2))
        if stat is None:
            return None
        tags, leftover = phrase_tags(remaining)
        found = effect("flat", stat, tags, read_value(match.group(1), range_mode), subject, condition, requires)
        found["leftover"] = leftover
        return found

    match = re.match(r"^(?:Recover|Gain) (" + VALUE + r")(%)? (?:of )?(?:your )?(?:maximum )?(Life|Mana|Energy Shield)(?: per| on| when)(.*)$", core, flags=re.IGNORECASE)
    if match:
        if match.group(3).lower() == "mana":
            # Mana regained this way pays for skills; it was once read as life recovery (2026-11-13).
            if "kill" in match.group(4).lower():
                stat = "manaOnKillPercent" if match.group(2) else "manaOnKill"
                return effect("flat", stat, [], read_value(match.group(1), range_mode), subject, condition, requires)
            return effect("minor", "minor", [], None, subject, condition, requires)
        # "Recover 4% of Life when you Block": a share of the pool for each block, which the defence counts at the
        # build's block chance (read as a rate nothing used until 2026-11-27).
        if match.group(2) and "block" in match.group(4).lower():
            stat = "lifeOnBlock" if match.group(3).lower() == "life" else "energyShieldOnBlock"
            return effect("flat", stat, [], read_value(match.group(1), range_mode), subject, None, requires)
        return effect("flat", "recovery", [], read_value(match.group(1), range_mode), subject, condition, requires)

    return None


# Buffs whose own effects ascendancies and items extend: "Arcane Surge also grants 20% more Spell Damage".
BUFF_NAMES = ["Arcane Surge", "Onslaught", "Tailwind", "Elusive", "Fortification", "Fortify", "Rage", "Unholy Might",
              "Phasing", "Adrenaline", "Gale Force", "Valour", "Combat Rush", "Feeding Frenzy", "Infusion",
              "Resolute Technique", "Bulwark", "Divine Guidance", "Convergence", "Elemental Overload"]


def camel_case(words):
    parts = re.findall(r"[A-Za-z]+", words)
    if not parts:
        return "other"
    text = parts[0].lower()
    for part in parts[1:]:
        text += part[:1].upper() + part[1:].lower()
    return text


def read_leading_clause(line, range_mode):
    """Lines that start with their condition: "If you've Cast a Spell Recently, ...", "Every 4 seconds, ...",
    "While Channelling, ..." and buff riders such as "Arcane Surge also grants ..."."""
    match = re.match(r"^(If|While|When|During|Every \d+(?:\.\d+)? seconds?)(.*?), (.+)$", line)
    if match:
        inner = read_line(match.group(3), range_mode)
        if inner.get("understood"):
            clause = (match.group(1) + match.group(2)).lower()
            condition = "periodic" if clause.startswith("every") else "other"
            for words, condition_id in CONDITION_PHRASES:
                if words in clause:
                    condition = condition_id
                    break
            inner["condition"] = condition
            return inner
    for buff in BUFF_NAMES:
        match = re.match(r"^" + re.escape(buff) + r" (?:also )?grants (?:you )?(.+?)(?: to you)?$", line)
        if match:
            inner = read_line(match.group(1), range_mode)
            if inner.get("understood"):
                inner["condition"] = camel_case(buff)
                return inner
    return None


# "per 16 Intelligence", "per 10 Strength": the line counts once for each so much of the attribute the build has
# (the engine knows its attributes); read as three stacks until 2026-11-27, which no attribute stacker gets near.
PER_ATTRIBUTE = re.compile(r"\bper (\d+) (strength|dexterity|intelligence)\b")
ATTRIBUTE_SHORT = {"strength": "str", "dexterity": "dex", "intelligence": "int"}


def per_attribute_condition(clause_text):
    match = PER_ATTRIBUTE.search(clause_text.lower())
    if match is None:
        return None
    return f"perAttribute:{ATTRIBUTE_SHORT[match.group(2)]}:{match.group(1)}"


def condition_of_clause(clause):
    """The condition id of a trailing clause ("while affected by a Guard Skill", "per Endurance Charge"); None
    when there is no clause."""
    clause = (clause or "").strip().lower()
    if not clause:
        return None
    negated = negated_condition(clause)
    if negated is not None:
        return negated
    per_attribute = per_attribute_condition(clause)
    if per_attribute is not None:
        return per_attribute
    padded = " " + clause + " "
    for words, condition_id in CONDITION_PHRASES:
        if words in padded:
            return condition_id
    return "other"


def is_area_of_effect(what):
    """"12% increased Area of Effect" is the area stat, not the effect of a buff called "Area of": the effect shape
    below read it as effect:areaOf, which nothing uses, on 33 tree nodes until 2026-11-23. "Trap Trigger Area of
    Effect" is how close an enemy must come to set a trap off, which the generator doesn't measure."""
    return re.search(r"\barea of$", what.strip(), flags=re.IGNORECASE) is not None


# Clauses after the buff or ailment an "increased Effect of ..." line names. Read into the name they made stats nobody
# uses ("effect:shocksYouInflictOnCursedEnemies", "effect:cursesOnYouDuringEffectOfAnyManaFlask"); split off, they are
# the effect's condition or requirement, and the name is the plain buff or ailment.
EFFECT_TARGET_CLAUSE = re.compile(r"\s+(?:you inflict|inflicted|on you|during|with|while)\b.*$", re.IGNORECASE)
WITH_WEAPON_CLAUSE = re.compile(r"\bwith (two handed weapons|one handed weapons|bows?|wands?|staves|staff|swords?|axes?|"
                                r"maces? or sceptres?|claws?|daggers?)\b", re.IGNORECASE)


# Effect names the lines spell differently from the engine's stat: "Effect of Impales you inflict" is effect:impale,
# which public/buildgen.js reads (impaleFactorOf); as effect:impales it changed nothing until 2026-12-04.
EFFECT_NAME_ALIASES = {"impales": "impale", "elusiveFromThisSkill": "elusive", "elusiveFromSupportedSkills": "elusive",
                       "marksFromSupportedSkills": "marks", "nonDamagingAilmentsOnEnemies": "nonDamagingAilments"}


def split_effect_target(what):
    """(the buff or ailment named, whether the line is about it on you, its condition, its requirements)."""
    clause_match = EFFECT_TARGET_CLAUSE.search(what)
    if clause_match is None:
        return what, False, None, []
    name = what[:clause_match.start()]
    clause = clause_match.group(0)
    on_you = re.search(r"\bon you\b", clause, flags=re.IGNORECASE) is not None
    requires = []
    weapon = WITH_WEAPON_CLAUSE.search(clause)
    if weapon:
        weapon_tags, _ = phrase_tags(weapon.group(1))
        requires = weapon_tags
        clause = clause[:weapon.start()] + clause[weapon.end():]
    # What is left: "on Cursed Enemies", "with Critical Strikes", "during Effect of any Mana Flask", "on non-Impaled
    # Enemies" (most hits once the first impale lands: no condition of ours, so "other").
    # "inflicted with Supported Skills" says which skill inflicts it (the support's own), not when it holds.
    clause = re.sub(r"\b(?:inflicted )?(?:with|by) Supported Skills\b", "", clause, flags=re.IGNORECASE)
    rest = re.sub(r"^\s*(?:you inflict|inflicted|on you)\b", "", clause, flags=re.IGNORECASE).strip()
    condition = None
    if rest:
        condition = condition_of_clause(rest)
    return name, on_you, condition, requires


# The damage types a recoup line may be about ("40% of Physical Damage taken Recouped as Life").
RECOUP_DAMAGE_TYPES = set(DAMAGE_TYPES) | {"elemental"}


def read_special_shapes(line, subject, range_mode):
    """Sentence shapes that aren't "number + stat": damage reduction, recoup, "All Damage can Ignite", effects of
    named buffs and ailments."""
    # "Every 4 seconds, Regenerate 10% of Life over one second": a burst, which over a fight averages its percent
    # divided by the period (2.5% a second). It was read as 10% a second.
    match = re.match(r"^Every (" + VALUE + r") seconds?, Regenerate (" + VALUE + r")% of (Life|Energy Shield|Mana) over one second$", line, flags=re.IGNORECASE)
    if match:
        average = read_value(match.group(2), range_mode) / max(1.0, read_value(match.group(1), range_mode))
        stats = {"life": "lifeRegen", "energy shield": "esRegen", "mana": "minor"}
        stat = stats[match.group(3).lower()]
        if stat == "minor":
            return effect("minor", "minor", [], None, subject, None, [])
        return effect("flat", stat, [], average, subject, None, [])
    # Flask charge generation ("Flasks gain 3 Charges every 3 seconds") keeps utility flasks up: charges a second.
    match = re.match(r"^Flasks gain (" + VALUE + r") Charges? every (" + VALUE + r") seconds?$", line, flags=re.IGNORECASE)
    if match:
        per_second = read_value(match.group(1), range_mode) / max(0.1, read_value(match.group(2), range_mode))
        return effect("flat", "flaskChargesPerSecond", [], per_second, subject, None, [])
    match = re.match(r"^(?:Magic Utility )?Flasks applied to you have (" + VALUE + r")% increased Effect$", line, flags=re.IGNORECASE)
    if match:
        return effect("increased", "flaskEffect", [], read_value(match.group(1), range_mode), subject, None, [])
    match = re.match(r"^(" + VALUE + r")% additional (Physical|Elemental) Damage Reduction(.*)$", line, flags=re.IGNORECASE)
    if match:
        stat = match.group(2).lower() + "Reduction"
        return effect("flat", stat, [], read_value(match.group(1), range_mode), subject, condition_of_clause(match.group(3)), [])
    match = re.match(r"^(" + VALUE + r")% of (.*?)Damage taken Recouped as (Life|Mana|Energy Shield)(.*)$", line, flags=re.IGNORECASE)
    if match:
        # Plain "Damage taken" is all of it, and a damage type ("Physical Damage taken", Shadowed Blood) that type's
        # share, which the engine weighs. Any other scope ("Suppressed Spell Damage") is a share it doesn't model, so
        # the line stays unread: Haunting Memories' "75% of Suppressed Spell Damage taken Recouped as Energy Shield" was
        # read as 75% of all damage recouped and sat in 55% of builds (2026-11-25).
        scope = match.group(2).strip().lower()
        tags = []
        if scope in RECOUP_DAMAGE_TYPES:
            tags = [scope]
        elif scope:
            return {"kind": "unknown", "text": line, "understood": False}
        condition = condition_of_clause(match.group(4))
        # Recouped as mana refills mana, not the pool that keeps you alive (Timeclasp has both).
        if match.group(3).lower() == "mana":
            return effect("minor", "minor", [], None, subject, condition, [])
        return effect("flat", "recoup", tags, read_value(match.group(1), range_mode), subject, condition, [])
    match = re.match(r"^All Damage (?:from Hits |with Hits )?can (Ignite|Shock|Chill|Freeze|Poison)$", line, flags=re.IGNORECASE)
    if match:
        return effect("flag", "allDamageCan" + match.group(1).capitalize(), [], None, subject, None, [])
    # "Hatred has 50% increased Mana Reservation Efficiency": that one skill's reservation (public/buildgen.js,
    # reservationScaleFor, checks the name). Read as reservation of every aura it would make all of them cheaper.
    match = re.match(r"^([A-Z][\w']*(?: (?:of )?[A-Z][\w']*)*) has (" + VALUE + r")% (increased|reduced) (?:Mana )?Reservation Efficiency$", line)
    if match:
        value = read_value(match.group(2), range_mode)
        if match.group(3) == "reduced":
            value = -value
        found = effect("increased", "reservation", [], value, subject, None, [])
        found["skill"] = match.group(1)
        return found
    # "Anger has 20% increased Aura Effect": that one aura's effect (the engine scales its lines).
    match = re.match(r"^([A-Z][\w']*(?: (?:of )?[A-Z][\w']*)*) has (" + VALUE + r")% (increased|reduced) Aura Effect$", line)
    if match:
        value = read_value(match.group(2), range_mode)
        if match.group(3) == "reduced":
            value = -value
        found = effect("increased", "effect:aura", [], value, subject, None, [])
        found["skill"] = match.group(1)
        return found
    match = re.match(r"^(" + VALUE + r")% (increased|reduced) (?:Effect of (?:your )?(.+?)|(.+?) Effect)( on you)?(?: per (.+))?$",
                     line, flags=re.IGNORECASE)
    if match and not is_area_of_effect(match.group(3) or match.group(4)):
        what, on_you, clause_condition, requires = split_effect_target(match.group(3) or match.group(4))
        on_you = on_you or bool(match.group(5))
        value = read_value(match.group(1), range_mode)
        if match.group(2).lower() == "reduced":
            value = -value
        condition = clause_condition
        if match.group(6):
            condition = per_attribute_condition("per " + match.group(6)) or "perStack"
        stat = "effect:" + EFFECT_NAME_ALIASES.get(camel_case(what), camel_case(what))
        # "20% increased Conductivity Curse Effect" (rare gear): that curse's own effect, which public/buildgen.js scales
        # by name (buffEffectScale); read as effect:conductivityCurse, a name nothing used, until 2026-12-05.
        one_curse = re.match(r"^([A-Z][A-Za-z ]+?) Curse$", what.strip())
        if one_curse and not on_you:
            found = effect("increased", "effect:aura", [], value, subject, condition, requires)
            found["skill"] = one_curse.group(1)
            return found
        # What enemies put on you ("Effect of Curses on you", "Ailments on you") is a defence of its own, not the
        # effect of your own curses: both were read as effect:curses (found 2026-11-12).
        if on_you and re.search(r"curse|ailment|chill|shock|freeze|ignite|poison|bleed|hex|mark", what, flags=re.IGNORECASE):
            stat += "OnYou"
        return effect("increased", stat, [], value, subject, condition, requires)
    match = re.match(r"^\+?(" + VALUE + r")% to (.*?)Damage over Time Multiplier(.*)$", line, flags=re.IGNORECASE)
    if match:
        tags, leftover = phrase_tags(match.group(2) + " " + match.group(3))
        condition = "onCrit" if "critical" in match.group(3).lower() else None
        return effect("flat", "dotMulti", tags, read_value(match.group(1), range_mode), subject, condition, [])
    match = re.match(r"^(?:(.*?)(?:you inflict|inflicted with Supported Skills)? )?(?:deals? )?Damage (" + VALUE + r")% faster$", line, flags=re.IGNORECASE)
    if match:
        tags, leftover = phrase_tags(match.group(1) or "")
        return effect("more", "ailmentSpeed", tags, read_value(match.group(2), range_mode), subject, None, [])
    match = re.match(r"^\+?(" + VALUE + r") to Minimum (Power|Frenzy|Endurance) Charges", line, flags=re.IGNORECASE)
    if match:
        return effect("limit", "minimum" + match.group(2).capitalize() + "Charges", [], read_value(match.group(1), range_mode), subject, None, [])
    match = re.match(r"^\+?(" + VALUE + r")% to maximum Chance to Block (Spell |Attack )?Damage", line, flags=re.IGNORECASE)
    if match:
        stat = "maxSpellBlock" if match.group(2) and match.group(2).strip().lower() == "spell" else "maxBlock"
        return effect("flat", stat, [], read_value(match.group(1), range_mode), subject, None, [])
    match = re.match(r"^(" + VALUE + r")% faster start of Energy Shield Recharge", line, flags=re.IGNORECASE)
    if match:
        return effect("increased", "esRechargeStart", [], read_value(match.group(1), range_mode), subject, None, [])
    match = re.match(r"^(" + VALUE + r")% increased Defences from Equipped Shield", line, flags=re.IGNORECASE)
    if match:
        return effect("increased", "shieldDefences", ["shield"], read_value(match.group(1), range_mode), subject, None, ["shield"])
    match = re.match(r"^Hits (?:have|from Supported Skills have) (" + VALUE + r")% chance to ignore Enemy Physical Damage Reduction", line, flags=re.IGNORECASE)
    if match:
        return effect("chance", "ignoreArmour", ["physical"], read_value(match.group(1), range_mode), subject, None, [])
    match = re.match(r"^Socketed (?:Gems|Skill Gems|Spells|Attacks|[\w ]+?Gems) (?:are|have) Supported by Level (" + VALUE + r") (.+?)(?: Support)?$", line, flags=re.IGNORECASE)
    if match:
        # The wiki's text of The Bringer of Rain keeps a sort letter before each name ("Level 30 MMelee Physical Damage
        # Support", "AFaster Attacks", "xBlind"): a letter before a capitalised word is that letter, not the name.
        name = re.sub(r"^[A-Za-z](?=[A-Z][a-z])", "", match.group(2).strip())
        found = effect("socketedSupport", name, [], read_value(match.group(1), range_mode), subject, None, [])
        return found
    # Only a condition may follow (with_trailing_condition reads it): "with Main Hand Claw Attacks" was dropped, and every
    # build got the life on hit.
    match = re.match(r"^(?:Grants|Gain) (" + VALUE + r") (Life|Mana|Energy Shield) (?:per|for each) Enemy (?:Hit|you Hit)( with Attacks| with Spells)?(?:\s+(?:if|while|when|during)\b.*)?$", line, flags=re.IGNORECASE)
    if match:
        if match.group(2).lower() == "mana":
            # Mana on hit pays for skills, it doesn't recover life (it was read as life on hit until 2026-11-13).
            scope = (match.group(3) or "").lower()
            tags = ["attack"] if "attack" in scope else ["spell"] if "spell" in scope else []
            return effect("flat", "manaOnHit", tags, read_value(match.group(1), range_mode), subject, None, [])
        return effect("flat", "onHitRecovery", [], read_value(match.group(1), range_mode), subject, None, [])
    match = re.match(r"^(" + VALUE + r")% increased Global Defences$", line, flags=re.IGNORECASE)
    if match:
        return effect("increased", "defences", [], read_value(match.group(1), range_mode), subject, None, [])
    # "10% increased Defences per Raised Spectre" (Umbral Army), "(3-4)% increased Defences per Minion from your
    # Non-Vaal Skills" (Bonemeld): the same global stat as "Global Defences", on a source that isn't an armour piece
    # (an armour's own "increased Armour" lines are local and dropped elsewhere). Both were unread until 2026-11-29.
    defences_core, _, defences_condition = split_condition(line)
    match = re.match(r"^(" + VALUE + r")% increased Defences$", defences_core, flags=re.IGNORECASE)
    if match:
        return effect("increased", "defences", [], read_value(match.group(1), range_mode), subject, defences_condition, [])
    # "as Extra Maximum Energy Shield" adds energy shield and keeps the life; "Converted to Energy Shield" moves that
    # share of life into energy shield (Ghostwrithe). Both read as the first, so conversion doubled half the pool.
    match = re.match(r"^(?:Gain )?(" + VALUE + r")% of Maximum Life as Extra Maximum Energy Shield$", line, flags=re.IGNORECASE)
    if match:
        return effect("flat", "lifeToEnergyShield", [], read_value(match.group(1), range_mode), subject, None, [])
    match = re.match(r"^(" + VALUE + r")% of Maximum Life Converted to Energy Shield$", line, flags=re.IGNORECASE)
    if match:
        return effect("flat", "lifeConvertedToEnergyShield", [], read_value(match.group(1), range_mode), subject, None, [])
    # "Attacks fire an additional Projectile" (Multishot, Deadeye) is the same stat as "fire 2 additional Projectiles";
    # it was a flag nothing read. A trailing "while wielding ..." is the line's requirement (with_trailing_condition).
    match = re.match(r"^(.*?)(?:Attacks |Skills )?fire (an|" + VALUE + r") additional (?:Arrows?|Projectiles?)((?: (?:while|if|when)\b.*)?)$",
                     line, flags=re.IGNORECASE)
    if match:
        tags, leftover = phrase_tags(match.group(1))
        if leftover:
            return None
        if "projectile" not in tags:
            tags.append("projectile")
        count = 1.0 if match.group(2).lower() == "an" else read_value(match.group(2), range_mode)
        return effect("flat", "projectiles", tags, count, subject, None, [])
    match = re.match(r"^Gain (" + VALUE + r")% of (?:Weapon )?(.*?)Damage as Extra Damage of (?:a random Element|each Element)", line, flags=re.IGNORECASE)
    if match:
        found = effect("extra", "damage", ["elemental"], read_value(match.group(1), range_mode), subject, None, [])
        found["from"], _ = phrase_tags(match.group(2))
        return found
    match = re.match(r"^\+?(" + VALUE + r") metres? to (?:Melee Strike Range|Weapon Range)", line, flags=re.IGNORECASE)
    if match:
        return effect("minor", "minor", [], None, subject, None, [])
    match = re.match(r"^Can Allocate Passives from the (\w+)'s starting point$", line)
    if match:
        return effect("flag", "startFrom" + match.group(1), [], None, subject, None, [])
    match = re.match(r"^(" + VALUE + r")% of (Physical|Elemental|Fire|Cold|Lightning) Damage from Hits taken as (.+?) Damage$", line, flags=re.IGNORECASE)
    if match:
        return damage_taken_as(match.group(2) + " ", match.group(3) + " ", read_value(match.group(1), range_mode), subject, None, [])
    # "15% of Armour also applies to Chaos Damage taken from Hits" (Juggernaut's Unbreakable): the damage types it
    # applies to, as tags. Read without them, into a stat nothing used, until 2026-12-04.
    match = re.match(r"^(" + VALUE + r")% of (Armour|Evasion Rating) also applies to (Elemental|Fire|Cold|Lightning|Chaos) Damage(?: taken from Hits)?$",
                     line, flags=re.IGNORECASE)
    if match:
        stat = "armourAppliesTo" if match.group(2).lower() == "armour" else "evasionAppliesTo"
        return effect("flat", stat, [match.group(3).lower()], read_value(match.group(1), range_mode), subject, None, [])
    return None


# A unique flask's lines hold while it is up: "10% increased Attack Speed during Effect". The "increased ... Effect"
# shape used to swallow them into a made-up stat (effect:attackSpeedDuring) the engine never used. The line without
# its last words is read as usual, under the flask condition unless it has a condition of its own ("against Enemies
# on Consecrated Ground during Effect"). Found by scripts/check_against_pob.py.
DURING_FLASK_PATTERN = re.compile(r"^(.+?) during (?:any )?(?:Flask )?Effect$", re.IGNORECASE)


def read_during_flask_effect(line, range_mode):
    match = DURING_FLASK_PATTERN.match(line.strip())
    if match is None:
        return None
    inner = read_line(match.group(1), range_mode)
    if not inner.get("understood") or inner.get("kind") in ("unknown", "minor"):
        return None
    if not inner.get("condition"):
        inner["condition"] = "flask"
    return inner


def with_trailing_condition(special, line, subject, range_mode):
    """A special shape matches the start of a line and ignored any condition after it: "+10% to Damage over Time
    Multiplier if you've Killed Recently" was read as always on. When the line without its trailing condition clause
    still reads as the same stat and value, that clause is the effect's condition (and the cleaner reading, without
    the clause's words, is kept). When it doesn't ("Grants 10 Life per Enemy Hit": the "per" belongs to the stat),
    the shape is left as it was."""
    if special.get("condition") or special.get("requires"):
        return special
    core, requires, condition = split_condition(line)
    if condition is None and not requires:
        return special
    # "on you" says who has it ("Effect of Herald Buffs on you"), not when it holds.
    if line[len(core):].strip().lower() in ("on you", "to you"):
        return special
    core_special = read_special_shapes(core.strip(), subject, range_mode)
    if core_special is None:
        return special
    if core_special.get("stat") != special.get("stat") or core_special.get("value") != special.get("value"):
        return special
    core_special["condition"] = condition
    core_special["requires"] = requires
    return core_special


def effect_understood(found):
    found["understood"] = True
    return found


def read_scope_first(core, subject, condition, requires, range_mode):
    """"Axe Attacks deal 10% increased Damage", "Channelling Skills have 20% increased Cast Speed",
    "Attacks used by Totems have ...": a scope phrase, then deal/have/gain, then an ordinary numeric stat. The
    scope's tags join the stat's own tags. Only taken when every word of the scope is a known tag word."""
    match = re.match(r"^(.+?) (?:deal|deals|have|has|gain|gains) ([+\-(\d].*)$", core)
    if match is None:
        return None
    scope_text = re.sub(r"\bused by\b", " ", match.group(1), flags=re.IGNORECASE)
    scope_tags, scope_leftover = phrase_tags(scope_text)
    if scope_leftover:
        return None
    found = read_numeric(match.group(2), subject, condition, requires, range_mode)
    if found is None:
        # "Spell Skills have +5% to Damage over Time Multiplier for Poison": the stat is one of the special shapes.
        found = read_special_shapes(match.group(2), subject, range_mode)
        if found is not None and condition and not found.get("condition"):
            found["condition"] = condition
        if found is not None and requires and not found.get("requires"):
            found["requires"] = list(requires)
    if found is None:
        return None
    found.setdefault("tags", [])
    for tag in scope_tags:
        if tag not in found["tags"]:
            found["tags"].append(tag)
    return found


# The statements' patterns, compiled once: there are more of them than Python's regex cache holds (512), so
# re.search() with the raw pattern compiled every one again for every line, about 90 ms a line.
COMPILED_STATEMENTS = [(re.compile(pattern, flags=re.IGNORECASE), templates) for pattern, templates in STATEMENTS]


def read_statement(line, range_mode):
    """A line from the hand-written table in mechanics_statements.py, as a list of effects; None when no entry
    matches."""
    for pattern, templates in COMPILED_STATEMENTS:
        match = pattern.search(line)
        if match is None:
            continue
        # A pattern that matches only the start of the line ignored a condition after it ("Prevent +15% of Suppressed
        # Spell Damage while on Full Energy Shield"): such a clause becomes the condition of effects that have none.
        trailing_condition = trailing_clause_condition(line[match.end():])
        effects = []
        for template in templates:
            found = dict(template)
            found["tags"] = list(template.get("tags", []))
            if found.get("value") == "#":
                found["value"] = read_value(match.group(1), range_mode)
            elif found.get("value") == "#per2":
                # "every 7 seconds": a chance of 100/7 each second.
                found["value"] = round(100 / read_value(match.group(2), range_mode), 2)
            elif found.get("value") == "#2":
                # The pattern's second number ("up to a maximum of 150%" is what a minion that lives reaches).
                found["value"] = read_value(match.group(2), range_mode)
            elif found.get("value") == "#average":
                # "50 to 75 additional Cold Damage": the middle of the two numbers, as "Adds 50 to 75" reads.
                found["value"] = round((read_value(match.group(1), range_mode) + read_value(match.group(2), range_mode)) / 2, 4)
            elif found.get("value") == "#1*#2/100":
                # A chance of something that many times ("6% chance to throw up to 4 additional Traps"): on average
                # the chance times the number.
                found["value"] = round(read_value(match.group(1), range_mode) * read_value(match.group(2), range_mode) / 100, 4)
            elif callable(found.get("value")):
                # A value that isn't proportional to the number (a chance's uptime): the statement's own function of it.
                found["value"] = found["value"](read_value(match.group(1), range_mode))
            elif isinstance(found.get("value"), str) and found["value"].endswith("#"):
                # "-#" is the number negated ("12% less damage taken" is -12% more), "4*#" four times it (per stage).
                factor_text = found["value"][:-1]
                factor = -1.0 if factor_text == "-" else float(factor_text.rstrip("*"))
                found["value"] = factor * read_value(match.group(1), range_mode)
            elif isinstance(found.get("value"), str) and found["value"].startswith("#"):
                # "#-75": the number less a fixed amount ("Your Maximum Resistances are 78%" is 3 over the usual 75).
                found["value"] = read_value(match.group(1), range_mode) + float(found["value"][1:])
            if found.get("stat") == "#name":
                found["stat"] = match.group(1)
            if found.get("stat") == "#lowerCharge":
                found["stat"] = match.group(1).lower() + "Charge"
            if found.get("skill") == "#group1":
                found["skill"] = match.group(1)
            if isinstance(found.get("condition"), str) and "#group1" in found["condition"]:
                found["condition"] = found["condition"].replace("#group1", match.group(1))
            # A tag named by the line ("Armour also applies to Lightning Damage"): the group, lower case.
            found["tags"] = [match.group(1).lower() if tag == "#name" else tag for tag in found["tags"]]
            # "#type3": the pattern's third group, a damage type after two numbers ("50 to 75 additional Cold Damage").
            found["tags"] = [match.group(3).lower() if tag == "#type3" else tag for tag in found["tags"]]
            # "up to a maximum of 100%": the pattern's second number caps what the line adds in all (the engine
            # applies it to lines counted per mine or per totem).
            if found.get("cap") == "#2":
                found["cap"] = read_value(match.group(2), range_mode)
            found.setdefault("requires", [])
            if trailing_condition and not found.get("condition") and found.get("kind") != "minor":
                found["condition"] = trailing_condition
            found["understood"] = True
            effects.append(found)
        return effects
    return None


TRAILING_CLAUSE_PATTERN = re.compile(r"^\s+(while|if|when|during|against|for each|per)\b", re.IGNORECASE)


TRAILING_FLASK_EFFECT_PATTERN = re.compile(r"^\s+during (?:any )?(?:flask )?effect$", re.IGNORECASE)


def trailing_clause_condition(tail):
    """The condition of what is left of a line after a statement's pattern, when it starts like a condition clause;
    None otherwise."""
    if not tail or TRAILING_CLAUSE_PATTERN.match(tail) is None:
        return None
    # "... during Effect" (a flask's buff) is the flask condition, as read_during_flask_effect reads it; the clause
    # table made it an unknown condition (2026-12-01).
    if TRAILING_FLASK_EFFECT_PATTERN.match(tail):
        return "flask"
    _, _, condition = split_condition(tail)
    return condition


# Auras, heralds, banners and curses describe their effect from the outside ("You and nearby allies gain ...",
# "Buff grants ...", "Cursed enemies have ..."). Each pattern rewrites such a line into the words the same stat has
# on your own character, so the rest of the vocabulary reads it as usual. None as the rewrite means the line is
# understood but doesn't matter for a build's power.
BUFF_LINE_REWRITES = [
    (r"^[Yy]ou and nearby [Aa]llies deal (" + VALUE + r") to (" + VALUE + r") additional (\w+) Damage with (Attacks|Spells)$",
     r"Adds \1 to \2 \3 Damage to \4"),
    (r"^Buff grants (" + VALUE + r") to (" + VALUE + r") Added (Attack|Spell) (\w+) Damage$", r"Adds \1 to \2 \4 Damage to \3s"),
    (r"^[Yy]ou and nearby [Aa]llies gain (" + VALUE + r") additional (Armour|Evasion Rating)$", r"+\1 to \2"),
    (r"^[Yy]ou and nearby [Aa]llies gain (" + VALUE + r") additional Energy Shield$", r"+\1 to maximum Energy Shield"),
    (r"^[Yy]ou and nearby [Aa]llies gain (" + VALUE + r")% additional (maximum )?(\w+) Resistance$", r"+\1% to \2\3 Resistance"),
    (r"^[Yy]ou and nearby [Aa]llies (Regenerate) ", r"\1 "),
    (r"^(?:[Yy]ou and nearby [Aa]llies|You) (?:have|deal|gain) ", ""),
    (r"^Buff [Gg]rants ", ""),
    # The Offerings' buff (Flesh, Bone and Spirit Offering's gem text, poewiki): "Grants Minions (20-30)% increased
    # Attack Speed" is a line about your minions, not a skill granted to you.
    (r"^Grants Minions ", "Minions "),
    (r"^Banner grants (.+) to You and Allies$", r"\1"),
    (r"^Hits against Cursed Enemies have ", ""),
    # The generator measures against a map boss, which is rare or unique, so the normal-and-magic half of a
    # curse (Enfeeble's larger reduction) doesn't apply and the rare-or-unique half does.
    (r"^Cursed Normal or Magic enemies ", None),
    (r"^Cursed (?:Rare or Unique )?enemies (have|deal|take) ", r"Nearby Enemies \1 "),
    # Buff gems whose lines no pattern above took, so they read as nothing until 2026-12-05 (Pride, Flesh and Stone,
    # Summon Skitterbots, Temporal Chains, Punishment): kept in their own wording for the statements that read them.
    (r"^Nearby Enemies take at least ", r"\g<0>"),
    (r"^While in (?:Blood|Sand) Stance, ", r"\g<0>"),
    (r"^(?:Chilling|Shocking) Skitterbot's Aura ", r"\g<0>"),
    (r"^Cursed Normal and Magic Enemies ", None),
    (r"^Cursed Rare and Unique Enemies have ", "Nearby Enemies have "),
    (r"^Cursed Enemies take ", r"\g<0>"),
    # Frost Shield's own cost: it drains your energy shield to grow (2026-12-05; left out as "about the caster").
    (r"^You lose (?:\(\d+-\d+\)|\d+) Energy Shield per second$", r"\g<0>"),
]


# 3.30 rewords "nearby" as an exact range ("Inflict Barnacles on Enemies within 5 metres"; GGG's patch notes, 3.30.0
# General Changes): only the description changed, not the range. The range doesn't matter to a build's power, so
# these phrasings are folded back into the "nearby" wording the rest of the vocabulary reads.
METRE_RANGE = r"within " + VALUE + r" metres?"
NEARBY_REWRITES = [
    (r"^[Yy]ou and (?:your )?[Aa]llies " + METRE_RANGE + r" (?:of you )?", "You and nearby allies "),
    (r"^Enemies " + METRE_RANGE + r" (?:of you )?", "Nearby Enemies "),
    # These two had backspace characters where \b was meant, so they never matched (fixed 2026-11-12).
    (r"\b[Aa]llies " + METRE_RANGE + r"\b", "nearby Allies"),
    (r"\b[Ee]nemies " + METRE_RANGE + r"\b", "nearby Enemies"),
    # Plaguebringer, 3.30.0.4's tree export: "With at least one corpse within 6 metres, ..." (was "one nearby corpse").
    (r"\bone corpse " + METRE_RANGE + r"\b", "one nearby corpse"),
]

# GGG's tree export since 3.30.0.4 marks game terms as links: "[Blind|Blinded]" shows as "Blinded", "[Blind]" as
# "Blind", "[SummonTriggerbots::20|Summon Triggerbots]" as "Summon Triggerbots". About 60 tree lines carry them, and
# each went unread (Born in the Shadows, Perfect Crime), so the displayed words are what gets read.
LINK_WITH_LABEL = re.compile(r"\[[^\[\]|]*\|([^\[\]]*)\]")
LINK_PLAIN = re.compile(r"\[([^\[\]|]*)\]")


def displayed_words(line):
    """The line as the game shows it, without link markup."""
    line = LINK_WITH_LABEL.sub(r"\1", line)
    return LINK_PLAIN.sub(r"\1", line)


def nearby_wording(line):
    """The line as the game shows it (displayed_words), with an exact range ("within 4 metres") put back as
    "nearby"."""
    line = displayed_words(line)
    for pattern, replacement in NEARBY_REWRITES:
        line = re.sub(pattern, replacement, line, count=1)
    return line


def is_buff_line(line):
    """Whether a line of an aura, herald, banner or curse gem describes what the buff or curse does to you or the
    enemy, rather than the skill's own damage, duration or minions."""
    line = nearby_wording(line)
    for pattern, rewrite in BUFF_LINE_REWRITES:
        if pattern.startswith("^(?:[Yy]ou and nearby [Aa]llies|You)") and re.match(r"^You (?:have|deal|gain) ", line):
            continue  # "You gain ..." on a buff gem is about the caster, often a cost; only ally-wide lines count
        if re.match(pattern, line):
            return True
    return False


def own_wording_of_buff_line(line):
    """(the line in a character's own wording, whether it came from a curse). The line is None when it doesn't
    matter for a build's power; a line no pattern fits comes back unchanged."""
    for pattern, rewrite in BUFF_LINE_REWRITES:
        match = re.match(pattern, line)
        if match is None:
            continue
        from_curse = pattern.startswith("^Cursed") or "Cursed Enemies" in pattern
        if rewrite is None:
            return None, from_curse
        return match.expand(rewrite) + line[match.end():], from_curse
    return line, False


def read_enemy_damage_dealt(remainder, range_mode):
    """"Nearby Enemies deal 8% less Elemental Damage": less damage dealt by the enemies around you is less damage
    you take, so it is read as your own damage taken. Any other line about what enemies deal stays unread."""
    core, requires, condition = split_condition(remainder)
    found = read_numeric(core.strip().rstrip("."), "self", condition, requires, range_mode)
    if found is None or found["stat"] != "damage" or found["kind"] not in ("more", "increased") or found.get("leftover"):
        return {"kind": "unknown", "text": remainder, "understood": False}
    found["stat"] = "damageTaken"
    found["understood"] = True
    return found


# Item rarity and quantity don't change a build's power, but the build planner's rarity stage weighs them. Only the
# plain "increased Rarity of Items found" shape is read: a line about items "dropped by" some enemies has a scope
# (shattered, killed with a crit, ...) and stays minor rather than being read as global.
ITEM_FIND_PATTERN = re.compile(r"^(" + VALUE + r")% (increased|reduced) (rarity|quantity) of items found$")
# poewiki's wording since 2026-11 ("+30% to Item Rarity", Gold Flask and three item modifiers): the same stat as
# "30% increased Rarity of Items found". The sign is left out when the roll's range starts below zero
# ("(-40-40)% to Item Rarity", Ventor's Gamble).
ITEM_FIND_ADDED_PATTERN = re.compile(r"^([+-]?)(" + VALUE + r")% to item (rarity|quantity)$")
ITEM_FIND_STATS = {"rarity": "itemRarity", "quantity": "itemQuantity"}
# A flask's rarity holds while the flask is up, in either wording: "+20% to Item Rarity during Effect" and
# "20% increased Rarity of Items found during Effect" (the older one was minor, so the two readings differed).
ITEM_FIND_DURING_FLASK_PATTERN = re.compile(r"^(.+?) during (?:any )?(?:flask )?effect$")
# The newer wording with a condition ("+20% to Item Rarity when on Low Life", "... per Mana Burn") isn't modelled,
# like the older "increased Rarity of Items found when on Low Life": minor rather than unread.
ITEM_FIND_CONDITIONAL_PATTERN = re.compile(r"% (?:to|increased|reduced) item (?:rarity|quantity)\b")


def read_item_find(line, range_mode):
    lowered = line.strip().lower()
    during_flask_match = ITEM_FIND_DURING_FLASK_PATTERN.match(lowered)
    if during_flask_match is not None:
        found = read_plain_item_find(during_flask_match.group(1), range_mode)
        if found is not None:
            found["condition"] = "flask"
        return found
    found = read_plain_item_find(lowered, range_mode)
    if found is not None:
        return found
    if ITEM_FIND_CONDITIONAL_PATTERN.search(lowered):
        return effect_understood(effect("minor", "minor", [], None, "self", None, []))
    return None


def read_plain_item_find(lowered, range_mode):
    match = ITEM_FIND_PATTERN.match(lowered)
    if match is not None:
        value = read_value(match.group(1), range_mode)
        if match.group(2) == "reduced":
            value = -value
        found = effect("increased", ITEM_FIND_STATS[match.group(3)], [], value, "self", None, [])
        return effect_understood(found)
    added_match = ITEM_FIND_ADDED_PATTERN.match(lowered)
    if added_match is not None:
        value = read_value(added_match.group(2), range_mode)
        if added_match.group(1) == "-":
            value = -value
        found = effect("increased", ITEM_FIND_STATS[added_match.group(3)], [], value, "self", None, [])
        return effect_understood(found)
    return None


PRESENCE_PREFIX = re.compile(r"^While (a Unique Enemy|a Pinnacle Atlas Boss) is in your Presence, (.+)$")


def read_line_effects(line, range_mode="roll"):
    """All the effects of one stat line: usually one, several for some hand-written statements."""
    line = nearby_wording(line)
    presence = PRESENCE_PREFIX.match(line)
    if presence:
        return with_presence_condition(presence, range_mode)
    statement = read_statement(line, range_mode)
    if statement is not None:
        return statement
    listed = listed_ailment_chances(line, range_mode)
    if listed is not None:
        return listed
    effects = [with_ailment_duration_scope(line, found) for found in both_defences(line, read_line(line, range_mode))]
    if not all(found.get("understood") for found in effects):
        with_aura = with_aura_condition(line, range_mode)
        if with_aura is not None:
            return with_aura
    return effects


# Watcher's Eye's "<line> while affected by Clarity", "<line> while you are using Pride": the line read as itself (a
# statement included) under the aura's condition. read_line splits the clause off only for lines it reads itself, so a
# line only a statement knows ("Gain 10% of Maximum Mana as Extra Maximum Energy Shield") stayed unread (2026-12-10).
# An effect has one condition: a core that has its own ("Onslaught on Kill") keeps it, and the aura is taken as run.
AURA_SUFFIX = re.compile(r"^(.+?) while (?:affected by|you are using) ((?!a |an |any |your )[A-Z][\w']*(?: (?:of )?[A-Z][\w']*)*)$")


def with_aura_condition(line, range_mode):
    match = AURA_SUFFIX.match(line)
    if not match:
        return None
    core = read_line_effects(match.group(1), range_mode)
    if not all(found.get("understood", True) and found.get("kind") != "unknown" for found in core):
        return None
    effects = []
    for found in core:
        if found.get("kind") not in ("minor", "unknown") and not found.get("condition"):
            found = dict(found, condition="affectedBy:" + match.group(2))
        effects.append(found)
    return effects


# "25% increased Bleeding Duration", "15% increased Ignite Duration on Enemies": the duration of one ailment. Until
# 2026-12-04 they read as the duration of every ailment, and "on Enemies" as a condition held half the time; the engine
# used none of them. A line naming no ailment ("Duration of Ailments on Enemies") is every one.
AILMENT_DURATION_SCOPES = [("ignite", "ignite"), ("bleed", "bleed"), ("poison", "poison")]


def with_ailment_duration_scope(line, found):
    if found.get("stat") == "elementalAilmentDuration" and found.get("condition") == "other" and re.search(r"\bon enemies$", line.lower()):
        return dict(found, condition=None)
    if found.get("stat") != "ailmentDuration" or not found.get("understood"):
        return found
    lowered = line.lower()
    tags = list(found.get("tags") or [])
    for words, tag in AILMENT_DURATION_SCOPES:
        if words in lowered and tag not in tags:
            tags.append(tag)
    if re.search(r"\b(?:lightning|cold|elemental|non-damaging) ailments\b|\b(?:shock|chill|freeze)\b", lowered) and not tags:
        # The duration of shocks and chills: the engine's shock and chill (shockFactorOf, chillSlowOf) hold by the hit
        # rate, not by how long each lasts.
        return dict(found, stat="elementalAilmentDuration")
    found = dict(found, tags=tags)
    if found.get("condition") == "other" and re.search(r"\bon enemies$", lowered):
        found["condition"] = None
    return found


def with_presence_condition(presence, range_mode):
    """The eldritch implicits' "While a Unique Enemy is in your Presence, <line>": the line, read as itself (a
    statement included), under the presence condition. Statements, anchored at the line's start, never matched it
    (2026-12-05)."""
    condition = "pinnaclePresence" if "Pinnacle" in presence.group(1) else "rareOrUnique"
    effects = []
    for found in read_line_effects(presence.group(2), range_mode):
        if found.get("kind") not in ("minor", "unknown") and not found.get("condition"):
            found = dict(found, condition=condition)
        effects.append(found)
    return effects


# "+20% chance to Ignite, Freeze, Shock, and Poison Cursed Enemies": one chance per ailment, each read with the rest
# of the line (its target, its condition). Only the first ailment was read until 2026-12-04.
LISTED_AILMENT = r"(?:ignite|freeze|shock|poison|chill)"
LISTED_AILMENTS = re.compile(r"^(\+?" + VALUE + r"% chance to )(" + LISTED_AILMENT + r"(?:,? (?:and )?" + LISTED_AILMENT + r")+)\b(.*)$",
                             re.IGNORECASE)


def listed_ailment_chances(line, range_mode):
    match = LISTED_AILMENTS.match(line)
    if not match:
        return None
    effects = []
    for ailment in re.findall(LISTED_AILMENT, match.group(2), flags=re.IGNORECASE):
        effects.append(read_line(match.group(1) + ailment + match.group(3), range_mode))
    return effects


# "+370 to Armour and Evasion Rating", "20% increased Armour and Evasion", "+100 to Evasion Rating and Energy Shield":
# one number for two defences. The longest stat phrase won, so they read as armour (or evasion) alone, or not at all,
# until 2026-11-27; each defence now gets the number.
TWO_DEFENCES = [
    (re.compile(r"\barmour, evasion(?: rating)? and (?:maximum )?energy shield\b", re.IGNORECASE),
     ["armour", "evasion", "energyShield"]),
    (re.compile(r"\barmour and evasion\b", re.IGNORECASE), ["armour", "evasion"]),
    (re.compile(r"\bevasion(?: rating)? and armour\b", re.IGNORECASE), ["evasion", "armour"]),
    (re.compile(r"\barmour and (?:maximum )?energy shield\b", re.IGNORECASE), ["armour", "energyShield"]),
    (re.compile(r"\bevasion(?: rating)? and (?:maximum )?energy shield\b", re.IGNORECASE), ["evasion", "energyShield"]),
]
DEFENCE_STAT_NAMES = {"armour", "evasion", "energyShield"}


def both_defences(line, found):
    if found.get("kind") not in ("flat", "increased"):
        return [found]
    for pattern, stats in TWO_DEFENCES:
        if not pattern.search(line):
            continue
        if found.get("stat") not in DEFENCE_STAT_NAMES and found.get("understood"):
            return [found]  # the line is about something else that names both ("... per 500 Armour and Evasion")
        if found.get("value") is None:
            return [found]
        split = []
        for stat in stats:
            copy = dict(found)
            copy["stat"] = stat
            copy["understood"] = True
            copy.pop("leftover", None)
            split.append(copy)
        return split
    return [found]


def read_line(line, range_mode="roll"):
    """One stat line -> an effect dict with "understood" True/False. Never raises on odd text."""
    line = nearby_wording(line)
    statement = read_statement(line, range_mode)
    if statement is not None:
        return statement[0]
    leading = read_leading_clause(line, range_mode)
    if leading is not None:
        return leading
    item_find = read_item_find(line, range_mode)
    if item_find is not None:
        return item_find
    line, from_curse = own_wording_of_buff_line(line)
    if line is None or is_minor(line):
        return effect_understood(effect("minor", "minor", [], None, "self", None, []))
    subject, remainder = split_subject(line)
    if subject == "enemyDealt":
        return read_enemy_damage_dealt(remainder, range_mode)
    if from_curse:
        found = read_line(line, range_mode)
        # A curse lowers resistance on its own terms: it isn't exposure, which doesn't stack with other exposure.
        if found.get("kind") == "exposure":
            found["kind"] = "resistance"
        return found

    during_flask = read_during_flask_effect(line, range_mode)
    if during_flask is not None:
        return during_flask

    special = read_special_shapes(remainder, subject, range_mode)
    if special is not None and special.get("understood") is False:
        return special  # a shape it knows, with a scope it can't read: left unread
    if special is not None:
        special = with_trailing_condition(special, remainder, subject, range_mode)
        special["understood"] = True
        return special

    flag = read_flag(line, subject)
    if flag is not None:
        flag["understood"] = True
        return flag

    granted = read_grant_or_trigger(remainder, subject, range_mode)
    if granted is not None:
        granted["understood"] = True
        return granted

    core, requires, condition = split_condition(remainder)
    core = core.strip().rstrip(".")
    found = read_numeric(core, subject, condition, requires, range_mode)
    if found is None:
        # A condition clause can hide the pattern ("... per Endurance Charge"): try the whole remainder too.
        found = read_numeric(remainder.strip(), subject, None, requires, range_mode)
    if found is None:
        found = read_scope_first(core, subject, condition, requires, range_mode)
    if found is None:
        return {"kind": "unknown", "text": line, "understood": False}
    leftover = found.pop("leftover", [])
    # Any word left over may be the line's real scope ("Damage with Movement Skills"): reading the stat without
    # it would make a narrow line look global, which is worse than not reading it.
    found["understood"] = len(leftover) == 0
    if leftover:
        found["leftover"] = leftover
    if found["stat"] == "minor":
        found["kind"] = "minor"
    return found

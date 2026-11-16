#!/usr/bin/env python3
"""Build the data of the Build maker (PoE 2) tab.

    node scripts/run_python.mjs scripts/build_poe2_builds.py      (npm run builds2:build)

Sources, all public:
- Grinding Gear Games' PoE 2 passive tree export (github.com/grindinggear/poe2-skilltree-export): the tree, the
  ascendancies and the class starts
- Grinding Gear Games' game files (scripts/game_files.py): skill types, which skills a support fits, support
  categories, monster figures
- poe2wiki.net's data tables (scripts/poewiki.py): every gem's figures and text, unique items, weapon and armour bases
- Craft of Exile's PoE 2 modifiers, already fetched for the Crafting (PoE 2) tab (npm run craft:build)
- poe.ninja's count of characters per ascendancy: shown beside our plans, never an input to them

Output:
- public/data/builds/mechanics-poe2.json   classes, skills, supports, spirit buffs, uniques, monster figures
- public/data/builds/tree-poe2.json        the main tree and each ascendancy's own small tree
- public/data/builds/lines-poe2.json       every line an item can have and what it means, for pasted Path of Building codes
- public/data/craft/gear-poe2.json         rare-gear affixes and the bases they go on (not committed, like the rest
                                           of public/data/craft/)

Every stat line goes through scripts/mechanics_poe2.py. A line it can't read whole is kept as text in "unread", so the
page can say what a plan leaves out.
"""
import html
import json
import math
import re
import urllib.request
from collections import Counter
from pathlib import Path

from definitions import DAMAGE_TYPE_GROUPS, DAMAGE_TYPES, ITEM_CLASSES_POE2
from game_files import export_tables
from line_templates_poe2 import key_of, line_templates
from mechanics_poe2 import IN_PRESENCE, LEGACIES, compact, damage_per_second, damage_range, effect, lines_of, read_text, shown_text
from ninja_builds import UA as NINJA_USER_AGENT
from poewiki import cargo_rows
from text_files import read_utf8, use_utf8_console, write_utf8

ROOT = Path(__file__).resolve().parent.parent
BUILDS = ROOT / "public" / "data" / "builds"
CRAFT = ROOT / "public" / "data" / "craft"
TREE_CACHE = ROOT / ".cache" / "poe2-tree"
TREE_REPOSITORY = "grindinggear/poe2-skilltree-export"
NINJA_BUILD_INDEX = "https://poe.ninja/poe2/api/data/build-index-state"

# The character every plan is for. Level 92 is what PoE 1's plans use too. Points: one per level after the first and 24
# from quests (poe2wiki.net, Passive Skill Tree); ascendancy points: 8, two per trial.
LEVEL = 92
PASSIVE_POINTS = (LEVEL - 1) + 24
ASCENDANCY_POINTS = 8
GEM_LEVEL = 20
# Gem levels kept: 20 and what "+N to Level of all ... Skills" lines add. Level 0 holds the figures that don't change.
GEM_LEVELS_KEPT = list(range(20, 41))
WIKI_LEVELS = list(range(20, 36))  # asked of the wiki, whose tables mostly end at 20: HigherLevels reads the rest from the game files
# A curse may be used at a lower level, which asks for less Intelligence. Lower ones don't reach a level 82 boss.
CURSE_LEVELS = [14, 16, 18, 20]
MONSTER_LEVEL = 82
# Base items a level 92 character crafts on. Higher bases need attributes a build off their colour can't reach.
HIGHEST_BASE_LEVEL = 80
ITEM_QUALITY = 20
# The item level (so the best tier) of each gear level the page offers.
GEAR_ITEM_LEVELS = {"starter": 55, "endgame": 75, "best": 82}

# GGG's skill type names -> the vocabulary's scope tags. A type missing here gives no tag, so a line about it
# (Detonators) never reaches a skill by mistake.
TYPE_TAGS = {
    "Attack": "attack", "Spell": "spell", "Projectile": "projectile", "Area": "area", "Melee": "melee",
    "Slam": "slam", "Strike": "strike", "Channel": "channel", "DamageOverTime": "dot", "Fire": "fire", "Cold": "cold",
    "Lightning": "lightning", "Chaos": "chaos", "Physical": "physical", "Duration": "duration",
    "SummonsTotem": "totem", "TotemsAreBallistae": "ballista", "Warcry": "warcry", "Herald": "herald", "Mark": "mark", "AppliesCurse": "curse",
    "Grenade": "grenade", "Plant": "plant", "Storm": "storm", "CreatesFissure": "fissure",
    "Nova": "nova", "Wind": "wind", "Hazard": "hazard", "ThrowsTrap": "trap",
}
# A skill of one of these types isn't the skill a build is planned around: it supports one, or its damage comes from
# something the engine has no figures for (a minion, a triggered spell).
NOT_MAIN_TYPES = {"Minion", "CreatesMinion", "Persistent", "HasReservation", "Warcry", "Herald", "Mark", "AppliesCurse",
                  "Meta", "Triggered", "InbuiltTrigger", "Blink", "Banner", "Companion", "CreatesCompanion", "Guard",
                  "SummonsTotem", "Offering", "Retaliation", "RequiresCharges", "ActiveBlock"}
BUFF_TYPES = {"Persistent", "HasReservation"}
NOT_BUFF_TYPES = {"Minion", "CreatesMinion", "Companion", "CreatesCompanion", "Meta", "Triggered"}
# A skill whose damage is only the poison of the hit it doesn't make.
POISON_ONLY_LINE = "Does not Hit, but Poisons targets as though Hitting them"
# Skills that can't simply be used again and again on a boss, each with why, from its own description. The search leaves
# them out unless the player names the skill, and the page then shows the reason: its damage per second is the damage of
# one use at the skill's speed, which such a skill doesn't reach.
SITUATIONAL_SKILLS = {
    "Hammer of the Gods": "each use needs 20 Glory, built by Heavy Stunning enemies",
    "Rain of Steel": "each use needs 40 Glory, built by Heavy Stunning enemies",
    "Spear of Solaris": "each use needs 20 Glory, built by inflicting Freeze, Shock or Ignite",
    "Nightmare": "each use needs 100 Glory, built by creating Shades",
    # Left with a note (2026-12-25): on a boss the corpse would be a minion, through Sacrifice (reviving undead minions stand in for corpses) or
    # Sacrificial Lamb II (living ones are "Detonatable"; whether they die no source says). A Skeletal Warrior has about 9,400 Life at level 82, a Brute 12,900.
    "Detonate Dead": "it needs a corpse, counted with the Life of a normal monster of the boss's level (33,000). On a boss alone you would use your own minions, "
                     "through Sacrifice or Sacrificial Lamb II, which have about a third of that",
    "Profane Ritual": "it needs a corpse",
    "Devour": "it needs a corpse or an enemy that can be Culled",
    "Lightning Warp": "it explodes only an enemy under the Cull threshold, or a Ball Lightning",
    "Snap": "each use consumes a Freeze, Shock or Ignite on the enemy",
    "Hexblast": "each use consumes a Curse on the enemy",
    "Living Bomb": "only one seed is active, and it explodes after a set amount of damage",
    "Duplicity": "it answers an enemy's hit",
    "Blade Vortex": "its blades come from Impales on the enemy",
    "Bone Cage": "its spikes hit only enemies that touch them",
    "Frost Wall": "its crystals hit only when they are broken",
    "Frozen Locus": "its crystal hits only when it is broken",
    "Elemental Sundering": "it needs a Freeze, Shock or Ignite on the enemy to consume, and only the hit for a Freeze is counted",
    "Tempest Bell": "each use needs 4 Combo, built by hitting with other attacks",
    "Shield Wall": "its walls hit only when they are shattered",
    "Incinerate": "it burns fuel gained by spending Mana on other skills",
}
# ---------- how often a skill hits one enemy ----------
# Of projectiles fired at the same time only one can hit a target, unless the skill says otherwise; those fired in sequence
# all can (poe2wiki.net/wiki/Projectile). So "Fires 9 Projectiles" alone isn't nine hits, and every other skill is one hit a use.
# An estimate for skills whose text gives everything but where their hits land: the boss's radius in metres.
BOSS_RADIUS = 1
# Skills channelled through stages and then released: (stages, more damage of the last stage). Their speed is one stage's,
# so a release is one hit of 1 + more in the time of that many uses.
STAGED_SKILLS = {"Flameblast": (10, 7.5), "Supercharged Slam": (3, 1.2), "Volcano": (4, 4.5), "Worldcutter": (3, 3)}
# The share of a skill's hits that reach a boss, where the character has to stand in the middle of them. Judged: about 6 of 10
# full charges of Flameblast, 2.5 seconds each before cast speed, for a boss that walks out of its 6 metres or makes you walk.
LANDED_SHARES = {
    "Flameblast": 0.6,
    # They go off a while after the bolt lands (1.5 and 0.6 seconds): three in four, as an Aftershock in public/build2gen.js.
    "Ice Shards": 0.75, "Siege Cascade": 0.75,
    # Spread over 4 metres, those of 1 metre that reach a boss of 1 metre: as Rain of Arrows below.
    "Hailstorm Rounds": 0.25,
}
# Skills with a second way to use them, planned beside the plain one so that the two can be compared: "Flameblast can target a Solar
# Orb to be centred on the Orb instead of your location" (Solar Orb's text). The orb is put on the boss, so every blast counts.
# Only the base of the weapon grants it, at no mana. It ignites enemies "very close" to it: half the fight, judged.
# Skills that do more from Blood Stance: the later part of the page's text that says what, and how the stance is entered. Cyclone keeps it for 6
# seconds of spinning ("Blood and Sand enhancements last 6 seconds"). The opener is the one players use on a boss, Parry, Engage, then Gladiator's
# Prowess or Bloodied Blade; its 2 seconds are judged. Sand Stance's disks aren't counted: how fast they fly past the boss is in no source. Neither
# are the forms used once per stance (Perforate, Worldcutter, Charged Slash...): getting ready for one use takes as long as another use would.
# Skills whose strikes aren't alike: what each use in a row does, as {"part": the heading of the gem's text its damage stands under (none: the skill's own),
# "hits", "both": both weapons hit when dual wielding, "less": where its "% less Attack Speed" stands, when not under its own heading}, and "besides":
# a part that comes with it. "set": its place in the game files, where the text has no number. The planner's use is the average of them. "together": one use makes them all. "final": the last one is a Final Strike that
# can be repeated.
STRIKE_SEQUENCES = {
    "Ice Strike": {"final": True, "strikes": [{}, {}, {"part": "Third Strike"}]},
    "Primal Strikes": {"final": True, "strikes": [{}, {}, {"part": "Final Strike"}], "leaves": "Inflict Elemental Exposure on Hit, lowering Total Elemental Resistances by 50%"},
    "Tempest Flurry": {"final": True, "strikes": [{}, {}, {"hits": 3, "less": "Third Strike"}, {"part": "Fourth Strike"}]},  # "the third use Strikes three times"
    "Haemorrhage": {"final": True, "strikes": [{"both": True}, {}, {"part": "Final Strike", "set": 1, "both": True}]},
    "Shadow Assault": {"final": True, "strikes": [{"both": True}, {}, {"both": True, "besides": "Shade Dash"}]},
    "Rapid Assault": {"together": True, "lastBleeds": True, "strikes": [{}, {}, {}, {}, {}, {"part": "Final Strike"}]},  # "six rapid stabs", the last of which inflicts Bleeding
    "Earthrend": {"together": True, "strikes": [{}, {"part": "Eruption"}]},  # the fissure, and the blade that comes up at its end
    # Aimed so that the spike at the end of the wave comes up under the boss. Of the 8 bursts on the way one is counted.
    "Glacial Cascade": {"together": True, "strikes": [{}, {"part": "Final Burst"}]},
}
# Second skills that hit by themselves, used beside another attack. Tempest Bell: 4 Combo, one for each Strike that hits, then the bell takes 10 hits
# or stands 6 seconds, and rings at most every 0.3 seconds. One bell at a time is counted. Volcanic Fissure: fissures last 12 seconds, and every other Slam
# makes each one under it Aftershock ("can now hit the same target multiple times if multiple fissures aftershock underneath them", patch 1.0.0, on
# poe2db.tw/us/Volcanic_Fissure); the planner chooses how many to keep there.
BELL = {"combo": 4, "hits": 10, "seconds": 6, "every": 0.3}
FISSURES_KEPT = (1, 2, 3, 4, 6, 8)
# The other way round: a plain Slam beside a skill that leaves Molten Fissures, only to make them Aftershock. Its own damage, at gem level 1, isn't counted.
# Any Slam does it; these have no cooldown. The planner chooses the share of the time that goes into it.
FISSURE_SETTERS = {"Volcanic Fissure": "Earthquake", "Fury of the Mountain": "Furious Slam"}
SLAMMING_SHARES = (0.2, 0.35, 0.5, 0.65)
# The same with Buried Blades: Blade Plunge explodes "all Buried Blades", so Earthrend leaves them there first. A blade lies 8 seconds, 12 of them at most.
BLADE_SETTERS = {"Blade Plunge": "Earthrend"}
BURYING_SHARES = (0.35, 0.5, 0.65, 0.75)
# Buried Blades left by one use. near: of those, how many come up under the boss when no other skill puts them there: Blade Plunge's three fissures
# run off in three directions. Judged, as is the share of the blades put there by another skill that the boss still stands over (lands).
BLADE_SKILLS = {"Earthrend": {"perUse": 1}, "Blade Plunge": {"perUse": 3, "near": 1, "lands": 0.75}}
# Slams that leave Jagged Ground. lands: the share of it the boss still stands on, judged as for an Aftershock. byRage: only the uses that spend Rage do.
JAGGED_SKILLS = {"Earthquake": {"lands": 0.75, "detonates": "Aftershock"}, "Furious Slam": {"lands": 0.75, "byRage": True}}
STANCES = {"Cyclone": {"name": "Cyclone from Blood Stance", "part": "Blood-Enhanced", "seconds": 6, "enterSeconds": 2, "entry": "Gladiator's Prowess", "opener": "Parry, Engage, then Gladiator's Prowess or Bloodied Blade"}}
WAVE_EVERY = re.compile(r"Sends out 1 wave every ([\d.]+) seconds in a spiral")
SET_UPS = {"Flameblast": {"with": "Solar Orb", "name": "Flameblast on a Solar Orb", "weapon": "Staff", "seconds": 10, "ignites": 0.5}}
# Spells that gather before they fly: (how many gather, % more damage for each one before it, seconds they hover after the last cast).
# The next lot is counted from when this one leaves: casting sooner would hold it back ("Recasting this spell resets the duration").
GATHERING_SKILLS = {"Ember Fusillade": (10, 5, 1.3)}
# Skills whose first part has no damage of its own in the wiki's text: the part that deals it.
DAMAGE_PARTS = {"Ember Fusillade": "Explosion"}
# Attacks whose damage stands in a later part of the text: the part counted ("part", with its place among the skill's stat sets in the
# game files, which hold the multiplier of every level), and parts of the same use counted with it ("also": place -> how many hits).
# Crossbow ammunition is two skills: the gem loads the clip, and the one named like it without "Ammo" fires it.
# "fragments": hits of one use that count as a single larger one (poe2wiki.net/wiki/Merging). "burst": it fires the whole clip at
# once and loads the bolts one by one while you do something else.
# Of the bombs a Cluster Trap throws in a circle and the small explosions around a Freezing Trap, the share that reaches a boss: judged, as no source
# says how far from the trap they go off.
SCATTERED_LAND = 0.5
PART_SKILLS = {
    "Armour Piercing Rounds": {"part": "Projectile", "set": 0},
    "Elemental Sundering": {"part": "Cold", "set": 1},
    "Explosive Shot": {"part": "Projectile", "set": 0},
    "Fragmentation Rounds": {"part": "Projectile", "set": 0, "fragments": 10},
    "Frozen Locus": {"part": "Explosion", "set": 1},
    "Galvanic Rounds": {"part": "Projectile", "set": 0},
    "Glacial Bolt": {"part": "Projectile", "set": 0},
    "Hailstorm Rounds": {"part": "Impact", "set": 0, "burst": True},
    # Traps are two skills as well: the gem throws the trap, and the one named like it without "Throw" goes off.
    "Cluster Trap": {"part": "Trap", "set": 0, "also": {1: 15 * SCATTERED_LAND}},
    "Concussive Trap": {"part": "Shockwave", "set": 0},
    "Electrocution Trap": {"part": "Electrocution Trap", "set": 0},
    "Fire Trap": {"part": "Fire Trap", "set": 0},
    "Freezing Trap": {"part": "Primary Explosion", "set": 0, "also": {1: 8 * SCATTERED_LAND}},
    "Null Trap": {"part": "Null Trap", "set": 0},
    "Poison Trap": {"part": "Gas Cloud", "set": 0, "cloud": True},
    "High Velocity Rounds": {"part": "Projectile", "set": 0},
    "Ice Shards": {"part": "Shard", "set": 1, "mostPerSecond": 16 / 1.5},  # at most 16 lie there, and each takes 1.5 seconds to arm
    "Incendiary Shot": {"part": "Projectile", "set": 0, "fragments": 10},
    "Permafrost Bolts": {"part": "Projectile", "set": 0, "fragments": 10},
    "Plasma Blast": {"part": "Projectile", "set": 0},
    "Rapid Shot": {"part": "Projectile", "set": 0},
    "Rolling Slam": {"part": "Second Slam", "set": 2, "also": {1: 1}},
    "Shockburst Shards": {"part": "Projectile", "set": 0, "fragments": 8},
    "Siege Cascade": {"part": "Explosion", "set": 1, "also": {0: 1}},
    "Stormblast Bolts": {"part": "Impact", "set": 0},
    "Tempest Bell": {"part": "Impact", "set": 1},
}
# Of a shot's fragments, the share that hits a boss: judged. A player reports (2026-12-25, of last league's Galvanic Shards) that most do when you stand next to it.
FRAGMENTS_LAND = 0.75
# Attack and spell gems no build is planned around, each with why. The page lists them; a gem that is neither here nor planned is
# reported by the build as "not looked at yet".
_SHIELD = "attacks made with a shield aren't planned yet"
LEFT_OUT_SKILLS = {
    **{name: "it does no damage of its own but makes other attacks stronger, and is tried beside the skills it helps" for name in
       ("Barrage", "Charged Staff", "Ice-Tipped Arrows", "Mantra of Destruction", "Shock and Awe")},
    "Echoing Strikes": "it repeats a Strike in other places than the Strike's own, and no source says whether a boss is hit there too",
    "Eclipse": "each use needs 100 Glory, which only gaining Darkness gives",
    "Detonate (skill)": "it sets off traps by hand, which an enemy walking into them does as well",
    "Weaver's Trap": "it throws the traps put in it together, and no source says what that does to their cooldowns",
    "Resonating Shield": _SHIELD, "Shield Charge": _SHIELD,
    "Flame Wall": "what it is used for, the damage it adds to projectiles that pass through it, isn't counted yet",
    "Unearth": "its minions come from corpses",
    "Spearfield": "no source says how many of its spears an enemy sets off",
    "Sandblast": "each use needs 100 Glory",
    "Walking Calamity": "each use needs 50 Glory",
    "Hand of Chayula": "it does what other gems put in it do",
    "Pounce": "it does what other gems put in it do",
    "Slicing Winds": "it needs charges in a way that isn't modelled yet",
}
# Spells only an item grants that a build can be planned around. Left out: Shard of Winter, Crushing Earth, Coiling Bolts and Soulrend
# (parts or stages the text doesn't settle), Power Siphon (culls), and those that need corpses or minions.
GRANTED_SPELLS = ["Bone Blast", "Chaos Bolt", "Enervating Nova", "Firebolt", "Freezing Shards", "Lightning Bolt", "Reap"]
# "Its own Attack time, which ... cannot be modified".
FIXED_SPEED_SKILLS = {"Supercharged Slam"}
# Skills whose first hit on an enemy is a stronger one: that hit is certain, whatever else lands. (more damage, %)
FIRST_HIT_SKILLS = {"Eye of Winter": 400}
# One at a time, hitting by itself for a while: (hits a second on the boss, seconds). Using it again sooner adds nothing.
LASTING_SKILLS = {
    "Firestorm": (5 * (min(1, (1 + BOSS_RADIUS) / 3)) ** 2, 6),  # an impact of 1 m every 0.2 s, anywhere in 3 m
    "Rain of Arrows": (12.5 * (min(1, (0.7 + BOSS_RADIUS) / 3.6)) ** 2, 39 * 0.08),  # 39 arrows of 0.7 m, one every 0.08 s, in 3.6 m
    "Thunderstorm": (1 / 0.7, 12),  # a strike every 0.35 s, but each enemy only once in 0.5 s: every second one
    "Orb of Storms": (1 / 4, 12),  # its own bolts only
    # Its cloud: "A target can only be affected by a single Necrotic Poison from gas clouds at a time" (poe2db.tw/us/Necrotic_Poison). How often it is
    # inflicted again isn't stated: twice a second keeps it up.
    "Poison Trap": (2, 8),
}
# Channels that fire a group in sequence: how many hits, each taking one use.
SEQUENCE_SKILLS = {"Oil Barrage": 3}
# Spreads whose text says several can hit the same target, counted at their most, from right beside the boss: decided by the site's
# owner (2026-12-25), as a player who stands further off can turn the number down in Path of Building.
# Freezing Shards: "Multiple Projectiles can hit the same enemy" (its description in the game).
SPREAD_SKILLS = {"Ethereal Knives": 12, "Whirling Blades": 20, "Freezing Shards": 5}
# What one more projectile is worth on one enemy. "spread": one more of those above; "repeats": "for each additional projectile the skill is given" it
# repeats; "gathers": the Embers waiting may be that many more. For any other skill it is nothing, as only one of a group can hit a target.
MORE_PROJECTILES = {**{name: "spread" for name in SPREAD_SKILLS}, "Freezing Salvo": "repeats", "Ember Fusillade": "gathers"}
# Channels whose recovery after the release is taken as cut short, by a dodge roll for example: assumed (the site's owner, 2026-12-25), not measured.
CANCELLED_RECOVERY = {"Flameblast", "Gathering Storm"}
_CANCELLED = "the recovery after the release, taken as cut short"
# Uses that come by themselves, a second: a Seal every 0.75 seconds, each a repeat.
FREE_REPEATS = {"Freezing Salvo": 1 / 0.75}
# Channels held down for as long as wanted: their wind-up is paid once, not at every hit.
HELD_CHANNELS = {"Flame Breath", "Blade Vortex"}
_FRAGMENTS = "how many of a shot's fragments hit the boss: 3 in 4 (most of them do from right beside it)"
# Skills whose hits rest on the estimates above, with what was reckoned: the page says so.
ESTIMATED_HITS = {
    "Flameblast": "how many full charges reach a boss: 6 in 10, as you stand in the middle of the blast (a Solar Orb can take your place), and of " + _CANCELLED,
    "Gathering Storm": _CANCELLED,
    "Volcanic Fissure": "how many of its Molten Fissures lie under the boss when they Aftershock: 3 in 4",
    "Fury of the Mountain": "how many of its Molten Fissures, sent off in random directions, lie under the boss when they Aftershock: half",
    "Glacial Cascade": "where the wave ends: its last spike, three times as strong, is taken to come up under the boss",
    "Firestorm": "how many of its bolts, spread over 3 metres, land on a boss 2 metres wide",
    "Rain of Arrows": "how many of its arrows, spread over 3.6 metres, land on a boss 2 metres wide",
    "Hailstorm Rounds": "how many of its bolts, spread over 4 metres, land on a boss 2 metres wide",
    "Ice Shards": "how many shards the boss sets off: 3 in 4, each as soon as it is armed",
    "Siege Cascade": "how many of its delayed explosions the boss is still standing in: 3 in 4",
    "Fragmentation Rounds": _FRAGMENTS, "Incendiary Shot": _FRAGMENTS, "Permafrost Bolts": _FRAGMENTS, "Shockburst Shards": _FRAGMENTS,
    "Ethereal Knives": "how many knives hit: all of them, 12 or 16 with two daggers, thrown from right beside the boss",
    "Freezing Salvo": "how long its repeats take, one for each Seal and each extra projectile: no time, as no source says",
    "Freezing Shards": "how many shards hit: all 5, from right beside the boss",
    "Earthquake": "how many of its Aftershocks, 4 seconds after the Slam, still find the boss there: 3 in 4",
    "Earthrend": "where the fissure ends: its blade is taken to come up under the boss",
    "Blade Plunge": "how many Buried Blades explode under the boss: one of its own three, and 3 in 4 of those another skill left there",
    "Whirling Blades": "how many knives hit: all 20, though they fly in every direction",
    "Cluster Trap": "how many of its 15 bombs, thrown in a circle, go off under the boss: half",
    "Freezing Trap": "how many of its 8 small explosions reach the boss: half",
}
# Skills that do more than is counted, by an amount no source gives. Their damage is the least they do; the page says why.
UNCOUNTED_HITS = {
    "Firebolt": "its explosion deals the same damage again, and no source says whether the enemy hit by the bolt takes both",
    "Explosive Shot": "its explosion deals the same damage again, and no source says whether the enemy hit by the bolt takes both",
    "Fragmentation Rounds": "against a Frozen enemy it sets off a far stronger explosion",
    "Galvanic Rounds": "its beams deal the same damage as the bolt, and no source says whether they reach the enemy that was hit",
    "Glacial Bolt": "its walls explode when they are broken",
    "High Velocity Rounds": "it deals more damage to an enemy whose Armour is Fully Broken",
    "Ice Shards": "a shard that lies armed for 2 seconds deals up to 400% more damage, and the bolt itself may hit too",
    "Incendiary Shot": "Heat from Rapid Shot doubles its ignites, and each fragment makes them last longer",
    "Plasma Blast": "it explodes again when it hits a wall",
    "Shockburst Shards": "its fragments set off pulses on a Shocked or Electrocuted enemy",
    "Siege Cascade": "it deals double damage to an Immobilised enemy",
    "Stormblast Bolts": "the bolts left in the ground explode for far more when another skill detonates them",
    "Tempest Bell": "hits on the bell make it ring, with a shockwave each time",
    "Ball Lightning": "it hits again every 0.2 seconds while it passes the enemy",
    "Stampede": "its closing Slam (374%) and the Jagged Ground that explodes with it aren't counted: no source says how long the run takes",
    "Entangle": "its vines deal damage besides",
    "Eye of Winter": "more of its 20 shards a second can hit",
    "Falling Thunder": "with Power Charges it fires 3 projectiles for each, and only one is counted",
    "Forge Hammer": "a Warcry makes its hammer release Molten Fissures",
    "Frost Darts": "it fires 3 projectiles, and more than one may hit",
    "Lightning Conduit": "an enemy another skill has Shocked draws 2 more bolts and takes more damage",
    "Magnetic Salvo": "it fires up to 8 missiles at bolts and arrows left by other skills",
    "Oil Barrage": "its long recovery is counted whole, though it may be cut short, and Power Charges aren't counted",
    "Orb of Storms": "every spell cast near it fires another bolt",
    "Pestilent Volley": "more than one of its 6 knives may stick and explode",
    "Spark": "its sparks live 2 seconds and can hit the same enemy once a second",
    "Supercharged Slam": "it releases an Aftershock for each stage, and no source says how many reach the enemy",
    "Toxic Growth": "more than one of its pustules may hit, and they burst later",
    "Primal Strikes": "a Shock from another skill calls a spirit with each strike and a stampede with the last",
    "Rapid Assault": "its spearheads explode when a Detonator skill sets them off, for 546% each",
    "Shadow Assault": "Shades made before repeat the dash",
    "Haemorrhage": "it makes Bleeding another skill has inflicted run faster",
    "Tempest Flurry": "its last strike Shocks harder than the others",
    "Glacial Cascade": "more than one of its 8 bursts may hit, and the last deals 345% more to a Frozen enemy, whom it thaws",
    "Volcano": "its projectiles deal damage besides the eruption",
    "Worldcutter": "its own attack time is counted for each stage, and may be the whole channel's",
    "Concussive Trap": "it deals far more to a Frozen enemy, and fires 3 projectiles at an Ignited one",
    "Null Trap": "its Grasp of Darkness deals damage when the boss is Immobilised",
    "Poison Trap": "its cloud explodes when a Detonator skill hits it",
    "Whirlwind Lance": "its whirlwinds deal damage when you enter them",
}
# ---------- charges, Infusions, Rage and animal forms ----------
def tidy(value):
    """A number as the files store it: no needless ".0" and at most three decimals."""
    rounded = round(value, 3)
    if rounded == int(rounded):
        return int(rounded)
    return rounded


# How many charges each table below goes to: more than any build here holds.
MOST_CHARGES_LISTED = 12


def by_charges(plain, charged):
    """[a use's figure without charges, with 1, with 2, ...]"""
    return [tidy(plain)] + [tidy(charged(count)) for count in range(1, MOST_CHARGES_LISTED + 1)]


def eviscerate_hits(count):
    """3 strikes a charge, each 5% stronger for every strike before it in the same use."""
    strikes = 3 * count
    return strikes + 0.05 * strikes * (strikes - 1) / 2


# What a use does with the charges it consumes, from the skill's own text. hits and time are in plain uses: hits[2] is the
# damage of a use with 2 charges over that of one hit, time[2] how long it takes over the plain use. needs: it can't be used
# without one. notGained: "You cannot gain ... while using this Skill". strikes: its hits come a fraction of a second apart.
# opener: what a player does once, before the first use, to hold every charge the build can. Eviscerate's is Parry, then Engage, which consumes
# Parried for a Frenzy Charge (poe2wiki.net/wiki/Engage). A Greentusk on the weapon swap keeps Parried on the enemy, so it goes on giving them:
# all four players' builds looked at carry one. Counted at the maximum at a player's word, 2026-12-25. Two seconds for it, judged.
# rage: Engage carries the support Rage III (5 Rage a melee hit) in the same four builds, so the maximum of Rage is there too.
SPENDING_SKILLS = {
    "Eviscerate": {"kind": "frenzy", "needs": True, "strikes": True, "notGained": "frenzy", "opener": {"text": "Parry and Engage, from a Greentusk on the weapon swap, until you hold all your charges", "seconds": 2, "rage": True},
                   "hits": by_charges(0, eviscerate_hits), "time": by_charges(1, lambda count: 3 * count / 5.8)},
    # A thrust of 598% and a serpent of 398% for each charge.
    "Wind Serpent's Fury": {"kind": "frenzy", "needs": True, "hits": by_charges(0, lambda count: 1 + count * 398 / 598)},
    "Spiral Volley": {"kind": "frenzy", "hits": by_charges(1, lambda count: 2 * (1 + 0.6 * count))},
    "Flicker Strike": {"kind": "power", "strikes": True, "notGained": "power",
                       "hits": by_charges(1, lambda count: 1 + 2 * count), "time": by_charges(1, lambda count: 1 + 2 * count / 2.85)},
    # The slam, and one of its projectiles.
    "Falling Thunder": {"kind": "power", "hits": by_charges(1, lambda count: 1 + 2 * (1 + 0.5 * count))},
    "Arc": {"kind": "lightningInfusion", "one": True, "hits": [1, 2]},
    # Twice the bolts, each with twice the damage, over 4.5 metres instead of 3.
    "Firestorm": {"kind": "fireInfusion", "one": True, "hits": [1, tidy(4 * (3 / 4.5) ** 2)]},
}
# Spells whose infused use deals other damage: the infusion, the heading of that part in the spell's text, and how much longer
# the cast is, in seconds. Their damage is read from the text (infused_base).
INFUSED_SPELLS = {
    "Comet": ("fireInfusion", "Fire-Infused", 0),
    "Ice Nova": ("coldInfusion", "Cold-Infused", 0),
    "Spark": ("coldInfusion", "Cold-Infused", 0.5),
}
# Attacks that spend Rage for a stronger hit: (points, the stronger hit over the plain one).
RAGE_SKILLS = {"Furious Slam": (10, 398 / 254)}
# What each animal form gives while its skills are used (poe2wiki.net/wiki/Shapeshift). A Bear's Endurance Charges for Rage
# spent are the engine's (public/build2gen.js, rageFigures); the Wyvern's faster energy shield recharge isn't counted.
FORM_TYPES = {"Bear": "bear", "Wolf": "wolf", "Wyvern": "wyvern"}
FORM_LINES = {
    "bear": ["+10 to Armour per Level", "+30% of Armour also applies to Elemental Damage"],
    "wolf": ["30% increased Movement Speed"],
    "wyvern": [],
}
# Second skills used for the charges they leave: what they give and what sets it off. Used at gem level 1, as nothing they
# give grows with the level, which keeps their cost and requirements low.
#   crit: the next critical hit on the marked enemy. spells: a bolt every "each" seconds and one for every spell, "count" in all.
#   damage: once the enemy has taken this many times its ailment threshold. Without a trigger: after "seconds".
HELPER_SKILLS = {
    "Sniper's Mark": {"gives": "frenzy", "amount": 3, "trigger": "crit"},  # "Unique monsters grant 3 Frenzy Charges"
    "Frost Bomb": {"gives": "coldInfusion", "amount": 1, "seconds": 4},
    "Orb of Storms": {"gives": "lightningInfusion", "amount": 1, "trigger": "spells", "seconds": 12, "count": 6, "each": 4},
    "Living Bomb": {"gives": "fireInfusion", "amount": 1, "trigger": "damage", "seconds": 15, "thresholds": 2},
}
HELPER_LEVEL = 1
# Second skills used for what they do to the boss or for the character, at gem level 20: what they are worth, and the seconds between two uses.
# Frost Bomb's Exposure starts at 30% and grows to 50% while it pulses: 40%, halfway, is counted (10 more than any other Exposure). It lasts 8 seconds,
# and a bomb below gem level 18 can't put it on a monster of an endgame level. Its Infusion comes with it.
# Sigil of Power: four stages as sigilUptime in public/build2gen.js counts them, put down again when it ends.
FROST_BOMB = {"name": "Frost Bomb (gem level 20)", "gives": "coldInfusion", "amount": 1, "lasts": 8, "leaves": "its Exposure and a Cold Infusion",
              "e": [{"kind": "flag", "stat": "exposure"}, {"kind": "flat", "stat": "exposureAdded", "value": 10}]}
# Marks that leave a buff when the marked enemy is Frozen or Electrocuted: {name: (the type gained, the line that says how much)}. Counted
# for the first use after an opener, in a build that has them. The planner is never offered them: a boss must be Frozen or Electrocuted
# for it first, which isn't worked out.
BUFFING_MARKS = {
    "Freezing Mark": ("cold", re.compile(r"^Buff grants (\d+)% of damage Gained as Cold damage$")),
    "Voltaic Mark": ("lightning", re.compile(r"^Buff grants (\d+)% of damage Gained as Lightning damage$")),
}
# Warcries shouted beside the main skill: how much of the enemies' Power empowers one attack, the most Power counted, the kind of
# skill it empowers, and the form it is used in ("Empowers one Attack per 10 enemy Power in range, counting up to 50 Power").
# They are used at gem level 20, since what they give grows with it. Left out: Ancestral Cry (needs 100 Glory), Fortifying Cry
# (needs a shield, and Guard isn't counted), Ferocious Roar (Rage and another Warcry inside it).
WARCRIES = {
    "Infernal Cry": {"perPower": 10, "mostPower": 50, "empowers": "attack"},
    "Seismic Cry": {"perPower": 10, "mostPower": 50, "empowers": "slam"},
    "Arctic Howl": {"perPower": 5, "mostPower": 50, "empowers": "attack", "form": "wolf"},
}
EMPOWERED_LINE = re.compile(r"^Empowered Attacks (?:Gain|deal) ")
# Spirit buffs neither counted nor suggested, each with why.
BUFFS_LEFT_OUT = {
    # Players' verdict (2026-12-24): a build whose boss lives long enough for it is short of damage, so no real endgame
    # build counts on it. Its cull needs the enemy near you for 31 seconds.
    "Attrition",
}
# What a Spirit buff is worth on average, where its text needs a judgement: (pattern of its line, kind, stat, tags, the
# share of the line's number counted). Judged low on purpose. Every other buff is listed on the page, not counted.
BUFF_JUDGEMENTS = {
    # Up to 3 stages, all lost when hit: one stage on average in a fight where hits come.
    "Wind Dancer": (r"([\d.]+)% more Evasion Rating per stage", "more", "evasion", [], 1),
    # One random element of the three at a time, so a third of the bonus for a build of one element.
    # One stack every so often for 6 seconds: the stacks there at once, while the boss stays in your Presence (4 metres; three quarters
    # of the time, judged).
    "Withering Presence": (r"Withers enemies in your Presence every ([\d.]+) seconds", "flat", "witherStacks", [], lambda seconds: 0.75 * 6 / seconds),
    "Elemental Conflux": (r"([\d.]+)% more damage with the affected Element", "more", "damage", ["elemental"], 1 / 3),
    # Always on while the buff is.
    "Herald of Blood": (r"([\d.]+)% increased Magnitude of Bleeding you inflict", "increased", "ailmentMagnitude", ["bleed"], 1),
}
# Buffs whose every line the reader takes whole, and which are always on: their effects are read like any other piece's.
# Banners: what their aura grants holds for the share of the fight one stands ("banner" in public/build2gen.js).
BANNERS = {"War Banner", "Defiance Banner", "Dread Banner"}
BANNER_GRANTS = "Aura grants "
READ_BUFFS = {"Berserk", "Eternal Rage", "Charge Regulation", "Archmage", "Grim Bargain"}
# Texts of a support that cost something. One that can't be read hides a price, so the planner leaves the support out.
HARMLESS_LINES = re.compile(r"^(?:Cannot inflict (?:Elemental Ailments|Bleeding|Ignite)|Cannot (?:Ignite|Freeze|Shock)"
                            r"|[\d.]+% more Movement Speed penalty while using Supported Skills"
                            r"|(?:Chain|Pierce) .*|.*\b(?:Stun|Freeze|Electrocute|Immobilisation|Pin) [Bb]uildup)$")


# Passives that cost something the engine can't count, though the rest of their text is read (a keystone with unread text is
# left out anyway). The planner never takes one by itself.
# Sanguimancy (skills also cost Life) isn't here: every Blood Mage has it.
HIDDEN_COST_PASSIVES = {
    "The Storm Lord": "Lightning damage no longer Shocks", "Defensive Styles: Restraint": "Rage has 30% less effect",
    "Path Seeker: Path of the Warrior": "the planner can't start from two classes", "Path Seeker: Path of the Sorceress": "the planner can't start from two classes",
    "Lucid Dreaming: Choice of Mana": "the purple Flames that count are gone", "Lucid Dreaming: Choice of Life": "the purple Flames that count are gone",
    "Vaal Pact": "life recovers only by leech",
    "Cannons, Ready!": "totems wait for the character to fire a projectile attack",
    "Ancestral Bond": "each totem reserves 75 Spirit",
    "Eternal Youth": "flasks recover half as much Life, and the recharge stops at every hit",
    "Event Horizon": "chaos skills cost 3% of Life and Energy Shield",
    "Patient Barrier": "Energy Shield starts recharging later",
    "Lethal Venom": "poisons can't be stacked as usual",
    "Eternal Life": "Life can't be recovered behind an Energy Shield",
    "Eldritch Empowerment": "every spell costs 5% of the Energy Shield",
    "Phased Form": "the damage prevented is taken 4 seconds later",
    "Furious Wellspring": "every skill costs 5 Rage",
}
# Why an ascendancy's notable, or some of its lines, isn't counted: shown with the plan. main() stops when one with an uncounted line
# has no reason here, so none can go unnoticed. Rules and numbers: poe2wiki.net's page for each skill or mechanic.
NEEDS_KILLS = "it works on kills, and the damage here is worked out for one boss"
OWN_MINION = "a minion or Companion beside the main skill isn't planned, and what it hits for would need gems and gear of its own"
NEEDS_STUN = "how often a boss is stunned, frozen, electrocuted or pinned isn't worked out"
OWN_THROW = "it gives a skill of its own to use, not a help to the main one"
IMMOBILISES = "it needs Freeze or Electrocute, and how often a boss is either isn't worked out"
FOR_DEFENCE = "it changes how a hit is taken in a way the survival figure doesn't have yet"
WHY_NOT_COUNTED = {
    # Witch
    "Loyal Hellhound": OWN_MINION, "Loyal Pack": OWN_MINION, "Vassal of K'Tash": OWN_MINION,
    "Blood Barbs": "Exsanguinate is a skill of its own, not a help to the main one",
    "Whispers of the Flesh": "it takes 15% of the boss's life once, which isn't damage per second",
    "Dominion of Blood": OWN_MINION, "Sanguine Tides": "Blood Reservoir deals what was leeched, and its leech goes on at full life, which isn't worked out",
    "Grasping Wounds": FOR_DEFENCE, "Eternal Life": FOR_DEFENCE,
    "Eldritch Empowerment": "whether the Energy Shield lasts through what every cast takes isn't worked out",
    # Ranger
    "Called Shots": "Marks aren't planned; Bullseye counts as if one were set off every 8 seconds",
    "Mirage Deadeye": "the Mirage uses attacks of its own sockets, which aren't planned",
    "Relentless Pursuit": "slows on you aren't counted", "Running Assault": "stuns on you aren't counted",
    # Mercenary, Duelist
    "Formative Years: Pit Fighter": "Blood Loss and the Leech from it aren't worked out", "Formative Years: Slumborn Cunning": NEEDS_STUN,
    "Defensive Styles: Restraint": FOR_DEFENCE, "Defensive Styles: Abundance": "Leech that goes on at full life isn't worked out",
    "Traditions of Combat: Karui Artefacts": "the Life counts; damage from Life costs and Guard from a Mana Flask don't",
    "Traditions of Combat: Vaal Artefacts": "Leech from Fire damage isn't worked out", "Traditions of Combat: Maraketh Artefacts": "Wind Blades aren't worked out",
    "Forged in Pain": "it needs strikes and slams in turn, and one skill is planned",
    "Myriad Flurry": "whether one slam reaches several Tempests isn't in any public source", "Avalanche": "where the slam it sets off lands isn't in any public source",
    "One with Winter": IMMOBILISES, "The Storm Lord": IMMOBILISES, "Deadly Current": "whether one attack reaches both Conduits isn't in any public source",
    "Bannerlord": "a banner's aura counts as usual; what this adds to it (runes, whirlwinds, blood fields, a curse) isn't worked out",
    "Infernal Covenant": "the Life, Mana or Energy Shield the Covenant drains isn't in the public tables",
    "Lucid Dreaming": "which Flames of Chayula you pick up on a boss isn't counted, but for the purple ones", "Threads of Chaos: Weaving Lightning": "shock from Chaos damage isn't worked out",
    "Threads of Chaos: Unravelling": "what it makes of Chaos damage changes as you fight", "Brew Concoction": OWN_THROW,
    "Path Seeker": "the tree planner starts from one class only", "Into the Shadows": "it waits for you to be hit, and Shades aren't planned",
    "The Grand Heist": "what it gives is set up by the player and isn't planned", "Target: Cadigan's Forge": "Runic Ward skills and Leylines aren't planned",
    "Manifold Master": "the plan uses one weapon set, so one free Weapon Mastery counts and the third set doesn't",
    "Oathsworn": "the Shrine's buff is a random one", "Esteemed Mentor": OWN_MINION, "Glorious Entrance": "the Chariot needs Glory and rides past the boss",
    "Righteous Bastion": FOR_DEFENCE,
    "Honourbound": "its Valour counts; Honourbound Blade's waves, 8 or so for every 40 Valour, don't",
    # Shadow
    "Marked for Death": NEEDS_STUN, "First Blood": "a boss sees through Stealth at once, and Shades miss their echoes too often to count on (poe2wiki.net/wiki/Shade)",
    "Soul Collector": NEEDS_KILLS, "Prospero's Blade": "the coins' modifiers are random", "Reaper's Touch": "the cull part: " + NEEDS_KILLS,
    "Lethal Venom": "poisons can't be stacked as usual, and Necrotic Poison isn't worked out",
    "Target: The Lord's Labyrinth": "what its Dart Traps deal isn't counted", "Expert Planning": "a second use saved up gives a burst, not more damage per second",
    "Leave No Trace": "whether a skill is set off by a Detonator isn't worked out", "Target: Maligaro's Workshop": "Impale isn't counted",
    # Warrior
    "Jade Heritage": "its Jade counts as kept; Encase in Jade would spend it for a moment's Guard",
    "Colossal Capacity": "it is room in the inventory", "Crushing Impacts": NEEDS_STUN, "Mountain Splitter": "its aftershocks land beside the first one, not on the same boss",
    "Imploding Impacts": "what Armour below 0 adds isn't in any public source", "Answered Call": OWN_MINION,
    "Living Weapon": OWN_MINION, "Against the Anvil": "the channelling between fights and what it leaves for the boss isn't worked out",
    # Sorceress
    "Force of Will": "it grows as mana runs out, and the plans keep mana up", "Heavy Snows": "slows on the boss aren't counted",
    "Shaper of Storms": "its shocks count; chills only slow, which isn't counted",
    "Multiplying Squalls": "how many of a skill's storms can stand on one boss is counted as the gem has it",
    "Unbound Encore": "Time Snap comes back after 32 seconds, longer than the fight counted", "Apex of the Moment": "slows on the boss aren't counted",
    "Quicksand Hourglass": "its bonus comes for a moment every few seconds, and when the gem doesn't say", "Footprints in the Sand": "going back in time is up to the player",
    "Phased Form": "the damage prevented is taken 4 seconds later", "Ultimate Command": "a pinnacle boss resists being frozen in time",
    "Baryanic Leylines": "Time-Lost jewels aren't planned", "The Fourth Teaching": "it holds on low Energy Shield only",
    "Instruments of Power": "a focus beside a staff isn't planned",
    **{name: "the djinn and their Command skills aren't planned" for name in (
        "Navira's Well", "Kelari's Malediction", "Barya of Ruzhan", "Kelari's Judgement", "Barya of Navira", "Navira's Fracturing", "Navira's Oasis",
        "Kelari's Deception", "Ruzhan's Fury", "Barya of Kelari", "Ruzhan's Reckoning", "Ruzhan's Gambit")},
    # Huntress
    "Azmeri Brew": "life flasks aren't counted", "Elemental Surge": "Surges explode where a projectile's flight ends, which needn't be the boss",
    "Surging Avatar": "Surges explode where a projectile's flight ends, which needn't be the boss",
    "Idolatry": "Idols in sockets aren't planned", "The Mhacha's Gift": "Owl Feathers are spent by dodging, which is up to the player",
    "Primal Bounty": "Owl Feathers are spent by dodging, which is up to the player", "The Natural Order": OWN_MINION,
    "Vivid Stampede": "it needs 10 metres walked for each Stag", "The Catha's Guidance": "it needs 10 metres walked for each Stag", "Wild Protector": OWN_MINION,
    "Corrupted Lifeforce": "Blood Boil doesn't apply to unique enemies, and a boss is one", "Wildwood Persistence": "its recovery grows with missing life, and none is counted as missing",
    "Devotion to the King": "sprinting through a boss isn't a way to fight it", "As the Whispers Demand": "the monster modifier gained is a random one",
    # Mercenary
    "Cannons, Ready!": "totems wait for the character to fire a projectile attack", "Suppressing Fire": NEEDS_STUN, "Unleash Hell!": OWN_MINION,
    "Right Where We Want Them": NEEDS_STUN, "Weapon Master": "the plan uses one weapon set", "Zealous Inquisition": "few bosses are Undead or Demons, and " + NEEDS_KILLS,
    "Judge, Jury, and Executioner": "it takes 5 to 30% of the boss's life once, which isn't damage per second",
    "Advanced Thaumaturgy": "gem quality isn't counted", "Essence of Virtue": "its Motes go one by one as you are hit, and how many stay isn't known",
    "Gem Studded": "the red part: enemy critical hits aren't counted",
    # Monk
    "Way of the Stonefist": "what the gloves' modifiers turn into isn't in any public source we read", "Martial Adept": "the Energy Shield it brings back sooner isn't counted", "Martial Master": "a Tempest Bell is planned beside Strikes only, on one weapon",
    "Way of the Mountain": NEEDS_STUN, "Hollow Focus Technique": "its bells appear at random within 3 metres of you", "Hollow Form Technique": "the images' own sockets aren't planned",
    "...and I Shall Rage": "how much Unbound Fury an Ailment gives isn't in any public source", "I am the Thunder...": "ground effects aren't counted",
    "I am the Blizzard...": "ground effects aren't counted", "The Soul Springs Eternal": "its Energy counts; the cheaper reservation of Meta Skills doesn't",
    "Faith is a Choice": "channelling Meditate leaves no time to attack",
    "Shared Teachings": "it needs the Keeper of the Flame", "Order of the Keepers": "the Keeper of the Flame: " + OWN_MINION,
    "Herald of the Dreamer": NEEDS_KILLS,
    "Archon of Chayula": "how long the Archon stays isn't in any public source", "Grasp of the Void": "its explosion waits for an enemy to break the Shade",
    # Druid
    "The Unseen Path": "the passives it opens elsewhere on the tree aren't planned", "The Lesser Harm": "enemy critical hits aren't counted", "Entwined Realities": "the planner takes connected passives only",
    "Converging Paths": NEEDS_STUN, "Fateful Vision": "casting the spell the visage shows is up to the player",
    "Furious Wellspring": "every skill costs 5 Rage, and what that leaves unused isn't worked out", "Bringer of the Apocalypse": "its Glory and which disaster comes aren't worked out",
    "Avatar of Evolution": FOR_DEFENCE,
}
# Conditions that are never counted: a line under one of these needs a reason too.
NEVER_COUNTED = {"other", "perStack"}


def has_uncounted_part(entry):
    effects = entry.get("e", [])
    return bool(entry.get("u")) or any(found["kind"] in ("grants", "trigger") or found.get("condition") in NEVER_COUNTED for found in effects)


def add_reason(entry):
    if entry["t"] not in ("n", "k") or not has_uncounted_part(entry):
        return
    reason = WHY_NOT_COUNTED.get(entry["n"]) or WHY_NOT_COUNTED.get(entry["n"].rsplit(": ", 1)[0])
    if reason is None:
        raise RuntimeError(f"{entry['n']}: say in WHY_NOT_COUNTED why {entry.get('u') or entry['s']} isn't counted")
    entry["w"] = reason


# "Select 1 free Weapon Mastery for each Weapon Set": a choice that comes with Manifold Master, not passives to pay for.
MASTERY_OWNER = "Manifold Master"
MASTERY_PREFIX = "Weapon Mastery: "


def fold_weapon_masteries(nodes):
    owner = next((entry for entry in nodes.values() if entry["n"] == MASTERY_OWNER), None)
    if owner is None:
        return
    ids = [node_id for node_id, entry in nodes.items() if entry["n"].startswith(MASTERY_PREFIX)]
    owner["choices"] = [{field: nodes[node_id][field] for field in ("n", "s", "e", "u") if field in nodes[node_id]} for node_id in sorted(ids)]
    for node_id in ids:
        del nodes[node_id]
    for entry in nodes.values():
        entry["l"] = [other for other in entry["l"] if other not in ids]


# "+200 to Armour for each Connected Notable Passive Skill Allocated": each of those can be reached through it alone, so each brings the
# Armour itself.
MASTERWORK = "Smith's Masterwork"


def share_masterwork_armour(nodes):
    owner_id = next((node_id for node_id, entry in nodes.items() if entry["n"] == MASTERWORK), None)
    if owner_id is None:
        return
    owner = nodes[owner_id]
    armour = next(found for found in owner["e"] if found["stat"] == "armour")
    owner["e"].remove(armour)
    for node_id in owner["l"]:
        if nodes[node_id]["t"] == "n":
            if nodes[node_id]["l"] != [owner_id]:
                raise RuntimeError(f"{nodes[node_id]['n']} can be reached without {MASTERWORK}")
            nodes[node_id].setdefault("e", []).append({"kind": "flat", "stat": "armour", "value": armour["value"]})


# Hits that an ascendancy's skill deals by itself when the main skill crits: {the passive's flag: how}. The figures come from the skill's page at
# gem level 20; "cost" is counted, though the game may ask none for a triggered skill. Elemental Expression is one of three by the character's
# attributes; its wave fires three projectiles from one place, of which a boss takes one.
STORM_HITS = 5 / 0.25 / 2  # every 0.25 seconds for 5, of which a boss that walks takes half (judged)
THROWN = {"hits": 2, "damage": -30}  # "While Dual Wielding, both weapons Hit separately with 30% less damage"
# Master at Arms' Warbands: a second weapon, planned as good as the one in hand, is thrown and stands by the boss for 10 seconds ("timeTaken" in
# scripts/mechanics_poe2.py is the throw). "every": a wait nothing shortens; "share": of the fight you stand within its 3 metres; "most": times a
# second, from how often one throw can be hit. The blade of the Blackguard comes up five times in a slam's area with half a second of cooldown each:
# two of them on the boss is judged.
GRANTED_HITS = [
    {"name": "Flare (Redblade-Forged)", "needs": "grantsForge", "on": "strike", "every": 0.6, "share": IN_PRESENCE / 100, "cost": 0, "by": None, "parts": [{"mult": 163, "type": "fire", "dualWield": THROWN}]},
    {"name": "Eruption (Molten Sphere)", "needs": "grantsForge", "on": "slam", "cooldown": 0.1, "most": 6 / 10, "cost": 0, "by": None, "parts": [{"mult": 326, "type": "fire", "dualWield": THROWN}]},
    {"name": "Forged Mirage", "needs": "strikeEchoes", "on": "strike", "every": 0.6, "share": IN_PRESENCE / 100, "echoes": True, "cost": 0, "by": None, "parts": []},
    {"name": "Ice Burst (Tempest)", "needs": "grantsTempest", "on": "slam", "most": 5 / 10, "cost": 0, "by": None, "parts": [{"mult": 326, "type": "cold", "dualWield": THROWN}]},
    {"name": "Living Conduits", "needs": "grantsConduit", "on": "strike", "cooldown": 0.2, "hits": 3, "most": 3 * 10 / 10, "cost": 0, "by": None, "parts": [{"mult": 40, "type": "lightning"}]},
    {"name": "Brinerot Arc", "needs": "grantsConduit", "on": "projectile", "cooldown": 0.15, "most": 10 / 10, "cost": 0, "by": None, "parts": [{"mult": 187, "type": "lightning"}]},
    {"name": "Brinerot Arc (strikes)", "needs": "conduitArcs", "on": "strike", "cooldown": 0.15, "share": IN_PRESENCE / 100, "cost": 0, "by": None, "parts": [{"mult": 187, "type": "lightning"}]},
    {"name": "Blades of the Blackguard", "needs": "grantsBlackguardBlades", "on": "slam", "cooldown": 0.5, "hits": 2, "cost": 0, "by": None, "parts": [{"mult": 94}]},
    {"name": "Elemental Expression", "needs": "grantsElementalExpression", "on": "meleeCrit", "cooldown": 0.25, "cost": 39, "by": "attributes", "parts": [
        {"when": "str", "mult": 296, "type": "fire"}, {"when": "int", "mult": 234, "type": "cold"}, {"when": "dex", "mult": 265, "type": "lightning"}]},
    {"name": "Elemental Storm", "needs": "grantsElementalStorm", "on": "spellCrit", "cooldown": 3, "cost": 55, "by": "element", "hits": STORM_HITS, "noCrit": True, "parts": [
        {"when": "fire", "base": [70, 105], "type": "fire"}, {"when": "cold", "base": [53, 80], "type": "cold"}, {"when": "lightning", "base": [20, 113], "type": "lightning"}]},
    # Its shockwave starts at your back and reaches 2 metres: only a melee attacker's boss is in it.
    {"name": "Hollow Resonance", "needs": "grantsHollowResonance", "on": "meleeCrit", "cooldown": 0.5, "cost": 0, "by": None, "parts": [{"mult": 187}]},
]


def granted_hit(described):
    parts = []
    for part in described["parts"]:
        is_attack = "mult" in part
        element = part.get("type")
        level = {"mult": part["mult"], "cost": described["cost"]} if is_attack else {"base": {element: part["base"]}, "cost": described["cost"]}
        effects = [effect("flag", "noCrit", None)] if described.get("noCrit") else []
        if is_attack and element:
            effects += conversion_effects([f"Converts 100% of Physical damage to {element.title()} damage"])
        kind = "attack" if is_attack else "spell"
        skill = {"name": described["name"], "attack": is_attack, "tags": [kind, "area"] + ([element] if element else []), "types": [kind.title(), "Hit", "Area"],
                 "levels": {str(GEM_LEVEL): level}, "e": [compact(found) for found in effects]}
        if not is_attack:
            skill["castTime"] = 1
        if "dualWield" in part:
            skill["dualWield"] = part["dualWield"]
        parts.append({"when": part.get("when"), "skill": skill})
    limits = {field: described[field] for field in ("every", "share", "most", "echoes") if field in described}
    return {field: described[field] for field in ("name", "needs", "on", "by")} | {"cooldown": described.get("cooldown", 0), "hits": described.get("hits", 1), "parts": parts} | limits


SUPPORT_COLOURS = {"strength": "red", "dexterity": "green", "intelligence": "blue"}
# Lines of uniques that can't be put in numbers but only ever help. The planner may pick a unique whose other lines earn its
# place in spite of these; any other unread line may be the item's price, and marks it "hiddenCost". Each was read one
# by one: a line that takes something, or whose meaning isn't plain, isn't here.
# Drawbacks the reader understands and the engine has no use for yet: without this mark a plan would take the item's good lines and
# never hear of the price (Ungil's Harmony was picked for its crits that do no extra damage, 2026-12-25; the engine counts that one now).
UNCOUNTED_PRICES = {"lifeCappedAtLowLife", "vaalPact"}


def has_uncounted_price(effects):
    return any(effect.get("stat") in UNCOUNTED_PRICES or is_uncounted_damage_taken(effect) for effect in effects)


# "Take 10% increased Damage" is counted; while something holds that the engine doesn't know, it isn't.
def is_uncounted_damage_taken(effect):
    condition = effect.get("condition") or ""
    return effect.get("stat") == "damageTaken" and effect.get("value", 0) > 0 and condition != "" and not condition.startswith("per:")


HARMLESS_UNIQUE_LINES = re.compile("^(?:" + "|".join([
    r"Aggravate Bleeding on .*", r"Ambushing Hits inflict Poison", r"All [Dd]amage (?:from Hits )?with this Weapon (?:causes Electrocution buildup|Contributes to Chill Magnitude)",
    r"All Damage from Hits against Poisoned targets Contributes to Chill Magnitude", r"Arrows Fork", r"Attacks Chain \d additional times",
    r"Blind Targets when you Poison them", r"Can have \d additional Instilled Modifiers", r"Cannot be Light Stunned(?: by Deflected Hits)?",
    r"Chance to Block Damage is Lucky", r"Critical Hits with Spells apply \d Stacks of Critical Weakness", r"Culling Strike against Frozen Enemies",
    r"Curse Enemies with Enfeeble on Block", r"Dazes on Hit", r"Dodge Roll passes through Enemies", r"Enemies are Culled on Block",
    r"Enemies Chilled by your Hits can be Shattered as though Frozen", r"Enemies in your Presence are (?:Intimidated|Blinded|Hindered)",
    r"Enemies Pinned by you are Pacified", r"Energy Shield Recharge starts when you use a Mana Flask", r"Flammability cannot be inflicted on you",
    r"Final Strikes can be performed twice in succession", r"Flasks gain [\d.]+ charges per Second", r"Gain Tailwind on Critical Hit, .*",
    r"Immune to Curses", r"Infinite Parry Range", r"Inflict Abyssal Wasting on Hit", r"Insufficient Mana doesn't prevent your Sword Skills",
    r"Intimidate Enemies on Block for \d seconds", r"Life Leech can Overflow Maximum Life", r"Lightning damage from Hits Contributes to Electrocution Buildup",
    r"Lightning Skills Chain \+\d times", r"Maim on Critical Hit", r"Physical Damage is Pinning", r"Projectiles Split towards \+\d targets",
    r"Recover Energy Shield equal to .* when you Block", r"Recover [\d.]+% of Missing Life before being Hit by an Enemy",
    r"Slam Skills you use yourself cause an additional Aftershock", r"(?:Storm )?Skills have \+\d to Limit",
    r"Targets Blinded by you cannot inflict Damaging Ailments", r"Your speed is unaffected by Slows",
    r"[\d.]+% chance for Energy Shield Recharge to start when you Kill an Enemy", r"[\d.]+% increased (?:Arrow Speed|Projectile Speed with this Weapon)",
    r"[\d.]+% increased (?:Damage|Critical Hit chance) with Ambushing Skills", r"[\d.]+% increased Melee Strike Range with this weapon",
    r"[\d.]+% increased Reservation Efficiency of (?:Remnant Skills|Skills which create Undead Minions)", r"[\d.]+% of Flask Recovery applied Instantly",
    r"[\d.]+% of Melee Physical Damage taken reflected to Attacker", r"[\d.]+% of your Base Life Regeneration is granted to Allies in your Presence",
    # Bonuses the engine doesn't count, whole: nothing in them costs anything.
    r"\+[\d.]+% to Unarmed Melee Attack Critical Hit Chance", r"[\d.]+% chance for Recouped Life or Mana to have 1000% increased Recoup Speed",
    r"[\d.]+% chance for Spell Damage with Critical Hits to be Lucky", r"[\d.]+% increased Bolt Speed", r"[\d.]+% of Evasion Rating also grants Chaos Damage reduction",
    r"[\d.]+% of Non-Fire Damage is taken as Fire damage", r"-[\d.]+ Physical damage taken from Projectile Attacks", r"1% increased Spirit Reservation Efficiency of Buff Skills per 100 Maximum Life",
    r"After spending \d+ mana your next Plant skill will be Overgrown", r"Aggravating any Bleeding with this Weapon also Aggravates all Ignites on the target",
    r"All Damage from Hits Contributes to Poison Magnitude", r"Arrows Return if they have Pierced a target which had Fully Broken Armour",
    r"Attack Projectiles Return if they Pierced at least \d times", r"Blocking Damage Poisons the Enemy as though dealing [\d.]+ Base Chaos Damage", r"Cannot be Light Stunned",
    r"(?:Chaos|Physical) Damage from Hits also Contributes to Shock Chance", r"Critical Hits Ignore Enemy Monster Lightning Resistance",
    r"Current Energy Shield also grants Elemental Damage reduction", r"Deal [\d.]+% of Overkill damage to enemies within \d metres of the enemy killed",
    # It grows all through a long fight, which isn't counted on (docs/build-maker-poe2.md, "Bonuses that build up").
    r"Deal [\d.]+% increased Damage with Hits to Rare or Unique Enemies for each second they've ever been in your Presence, up to a maximum of \d+%",
    r"Defend against Hits as though you had 1% more Armour per 1% current Energy Shield", r"Double Evasion Rating while Sprinting", r"Drop Shocked Ground while moving, lasting \d seconds",
    r"Enemies Chilled by your Hits increase damage taken by Chill Magnitude", r"Every Rage also grants [\d.]+ Life gained per enemy killed",
    r"Gain [\d.]+ Rage when Critically Hit by an Enemy", r"Gain 1 Fear Incarnate when you Cull a target", r"Gain 1 Magic Barrier when you inflict Parried",
    r"Gain 1 Reaper's Touch per Power of Slain Rare or Unique Enemies", r"Gain Redblade Ferocity for \d seconds when your Warcry counts at least \d+ Power",
    r"Grants [\d.]+% of this item's Armour to Allies in your Presence", r"Heavy Stuns Enemies that are on Full Life", r"Immobilise enemies at 50% buildup instead of 100%",
    r"Increases and Reductions to Spell damage also apply to Attacks", r"Life Leech recovers based on your Cold damage as well as Physical damage", r"Life Recovery from Flasks can Overflow Maximum Life",
    r"Lightning Damage of Enemies Hitting you is Unlucky", r"Minions gain [\d.]+% of their maximum Life as Extra maximum Energy Shield",
    r"On Hitting an enemy, gains maximum added Lightning damage equal to the enemy's Power for \d+ seconds, up to a total of \d+",
    r"Skills have a [\d.]+% longer Perfect Timing window", r"Skills which leap into the air grant Agility when you land", r"Strikes deal Splash damage to targets within [\d.]+ metres",
    r"Sundered Armour on Knocking back enemies with Fully Broken Armour", r"Temporary Minion Skills have \+[\d.]+ to Limit of Minions summoned", r"Withered you inflict has infinite Duration",
    r"You can have (?:two|any number of) Companions of different types", r"You can Socket 2 additional copies of each Lineage Support Gem, in different Skills",
    r"You can wield Two-Handed Axes, Maces and Swords in one hand", r"You count as on Full Mana while at [\d.]+% of maximum Mana or above",
    r"You count as on Low (?:Life if you reached Low Life in the past \d+ seconds|Mana while at \d+% of maximum Life or below)",
    r"Your ignites deal Damage 10% faster per Ignite you have inflicted recently, up to a maximum of \d+%", r"Your Hits can Penetrate Elemental Resistances down to a minimum of -\d+%",
    r"Every second, inflicts Critical Weakness on enemies in your Presence for [\d.]+ seconds", r"Inflict Elemental Exposure to enemies \d metres in front of you for \d seconds, every [\d.]+ seconds while Raised",
    r"Gain [\d.]+% to [\d.]+% increased Movement Speed at random when Hit, until Hit again",
    # More of the same: what a unique adds that the engine doesn't count, and prices that a boss fight doesn't ask for (kills, stuns, movement, range).
    r"Has no .* Requirement", r"You are Immune to (?:Bleeding|Poison)", r"Every Rage also grants [\d.]+ Life gained per enemy killed",
    r"Strike skills which create Bells are Ancestrally Boosted", r"Skills which create Bells have \+\d to Limit", r"Bells you create are Immune to Elemental Ailments",
    r"Hits with this weapon do not count towards the number of Hits Bells take to destroy", r"Gain 1 Druidic Prowess for every \d+ total Rage spent",
    r"Lose [\d.]+% of maximum (?:Life|Mana) on Kill", r"Lose \d+ Life per enemy killed", r"The next [\d.]+ Fire Spells you cast after gaining a Fire Infusion are Ancestrally Boosted",
    r"Ancestral Boost has \d+% increased effect on your skills per summoned Spirit of Ngamahu", r"[\d.]+% of Physical damage dealt by your Hits causes Blood Loss",
    # The same life, over more time: what is leeched a second stays.
    r"Leech Life [\d.]+% less quickly", r"Life Leech is Converted to Energy Shield Leech", r"Spear Skills inflict a Bloodstone Lance on Hit, .*",
    r"Spells which cost Life Gain [\d.]+% of Damage as Extra Physical Damage", r"Life Recovery from Flasks is instant", r"Life Recovered from Flasks can Overflow",
    r"Grenade Skills have \+\d Cooldown Uses", r"[\d.]+% chance when you Reload an empty clip for that Crossbow skill to not expend Ammunition for \d seconds",
    r"Projectile Attacks Chain an additional time", r"Hits with this Weapon Impale (?:Frozen Enemies )?\d times", r"Extracting Impales causes you to recover .*",
    r"Targets you have Extracted Impale from cannot ever recover life", r"Hits against you have [\d.]+% reduced Critical Hit Chance while you are Chilled",
    r"Wind Skills which can be boosted by Elemental Ground Surfaces (?:have:|count as being boosted by \w+ Ground)", r"(?:Life|Mana) Flasks used while on Low (?:Life|Mana) apply Recovery Instantly",
    r"Withered you inflict also increases Fire Damage taken", r"Withered does not expire on Enemies Ignited by you", r"You take Fire Damage instead of Physical Damage from Bleeding",
    r"Hits with this Weapon have \d+% chance to Trigger Molten Shower per 25 Strength", r"Each Arrow fired is a Crescendo, .*", r"Aftershocks of Slam skills have \d+% chance to create Jagged Ground",
    r"[\d.]+% chance for Slam Skills to create Jagged Ground", r"Melee Skills have \d+% reduced Detonation Time", r"Minions' Resistances are equal to yours",
    r"Leeching Life from your Hits causes Allies in your Presence to also Leech the same amount of Life", r"Life Leech recovers based on your (?:Fire|Lightning) damage as well as Physical damage",
    r"Mana Leech recovers based on Lightning Damage as well as Physical Damage", r"Random: \+[\d.]+ to Level of .*", r"(?:Gain|Lose) 1 Daresso's Dance .*",
    r"Random: This item gains bonuses from Socketed Items as though it was .*", r"Random: This item gains bonuses from Socketed Soul Cores as though it was also .*", r"Only (?:Soul Cores|Runes) can be Socketed in this item",
    r"Random: \((?:3 random (?:unique ring|socket) modifiers|List of mods|Custom Desecrated modifier)\)", r"[\d.]+% increased Desecrated Modifier magnitudes",
    r"(?:Your Minions )?Gain Unholy Might for \d+ seconds when (?:they|your Minions) Revive", r"Gain [\d.]+% of Evasion Rating as extra Armour", r"The Effect of Blind on you is reversed",
    r"Rain Skills fire an additional Projectile", r"When you reload, triggers Gemini Surge .*", r"Critical Hits inflict Impale", r"Critical Hits cannot Extract Impale",
    r"Gain (?:Finality|[\d.]+ Guard) for [\d.]+ seconds per Combo expended when using Skills", r"Hits from your Sand Disks inflict \d Wind Blades", r"Hits which inflict Wind Blades on Unique targets inflict \+\d Wind Blades",
    r"Gain Sand-Ingrained after .*", r"Cannot be (?:Heavy|Light) Stunned while (?:Sprinting|Channeling)", r"Possessed by Spirit Of The Boar", r"Enemies you Heavy Stun are permanently Crushed",
    r"Enemies you Hinder are Dazed", r"You can only Socket (?:Sapphire|Ruby|Emerald) Jewels in this item", r"Ice Crystals have .*", r"Hits taken while Sprinting only cause \d+% Heavy Stun buildup",
    r"Movement Speed bonus from Sprinting is halved", r"Bow Rain Skills fire \d+% increased number of Projectiles", r"Attack Hits inflict Spectral Fire for \d seconds",
    r"Chance to Deflect Hits is Lucky if Stealth has broken Recently", r"Surprise enemies in your Presence when you break Stealth", r"\+[\d.]+ to Deflection Rating per \d+ missing Energy Shield",
    r"[\d.]+% of Damage from (?:Deflected )?Hits is taken from (?:your )?Damageable Companion's Life before you", r"Using a Mana Flask grants Guard equal to .*", r"Inflicts Molten Gold on Hit if .*", r"You are Unaffected by Ignite",
    r"Enemies in your Presence killed by anyone count as being killed by you instead", r"Parried Debuff lasts for an additional \+\d second", r"Engage applies Parried on Hit while in Off-hand",
    r"Hits do not remove the Parried Debuff while in your Main Hand", r"All Hits count as Consuming the Parried Debuff while in your Main Hand", r"Parried enemies take more Spell Damage instead of more Attack Damage",
    r"Every \d seconds, Recover [\d.]+ Life for every [\d.]+ Life Recovery per second from Regeneration", r"Your speed is unaffected by Slows",
    r"Gain 1 Crushing Pressure every .*", r"Consume 1 Crushing Pressure to Trigger .*", r"On-Kill Effects happen twice", r"Mark Skills have \+\d to Limit",
    r"Repeatable Attacks with this Bow Repeat \+\d times if no enemies are in your Presence", r"All Mage's Legacies have [\d.]+% increased effect per duplicate Mage's Legacy you have",
    r"Freeze you inflict can be Consumed \+\d times before being removed", r"Skills reserve \d+% less Spirit", r"Gain [\d.]+ Rage when any Life Flask effect ends if you have at least \d+ Strength",
    r"[\d.]+% of Fire Damage prevented Recouped as Life", r"Intimidate enemies when they Hit you", r"You can apply \+[\d.]+ Maximum Impales on targets", r"Inactive Ammunition Skills Overload a bolt every second",
    r"Increases Movement Speed by .*", r"Other Modifiers to Movement Speed except for Sprinting do not apply", r"Enemies in your Presence Resist Elemental Damage based on their Lowest Resistance",
    r"Breaks Armour equal to \d+% of damage from Hits with this weapon", r"Fully Armour Broken enemies you kill with Hits Shatter", r"Maximum Quality is \d+%", r"\+\d+% to Maximum Quality",
    r"Skills which Empower an Attack have \d+% chance to not count that Attack", r"Hits Daze enemies that are on full life", r"Minions Regenerate [\d.]+% of maximum Life per second",
    r"-[\d.]+ seconds to Minion Revival timer when you cast Bunkerbuster", r"Parrying applies \d+ Stacks of Critical Weakness", r"\d+% increased Parry Damage",
    r"Rolls only the minimum or maximum Damage value for each Damage Type", r"(?:Left|Right) ring slot: Projectiles from Spells .*", r"Projectiles from Spells cannot Pierce", r"Shade duration is infinite",
    r"Excess Life Recovery from Leech is applied to Energy Shield", r"Bow Attacks (?:Sacrifice a random Reviving Minion|that Sacrifice a Minion) .*", r"Poison you inflict are Necrotic",
    r"[\d.]+% increased Melee Strike Range with this weapon", r"Bifurcates Critical Hits", r"Skills have -[\d.]+ seconds to Cooldown", r"Gain Fortified when you Block a Hit while your Shield is Raised", r"Your Armour cannot be Broken",
    r"Skills gain [\d.]+% of Damage as Chaos Damage per \d+ Life Cost", r"Gain \d+% of Damage as Chaos Damage per Undead Minion", r"Every \d seconds, Consume a nearby Corpse to Recover \d+% of maximum Life",
    r"Consume a Corpse in your Presence every \d seconds", r"Gain \d Mana Flask Charges when you Consume a Corpse", r"Ignites inflicted with this Weapon Spread to other", r"Enemies that stay within \d metres for [\d.]+ seconds",
    r"Modifiers which make Ignite deal damage faster also affect how quickly it Spreads", r"On Killing a Rare monster, a random Linked Minion gains its Modifiers for \d+ seconds",
    r"Every \d+ seconds, gain a random non-damaging Shrine buff for \d+ seconds", r"Targets you Fully Armour Break count as on Full Life", r"Critical Hits Break \d+ Armour", r"[\d.]+% increased Hazard Critical (?:Hit Chance|Damage Bonus)",
    r"Gain \d Leviathan Scales? .*", r"Eat a Soul on Hitting an enemy with an Open Weakness", r"\d+% of damage taken from enemies with an Open Weakness Recouped as Life", r"Create a Fragment of Divinity in your Presence every \d seconds",
    r"Hits treat Frozen Enemy Monster Elemental Resistance values as inverted", r"Blind Chilled enemies on Hit", r"Benefits granted by (?:Archmage|Mana Tempest) also apply to Attacks",
    r"Your Totems Ignite Enemies within a radius of \d metres .*", r"Crushes Enemies on Hit", r"Always deals Critical Hits against Heavy Stunned Enemies",
    r"All Damage from Hits against Bleeding targets Contributes to Chill Magnitude", r"Bleeding Enemies you Kill with Hits Shatter", r"Life and Mana Flasks can be equipped in either slot",
    r"Increases and Reductions to Mana Regeneration Rate also apply to Energy Shield Recharge Rate", r"[\d.]+% reduced Projectile Range", r"[\d.]+% increased Magnitude of Non-Damaging Ailments you inflict",
    r"Freezes targets with Opening Blows", r"Your Skills treat Electrocuted targets as though also Frozen", r"Can Consume Electrocution from targets as though it was Freeze", r"100% of Damage with Werewolf and Ice Fragment Skills Converted to Lightning Damage",
    r"Triggers? .*", r"Fragile Regrowth", r"Immune to Curses", r"Maximum Energy Shield cannot be Converted", r"You cannot Sprint", r"Strikes deal Splash Damage",
    r"Off-hand Hits inflict Runefather's Challenge", r"Inflicts Runefather's Challenge on enemies .*", r"Gain 1 Runefather's Boast per Power .*",
    r"Hit equal to [\d.]+% of Damage dealt", r"Projectiles from Dagger Skills can Chain from any number of Bleeding targets",
]) + ")$")


# ---------- fetching ----------
def fetch_json(url, user_agent):
    request = urllib.request.Request(url, headers={"User-Agent": user_agent})
    with urllib.request.urlopen(request, timeout=90) as response:
        return json.load(response)


def fetch_tree():
    """(version words, tree) of GGG's newest export, kept in .cache by its commit."""
    commits = fetch_json(f"https://api.github.com/repos/{TREE_REPOSITORY}/commits?per_page=1", "faustus-ledger data build")
    commit = commits[0]
    version = commit["commit"]["message"].split("\n")[0].strip()
    saved = TREE_CACHE / f"{commit['sha']}.json"
    if not saved.exists():
        tree = fetch_json(f"https://raw.githubusercontent.com/{TREE_REPOSITORY}/{commit['sha']}/data.json", "faustus-ledger data build")
        TREE_CACHE.mkdir(parents=True, exist_ok=True)
        write_utf8(saved, json.dumps(tree, ensure_ascii=False))
    return version, json.loads(read_utf8(saved))


# The milliseconds a skill adds to every use, whatever the speed (Sunder's 700). The community schema has no name for the
# column yet, so scripts/dat_preload.mjs names it by its place; extra_times checks that it is still the right one.
EXTRA_TIME_COLUMN = "Unk23"
KNOWN_EXTRA_TIMES = {"SunderPlayer": 700, "BoneshatterPlayer": 450, "FireballPlayer": 0}


def extra_times(tables):
    """{GrantedEffects row: seconds} at the planned gem level."""
    found = {}
    for row in tables["GrantedEffectsPerLevel"]:
        if row["Level"] == GEM_LEVEL:
            found[row["GrantedEffect"]] = row[EXTRA_TIME_COLUMN]
    ids = {granted["Id"]: index for index, granted in enumerate(tables["GrantedEffects"])}
    for name, milliseconds in KNOWN_EXTRA_TIMES.items():
        if found.get(ids[name]) != milliseconds:
            raise RuntimeError(f"{EXTRA_TIME_COLUMN} is no longer the extra time of a use ({name}: {found.get(ids[name])}): find its new place")
    return {index: milliseconds / 1000 for index, milliseconds in found.items()}


def fetch_game_tables():
    return export_tables("poe2-builds", [
        {"name": "GrantedEffects", "columns": ["Id", "IsSupport", "AllowedActiveSkillTypes", "AddedActiveSkillTypes",
                                               "ExcludedActiveSkillTypes", "ActiveSkill", "SupportsGemsOnly",
                                               "SupportWeaponRestrictions", "StatSet", "AdditionalStatSets", "IgnoreMinionTypes"]},
        {"name": "ActiveSkills", "columns": ["Id", "DisplayedName", "ActiveSkillTypes", "MinionActiveSkillTypes"]},
        {"name": "GrantedEffectsPerLevel", "columns": ["GrantedEffect", "Level", "CostAmounts", "ReservationMultiplier", "AttackSpeedMultiplier", EXTRA_TIME_COLUMN]},
        {"name": "GrantedEffectStatSetsPerLevel", "columns": ["StatSet", "GemLevel", "BaseMultiplier", "BaseResolvedValues", "AdditionalStatsValues"]},
        {"name": "ActiveSkillType", "columns": ["Id"]},
        {"name": "GemEffects", "columns": ["Id", "GrantedEffect"]},
        {"name": "SkillGems", "columns": ["BaseItemType", "GemEffects"]},
        {"name": "SupportGems", "columns": ["SkillGem", "Family", "IsLineage"]},
        {"name": "SupportGemFamily", "columns": ["Id"]},
        {"name": "WieldableClasses", "columns": ["ItemClass"]},
        {"name": "ItemClasses", "columns": ["Id"]},
        {"name": "DefaultMonsterStats", "columns": ["DisplayLevel", "Damage", "Evasion", "Accuracy", "Armour",
                                                    "AilmentThreshold", "RareUniqueLeechResistance", "MinionDamage", "MonsterLife", "AllyLife"]},
        {"name": "MinionGemLevelScaling", "columns": ["GemLevel", "MinionLevel"]},
        {"name": "MonsterTypes", "columns": ["Id", "DamageSpread", "BaseDamageIgnoresAttackSpeed"]},
        {"name": "MonsterVarieties", "columns": ["Id", "MonsterType", "DamageMultiplier", "LifeMultiplier", "AttackSpeed", "AttackCrit", "GrantedEffects"]},
        {"name": "Flasks", "columns": ["Name", "BaseItemType", "ManaPerUse", "RecoveryTime"]},
        {"name": "ComponentCharges", "columns": ["BaseItemTypesKey", "MaxCharges", "PerCharge"]},
        {"name": "BaseItemTypes", "columns": ["Id", "Name"]},
        {"name": "ItemSpirit", "columns": ["BaseItemType", "SpiritGranted"]},
    ], game="poe2")


def wiki_rows(name, tables, fields, where=None, join_on=None):
    """The rows with their field names spelled with spaces ("skill id")."""
    rows = cargo_rows(name, tables, fields, where=where, join_on=join_on, game="poe2")
    return [{key.replace("_", " "): unescaped(value) for key, value in row.items()} for row in rows]


# ---------- small readers ----------
def number(value, fallback=0.0):
    if value is None or value == "":
        return fallback
    return float(value)


def with_range_value(text, choose):
    """"(10-31)% of base" with each range replaced by choose(low, high)."""
    def replaced(match):
        return f"{tidy(choose(float(match.group(1)), float(match.group(2)))):g}"
    return re.sub(r"\((-?[\d.]+)[-–—](-?[\d.]+)\)", replaced, text)


def highest_of_range(text):
    """A gem's text runs from level 1 to 20: the last value is level 20's."""
    return with_range_value(text, lambda low, high: high)


def middle_of_range(text):
    return with_range_value(text, lambda low, high: (low + high) / 2)


def first_section(text):
    """The lines of a skill's first part. The wiki heads each part ("Projectile", "Explosion") with big text."""
    parts = re.split(r"<big>.*?</big>", unescaped(text))
    for part in parts:
        lines = [line for line in lines_of([part]) if not re.match(r"^(?:Attack Damage|Critical Hit Chance|Cooldown Time|Cast Time):", line)]
        if lines:
            return lines
    return []


def unescaped(text):
    return html.unescape(text or "")


# ---------- the passive tree ----------
def kind_of_node(node):
    if node.get("isKeystone"):
        return "k"
    if node.get("isNotable"):
        return "n"
    if node.get("isJewelSocket"):
        return "j"
    return "s"


def node_entry(node, coverage):
    texts = node.get("stats", [])
    effects, unread = read_text(texts)
    coverage["read"] += len(effects)
    coverage["unread"] += len(unread)
    entry = {"t": kind_of_node(node), "n": shown_text(node.get("name", "")), "s": "\n".join(lines_of(texts))}
    if effects:
        entry["e"] = [compact(found) for found in effects]
    if unread:
        entry["u"] = unread
    if entry["t"] in ("n", "k") and entry["n"] in HIDDEN_COST_PASSIVES:
        entry["c"] = HIDDEN_COST_PASSIVES[entry["n"]]
    return entry


def is_plannable(node):
    """False for what isn't a passive to allocate: cluster art, the root, and passives only some other choice opens."""
    if node.get("isMastery") or "x" not in node or "skill" not in node:
        return False
    if node.get("unlockConstraint") or node.get("isMultipleChoiceOption") or node.get("isMultipleChoiceVariant"):
        return False
    return True


def neighbours_of(tree_nodes, node_id, kept):
    node = tree_nodes[node_id]
    linked = []
    for other in list(node.get("out", [])) + list(node.get("in", [])):
        if other in kept and other not in linked and other != node_id:
            linked.append(other)
    return linked


def position_of(node):
    return [round(node["x"]), round(node["y"]), str(node["group"]), node["orbit"]]


def orbit_radii(tree):
    """Each orbit's radius, which the export doesn't give: how far that orbit's nodes are from their group's centre."""
    distances = {}
    for node in tree["nodes"].values():
        group = tree["groups"].get(str(node.get("group")))
        if group is None or "x" not in node:
            continue
        distances.setdefault(node["orbit"], []).append(math.hypot(node["x"] - group["x"], node["y"] - group["y"]))
    radii = []
    for orbit in range(max(distances) + 1):
        found = sorted(distances.get(orbit, [0]))
        radii.append(round(found[len(found) // 2]))
    return radii


def playable_classes(tree):
    """The classes the game offers now: those with an ascendancy that has a name."""
    playable = []
    for index, entry in enumerate(tree["classes"]):
        ascendancies = []
        for ascendancy in entry["ascendancies"]:
            if ascendancy.get("name") and "DNT" not in ascendancy["name"]:
                ascendancies.append({"id": ascendancy["id"], "name": ascendancy["name"]})
        if ascendancies:
            playable.append({"index": index, "name": entry["name"], "str": entry["base_str"], "dex": entry["base_dex"],
                             "int": entry["base_int"], "ascendancies": ascendancies, "swaps": entry.get("overridePairs") or {}})  # an empty one is exported as []
    return playable


def start_of_class(tree, class_index):
    for node_id, node in tree["nodes"].items():
        if class_index in node.get("classStartIndex", []):
            return node_id
    raise RuntimeError(f"class {class_index} has no start on the tree")


def build_main_tree(tree, classes, coverage):
    kept = set()
    starts = {start_of_class(tree, entry["index"]) for entry in classes}
    for node_id, node in tree["nodes"].items():
        if node.get("ascendancyId"):
            continue
        if node_id in starts or is_plannable(node):
            kept.add(node_id)
    nodes = {}
    for node_id in kept:
        node = tree["nodes"][node_id]
        entry = node_entry(node, coverage)
        if node_id in starts:
            entry["t"] = "c"
            entry["n"] = ""
        entry["l"] = neighbours_of(tree["nodes"], node_id, kept)
        entry["p"] = position_of(node)
        nodes[node_id] = entry
    return nodes


def class_swaps(tree, entry, nodes, coverage):
    """The passives near the start that read differently for this class: {node id: {n, s, e, u}}."""
    swaps = {}
    for node_id, override_id in entry["swaps"].items():
        override = tree["skillOverrides"].get(str(override_id))
        if override is None or node_id not in nodes:
            continue
        swapped = node_entry(override, coverage)
        swaps[node_id] = swapped
    return swaps


# Placeholders the export draws until a Warband is chosen.
EMPTY_CHOICE = "Select a Warband to reveal new Passive Skills"


def with_choices_apart(tree_nodes, overrides):
    """The tree's passives with every "choose one of these" as passives of their own, one for each option, so that the planner can weigh them:
    id "passive:option", "choice": the passive they share a place with (a build has one of them), "written": how a build names it ({nodes: ids,
    option}). What an option unlocks hangs on that option alone."""
    nodes = {}
    options_of = {}
    for node_id, node in tree_nodes.items():
        if node.get("isMultipleChoiceVariant"):
            options_of[node_id] = [(str(option["effect"]), option_name(node, option, overrides), option["stats"], {"nodes": [node_id], "option": str(option["effect"])}, [])
                                   for option in node["variantEffects"]]
        elif node.get("isMultipleChoice"):
            chosen = [(other_id, other) for other_id, other in tree_nodes.items() if str(other.get("multipleChoiceParent")) == node_id]
            options_of[node_id] = [(other_id, other["name"], other["stats"], {"nodes": [node_id, other_id]}, links_of(other)) for other_id, other in chosen]
    replaced = {node_id: [f"{node_id}:{option[0]}" for option in options] for node_id, options in options_of.items()}
    for node_id, node in tree_nodes.items():
        if node.get("isMultipleChoiceOption") or EMPTY_CHOICE in node.get("stats", []):
            continue
        if node_id not in options_of:
            nodes[node_id] = {**node, "in": [], "out": linked_ids(node_id, node, tree_nodes, replaced)}
            continue
        for option_id, name, stats, written, more_links in options_of[node_id]:
            links = [other for other in links_of(node) if other in tree_nodes and not tree_nodes[other].get("unlockConstraint")
                     and not tree_nodes[other].get("isMultipleChoiceOption")]
            unlocked = [other_id for other_id, other in tree_nodes.items() if option_id in [str(one) for one in (other.get("unlockConstraint") or {}).get("nodes", [])]]
            own_links = [other for link in [*links, *more_links, *unlocked] if link != node_id for other in replaced.get(link, [link])]
            nodes[f"{node_id}:{option_id}"] = {**plain_node(node), "name": f"{node['name']}: {name}", "stats": stats, "in": [], "out": own_links, "choice": node_id,
                                               "written": written}
    for node_id, node in nodes.items():  # an option's own notables can be planned: the way to them leads through it
        for other in node["out"]:
            if node.get("choice") and other in nodes and nodes[other].get("unlockConstraint"):
                nodes[other] = {**nodes[other], "unlockConstraint": None}
    return nodes


def option_name(node, option, overrides):
    """What the option is called; the skill it grants where the export repeats the passive's own name (Target: Cadigan's Forge)."""
    name = overrides[str(option["effect"])]["name"]
    if name != node["name"]:
        return name
    return re.search(r"\{(.+)\}", " ".join(option["stats"])).group(1)


def links_of(node):
    return [str(other) for other in [*node.get("out", []), *node.get("in", [])]]


def linked_ids(node_id, node, tree_nodes, replaced):
    """What a plain passive links to, with the options of a choice in the choice's place; none of what it only reaches through one option."""
    found = []
    for other in links_of(node):
        if other in replaced and node.get("unlockConstraint"):
            allowed = {str(one) for one in node["unlockConstraint"]["nodes"]}
            found.extend(option for option in replaced[other] if option.split(":")[1] in allowed)
        else:
            parent = str(tree_nodes.get(other, {}).get("multipleChoiceParent") or "")
            found.extend([f"{parent}:{other}"] if parent else replaced.get(other, [other]))
    return found


def plain_node(node):
    return {key: value for key, value in node.items() if key not in ("isMultipleChoiceVariant", "isMultipleChoice", "variantEffects")}


def build_ascendancy_tree(tree, ascendancy_id, coverage):
    """An ascendancy's passives as a tree of its own, or None when the export has no start for it."""
    tree = {**tree, "nodes": with_choices_apart({node_id: node for node_id, node in tree["nodes"].items() if node.get("ascendancyId") == ascendancy_id}, tree["skillOverrides"])}
    kept = set()
    start = None
    for node_id, node in tree["nodes"].items():
        if node.get("isAscendancyStart"):
            start = node_id
            kept.add(node_id)
        elif is_plannable(node):
            kept.add(node_id)
    if start is None:
        return None
    nodes = {}
    for node_id in kept:
        node = tree["nodes"][node_id]
        entry = node_entry(node, coverage)
        if node_id == start:
            entry["t"] = "c"
        entry["l"] = neighbours_of(tree["nodes"], node_id, kept)
        entry["p"] = position_of(node)
        if node.get("choice"):
            entry["g"] = node["choice"]
            entry["a"] = node["written"]
        nodes[node_id] = entry
    fold_weapon_masteries(nodes)
    share_masterwork_armour(nodes)
    for entry in nodes.values():
        add_reason(entry)
    return {"start": start, "nodes": nodes}


def groups_used(tree, nodes):
    used = {}
    for entry in nodes.values():
        group_id = entry["p"][2]
        group = tree["groups"][group_id]
        used[group_id] = {"x": round(group["x"]), "y": round(group["y"])}
    return used


def reading_of_node(texts):
    """{e, u} of a passive's lines, without what is empty."""
    effects, unread = read_text(texts)
    found = {"e": [compact(one) for one in effects], "u": unread}
    return {key: value for key, value in found.items() if value}


def option_readings(tree):
    """{node id: {option id: {e, u}}} of the passives that give one of several choices; the tree's own nodes give none of them."""
    choices = {}
    for node_id, node in tree["nodes"].items():
        if node.get("variantEffects"):
            choices[node_id] = {str(option["effect"]): reading_of_node(option["stats"]) for option in node["variantEffects"]}
    return choices


def not_drawn(tree, nodes, ascendancies):
    """{id: {n, e, u}} of the passives no tree of ours holds: the campaign's rewards, the choices inside an ascendancy passive and passives one
    unlocks. The Path of Building view names and counts them when a pasted build has them."""
    drawn = set(nodes)
    for small_tree in ascendancies.values():
        drawn.update(small_tree["nodes"])
    others = {}
    for node_id, node in tree["nodes"].items():
        if node_id not in drawn and node.get("name"):
            others[node_id] = {"n": node["name"], **reading_of_node(node.get("stats", []))}
    return others


def build_tree_file(version, tree, classes):
    coverage = Counter()
    nodes = build_main_tree(tree, classes, coverage)
    ascendancies = {}
    for entry in classes:
        for ascendancy in entry["ascendancies"]:
            small_tree = build_ascendancy_tree(tree, ascendancy["id"], coverage)
            if small_tree is not None:
                small_tree["groups"] = groups_used(tree, small_tree["nodes"])
                ascendancies[ascendancy["id"]] = small_tree
    print(f"  tree {version}: {len(nodes)} passives, {len(ascendancies)} ascendancies; "
          f"{coverage['read']} effects read, {coverage['unread']} lines unread")
    return {
        "patch": version, "budget": PASSIVE_POINTS, "ascendancyBudget": ASCENDANCY_POINTS, "level": LEVEL,
        "starts": {entry["name"]: start_of_class(tree, entry["index"]) for entry in classes},
        "swaps": {entry["name"]: class_swaps(tree, entry, nodes, coverage) for entry in classes},
        "nodes": nodes, "groups": groups_used(tree, nodes), "orbitRadii": orbit_radii(tree), "ascendancies": ascendancies,
        "notDrawn": not_drawn(tree, nodes, ascendancies), "options": option_readings(tree),
    }


# ---------- gems ----------
def type_names(indexes, tables):
    return [tables["ActiveSkillType"][index]["Id"] for index in indexes or []]


def weapon_classes_of_support(granted, tables):
    classes = []
    for index in granted["SupportWeaponRestrictions"] or []:
        item_class = tables["WieldableClasses"][index]["ItemClass"]
        if item_class is not None:
            classes.append(tables["ItemClasses"][item_class]["Id"])
    return classes


def game_rules(tables):
    """GrantedEffects id -> what the game files say about the gem."""
    support_of_effect = {}
    for support in tables["SupportGems"]:
        gem = tables["SkillGems"][support["SkillGem"]]
        for gem_effect in gem["GemEffects"]:
            granted = tables["GemEffects"][gem_effect]["GrantedEffect"]
            support_of_effect[granted] = support
    times = extra_times(tables)
    reservations = {}
    for row in tables["GrantedEffectsPerLevel"]:
        reservations.setdefault(row["GrantedEffect"], row["ReservationMultiplier"])
    rules = {}
    for index, granted in enumerate(tables["GrantedEffects"]):
        rule = {"isSupport": granted["IsSupport"], "allowed": type_names(granted["AllowedActiveSkillTypes"], tables),
                "added": type_names(granted["AddedActiveSkillTypes"], tables),
                "excluded": type_names(granted["ExcludedActiveSkillTypes"], tables),
                "weapons": weapon_classes_of_support(granted, tables), "families": [], "lineage": False, "types": [], "ignoresMinions": granted["IgnoreMinionTypes"],
                "extraTime": times.get(index, 0), "reservationMultiplier": reservations.get(index) or 0}
        support = support_of_effect.get(index)
        if support is not None:
            rule["families"] = [tables["SupportGemFamily"][family]["Id"] for family in support["Family"]]
            rule["lineage"] = support["IsLineage"]
        if granted["ActiveSkill"] is not None:
            active = tables["ActiveSkills"][granted["ActiveSkill"]]
            rule["types"] = type_names(active["ActiveSkillTypes"], tables)
            rule["minionTypes"] = type_names(active["MinionActiveSkillTypes"], tables)
        rules[granted["Id"]] = rule
    return rules


def levels_by_page(rows):
    """{page: {level: row}}. A page with several skills repeats its levels; the first is the gem's own."""
    pages = {}
    for row in rows:
        levels = pages.setdefault(row["page"], {})
        levels.setdefault(int(row["level"]), row)
    return pages


def requirements_of(row, suffix="", prefix=""):
    """{str, dex, int} a piece asks for, without the zeros."""
    needed = {}
    for short, name in (("str", "strength"), ("dex", "dexterity"), ("int", "intelligence")):
        value = number(row.get(f"{prefix}{name}{suffix}"))
        if value > 0:
            needed[short] = tidy(value)
    return needed


CORPSE_DAMAGE = re.compile(r"Deals Physical damage equal to ([\d.]+)% of Corpse's maximum Life")


def add_corpse_damage(figures, corpse_life):
    """Turns {ofCorpse: a share of the corpse's Life} into physical hit damage, for every gem level."""
    for level in figures.values():
        if "ofCorpse" in level:
            damage = tidy(level.pop("ofCorpse") / 100 * corpse_life)
            level.setdefault("base", {})["physical"] = [damage, damage]


def level_figures(row, constant):
    """One gem level's own figures: {mult} for attacks, {base} hit damage by type, {dot} damage per second, {cost}."""
    figures = {}
    multiplier = row.get("damage multiplier")
    if multiplier:
        figures["mult"] = tidy(float(multiplier))
    base = {}
    dot = {}
    of_corpse = CORPSE_DAMAGE.search(" ".join(lines_of([unescaped(row.get("stat text"))])))
    if of_corpse:
        figures["ofCorpse"] = float(of_corpse.group(1))
    for line in lines_of([unescaped(row.get("stat text"))]):
        ranged = damage_range(line)
        if ranged is not None:
            base.setdefault(ranged[0], [tidy(ranged[1]), tidy(ranged[2])])
            continue
        per_second = damage_per_second(line)
        if per_second is not None:
            dot.setdefault(per_second[0], tidy(per_second[1]))
    if base:
        figures["base"] = base
    if dot:
        figures["dot"] = dot
    cost = number((row.get("cost amounts") or "").split(",")[0])
    cost_type = (constant.get("cost types") or "Mana").split(",")[0]
    if cost > 0 and cost_type == "Mana":
        figures["cost"] = tidy(cost)
    elif cost > 0 and cost_type == "ManaPerMinute":
        figures["costPerSecond"] = tidy(cost / 60)
    return figures


class HigherLevels:
    """The figures of gem levels past 20, which the wiki's tables don't have and "+5 to Level of all Spell Skills" needs.

    Each of the wiki's figures at level 20 is looked for among the gem's columns in the game files; the column that holds the
    same number there gives the other levels. A figure no column holds is not guessed: the skill keeps level 20 only."""

    def __init__(self, tables):
        self.rows = {granted["Id"]: index for index, granted in enumerate(tables["GrantedEffects"])}
        self.sets = {index: [granted["StatSet"], *granted["AdditionalStatSets"]] for index, granted in enumerate(tables["GrantedEffects"])}
        self.of_set = {}
        for row in tables["GrantedEffectStatSetsPerLevel"]:
            self.of_set.setdefault(row["StatSet"], {})[row["GemLevel"]] = row
        self.costs = {}
        self.speeds = {}  # % of the weapon's attack speed
        for row in tables["GrantedEffectsPerLevel"]:
            if row["Level"] == GEM_LEVEL:
                self.speeds[row["GrantedEffect"]] = 100 + (row["AttackSpeedMultiplier"] or 0)
            self.costs.setdefault(row["GrantedEffect"], {})[row["Level"]] = (row["CostAmounts"] or [0])[0]
        self.unmatched = []
        # A normal monster of the boss's level: what a corpse on the ground of its arena was.
        self.corpse_life = next(row["MonsterLife"] for row in tables["DefaultMonsterStats"] if row["DisplayLevel"] == str(MONSTER_LEVEL))

    def multiplier(self, skill_id, place):
        """The attack damage (% of base) of one of the skill's stat sets at the planned level."""
        return 100 + self.of_set[self.sets[self.rows[skill_id]][place]][GEM_LEVEL]["BaseMultiplier"] / 100

    def columns_of(self, skill_id):
        """Every column of the gem: {level: number}, in the units of the wiki's text or a round part of them."""
        columns = []
        for stat_set in self.sets[self.rows[skill_id]]:
            levels = self.of_set.get(stat_set, {})
            if GEM_LEVEL not in levels:
                continue
            columns.append({level: 100 + row["BaseMultiplier"] / 100 for level, row in levels.items()})
            for name in ("BaseResolvedValues", "AdditionalStatsValues"):
                for place in range(len(levels[GEM_LEVEL][name])):
                    columns.append({level: row[name][place] for level, row in levels.items() if place < len(row[name])})
        return columns

    def follow(self, columns, wanted, divisors=(1, 60)):
        """The column with this number at level 20: as it is, or per minute."""
        for divisor in divisors:
            for column in columns:
                if abs(column[GEM_LEVEL] / divisor - wanted) <= 0.051:
                    return {level: value / divisor for level, value in column.items()}
        return None

    def add_to(self, name, skill_id, figures):
        """Fills the levels past 20 into {level: figures}."""
        known = figures[GEM_LEVEL]
        columns = self.columns_of(skill_id)
        followed = {}
        for place in figure_places(known):
            wanted = figure_at(known, place)
            column = self.costs[self.rows[skill_id]] if place[0].startswith("cost") else None
            if place == ("costPerSecond",):
                column = {level: cost / 60 for level, cost in column.items()}
            if column is None:
                column = self.follow(columns, wanted, (1, 10, 100) if place == ("ofCorpse",) else (1, 60))
            elif abs(column.get(GEM_LEVEL, 0) - wanted) > 0.051:
                column = None
            if column is None:
                self.unmatched.append(f"{name} {'.'.join(str(part) for part in place)} {wanted}")
                return
            followed[place] = column
        for level in GEM_LEVELS_KEPT:
            if level not in figures and all(level in column for column in followed.values()):
                copy = json.loads(json.dumps(known))
                for place, column in followed.items():
                    set_figure(copy, place, tidy(column[level]))
                figures[level] = copy


def figure_places(figures):
    """Where each number of a level's figures stands: ("mult",), ("base", "fire", 0), ("dot", "chaos"), ..."""
    places = []
    for key, value in figures.items():
        if not isinstance(value, dict):
            places.append((key,))
            continue
        for damage_type, amount in value.items():
            if isinstance(amount, list):
                places.extend((key, damage_type, index) for index in range(len(amount)))
            else:
                places.append((key, damage_type))
    return places


def figure_at(figures, place):
    for part in place:
        figures = figures[part]
    return figures


def set_figure(figures, place, value):
    for part in place[:-1]:
        figures = figures[part]
    figures[place[-1]] = value


def conversion_effects(lines):
    """"Converts 80% of Physical damage to Lightning damage": the skill's own conversion, first part only."""
    effects = []
    for line in lines:
        match = re.match(r"^Converts ([\d.]+)% of (\w+) damage to (\w+) damage$", line, re.IGNORECASE)
        if match and match.group(2).lower() in DAMAGE_TYPES and match.group(3).lower() in DAMAGE_TYPES:
            effects.append({"kind": "conversion", "stat": "damage", "tags": [match.group(3).lower()],
                            "value": tidy(float(match.group(1))), "from": [match.group(2).lower()]})
    return effects


DEBUFF_LINE = re.compile(r"\bchance to Shock$|\bMagnitude of Shock inflicted$|^Cannot (?:Shock|Ignite)$|% (?:more|less) (?:Ignite Magnitude|Ignite duration|Flammability Magnitude)$"
                         r"|^Ignites you inflict deal Damage [\d.]+% faster$|^Hits Break [\d.]+ Armour$|^Maim on Hit$|^Blind enemies on Hit$")
# Lines of single gems, in the words the vocabulary reads.
DEBUFF_WORDINGS = {
    "Blinds targets Hit": "Blind enemies on Hit",  # Flash Grenade, Twister
    # Incendiary Shot. "More", so with other lines like it this counts a little too little.
    "Ignites you inflict with this skill deal Damage 200% more rapidly": "Ignites you inflict deal Damage 200% faster",
}
EXPOSURE_LINE = re.compile(r"^Oil applies Exposure\b|^Initially applies [\d.]+% Elemental Exposure\b")


def debuff_effects(lines):
    """What the skill's own text says of its shocks, ignites and other debuffs, and whether its hit leaves exposure behind."""
    plain = [DEBUFF_WORDINGS.get(line, line) for line in lines]
    found, unread = read_text([line for line in plain if DEBUFF_LINE.search(line) and not line.startswith("Consumes ")])  # Heat: UNCOUNTED_HITS
    if unread:
        raise RuntimeError(f"unread debuff lines: {unread}")
    if any(EXPOSURE_LINE.match(line) for line in lines):
        found.append(effect("flag", "exposure", None))
    return [compact(one) for one in found]


def tags_of_types(types):
    tags = []
    for name in types:
        tag = TYPE_TAGS.get(name)
        if tag is not None and tag not in tags:
            tags.append(tag)
    return tags


WEAKER_AFTERSHOCKS = "Aftershocks deal 40% less damage"
# Stats of the game files that a gem's text doesn't show.
NEVER_INFLICTS = {"never_shock": "noShock", "never_ignite": "noIgnite", "never_chill": "noChill"}


# A projectile that hits, with the area damage in another part of the gem ("Explosion", "Beam", "Wall"): bonuses to area damage don't reach the hit
# that is counted. A part of this name with a radius of its own (Gas Arrow, Molten Blast) deals its damage in an area.
SINGLE_HIT_PARTS = {"Projectile", "Arrow", "Spear"}
OWN_RADIUS = re.compile(r"\b(?:Explosion|Impact|Burst) radius is\b")
SINGLE_HITS = {"Electrocuting Arrow"}  # its text has no headings; only the rods it leaves are an area
# Skills with projectiles in another part than the hit that is counted: a swing, a whirlwind, an eruption.
NOT_THE_PROJECTILE = {"Charged Slash", "Falling Thunder", "Volcano", "Whirlwind Lance"}


def first_heading(text):
    """The name of the part a gem's text starts with, or None."""
    match = re.search(r"<big>(.*?)</big>", unescaped(text))
    return re.sub(r"\{\{c\|gem\|(.*?)\}\}|<[^>]*>", r"\1", match.group(1)).strip() if match else None


def bonuses_missing(name, tags, part, lines):
    """Which of the skill's tags don't describe the hit that is counted: damage bonuses for them do nothing to it. The tags stay,
    as "+1 to Level of all Projectile Skills" goes by the skill."""
    if name in NOT_THE_PROJECTILE:
        return ["projectile"]
    is_single = name in SINGLE_HITS or part in SINGLE_HIT_PARTS
    if is_single and {"projectile", "area"} <= set(tags) and not any(OWN_RADIUS.search(line) for line in lines):
        return ["area"]
    return []


def note_missing_bonuses(skill, part):
    missing = bonuses_missing(skill["page"], skill["tags"], part, skill["text"])
    skill.pop("noBonusFor", None)
    if missing:
        skill["noBonusFor"] = missing


def main_skill(gem, rule, levels, hidden, higher):
    """The gem as a skill a build is planned around, or None when it isn't one or the wiki has no damage for it."""
    types = set(rule["types"])
    barred = NOT_MAIN_TYPES - {"RequiresCharges"} if gem["page"] in SPENDING_SKILLS else NOT_MAIN_TYPES
    if types & barred or not types & {"Attack", "Spell"}:
        return None
    constant = levels.get(0, {})
    figures = {}
    for level in GEM_LEVELS_KEPT:
        if level in levels:
            figures[level] = level_figures(levels[level], constant)
    at_planned_level = figures.get(GEM_LEVEL, {})
    is_attack = "Attack" in types
    if is_attack and "mult" not in at_planned_level:
        return None
    if gem["page"] in DAMAGE_PARTS:
        at_planned_level["base"] = damage_part(gem, DAMAGE_PARTS[gem["page"]])
    if not is_attack and "base" not in at_planned_level and "dot" not in at_planned_level:
        return None
    higher.add_to(gem["page"], gem["skill id"], figures)
    add_corpse_damage(figures, higher.corpse_life)
    lines = [highest_of_range(line) for line in first_section(gem["stat text"])]
    skill = {"name": gem["active skill name"] or gem["page"], "page": gem["page"], "attack": is_attack,
             "tags": tags_of_types(rule["types"]), "types": rule["types"], "levels": figures, "text": lines}
    note_missing_bonuses(skill, DAMAGE_PARTS.get(gem["page"]) or first_heading(gem["stat text"]))
    weapons = [name for name in (gem.get("item class id restriction") or "").split(",") if name in ITEM_CLASSES_POE2]
    if weapons:
        skill["weapons"] = weapons
    skill["castTime"] = tidy(number(gem.get("cast time"), 1))
    if is_attack and number(constant.get("attack time")) > 0:
        skill["attackTime"] = tidy(float(constant["attack time"]))  # in place of the weapon's
    if rule["extraTime"] > 0:
        skill["extraTime"] = tidy(rule["extraTime"])
    if gem["page"] in FIXED_SPEED_SKILLS:
        skill["fixedSpeed"] = True
    speed = number(constant.get("attack speed multiplier"), 100)
    if is_attack and speed != 100:
        skill["speed"] = tidy(speed)
    if constant.get("critical strike chance"):
        skill["crit"] = tidy(float(constant["critical strike chance"]))
    if number(constant.get("cooldown")) > 0:
        skill["cooldown"] = tidy(float(constant["cooldown"]))
        skill["uses"] = int(number(constant.get("stored uses"), 1))
    skill.update(resource_figures(gem, skill))
    if any(ITEM_CLASSES_POE2[name].get("dualWield") for name in weapons):
        skill["dualWield"] = dual_wielding(lines)
    effects = conversion_effects(lines) + debuff_effects(lines) + form_effects(skill)
    for hidden_stat, flag in NEVER_INFLICTS.items():
        if hidden.get(hidden_stat) and not any(found["stat"] == flag for found in effects):
            effects.append(compact(effect("flag", flag, None)))
    if effects:
        skill["e"] = effects
    needed = requirements_of(levels[GEM_LEVEL], suffix=" requirement")
    if needed:
        skill["requires"] = needed
    if WEAKER_AFTERSHOCKS in lines:
        skill["aftershockDamage"] = 0.6
    if POISON_ONLY_LINE in lines:
        skill["poisonOnly"] = True
    if gem["page"] in SITUATIONAL_SKILLS:
        skill["situational"] = SITUATIONAL_SKILLS[gem["page"]]
    skill.update(hit_figures(gem["page"], hidden))
    if gem["page"] in JAGGED_SKILLS:
        skill["jagged"] = jagged_ground(gem, higher)
    if gem["page"] in BLADE_SKILLS:
        skill["blades"] = buried_blades(skill, gem)
    if gem["page"] in MORE_PROJECTILES:
        skill["moreProjectiles"] = {"as": MORE_PROJECTILES[gem["page"]], "of": SPREAD_SKILLS.get(gem["page"], GATHERING_SKILLS.get(gem["page"], [1])[0] if gem["page"] in GATHERING_SKILLS else 1)}
        if gem["page"] in GATHERING_SKILLS:
            skill["moreProjectiles"].update({"each": GATHERING_SKILLS[gem["page"]][1], "hovering": GATHERING_SKILLS[gem["page"]][2]})
    if gem["page"] in MOLTEN_SKILLS:
        skill["molten"] = molten_fissures(gem["page"], lines)
    if gem["page"] in STRIKE_SEQUENCES:
        take_strikes(skill, gem, higher)
    return skill


# Main skills that leave Molten Fissures, with how many of them an Aftershock finds under the boss: judged. Fury of the Mountain's go in random directions.
def jagged_ground(gem, higher):
    """{seconds, lands, byRage} of the Jagged Ground it leaves; with limit and strength, how much stronger than the Slam it erupts, if it does by itself."""
    rule = JAGGED_SKILLS[gem["page"]]
    text = "\n".join(highest_of_range(line) for line in lines_of([gem["stat text"]]))
    ground = {"lands": rule["lands"]}
    if "byRage" in rule:
        return {**ground, "byRage": True, "seconds": int(re.search(r"Jagged Ground duration is (\d+) seconds", text).group(1))}
    eruption = multipliers_of_part(gem, rule["detonates"], higher)[GEM_LEVEL]
    impact = higher.multiplier(gem["skill id"], 0)
    return {**ground, "seconds": int(re.search(r"Creates Jagged Ground with (\d+) seconds Detonation Time", text).group(1)),
            "limit": int(re.search(r"Limit (\d+) Jagged Ground patches", text).group(1)), "strength": tidy(eruption / impact)}


def buried_blades(skill, gem):
    """What it leaves: {perUse, seconds, limit}. For a skill that explodes them also near, lands, eruption and explosion (over its own hit), primed (more) and
    release (how many attack times a use takes, one more when primed)."""
    text = "\n".join(highest_of_range(line) for line in lines_of([gem["stat text"]]))
    blades = {**BLADE_SKILLS[gem["page"]], "seconds": int(re.search(r"Blade duration is (\d+) seconds", text).group(1)), "limit": int(re.search(r"Limit (\d+) active Blades", text).group(1))}
    if "near" not in blades:
        return blades
    own = skill["levels"][GEM_LEVEL]["mult"]
    share = lambda title: tidy(float(DAMAGE_OF_BASE.search(plain_part(gem, title)).group(1)) / own)
    primed = int(re.search(r"Primed blade explosions deal (\d+)% more damage", text).group(1))
    return {**blades, "eruption": share("Eruption"), "explosion": share("Explosion"), "primed": tidy(1 + primed / 100), "release": tidy(1 / skill["shareOfUse"])}


MOLTEN_SKILLS = {"Volcanic Fissure": 0.75, "Fury of the Mountain": 0.5}


def molten_fissures(page, lines):
    """{seconds, limit, lands} of the fissures it leaves."""
    text = "\n".join(lines)
    return {"seconds": int(re.search(r"Fissure duration is (\d+) seconds", text).group(1)), "limit": int(re.search(r"Limit (\d+) Fissures", text).group(1)),
            "lands": MOLTEN_SKILLS[page]}


BOLTS_LOADED = re.compile(r"\+?([\d.]+) Bolts? loaded per clip|Can store up to ([\d.]+) Bolts")
RELOAD_SPEED = re.compile(r"([\d.]+)% (more|less) Reload speed")


def clip_figures(gem, is_burst):
    """How a crossbow's clip works for this ammunition: {bolts, reloadSpeed: % of the weapon's own, burst}."""
    text = "\n".join(highest_of_range(line) for line in first_section(gem["stat text"]))
    bolts = BOLTS_LOADED.search(text)
    if bolts is None:
        raise RuntimeError(f"{gem['page']}: its text no longer says how many bolts it loads")
    clip = {"bolts": int(bolts.group(1) or bolts.group(2))}
    speed = RELOAD_SPEED.search(text)
    if speed is not None:
        clip["reloadSpeed"] = tidy(100 + float(speed.group(1)) * (1 if speed.group(2) == "more" else -1))
    if is_burst:
        clip["burst"] = True
    return clip


SET_OFF_TYPES = ["Triggered", "InbuiltTrigger", "TriggersOtherSkill"]


def skill_of_part(gem, rules, levels, hidden, higher):
    """A skill whose damage stands in a later part of its gem's text (PART_SKILLS), made from that part and the game files."""
    rule = PART_SKILLS[gem["page"]]
    is_ammunition = "CrossbowAmmoSkill" in rules[gem["skill id"]]["types"]
    is_trap = "ThrowsTrap" in rules[gem["skill id"]]["types"]
    skill_id = gem["skill id"].replace("Ammo", "") if is_ammunition else gem["skill id"].replace("Throw", "") if is_trap else gem["skill id"]
    row_index = higher.rows[skill_id]
    if is_trap:
        higher.costs[row_index] = higher.costs[higher.rows[gem["skill id"]]]  # paid for the throw
    multiplier = higher.multiplier(skill_id, rule["set"])
    part = part_text(gem, rule["part"])
    shown = re.search(r"Attack Damage: ([\d.]+)% of base", highest_of_range(re.sub(r"<[^>]*>|\{\{[^|}]*\|[^|}]*\||\}\}", "", part)))
    if shown is not None and abs(float(shown.group(1)) - multiplier) > 0.5:
        raise RuntimeError(f"{gem['page']}: its {rule['part']} deals {shown.group(1)}% in the wiki and {multiplier}% in the game files")
    lines = [line for line in lines_of([part]) if not line.startswith("Cost:")]
    types = rules[skill_id]["types"] + (["CrossbowAmmoSkill"] if is_ammunition else [])
    if is_trap:
        types = [name for name in types if name not in SET_OFF_TYPES] + ["ThrowsTrap", "Hazard", "Cooldown"]
    figures = {0: {**levels[0], "attack speed multiplier": higher.speeds[row_index]},
               GEM_LEVEL: {**levels[GEM_LEVEL], "damage multiplier": multiplier, "cost amounts": str(higher.costs[row_index][GEM_LEVEL]), "stat text": ""}}
    skill = main_skill({**gem, "skill id": skill_id, "active skill name": gem["page"], "stat text": "<br>".join(lines)},
                       {**rules[skill_id], "types": types}, figures, hidden, higher)
    if skill is None:
        raise RuntimeError(f"{gem['page']}: no skill came out of its part {rule['part']}")
    note_missing_bonuses(skill, rule["part"])
    if is_trap:
        skill["types"] = [*types, *SET_OFF_TYPES]  # what a support asks of the skill it is put in, and of the explosion
        skill["trap"] = True
    if rule.get("cloud"):
        skill.update({"poisonOnly": True, "onePoison": True})
    if "fragments" in rule:
        for level in skill["levels"].values():
            level["mult"] = tidy(level["mult"] * rule["fragments"] * FRAGMENTS_LAND)
    if "also" in rule:
        others = sum(count * higher.multiplier(skill_id, place) for place, count in rule["also"].items())
        skill["shareOfUse"] = tidy(skill.get("shareOfUse", 1) + others / multiplier)
    if "mostPerSecond" in rule:
        skill["mostPerSecond"] = tidy(rule["mostPerSecond"])
    if is_ammunition:
        skill["clip"] = clip_figures(gem, rule.get("burst", False))
        if rule.get("burst"):
            skill["shareOfUse"] = tidy(skill["shareOfUse"] * skill["clip"]["bolts"])
    return skill


# Minions a build can be planned around: those that stay (they reserve Spirit) and whose own attack deals their damage, each with
# its monster in the game files. Left out: the mages and the Cleric (spells; the files give no damage for them the way they do for
# an attack), Raise Zombie (20 seconds, from corpses), Raging Spirits (made by Fire Spells) and Companions other than Wolf Pack (one, with
# skills of its own, or without its Spirit cost in the wiki's tables).
MINION_SKILLS = {"Skeletal Sniper": "SkeletonArcherPlayerSummoned", "Skeletal Reaver": "SkeletonReaverPlayerSummoned",
                 "Skeletal Brute": "SkeletonBrutePlayerSummoned", "Skeletal Arsonist": "SkeletonArsonistPlayerSummoned",
                 "Wolf Pack": "WolfCompanionPlayerSummoned"}
# Gems whose Spirit pays for a whole pack, once: {gem: the line that says how many}.
PACKS = {"Wolf Pack": re.compile(r"^Summons (\d+) Wolves$")}
# Lines of the minion's attack that the gem's text doesn't have.
MINION_ATTACK_LINES = {"Skeletal Arsonist": ["Converts 100% of Physical damage to Fire damage"]}


def minion_monster(name, tables):
    """The MonsterVarieties row of the minion. Some ids end in "_"."""
    wanted = "/" + MINION_SKILLS[name]
    for row in tables["MonsterVarieties"]:
        if row["Id"].rstrip("_").endswith(wanted):
            return row
    raise RuntimeError(f"{name}: no monster {wanted} in the game files any more")


def minion_spirit(name, levels):
    """What the gem reserves: a figure for each level, or one for all of them in the row of level 0."""
    spirit = number(levels[GEM_LEVEL]["spirit reservation flat"]) or number(levels.get(0, {}).get("spirit reservation flat"))
    if spirit <= 0:
        raise RuntimeError(f"{name}: the wiki has no Spirit cost for it any more")
    return tidy(spirit)


def minion_skill(gem, rule, levels, tables):
    """A minion as the skill a build is planned around: its hit at each gem level, as a spell's base damage is written."""
    monster = minion_monster(gem["page"], tables)
    kind = tables["MonsterTypes"][monster["MonsterType"]]
    if not kind["BaseDamageIgnoresAttackSpeed"]:
        raise RuntimeError(f"{gem['page']}: its damage now depends on its attack speed, which the figures here don't allow for")
    damage_at = {row["DisplayLevel"]: row["MinionDamage"] for row in tables["DefaultMonsterStats"]}
    monster_level = {row["GemLevel"]: row["MinionLevel"] for row in tables["MinionGemLevelScaling"]}
    own_attack = tables["GrantedEffects"][monster["GrantedEffects"][0]]  # the others are its Command skill and what it does on death
    # The basic attack is one for every weapon, so its types name them all ("Melee" and "Projectile"): the gem says which are its own.
    attack_types = [name for name in type_names(tables["ActiveSkills"][own_attack["ActiveSkill"]]["ActiveSkillTypes"], tables)
                    if name in rule["minionTypes"]]
    figures = {}
    for level in GEM_LEVELS_KEPT:
        hit = damage_at[str(monster_level[level])] * monster["DamageMultiplier"] / 100
        spread = kind["DamageSpread"] / 100
        figures[level] = {"base": {"physical": [tidy(hit * (1 - spread)), tidy(hit * (1 + spread))]}}
    skill = {"name": gem["page"], "page": gem["page"], "attack": False, "minion": True, "tags": ["minion", *tags_of_types(attack_types)],
             "types": rule["types"], "minionTypes": rule["minionTypes"], "levels": figures,
             "text": [highest_of_range(line) for line in first_section(gem["stat text"])],
             "castTime": tidy(monster["AttackSpeed"] / 1000), "crit": tidy(monster["AttackCrit"] * 100),
             "spirit": minion_spirit(gem["page"], levels)}
    effects = [{**found, "subject": "minion"} for found in conversion_effects(MINION_ATTACK_LINES.get(gem["page"], []))]
    if gem["page"] in PACKS:
        skill["pack"] = pack_size(gem["page"], levels)
        effects.extend(companion_effects(skill["pack"], monster, tables))
    if effects:
        skill["e"] = effects
    needed = requirements_of(levels[GEM_LEVEL], suffix=" requirement")
    if needed:
        skill["requires"] = needed
    return skill


def companion_names(tables):
    """Every gem that puts a companion beside the character, for a pasted build."""
    names = {row["DisplayedName"] for row in tables["ActiveSkills"] if "CreatesCompanion" in type_names(row["ActiveSkillTypes"], tables)}
    return sorted(name for name in names if name and "DNT" not in name)


def pack_size(name, levels):
    match = PACKS[name].match(shown_text(levels[GEM_LEVEL]["stat text"]))
    if match is None:
        raise RuntimeError(f"{name}: its text no longer says how many it summons")
    return int(match.group(1))


def companion_effects(size, monster, tables):
    """What having the pack beside you is to the engine: how many, and the life one of them has to take damage for you."""
    monster_level = {row["GemLevel"]: row["MinionLevel"] for row in tables["MinionGemLevelScaling"]}[GEM_LEVEL]
    life = next(row["AllyLife"] for row in tables["DefaultMonsterStats"] if row["DisplayLevel"] == str(monster_level))
    return [{"kind": "flat", "stat": "companions", "value": size},
            {"kind": "flat", "stat": "companionLife", "value": tidy(life * monster["LifeMultiplier"] / 100)}]


# The support a pack kept beside the character is planned with: it costs no Spirit, and a tenth of the damage from hits goes to a companion first.
COMPANION_SUPPORT = "Loyalty"


def companion_buff(skill, supports):
    """A pack kept beside another main skill, as a Spirit buff. "alone": what it gives without the support. Its own damage isn't counted: without
    supports and gear of its own six wolves deal about a thousand a second."""
    support = next(one for one in supports if one["name"] == COMPANION_SUPPORT)
    if support.get("hiddenCost") or support.get("reservationMultiplier") or {found["stat"] for found in support["e"]} != {"companionBeforeLife", "life"}:
        raise RuntimeError(f"{COMPANION_SUPPORT} changed: {support}")
    alone = [found for found in skill["e"] if found["stat"] in ("companions", "companionLife")]
    supported = [{**found, "stat": "companionLife"} if found["stat"] == "life" else found for found in support["e"]]
    return {"name": skill["name"], "spirit": skill["spirit"], "companion": True, "supports": [COMPANION_SUPPORT], "e": [*alone, *supported],
            "alone": alone, "tags": ["minion"], "text": [*skill["text"], *support["text"]]}


# Trigger gems whose Energy the engine can count: what gives it, how much per Power of the enemy, and what the triggered spell
# loses, from the game files (cast_on_crit_gain_X_centienergy_per_monster_power_on_crit 100, trigger_meta_gem_damage_+%_final -20).
# Fire Spell on Hit comes from a Smith of Kitava passive ("needs"), its spells cost nothing (no_cost), and at level 20 deal 400%
# increased damage (poe2wiki.net/wiki/Fire_Spell_on_Hit, version 1.0.0). Cast on Elemental Ailment counts its shocks only: freezes
# and ignites aren't modelled yet, so it does at least this much. Left out: those fed by blocks, dodge rolls, charms and kills, the
# other Invocations (used by hand), and Mjölner's.
TRIGGER_GEMS = {
    "Cast on Critical": {"on": "crit", "energy": 1, "damage": -20},
    "Cast on Elemental Ailment": {"on": "shock", "energy": 1, "damage": 0},
    "Fire Spell on Hit": {"on": "meleeHit", "energy": 3, "damage": 0, "needs": "grantsFireSpellOnHit", "spellType": "Fire", "isFree": True,
                          "e": [{"kind": "increased", "stat": "damage", "value": 400}]},
    # A Dueling Wand's Invocation: 2 Energy per 0.1 seconds of the base cast time of each spell cast, spent by hand whenever there is enough.
    # Its own use takes no time (cast time 0), and a granted skill reserves no Spirit.
    "Spellslinger": {"on": "cast", "energy": 20, "damage": 0, "granted": True},
}
ENERGY_LINE = re.compile(r"^([\d.]+)% increased Energy gained$")


def trigger_gem(gem, levels):
    lines = [highest_of_range(line) for line in lines_of([unescaped(gem["stat text"])])]
    increases = [float(match.group(1)) for match in map(ENERGY_LINE.match, lines) if match]
    if len(increases) != 1:
        raise RuntimeError(f"{gem['page']}: its text no longer says how much more Energy it gains at level {GEM_LEVEL}")
    return {"name": gem["page"], "page": gem["page"], **TRIGGER_GEMS[gem["page"]], "increased": tidy(increases[0]),
            "spirit": tidy(number(levels[0]["spirit reservation flat"])), "text": lines,
            "requires": requirements_of(levels[GEM_LEVEL], suffix=" requirement")}


# Totems that attack by themselves: the attack each makes in the game files, how many of its hits land on one boss, and which of its
# stat sets one hit has. Artillery Ballista "Hits 4 times per salvo"; Siege Ballista lets three bolts fall around the target, of
# which one is counted, with its explosion. Left out: Dark Effigy and Burning Effigy (they fire only at enemies another skill
# already burns or poisons), and those that use a skill socketed in them (Ancestral Warrior Totem, Spell Totem, Mortar Cannon).
TOTEM_SKILLS = {
    "Artillery Ballista": {"attack": "ArtilleryBallistaProjectilePlayer", "hits": 4, "sets": [0]},
    "Siege Ballista": {"attack": "SiegeBallistaProjectilePlayer", "hits": 1, "sets": [0, 1]},
    "Shockwave Totem": {"attack": "ShockwaveTotemQuakePlayer", "hits": 1, "sets": [0]},  # its second hit needs Jagged Ground
}
# Of Siege Ballista's bolt 60% turns to fire and of its explosion all: weighed by their damage, 87% and 174%.
TOTEM_LINES = {"Siege Ballista": ["Converts 87% of Physical damage to Fire damage"]}


def totem_skill(gem, rule, levels, rules, tables):
    """A totem as the skill a build is planned around: the character's weapon and passives, the totem's own multiplier and speed."""
    known = TOTEM_SKILLS[gem["page"]]
    row = next(index for index, granted in enumerate(tables["GrantedEffects"]) if granted["Id"] == known["attack"])
    granted = tables["GrantedEffects"][row]
    all_sets = [granted["StatSet"], *granted["AdditionalStatSets"]]
    counted = [all_sets[place] for place in known["sets"]]
    figures = {level: {"mult": 0} for level in GEM_LEVELS_KEPT}
    for stat_set in tables["GrantedEffectStatSetsPerLevel"]:
        if stat_set["StatSet"] in counted and stat_set["GemLevel"] in figures:
            figures[stat_set["GemLevel"]]["mult"] += tidy(100 + stat_set["BaseMultiplier"] / 100)  # the files give hundredths of a percent, off 100%
    cost = number((levels[GEM_LEVEL].get("cost amounts") or "").split(",")[0])
    speed = next(entry["AttackSpeedMultiplier"] for entry in tables["GrantedEffectsPerLevel"] if entry["GrantedEffect"] == row)
    for level in figures:
        figures[level]["cost"] = tidy(cost)
    attack_types = rules[known["attack"]]["types"]
    lines = [highest_of_range(line) for line in lines_of([re.sub(r"<big>.*?</big>", "", unescaped(gem["stat text"]))])]
    skill = {"name": gem["page"], "page": gem["page"], "attack": True, "totem": True, "tags": tags_of_types([*rule["types"], *attack_types]),
             "types": [*rule["types"], *attack_types], "levels": figures, "text": lines, "castTime": 1, "speed": tidy(100 + speed),
             "weapons": [name for name in (gem.get("item class id restriction") or "").split(",") if ITEM_CLASSES_POE2.get(name, {}).get("attack")]}
    if known["hits"] != 1:
        skill["shareOfUse"] = known["hits"]
    effects = conversion_effects(TOTEM_LINES.get(gem["page"], []))
    if effects:
        skill["e"] = effects
    needed = requirements_of(levels[GEM_LEVEL], suffix=" requirement")
    if needed:
        skill["requires"] = needed
    return skill


# What a skill's own lines say of two weapons: (the line, how many hits a use has then). A hit with each weapon is two. Of a
# sequence that names its third attack there are three; one that names only the first says nothing of its length, so that
# attack's second hit isn't counted.
DUAL_WIELD_HITS = [
    (re.compile(r"\bboth weapons Hit separately|^Both weapons Hit separately"), 2),
    (re.compile(r"^(?:First|Second) and third Attack Hit separately with both weapons"), 5 / 3),
    (re.compile(r"^Performs an additional main hand Hit while Dual Wielding"), 2),
    (re.compile(r"^Fires 35% more Projectiles while Dual Wielding"), 1.35),
]
DUAL_WIELD_CHANGES = [
    ("damage", re.compile(r"\b([\d.]+)% (more|less) damage\b")),
    ("speed", re.compile(r"\b([\d.]+)% (more|less) attack speed\b")),
]


def dual_wielding(lines):
    """What a second weapon does to the skill: {hits, damage, speed}, the last two in percent more. Empty: the hands alternate."""
    rule = {}
    for line in lines:
        if "Dual Wielding" not in line:
            continue
        for pattern, hits in DUAL_WIELD_HITS:
            if pattern.search(line):
                rule["hits"] = tidy(hits)
        for stat, pattern in DUAL_WIELD_CHANGES:
            match = pattern.search(line)
            if match:
                rule[stat] = tidy(float(match.group(1)) * (1 if match.group(2) == "more" else -1))
    return rule


def resource_figures(gem, skill):
    """What the skill does with charges, Infusions and Rage, and the animal form it is used in: {spends, rageUse, form}."""
    page = gem["page"]
    figures = {}
    if page in SPENDING_SKILLS:
        figures["spends"] = SPENDING_SKILLS[page]
    if page in INFUSED_SPELLS:
        kind, heading, longer = INFUSED_SPELLS[page]
        figures["spends"] = {"kind": kind, "one": True, "hits": [1, 1], "time": [1, tidy(1 + longer / skill["castTime"])],
                             "base": infused_base(gem["stat text"], heading, skill["levels"][GEM_LEVEL]["base"])}
    if page in RAGE_SKILLS:
        points, hits = RAGE_SKILLS[page]
        figures["rageUse"] = {"points": points, "hits": tidy(hits)}
    for name, form in FORM_TYPES.items():
        if "Shapeshift" in skill["types"] and name in skill["types"]:
            figures["form"] = form
    return figures


def infused_base(text, heading, base):
    """The infused use's damage of each type over the plain use's whole: {"cold": 2.28, "lightning": 1.14}."""
    lines = lines_of([unescaped(text)])
    plain = sum((low + high) / 2 for low, high in base.values())
    found = {}
    for line in lines[lines.index(heading) + 1:]:
        ranged = damage_range(highest_of_range(line))
        if ranged is None:
            continue
        name, low, high = ranged
        if name in found:
            break  # the next part's damage
        found[name] = tidy((low + high) / 2 / plain)
    if not found:
        raise SystemExit(f"no damage under {heading}")
    return found


def form_effects(skill):
    effects, unread = read_text(FORM_LINES.get(skill.get("form"), []))
    if unread:
        raise SystemExit(f"form lines not read: {unread}")
    return [compact(found) for found in effects]


def part_text(gem, title):
    """The part of the gem's text under this heading."""
    text = unescaped(gem["stat text"])
    part = re.search(rf"<big>(?:<[^>]*>)*{title}(?:<[^>]*>)*</big>(.*?)(?=<big>|$)", text, re.S)
    if part is None:
        raise RuntimeError(f"{gem['page']}: its text has no part named {title} any more")
    return part.group(1)


def damage_part(gem, title):
    """{type: [least, most]} at level 20, from the part of the gem's text under this heading."""
    ranges = filter(None, (damage_range(highest_of_range(line)) for line in lines_of([part_text(gem, title)])))
    return {damage_type: [tidy(least), tidy(most)] for damage_type, least, most in ranges}


# ---------- skills that items grant ----------
AURA_LINE = re.compile(r"^Aura grants (.+)$")
GRANTED_AURAS = {"Purity of Fire", "Purity of Ice", "Purity of Lightning", "Impurity", "Transience"}


def granted_effects(gems, buffs, pages):
    """What a skill granted by an item does for the character: {page: {e, setUp, unleash}}. It reserves no Spirit
    (poe2wiki.net/wiki/Granted_skill), at level 20, which a Perfect Flux gives it. Not counted: Discipline (its Energy Shield is added to the
    total, after every increase), Malice (Critical Weakness), Fulmination, Heart of Ice, Consecrate, Galvanic Field, Mana Drain."""
    texts = {gem["page"]: [highest_of_range(line) for line in first_section(gem["stat text"])] for gem in gems}
    granted = {buff["name"]: {"e": buff["e"]} for buff in buffs if buff["e"]}
    for page in GRANTED_AURAS:
        effects, unread = read_text([AURA_LINE.match(line).group(1) for line in texts[page]])
        if unread:
            raise RuntimeError(f"{page}'s text changed: {unread} isn't read")
        granted[page] = {"e": [compact(found) for found in effects]}
    check_demon_form(texts)
    cast_times = {gem["page"]: tidy(number(gem["cast time"])) for gem in gems}
    unleash = "\n".join(texts["Unleash (skill)"])
    granted["Unleash (skill)"] = {"unleash": {
        "castTime": cast_times["Unleash (skill)"], "cooldown": tidy(number(pages["Unleash (skill)"][0]["cooldown"])),
        "castTimes": float(re.search(r"([\d.]+)% of Empowered Skill's cast time is added", unleash).group(1)) / 100,
        "repeats": int(re.search(r"Empowered Spell Repeats (\d+) times", unleash).group(1))}}
    sigil = "\n".join(texts["Sigil of Power"])
    per_stage = float(re.search(r"Buff grants ([\d.]+)% more Spell damage per Stage", sigil).group(1))
    seconds = float(re.search(r"Sigil duration is ([\d.]+) seconds", sigil).group(1))
    if "Gains a Stage when you Spend a total of 50% of your Maximum Mana while in Area" not in sigil or "Maximum 4 Stages" not in sigil:
        raise RuntimeError("Sigil of Power's stages changed, see sigilUptime in public/build2gen.js")
    granted["Sigil of Power"] = {"e": [compact(effect("more", "damage", 4 * per_stage, ["spell"], "sigil"))], "setUp": {"castTime": cast_times["Sigil of Power"], "seconds": seconds}}
    granted["Radiance"] = {"e": [compact(effect("flag", "ignitesNearby", None))]}  # its burn itself isn't counted: under 300 damage a second before increases
    return granted


def skills_of_items(gems):
    """{item page: [skill pages]}: what each item grants, from the wiki's table."""
    page_of = {gem["skill id"]: gem["page"] for gem in gems}
    rows = wiki_rows("inherent-skills", "inherent_skills", ["inherent_skills._pageName=page", "inherent_skills.inherent_skills_ids=ids"])
    return {row["page"]: [page_of[skill_id] for skill_id in row["ids"].split(",") if skill_id in page_of] for row in rows if row["ids"]}


GRANTING_CLASSES = ["Wand", "Staff", "Sceptre"]
RANDOM_BUFF_LINE = re.compile(r"<Random (\d+) Spirit")


def granting_bases(items, granted_by, granted, triggers, main_skills):
    """The bases of rares that grant something counted: {class: [{name, requires, text, grants, e, setUp}]}, and the amulets that grant any
    persistent buff of one Spirit cost ({spirit, fewer: affixes they lack}). main_skills get the base they come from."""
    from_triggers = {gem["name"] for gem in triggers if gem.get("granted")}
    bases = {class_id: [] for class_id in [*GRANTING_CLASSES, "Amulet"]}
    for item in items:
        if item["rarity id"] != "normal" or not is_droppable(item) or item["class id"] not in bases:
            continue
        base = {"name": item["name"], "requires": requirements_of(item, prefix="required ") or {}}
        if item["class id"] == "Amulet":
            text = unescaped(item.get("implicit stat text"))
            spirit = RANDOM_BUFF_LINE.search(text)
            if spirit:
                fewer = {side: 1 for side, word in (("p", "Prefix"), ("s", "Suffix")) if f"-1 {word} Modifier Allowed" in text}
                bases["Amulet"].append({**base, "spirit": int(spirit.group(1)), "fewer": fewer})
            continue
        pages = granted_by.get(item["page"], [])
        for page in pages:
            for skill in main_skills:
                if skill["page"] == page and page in GRANTED_SPELLS and "weaponBase" not in skill:
                    skill.update({"weapons": [item["class id"]], "weaponBase": {**base, "grants": [page]}})
            for skill in main_skills:
                if skill.get("setUp", {}).get("page") == page:
                    skill["weaponBase"] = {**base, "grants": [page]}
            if page in granted or page in from_triggers:
                bases[item["class id"]].append({**base, "text": [f"Grants Skill: Level 20 {page.replace(' (skill)', '')}"], "grants": [page], **granted.get(page, {})})
    without = [skill["name"] for skill in main_skills if skill["page"] in GRANTED_SPELLS and "weaponBase" not in skill]
    if without or len(bases["Amulet"]) != 3:
        raise RuntimeError(f"no base grants {without}, or the amulets that grant buffs changed: {bases['Amulet']}")
    return bases


def add_granted_to_uniques(uniques, granted_by, granted):
    for unique in uniques:
        pages = granted_by.get(unique["name"], [])
        if pages:
            unique["grants"] = pages
            unique["e"] = unique["e"] + [found for page in pages for found in granted.get(page, {}).get("e", [])]
            for page in pages:
                unique.update({key: value for key, value in granted.get(page, {}).items() if key != "e"})


LESS_SPEED = re.compile(r"([\d.]+)% less Attack Speed", re.IGNORECASE)
DAMAGE_OF_BASE = re.compile(r"Attack Damage: ([\d.]+)% of base")


# Parts dealt by something the skill makes, which the game files keep elsewhere: taken to grow with the gem level as the skill itself does.
PARTS_OF_OTHERS = {"Shade Dash", "Eruption"}


def plain_part(gem, title):
    """A part of the gem's text as its lines say it at the planned level."""
    return "\n".join(highest_of_range(line) for line in lines_of([part_text(gem, title)]))


def multipliers_of_part(gem, title, higher, place=None):
    """{level: % of base} of the part under this heading, from the stat set that has its number at the planned level."""
    shown = DAMAGE_OF_BASE.search(plain_part(gem, title))
    sets = [{level: 100 + row["BaseMultiplier"] / 100 for level, row in higher.of_set.get(stat_set, {}).items()} for stat_set in higher.sets[higher.rows[gem["skill id"]]]]
    if place is not None:
        return sets[place]
    if shown is None:
        raise RuntimeError(f"{gem['page']}: no damage under {title}; the game files have {[levels.get(GEM_LEVEL) for levels in sets]}")
    for levels in sets:
        if abs(levels.get(GEM_LEVEL, 0) - float(shown.group(1))) < 0.5:
            return levels
    if title in PARTS_OF_OTHERS:
        return {level: value * float(shown.group(1)) / sets[0][GEM_LEVEL] for level, value in sets[0].items()}
    raise RuntimeError(f"{gem['page']}: {title} deals {shown.group(1)}% in the wiki, and no part does in the game files")


def conversions_of_part(gem, title):
    return {found["tags"][0]: found["value"] for found in conversion_effects(lines_of([part_text(gem, title)]))}


def pieces_of_strike(skill, gem, strike, higher):
    """What one strike deals: [{levels, hits, both, conversions}]."""
    own_conversions = {found["tags"][0]: found["value"] for found in skill.get("e", []) if found["kind"] == "conversion"}
    pieces = []
    for title in (strike.get("part"), strike.get("besides", "")):
        if title == "":
            continue
        own = title is None
        pieces.append({"levels": {level: figures["mult"] for level, figures in skill["levels"].items()} if own else multipliers_of_part(gem, title, higher, strike.get("set")),
                       "conversions": own_conversions if own else conversions_of_part(gem, title), "hits": strike.get("hits", 1), "both": strike.get("both", False)})
    return pieces


def time_of_strike(gem, strike):
    title = strike.get("less") or strike.get("part")
    slower = LESS_SPEED.search(plain_part(gem, title)) if title else None
    return 1 / (1 - float(slower.group(1)) / 100) if slower else 1


def take_strikes(skill, gem, higher):
    """Makes the skill's use the average of its strikes (STRIKE_SEQUENCES)."""
    rule = STRIKE_SEQUENCES[skill["page"]]
    strikes = [pieces_of_strike(skill, gem, strike, higher) for strike in rule["strikes"]]
    times = [1 if rule.get("together") else time_of_strike(gem, strike) for strike in rule["strikes"]]
    count = len(strikes)
    damage_at = lambda pieces, level: sum(piece["levels"][level] * piece["hits"] for piece in pieces)
    pieces = [piece for strike in strikes for piece in strike]
    whole = damage_at(pieces, GEM_LEVEL)
    average_time = sum(times) / count
    skill["speed"] = tidy(skill.get("speed", 100) / average_time)
    if rule.get("together"):
        skill["shareOfUse"] = count
    if rule.get("final"):
        skill["finalStrike"] = {"strikes": count, "damage": tidy(damage_at(strikes[-1], GEM_LEVEL) / whole * count), "time": tidy(times[-1] / average_time)}
        if "besides" in rule["strikes"][-1]:
            skill["finalStrike"]["ownDamage"] = tidy(damage_at(strikes[-1][:1], GEM_LEVEL) / whole * count)  # without what comes with it
    if "hits" in skill.get("dualWield", {}) or any(piece["both"] for piece in pieces):
        skill["dualWield"]["hits"] = tidy(sum(piece["levels"][GEM_LEVEL] * piece["hits"] * (2 if piece["both"] else 1) for piece in pieces) / whole)
    average_conversions(skill, pieces, whole)
    for level, figures in skill["levels"].items():
        figures["mult"] = tidy(damage_at(pieces, level) / count)
    if rule.get("lastBleeds"):
        skill.setdefault("e", []).append(compact(effect("chance", "bleed", tidy(100 / count))))
    if "leaves" in rule:
        if rule["leaves"] not in plain_part(gem, rule["strikes"][-1]["part"]):
            raise RuntimeError(f"{skill['page']}: its last strike no longer says {rule['leaves']!r}")
        skill.setdefault("e", []).extend(compact(found) for found in read_text([rule["leaves"]])[0])


def average_conversions(skill, pieces, whole):
    kinds = {kind for piece in pieces for kind in piece["conversions"]}
    kept = [found for found in skill.get("e", []) if found["kind"] != "conversion"]
    for kind in sorted(kinds):
        share = sum(piece["conversions"].get(kind, 0) * piece["levels"][GEM_LEVEL] * piece["hits"] for piece in pieces) / whole
        kept.append({"kind": "conversion", "stat": "damage", "tags": [kind], "value": tidy(share), "from": ["physical"]})
    if kept:
        skill["e"] = kept


STRIKING_FIELDS = ("name", "page", "attack", "tags", "types", "levels", "e", "dualWield", "noBonusFor", "aftershockDamage")


def hit_of_helper(skill, levels=None, **changes):
    """The skill as one of the hits it adds beside another: only what its damage needs."""
    kept = {field: json.loads(json.dumps(skill[field])) for field in STRIKING_FIELDS if field in skill}
    if levels is not None:
        kept["levels"] = {str(level): {"mult": tidy(levels[int(level)]), "cost": 0} for level in kept["levels"]}
    return {**kept, **changes}


def striking_helper(skill, set_off_by, leaves, hits, more):
    """A second attack beside the main one, at the planned gem level: how long it takes is worked out from the weapon."""
    helper = {"name": skill["name"], "page": skill["page"], "setOffBy": set_off_by, "weapons": skill["weapons"], "castTime": 0,
              "swing": {field: skill[field] for field in ("speed", "extraTime", "dualWield") if field in skill},
              "cost": skill["levels"][GEM_LEVEL]["cost"], "requires": skill["requires"], "leaves": leaves, "text": skill["text"], "hits": hits}
    if "cooldown" in skill:
        helper["cooldown"] = skill["cooldown"]
    return {**helper, **more}


def trap_helpers(skills):
    """Every trap as a second skill beside another trap, thrown as often as its cooldown allows. A cloud is kept up instead."""
    helpers = []
    for skill in skills:
        if not skill.get("trap"):
            continue
        hit = hit_of_helper(skill)
        hit.update({field: skill[field] for field in ("trap", "uses", "shareOfUse", "lasting", "poisonOnly", "onePoison") if field in skill})
        leaves = "the cloud it keeps up" if "lasting" in skill else "its own explosion, as often as its cooldown allows"
        helper = striking_helper(skill, "trap", leaves, [hit], {"trap": True})
        if "lasting" in skill:
            helper["keeps"] = skill["lasting"]["seconds"]
        helpers.append(helper)
    return helpers


# ---------- skills that make other attacks stronger ----------
# What sets each off and what it does (readiedUse in public/build2gen.js), used at the planned gem level. Its "part" is a hit it adds, with the skill of the game
# files that deals it. "charge": the kind it consumes. Everything the text gives is read from it (empowering_helper).
EMPOWERING_SKILLS = {
    # Repeats take no time, as for Freezing Salvo: no source says how long they last.
    "Barrage": {"weapons": ["Bow", "Spear"], "helps": "repeatable", "charge": "frenzy",
                "leaves": "the repeats of the attack after it",
                "wants": {"repeats": r"Repeat \+(\d+) times", "perCharge": r"a further \+(\d+) time per Frenzy Charge", "less": r"Repeats deal (\d+)% less Damage",
                          "ofAttackTime": r"([\d.]+)% of Empowered Skill's attack time is added", "longest": r"maximum of (\d+) seconds"}},
    # Each of its attacks sends out Ice Fragments "at most once per enemy per Skill use": one of the 5 is counted. That the attacks' physical damage
    # turns to cold isn't.
    "Ice-Tipped Arrows": {"weapons": ["Bow", "Spear"], "helps": "repeatable", "not": "Sustained", "charge": "frenzy",
                          "leaves": "the Ice Fragments of the attacks after it", "part": ("Ice Fragments", "IceTippedArrowsIceFragmentPlayer", ["projectile", "area", "cold"]),
                          "wants": {"empowers": r"Empowers (\d+) Attacks"}},
    "Mantra of Destruction": {"weapons": ["Warstaff"], "helps": "strike", "leaves": "the extra Chaos damage of the attack after it",
                              "wants": {"combo": r"Requires (\d+) Combo"}, "line": r"Empowered Attack (gains [\d.]+% of Damage as Chaos)"},
    "Charged Staff": {"weapons": ["Warstaff"], "helps": "attack", "charge": "power", "leaves": "its added Lightning damage and the shockwave of every attack",
                      "part": ("Shockwave", "ChargedStaffShockwavePlayer", ["area", "lightning"]),
                      "wants": {"secondsPerCharge": r"Buff duration is (\d+) seconds per Power Charge"}, "added": r"Buff grants ([\d.]+) to ([\d.]+) Added Quarterstaff Attack Lightning damage per Power Charge"},
    # One of its Charged Bolts hits the boss for each melee hit: how many it sends out isn't stated.
    "Shock and Awe": {"weapons": ["One Hand Sword", "Two Hand Sword"], "helps": "melee", "leaves": "its added Lightning damage and Charged Bolts",
                      "part": ("Charged Bolts", "ChargedArcBoltsPlayer", ["area", "lightning"]),
                      "wants": {"glory": r"Requires (\d+) Glory", "gloryPerShock": r"generates (\d+) Glory when you Shock", "seconds": r"Buff duration is (\d+) seconds"},
                      "added": r"Buff grants ([\d.]+) to ([\d.]+) added Attack Lightning damage"},
}


def added_hit(gem, rule, higher):
    """The hit an empowering skill adds, as a skill the engine can work out."""
    title, skill_id, tags = rule["part"]
    shown = number(DAMAGE_OF_BASE.search(plain_part(gem, title)).group(1))
    mults = {level: 100 + row["BaseMultiplier"] / 100 for level, row in higher.of_set[higher.sets[higher.rows[skill_id]][0]].items() if level in GEM_LEVELS_KEPT}
    if abs(mults[GEM_LEVEL] - shown) > 0.5:
        raise RuntimeError(f"{gem['page']}: its {title} deals {shown}% in the wiki and {mults[GEM_LEVEL]}% in the game files")
    hit = {"name": title, "page": gem["page"], "attack": True, "tags": ["attack", *tags], "types": ["Attack", "Hit", "Triggered"],
           "levels": {str(level): {"mult": tidy(mult), "cost": 0} for level, mult in mults.items()}, "e": conversion_effects(lines_of([part_text(gem, title)]))}
    if "Cannot Shock" in plain_part(gem, title):
        hit["e"].append(compact(effect("flag", "noShock", None)))
    return hit


def empowering_helper(gem, levels, higher):
    rule = EMPOWERING_SKILLS[gem["page"]]
    row, constant = levels[GEM_LEVEL], levels.get(0, {})
    text = "\n".join(highest_of_range(line) for line in lines_of([unescaped(gem["stat text"])]))
    helper = {"name": gem["page"], "page": gem["page"], "readies": {key: rule[key] for key in ("helps", "not", "charge") if key in rule}, "weapons": rule["weapons"],
              "castTime": tidy(number(gem["cast time"])), "cooldown": tidy(number(constant.get("cooldown"))), "cost": tidy(number(row.get("cost amounts"))),
              "requires": requirements_of(row, suffix=" requirement"), "leaves": rule["leaves"], "text": first_section(gem["stat text"])}
    for name, pattern in rule["wants"].items():
        found = re.search(pattern, text)
        if found is None:
            raise RuntimeError(f"{gem['page']} reads differently now: no {name} in {text}")
        helper["readies"][name] = tidy(float(found.group(1)))
    condition = "empowered:" + gem["page"]
    if "line" in rule:
        effects, unread = read_text([re.search(rule["line"], text).group(1).replace("gains", "Gain").replace("as Chaos", "as Extra Chaos Damage")])
        if unread:
            raise RuntimeError(f"{gem['page']}: not read: {unread}")
        helper["e"] = [{**compact(one), "condition": condition} for one in effects]
    if "added" in rule:
        low, high = re.search(rule["added"], text).groups()
        helper["e"] = [{"kind": "added", "stat": "damage", "tags": ["attack", "lightning"], "value": tidy((float(low) + float(high)) / 2), "condition": condition}]
    if "part" in rule:
        helper["hits"] = [added_hit(gem, rule, higher)]
    return helper


def fissure_setters(by_page, pages):
    helpers = []
    slams = [(page, slam, SLAMMING_SHARES, "the Aftershocks it draws from every Molten Fissure") for page, slam in FISSURE_SETTERS.items()]
    buriers = [(page, burier, BURYING_SHARES, "the Buried Blades it leaves under the boss, which the next plunge explodes") for page, burier in BLADE_SETTERS.items()]
    for page, slam, shares, leaves in slams + buriers:
        skill = by_page[slam]
        first_level = pages[slam][HELPER_LEVEL]
        for share in shares:
            helpers.append({"name": slam, "page": slam, "sets": page, "share": share, "castTime": 0, "swing": {field: skill[field] for field in ("speed", "extraTime") if field in skill},
                            "cost": tidy(number(first_level.get("cost amounts"))), "requires": requirements_of(first_level, suffix=" requirement") or {},
                            "leaves": f"{leaves}, {round(100 * share)}% of the time spent on it", "text": skill["text"]})
    return helpers


def striking_helpers(skills, gems, higher):
    by_page = {skill["page"]: skill for skill in skills}
    gem = next(gem for gem in gems if gem["page"] == "Tempest Bell")
    bell = by_page["Tempest Bell"]
    text = unescaped(gem["stat text"])
    for wanted in (f"Requires {BELL['combo']} [[Combo]]", f"Bell duration is {BELL['seconds']} seconds", f"destroyed after {BELL['hits']} ", f"every {BELL['every']} seconds"):
        if wanted not in text:
            raise RuntimeError(f"Tempest Bell reads differently now: {wanted!r} is gone")
    ring = hit_of_helper(bell, multipliers_of_part(gem, "Shockwave", higher))
    helpers = [striking_helper(bell, "strike", "its fall and the shockwaves your hits ring out of it", [hit_of_helper(bell), ring], {"bell": BELL})]
    fissure = by_page["Volcanic Fissure"]
    seconds = fissure["molten"]["seconds"]
    aftershock = hit_of_helper(fissure, {int(level): figures["mult"] * fissure["aftershockDamage"] for level, figures in fissure["levels"].items()}, aftershockDamage=0)
    for kept in FISSURES_KEPT:
        leaves = f"{kept} Molten Fissure{'s' if kept > 1 else ''} kept under the boss, which every other Slam makes Aftershock"
        helpers.append(striking_helper(fissure, "slam", leaves, [hit_of_helper(fissure), aftershock], {"fissures": {"kept": kept, "seconds": seconds, "limit": fissure["molten"]["limit"]}}))
    return helpers


def blood_form(gem):
    """{mult, every}: what Blood Stance, or being Blood-Soaked, adds to the skill."""
    rule = STANCES[gem["page"]]
    text = part_text(gem, rule["part"])
    every = WAVE_EVERY.search(text)
    if not every or f"enhancements last {rule['seconds']} seconds" not in unescaped(gem["stat text"]):
        raise RuntimeError(f"{gem['page']}: its Blood Stance reads differently now: {text}")
    mult = re.search(r"([\d.]+)% of base", highest_of_range(text))
    return {"mult": number(mult.group(1)), "every": number(every.group(1))}


def stance_skill(plain):
    """The skill used from Blood Stance, entered again whenever it runs out (STANCES)."""
    rule = STANCES[plain["page"]]
    return {**plain, "name": rule["name"], "gem": plain["name"], "stance": {field: rule[field] for field in ("seconds", "enterSeconds", "entry", "opener")}}


def set_up_skill(plain, gems):
    """The skill used through another one that is put down first (SET_UPS)."""
    rule = SET_UPS[plain["page"]]
    other = next(gem for gem in gems if gem["page"] == rule["with"])
    lines = first_section(other["stat text"])
    skill = {**plain, "name": rule["name"], "gem": plain["name"], "weapons": [rule["weapon"]],
             "setUp": {"name": rule["with"], "page": rule["with"], "castTime": tidy(number(other["cast time"])), "text": lines,
                       **{key: rule[key] for key in ("seconds", "ignites")}}}
    skill["shareOfUse"] = tidy(plain["shareOfUse"] / LANDED_SHARES.get(plain["page"], 1))
    skill.pop("hitsGuess", None)
    return skill


def helper_gem(gem, levels):
    """A second skill used for its charges, or None for any other gem."""
    rule = HELPER_SKILLS.get(gem["page"])
    if rule is None:
        return None
    row = levels[HELPER_LEVEL]
    constant = levels.get(0, {})
    helper = {"name": gem["active skill name"] or gem["page"], "page": gem["page"], **rule, "castTime": tidy(number(gem.get("cast time"), 1)),
              "cost": tidy(number(row.get("cost amounts"))), "text": first_section(gem["stat text"])}
    if number(constant.get("cooldown")) > 0:
        helper["cooldown"] = tidy(float(constant["cooldown"]))
    needed = requirements_of(row, suffix=" requirement")
    if needed:
        helper["requires"] = needed
    return helper


def lasting_helper(gem, levels, rule):
    """A second skill at the planned level, used again when what it leaves behind ends: rule is its name, effects and how long that lasts."""
    row = levels[GEM_LEVEL]
    cast_time = tidy(number(gem.get("cast time"), 1))
    kept = {key: value for key, value in rule.items() if key != "lasts"}
    helper = {"page": gem["page"], **kept, "castTime": cast_time, "seconds": tidy(rule["lasts"] - cast_time), "cost": tidy(number(row.get("cost amounts"))),
              "text": first_section(gem["stat text"])}
    needed = requirements_of(row, suffix=" requirement")
    if needed:
        helper["requires"] = needed
    return helper


# Mana Tempest: how many seconds each storm is kept before the next one is cast. Its drain grows with what is spent in it, so a build that spends much
# leaves it sooner: the planner picks one of these. The cooldown of a second starts when the storm ends. A player who has to move loses a quarter of
# it, as with every other thing to stand in (IN_AURA_SHARE in public/build2gen.js).
TEMPEST_KEPT = (3, 6, 12, 30)
TEMPEST_STANDING = 0.75
TEMPEST_COOLDOWN = 1
TEMPEST_LINE = re.compile(r"Empowered Spells Gain ([\d.]+)% of damage as Lightning Damage", re.IGNORECASE)
TEMPEST_DRAIN = re.compile(r"([\d.]+)% of Mana and Life spent while in the storm is added to this Skill's Mana Cost per Second")


def tempest_helpers(gem, levels):
    """Mana Tempest as second skills, one for each time a storm may be kept."""
    text = " ".join(highest_of_range(line) for line in first_section(gem["stat text"]))
    gained = float(TEMPEST_LINE.search(text).group(1))
    of_spent = float(TEMPEST_DRAIN.search(text).group(1)) / 100
    helpers = []
    for kept in TEMPEST_KEPT:
        helper = lasting_helper(gem, levels, {"name": "Mana Tempest", "lasts": kept, "supports": "spell", "leaves": f"its extra Lightning damage, each storm kept for {kept} s"})
        period = kept + TEMPEST_COOLDOWN + helper["castTime"]
        value = tidy(gained * TEMPEST_STANDING * kept / period)
        helper.update({"seconds": kept + TEMPEST_COOLDOWN, "cost": 0, "e": [compact(effect("extra", "damage", value, ["lightning"], requires=["spell"]))],
                       "drain": {"kept": kept, "ofMana": 0.01, "ofSpent": of_spent}})  # 1% of maximum Mana a second: the game files' ManaPercentPerMinute of 60
        helpers.append(helper)
    return helpers


def check_demon_form(texts):
    """The figures DEMON_FORM in public/build2gen.js and STATEMENTS in scripts/mechanics_poe2.py are written with."""
    text = " ".join(texts["Demon Form"])
    for wanted in ("25% increased Cast Speed while in Demon Form", "18.5 Life Loss per second per Demonflame", "Deal 3% more Spell damage per Demonflame"):
        if wanted.lower() not in text.lower():
            raise RuntimeError(f"Demon Form changed: {wanted!r} is gone from {text!r}")


def sigil_helper(gems, pages, granted):
    """Sigil of Power as a gem, with the effect the staff that grants it has."""
    gem = next(gem for gem in gems if gem["page"] == "Sigil of Power")
    sigil = granted["Sigil of Power"]
    return lasting_helper(gem, pages["Sigil of Power"], {"name": "Sigil of Power", "lasts": sigil["setUp"]["seconds"], "supports": "spell", "leaves": "its Spell damage", "e": sigil["e"]})


def buffing_mark(gem):
    """What a mark's buff gives the first use of a fight, or None for any other gem."""
    if gem["page"] not in BUFFING_MARKS:
        return None
    damage_type, line = BUFFING_MARKS[gem["page"]]
    text = first_section(gem["stat text"])
    found = [match for match in map(line.match, text) if match]
    if len(found) != 1:
        raise SystemExit(f"{gem['page']}: its buff no longer reads as expected: {text}")
    effects = [{"kind": "extra", "stat": "damage", "tags": [damage_type], "value": tidy(float(found[0].group(1))), "condition": "opening"}]
    return {"name": gem["active skill name"] or gem["page"], "page": gem["page"], "spirit": 0, "e": effects, "tags": ["mark"], "text": text}


def warcry_gem(gem, levels):
    """A Warcry as a second skill, with what it gives the attacks it empowers."""
    row, constant = levels[GEM_LEVEL], levels[0]
    lines = [highest_of_range(line) for line in lines_of([unescaped(gem["stat text"])])]
    counted = WARCRIES[gem["page"]]
    if not any(f"per {counted['perPower']} enemy Power in range" in line for line in lines):
        raise RuntimeError(f"{gem['page']}'s text no longer says how much Power empowers an attack")
    effects = []
    for line in filter(EMPOWERED_LINE.match, lines):
        added = re.match(r"Empowered Attacks deal (.+) additional (\w+) damage$", line)
        found, unread = read_text([f"Adds {added.group(1)} {added.group(2)} Damage to Attacks" if added else line])
        if unread:
            raise RuntimeError(f"{gem['page']}: not read: {unread}")
        effects.extend({**compact(one), "condition": "empowered:" + gem["page"]} for one in found)
    return {"name": gem["page"], "page": gem["page"], **counted, "castTime": tidy(number(gem["cast time"])), "cooldown": tidy(number(constant["cooldown"])),
            "cost": tidy(number(row["cost amounts"])), "e": effects, "text": first_section(gem["stat text"]),
            "requires": requirements_of(row, suffix=" requirement")}


CHANNEL_START = "channel_start_duration_as_%_of_use_time"
CHANNEL_END = "channel_end_duration_as_%_of_use_time"
RELEASE_MILLISECONDS = "channel_skill_end_animation_duration_override_ms"


def hit_figures(page, hidden):
    """How a use turns into hits on one enemy: {shareOfUse, releaseSeconds, lasting, freeRepeats, hitsGuess, hitsMore}, each
    only where it applies."""
    stages, more = STAGED_SKILLS.get(page, (1, 0))
    hits = 1 + more + FIRST_HIT_SKILLS.get(page, 0) / 100
    if page in GATHERING_SKILLS:
        gathered, more_each, hovering = GATHERING_SKILLS[page]
        return {"shareOfUse": tidy(1 + more_each / 100 * (gathered - 1) / 2), "releaseSeconds": tidy(hovering / gathered)}
    if page in SEQUENCE_SKILLS:
        stages = hits = SEQUENCE_SKILLS[page]
    if page in SPREAD_SKILLS:
        hits = SPREAD_SKILLS[page]
    hits *= LANDED_SHARES.get(page, 1)
    recovers = page not in CANCELLED_RECOVERY
    uses = stages
    if page not in HELD_CHANNELS:
        uses += (hidden.get(CHANNEL_START, 0) + (hidden.get(CHANNEL_END, 0) if recovers else 0)) / 100
    figures = {}
    if hits != uses:
        figures["shareOfUse"] = tidy(hits / uses)
    if recovers and hidden.get(RELEASE_MILLISECONDS):
        figures["releaseSeconds"] = tidy(hidden[RELEASE_MILLISECONDS] / 1000 / stages)  # shared out over the stages
    if page in LASTING_SKILLS:
        per_second, seconds = LASTING_SKILLS[page]
        figures["lasting"] = {"hits": tidy(per_second), "seconds": tidy(seconds)}
    if page in FREE_REPEATS:
        figures["freeRepeats"] = tidy(FREE_REPEATS[page])
    if page in ESTIMATED_HITS:
        figures["hitsGuess"] = ESTIMATED_HITS[page]
    if page in UNCOUNTED_HITS:
        figures["hitsMore"] = UNCOUNTED_HITS[page]
    return figures


def hidden_stats():
    """{page: {stat id: value}}: figures the game files have for a gem and its text doesn't show."""
    wanted = [CHANNEL_START, CHANNEL_END, RELEASE_MILLISECONDS, *NEVER_INFLICTS]
    rows = wiki_rows("hidden-stats", "skill_stats_per_level", ["skill_stats_per_level._pageName=page", "skill_stats_per_level.id=stat",
                                                               "skill_stats_per_level.value=value"],
                     where="skill_stats_per_level.id IN (" + ",".join(f"'{name}'" for name in wanted) + ")")
    pages = {}
    for row in rows:
        pages.setdefault(row["page"], {})[row["stat"]] = number(row["value"])
    return pages


def supported_line(line):
    """"Supported Skills deal 35% more Melee Damage" -> "35% more Melee Damage"."""
    match = re.match(r"^(?:Supported (?:Skills|Attacks|Spells)|Hits with Supported Skills)(?: (?:deal|have|gain))? (.+)$", line)
    if match is None:
        return line
    rest = match.group(1)
    return rest[0].upper() + rest[1:]


# Supports that make the skill set off one of their own (its part of the text has a heading). Counted where the text says what sets it off and one
# boss can do that. "on": the event (eventsPerSecond in public/build2gen.js). "hits": how many of one use reach the boss.
SUPPORT_HITS = {
    # Three bolts each; their attack takes a second (the game files' monster), the spell its own cast time.
    "Living Lightning": {"on": "lightningHit", "tags": ["lightning"], "hits": 3, "attackSeconds": 1},
    # One on the boss, pulsing for as long as new shocks keep it there.
    "Static Shocks": {"on": "shock", "tags": ["lightning"], "hits": 1},
    # The chunks burst 1.5 seconds later, where they fell: half of them under a boss that walks (judged).
    "Gouge": {"on": "bleed", "tags": ["area"], "hits": 0.5},
    # Four projectiles that land "nearby", fired together: one hits (judged).
    "Volcanic Eruption": {"on": "ignitedHit", "tags": ["area", "projectile"], "hits": 1},
    "Fan The Flames": {"on": "ignitedHit", "tags": ["area", "fire"], "hits": 1},
    "Impaling Blade": {"on": "hit", "tags": ["area"], "hits": 1},
    "Blade Eruption": {"on": "hit", "tags": ["area"], "hits": 1},
}
_NEEDS_BROKEN = "it uses up Fully Broken Armour, which another skill has to make"
_NEEDS_DEATH = "it goes off when an enemy dies"
_NEEDS_STAGGER = "how often a boss is Heavy Stunned, Electrocuted or Dismembered no source says"
_NEEDS_MORE = "it needs something else on the ground or on the boss, which isn't worked out"
# Supports whose lines are all read, but whose price isn't in the figures.
_LONGER_FUSE = "its damage is counted, but not that a boss has longer to walk away"
HIDDEN_COST_SUPPORTS = {"Long Fuse I": _LONGER_FUSE, "Long Fuse II": _LONGER_FUSE}
SUPPORT_HITS_LEFT_OUT = {
    "Armour Explosion": "it goes off when armour is fully broken: once in 12 seconds at most",
    "Armour Implosion": _NEEDS_BROKEN, "Battershout": _NEEDS_BROKEN,
    "Bone Shrapnel": _NEEDS_DEATH, "Bursting Plague": _NEEDS_DEATH, "Infernal Empowerment": _NEEDS_DEATH, "Impending Doom": _NEEDS_DEATH, "Fiery Death": _NEEDS_DEATH,
    "Concussive Runes": _NEEDS_STAGGER, "Grounding Rod": _NEEDS_STAGGER, "Dismember": _NEEDS_STAGGER,
    "Deadly Resolve": "it goes off when the boss hits you",
    "Electromagnetism": "it needs three Shocked enemies close together",
    "Poison Spores": "when its pustule bursts, and how hard, goes by the poison damage taken meanwhile, which isn't worked out",
    "Mana Flare": "it spends a quarter of your mana each time, which isn't worked out",
    "Haemocrystals": "the skill can't cause the Bleeding it needs",
    "Elemental Discharge": "the skill can't cause the Shock, Freeze or Ignite it needs",
    "Brambleslam": "how often a boss walks into the Brambles isn't known", "Caltrops": "how often a boss walks onto the Caltrops isn't known",
    "Catalysing Elements": _NEEDS_MORE, "Coursing Current": _NEEDS_MORE, "Splintering Ice": _NEEDS_MORE, "Cloud Of Vipers": _NEEDS_MORE, "Quill Burst": _NEEDS_MORE,
}
SET_OFF_UNKNOWN = "what sets it off, or how much of it reaches a boss, isn't worked out yet"
# A cost inside the added skill's own text: the planner doesn't pick such a support by itself.
ADDED_COST = re.compile(r"^(?:Consumes?|Sacrifices?|Spends?|Reserves?) .*(?:Life|Mana|Ward|Charge)")


def gem_sections(text):
    """(the gem's own lines, [(heading, lines)]): each heading starts a skill of its own."""
    pieces = re.split(r"<big>(.*?)</big>", unescaped(text))
    read = [[highest_of_range(line) for line in lines_of([piece])] for piece in pieces[0::2]]
    headings = [re.sub(r"\{\{c\|gem\|(.*?)\}\}|<[^>]*>", r"\1", piece).strip() for piece in pieces[1::2]]
    return joined_lines(read[0]), list(zip(headings, read[1:]))


# The wiki breaks some supports' lines in two: "Totems created by Supported" / "Skills have 40% more maximum Life" isn't your Life.
BROKEN_LINE = re.compile(r"\b(?:Supported|have|maximum|within|to Trigger|if you|when)$")


def joined_lines(lines):
    joined = []
    for line in lines:
        if joined and BROKEN_LINE.search(joined[-1]):
            joined[-1] += " " + line
        else:
            joined.append(line)
    return joined


def first_number(pattern, lines, otherwise=None):
    for line in lines:
        match = re.search(pattern, line)
        if match:
            return float(match.group(1))
    return otherwise


ADDED_DAMAGE = re.compile(r"^(?:Deals )?([\d.]+) to ([\d.]+) (?:base )?(Physical|Fire|Cold|Lightning|Chaos) Damage$")


def added_skill(name, lines, tags):
    """The skill a support sets off, as the engine takes a skill, or None for a part that deals nothing."""
    share = first_number(r"^Attack Damage: ([\d.]+)% of base", lines)
    base = {}
    for line in lines:
        match = ADDED_DAMAGE.match(line)
        if match:
            base[match.group(3).lower()] = [float(match.group(1)), float(match.group(2))]
    if share is None and not base:
        return None
    kind = "spell" if share is None else "attack"
    effects = conversion_effects(lines) + read_text([line for line in lines if line.startswith("Cannot ")])[0]
    level = {"cost": 0} | ({"base": base} if share is None else {"mult": tidy(share)})
    skill = {"name": name, "attack": kind == "attack", "tags": [kind, *tags], "types": [kind.title(), "Hit"] + (["Area"] if "area" in tags else []),
             "levels": {str(GEM_LEVEL): level}, "e": [compact(found) for found in effects]}
    crit = first_number(r"^Critical Hit Chance: ([\d.]+)%", lines)
    if crit is not None:
        skill["crit"] = tidy(crit)
    if kind == "spell":
        skill["castTime"] = 1
    elif base:
        skill["ownDamage"] = {damage_type: tidy(sum(ends) / 2) for damage_type, ends in base.items()}  # "not based on your Weapon"
    return skill


def support_hit(name, own_lines, sections):
    """The hits a support adds, for addGrantedHits in public/build2gen.js, or None."""
    described = SUPPORT_HITS.get(re.sub(r" I+$", "", name))
    if described is None:
        return None
    parts = []
    for heading, lines in sections:
        skill = added_skill(heading, lines, described["tags"])
        if skill is not None:
            matching = {"(Attack)": "attack", "(Spell)": "spell"}.get(heading.split(" ")[-1])
            seconds = first_number(r"^Cast Time: ([\d.]+) sec", lines, described.get("attackSeconds"))
            parts.append({"when": matching, "skill": skill} | ({"seconds": seconds} if "attackSeconds" in described else {}))
    if parts and parts[0]["when"] is None:
        parts = parts[:1]  # Blade Eruption's second part needs a Lightning beam
    if not parts:
        raise RuntimeError(f"{name}: its text no longer describes the hit it adds")
    every = [*own_lines, *(line for _, lines in sections for line in lines)]
    hit = {"name": name, "on": described["on"], "by": "matching" if parts[0]["when"] else None, "hits": described["hits"], "parts": parts,
           "cooldown": first_number(r"(?:^Cooldown Time: |no more than once every )([\d.]+)", every, 0)}
    chance = first_number(r"have ([\d.]+)% chance to Trigger", own_lines)
    if chance is not None:
        hit["chance"] = tidy(chance)
    pulse = first_number(r"pulse every ([\d.]+) seconds", every)
    if pulse is not None:
        hit["pulse"] = {"every": pulse, "seconds": first_number(r"duration is ([\d.]+) seconds", every)}
    limit = first_number(r"^Limit (\d+) ", every)
    if limit is not None and "attackSeconds" in described:
        hit["limit"] = int(limit)
    return hit


def support_gem(gem, rule, levels):
    own_lines, sections = gem_sections(gem["stat text"])
    lines = [highest_of_range(line) for line in lines_of([unescaped(gem["stat text"])])]
    effects, unread = read_text([supported_line(line) for line in own_lines])
    hit = support_hit(gem["page"], own_lines, sections)
    if hit:
        # What sets the hit off is in the hit already.
        unread = [line for line in unread if "rigger" not in line and not re.search(r"chance to Trigger", line)]
    support = {"name": gem["page"], "allowed": rule["allowed"], "added": rule["added"], "excluded": rule["excluded"],
               "families": rule["families"], "e": [compact(found) for found in effects if found["kind"] != "trigger"], "text": lines}
    if hit:
        support["hit"] = hit
    for found in support["e"]:
        found.pop("subject", None)  # "supported": the skill it is socketed in, which is the one planned
    if rule["weapons"]:
        support["weapons"] = rule["weapons"]
    if rule["reservationMultiplier"] not in (0, 100):
        support["reservationMultiplier"] = rule["reservationMultiplier"]
    if rule["ignoresMinions"]:
        support["ignoresMinions"] = True
    if rule["lineage"]:
        support["lineage"] = True
    has_added_cost = any(ADDED_COST.match(line) for _, lines_of_part in sections for line in lines_of_part)
    if has_added_cost or not all(HARMLESS_LINES.match(line) for line in unread):
        support["hiddenCost"] = True
    if support["name"] in HIDDEN_COST_SUPPORTS:
        support.update({"hiddenCost": True, "why": HIDDEN_COST_SUPPORTS[support["name"]]})
    if sections and not hit:
        unread = [*unread, "The skill it sets off (" + sections[0][0] + ")"]
        support["why"] = SUPPORT_HITS_LEFT_OUT.get(re.sub(r" I+$", "", gem["page"]), SET_OFF_UNKNOWN)
    if unread:
        support["unread"] = unread
    multiplier = number(levels.get(1, levels.get(0, {})).get("cost multiplier"), 100)
    if multiplier != 100:
        support["costMultiplier"] = tidy(multiplier)
    spirit = number(levels.get(0, {}).get("spirit reservation flat")) or number(levels.get(1, {}).get("spirit reservation flat"))
    if spirit > 0:
        support["spirit"] = tidy(spirit)
    return support


CURSE_RESISTANCE = re.compile(r"^Curse inflicts -([\d.]+)% to (Fire|Cold|Lightning|Chaos|Elemental) Resistances?$")
CURSE_ARMOUR = re.compile(r"^Curse inflicts -([\d.]+) to Total Armour$")
CURSE_DURATION = re.compile(r"^Curse duration is ([\d.]+) seconds$")
CURSE_LEVEL_LIMIT = re.compile(r"^Curse does not apply to enemies above level (\d+)$")


def curse_gem(gem, levels):
    """The curse at each level that reaches the boss: what it takes off a resistance or the armour. Empty for a curse
    that raises no damage."""
    found = []
    for level in CURSE_LEVELS:
        row = levels.get(level)
        curse = curse_at_level(gem, level, row) if row else None
        if curse is not None:
            found.append(curse)
    return found


def curse_at_level(gem, level, row):
    lines = lines_of([unescaped(row.get("stat text"))])
    curse = {"name": gem["active skill name"] or gem["page"], "page": gem["page"], "level": level, "text": lines,
             "castTime": tidy(number(gem.get("cast time"), 1)), "cost": tidy(number(row.get("cost amounts"))),
             "requires": requirements_of(row, suffix=" requirement")}
    for line in lines:
        limit = CURSE_LEVEL_LIMIT.match(line)
        if limit and int(limit.group(1)) < MONSTER_LEVEL:
            return None
        resistance = CURSE_RESISTANCE.match(line)
        if resistance:
            named = resistance.group(2).lower()
            types = DAMAGE_TYPE_GROUPS["elemental"] if named == "elemental" else [named]
            curse["resistance"] = {name: tidy(float(resistance.group(1))) for name in types}
        armour = CURSE_ARMOUR.match(line)
        if armour:
            curse["armour"] = tidy(float(armour.group(1)))
        duration = CURSE_DURATION.match(line)
        if duration:
            curse["duration"] = tidy(float(duration.group(1)))
    if "duration" not in curse or not ("resistance" in curse or "armour" in curse):
        return None
    return curse


def buff_gem(gem, rule, levels):
    """A persistent buff bought with Spirit, or None for any other gem. Its effects are BUFF_JUDGEMENTS' only."""
    types = set(rule["types"])
    if not types & BUFF_TYPES or types & NOT_BUFF_TYPES or gem["page"] in BUFFS_LEFT_OUT:
        return None
    spirit = number(levels.get(0, {}).get("spirit reservation flat"))
    if spirit <= 0:
        return None
    lines = [highest_of_range(line) for line in first_section(gem["stat text"])]
    buff = {"name": gem["page"], "spirit": tidy(spirit), "e": judged_buff_effects(gem["page"], lines),
            "tags": tags_of_types(rule["types"]), "text": lines}
    if gem["page"] in BANNERS:
        buff["banner"] = True
    return buff


def banner_effects(name, lines):
    """What the banner's aura grants, for as long as one stands. Lines without a figure in the engine are left out."""
    if "This skill generates 100% of Monster Power as Glory when you Hit with an Attack" not in lines or "Requires 100 Glory to use" not in lines:
        raise RuntimeError(f"{name}: its Glory changed, see bannerShare in public/build2gen.js")
    granted = [line[len(BANNER_GRANTS):] for line in lines if line.startswith(BANNER_GRANTS)]
    effects, unread = read_text([line[0].upper() + line[1:].replace("movement speed", "Movement Speed") for line in granted])
    if set(unread) - {"0.5 Flask charges per second"}:
        raise RuntimeError(f"{name}'s text changed: {unread} isn't read")
    return [compact({**found, "condition": "banner"}) for found in effects]


def curse_aura(gem, levels):
    """Blasphemy: a curse as an aura instead of a cast. {spirit, less: percent off what the curse does, requires}."""
    lines = [highest_of_range(line) for line in lines_of([unescaped(gem["stat text"])])]
    spirit = next(re.match(r"Reserves (\d+) Spirit per socketed Curse$", line) for line in lines if line.startswith("Reserves"))
    less = re.search(r"Supported Curses have \(\d+-(\d+)\)% less Magnitudes", unescaped(gem["stat text"]).replace("[", "").replace("]", ""))
    return {"name": gem["page"], "page": gem["page"], "spirit": int(spirit.group(1)), "less": int(less.group(1)),
            "requires": requirements_of(levels[GEM_LEVEL], suffix=" requirement"), "text": lines}


def judged_buff_effects(name, lines):
    if name in READ_BUFFS:
        effects, unread = read_text(lines)
        if unread:
            raise RuntimeError(f"{name}'s text changed: {unread} isn't read")
        return [compact(found) for found in effects]
    if name in BANNERS:
        return banner_effects(name, lines)
    judgement = BUFF_JUDGEMENTS.get(name)
    if judgement is None:
        return []
    pattern, kind, stat, tags, share = judgement
    for line in lines:
        match = re.search(pattern, line)
        if match:
            number_in_line = float(match.group(1))
            value = share(number_in_line) if callable(share) else number_in_line * share
            return [compact(effect(kind, stat, tidy(value), tags))]
    raise RuntimeError(f"{name}'s text changed: no line matches {pattern}")


# The wiki's page still says "not in game", but the patch notes bring it (poe2wiki.net/wiki/Version_1.0.0: "New Skill: Cyclone").
GEMS_IN_GAME_AFTER_ALL = {"Cyclone"}
# "Can no longer be obtained" in the same patch notes, but not marked on their pages.
GEMS_REMOVED_AFTER_ALL = {"Brutus' Brain", "Catha's Brilliance"}


def removed_gems():
    """The pages of gems a player can't get any more. An existing copy may still work, but no plan can ask for one."""
    rows = wiki_rows("gems-in-game", "items", ["items._pageName=page", "items.is_in_game", "items.removal_version"], where='items.class_id LIKE "%Gem%"')
    removed = {row["page"] for row in rows if row["is in game"] == "0" or row["removal version"]}
    return (removed - GEMS_IN_GAME_AFTER_ALL) | GEMS_REMOVED_AFTER_ALL


def build_gems(rules, higher, tables):
    gems = wiki_rows("skills", "skill", ["skill._pageName=page", "skill.skill_id", "skill.active_skill_name", "skill.cast_time",
                                         "skill.item_class_id_restriction", "skill.stat_text"])
    level_rows = wiki_rows("skill-levels", "skill_levels",
                           ["skill_levels._pageName=page", "skill_levels.level", "skill_levels.attack_speed_multiplier",
                            "skill_levels.attack_time", "skill_levels.cooldown", "skill_levels.stored_uses",
                            "skill_levels.cost_amounts", "skill_levels.cost_multiplier", "skill_levels.cost_types",
                            "skill_levels.critical_strike_chance", "skill_levels.damage_multiplier",
                            "skill_levels.spirit_reservation_flat", "skill_levels.stat_text", "skill_levels.strength_requirement",
                            "skill_levels.dexterity_requirement", "skill_levels.intelligence_requirement"],
                           where=f"skill_levels.level IN (0,1,{','.join(str(level) for level in sorted({*CURSE_LEVELS, *WIKI_LEVELS}))})")
    pages = levels_by_page(level_rows)
    hidden = hidden_stats()
    # Tier 0: the attack every weapon has without a gem (Bow Shot, Sword Slash) and skills only an item grants.
    gem_tiers = {row["page"]: number(row["gem tier"]) for row in wiki_rows("gems", "skill_gems", ["skill_gems._pageName=page", "skill_gems.gem_tier"])}
    tag_rows = wiki_rows("gem-tags", "skill_gems", ["skill_gems._pageName=page", "skill_gems.gem_tags", "skill_gems.primary_attribute"])
    colours = {row["page"]: SUPPORT_COLOURS.get(row["primary attribute"]) for row in tag_rows}
    repeatable = {row["page"] for row in tag_rows if "Repeatable" in (row["gem tags"] or "").split(",")}
    skills, supports, buffs, curses, helpers, proxies, triggers, marks = [], [], [], [], [], [], [], []
    left_out = {}
    aura = None
    removed = removed_gems()
    for gem in gems:
        rule = rules.get(gem["skill id"])
        if rule is None or "DNT" in (gem["active skill name"] or "") or gem["page"] in removed:
            continue
        levels = pages.get(gem["page"], {})
        if rule["isSupport"]:
            if rule["families"]:
                supports.append(support_gem(gem, rule, levels))
            continue
        if "AppliesCurse" in rule["types"]:
            curses.extend(curse_gem(gem, levels))
            continue
        if gem["page"] == "Blasphemy":
            aura = curse_aura(gem, levels)
            continue
        if gem["page"] in WARCRIES:
            helpers.append(warcry_gem(gem, levels))
            continue
        if gem["page"] in EMPOWERING_SKILLS:
            helpers.append(empowering_helper(gem, levels, higher))
            left_out[gem["page"]] = LEFT_OUT_SKILLS[gem["page"]]
            continue
        if gem["page"] == "Mana Tempest":
            helpers.extend(tempest_helpers(gem, levels))
            continue
        mark = buffing_mark(gem)
        if mark is not None:
            marks.append(mark)
            continue
        helper = helper_gem(gem, levels)
        if helper is not None:
            helpers.append(helper)
        if gem["page"] == "Frost Bomb":
            helpers.append(lasting_helper(gem, levels, FROST_BOMB))
        buff = buff_gem(gem, rule, levels)
        if buff is not None:
            buffs.append(buff)
            continue
        if gem["page"] in MINION_SKILLS:
            proxies.append(minion_skill(gem, rule, levels, tables))
            continue
        if gem["page"] in TRIGGER_GEMS:
            triggers.append(trigger_gem(gem, levels))
            continue
        if gem["page"] in TOTEM_SKILLS:
            proxies.append(totem_skill(gem, rule, levels, rules, tables))
            continue
        is_gem = gem_tiers.get(gem["page"], 0) > 0
        if gem["page"] in PART_SKILLS:
            skill = skill_of_part(gem, rules, levels, hidden.get(gem["page"], {}), higher)
        else:
            skill = main_skill(gem, rule, levels, hidden.get(gem["page"], {}), higher)
        if skill is not None and (is_gem or gem["page"] in GRANTED_SPELLS):
            skills.append(skill)
        elif is_gem and helper is None and {"Attack", "Spell"} & set(rule["types"]):
            left_out[gem["page"]] = LEFT_OUT_SKILLS.get(gem["page"], "not looked at yet")
    without_match = len(higher.unmatched)
    print(f"  gem levels past {GEM_LEVEL}: {len(skills) - without_match} main skills; without a match in the game files: {higher.unmatched}")
    buffs.extend(companion_buff(skill, supports) for skill in proxies if skill["page"] in PACKS)
    skills.extend(proxies)
    skills.extend([set_up_skill(skill, gems) for skill in skills if skill["page"] in SET_UPS])
    for skill in [skill for skill in skills if skill["page"] in STANCES]:
        skill["blood"] = blood_form(next(gem for gem in gems if gem["page"] == skill["page"]))
        skills.append(stance_skill(skill))
    helpers.extend(striking_helpers(skills, gems, higher))
    helpers.extend(trap_helpers(skills))
    helpers.extend(fissure_setters({skill["page"]: skill for skill in skills}, pages))
    for support in supports:
        support["colour"] = colours[support["name"]]
    for skill in skills:
        if skill["page"] in repeatable:
            skill["repeatable"] = True
    for pieces in (skills, supports, buffs, curses, helpers, triggers, marks):
        pieces.sort(key=lambda piece: piece["name"])
    print(f"  gems: {len(skills)} main skills, {len(supports)} supports, {len(buffs)} spirit buffs, {len(curses)} curse levels")
    print(f"  not planned: {len(left_out)}, of them new to this script: {[name for name in left_out if name not in LEFT_OUT_SKILLS]}")
    unused = sorted(set(LEFT_OUT_SKILLS) - set(left_out))
    if unused:
        print(f"  in LEFT_OUT_SKILLS for nothing: {unused}")
    left_out = [{"name": name.replace(" (skill)", ""), "reason": reason} for name, reason in sorted(left_out.items())]
    granted = granted_effects(gems, buffs, pages)
    helpers.append(sigil_helper(gems, pages, granted))
    return skills, supports, buffs, curses, aura, helpers, marks, triggers, left_out, granted, skills_of_items(gems)


# ---------- items ----------
WEAPON_FIELDS = ["weapons.attack_speed_range_average=speed", "weapons.critical_strike_chance_range_average=crit", "weapons.reload_time=reload"]
for damage_type in DAMAGE_TYPES:
    WEAPON_FIELDS.append(f"weapons.{damage_type}_damage_min_range_average={damage_type}_min")
    WEAPON_FIELDS.append(f"weapons.{damage_type}_damage_max_range_average={damage_type}_max")
ARMOUR_FIELDS = ["armours.armour_range_average=armour", "armours.evasion_range_average=evasion",
                 "armours.energy_shield_range_average=energy_shield"]
ITEM_FIELDS = ["items._pageName=page", "items.name", "items.class_id", "items.required_level", "items.rarity_id",
               "items.implicit_stat_text", "items.explicit_stat_text", "items.base_item", "items.drop_enabled", "items.removal_version",
               "items.required_strength", "items.required_dexterity", "items.required_intelligence"]


def equipment_rows():
    in_game = "items.rarity_id IN ('normal','unique') AND items.class_id IN (" + ",".join(f"'{name}'" for name in ITEM_CLASSES_POE2) + ")"
    items = wiki_rows("items", "items", ITEM_FIELDS, where=in_game)
    weapons = {row["page"]: row for row in wiki_rows("weapons", "weapons", ["weapons._pageName=page", *WEAPON_FIELDS])}
    armours = {row["page"]: row for row in wiki_rows("armours", "armours", ["armours._pageName=page", *ARMOUR_FIELDS])}
    shields = {row["page"]: row for row in wiki_rows("shields", "shields", ["shields._pageName=page", "shields.block_range_average=block"])}
    return items, weapons, armours, shields


def weapon_figures(row):
    """{speed, crit, damage: {type: [min, max]}} of a weapon, or None when the wiki has no damage for it."""
    if row is None:
        return None
    damage = {}
    for name in DAMAGE_TYPES:
        highest = number(row.get(f"{name} max"))
        if highest > 0:
            damage[name] = [tidy(number(row.get(f"{name} min"))), tidy(highest)]
    if not damage or number(row.get("speed")) <= 0:
        return None
    figures = {"speed": tidy(number(row["speed"])), "crit": tidy(number(row.get("crit"))), "damage": damage}
    if number(row.get("reload")) > 0:
        figures["reload"] = tidy(number(row["reload"]))  # seconds, crossbows only
    return figures


def armour_figures(row, shield):
    figures = {}
    if row is not None:
        for name, key in (("armour", "armour"), ("evasion", "evasion"), ("energy shield", "energyShield")):
            if number(row.get(name)) > 0:
                figures[key] = tidy(number(row[name]))
    if shield is not None and number(shield.get("block")) > 0:
        figures["block"] = tidy(number(shield["block"]))
    return figures


def is_droppable(item):
    return item.get("drop enabled") != "0" and not item.get("removal version")


def defence_type(figures):
    parts = []
    for key, name in (("armour", "str"), ("evasion", "dex"), ("energyShield", "int")):
        if figures.get(key, 0) > 0:
            parts.append(name)
    return "_".join(parts)


def hit_damage_per_second(weapon, types=DAMAGE_TYPES):
    total = 0
    for name, (low, high) in weapon["damage"].items():
        if name in types:
            total += (low + high) / 2
    return total * weapon["speed"]


def strongest_weapons(bases):
    """The bases a class's rares are tried on: the most damage in all, the most physical damage (what a weapon's own
    lines increase) and the highest critical hit chance among those near the top."""
    best_total = max(bases, key=lambda base: hit_damage_per_second(base["weapon"]))
    strong = [base for base in bases if hit_damage_per_second(base["weapon"]) >= 0.8 * hit_damage_per_second(best_total["weapon"])]
    chosen = []
    for base in (best_total, max(bases, key=lambda base: hit_damage_per_second(base["weapon"], ["physical"])),
                 max(strong, key=lambda base: base["weapon"]["crit"])):
        if base not in chosen:
            chosen.append(base)
    return chosen


def implicit_effects(item):
    effects, unread = read_text([middle_of_range(unescaped(item.get("implicit stat text")))])
    return [compact(found) for found in effects], unread


def best_bases(items, weapons, armours, shields):
    """The base each rare is made on: {weapon class: [bases]}, {slot: {defence type: base}} by highest figures (a few choices per weapon class), and every
    amulet, ring and belt with a readable implicit (the solver picks)."""
    weapon_bases, armour_bases, jewellery = {}, {}, {"amulet": [], "ring": [], "belt": []}
    offhands = {}
    for item in items:
        if item["rarity id"] != "normal" or not is_droppable(item) or number(item["required level"]) > HIGHEST_BASE_LEVEL:
            continue
        class_id = item["class id"]
        definition = ITEM_CLASSES_POE2.get(class_id)
        if definition is None:
            continue
        implicits, unread = implicit_effects(item)
        base = {"name": item["name"], "level": int(number(item["required level"]))}
        needed = requirements_of(item, prefix="required ")
        if needed:
            base["requires"] = needed
        implicit_text = middle_of_range(unescaped(item.get("implicit stat text")))
        if implicit_text:
            base["text"] = lines_of([implicit_text])
        if implicits:
            base["e"] = implicits
        if definition["slot"] in jewellery:
            if implicits and not unread:
                jewellery[definition["slot"]].append(base)
            continue
        if definition.get("attack"):
            figures = weapon_figures(weapons.get(item["page"]))
            if figures is None or unread:
                continue
            base["weapon"] = figures
            weapon_bases.setdefault(class_id, []).append(base)
            continue
        if definition.get("armour"):
            figures = armour_figures(armours.get(item["page"]), shields.get(item["page"]))
            kind = defence_type(figures)
            if not kind or unread or kind not in definition["craftOfExileBases"]:
                continue
            base["defences"] = figures
            pool = offhands.setdefault(class_id, {}) if definition["slot"] == "offhand" else armour_bases.setdefault(definition["slot"], {})
            strength = sum(value for key, value in figures.items() if key != "block")
            current = pool.get(kind)
            if current is None or strength > sum(value for key, value in current["defences"].items() if key != "block"):
                pool[kind] = base
    weapon_choices = {class_id: strongest_weapons(bases) for class_id, bases in weapon_bases.items()}
    return {"weapons": weapon_choices, "armour": armour_bases, "offhands": offhands, "jewellery": jewellery}


# A weapon's or armour piece's own lines change the item, not the character. Their result is already in a unique's
# figures on the wiki, and the engine applies a rare's to its base.
LOCAL_WEAPON = [re.compile(pattern) for pattern in (
    r"^[\d.]+% (?:increased|reduced) Physical Damage$", r"^Adds [\d.]+ to [\d.]+ \w+ [Dd]amage$",
    r"^[\d.]+% (?:increased|reduced) Attack Speed$", r"^\+?[\d.]+% to Critical (?:Hit Chance|Damage Bonus)$",
    r"^[\d.]+% (?:increased|reduced) Critical Hit Chance$")]
LOCAL_ARMOUR = [re.compile(pattern) for pattern in (
    r"^\+?[\d.]+ to (?:maximum )?(?:Armour|Evasion Rating|Energy Shield)$",
    r"^[\d.]+% (?:increased|reduced) (?:Armour|Evasion Rating|Evasion|Energy Shield)(?:(?:,| and) (?:Armour|Evasion Rating|Evasion|Energy Shield))*$",
    r"^[\d.]+% (?:increased|reduced) Block chance$")]


def is_local(line, definition):
    patterns = []
    if definition.get("attack"):
        patterns = LOCAL_WEAPON
    elif definition.get("armour"):
        patterns = LOCAL_ARMOUR
    return any(pattern.match(line) for pattern in patterns)


def split_local(lines, definition):
    """(local lines, the rest)."""
    local, other = [], []
    for line in lines:
        if is_local(line, definition):
            local.append(line)
        else:
            other.append(line)
    return local, other


RANDOM_MODIFIERS = re.compile(r'<table class="random-modifier-stats.*?<th[^>]*>(.*?)</th>.*?</table>', re.DOTALL)


def with_random_lines_named(text):
    """The wiki lists what a unique's random line can be in a folded table. Which it is depends on the item found, so the
    table becomes one line that stays unread: "Random: +4 to Level of (Random Curse) Skills"."""
    def named(match):
        lines = re.split(r"<br\s*/?>", match.group(1))
        return "Random: " + " / ".join(re.sub(r"<([^>]*)>", r"(\1)", line) for line in lines)
    return RANDOM_MODIFIERS.sub(named, text)


def with_keystones_resolved(lines, keystones):
    """A unique that grants a keystone has only its name as a line: the keystone's own text stands for it."""
    resolved = []
    for line in lines:
        resolved.extend(keystones.get(line, [line]))
    return resolved


def keystone_texts(tree_file):
    return {node["n"]: node["s"].split("\n") for node in tree_file["nodes"].values() if node["t"] == "k"}


def unique_item(item, weapons, armours, shields, keystones):
    definition = ITEM_CLASSES_POE2.get(item["class id"])
    if definition is None:
        return None
    slot = definition["slot"]
    texts = [middle_of_range(with_random_lines_named(unescaped(item.get(field)))) for field in ("implicit stat text", "explicit stat text")]
    lines = lines_of(texts)
    if not lines:
        return None
    _, global_lines = split_local(lines, definition)
    effects, unread = read_text(with_keystones_resolved(global_lines, keystones))
    unique = {"name": item["name"], "base": item.get("base item") or "", "class": item["class id"], "slot": slot,
              "level": int(number(item["required level"])), "e": [compact(found) for found in effects], "text": lines}
    needed = requirements_of(item, prefix="required ")
    if needed:
        unique["requires"] = needed
    if definition.get("attack"):
        figures = weapon_figures(weapons.get(item["page"]))
        if figures is None:
            return None
        base = weapon_figures(weapons.get(item.get("base item") or ""))
        if "reload" in figures and base is not None:
            # The wiki gives the base's time. The unique's own attack speed shortens it (poe2wiki.net/wiki/Attack_speed).
            figures["reload"] = tidy(figures["reload"] * base["speed"] / figures["speed"])
        unique["weapon"] = figures
    if definition.get("armour"):
        unique["defences"] = armour_figures(armours.get(item["page"]), shields.get(item["page"]))
    if unread:
        unique["unread"] = unread
        if has_uncounted_price(unique["e"]) or not all(HARMLESS_UNIQUE_LINES.match(line) for line in unread):
            unique["hiddenCost"] = True
    return unique


# ---------- the lines a pasted item can have ----------
MONSTER_DOMAIN = "3"


def local_side(line):
    """"weapon" or "armour" when the line changes such an item itself."""
    if any(pattern.match(line) for pattern in LOCAL_WEAPON):
        return "weapon"
    if SCEPTRE_SPIRIT_LINE.match(line):
        return "sceptre"
    return "armour" if any(pattern.match(line) for pattern in LOCAL_ARMOUR) else None


def item_line_texts(items):
    """Every text an item can show: all modifiers but the monsters', the bases' and uniques' own lines, and the augments' with and without Bonded."""
    modifiers = wiki_rows("modifier texts", "mods", ["mods.id=id", "mods.stat_text=text", "mods.domain=domain"], where="mods.stat_text IS NOT NULL")
    texts = [row["text"] for row in modifiers if row["domain"] != MONSTER_DOMAIN]
    for item in items:
        texts += [item.get("implicit stat text") or "", with_random_lines_named(item.get("explicit stat text") or "")]
    lines = lines_of([middle_of_range(unescaped(text)) for text in texts])
    for row in wiki_rows("augment texts", "augments", ["augments._pageName=page", "augments.stat_text=text", "augments.stat_text_bonded=bonded"]):
        for found in augment_lines(row["text"] or "").values():
            lines += found
        for found in augment_lines(row["bonded"] or "").values():
            lines += ["Bonded: " + line for line in found]
    for given in LEGACIES.values():
        lines += given
    return [line.replace("+-", "-") for line in lines]  # "+(-10-4)" with its middle in place


# Every sceptre has Spirit of its own, and "increased Spirit" on one raises that alone (stat "sceptreSpirit").
SCEPTRE_SPIRIT_LINE = re.compile(r"^[\d.]+% (?:increased|reduced) Spirit$")


def sceptre_effects(tables):
    given = {tables["BaseItemTypes"][row["BaseItemType"]]["Id"].split("/")[-2]: row["SpiritGranted"] for row in tables["ItemSpirit"]}
    if list(given) != ["Sceptres"] or len({row["SpiritGranted"] for row in tables["ItemSpirit"]}) != 1:
        raise RuntimeError(f"Items with Spirit of their own changed: {given}")
    return [{"kind": "flat", "stat": "sceptreSpirit", "value": given["Sceptres"]}]


def of_the_sceptre(part):
    """The same effects, at any depth, with a sceptre's increased Spirit as the sceptre's own."""
    if isinstance(part, list):
        return [of_the_sceptre(one) for one in part]
    if not isinstance(part, dict):
        return part
    if part.get("kind") == "increased" and part.get("stat") == "spirit":
        return {**part, "stat": "sceptreSpirit"}
    return {key: of_the_sceptre(value) for key, value in part.items()}


def bases_by_name(items, weapons, armours, shields, own_spirit):
    """{base name: {class, weapon, defences}} of every normal item."""
    bases = {}
    for item in items:
        if item["rarity id"] != "normal":
            continue
        base = {"class": item["class id"]}
        weapon = weapon_figures(weapons.get(item["page"]))
        defences = armour_figures(armours.get(item["page"]), shields.get(item["page"]))
        if weapon:
            base["weapon"] = weapon
        if defences:
            base["defences"] = defences
        if item["class id"] == "Sceptre":
            base["e"] = own_spirit
        bases[item["name"]] = base
    return bases


def build_lines(version, items, weapons, armours, shields, keystones, own_spirit):
    """What public/linereader2.js looks a pasted item's lines up in (scripts/line_templates_poe2.py)."""
    templates = line_templates(item_line_texts(items), local_side)
    for name, texts in keystones.items():
        templates[key_of(name)] = [reading_of_node(texts)]
    print(f"  item lines: {len(templates)} wordings read")
    return {"patch": version, "templates": templates, "legacies": LEGACIES, "bases": bases_by_name(items, weapons, armours, shields, own_spirit)}


def build_uniques(items, weapons, armours, shields, keystones, own_spirit):
    uniques = []
    for item in items:
        if item["rarity id"] != "unique" or not is_droppable(item):
            continue
        unique = unique_item(item, weapons, armours, shields, keystones)
        if unique is not None and unique["class"] == "Sceptre":
            unique = {**of_the_sceptre(unique), "e": [*own_spirit, *of_the_sceptre(unique["e"])]}
        if unique is not None:
            uniques.append(unique)
    uniques.sort(key=lambda unique: unique["name"])
    whole = sum(1 for unique in uniques if "unread" not in unique)
    print(f"  uniques: {len(uniques)}, {whole} of them read whole, "
          f"{sum(1 for unique in uniques if 'hiddenCost' not in unique)} without a line that may cost something")
    return uniques


# ---------- rare gear ----------
def tier_text(mod, tier):
    text = mod[1]
    for roll in tier[2]:
        value = (roll[0] + roll[1]) / 2 if isinstance(roll, list) else roll
        text = text.replace("#", f"{tidy(value):g}", 1)
    return text


def best_tier(mod, item_level):
    allowed = [tier for tier in mod[6] if tier[0] <= item_level]
    if not allowed:
        return None
    return max(allowed, key=lambda tier: tier[0])


def affix_entry(text, lines, definition):
    """{x, l, e}: the affix's text, what it does to the item and what to the character, or None when a line can't be read."""
    effects, unread = read_text(lines)
    if unread or not effects:
        return None
    local_lines, _ = split_local(lines, definition)
    if local_lines and len(local_lines) != len(lines):
        # "physical damage and accuracy": one line on the item, one on the character.
        local_effects, _ = read_text(local_lines)
        global_effects, _ = read_text([line for line in lines if line not in local_lines])
        return {"x": text, "l": [compact(found) for found in local_effects], "e": [compact(found) for found in global_effects]}
    if local_lines:
        return {"x": text, "l": [compact(found) for found in effects]}
    return {"x": text, "e": [compact(found) for found in effects]}


def gear_affix(mod, definition):
    """One affix with its line and effects at each gear level, or None when its text can't be read."""
    at_level = {}
    for name, item_level in GEAR_ITEM_LEVELS.items():
        tier = best_tier(mod, item_level)
        if tier is None:
            continue
        text = tier_text(mod, tier)
        lines = lines_of([part for part in re.split(r", (?=[+\d])", text)])
        entry = affix_entry(text, lines, definition)
        if entry is None:
            return None
        at_level[name] = entry
    if not at_level:
        return None
    return {"side": mod[2], "groups": mod[4], "at": at_level}


def affix_pool(base_id, definition):
    raw = json.loads(read_utf8(CRAFT / "poe2" / f"base-{base_id}.json"))
    pool = []
    for mod in raw["mods"]:
        if mod[3] != "base" or not mod[6]:
            continue
        affix = gear_affix(mod, definition)
        if affix is not None:
            pool.append(affix)
    return pool


# Bloodforged modifiers that are counted. A Bloodvial of Komaki puts a Bloodmark in place of a weapon's suffix, and the Reforging Bench
# turns it into one of a small pool at random (poe2wiki.net/wiki/Forgemark). Offered one an item, though more can be made.
BLOODFORGED = ["ConquerorsCrossbowLastBoltBleeds1", "ConquerorsBowPoisonOnHit1", "ConquerorsCasterPhysicalSpellsInflictBleed1"]


ORDINARY_MODIFIERS = {"1": "p", "2": "s"}  # generation type -> side, in the domain of equipment


def pool_by_item_tags(definition):
    """The affixes of a class Craft of Exile doesn't have, from the wiki's modifiers and their spawn weights by item tag: the first of a modifier's tags that
    the item has decides. Checked on bows: the same affixes and tiers come out as in Craft of Exile's file (2026-12-26). Modifiers come in families: the id without its number."""
    item_tags = ",".join(f"'{tag}'" for tag in definition["itemTags"])
    weights = {}
    for row in wiki_rows("weights by tag", "mod_spawn_weights", ["mod_spawn_weights._pageName=page", "mod_spawn_weights.tag=tag", "mod_spawn_weights.value=weight",
                                                                "mod_spawn_weights.ordinal=ordinal"], where=f"mod_spawn_weights.tag IN ({item_tags})"):
        weights.setdefault(row["page"], []).append((int(row["ordinal"]), number(row["weight"])))
    families = {}
    for row in wiki_rows("ordinary modifiers", "mods", ["mods._pageName=page", "mods.id=id", "mods.stat_text=text", "mods.required_level=level", "mods.generation_type=kind",
                                                        "mods.mod_groups=groups"], where="mods.domain=1 AND mods.generation_type IN (1,2)"):
        own = weights.get(row["page"])
        if own is None or min(own)[1] <= 0 or not row["text"]:
            continue
        family = (ORDINARY_MODIFIERS[row["kind"]], row["groups"], re.sub(r"\d*_*$", "", row["id"]))
        families.setdefault(family, []).append((number(row["level"]), middle_of_range(unescaped(row["text"]))))
    pool, unread = [], []
    for (side, groups, name), tiers in sorted(families.items()):
        at_level = {}
        for level_name, item_level in GEAR_ITEM_LEVELS.items():
            allowed = [tier for tier in tiers if tier[0] <= item_level]
            if allowed:
                lines = lines_of([max(allowed)[1]])
                at_level[level_name] = affix_entry(", ".join(lines), lines, definition)
        if not at_level or None in at_level.values():
            unread.append(name)
            continue
        pool.append({"side": side, "groups": groups.split(","), "at": at_level})
    print(f"  {definition['label']}: {len(pool)} affixes by item tag, not read: {unread}")
    return pool


def bloodforged_affixes():
    """{item class: [affix]} of BLOODFORGED, by the item tags the wiki gives each modifier."""
    ids = ",".join(f"'{name}'" for name in BLOODFORGED)
    rows = wiki_rows("bloodforged", "mods", ["mods._pageName=page", "mods.id=id", "mods.stat_text=text", "mods.required_level=level"], where=f"mods.id IN ({ids})")
    pages = ",".join(f"'{row['page']}'" for row in rows)
    # One table a query: the wiki refuses to join these two.
    weights = wiki_rows("bloodforged-weights", "mod_spawn_weights", ["mod_spawn_weights._pageName=page", "mod_spawn_weights.tag=tag", "mod_spawn_weights.value=weight"],
                        where=f"mod_spawn_weights._pageName IN ({pages})")
    found = {}
    for row in rows:
        text = " ".join(lines_of([unescaped(row["text"])]))
        effects, unread = read_text([text])
        if unread:
            raise RuntimeError(f"{row['id']}: not read: {unread}")
        entry = {"x": text, "e": [compact(one) for one in effects]}
        at_level = {name: entry for name, item_level in GEAR_ITEM_LEVELS.items() if item_level >= number(row["level"])}
        tags = {weight["tag"] for weight in weights if weight["page"] == row["page"] and number(weight["weight"]) > 0}
        for class_id, definition in ITEM_CLASSES_POE2.items():
            if definition.get("tag") in tags:
                found.setdefault(class_id, []).append({"side": "s", "groups": ["Bloodforged"], "at": at_level})
    missing = set(BLOODFORGED) - {row["id"] for row in rows}
    if missing:
        raise RuntimeError(f"the wiki no longer has {sorted(missing)}")
    print(f"  bloodforged: {({name: len(affixes) for name, affixes in found.items()})}")
    return found


# ---------- runes, soul cores and idols ----------
# What goes into a weapon's or armour's Augment Sockets (poe2wiki.net/wiki/Augment). Its text names the items each line is for.
WEAPON_CLASSES = [name for name, definition in ITEM_CLASSES_POE2.items() if definition["slot"] == "weapon"]
MARTIAL_WEAPONS = [name for name in WEAPON_CLASSES if ITEM_CLASSES_POE2[name].get("attack")]
CASTER_WEAPONS = [name for name in WEAPON_CLASSES if name not in MARTIAL_WEAPONS]
ARMOUR_CLASSES = [name for name, definition in ITEM_CLASSES_POE2.items() if definition.get("armour")]
SHIELDS = ["TowerShield", "CrestShield", "Targe"]
AUGMENT_TARGETS = {
    "All Equipment": WEAPON_CLASSES + ARMOUR_CLASSES, "Weapon": WEAPON_CLASSES, "Martial Weapon": MARTIAL_WEAPONS, "Caster Weapon": CASTER_WEAPONS, "Armour": ARMOUR_CLASSES,
    "Helmet": ["Helmet"], "Gloves": ["Gloves"], "Boots": ["Boots"], "Body Armour": ["Body Armour"], "Focus": ["Focus"], "Foci": ["Focus"],
    # Only a Buckler parries. "Shields" alone may or may not mean a Buckler too: it isn't counted there.
    "Shield": SHIELDS, "Other Shield": SHIELDS, "Parrying Shield": ["Buckler"], "Buckler": ["Buckler"],
    "Wand": ["Wand"], "Staff": ["Staff"], "Stave": ["Staff"], "Sceptre": ["Sceptre"], "Talisman": ["Talisman"], "Bow": ["Bow"], "Crossbow": ["Crossbow"],
    "Quarterstaff": ["Warstaff"], "Quarterstave": ["Warstaff"], "Spear": ["Spear"], "Dagger": ["Dagger"], "Claw": ["Claw"], "Flail": ["Flail"], "Trap": ["TrapTool"],
    "Sword": ["One Hand Sword", "Two Hand Sword"], "Axe": ["One Hand Axe", "Two Hand Axe"], "Mace": ["One Hand Mace", "Two Hand Mace"],
    "One Hand Sword": ["One Hand Sword"], "Two Hand Sword": ["Two Hand Sword"], "One Hand Axe": ["One Hand Axe"], "Two Hand Axe": ["Two Hand Axe"],
    "One Hand Mace": ["One Hand Mace"], "Two Hand Mace": ["Two Hand Mace"],
}
# An augment whose reading leaves out what it costs: never picked, the reason beside it.
AUGMENTS_NOT_COUNTED = {"Legacy of Mjölner": "it adds 200 to the weapon's Intelligence requirement"}
AUGMENT_HEADING = re.compile(r"^([A-Z][A-Za-z ,]+?): (.+)$")
# Two sockets on body armour and two-handed weapons, one on the rest; none on jewellery and quivers (poe2wiki.net/wiki/Augment_socket).
# A third by corruption or an Exceptional base isn't counted on.
def augment_sockets(definition):
    if definition["slot"] != "weapon" and not definition.get("armour"):
        return 0
    return 2 if definition["slot"] == "body" or definition.get("hands") == 2 else 1


def augment_targets(heading):
    """"One Hand Mace, Two Hand Mace or Talisman" -> the item classes, or None when it isn't a heading."""
    classes = []
    for name in re.split(r", | or ", heading):
        found = AUGMENT_TARGETS.get(name) if name in AUGMENT_TARGETS else AUGMENT_TARGETS.get(name.removesuffix("s"))
        if found is None:
            return None
        classes += found
    return classes


def augment_lines(text):
    """{item class: [line]}. A line without a heading belongs to the one above it."""
    by_class = {}
    classes = []
    for line in lines_of([text]):
        heading = AUGMENT_HEADING.match(line)
        found = augment_targets(heading.group(1)) if heading else None
        if found is not None:
            classes, line = found, heading.group(2)
        for class_id in classes:
            by_class.setdefault(class_id, []).append(line)
    return by_class


# Which gear level can count on an augment: greater runes and the like drop while levelling; those of one a character come from the endgame's
# bosses and trials; perfect runes, Ancient Augments and Aldur's Legacies (a unique destroyed for its rune) are for the best gear only.
def augment_gear_level(row, limit):
    if limit in ("ancient", "legacy") or row["page"].startswith("Perfect "):
        return "best"
    return "endgame" if limit or number(row["required level"]) > 30 else "starter"


def augment_limit(row):
    text = row["augment limit"] or ""
    if "Ancient" in text:
        return "ancient"
    if "Legac" in text:
        return "legacy"
    return "one" if text else None


def read_augment(lines, definition):
    """{x, l, e} as an affix of the gear data, or None when a line can't be read or has a price the engine can't count."""
    local_lines, other_lines = split_local(lines, definition)
    local, unread_local = read_text(local_lines)
    other, unread_other = read_text(other_lines)
    if unread_local or unread_other or has_uncounted_price(other) or not local + other:
        return None
    entry = {"x": lines}
    if local:
        entry["l"] = [compact(found) for found in local]
    if other:
        entry["e"] = [compact(found) for found in other]
    return entry


def augments():
    """{item class: [{name, limit, from, x, l, e, bonded}]}: what the engine can count of each, and the lines left out by name."""
    rows = wiki_rows("augments", "augments,items", ["augments._pageName=page", "augments.type_id", "augments.augment_limit", "augments.stat_text", "augments.stat_text_bonded",
                                                    "items.required_level", "items.drop_enabled", "items.drop_level", "items.removal_version", "items.is_in_game"],
                     join_on="augments._pageName=items._pageName")
    by_class = {class_id: [] for class_id, definition in ITEM_CLASSES_POE2.items() if augment_sockets(definition) > 0}
    left_out = {}
    seen = set()
    for row in rows:
        if row["page"] in seen or row["removal version"] or row["is in game"] != "1":
            continue
        seen.add(row["page"])
        limit = augment_limit(row)
        bonded = augment_lines(row["stat text bonded"] or "")
        for class_id, lines in augment_lines(row["stat text"]).items():
            definition = ITEM_CLASSES_POE2[class_id]
            entry = None if row["page"] in AUGMENTS_NOT_COUNTED else read_augment(lines, definition)
            if entry is None:
                left_out.setdefault(row["page"], "; ".join(lines))
                continue
            found = {"name": row["page"], "from": augment_gear_level(row, limit), **entry}
            if limit:
                found["limit"] = limit
            if row["type id"] == "Rune":
                found["rune"] = True
            extra = read_augment(bonded[class_id], definition) if class_id in bonded and row["type id"] in ("Rune", "Idol") else None
            if extra and "l" not in extra:
                found["bonded"] = extra
            by_class[class_id].append(found)
    print(f"  augments: {len(seen)} read, {sum(len(found) for found in by_class.values())} uses in {len(by_class)} classes; not counted: {len(left_out)}")
    return by_class, left_out


def build_gear(bases, own_spirit):
    pools = {}
    bloodforged = bloodforged_affixes()
    for class_id, definition in ITEM_CLASSES_POE2.items():
        if "itemTags" in definition:
            pools[class_id] = {"": pool_by_item_tags(definition)}
            continue
        if "craftOfExileBase" in definition:
            pools[class_id] = {"": affix_pool(definition["craftOfExileBase"], definition)}
            continue
        pools[class_id] = {kind: affix_pool(base_id, definition) for kind, base_id in definition["craftOfExileBases"].items()}
    for class_id, affixes in bloodforged.items():
        for pool in pools[class_id].values():
            pool.extend(affixes)
    by_class, left_out = augments()
    for by_name in (pools, by_class):
        by_name["Sceptre"] = of_the_sceptre(by_name["Sceptre"])
    index = json.loads(read_utf8(CRAFT / "poe2" / "index.json"))
    count = sum(len(pool) for by_kind in pools.values() for pool in by_kind.values())
    print(f"  gear: {count} affixes in {len(pools)} classes")
    return {"source": index["source"], "built": index["built"], "quality": ITEM_QUALITY, "itemLevels": GEAR_ITEM_LEVELS,
            "bases": bases, "ofClass": {"Sceptre": own_spirit}, "pools": pools, "augments": by_class, "augmentsLeftOut": left_out,
            "sockets": {class_id: augment_sockets(definition) for class_id, definition in ITEM_CLASSES_POE2.items() if augment_sockets(definition) > 0}}


# ---------- what people play ----------
def played_ascendancies():
    """poe.ninja's shares per ascendancy in the running trade league: counts only, no characters."""
    index = fetch_json(NINJA_BUILD_INDEX, NINJA_USER_AGENT)
    for league in index["leagueBuilds"]:
        if not league["hardcore"]:
            shares = {entry["class"]: tidy(entry["percentage"]) for entry in league["statistics"]}
            return {"league": league["leagueName"], "characters": league["total"], "shares": shares}
    return None


# ---------- the files ----------
def write_json(path, data):
    write_utf8(path, json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n")
    print(f"  {path.relative_to(ROOT).as_posix()}: {path.stat().st_size / 1e6:.1f} MB")


# What the campaign gives for good (poe2wiki.net, List of quest rewards), without the Spirit (QUEST_SPIRIT in build2gen.js)
# and the passive points (the tree's budget). A choice's options are what the player picks one of; those that do nothing
# the engine counts (charms, Presence, experience) are left out.
QUEST_REWARDS = ["+10% to Cold Resistance", "+10% to Lightning Resistance", "+10% to Fire Resistance", "+20 to maximum Life",
                 "5% increased maximum Mana", "5% increased maximum Life"]
QUEST_CHOICES = [
    ("Venom Draught", [["25% increased Stun Threshold"], ["30% increased Elemental Ailment Threshold"], ["25% increased Mana Regeneration Rate"]]),
    ("Whakapanu Island", [["30% increased Armour, Evasion and Energy Shield"],
                          ["+15% of Armour also applies to Elemental Damage", "Gain Deflection Rating equal to 12% of Evasion Rating",
                           "12% faster start of Energy Shield Recharge"]]),
    ("Cold tattoo", [["+5 to Intelligence"], ["+5% to Cold Resistance"]]),
    ("Fire tattoo", [["+5 to Strength"], ["+5% to Fire Resistance"]]),
    ("Lightning tattoo", [["+5 to Dexterity"], ["+5% to Lightning Resistance"]]),
    ("Goddess of Justice", [["30% increased Life Recovery from Flasks"], ["30% increased Mana Recovery from Flasks"]]),
    ("Kochai's Pillar", [["+5 to all Attributes"], ["15% increased Armour, Evasion and Energy Shield"], ["12% increased Cooldown Recovery Rate"],
                         ["3% increased Movement Speed"], ["+5% to all Elemental Resistances"]]),
]


def quest_option(lines):
    effects, unread = read_text(lines)
    option = {"text": lines, "e": [compact(found) for found in effects]}
    if unread:
        option["unread"] = unread
        print(f"  quest reward unread: {unread}")
    return option


def quest_rewards():
    return {"fixed": quest_option(QUEST_REWARDS),
            "choices": [{"from": name, "options": [quest_option(lines) for lines in options]} for name, options in QUEST_CHOICES]}


LIFE_FLASK = "Ultimate Life Flask"
MANA_FLASK = "Ultimate Mana Flask"  # the best base at the planned level


def mana_flask(tables):
    """What the flask gives without modifiers: mana per use, the seconds it takes (the files give tenths) and its charges."""
    flask = next(row for row in tables["Flasks"] if row["Name"] == MANA_FLASK)
    base = tables["BaseItemTypes"][flask["BaseItemType"]]["Id"]
    charges = next(row for row in tables["ComponentCharges"] if row["BaseItemTypesKey"] == base)
    return {"name": MANA_FLASK, "mana": flask["ManaPerUse"], "seconds": tidy(flask["RecoveryTime"] / 10),
            "charges": charges["MaxCharges"], "perUse": charges["PerCharge"]}


# What a flask's modifiers do to it, by their text. A modifier with any other line isn't offered: an immunity isn't counted, and
# "Removes 15% of Life Recovered from Mana when used" is a price we don't.
FLASK_FIGURES = (
    (re.compile(r"^([\d.]+)% increased Amount Recovered$"), "amount", 1),
    (re.compile(r"^([\d.]+)% reduced Amount Recovered$"), "amount", -1),
    (re.compile(r"^([\d.]+)% more Recovery if used while on Low (?:Life|Mana)$"), "moreWhenLow", 1),
    (re.compile(r"^([\d.]+)% increased Recovery rate$"), "rate", 1),
    (re.compile(r"^([\d.]+)% reduced Charges per use$"), "perUse", -1),
    (re.compile(r"^([\d.]+)% increased maximum Charges$"), "charges", 1),
    (re.compile(r"^Gains ([\d.]+) Charges per Second$"), "chargesPerSecond", 1),
)
FLASK_TAGS = {"life": "life_flask", "mana": "mana_flask"}
FLASK_DOMAIN = 2
FLASK_SIDES = {"1": "p", "2": "s"}


def flask_figures(lines):
    """What the lines change on the flask, or None when one of them isn't known."""
    figures = {}
    for line in lines:
        if line == "Instant Recovery":
            figures["instant"] = True
            continue
        found = [(pattern.match(line), name, sign) for pattern, name, sign in FLASK_FIGURES]
        found = [(match, name, sign) for match, name, sign in found if match]
        if not found:
            return None
        match, name, sign = found[0]
        figures[name] = float(match.group(1)) * sign
    return figures


def can_appear(mod_id, weights, tag):
    """The first of its tags the item has decides (the game files' spawn weights)."""
    for row in sorted((row for row in weights if row["id"] == mod_id and row["ordinal"]), key=lambda row: int(row["ordinal"])):
        if row["tag"] in (tag, "default"):
            return int(row["value"]) > 0
    return False


def flask_modifiers():
    """{"life": [{side, group, at: {gear level: {x: text, f: figures}}}], "mana": [...]}: the best tier of each at each gear level."""
    rows = wiki_rows("flask modifiers", "mods", ["mods.id=id", "mods.mod_type=type", "mods.generation_type=side", "mods.required_level=level", "mods.stat_text=text"],
                     where=f"mods.domain={FLASK_DOMAIN} AND mods.generation_type IN (1,2)")
    weights = wiki_rows("flask modifier weights", "mods,mod_spawn_weights",
                        ["mods.id=id", "mod_spawn_weights.ordinal=ordinal", "mod_spawn_weights.tag=tag", "mod_spawn_weights.value=value"],
                        where=f"mods.domain={FLASK_DOMAIN} AND mods.generation_type IN (1,2)", join_on="mods._pageID=mod_spawn_weights._pageID")
    result = {}
    for kind, tag in FLASK_TAGS.items():
        by_type = {}
        for row in sorted(rows, key=lambda row: int(row["level"])):
            lines = lines_of([middle_of_range(unescaped(row["text"]))])
            figures = flask_figures(lines) if can_appear(row["id"], weights, tag) else None
            if figures is None:
                continue
            affix = by_type.setdefault(row["type"], {"side": FLASK_SIDES[row["side"]], "group": row["type"], "at": {}})
            for name, item_level in GEAR_ITEM_LEVELS.items():
                if int(row["level"]) <= item_level:
                    affix["at"][name] = {"x": ", ".join(lines), "f": figures}
        result[kind] = list(by_type.values())
    print(f"  flasks: {len(result['life'])} modifiers for life, {len(result['mana'])} for mana")
    return result


def life_flask():
    """The same for life; the table of the game files we read has no column for it, so it comes from the wiki."""
    rows = wiki_rows("life flasks", "items,flasks", ["items.name=name", "flasks.life", "flasks.duration", "flasks.charges_max", "flasks.charges_per_use"],
                     where="items.class_id='LifeFlask' AND items.rarity_id='normal'", join_on="items._pageID=flasks._pageID")
    flask = next(row for row in rows if row["name"] == LIFE_FLASK)
    return {"name": LIFE_FLASK, "life": int(flask["life"]), "seconds": tidy(number(flask["duration"])), "charges": int(flask["charges max"]),
            "perUse": int(flask["charges per use"])}


def main():
    version, tree = fetch_tree()
    classes = playable_classes(tree)
    tree_file = build_tree_file(version, tree, classes)
    patch, tables = fetch_game_tables()
    higher = HigherLevels(tables)
    skills, supports, buffs, curses, aura, helpers, marks, triggers, left_out, granted, granted_by = build_gems(game_rules(tables), higher, tables)
    equipment = equipment_rows()
    uniques = build_uniques(*equipment, keystone_texts(tree_file), sceptre_effects(tables))
    add_granted_to_uniques(uniques, granted_by, granted)
    bases = granting_bases(equipment[0], granted_by, granted, triggers, skills)
    monster = next(row for row in tables["DefaultMonsterStats"] if row["DisplayLevel"] == str(MONSTER_LEVEL))
    mechanics = {
        "patch": version, "gameFiles": patch, "level": LEVEL, "gemLevel": GEM_LEVEL, "monster": {
            "level": MONSTER_LEVEL, "damage": tidy(monster["Damage"]), "evasion": monster["Evasion"],
            "accuracy": monster["Accuracy"], "armour": monster["Armour"],
            "ailmentThreshold": monster["AilmentThreshold"], "leechResistance": monster["RareUniqueLeechResistance"] / 100},  # the files give hundredths of a percent
        "manaFlask": mana_flask(tables), "lifeFlask": life_flask(), "flaskModifiers": flask_modifiers(), "quests": quest_rewards(),
        "classes": [{"name": entry["name"], "str": entry["str"], "dex": entry["dex"], "int": entry["int"],
                     "ascendancies": [one for one in entry["ascendancies"] if one["id"] in tree_file["ascendancies"]]}
                    for entry in classes],
        "played": played_ascendancies(), "skills": skills, "supports": supports, "buffs": buffs, "companions": companion_names(tables), "curses": curses, "curseAura": aura, "helpers": helpers, "marks": marks, "triggers": triggers, "grantedHits": [granted_hit(one) for one in GRANTED_HITS], "leftOut": left_out, "grantingBases": bases,
        "uniques": uniques,
    }
    write_json(BUILDS / "mechanics-poe2.json", mechanics)
    write_json(BUILDS / "tree-poe2.json", tree_file)
    write_json(BUILDS / "lines-poe2.json", build_lines(version, *equipment, keystone_texts(tree_file), sceptre_effects(tables)))
    write_json(CRAFT / "gear-poe2.json", build_gear(best_bases(*equipment), sceptre_effects(tables)))


if __name__ == "__main__":
    use_utf8_console()
    main()

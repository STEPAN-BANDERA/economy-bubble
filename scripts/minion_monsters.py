"""The monsters the player's minion skills raise, for the minions' damage figure (2026-12-10).

A minion's hit is the game's monster damage at its level (poewiki.net's Cargo table monster_base_stats) times the
monster's own damage multiplier and its main skill's damage effectiveness (the tables monsters and skill_levels); it
attacks once per its own attack time. scripts/build_sources.py fetches those figures for the monsters named here and
the gem's own numbers (its minions' level and how many it keeps, per gem level) from skill_stats_per_level;
scripts/build_mechanics.py writes them into public/data/builds/mechanics-poe1.json as "minions", and
public/buildgen.js (minionDamageInNumbers) works out the figure. The power score doesn't read any of it.

Each entry:
- skills: the gems' skill ids it covers (a transfigured gem raises the same monster).
- monster: the monster's metadata id (the wiki's monsters table). The player's own minion, not a league or boss
  monster of the same name.
- attackSkill: the monster skill whose damage effectiveness counts (skill_levels); none for a weapon minion.
- damage: "monster" (the monster damage table), "weapon" (the animated weapon's hit: our reference rare of
  weaponKind, plus the gem's added damage) or "ownWeapon" (a clone or animated copy of the build's own weapon).
- limit: the gem stat holding how many it keeps (per gem level), or a fixed number with the reason.
- perUse and duration: for minions that expire (Summon Raging Spirit's 5 seconds), the gem stats for how many one
  use raises and how long they last; the build keeps as many as its uses per second times the duration raise, up to
  the limit.
- level: the gem stat holding the minions' level (70 at gem level 20 for most).

The game files' names are spelled as the wiki keeps them ("SumonRagingSpiritMelee" is the game's own spelling).
Monster figures are checked against poedb.tw's monster pages (community-maintained, like poewiki.net; allowed as a
source by the user on 2026-11-29).
"""

# The level most minion gems give their minions at gem level 20; used when a gem has no level stat.
DEFAULT_MINION_LEVEL = 70

MINION_MONSTERS = [
    {
        "skills": ["RaiseZombie", "RaiseZombieAltX"],
        "monster": "Metadata/Monsters/RaisedZombies/RaisedZombieStandard",
        "attackSkill": "Melee",
        "damage": "monster",
        "limit": {"stat": "base_number_of_zombies_allowed"},
        "level": "base_display_minion_actor_level",
        # The zombie's slam (ZombieSlam) is on a cooldown and isn't counted.
        "source": "https://poedb.tw/us/Raise_Zombie",
    },
    {
        "skills": ["RaiseZombieAltY"],
        "monster": "Metadata/Monsters/RaisedZombies/RaisedZombieStandard",
        "attackSkill": "Melee",
        "damage": "monster",
        # Raise Zombie of Falling allows 200 and needs no corpses, so its count is how many the build raises in a
        # fight, not the limit: about 30 with a fast cast over the first seconds of a boss fight (our estimate).
        "limit": {"fixed": 30, "why": "how many a build keeps raised in a fight, not the gem's 200 (our estimate)"},
        "level": "base_display_minion_actor_level",
        "source": "https://poedb.tw/us/Raise_Zombie_of_Falling",
    },
    {
        "skills": ["SummonRagingSpirit", "SummonRagingSpiritAltX"],
        "monster": "Metadata/Monsters/SummonedSkull/SummonedSkull",
        "attackSkill": "SumonRagingSpiritMelee",
        "damage": "monster",
        "limit": {"stat": "base_number_of_raging_spirits_allowed"},
        "perUse": {"fixed": 1},
        "duration": "base_skill_effect_duration",
        "level": "base_display_minion_actor_level",
        "source": "https://poedb.tw/us/Summon_Raging_Spirit",
    },
    {
        "skills": ["SummonSkeletons"],
        "monster": "Metadata/Monsters/RaisedSkeletons/RaisedSkeletonStandard",
        "attackSkill": "Melee",
        "damage": "monster",
        "limit": {"stat": "base_number_of_skeletons_allowed"},
        "perUse": {"stat": "number_of_melee_skeletons_to_summon"},
        "duration": "base_skill_effect_duration",
        "level": "base_display_minion_actor_level",
        "source": "https://poedb.tw/us/Summon_Skeletons",
    },
    {
        "skills": ["SummonSkeletonsAltX"],
        "monster": "Metadata/Monsters/RaisedSkeletons/RaisedSkeletonRanged1Quality",
        "attackSkill": "Melee",
        "damage": "monster",
        "limit": {"stat": "base_number_of_skeletons_allowed"},
        "perUse": {"stat": "number_of_archer_skeletons_to_summon"},
        "duration": "base_skill_effect_duration",
        "level": "base_display_minion_actor_level",
        "source": "https://poedb.tw/us/Summon_Skeletons_of_Archers",
    },
    {
        "skills": ["SummonSkeletonsAltY"],
        "monster": "Metadata/Monsters/RaisedSkeletons/RaisedSkeletonSpellcaster1Army",
        "attackSkill": "SkeletonMinionProjectileCold",
        "damage": "monster",
        "limit": {"stat": "base_number_of_skeletons_allowed"},
        "perUse": {"stat": "number_of_mage_skeletons_to_summon"},
        "duration": "base_skill_effect_duration",
        "level": "base_display_minion_actor_level",
        # A mage's bolt is a spell with its own base damage; it is counted as the monster damage table at the
        # caster's damage multiplier, like an attack (our estimate).
        "source": "https://poedb.tw/us/Summon_Skeletons_of_Mages",
    },
    {
        "skills": ["SummonReaper", "SummonReaperAltX", "SummonReaperAltY"],
        "monster": "Metadata/Monsters/SummonedReaper/SummonedReaper",
        "attackSkill": "SummonedReaperMelee",
        "damage": "monster",
        "limit": {"stat": "base_number_of_reapers_allowed"},
        "level": "base_display_minion_actor_level",
        # Its dash, combo and ultimate are on cooldowns and aren't counted.
        "source": "https://poedb.tw/us/Summon_Reaper",
    },
    {
        "skills": ["SummonHolyRelic", "SummonHolyRelicAltX"],
        "monster": "Metadata/Monsters/AnimatedItem/HolyLivingRelic",
        "attackSkill": "RelicTriggeredNova",
        "damage": "monster",
        "limit": {"stat": "base_number_of_relics_allowed"},
        "level": "base_display_minion_actor_level",
        # The relic doesn't attack: its nova is triggered when its owner attacks, on a cooldown. Its "attack time"
        # (1 second in the wiki's table) stands for that cooldown (our estimate).
        "source": "https://poedb.tw/us/Summon_Holy_Relic",
    },
    {
        "skills": ["TriggeredSummonGhostOnKill"],
        "monster": "Metadata/Monsters/SummonedPhantasm/SummonedPhantasm",
        "attackSkill": "Melee",
        "damage": "monster",
        # Soulwrest raises a phantasm when a corpse is consumed: against a boss there are few, so about five stay up
        # (our estimate; the limit is 11).
        "limit": {"fixed": 5, "why": "phantasms come from consumed corpses, few in a boss fight (our estimate)"},
        "source": "https://poedb.tw/us/Soulwrest",
    },
    {
        "skills": ["DominatingBlow", "DominatingBlowAltX"],
        "monster": None,
        "damage": "monster",
        # Dominated monsters are whatever the map holds: a normal map monster (damage multiplier 1, a 1.5 second
        # attack) stands for them, at the map's level 83 (our estimate). A build keeps about ten: its rare, a few magic
        # monsters and some normal ones (the gem allows 9 normal, 3 magic and 1 rare).
        "genericMonster": {"damageMultiplier": 1.0, "attackTime": 1.5, "level": 83},
        "limit": {"fixed": 10, "why": "a rare, some magic and some normal monsters dominated in a map (our estimate)"},
        "source": "https://poedb.tw/us/Dominating_Blow",
    },
    {
        "skills": ["RaiseSpectre", "RaiseSpectreAltX"],
        "monster": None,
        "damage": "monster",
        # A spectre is whatever monster the build raises. The named spectres (scripts/spectre_monsters.py) give
        # their own figures; a generic one is counted as a strong map monster (damage multiplier 2, a 1.5 second
        # attack), the kind players raise (our estimate). Raise Spectre's count is the engine's own
        # (minionCountOf); the transfigured gem's comes from its stat.
        "genericMonster": {"damageMultiplier": 2.0, "attackTime": 1.5},
        "namedMonsters": {
            "Wretched Defiler": "Metadata/Monsters/Revenant/RevenantMapBossStandalone_AtlasUber",
            "Hydra": "Metadata/Monsters/LeagueAzmeri/SpecialCorpses/Hydra/HydraMid",
        },
        "limit": {"stat": "base_number_of_spectres_allowed"},
        "level": "raised_spectre_level",
        "source": "https://poedb.tw/us/Raise_Spectre",
    },
    {
        "skills": ["AnimateGuardian", "AnimateGuardianAltX"],
        "monster": "Metadata/Monsters/AnimatedItem/AnimatedArmour",
        "damage": "weapon",
        # The guardian fights with the weapon it is given: our reference rare one-handed sword stands in.
        "weaponKind": "sword",
        "limit": {"fixed": 1, "why": "one guardian"},
        "level": "base_display_minion_actor_level",
        "source": "https://poedb.tw/us/Animate_Guardian",
    },
    {
        "skills": ["AnimateWeapon"],
        "monster": "Metadata/Monsters/AnimatedItem/AnimatedWeapon",
        "damage": "weapon",
        "weaponKind": "sword",
        "addedDamage": ["attack_minimum_added_physical_damage", "attack_maximum_added_physical_damage"],
        "limit": {"stat": "base_number_of_animated_weapons_allowed"},
        "perUse": {"fixed": 1},
        "duration": "base_skill_effect_duration",
        "level": "base_display_minion_actor_level",
        "source": "https://poedb.tw/us/Animate_Weapon",
    },
    {
        "skills": ["AnimateWeaponAltY"],
        "monster": "Metadata/Monsters/AnimatedItem/AnimatedWeapon",
        "damage": "weapon",
        "weaponKind": "bow",
        "addedDamage": ["attack_minimum_added_physical_damage", "attack_maximum_added_physical_damage"],
        "limit": {"stat": "base_number_of_animated_weapons_allowed"},
        "perUse": {"fixed": 1},
        "duration": "base_skill_effect_duration",
        "level": "base_display_minion_actor_level",
        "source": "https://poedb.tw/us/Animate_Weapon_of_Ranged_Arms",
    },
    {
        "skills": ["AnimateWeaponAltX"],
        "monster": "Metadata/Monsters/AnimatedItem/AnimatedWeapon",
        # Self Reflection animates copies of the build's own weapon.
        "damage": "ownWeapon",
        "limit": {"stat": "base_number_of_animated_weapons_allowed"},
        "perUse": {"fixed": 1},
        "duration": "base_skill_effect_duration",
        "level": "base_display_minion_actor_level",
        "source": "https://poedb.tw/us/Animate_Weapon_of_Self_Reflection",
    },
    {
        "skills": ["HolyStrike"],
        "monster": "Metadata/Monsters/AnimatedItem/HolyStrikeAnimatedWeapon",
        # Holy Strike animates the build's own main hand weapon.
        "damage": "ownWeapon",
        "limit": {"stat": "base_holy_strike_maximum_number_of_animated_weapons"},
        "source": "https://poedb.tw/us/Holy_Strike",
    },
    {
        "skills": ["MirrorArrowAltX", "MirrorArrowAltY", "BlinkArrowAltX", "BlinkArrowAltY"],
        "monster": "Metadata/Monsters/Clone/RangerCloneImmobile",
        # The clones shoot with a copy of the build's own bow.
        "damage": "ownWeapon",
        "limit": {"fixed": 3, "why": "the clones one use leaves (base_number_of_blink_mirror_arrow_*_clones)"},
        "perUse": {"fixed": 3},
        "duration": "base_skill_effect_duration",
        "source": "https://poedb.tw/us/Mirror_Arrow_of_Bombarding_Clones",
    },
]

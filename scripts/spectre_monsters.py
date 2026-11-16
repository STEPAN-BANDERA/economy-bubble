"""The monsters the Build maker raises as spectres, by name (2026-11-29).

Raise Spectre raises any monster, and its game-file types are those of every monster together, so the generator plans
"a spectre" as one kind (attack or spell: spectreKindOf in public/buildgen.js). A few monsters are worth naming,
because what they deal or what they give the others changes which pieces pay:

- main spectres: the monster whose damage the build is about. Its damage types replace the generic spectre's
  physical damage, so a lightning spectre takes lightning penetration and the aura below.
- support spectres: a monster raised for what it gives the other spectres (an aura), not for its damage. Each takes
  one spectre slot from the main spectres (mainMinionsOf in public/buildgen.js).

The figures come from poedb.tw's monster pages (community-maintained, like poewiki.net; allowed as a source by the
user on 2026-11-29). The lines of a support spectre's aura are read by scripts/mechanics_vocabulary.py like any other
stat line; a number the game doesn't print as a line is our estimate, and says why.
"""

MAIN_SPECTRES = [
    {
        # A Revenant map boss (Sanctuary, Citadel, Fortress, Abomination and Ziggurat): its main skill is a spell
        # firing 9 lightning projectiles in a spiral (RevenantBossSpellProjectile, 2,648 to 6,178 lightning damage
        # at monster level 84). Its summons and Revive Undead are on cooldowns and aren't counted.
        "name": "Wretched Defiler",
        "kind": "spell",
        "damageTypes": ["lightning"],
        "source": "https://poedb.tw/us/Wretched_Defiler",
    },
    {
        # The Azmeri Hydra, an itemised corpse (not the Shaper's Guardian of the Hydra). Its three skills are bow
        # attacks: a barrage of 10 projectiles that pierce all targets (no cooldown), a 10-arrow rain on a 3-second
        # cooldown and a forking arrow on an 8-second one; 1,345 to 2,017 base damage at monster level 68, with 50% of
        # physical damage converted to cold. The engine splits a named spectre's damage evenly over its types, so
        # physical and cold is that conversion exactly. Its cooldown skills aren't counted, like the Defiler's.
        "name": "Hydra",
        "kind": "attack",
        "damageTypes": ["physical", "cold"],
        "source": "https://poedb.tw/us/Hydra",
    },
]

SUPPORT_SPECTRES = [
    {
        # An itemised corpse (Ritual and other rewards). It casts Wrath for its allies, and the Perfect version
        # also makes their lightning damage Lucky. Wrath doesn't stack with your own Wrath (one aura of a name),
        # so the generator never runs both.
        "name": "Perfect Spirit of Fortune",
        "lines": [
            "You and nearby allies deal 18% more Spell Lightning Damage",
            "Lightning Damage of nearby allies is Lucky",
        ],
        "sameAuraAs": "Wrath",
        "source": "https://poedb.tw/us/Perfect_Spirit_of_Fortune",
    },
    {
        # An itemised corpse. Its aura adds 143-239 chaos and 191-287 fire damage (poedb's values, at its own
        # monster level). The engine doesn't add flat damage to a minion's hit, so the aura is written as the share
        # of a hit it adds: about 430 on the Wretched Defiler's 4,413 average spiral, roughly 10% (our estimate,
        # 2026-11-29). Its skeletons, mortars and offerings aren't counted.
        "name": "Judgemental Spirit",
        "effects": [
            {"kind": "more", "stat": "damage", "value": 10.0, "subject": "minion"},
        ],
        "source": "https://poedb.tw/us/Judgemental_Spirit",
    },
]

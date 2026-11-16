#!/usr/bin/env python3
"""Tests scripts/mechanics_vocabulary.py: real stat lines and the effect each must read as.

    python3 scripts/test_mechanics.py      (part of npm run test:builds)

Several cases are lines that were once misread; each says what went wrong, so the mistake can't come back.
"""
import sys

from mechanics_vocabulary import read_line, read_line_effects, split_lines
from text_files import use_utf8_console


def expect(line, range_mode, **wanted):
    """The first effect of the line must have every wanted field."""
    found = read_line_effects(line, range_mode)[0]
    problems = []
    for key, value in wanted.items():
        actual = found.get(key)
        if isinstance(value, list):
            actual = sorted(actual or [])
            value = sorted(value)
        if actual != value:
            problems.append(f"{key}={actual!r}, wanted {value!r}")
    return problems


CASES = [
    # Lines of a pasted Ice Trap build that read as nothing (2026-12-09): The Annihilating Light's Triple Damage,
    # Badge of the Brotherhood's and Ralakesh's Impatience's charge rules, Architect's Hand's trap lines.
    ("Deal Triple Damage with Elemental Skills", "roll", dict(kind="more", stat="damage", value=100, requires=["fire|cold|lightning"], **{"as": "tripleDamage"})),
    # Lucky, Unlucky, Double and Triple Damage (2026-12-11). Each chance to deal Double Damage was a "more" of its own,
    # so five sources multiplied instead of adding up to 100%; Triple Damage chances read as a chance of nothing; lucky
    # crit chance was a fixed 40% more crit chance; the conditional lucky lines and lucky suppression's roll were
    # unread or flat numbers.
    ("38% chance to deal Double Damage while Focused", "roll", dict(kind="more", stat="damage", value=38.0, condition="focused", **{"as": "doubleDamage"})),
    ("3% chance to deal Triple Damage", "roll", dict(kind="more", stat="damage", value=3.0, **{"as": "tripleDamage"})),
    ("5% chance to deal Triple Damage while you have at least 400 Strength", "roll", dict(kind="more", stat="damage", value=5.0, **{"as": "tripleDamage"})),
    ("Skills that Cost Life have 8% chance to deal Double Damage", "roll", dict(kind="more", stat="damage", value=8.0, condition="skillCostsLife", **{"as": "doubleDamage"})),
    ("Attacks with this Weapon deal Double Damage", "roll", dict(kind="more", stat="damage", value=100, **{"as": "doubleDamage"})),
    ("Attacks with this Weapon deal Double Damage to Chilled Enemies", "roll", dict(kind="more", stat="damage", value=100, condition="enemyChilled", **{"as": "doubleDamage"})),
    ("Your Critical Strike Chance is Lucky while Focused", "roll", dict(kind="lucky", stat="critChance", value=100, condition="focused")),
    ("Your Critical Strike Chance is Lucky while on Low Life", "roll", dict(kind="lucky", stat="critChance", condition="lowLife")),
    ("Your Damage with Critical Strikes is Lucky", "roll", dict(kind="lucky", stat="critDamage", value=100)),
    ("Damage with Hits is Unlucky", "roll", dict(kind="lucky", stat="damage", value=-100)),
    ("Lightning Damage with Non-Critical Strikes is Lucky", "roll", dict(kind="lucky", stat="damage", tags=["lightning"], condition="nonCrit")),
    ("Every fourth time you cast each Spell, Damage of its Hits is Lucky", "roll", dict(kind="lucky", stat="damage", tags=["spell"], value=25)),
    ("Your Lucky or Unlucky effects use the best or worst from three rolls instead of two", "roll", dict(kind="flag", stat="extremeLuck")),
    ("Your Lucky or Unlucky effects are instead Unexciting", "roll", dict(kind="flag", stat="unexcitingLuck")),
    ("Chance to Suppress Spell Damage is Lucky", "roll", dict(kind="flag", stat="suppressLucky")),
    ("Chance to Block Attack or Spell Damage is Lucky if you've Blocked Recently", "roll", dict(kind="flag", stat="blockLucky")),
    ("Physical Damage of Enemies Hitting you is Unlucky", "roll", dict(kind="more", stat="damageTaken", tags=["physical"], value=-8)),
    ("Damage of Enemies Hitting you is Unlucky while you are on Low Life", "roll", dict(kind="flat", stat="damageTakenLess", value=8)),
    ("Your Maximum Frenzy Charges is equal to your Maximum Power Charges", "roll", dict(kind="flag", stat="frenzyMaxEqualsPower")),
    ("Count as having maximum number of Frenzy Charges", "roll", dict(kind="flag", stat="countAsMaximumFrenzy")),
    ("6% chance to throw up to 4 additional Traps", "roll", dict(kind="flat", stat="additionalTraps", value=0.24)),
    ("Increases and Reductions to Cast Speed also Apply to Trap Throwing Speed", "roll", dict(kind="flag", stat="castSpeedAppliesToTraps")),
    ("Skills which throw Traps Cost Life instead of Mana", "roll", dict(kind="flag", stat="trapsCostLife")),
    # Assassin (3.30): Knife in the Back's condition is the enemy's life, and "not" counts; Mystical Infusion's
    # bifurcation was 30% more crit chance.
    ("100% more Critical Strike Chance against Enemies that are not on Low Life", "roll", dict(kind="more", stat="critChance", condition="enemyNotLowLife")),
    ("+100% to Critical Strike Multiplier against Enemies that are on Low Life", "roll", dict(kind="flat", stat="critMulti", condition="enemyLowLife")),
    ("Spell Critical Strike Chance Bifurcates", "roll", dict(kind="flag", stat="bifurcatedSpellCrit")),
    # Legacy of Fury's and Starlight Chalice's lines were unread (2026-12-09).
    ("nearby Enemies are Scorched", "roll", dict(kind="resistance", subject="enemy", tags=["elemental"], value=-10)),
    ("Inflict Fire, Cold and Lightning Exposure on nearby Enemies when used", "roll", dict(kind="exposure", tags=["fire"])),
    # Skitterbots', golems' and Bonechill's lines were unread (2026-12-09).
    ("Skitterbots grant 10% more Trap and Mine Damage", "level", dict(kind="more", stat="damage", tags=["trap|mine"], value=10.0)),
    ("Golems grant 8% increased Attack and Cast Speed", "level", dict(kind="increased", stat="speed", value=8.0)),
    ("Enemies Chilled by Supported Skills increase Cold Damage taken by Chill Effect", "level",
     dict(kind="increased", stat="damage", subject="enemy", tags=["cold"], condition="perChillEffect")),
    # Self-chill: The Arkhon's Tools and Winterweave (2026-12-09).
    ("Summoned Skitterbots' Auras affect you as well as Enemies", "roll", dict(kind="flag", stat="skitterbotAurasOnSelf")),
    ("The Effect of Chill on you is reversed", "roll", dict(kind="flag", stat="chillOnYouReversed")),
    # A Wickerman viscera line (3.30) was unread ("additional").
    ("You and nearby Allies deal 50 to 75 additional Cold Damage", "roll", dict(kind="added", stat="damage", tags=["cold"], value=62.5)),
    # Reading audit (2026-12-04). A chance against enemies in a state read as always on, and of several ailments only
    # the first was read; every "damage taken from mana before life" line was the whole Mind over Matter keystone (a
    # helmet's 13% while Focused included); Voll's Vision's life was minor.
    ("+20% chance to Ignite, Freeze, Shock, and Poison Cursed Enemies", "roll", dict(kind="chance", stat="ignite", condition="enemyCursed")),
    ("30% chance to Freeze Enemies which are Chilled", "roll", dict(kind="chance", stat="freeze", value=30.0, condition="enemyChilled")),
    ("25% chance to Poison on Hit against Bleeding Enemies", "roll", dict(kind="chance", stat="poison", condition="enemyBleeding")),
    ("10% chance to cause Bleeding", "roll", dict(kind="chance", stat="bleed", condition=None)),
    ("13% of Damage is taken from Mana before Life while Focused", "roll", dict(kind="flat", stat="manaBeforeLife", value=13.0, condition="focused")),
    ("1% of Damage is taken from Mana before Life per Power Charge", "roll", dict(kind="flat", stat="manaBeforeLife", condition="perPowerCharge")),
    ("40% of Damage is taken from Mana before Life", "roll", dict(kind="flat", stat="manaBeforeLife", value=40.0, condition=None)),
    ("30% of Lightning Damage is taken from Mana before Life", "roll", dict(kind="flat", stat="manaBeforeLife", tags=["lightning"])),
    ("10% increased Maximum Life if no Equipped Items are Corrupted", "roll", dict(kind="increased", stat="life", value=10.0)),
    # Uniques the generator wears whose lines were unread (2026-12-04): Midnight Bargain's reserved life, The Bringer of
    # Rain's closed body armour slot, Shaper's Touch's conversions, and keystones the tree doesn't hold.
    ("Reserves 30% of Life", "roll", dict(kind="flat", stat="lifeReservedByItem", value=30.0)),
    ("Can't use Chest armour", "roll", dict(kind="flag", stat="noBodyArmour")),
    ("+2 Accuracy Rating per 2 Intelligence", "roll", dict(kind="flat", stat="accuracy", value=2.0, condition="perAttribute:int:2")),
    ("+1 Life per 4 Dexterity", "roll", dict(kind="flat", stat="life", value=1.0, condition="perAttribute:dex:4")),
    ("Far Shot", "roll", dict(kind="more", stat="damage", tags=["projectile"])),
    ("Immortal Ambition", "roll", dict(kind="flag", stat="noEsRecharge")),
    # Downsides and plain stats PoB reads and we didn't (2026-12-04).
    ("Lose 12.1 Life per second", "roll", dict(kind="flat", stat="lifeRegenFlat", value=-12.1)),
    ("15% of Maximum Life taken as Chaos Damage per second", "roll", dict(kind="flat", stat="selfBurnLife", value=15.0)),
    ("Cannot Leech Life", "roll", dict(kind="flag", stat="noLifeLeech")),
    ("+2 Maximum Life per Level", "roll", dict(kind="flat", stat="life", value=184.0)),
    ("Your Maximum Resistances are 78%", "roll", dict(kind="flat", stat="maxResistance", value=3.0)),
    ("Spells have a 10% chance to deal Double Damage", "roll", dict(kind="more", stat="damage", tags=["spell"], value=10.0)),
    ("35% increased maximum Life and reduced Fire Resistance", "roll", dict(kind="increased", stat="life", value=35.0)),
    ("12% Global chance to Blind Enemies on hit", "roll", dict(kind="chance", stat="blind", value=12.0)),
    ("You are Shocked during Effect, causing 50% increased Damage taken", "roll", dict(kind="increased", stat="damageTaken", value=50.0, condition="flask")),
    ("Cannot gain Energy Shield", "roll", dict(kind="flag", stat="noEnergyShield")),
    ("Unaffected by Shock", "roll", dict(kind="flag", stat="shockImmune")),
    # Audit of 2026-12-04, second part. A conditional immunity held always (the flask crafting then skipped the
    # ailment's flask), and "Totems cannot be Stunned" was your own stun immunity.
    ("Cannot be Chilled while Burning", "roll", dict(kind="flag", stat="chillImmune", condition="other")),
    ("Cannot be Shocked while at maximum Power Charges", "roll", dict(kind="flag", stat="shockImmune", condition="chargeState")),
    ("You cannot be Frozen", "roll", dict(kind="flag", stat="freezeImmune", condition=None)),
    ("Totems cannot be Stunned", "roll", dict(kind="minor")),
    # "on Non-Critical Strike" read as on crit; ailments on you per Fortification as your own ailments' duration;
    # the effect of impales as a stat nothing used (effect:impales).
    ("30% chance to gain a Power Charge on Non-Critical Strike", "roll", dict(kind="chance", stat="powerCharge", condition="nonCrit")),
    ("2% reduced Duration of Ailments inflicted on you per Fortification", "roll", dict(stat="ailmentDurationOnYou", value=-2.0)),
    ("10% increased Effect of Impales you inflict with Two Handed Weapons", "roll", dict(stat="effect:impale", requires=["twoHand"])),
    ("20% increased Effect of Impales you inflict on non-Impaled Enemies", "roll", dict(stat="effect:impale", condition="enemyNotImpaled")),
    # Your own chance to wither, and to gain Elusive, were chances of nothing; their effect increases scale them.
    ("25% chance to inflict Withered for 2 seconds on Hit", "roll", dict(kind="more", stat="damage", tags=["chaos"], value=12.0, scaledBy="withered")),
    ("10% chance to gain Elusive on Critical Strike", "roll", dict(stat="damageTakenLess", condition="onCrit", scaledBy="elusive")),
    ("Each Mine applies 2% increased Damage taken to Enemies near it, up to 10%", "roll", dict(scaledBy="aurasFromMines", cap=10.0)),
    # Shaper of Storms: the shock is the engine's own now, not 15% more damage; "at least 25%" is its floor.
    ("Hits always Shock", "roll", dict(stat="ailmentChance", tags=["shock"], value=100)),
    ("Shocks from your Hits always increase Damage taken by at least 25%", "roll", dict(stat="shockEffectFloor", value=25.0)),
    # Ailment durations: of the ailment they name, without a condition for "on Enemies"; shock and chill durations
    # are their own stat, not the skill's duration.
    ("25% increased Bleeding Duration", "roll", dict(stat="ailmentDuration", tags=["bleed"], value=25.0)),
    ("15% increased Ignite Duration on Enemies", "roll", dict(stat="ailmentDuration", tags=["ignite"], condition=None)),
    ("50% increased Duration of Lightning Ailments", "roll", dict(stat="elementalAilmentDuration", value=50.0)),
    # Keystone and ascendancy rules read into names nothing used: Unbreakable's armour against chaos lost its damage
    # type, Divine Shield and Ghost Dance shared one flag, The Agnostic's share of mana was a bare flag.
    ("15% of Armour also applies to Chaos Damage taken from Hits", "roll", dict(stat="armourAppliesTo", tags=["chaos"], value=15.0)),
    ("Cannot Recover Energy Shield to above Armour", "roll", dict(kind="flag", stat="esCappedByArmour")),
    ("Cannot Recover Energy Shield to above Evasion Rating", "roll", dict(kind="flag", stat="esCappedByEvasion")),
    ("While not on Full Life, Sacrifice 20% of Mana per Second to Recover that much Life", "roll", dict(stat="manaToLifeRecovery", value=20.0)),
    # Debuffs and buffs the tree's reminder texts define: Intimidate, Tailwind, Scorch (each read as nothing).
    ("15% chance to Intimidate Enemies for 4 seconds on Hit with Attacks", "roll", dict(stat="damage", subject="enemy", tags=["attack"], value=9.26)),
    ("25% chance to Intimidate Enemies within 4 metres for 4 seconds on Melee Kill", "roll", dict(stat="damage", subject="enemy", condition="onKill")),
    ("You and nearby Allies have Tailwind", "roll", dict(stat="speed", value=8, scaledBy="tailwind")),
    # Worn uniques: Primordial Might's golem condition held half the time; Dissolution of the Flesh's and Midnight
    # Bargain's rules were unread.
    ("27% increased Damage if you Summoned a Golem in the past 8 seconds", "roll", dict(stat="damage", condition="recentGolem")),
    ("Life that would be lost by taking Damage is instead Reserved until you take no Damage to Life for 2 seconds", "roll", dict(kind="flag", stat="lifeLossReserved")),
    ("Cannot be used with Chaos Inoculation", "roll", dict(kind="flag", stat="notWithChaosInoculation")),
    # Supports: Multistrike's repeat ladder, Nightblade's Elusive and multiplier, costs and pierce were unread.
    ("Supported Skills Repeat 2 additional times", "level", dict(kind="more", stat="damage", value=22, subject="supported")),
    ("Supported Skills Repeat 3 additional times", "level", dict(kind="more", stat="damage", value=33, subject="supported")),
    ("Supported Skills grant Elusive on Critical Strike", "level", dict(stat="damageTakenLess", scaledBy="elusive")),
    ("Supported Skills Cost nothing", "level", dict(kind="more", stat="cost", value=-100)),
    ("Projectiles from Supported Skills Pierce 3 additional Targets", "level", dict(stat="pierce", value=3.0)),
    # Skill, bloodline, runegraft and flask lines unread until 2026-12-04.
    ("Projectiles deal 30% less Damage with Hits and Ailments", "level", dict(kind="more", stat="damage", value=-30.0)),
    ("Can't be Evaded", "level", dict(kind="flag", stat="neverMiss")),
    ("150% Arcane Might", "level", dict(stat="arcaneMight", value=150.0)),
    ("Attacks have 100% Arcane Might while wielding a Wand", "roll", dict(stat="arcaneMight", value=100.0, requires=["wand"])),
    ("Utility Flasks are Disabled", "roll", dict(kind="flag", stat="noUtilityFlasks")),
    ("Damageable Minions deal 30% increased Damage for each second they have been alive, up to a maximum of 150%", "roll",
     dict(kind="increased", stat="damage", value=150.0, subject="minion")),
    ("Onslaught", "roll", dict(kind="increased", stat="speed", value=20)),
    # Unique downsides that were unread, and gear text split at a comma.
    ("You cannot Regenerate or Recoup Life", "roll", dict(kind="flag", stat="noLifeRegen")),
    ("No Chance to Block", "roll", dict(kind="flag", stat="noBlock")),
    ("Non-critical strikes deal 80% less Damage", "roll", dict(stat="nonCritDamageLess", value=80.0)),
    ("Cannot inflict Shock", "roll", dict(kind="flag", stat="cannotShock")),
    ("Armour also applies to Lightning Damage taken from Hits", "roll", dict(stat="armourAppliesTo", tags=["lightning"], value=100)),
    ("(70-60)% reduced Elemental Resistances", "roll", dict(stat="ownResistance", tags=["elemental"], value=-65.0)),
    ("Lose 2% of Life per second if you have been Hit Recently", "roll", dict(stat="lifeRegen", value=-2.0, condition="recentlyHit")),
    ("16% chance to gain a Power, Frenzy or Endurance Charge on Kill", "roll", dict(kind="chance", stat="powerCharge", value=5.33, condition="onKill")),
    # Uniques many players wear (2026-12-05): Mageblood, Svalinn, Aegis Aurora, Willclash, Bottled Faith, Voidforge.
    ("Leftmost (2-4) Magic Utility Flasks constantly apply their Flask Effects to you", "roll", dict(stat="constantFlasks", value=3.0)),
    # Pasted 3.30 items (2026-12-10): Foulborn mutations, a tincture, enchantments, an Experimented base's implicit, a
    # corrupted curse on hit and Ritual's vestigial lines.
    ("Rightmost (2-4) Magic Utility Flasks constantly apply their Flask Effects to you", "roll", dict(stat="constantFlasksRightmost", value=3.0)),
    ("Your Damage with Hits is Lucky while on Low Life", "roll", dict(kind="lucky", stat="damage", value=100, condition="lowLife")),
    ("Fire Damage with Hits is Lucky if you've Blocked an Attack Recently", "roll", dict(kind="lucky", stat="damage", tags=["fire"], condition="recentBlock")),
    ("Mana is increased by 1% per 3% Overcapped Lightning Resistance", "roll", dict(kind="flag", stat="manaFromOvercappedLightning")),
    ("12% increased Action Speed", "roll", dict(kind="increased", stat="speed", value=12.0)),
    ("10% increased Accuracy", "roll", dict(kind="increased", stat="accuracy", value=10.0)),
    ("77% increased Mana Burn rate", "roll", dict(kind="minor")),
    ("Melee Weapon Damage Penetrates 26% Elemental Resistances", "roll", dict(kind="penetration", tags=["elemental", "melee"], value=26.0)),
    ("Attack Critical Strikes ignore Enemy Monster Elemental Resistances", "roll", dict(kind="penetration", tags=["elemental", "attack"], condition="onCrit")),
    ("Triggered Spells deal 45% increased Spell Damage", "roll", dict(kind="increased", stat="damage", tags=["spell", "triggered"], value=45.0)),
    ("Curse Enemies with Frostbite on Hit", "roll", dict(kind="minor")),
    ("at 50% of the value", "roll", dict(kind="flag", stat="esToLifeAtHalf")),
    ("All Sockets Linked", "roll", dict(kind="minor")),
    # Watcher's Eye mods whose core only a statement reads (2026-12-10): the aura clause is split off around it.
    ("Gain 10% of Maximum Mana as Extra Maximum Energy Shield while affected by Clarity", "roll", dict(stat="manaToEnergyShield", value=10.0, condition="affectedBy:Clarity")),
    ("Damaging Ailments you inflict deal Damage 14% Faster while affected by Malevolence", "roll", dict(stat="ailmentSpeed", value=14.0, condition="affectedBy:Malevolence")),
    ("Your Hits Intimidate Enemies for 4 seconds while you are using Pride", "roll", dict(stat="damage", subject="enemy", condition="affectedBy:Pride")),
    ("10% increased Recovery rate of Life and Energy Shield while affected by Malevolence", "roll", dict(stat="recovery", value=10.0, condition="affectedBy:Malevolence")),
    ("You have Phasing while affected by Haste", "roll", dict(kind="minor")),
    ("Chance to Block is Lucky", "roll", dict(kind="flag", stat="blockLucky")),
    ("Recover Energy Shield equal to 2% of Armour when you Block", "roll", dict(stat="energyShieldOnBlockFromArmour", value=2.0)),
    ("Gain a Power Charge every Second if you haven't lost Power Charges Recently", "roll", dict(kind="flag", stat="powerChargeGenerator")),
    ("Consecrated Ground created during Effect applies (7-10)% increased Damage taken to Enemies", "roll", dict(stat="damage", subject="enemy", value=8.5)),
    ("Your Elemental Damage can Shock", "roll", dict(kind="flag", stat="elementalDamageCanShock")),
    ("Attacks with this Weapon deal Double Damage", "roll", dict(kind="more", stat="damage", tags=["attack"], value=100)),
    # Eldritch implicits (2026-12-05), with and without the presence condition.
    ("Inflict Cold Exposure on Hit, applying -10% to Cold Resistance", "roll", dict(kind="exposure", tags=["cold"], value=-10.0)),
    ("While a Unique Enemy is in your Presence, Inflict Fire Exposure on Hit, applying -12% to Fire Resistance", "roll",
     dict(kind="exposure", tags=["fire"], value=-12.0, condition="rareOrUnique")),
    ("Herald of Ash has 20% increased Buff Effect", "roll", dict(stat="effect:aura", skill="Herald of Ash", value=20.0)),
    ("Seismic Cry has 20% increased Cooldown Recovery Rate", "roll", dict(stat="cooldown", skill="Seismic Cry", value=20.0)),
    ("Attacks Exerted by Seismic Cry deal 30% increased Damage", "roll", dict(stat="damage", condition="exertedBy:Seismic Cry")),
    ("Gain a Frenzy Charge every 7 seconds", "roll", dict(kind="chance", stat="frenzyCharge", value=14.29)),
    ("While a Pinnacle Atlas Boss is in your Presence, 8% increased Action Speed", "roll", dict(stat="speed", condition="pinnaclePresence")),
    ("+25% to Critical Strike Multiplier for Attack Damage", "roll", dict(stat="critMulti", tags=["attack"], value=25.0)),
    ("12% increased Chance to Block", "roll", dict(kind="increased", stat="blockIncreased", value=12.0)),
    ("This Weapon's Critical Strike Chance is 100%", "roll", dict(stat="baseCritAttacks", value=100.0)),
    ("Chance to Block is Unlucky", "roll", dict(kind="flag", stat="blockUnlucky")),
    # The pick review (2026-12-05): Magebane read as Iron Reflexes, Wicked Ward as never interrupted, Iron Will as a
    # fixed 15% more, Frostmage as a fixed 35% whatever mana it reserved.
    ("Dexterity provides no inherent bonus to Evasion Rating", "roll", dict(kind="flag", stat="noDexterityEvasion")),
    ("Sacrifice 10% of your Life when you Use or Trigger a Spell Skill", "roll", dict(stat="lifeSacrificedPerSpell", value=10.0)),
    ("Nearby Enemies take at least (15-19)% more Physical Damage, raising up to (30-39)% as they stay in the Aura for 4 seconds", "level",
     dict(kind="more", stat="damage", tags=["physical"], value=39.0)),
    ("Shocking Skitterbot's Aura Shocks Enemies near it", "level", dict(kind="flag", stat="shockSource")),
    ("Cursed Enemies take (30-58)% increased Damage while on Low Life", "level", dict(subject="enemy", value=58.0, condition="enemyLowLife")),
    ("3% increased Spell Damage per 100 Player Maximum Life", "roll", dict(kind="perDefence", defence="life", per=100, value=3.0)),
    ("Energy Shield Recharge is not interrupted by Damage if Recharge began Recently", "roll", dict(kind="flag", stat="rechargeKeptRecently")),
    ("Strength's Damage bonus applies to all Spell Damage as well", "roll", dict(kind="increased", stat="damage", tags=["spell"], condition="perAttribute:str:5")),
    ("Supported Skills gain Added Cold Damage equal to 24% of Reserved Maximum Mana", "level", dict(kind="more", condition="reservedMana")),
    ("Physical Damage Reduction is zero", "roll", dict(kind="flag", stat="noPhysicalReduction")),
    ("20% increased Conductivity Curse Effect", "roll", dict(stat="effect:aura", skill="Conductivity", value=20.0)),
    ("30% chance to Intimidate Enemies for 4 seconds on Hit", "roll", dict(stat="damage", subject="enemy", tags=["attack"])),
    ("You gain Onslaught for 8 seconds on Kill", "roll", dict(stat="speed", value=20, condition="recentKill")),
    ("20% increased Armour from Equipped Helmet and Gloves", "roll", dict(stat="slotDefence", tags=["armour", "helmet", "gloves"], value=20.0)),
    ("Socketed Attacks have +30% to Critical Strike Multiplier", "roll", dict(stat="critMulti", tags=["attack"], value=30.0, socketed=True)),
    ("Your Critical Strike Multiplier is 300%", "roll", dict(stat="critMultiplierFixed", value=300.0)),
    ("-(200-100) Fire Damage taken from Hits", "roll", dict(stat="flatDamageTakenFromHits", tags=["fire"], value=-150.0)),
    ("(20-30)% of Fire and Lightning Damage from Hits taken as Cold Damage during Effect", "roll", dict(stat="damageTakenAs", tags=["cold"], value=25.0)),
    ("Spells deal added Chaos Damage equal to 2% of your maximum Life", "roll", dict(kind="perDefence", defence="life", value=2.0)),
    # Stacker pieces (2026-12-03). The Ivory Tower's energy shield per reserved life read as three stacks of 30;
    # Replica Alberon's Warpath's "Cannot deal non-Chaos Damage" was unread, so its chaos per Strength had no
    # downside; Tempered by War's less cold and lightning resistance read as minor; Dark Bargain of Trarthus's
    # seventh-Ruin sacrifice was unread.
    ("+30 to maximum Energy Shield per 100 Reserved Life", "roll", dict(kind="flat", stat="esPerReservedLife", value=30.0, condition=None)),
    ("Cannot deal non-Chaos Damage", "roll", dict(kind="flag", stat="onlyChaos")),
    ("50% less Cold Resistance", "roll", dict(kind="more", stat="ownResistance", tags=["cold"], value=-50.0)),
    ("(75-65)% reduced Fire Resistance", "roll", dict(kind="increased", stat="ownResistance", tags=["fire"], value=-70.0)),
    ("Reaching seven Ruin will Sacrifice 50% of your Life to deal", "level", dict(kind="flat", stat="lifeSacrificedPerUse")),
    ("600% of Sacrificed Life as Chaos Damage", "level", dict(kind="perDefence", defence="life", plusBase=300)),
    ("Adds 1 to 80 Chaos Damage to Attacks per 80 Strength", "roll", dict(kind="added", condition="perAttribute:str:80")),
    # Warcries (2026-12-02): War Bringer doubles exerts, "for each Warcry Exerting them" counts per exerting warcry at
    # its own number, "if Exerted" is the exerted share, and Intimidating Cry's double damage is read. All were the
    # generic warcry condition or unread before.
    ("Warcries Exert twice as many Attacks", "roll", dict(kind="flag", stat="doubleExerts")),
    ("Skills deal (10-15)% more Damage for each Warcry Exerting them", "roll", dict(kind="more", condition="perExertingWarcry")),
    ("Supported Attacks deal (7-10)% more Damage for each Warcry Exerting them", "level", dict(kind="more", condition="perExertingWarcry", value=10.0)),
    ("Supported Attacks deal (10-14)% more Damage if Exerted", "level", dict(kind="more", condition="exerted")),
    ("Exerted Attacks deal Double Damage", "level", dict(kind="more", value=100.0, tags=["attack", "exerted"])),
    # Gladiator's Perseverance: "while Leeching" holds for a build with life leech (2026-12-02; it read as "other").
    ("40% increased Attack Damage while Leeching", "roll", dict(kind="increased", value=40.0, condition="leeching")),
    # A ring's shatter line on a fire build (2026-12-03): it read as "other", half the time.
    ("+28% to Critical Strike Multiplier if you've Shattered an Enemy Recently", "roll", dict(kind="flat", stat="critMulti", condition="shattered")),
    ("When you Attack, take (15-20)% of Life as Physical Damage for each Warcry Exerting the Attack", "roll",
     dict(kind="flat", stat="lifeTakenPerAttack", condition="perExertingWarcry", value=17.5)),
    # (line, range mode, expected fields)
    # Flask suffixes (2026-12-01): avoiding chill on you read as a chance to chill enemies, and one chance for three
    # ailments as ignite alone.
    ("53% chance to Avoid being Chilled during Effect", "roll", dict(kind="minor")),
    ("50% chance to Avoid being Ignited", "roll", dict(kind="minor")),
    ("32% chance to Freeze, Shock and Ignite during Effect", "roll",
     dict(kind="chance", stat="freeze", value=32.0, condition="flask")),
    # Dance with Death's downside was left unread (2026-11-25), so the generator took its lucky crits for free; it
    # needs immunity to extra crit damage (The Brass Dome) beside it.
    ("Enemies' Damage with Critical Strikes against you is Lucky", "roll", dict(kind="flag", stat="critTakenLucky")),
    ("Take no Extra Damage from Critical Strikes", "roll", dict(kind="flag", stat="noExtraCritDamage")),
    ("You take 100% reduced Extra Damage from Critical Strikes", "roll", dict(kind="flag", stat="noExtraCritDamage")),
    # Life leech lost its scope (2026-11-25), so a caster weapon's attack leech kept spell builds alive.
    ("2.2% of Physical Attack Damage Leeched as Life", "roll", dict(kind="flat", stat="leech", tags=["physical", "attack"])),
    # Hidden Potential (2026-11-25): "for each Magic Item Equipped" read as stacks; the builds wear no magic items.
    ("(20-25)% increased Damage for each Magic Item Equipped", "roll", dict(kind="minor")),
    # Precise Technique read as an unknown condition (2026-11-14), so its 40% counted at a guessed uptime whatever
    # the build's accuracy.
    ("40% more Attack Damage if Accuracy Rating is higher than Maximum Life", "roll", dict(kind="more", condition="accuracyAboveLife")),
    # Two-attribute lines read as all three (2026-11-12), which matters once attribute requirements are met by gear.
    ("+20 to Strength and Dexterity", "roll", dict(stat="strength", value=20.0)),
    # Bloodlines (2026-11-12): per-minion lines read as 3 stacks, so Umbral Army went on every attack build.
    # Since 2026-11-29 the kind is kept: the engine counts the main skill's spectres, and a zombie line must not count
    # them.
    ("15% increased Attack Damage per Raised Zombie", "roll", dict(stat="damage", condition="perOwnMinion:zombie")),
    ("6% increased Spell Damage per Summoned Skeleton", "roll", dict(stat="damage", condition="perOwnMinion:skeleton")),
    ("4% increased Attack Speed per Minion, up to a maximum of 80%", "roll", dict(stat="attackSpeed", condition="perOwnMinion")),
    # Spectre builds (2026-11-29): Umbral Army's and Bonemeld's defences were unread, Wraithlord's limit read as three
    # stacks of "+1 minion" for any minion, and Congregation as 30% more damage.
    ("10% increased Defences per Raised Spectre", "roll", dict(kind="increased", stat="defences", value=10.0, condition="perOwnMinion:spectre")),
    ("(3-4)% increased Defences per Minion from your Non-Vaal Skills", "roll", dict(stat="defences", value=3.5, condition="perOwnMinion")),
    ("+1 to maximum number of Raised Spectres per Socketed Ghastly Eye Jewel", "roll",
     dict(kind="limit", stat="minions", tags=["spectre"], condition="perSocketedGhastlyEye")),
    ("+(1-2) to maximum number of Raised Zombies, Skeletons and Spectres", "roll",
     dict(kind="limit", stat="minions", tags=["spectre", "zombie", "skeleton"], value=1.5)),
    ("(30-38)% more maximum number of Minions from Supported Skills", "level", dict(kind="more", stat="minionCount", value=38.0)),
    ("You cannot have Non-Spectre Minions", "roll", dict(kind="flag", stat="spectreMinionsOnly")),
    ("Maximum number of Raised Spectres is 1", "roll", dict(stat="spectreCap", value=1.0)),
    ("Lightning Damage of nearby allies is Lucky", "roll", dict(kind="lucky", stat="damage", tags=["lightning"], value=100)),
    # "all Resistances" named no element and reached nothing until 2026-11-29: Bonemeld's penalty, and the -10% that
    # Crown of the Tyrant and Fenumus' Shroud put on enemies.
    ("-2% to all Resistances per Minion from your Non-Vaal Skills", "roll", dict(stat="resistance", tags=["elemental", "chaos"])),
    ("Nearby Enemies have -10% to all Resistances", "roll", dict(kind="exposure", tags=["elemental", "chaos"], value=-10.0)),
    # Ruthless's own wording (GGG's ruthless.json): Plaguebringer reaches the minions too.
    ("For each corpse within 6 metres, you and nearby Allies deal 1% more Damage, up to a maximum of 10%", "roll",
     dict(kind="more", stat="damage", value=5, condition="corpse")),
    # Oath of the Maji wants gemless slots: gloves and boots are given up for it, body and helmet lines aren't counted.
    ("25% increased Maximum Life if you have Equipped Gloves with no Socketed Gems", "roll", dict(stat="life", value=25.0, condition=None)),
    ("+50% to all Elemental Resistances if you have an Equipped Helmet with no Socketed Gems", "roll", dict(kind="minor")),
    ("+2 to Level of all Lightning Skill Gems if at least 4 Foulborn Unique Items are Equipped", "roll", dict(kind="minor")),
    # Defensive self buffs: Arctic Armour's "while stationary" lingers after you move; Frost Shield's life is a pool.
    ("Buff grants (11-21)% less Physical Damage taken from Hits while stationary", "level",
     dict(kind="more", stat="damageTaken", value=-21.0, condition="stationaryLingering")),
    # The Offerings' buff read as a skill they grant ("Grants Minions ..." took the grant pattern) until 2026-11-22,
    # so no Offering did anything.
    ("Grants Minions (20-30)% increased Attack Speed", "level",
     dict(kind="increased", stat="attackSpeed", subject="minion", value=30.0)),
    ("Grants Minions +(30-39)% to Critical Strike Multiplier", "level",
     dict(kind="flat", stat="critMulti", subject="minion", value=39.0)),
    ("Frost Shield has (190-910) maximum Life per Stage", "level", dict(stat="frostShieldPool", value=3640.0)),
    # Conversion moves life into energy shield; it read like "as extra", which kept the life (Ghostwrithe doubled half
    # the pool and sat in 88% of generated builds, 2026-11-12).
    ("50% of Maximum Life Converted to Energy Shield", "roll", dict(stat="lifeConvertedToEnergyShield", value=50.0)),
    ("Gain 20% of Maximum Life as Extra Maximum Energy Shield", "roll", dict(stat="lifeToEnergyShield", value=20.0)),
    # Damage from defences (Righteous Fire, Ephemeral Edge, Dreamfeather): Dreamfeather read as 3 stacks.
    ("1% increased Attack Damage per 450 Evasion Rating", "roll", dict(kind="perDefence", defence="evasion", per=450)),
    ("Deals 70% of your Maximum Life as Base Fire Damage per second", "level", dict(kind="perDefence", defence="life", value=70.0)),
    ("You Burn for 90% of your Maximum Life per second as Fire Damage", "level", dict(stat="selfBurnLife", value=90.0)),
    ("Attacks with this Weapon have Added Maximum Lightning Damage equal to (10-15)% of Player's Maximum Energy Shield", "roll",
     dict(kind="perDefence", defence="energyShield", value=6.25)),
    ("Armour is increased by Overcapped Fire Resistance", "roll", dict(kind="flag", stat="armourFromOvercappedFire")),
    # Endurance Charges are counted, not assumed at 3; Undeniable's accuracy line read as 3 stacks (3%).
    ("1% additional Physical Damage Reduction per Endurance Charge", "roll", dict(stat="physicalReduction", condition="perEnduranceCharge")),
    ("1% increased Attack Speed per 150 Accuracy Rating", "roll", dict(stat="attackSpeed", value=15)),
    ("Enemies you or your Totems Kill have 10% chance to Explode, dealing 250% of their maximum Life as Fire Damage", "roll",
     dict(kind="flag", stat="explodeOnKill")),
    # Impale lines were always on, so a Champion with no chance to impale got them in full (2026-11-12). Impale is
    # modelled now: the extra hits and Impales feed it, and "when you impale" lines hold as often as the build does.
    ("Impales you inflict last 1 additional Hit", "roll", dict(kind="flat", stat="impaleHits", value=1.0)),
    ("Inflict 5 additional Impales on Enemies you Impale", "roll", dict(kind="flat", stat="impaleExtra", value=5.0)),
    # Petrified is a cost, no damage reduction: no acting while it lasts, unless action speed can't drop below base
    # (poewiki, a player's paste, 2026-12-01).
    ("Petrified during Effect", "roll", dict(kind="more", stat="damage", value=-100.0, condition="actionSpeedLost")),
    # Frenzy and Power Charges are counted like Endurance Charges, not assumed 3; Masterful Form ties the maximums
    # (a player's report, 2026-12-02).
    ("4% increased Damage per Frenzy Charge", "roll", dict(stat="damage", condition="perFrenzyCharge")),
    ("Your Maximum Endurance Charges is equal to your Maximum Frenzy Charges", "roll", dict(kind="flag", stat="enduranceMaxEqualsFrenzy")),
    ("Gain a Frenzy Charge on Critical Strike", "roll", dict(kind="chance", stat="frenzyCharge", value=100.0, condition="onCrit")),
    ("Action Speed cannot be modified to below Base Value", "roll", dict(kind="flag", stat="actionSpeedFloor")),
    # Unlight Silhouette's lines were unread, so a Cyclone Slayer took it for the Life passive before it, its life cost
    # uncounted and its added chaos nothing under Brutality (a player's report, 2026-12-02).
    ("Skills gain a Base Life Cost equal to 100% of Base Mana Cost", "roll", dict(kind="flat", stat="lifeCostOfManaCost", value=100.0)),
    ("Skills gain Added Chaos Damage equal to 25% of Life Cost, if Life Cost is not higher than the maximum you could spend", "roll",
     dict(kind="minor")),
    # Versatile Combatant read as "per stack", free spell block without overcapped attack block (2026-12-01).
    ("+2% Chance to Block Spell Damage for each 1% Overcapped Chance to Block Attack Damage", "roll",
     dict(kind="flat", stat="spellBlockPerOvercappedBlock", value=2.0)),
    # Careful Counterattack's condition read as "other" (half the time) for builds without a retaliation skill (2026-12-01).
    ("10% chance to Block Attack Damage if you've used a Retaliation Skill Recently", "roll",
     dict(stat="block", condition="retaliationUsed")),
    # Glancing Blows was a flat +6% / +4% block with its 65% left unread, so the keystone had no downside (2026-12-01).
    ("Chance to Block Attack Damage is doubled", "roll", dict(kind="flag", stat="blockDoubled")),
    ("Chance to Block Spell Damage is doubled", "roll", dict(kind="flag", stat="spellBlockDoubled")),
    ("You take 65% of Damage from Blocked Hits", "roll", dict(kind="flat", stat="blockedHitTaken", value=65.0)),
    # The Impaler's lockout was left unread, so the keystone had no downside (2026-12-01).
    ("For 5 seconds after you Impale Enemies, they cannot be Impaled again, and Impales cannot be Called from them", "roll",
     dict(kind="flat", stat="impaleLockout", value=5.0)),
    ("15% increased Impale Effect", "roll", dict(kind="increased", stat="effect:impale", value=15.0)),
    ("If you've Impaled an Enemy Recently, you\nand nearby Allies have +1000 to Armour", "roll",
     dict(stat="armour", value=1000.0, condition="impale")),
    ("You and nearby Allies deal 6 to 12 added Physical Damage for\neach Impale on Enemy", "roll",
     dict(kind="added", stat="damage", value=45, condition="impale")),
    # "per Fortification above 20" read as 3 stacks, so every Champion got 9% more armour and attack speed.
    ("3% more Armour and Evasion Rating per Fortification above 20", "roll", dict(stat="armour", condition="fortificationAbove20")),
    ("3% increased Attack Speed per Fortification above 20", "roll", dict(stat="attackSpeed", condition="fortificationAbove20")),
    # Rage wasn't modelled: these lines were unread or a flat guess. Now they are Rage sources and riders the engine
    # scales by Rage.
    ("Every Rage also grants 1% increased Attack Speed", "roll", dict(kind="flag", stat="rageGrantsAttackSpeed")),
    ("Gain 1 Rage on Attack Hit", "roll", dict(kind="flag", stat="rageSource", tags=["attack"])),
    ("Gain 3 Rage on Melee Weapon Hit", "roll", dict(kind="flag", stat="rageSource", tags=["melee"])),
    ("Gain 1 Rage on Hit with Axes", "roll", dict(kind="flag", stat="rageSource", tags=["axe"])),
    # Conditions found missing by scripts/check_against_pob.py (2026-11-12). Special shapes and hand-written statements
    # matched the start of a line and dropped the condition after it, so these all read as always on.
    ("+10% to Damage over Time Multiplier if you've Killed Recently", "roll", dict(stat="dotMulti", condition="recentKill")),
    ("+18% to Cold Damage over Time Multiplier per Power Charge", "roll", dict(stat="dotMulti", tags=["cold"], condition="perPowerCharge")),
    ("+12% to Damage over Time Multiplier for Poison you inflict on Bleeding Enemies", "roll",
     dict(stat="dotMulti", tags=["poison"], condition="enemyBleeding")),
    ("+3 to Minimum Endurance Charges while on Low Life", "roll", dict(stat="minimumEnduranceCharges", condition="lowLife")),
    ("Prevent +15% of Suppressed Spell Damage while on Full Energy Shield", "roll", dict(stat="suppressPrevent", condition="fullEnergyShield")),
    # ...but a "per" that belongs to the stat stays: life per enemy hit is not a stacking condition.
    ("Grants 10 Life per Enemy Hit", "roll", dict(stat="onHitRecovery", value=10, condition=None)),
    # "while affected by Hatred" holds when the build runs Hatred (the engine checks); it read as "other" or not at all.
    ("+1.5% to Critical Strike Chance while affected by Hatred", "roll", dict(stat="baseCrit", condition="affectedBy:Hatred")),
    ("+20% to Damage over Time Multiplier while affected by Malevolence", "roll", dict(stat="dotMulti", condition="affectedBy:Malevolence")),
    ("20% increased Damage while affected by a Guard Skill", "roll", dict(stat="damage", condition="guard")),
    ("+15% Chance to Block Attack Damage from Cursed Enemies", "roll", dict(stat="block", condition="enemyCursed")),
    # A unique flask's lines hold during its effect; they were read as a made-up stat "effect:attackSpeedDuring".
    ("10% increased Attack Speed during Effect", "roll", dict(kind="increased", stat="attackSpeed", condition="flask")),
    ("10% increased Attack and Cast Speed during any Flask Effect", "roll", dict(kind="increased", condition="flask")),
    # A burst of regeneration every 4 seconds averages a quarter of it a second; it was a flat 8% a second.
    ("Every 4 seconds, Regenerate 10% of Life over one second", "roll", dict(stat="lifeRegen", value=2.5)),
    # Burning damage was read as ignite only, so burning skills didn't get it; it is fire damage over time.
    ("11% increased Burning Damage", "roll", dict(kind="increased", stat="damage", tags=["fire", "dot"], value=11)),
    ("Supported Skills deal 20% more Burning Damage", "roll", dict(kind="more", stat="damage", tags=["fire", "dot"])),
    # Item rarity and quantity were all read as minor; the build planner's rarity stage weighs the plain lines.
    ("(10-15)% increased Rarity of Items found", "roll", dict(kind="increased", stat="itemRarity", value=12.5)),
    # poewiki's newer wording (Gold Flask, 2026-11) went unread, so the rebuilt data lost the flask's rarity.
    ("+30% to Item Rarity", "roll", dict(kind="increased", stat="itemRarity", value=30.0)),
    ("10% reduced Quantity of Items found", "roll", dict(kind="increased", stat="itemQuantity", value=-10)),
    # The newer wording without a sign (a range starting below zero, Ventor's Gamble) went unread.
    ("(-40-40)% to Item Rarity", "roll", dict(kind="increased", stat="itemRarity", value=0.0)),
    # A flask's rarity in either wording holds during its effect; the older wording was minor.
    ("+20% to Item Rarity during Effect", "roll", dict(kind="increased", stat="itemRarity", condition="flask")),
    ("20% increased Rarity of Items found during Effect", "roll",
     dict(kind="increased", stat="itemRarity", value=20, condition="flask")),
    # Conditional rarity in the newer wording went unread; like the older wording it is minor.
    ("+20% to Item Rarity when on Low Life", "roll", dict(kind="minor")),
    ("+2% to Item Rarity per Mana Burn, up to a maximum of 100%", "roll", dict(kind="minor")),
    ("Socketed Gems are Supported by Level 10 Item Rarity", "roll", dict(stat="Item Rarity")),
    # Lines naming an effect the wiki didn't describe, read with poedb's values (2026-11-30).
    ("You have Lesser Brutal Shrine Buff", "roll", dict(kind="increased", stat="damage", value=20)),
    ("You have Lesser Massive Shrine Buff", "roll", dict(kind="increased", stat="life", value=20)),
    ("You have Impenetrable Shrine Buff while affected by no Flasks", "roll",
     dict(kind="increased", stat="armour", value=100, condition="noFlask")),
    # Screams of the Desiccated's random shrine lines (poedb's shrine values, 2026-12-09). Resonating is poedb's
    # Charged Shrine: +1 to each maximum charge. Echoing has no reading yet and stays unread.
    ("You have Resonating Shrine Buff while affected by no Flasks", "roll",
     dict(kind="limit", stat="powerCharges", value=1, condition="noFlask")),
    ("You have Replenishing Shrine Buff while affected by no Flasks", "roll",
     dict(kind="increased", stat="manaRegen", value=200, condition="noFlask")),
    ("You have Echoing Shrine Buff while affected by no Flasks", "roll", dict(kind="unknown")),
    # Kalandra's Touch copies the other ring (public/buildgen.js, reflectedRingPieceOf).
    ("Reflects opposite Ring", "roll", dict(kind="flag", stat="reflectsOtherRing")),
    ("Enemies Cursed by you have Malediction if 33% of Curse Duration expired", "roll",
     dict(kind="flat", stat="damageTakenLess", value=6.7, condition="enemyCursed")),
    ("Profane Ground you create inflicts Malediction on Enemies", "roll",
     dict(kind="flat", stat="damageTakenLess", value=10, condition="ownConsecratedGround")),
    ("Drop Brine Ground while moving, lasting 4 seconds", "roll",
     dict(kind="extra", stat="damage", tags=["cold"], value=10, condition="movingLingering")),
    ("Inflict Barnacles on Enemies within 5 metres every second", "roll", dict(kind="minor")),
    # Time of Need was regeneration that the Recovery Mastery multiplied past the character's life a second.
    ("Every 4 seconds, Regenerate 100% of Life over one second", "roll",
     dict(kind="flat", stat="lifeRegenFixed", value=15)),
    # Elemental Focus kept its more damage while its "no elemental ailments" line was unread, so builds counted their
    # own shocks and ignites beside it.
    ("Supported Skills cannot inflict Elemental Ailments", "roll", dict(kind="flag", stat="noElementalAilmentsFromSkill")),
    ("Shocks nearby Enemies during Effect, causing 10% increased Damage taken", "roll", dict(kind="flag", stat="shockSource")),
    ("Nearby Enemies are Chilled", "roll", dict(kind="flag", stat="chillSource")),
    # Runegraft of Treachery's aura line, which the engine turns into what the enemy gains from your auras.
    ("Auras from your Skills which affect Allies also affect Enemies", "roll", dict(kind="flag", stat="aurasAffectEnemies")),
    # Runegrafts: the Fortress's attribute loss, the Sinistral's off-hand speed, Restitching's recoup.
    ("10% reduced Attributes", "roll", dict(kind="increased", stat="attributes", value=-10)),
    ("10% more Attack speed with Offhand", "roll", dict(kind="more", stat="attackSpeed", value=5, condition="dualWield")),
    ("40% of Damage taken from Critical Strikes Recouped as Life", "roll", dict(kind="flat", stat="recoup", value=5)),
    # Cinderswallow Urn's lines hold only against enemies you ignite.
    ("Enemies Ignited by you during Effect take 10% increased Damage", "roll",
     dict(kind="increased", stat="damage", value=10, subject="enemy", condition="enemyIgnited")),
    # Doppelgänger Guise's Sane regeneration was unread.
    ("Regenerate 10% Life over one second when Hit", "roll", dict(kind="flat", stat="lifeRegenFixed", value=4)),
    ("Enemies Blinded by you have Malediction", "roll",
     dict(kind="flat", stat="damageTakenLess", value=10, condition="enemyBlinded")),
    # A line about items dropped by some enemies has a scope we don't model: it stays minor, not global rarity.
    ("30% increased Rarity of Items Dropped by Enemies killed with a Critical Strike", "roll", dict(kind="minor")),
    ("Supported Skills deal (25-39)% more Spell Damage", "level",
     dict(kind="more", stat="damage", tags=["spell"], value=39, subject="supported")),
    ("Supported Skills have (40-54)% more Cast Speed", "level", dict(kind="more", stat="castSpeed", value=54)),
    ("+1 to Level of all Spell Skill Gems", "roll", dict(kind="level", stat="gemLevel", tags=["spell"], value=1)),
    ("Minions deal 25% increased Damage", "roll", dict(kind="increased", stat="damage", subject="minion", value=25)),
    ("20% more Critical Strike Chance while wielding a Dagger", "roll",
     dict(kind="more", stat="critChance", requires=["dagger"], value=20)),
    ("8% increased Damage per Endurance Charge", "roll", dict(kind="increased", stat="damage", condition="perEnduranceCharge")),
    ("Nearby Enemies have -20% to Cold Resistance", "roll",
     dict(kind="exposure", stat="resistance", tags=["cold"], value=-20, subject="enemy")),
    ("Attack Damage Penetrates 8% of Enemy Elemental Resistances", "roll",
     dict(kind="penetration", tags=["elemental", "attack"], value=8)),
    ("Supported Skills have (1-19) to (8-358) added Lightning Damage", "level",
     dict(kind="added", stat="damage", tags=["lightning"], value=188.5)),
    ("Arcane Surge also grants 20% more Spell Damage to you", "roll",
     dict(kind="more", stat="damage", tags=["spell"], condition="arcaneSurge")),
    ("Supported Skills deal (58-52)% less Damage", "level", dict(kind="more", stat="damage", value=-52)),
    ("10% increased Damage taken", "roll", dict(kind="increased", stat="damageTaken", value=10)),
    ("+60% to Chaos Resistance", "roll", dict(kind="resistance", tags=["chaos"], value=60)),
    ("4% less Damage taken per Gale Force", "roll", dict(kind="more", stat="damageTaken", condition="perStack")),
    ("Axe Attacks deal 12% increased Damage with Hits and Ailments", "roll",
     dict(kind="increased", stat="damage", tags=["axe", "attack"])),
    ("+15% to Damage over Time Multiplier for Poison", "roll", dict(kind="flat", stat="dotMulti", tags=["poison"])),
    ("If you've Cast a Spell Recently, you and nearby Allies have +10% Chance to Block Spell Damage", "roll",
     dict(kind="flat", stat="spellBlock", condition="recentSpell")),
    ("Socketed Gems are Supported by Level 20 Trap", "roll", dict(kind="socketedSupport", stat="Trap", value=20)),
    # The Squire: read as a flag the link counting uses (it was an unread line until 2026-12-06).
    ("Socketed Support Gems can also Support Skills from your Main Hand", "roll",
     dict(kind="flag", stat="socketedSupportsMainHand")),
    ("Socketed Gems are Supported by Level 30 MMelee Physical Damage Support", "roll",
     dict(kind="socketedSupport", stat="Melee Physical Damage", value=30)),
    ("Socketed Gems are Supported by Level 30 xBlind Support", "roll", dict(kind="socketedSupport", stat="Blind", value=30)),
    ("Socketed Gems are supported by Level 18 Faster Projectiles", "roll",
     dict(kind="socketedSupport", stat="Faster Projectiles", value=18)),
    ("Hits always Ignite", "roll", dict(kind="flat", stat="ailmentChance", tags=["ignite"], value=100)),
    ("Your Critical Strike Chance is Lucky", "roll", dict(kind="lucky", stat="critChance", value=100)),
    ("Exposure you inflict applies an extra -25% to the affected Resistance", "roll",
     dict(kind="exposure", value=-25, subject="enemy")),
    ("Cannot deal non-Cold Damage", "roll", dict(kind="flag", stat="pureElement")),
    ("Life Recovery other than Flasks cannot Recover Life to above Low Life", "roll", dict(kind="flag", stat="lifeCappedAtLowLife")),
    ("When taking Damage from Hits, 40% of Life loss below half Life is Prevented, then (100-81)% of Life loss prevented this way is lost over 4 seconds",
     "level", dict(kind="flag", stat="lowerHalfLifeProtected")),
    ("Supported Skills gain Added Lightning Damage equal to (8-14)% of Unreserved Maximum Mana", "level",
     dict(kind="more", stat="damage", subject="supported", condition="unreservedMana")),
    ("Supported Skills have +(70-98)% Damage over Time Multiplier for Ailments from Critical Strikes", "level",
     dict(kind="flat", stat="dotMulti", value=98, condition="onCrit")),
    ("-(20-10)% to all Elemental Resistances", "roll", dict(kind="resistance", value=-15)),
    ("Grants Level 20 Summon Raging Spirit Skill", "roll", dict(kind="grants", stat="Summon Raging Spirit", value=20)),
    # Unholy Might was read as its pre-3.24 self (30% of physical as extra chaos); it converts physical to chaos and
    # withers (2026-11-22).
    ("Minions have Unholy Might", "roll", dict(kind="conversion", tags=["chaos"], value=100, subject="minion", condition=None)),
    # Command of the Pit was unread: each minion rolls the buff on its own spell hits.
    ("With a Ghastly Eye Jewel Socketed, Minions have 25% chance to gain Unholy Might on Hit with Spells", "roll",
     dict(kind="conversion", tags=["chaos", "spell"], subject="minion", value=85.0)),
    # Chaotic Might is its own buff (30% of physical as extra chaos), not Unholy Might: both were unread.
    ("10% chance to gain Chaotic Might for 10 seconds on Kill", "roll",
     dict(kind="extra", tags=["chaos"], value=26.4, condition="recentKill")),
    ("Gain Unholy Might for 4 seconds on Critical Strike", "roll", dict(kind="conversion", tags=["chaos"], subject="self")),
    # Ghastly Gaze of the Lich needs 3 Ghastly Eye jewels socketed; its penetration was read as always on.
    ("Unholy Might you grant also causes target's Damage to Penetrate 10% Chaos Resistance", "roll", dict(kind="minor")),
    # 3.30.0.4's tree export marks game terms as links and gives exact ranges; these went unread (2026-11-22).
    ("15% reduced Damage taken from [Blind|Blinded] Enemies", "roll", dict(kind="flat", stat="damageTakenLess")),
    ("Triggers Level 20 [SummonTriggerbots::20|Summon Triggerbots] when Allocated", "roll", dict(kind="flag", stat="ascendancyGrant")),
    ("With at least one corpse within 6 metres, you and Allies within 6 metres deal 10% more Damage", "roll",
     dict(kind="more", stat="damage", value=10.0, condition="corpse")),
    ("When your Traps Trigger, your Traps within 2 metres also Trigger", "roll", dict(kind="more", tags=["trap"])),
    ("50% less Flask Life Recovery rate", "roll", dict(kind="more", stat="flaskRecovery", value=-50.0)),
    # 60% to wither at 10 minion hits a second holds 12 debuffs: 72% more chaos damage.
    ("Minions have 60% chance to inflict Withered on Hit", "roll", dict(kind="more", tags=["chaos"], value=72.0, subject="minion")),
    ("+(50-70) to maximum Life", "roll", dict(kind="flat", stat="life", value=60)),
    ("(10-15)% increased maximum Life", "roll", dict(kind="increased", stat="life", value=12.5)),
    ("+(30-40)% to Global Critical Strike Multiplier", "roll", dict(kind="flat", stat="critMulti", value=35)),
    ("Adds (10-15) to (25-30) Cold Damage to Attacks", "roll", dict(kind="added", tags=["cold", "attack"])),
    ("20% of Physical Damage Converted to Fire Damage", "roll",
     dict(kind="conversion", tags=["fire"], **{"from": ["physical"]}, value=20)),
    ("Gain 10% of Physical Damage as Extra Chaos Damage", "roll",
     dict(kind="extra", tags=["chaos"], **{"from": ["physical"]})),
    ("+1 to Maximum Power Charges", "roll", dict(kind="limit", stat="powerCharges", value=1)),
    ("+1 to maximum number of Summoned Totems", "roll", dict(kind="limit", stat="totems", value=1)),
    # Proxies (2026-12-01): totems are counted, not minions; Multiple Totems' second totem is per placement.
    ("+500 Armour per Summoned Totem", "roll", dict(kind="flat", stat="armour", condition="perTotem")),
    ("Each Totem applies 1% increased Damage taken to Enemies within 3 metres", "roll",
     dict(kind="increased", stat="damage", subject="enemy", value=1, condition="perTotem")),
    # "near it" (an item's wording) went unread beside the tree's "within 3 metres".
    ("Each Totem applies 1% increased Damage taken to Enemies near it", "roll",
     dict(kind="increased", stat="damage", subject="enemy", value=1, condition="perTotem")),
    ("You cannot have more than 2 Summoned Totems of the same type", "roll", dict(kind="limit", stat="totemCap", value=2)),
    ("Supported Skills Summon two Totems instead of one", "roll", dict(kind="flag", stat="extraTotem")),
    # Mines are counted by the engine: per throw, the limit, and the lines counted per mine (with their maximum).
    ("Supported Skills throw up to 4 additional Mines", "roll", dict(kind="flat", stat="additionalMines", value=4)),
    ("Supported Skills can have up to 3 additional Remote Mines placed at a time", "roll",
     dict(kind="limit", stat="mines", value=3)),
    ("+1 to maximum number of Remote Mines", "roll", dict(kind="limit", stat="mines", value=1)),
    ("Supported Skills deal 5% more Damage for each prior Mine in Detonation Sequence", "roll",
     dict(kind="more", stat="damage", value=5, condition="perPriorMine")),
    ("Each Mine from Supported Skills applies 2% chance to deal Double Damage to Hits against Enemies near it, up to a "
     "maximum of 100%", "roll", dict(kind="more", stat="damage", value=2, condition="perMine", cap=100)),
    ("Each Mine applies 3% increased Damage Taken to Enemies near it, up to a maximum of 150%", "roll",
     dict(kind="increased", stat="damage", subject="enemy", value=3, condition="perMine", cap=150)),
    # "Trap and Mine" was read as both, so Trap and Mine Damage Support's 49% more reached neither.
    ("Supported Skills deal 49% more Trap and Mine Damage", "roll", dict(kind="more", stat="damage", tags=["trap|mine"])),
    ("10% increased Trap and Mine Throwing Speed", "roll", dict(kind="increased", stat="speed", tags=["trap|mine"])),
    # Traps are counted like mines: per throw, the limit, and a cooldown skill's stored uses.
    ("Supported Skills throw up to 2 additional Traps", "level", dict(kind="flat", stat="additionalTraps", value=2)),
    ("Supported Skills can have up to 3 additional Traps placed at a time", "level", dict(kind="limit", stat="traps", value=3)),
    ("Skills which throw Traps have +1 Cooldown Use", "roll", dict(kind="limit", stat="cooldownUses", value=1)),
    ("Supported Skills have (50-107)% increased Cooldown Recovery Rate for throwing Traps", "level",
     dict(kind="increased", stat="cooldown", tags=["trap"], value=107)),
    ("Enemies take 25% increased Damage from Trap or Mine Hits", "level",
     dict(kind="increased", stat="damage", subject="enemy", tags=["trap|mine"], value=25)),
    # Mirage Archer: a clone the engine counts, with its own penalties; Occupying Force's archers aren't minions.
    ("Mirage Archer deals (40-31)% less Damage with Supported Skills", "level",
     dict(kind="more", stat="damage", value=-31, subject="mirageArcher")),
    ("Mirage Archer uses Supported Skill with 60% less Attack Speed", "level",
     dict(kind="more", stat="attackSpeed", value=-60, subject="mirageArcher")),
    ("+2 to maximum number of Summoned Mirage Archers", "roll", dict(kind="limit", stat="mirageArchers", value=2)),
    ("25% increased Light Radius", "roll", dict(kind="minor")),
    ("Has 1 Socket", "roll", dict(kind="minor")),

    # ---------- lines once misread ----------
    # Flat regeneration was taken for a percentage of life (Immortal Flesh looked enormous).
    ("Regenerate (250-300) Life per second", "roll", dict(kind="flat", stat="lifeRegenFlat")),
    ("Regenerate 2% of Life per second", "roll", dict(kind="flat", stat="lifeRegen", value=2)),
    # "+5 to Level of all Cyclone Gems" read as all gems.
    ("+5 to Level of all Cyclone Gems", "roll", dict(kind="level", skill="Cyclone")),
    # "while you have no Frenzy Charges" was multiplied as if per charge.
    ("(60-80)% increased Damage while you have no Frenzy Charges", "roll",
     dict(kind="increased", stat="damage", condition="chargeState")),
    # A plural ("Ignites") dropped the scope, so the line sped up every build.
    ("Ignites you inflict deal Damage (35-45)% faster", "roll", dict(kind="more", stat="ailmentSpeed", tags=["ignite"])),
    # Volatility's "more Maximum" damage read as plain more damage.
    ("Supported Skills deal (30-58)% more Maximum Attack Damage", "level", dict(kind="more", value=10)),
    # Pragmatism's per-gem penalty was ignored.
    ("-2 to level of Socketed Skill Gems per Socketed Gem", "roll", dict(kind="level", value=-12)),
    # Momentum's attack speed only lasts while standing still.
    ("Supported Skills have (15-20)% increased Attack Speed per Momentum", "level",
     dict(kind="increased", stat="attackSpeed", condition="stationary")),
    # Mana regeneration read as life regeneration (Mastermind of Discord).
    ("Regenerate 1% of Mana per second if you've inflicted Exposure Recently", "roll", dict(kind="minor")),
    # The condition after "Damage Reduction" was dropped, so Veteran's Awareness looked always on.
    ("20% additional Physical Damage Reduction while affected by a Non-Vaal Guard Skill", "roll",
     dict(kind="flat", stat="physicalReduction", value=20, condition="guard")),
    # "Blocked Spell Damage Recently" read as an ordinary 50% condition on 100% block.
    ("+100% Chance to Block Attack Damage if you have Blocked Spell Damage Recently", "roll",
     dict(kind="flat", stat="block", condition="recentBlock")),
    # Mace Mastery: the double damage statement swallowed "with Attacks if Attack Time is longer than 1 second" and
    # gave every build, spells too, 12% more damage. Since 2026-11-23 it is 12% more attack damage under its condition
    # (it was a chance nothing read).
    ("12% chance to deal Double Damage with Attacks if Attack Time is longer than 1 second", "roll",
     dict(kind="more", stat="damage", tags=["attack"], condition="other")),
    # Staff Mastery: "haven't dealt a Critical Strike Recently" was read as "have", the opposite.
    ("+60% to Critical Strike Multiplier if you haven't dealt a Critical Strike Recently", "roll",
     dict(kind="flat", stat="critMulti", value=60, condition="noRecentCrit")),
    ("35% less Damage taken if you have not been Hit Recently", "roll",
     dict(kind="more", stat="damageTaken", condition="notRecentlyHit")),
    # Leech Mastery: the recoup's condition was dropped, so it looked always on.
    ("25% of Damage taken Recouped as Life if Leech was removed by Filling Unreserved Life Recently", "roll",
     dict(kind="flat", stat="recoup", condition="other")),
    # Life Mastery: counted as a 50% condition, though the planner never counts masteries.
    ("10% more Maximum Life if you have at least 6 Life Masteries allocated", "roll",
     dict(kind="more", stat="life", condition="masteryCount")),
    ("25% more Damage with Hits against Enemies that cannot have Life Leeched from them", "roll",
     dict(kind="more", stat="damage", condition="unleechable")),
    # Augury of Penitence: "Nearby Enemies deal 8% less Elemental Damage" lost its verb and cut the build's own
    # damage by 8%. Less damage dealt by enemies is less damage taken.
    ("Nearby Enemies deal 8% less Elemental Damage", "roll",
     dict(kind="more", stat="damageTaken", value=-8, subject="self")),
    ("Nearby Enemies take 16% increased Elemental Damage", "roll",
     dict(kind="increased", stat="damage", value=16, subject="enemy")),
    # Auras, heralds and curses word their stats from the outside; all of these were unread.
    ("You and nearby allies gain (30-39)% of Physical Damage as Extra Cold Damage", "level",
     dict(kind="extra", stat="damage", tags=["cold"], value=39, subject="self")),
    ("You and nearby allies deal (16-109) to (23-155) additional Fire Damage with Attacks", "level",
     dict(kind="added", stat="damage", tags=["attack", "fire"], subject="self")),
    ("You and nearby allies gain (90-1026) additional Armour", "level", dict(kind="flat", stat="armour", value=1026)),
    ("You and nearby allies gain (0-4)% additional maximum Cold Resistance", "level",
     dict(kind="flat", stat="maxResistance", tags=["cold"], value=4)),
    ("Buff grants (4-38) to (5-56) Added Spell Cold Damage", "level",
     dict(kind="added", stat="damage", tags=["spell", "cold"], subject="self")),
    ("Banner grants +4% Chance to Block Attack Damage to You and Allies", "roll", dict(kind="flat", stat="block", value=4)),
    # A curse's resistance cut is not exposure (exposure doesn't stack with other exposure).
    ("Cursed enemies have -(17-36)% to Fire Resistance", "level",
     dict(kind="resistance", stat="resistance", tags=["fire"], value=-36, subject="enemy")),
    ("Hits against Cursed Enemies have +(30-49)% to Critical Strike Multiplier", "level",
     dict(kind="flat", stat="critMulti", value=49, subject="self")),
    # Enfeeble: the build is measured against a boss, so only the rare-or-unique half counts.
    ("Cursed Rare or Unique enemies deal (9-18)% less Damage", "level",
     dict(kind="more", stat="damageTaken", value=-18, subject="self")),
    ("Cursed Normal or Magic enemies deal (15-29)% less Damage", "level", dict(kind="minor")),
    # Slayer's Endless Hunger: overkill leech was read as 20% of all damage leeched, the largest leech in the game;
    # it only recovers on a kill. Mana leech was counted as life leech.
    ("20% of Overkill Damage is Leeched as Life", "roll", dict(kind="minor")),
    # Mana costs (2026-11-13): mana leech, mana on hit or kill and cost efficiency pay for the main skill, so the
    # generator can reserve nearly all mana. Mana leech keeps its scope (a spell doesn't leech from attack lines),
    # and mana gained on hit or kill was read as life recovery.
    ("0.4% of Attack Damage Leeched as Mana", "roll", dict(kind="flat", stat="manaLeech", tags=["attack"], value=0.4)),
    ("0.5% of Physical Attack Damage Leeched as Mana", "roll", dict(stat="manaLeech", tags=["physical", "attack"])),
    ("Supported Attacks have (2-3.9)% of Damage Leeched as Mana", "level", dict(stat="manaLeech", tags=["attack"], subject="supported")),
    ("Gain 2 Mana per Enemy Hit with Attacks", "roll", dict(kind="flat", stat="manaOnHit", tags=["attack"], value=2.0)),
    ("Gain 15 Mana per Enemy Killed", "roll", dict(kind="flat", stat="manaOnKill", value=15.0)),
    ("Recover 2% of Mana on Kill", "roll", dict(kind="flat", stat="manaOnKillPercent", value=2.0)),
    ("Recover 1% of Mana when you Kill a Cursed Enemy", "roll", dict(stat="manaOnKillPercent")),
    ("15% increased Cost Efficiency of Attacks", "roll", dict(kind="increased", stat="costEfficiency", tags=["attack"], value=15.0)),
    ("10% increased Mana Cost Efficiency of Spells", "roll", dict(kind="increased", stat="costEfficiency", tags=["spell"], value=10.0)),
    ("6% increased Mana Cost Efficiency", "roll", dict(kind="increased", stat="costEfficiency", tags=[], value=6.0)),
    ("(3-5)% reduced Mana Cost of Skills", "roll", dict(kind="increased", stat="cost", value=-4.0)),
    ("Gain 10 Life per Enemy Hit with Attacks", "roll", dict(stat="onHitRecovery", value=10.0)),
    ("Supported Skills gain Base Mana Cost equal to 5% of Unreserved Maximum Mana", "level",
     dict(kind="flat", stat="costPerUnreservedMana", value=5.0, subject="supported")),
    ("0.5% of Physical Attack Damage Leeched as Life", "roll", dict(kind="flat", stat="leech", value=0.5)),
    # Timeclasp: mana recoup was counted as life recoup.
    ("(6-12)% of Damage taken Recouped as Mana", "roll", dict(kind="minor")),
    ("(6-12)% of Damage taken Recouped as Life", "roll", dict(kind="flat", stat="recoup", value=9)),
    # Flask and recharge lines were one "flask" / "esRecharge" stat whatever they changed.
    ("25% increased Flask Effect Duration", "roll", dict(kind="increased", stat="flaskDuration", value=25)),
    ("20% increased Life Recovery from Flasks", "roll", dict(kind="increased", stat="flaskRecovery", value=20)),
    ("Magic Utility Flasks applied to you have 30% increased Effect", "roll", dict(kind="increased", stat="flaskEffect", value=30)),
    ("Flasks gain 3 Charges every 3 seconds", "roll", dict(kind="flat", stat="flaskChargesPerSecond", value=1)),
    ("30% faster start of Energy Shield Recharge", "roll", dict(kind="increased", stat="esRechargeStart", value=30)),
    ("40% increased Energy Shield Recharge Rate", "roll", dict(kind="increased", stat="esRecharge", value=40)),
    # 3.30 words "nearby" as an exact range; these are our guesses at its shape, read like the "nearby" lines.
    ("Enemies within 4 metres have -20% to Cold Resistance", "roll",
     dict(kind="exposure", stat="resistance", tags=["cold"], value=-20, subject="enemy")),
    ("Enemies within 6 metres deal 8% less Elemental Damage", "roll",
     dict(kind="more", stat="damageTaken", value=-8, subject="self")),
    ("You and Allies within 4.5 metres gain (30-39)% of Physical Damage as Extra Cold Damage", "level",
     dict(kind="extra", stat="damage", tags=["cold"], value=39, subject="self")),
    # The tree audit (scripts/audit_tree_reading.py, 2026-11-23). "Area of Effect" became effect:areaOf, a stat nothing
    # read, on 33 tree nodes and the area supports (Increased Area of Effect, Intensify, Pulverise).
    ("12% increased Area of Effect", "roll", dict(kind="increased", stat="area", value=12.0)),
    ("3% increased Area of Effect per Power Charge, up to a maximum of 50%", "roll", dict(stat="area", condition="perPowerCharge")),
    ("60% increased Trap Trigger Area of Effect", "roll", dict(kind="minor")),
    # Conditions were folded into made-up effect names (effect:shocksYouInflictOnCursedEnemies).
    ("30% increased Effect of Shocks you inflict on Cursed Enemies", "roll", dict(stat="effect:shocks", condition="enemyCursed")),
    ("40% reduced Effect of Curses on you during Effect of any Mana Flask", "roll",
     dict(stat="effect:cursesOnYou", value=-40.0, condition="flask")),
    ("(25-44)% increased Effect of Chill inflicted with Supported Skills", "level", dict(stat="effect:chill", condition=None)),
    # Ailment duration on you is a defence; it read as the duration of the ailments you inflict.
    ("30% reduced Ignite Duration on you", "roll", dict(stat="ailmentDurationOnYou", value=-30.0)),
    # "fire an additional Projectile" was a flag nothing read; "with Claws or Daggers" needed both weapons at once.
    ("Attack Skills fire an additional Projectile while wielding a Claw or Dagger", "roll",
     dict(kind="flat", stat="projectiles", value=1.0, requires=["claw|dagger"])),
    ("20% increased Physical Damage with Axes or Swords", "roll", dict(stat="damage", tags=["axe|sword", "physical"])),
    # Double damage with a scope or condition stayed a chance nothing read.
    ("4% chance to deal Double Damage while wielding a Mace, Sceptre or Staff", "roll",
     dict(kind="more", stat="damage", value=4.0, requires=["mace|staff"])),
    ("Minions have 8% chance to deal Double Damage", "roll", dict(kind="more", stat="damage", subject="minion", value=8.0)),
    # Hex Master's drawback was a stat ("curseEffect") nothing read, so the keystone cost nothing.
    ("20% less Effect of your Curses", "roll", dict(kind="more", stat="effect:curses", value=-20.0)),
    ("15% reduced Effect of Curses on you", "roll", dict(stat="effect:cursesOnYou")),
    # "Recovery per second" isn't a "per" stack; "per second Channelled" and "per second you've been stationary" are.
    ("30% increased Maximum total Life Recovery per second from Leech", "roll", dict(stat="leechCap", condition=None)),
    ("100% increased total Recovery per second from Life Leech", "roll", dict(stat="leechRate", value=100.0)),
    ("Supported Skills deal (9-24)% more Damage per second Channelled, up to a maximum of 60%", "level",
     dict(kind="more", stat="damage", condition="perStack")),
    ("10% increased Area of Effect per second you've been stationary, up to a maximum of 50%", "roll",
     dict(stat="area", condition="perStack")),
    ("+15% to Critical Strike Multiplier for Spell Damage", "roll", dict(stat="critMulti", tags=["spell"])),
    ("+5% Elemental Resistances while holding a Shield", "roll", dict(kind="resistance", tags=["elemental"], requires=["shield"])),
    ("Retaliation Skills deal 15% increased Damage", "roll", dict(stat="damage", tags=["retaliation"])),
    ("Spell Skills have +5% to Damage over Time Multiplier for Poison", "roll", dict(stat="dotMulti", tags=["poison", "spell"])),
    ("Hatred has 50% increased Mana Reservation Efficiency", "roll", dict(stat="reservation", skill="Hatred", value=50.0)),
    ("Nearby Enemies have Cold Exposure while you are affected by Herald of Ice", "roll",
     dict(kind="exposure", tags=["cold"], value=-10, condition="affectedBy:Herald of Ice")),
    # Found by counting what the generated builds wear (2026-11-25). Corrupted Soul's bypass was a flag nothing read.
    ("50% of Non-Chaos Damage taken bypasses Energy Shield", "roll", dict(stat="nonChaosEsBypass", value=50.0)),
    # Chaos damage bypasses energy shield unless a line keeps it there (2026-12-05): these were dropped or minor.
    ("Chaos Damage taken does not bypass Energy Shield", "roll", dict(stat="chaosEsProtected", value=100)),
    ("Chaos Damage taken does not bypass Energy Shield while not on Low Life", "roll", dict(stat="chaosEsProtected", value=100)),
    ("30% of Chaos Damage taken does not bypass Energy Shield", "roll", dict(stat="chaosEsProtected", value=30.0)),
    # Stances: each line under its own stance at a fixed 7.5%, the average over the aura's falloff (2026-12-06).
    ("While in Sand Stance, Buff makes you take up to 10% less Damage from Enemies in Aura", "roll",
     dict(stat="damageTakenLess", value=7.5, condition="sandStance")),
    ("While in Blood Stance, Aura makes Enemies take up to 20% more Physical Damage from Hits", "roll",
     dict(kind="more", stat="damage", tags=["physical"], value=7.5, condition="bloodStance")),
    # Intensity: its own count, the mastery's maximum and the jewels that keep it up or drain it (2026-12-06).
    ("Supported Skills deal 16% more Area Damage with Hits per Intensity", "roll",
     dict(kind="more", stat="damage", value=16.0, condition="perIntensity")),
    ("Spells which can gain Intensity have +1 to maximum Intensity", "roll", dict(stat="maximumIntensity", value=1)),
    ("Supported Skills have +50% to Critical Strike Multiplier per Overloaded Intensity", "roll",
     dict(stat="critMulti", value=50.0, condition="perOverloadedIntensity")),
    ("Spells which have gained Intensity Recently gain 1 Intensity every 0.50 Seconds", "roll",
     dict(kind="flag", stat="intensityKeptUp")),
    ("Spells which have gained Intensity Recently lose 1 Intensity every 0.50 Seconds", "roll",
     dict(kind="flag", stat="intensityDrained")),
    # Precursor's Release: each line holds only with no gems in its armour piece (2026-12-06).
    ("Take no Extra Damage from Critical Strikes if you have Equipped Gloves with no Socketed Gems", "roll",
     dict(kind="flag", stat="noExtraCritDamage", condition="gemless:gloves")),
    ("Cannot be Stunned if you have an Equipped Helmet with no Socketed Gems", "roll",
     dict(kind="flag", stat="stunImmune", condition="gemless:helmet")),
    # Arcane Retaliation: only a build that is stunned on purpose (2026-12-06).
    ("25% more Spell Damage if you've been Stunned while Casting Recently", "roll", dict(stat="damage", condition="stunnedRecently")),
    # The Armour and Energy Shield mastery holds only with armour and energy shield on all three pieces (2026-12-06).
    ("100% increased Armour and Energy Shield from Equipped Body Armour if Equipped Helmet, Gloves and Boots all have Armour and Energy Shield",
     "roll", dict(stat="armour", condition="armourEnergyShieldGear")),
    # Gladiator doubles dual wielding's +20% block as well as its 10% more attack speed (it was the speed alone).
    ("Inherent Bonuses from Dual Wielding are doubled", "roll", dict(stat="block", value=20.0, condition="dualWield")),
    # Bitter Heresy's Chaotic Might needs Profane Ground you make, from a way to make Consecrated Ground; it was a
    # generic half for every build.
    ("Profane Ground you create also affects you and your Allies, granting Chaotic Might", "roll",
     dict(stat="damage", kind="extra", condition="ownConsecratedGround")),
    ("10% chance to create Consecrated Ground on Melee Kill, lasting 4 seconds", "roll",
     dict(kind="flag", stat="consecratedGroundSource")),
    # Close range read as "nearby" (bow builds took it) and enemies in it as 3 stacks.
    ("50% more Accuracy Rating at Close Range", "roll", dict(stat="accuracy", condition="closeRange")),
    ("5% increased Attack Speed per Enemy in Close Range", "roll", dict(stat="attackSpeed", condition="perEnemyInCloseRange")),
    # An enemy on full life is only the first hit; it read as your own full life.
    ("150% increased Critical Strike Chance against Enemies that are on Full Life", "roll",
     dict(stat="critChance", condition="enemyFullLife")),
    ("40% increased Physical Damage with Skills that Cost Life", "roll", dict(stat="damage", condition="skillCostsLife")),
    ("6% increased Cast Speed for each different Non-Instant Spell you've Cast Recently", "roll",
     dict(stat="castSpeed", condition="perDifferentSpellRecently")),
    ("12% of Damage taken Recouped as Life", "roll", dict(stat="recoup", value=12.0)),
    # Shadowed Blood (Assassin): physical damage only; it read as 40% of all damage recouped.
    ("40% of Physical Damage taken Recouped as Life", "roll", dict(stat="recoup", value=40.0, tags=["physical"])),
    # One number for two defences gives both (read as armour, or evasion, alone before 2026-11-27); the test reads
    # the first effect, so the second is checked by the line below in reverse order.
    ("+370 to Armour and Evasion Rating", "roll", dict(stat="armour", value=370.0)),
    ("20% increased Evasion and Energy Shield", "roll", dict(stat="evasion", value=20.0)),
    # Throwing speed speeds up traps or mines only (read as every skill's speed before 2026-11-27).
    ("15% increased Mine Throwing Speed", "roll", dict(stat="speed", value=15.0, tags=["mine"])),
    ("15% increased Trap Throwing Speed", "roll", dict(stat="speed", value=15.0, tags=["trap"])),
    # Item mod conditions the gear solver meets (2026-11-27): each its own, not "other".
    ("+3600 to Armour during Soul Gain Prevention", "roll", dict(stat="armour", condition="soulGainPrevention")),
    ("9.5% additional Physical Damage Reduction while Focused", "roll", dict(stat="physicalReduction", condition="focused")),
    ("While a Pinnacle Atlas Boss is in your Presence, 28% of Damage taken Recouped as Life", "roll",
     dict(stat="recoup", value=28.0, condition="pinnaclePresence")),
    # "Taken as" keeps its damage types for the card (they were dropped before 2026-11-27).
    ("50% of Physical Damage taken as Fire Damage", "roll", dict(stat="damageTakenAs", value=50.0, tags=["fire"], **{"from": ["physical"]})),
    ("15% of Physical Damage from Hits taken as Lightning Damage", "roll", dict(stat="damageTakenAs", value=15.0, tags=["lightning"], **{"from": ["physical"]})),
]

# GGG's tree export wraps long stats inside one string; the halves must be read as one line (Arcane Capacitor's first
# half read as effect:arcaneSurgeOnYouPer), while separate stats in one string stay apart.
SPLITS = [
    ("10% increased Effect of Arcane Surge on you per\n200 Mana spent Recently, up to 50%",
     ["10% increased Effect of Arcane Surge on you per 200 Mana spent Recently, up to 50%"]),
    ("10% increased Critical Strike Chance for each Mine Detonated\nRecently, up to 100%",
     ["10% increased Critical Strike Chance for each Mine Detonated Recently, up to 100%"]),
    ("Life Leech from Melee Damage is Instant\nCannot Recover Life other than from Leech",
     ["Life Leech from Melee Damage is Instant", "Cannot Recover Life other than from Leech"]),
    # The wiki's text is HTML: the game's own angle brackets come escaped and are decoded only after the tags are
    # removed, so the placeholder is neither shown as "&lt;" nor dropped as a tag (Impossible Escape's versions).
    ("Passive Skills in Radius of &lt;[[Keystone|random Keystone]]&gt; can be Allocated<br>without being connected "
     "to your tree",
     ["Passive Skills in Radius of <random Keystone> can be Allocated without being connected to your tree"]),
    ("Grants Level 20 &lt;Shaper's Devastation&nbsp;&bull; Shaper's Ire&gt;",
     ["Grants Level 20 <Shaper's Devastation • Shaper's Ire>"]),
]

# Lines whose scope words the vocabulary doesn't know must stay unread, never read as global.
UNREAD = [
    "(20-30)% increased Damage with Ballista Skills",
    # Haunting Memories: only suppressed spell damage, and recouped as energy shield. It read as 75% of all damage
    # recouped as life and sat in 55% of generated builds (2026-11-25).
    "(50-100)% of Suppressed Spell Damage taken Recouped as Energy Shield",
]


def main():
    failed = 0
    for line, range_mode, wanted in CASES:
        problems = expect(line, range_mode, **wanted)
        if problems:
            failed += 1
            print(f"FAIL {line}: {'; '.join(problems)}")
        else:
            print(f"ok   {line}")
    # Both defences of a two-defence line, each with the number.
    for line, stats in (("+370 to Armour and Evasion Rating", ["armour", "evasion"]),
                        ("20% increased Evasion and Energy Shield", ["evasion", "energyShield"])):
        found = [(effect["stat"], effect.get("value")) for effect in read_line_effects(line, "roll")]
        if [stat for stat, _ in found] != stats or len({value for _, value in found}) != 1:
            failed += 1
            print(f"FAIL {line}: {found}")
        else:
            print(f"ok   {line} (both)")
    # Every ailment of a listed chance, each with the line's target (2026-12-04: only the first was read).
    for line, ailments, condition in (("+20% chance to Ignite, Freeze, Shock, and Poison Cursed Enemies", ["ignite", "freeze", "shock", "poison"], "enemyCursed"),):
        found = [(effect["stat"], effect.get("condition")) for effect in read_line_effects(line, "roll")]
        if found != [(ailment, condition) for ailment in ailments]:
            failed += 1
            print(f"FAIL {line}: {found}")
        else:
            print(f"ok   {line} (every ailment)")
    # The shipped data keeps what the engine reads: scaledBy was dropped by compact_effect until 2026-12-05.
    from build_mechanics import compact_effect
    shipped = compact_effect(read_line_effects("25% chance to inflict Withered for 2 seconds on Hit", "roll")[0])
    if shipped.get("scaledBy") != "withered":
        failed += 1
        print(f"FAIL shipped effect keeps scaledBy: {shipped!r}")
    else:
        print("ok   shipped effect keeps scaledBy")
    # A roll from below zero has 0 in its middle, which can't be scaled to a pasted line's number: 19 plain lines of a
    # pasted build ("+10% to all Elemental Resistances") counted as nothing (2026-12-31).
    from build_mechanics import line_readings
    readings = line_readings(["(-40-40)% to Item Rarity", "+(-10-10)% to all Elemental Resistances"])
    for template in ("#% to item rarity", "+#% to all elemental resistances"):
        numbers, effects = readings[template]
        if numbers != [1.0] or effects[0]["value"] != 1.0:
            failed += 1
            print(f"FAIL reading to scale {template!r}: {readings[template]!r}")
        else:
            print(f"ok   reading to scale {template!r}")
    # The crafting data's hybrid mods are joined with ", ", which also sits inside one line's list (2026-12-04: "Armour,
    # Evasion and Energy Shield" was split, and the tier read as armour alone).
    from build_gear_mods import mod_lines
    for text, wanted_lines in (("#% increased Armour, Evasion and Energy Shield, +# to maximum Life",
                                ["#% increased Armour, Evasion and Energy Shield", "+# to maximum Life"]),
                               ("#% chance to gain a Power, Frenzy or Endurance Charge on Kill",
                                ["#% chance to gain a Power, Frenzy or Endurance Charge on Kill"]),
                               ("#% increased Armour, +# to maximum Life", ["#% increased Armour", "+# to maximum Life"])):
        if mod_lines(text) != wanted_lines:
            failed += 1
            print(f"FAIL gear split {text!r}: {mod_lines(text)!r}")
        else:
            print(f"ok   gear split {text!r}")
    for text, wanted_lines in SPLITS:
        lines = split_lines(text)
        if lines != wanted_lines:
            failed += 1
            print(f"FAIL split {text!r}: {lines!r}")
        else:
            print(f"ok   split {text!r}")
    for line in UNREAD:
        if read_line(line, "roll").get("understood"):
            failed += 1
            print(f"FAIL {line}: read, but its scope is unknown")
        else:
            print(f"ok   {line} (left unread)")
    if failed:
        print(f"\n{failed} failed.")
        sys.exit(1)
    print("\nAll passed.")


if __name__ == "__main__":
    use_utf8_console()
    main()

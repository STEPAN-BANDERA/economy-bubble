#!/usr/bin/env python3
"""Tests scripts/mechanics_poe2.py: real Path of Exile 2 stat lines and the effects each must read as.

    python3 scripts/test_mechanics_poe2.py      (part of npm run test:builds2)

Add the line here when a misreading is fixed.
"""
import sys

from build_poe2_builds import is_local
from line_templates_poe2 import key_of, template_entry
from mechanics_poe2 import compact, read_text, shown_text
from text_files import use_utf8_console


def is_read_as(line, wanted):
    """The line's effects, each with at least the wanted fields, in order, and nothing left unread."""
    effects, unread = read_text([line])
    if unread or len(effects) != len(wanted):
        return False, [compact(found) for found in effects], unread
    for found, fields in zip(effects, wanted):
        for key, value in fields.items():
            if found.get(key) != value:
                return False, [compact(one) for one in effects], unread
    return True, effects, unread


READ = [
    # Was read as all damage.
    ("20% of Damage is taken from Mana before Life if you've used a Mana Flask in the past 8 seconds", [{"kind": "flat", "stat": "manaBeforeLife", "value": 20.0, "condition": "manaFlask"}]),
    ("100% of Elemental Damage is taken from Mana before Life", [{"stat": "manaBeforeLife", "value": 100.0, "tags": ["elemental"]}]),
    ("All Damage is taken from Mana before Life", [{"kind": "flat", "stat": "manaBeforeLife", "value": 100.0}]),
    ("30% slower start of Energy Shield Recharge", [{"kind": "increased", "stat": "esRechargeStart", "value": -30.0}]),
    ("-1 second to base Energy Shield Recharge delay", [{"kind": "flat", "stat": "rechargeDelay", "value": -1.0}]),
    ("20% increased speed of Recoup Effects", [{"kind": "increased", "stat": "recoupSpeed", "value": 20.0}]),
    ("15% of Non-Fire Damage is taken as Fire damage", [{"stat": "damageTakenAs", "tags": ["fire"], "value": 15.0, "from": [source]} for source in ("physical", "cold", "lightning", "chaos")]),
    ("+40 to maximum Runic Ward", [{"kind": "flat", "stat": "runicWard", "value": 40.0}]),
    ("5% increased maximum Runic Ward", [{"kind": "increased", "stat": "runicWard", "value": 5.0}]),
    ("Attacks have added Physical damage equal to 3% of maximum Life", [{"kind": "added", "stat": "damage", "tags": ["physical"], "value": 3.0, "condition": "per:life:100", "requires": ["attack"]}]),
    ("Inflict Elemental Exposure on Hit, lowering Total Elemental Resistances by 55%", [{"stat": "exposure"}, {"stat": "exposureAdded", "value": 25.0}]),
    ("Enemies take 17.5% increased Damage for each Elemental Ailment type among your Ailments on them", [{"kind": "increased", "stat": "enemyTakes", "value": 17.5, "condition": "enemyIgnited"},
     {"condition": "enemyShocked"}, {"condition": "enemyChilled"}]),
    ("Gain 5% of Damage as Extra Damage of all Elements", [{"kind": "extra", "tags": ["fire"], "value": 5.0}, {"tags": ["cold"]}, {"tags": ["lightning"]}]),
    ("Attacks with this Weapon gain 100% of Physical damage as Extra damage of each Element", [{"kind": "extra", "tags": ["fire"], "from": ["physical"], "value": 100.0}, {"tags": ["cold"]}, {"tags": ["lightning"]}]),
    # Read as every skill's level, whatever the skill: the vocabulary kept the word apart and nothing asked for it.
    ("+1 to Level of all Slam Skill Gems", [{"kind": "level", "stat": "gemLevel", "tags": ["slam"], "value": 1.0}]),
    ("+1 to Level of all Wind Skill Gems", [{"kind": "level", "stat": "gemLevel", "tags": ["wind"], "value": 1.0}]),
    # What Rune of Confrontation takes was dropped without a word.
    ("Chaos Resistance is zero", [{"kind": "flat", "stat": "resistanceGone", "tags": ["chaos"]}]),
    ("All Flames of Chayula that you manifest are Purple", [{"kind": "flat", "stat": "purpleFlames", "value": 4.0}]),
    ("Mana Costs Converted to Life Costs", [{"kind": "flag", "stat": "costsLifeInstead"}]),
    ("Gain 2% of Damage as extra Physical Damage per 20 Life cost, up to 40%", [{"kind": "flat", "stat": "physicalPerLifeCost", "value": 2.0}]),
    ("Demonflame has no maximum", [{"kind": "flag", "stat": "endlessDemonflame"}, {"kind": "more", "tags": ["spell"], "value": 30.0, "condition": "demonflameBeyond"}]),
    ("+1 to Level of Supported Lightning Skills", [{"kind": "level", "stat": "gemLevel", "value": 1.0, "tags": ["lightning"]}]),
    ("A Seal every 200% of cast time", [{"kind": "flat", "stat": "sealCastTimes", "value": 2.0}]),
    ("Require 4 fewer enemies to be Surrounded", [{"kind": "flat", "stat": "fewerToSurround", "value": 4.0}]),
    ("Supported Skills deal 30% more Maximum Physical Hit Damage", [{"kind": "more", "stat": "maximumPhysical", "value": 30.0}]),
    ("Supported Skills deal 30% more Attack Damage to enemies within 1 metre of you, scaling down to no bonus at 3.5 metres or further",
     [{"kind": "more", "stat": "damage", "value": 18.0, "tags": ["melee"]}]),
    ("Take 75% of Mana Costs you pay for Skills as Physical Damage", [{"kind": "flat", "stat": "manaCostAsLife", "value": 75.0}]),
    ("Non-Channelling Spells cost an additional 6% of your maximum Life", [{"stat": "costOfLife", "value": 6.0, "requires": ["spell", "nonChannelling"]}]),
    ("Enemies in your Presence Gain 5% of Damage as Extra Chaos Damage", [{"kind": "increased", "stat": "damageTaken", "value": 5.0}]),
    ("Cannot use Projectile Attacks", [{"kind": "more", "stat": "damage", "value": -100.0, "requires": ["attack", "projectile"]}]),
    ("-10 to Maximum Rage", [{"kind": "flat", "stat": "rageMaximum", "value": -10.0}]),
    ("+1 to maximum Life per 8 Armour on Equipped Helmet", [{"stat": "life", "value": 1.0, "condition": "per:item armour helmet:8"}]),
    ("Gain the benefits of Bonded modifiers on Runes and Idols", [{"kind": "flag", "stat": "bondedAugments"}]),
    # It holds for Pinned enemies only, and was read as damage you take less of, always.
    ("Enemies Pinned by you deal 25% reduced Damage", []),
    ("Gain 4 Valour every 2 seconds while a Rare or Unique monster is in your Presence", [{"kind": "flat", "stat": "valourRegeneration", "value": 2.0}]),
    ("Regenerate 3 Darkness per second if you've dealt a Critical Hit Recently",
     [{"kind": "flat", "stat": "darknessRegeneration", "value": 3.0, "condition": "recentCrit"}]),
    ("20% increased Damage with Ambushing Skills", [{"kind": "increased", "stat": "damage", "value": 20.0, "condition": "spent:darkness"}]),
    ("25% more damage against enemies with an Open Weakness", [{"kind": "more", "stat": "damage", "value": 25.0, "condition": "openWeakness"}]),
    ("40% increased Skill Speed while an enemy with an Open Weakness is in your Presence",
     [{"kind": "increased", "stat": "speed", "value": 40.0, "condition": "openWeaknessNear"}]),
    ("Skills deal 20% increased Damage per Connected Red Support Gem", [{"stat": "damage", "value": 20.0, "condition": "per:supports red:1"}]),
    ("Skills have 6% increased Skill Speed per Connected Green Support Gem", [{"stat": "speed", "value": 6.0, "condition": "per:supports green:1"}]),
    ("+1% to Maximum Cold Resistance per 3 Blue Support Gems Socketed", [{"stat": "maxResistance", "tags": ["cold"], "condition": "per:supports blue:3"}]),
    ("+1 to Spirit for every 8 Item Energy Shield on Equipped Body Armour", [{"stat": "spirit", "value": 1.0, "condition": "per:item energyShield body:8"}]),
    ("5% of Damage taken bypasses Energy Shield", [{"kind": "flat", "stat": "shieldBypass", "value": 5.0}]),
    ("50% more Mana Cost of Skills if you have no Energy Shield", [{"kind": "more", "stat": "cost", "value": 50.0, "condition": "noEnergyShield"}]),
    ("Non-Channelling Spells Gain 4% of Damage as extra Lightning damage for each 100 maximum Mana you have",
     [{"kind": "extra", "stat": "damage", "tags": ["lightning"], "value": 4.0, "condition": "per:mana:100", "requires": ["spell", "nonChannelling"]}]),
    ("15% increased Magnitude of Damaging Ailments you inflict with Critical Hits",
     [{"kind": "increased", "stat": "critAilmentMagnitude", "tags": ["poison", "bleed", "ignite"], "value": 15.0}]),
    ("30% increased Magnitude of Bleeding you inflict with Critical Hits", [{"kind": "increased", "stat": "critAilmentMagnitude", "tags": ["bleed"], "value": 30.0}]),
    ("Your Critical Damage Bonus is 250%", [{"kind": "flat", "stat": "critBonusSet", "value": 250.0}]),
    ("Your Critical Hit Chance cannot be Rerolled", [{"kind": "flag", "stat": "noCritReroll"}]),
    ("The final bolt of Crossbow Attacks inflicts Bleeding on Hit", [{"kind": "flag", "stat": "finalBoltBleeds"}]),
    ("Elemental Damage also Contributes to Bleeding Magnitude", [{"kind": "flag", "stat": "bleedByElemental"}]),
    ("Bleeding you inflict is Aggravated", [{"kind": "flag", "stat": "aggravatedBleeding"}]),
    ("Base Bleeding Duration is 1 second", [{"kind": "flag", "stat": "shortBleeding"}]),
    # Consuming the bleeding or killing what bled is not the same as a boss that bleeds.
    ("25% increased Magnitude of Bleeding you inflict if you have consumed Bleeding Recently",
     [{"kind": "increased", "stat": "ailmentMagnitude", "tags": ["bleed"], "value": 25.0, "condition": "other"}]),
    ("30% increased Damage if you've killed a Bleeding Enemy Recently", [{"kind": "increased", "stat": "damage", "value": 30.0, "condition": "recentKill"}]),
    ("Load an additional bolt", [{"kind": "flat", "stat": "bolts", "value": 1.0}]),
    ("Loads 3 additional bolts", [{"kind": "flat", "stat": "bolts", "value": 3.0}]),
    ("Ammunition Skills load 50% increased number of Bolts", [{"kind": "increased", "stat": "bolts", "value": 50.0}]),
    ("30% chance when you Reload a Crossbow to be immediate", [{"stat": "instantReload", "value": 30.0}]),
    ("Bolts fired by Supported Crossbow Attacks have 25% chance to not expend Ammunition", [{"stat": "keptBolts", "value": 25.0}]),
    ("Bolts fired by Crossbow Attacks have 30% chance to not expend Ammunition if you've Reloaded Recently",
     [{"stat": "keptBolts", "value": 30.0, "condition": "recentReload"}]),
    ("Supported Crossbow Skills deal 1% more Damage for each bolt Reloaded by that Skill in the past 8 seconds",
     [{"kind": "more", "stat": "damage", "value": 8.0, "condition": "boltsReloaded"}]),
    ("Minions have 5% increased Attack and Cast Speed", [{"stat": "speed", "value": 5.0, "subject": "minion"}]),
    ("Minions have 40% increased Critical Damage Bonus", [{"stat": "critBonus", "value": 40.0, "subject": "minion"}]),
    ("Minions from Supported Skills deal 30% more Damage", [{"kind": "more", "stat": "damage", "value": 30.0, "subject": "minion"}]),
    ("Companions deal 12% increased Damage", [{"kind": "increased", "stat": "damage", "value": 12.0, "subject": "companion"}]),
    ("Companions gain 12% Damage as Extra Cold Damage", [{"kind": "extra", "stat": "damage", "tags": ["cold"], "value": 12.0, "subject": "companion"}]),
    ("12% increased Damage while your Companion is in your Presence", [{"stat": "damage", "value": 12.0, "condition": "companionNear"}]),
    ("Allies in your Presence have 6% increased Attack Speed", [{"stat": "attackSpeed", "value": 6.0, "subject": "ally", "condition": "allyNear"}]),
    ("5% increased Attack Damage for each Minion in your Presence, up to a maximum of 80%", [{"stat": "damage", "value": 5.0, "condition": "per:minions:1:16"}]),
    ("10% of Damage you take from Hits is taken from Supported Companions' Life before you", [{"kind": "flat", "stat": "companionBeforeLife", "value": 10.0}]),
    ("8% increased Reservation Efficiency of Companion Skills", [{"kind": "increased", "stat": "companionEfficiency", "value": 8.0}]),
    ("+1 to Level of Supported Minion Skills", [{"stat": "gemLevel", "tags": ["minion"], "value": 1.0}]),
    ("8% Surpassing chance for Mace Slam Skills you use yourself to cause an Aftershock", [{"kind": "flat", "stat": "aftershock", "tags": ["slam"], "requires": ["mace"], "value": 8.0}]),
    ("Supported skills have 35% Surpassing chance to cause an Aftershock", [{"kind": "flat", "stat": "aftershock", "value": 35.0}]),
    ("Attacks with Supported Skill are Ancestrally Boosted, no more than once every 4 seconds", [{"kind": "flat", "stat": "boostsPerSecond", "value": 0.25}]),
    ("Slams have 25% chance to cause an additional Aftershock", [{"kind": "flat", "stat": "aftershock", "tags": ["slam"], "value": 25.0}]),
    ("Are Ancestrally Boosted once every 5 seconds", [{"kind": "flat", "stat": "boostsPerSecond", "value": 0.2}]),
    ("Every second Slam Skill you use yourself is Ancestrally Boosted", [{"kind": "flat", "stat": "boostedShare", "tags": ["slam"], "value": 50.0}]),
    ("Ancestrally Boosted Attacks deal 16% increased Damage", [{"kind": "increased", "stat": "damage", "requires": ["attack"], "condition": "boosted", "value": 16.0}]),
    ("16% increased Warcry Speed", [{"kind": "increased", "stat": "warcrySpeed", "value": 16.0}]),
    ("+2 to Level of all Skills with a Strength requirement", [{"kind": "level", "stat": "gemLevel", "value": 2.0, "requires": ["requires str"]}]),
    ("Gain added Cold Attack damage equal to 30% of thrown weapon's Cold damage", [{"kind": "flat", "stat": "thrownShare", "value": 30.0, "tags": ["cold"], "requires": ["attack"]}]),
    ("Enemies in Jagged Ground you create take 10% increased Damage", [{"kind": "increased", "stat": "enemyTakes", "value": 10.0, "condition": "jagged"}]),
    ("20% chance for Bleeding to be Aggravated when Inflicted against Enemies on Jagged Ground", [{"kind": "flat", "stat": "aggravateChance", "value": 20.0, "condition": "jagged"}]),
    ("Melee Skills have 50% reduced Detonation Time", [{"kind": "increased", "stat": "detonationTime", "value": -50.0, "tags": ["melee"]}]),
    ("+3 to Buried Blade Limit", [{"kind": "flat", "stat": "bladeLimit", "value": 3.0}]),
    ("12% increased Damage while a Buried Blade is in your Presence", [{"kind": "increased", "stat": "damage", "value": 12.0, "condition": "bladeNear"}]),
    ("35% increased Damage while at least 5 Buried Blades are in your Presence", [{"kind": "increased", "stat": "damage", "value": 35.0, "condition": "fiveBladesNear"}]),
    ("2% increased Rage effect per Buried Blade in your Presence", [{"kind": "increased", "stat": "rageEffect", "value": 2.0, "condition": "per:blades:1"}]),
    ("+8% Surpassing chance to fire an additional Projectile", [{"kind": "flat", "stat": "projectiles", "value": 0.08, "tags": ["projectile"]}]),
    ("Bow Attacks have +24% Surpassing chance to fire an additional Projectile", [{"kind": "flat", "stat": "projectiles", "value": 0.24, "tags": ["projectile"], "requires": ["bow"]}]),
    ("12% chance for Spell Skills to fire 2 additional Projectiles", [{"kind": "flat", "stat": "projectiles", "value": 0.24, "tags": ["projectile"], "requires": ["spell"]}]),
    ("20% Surpassing Chance to create an additional Fissure", [{"kind": "flat", "stat": "moreFissures", "value": 20.0}]),
    ("Fissure Skills have +1 to Limit", [{"kind": "flat", "stat": "fissureLimit", "value": 1.0}]),
    ("Your Molten Fissures Aftershock every 4 seconds", [{"kind": "flat", "stat": "fissureAftershocks", "value": 0.25}]),
    ("10% Chance to build an additional Combo on Hit", [{"kind": "flat", "stat": "comboExtra", "value": 10.0}]),
    ("Final Strikes can be performed twice in succession", [{"kind": "flag", "stat": "finalTwice"}]),
    ("You are Blood-Soaked", [{"kind": "flag", "stat": "bloodSoaked"}]),
    ("Grants Skill: {Fire Spell on Hit}", [{"kind": "flag", "stat": "grantsFireSpellOnHit"}]),
    ("+5 to Dexterity and Intelligence", [{"kind": "flat", "stat": "dexterity", "value": 5.0}, {"kind": "flat", "stat": "intelligence", "value": 5.0}]),
    ("Meta Skills gain 15% increased Energy", [{"kind": "increased", "stat": "energy", "value": 15.0}]),
    ("Meta Skills gain 35% more Energy", [{"kind": "more", "stat": "energy", "value": 35.0}]),
    ("+1 to Ballista Totem Limit", [{"kind": "limit", "stat": "totems", "tags": ["ballista"], "value": 1.0}]),
    ("Attacks used by Ballistas have 4% increased Attack Speed", [{"stat": "attackSpeed", "tags": ["attack", "ballista"], "value": 4.0}]),
    ("+1 to Maximum Frenzy Charges", [{"stat": "chargeMaximum", "tags": ["frenzy"], "value": 1.0}]),
    ("+2 to maximum number of Elemental Infusions", [{"stat": "chargeMaximum", "tags": [kind]} for kind in ("fireInfusion", "coldInfusion", "lightningInfusion")]),
    ("25% chance to gain a Power Charge on Critical Hit", [{"stat": "chargeOnCrit", "tags": ["power"], "value": 25.0}]),
    ("12% increased Skill Speed if you've consumed a Frenzy Charge in the past 8 seconds", [{"stat": "speed", "condition": "spentLately:frenzy"}]),
    ("Skills that have consumed a Frenzy Charge Gain 15% of Damage as Extra Fire Damage", [{"kind": "extra", "tags": ["fire"], "condition": "spent:frenzy"}]),
    ("15% more damage if you have an Infusion", [{"kind": "more", "stat": "damage", "condition": "has:infusion"}]),
    ("Gain Power Charges instead of Frenzy Charges", [{"kind": "flag", "stat": "frenzyBecomesPower"}]),
    ("Cannot inflict Bleeding", [{"kind": "flag", "stat": "noBleed"}]),
    ("Gain 1 Rage on Melee Hit", [{"stat": "rageOnHit", "tags": ["melee"], "value": 1.0}]),
    ("Every 10 Rage also grants 12% increased Physical Damage", [{"kind": "increased", "stat": "damage", "tags": ["physical"], "condition": "per:rage:10"}]),
    ("Get 20% increased Critical Hit chance per 5 Rage", [{"stat": "critChance", "value": 20.0, "condition": "per:rage:5"}]),
    ("Spend 10 Rage if possible to deal 35% more Damage", [{"stat": "rageSpent", "value": 10.0}, {"kind": "more", "stat": "damage", "condition": "spent:rage"}]),
    ("12% increased Critical Hit Chance", [{"kind": "increased", "stat": "critChance", "value": 12.0}]),
    ("+30 to Spirit", [{"kind": "flat", "stat": "spirit", "value": 30.0}]),
    ("8% increased Skill Speed", [{"kind": "increased", "stat": "speed", "value": 8.0}]),
    ("+5 to any Attribute", [{"kind": "flat", "stat": "anyAttribute", "value": 5.0}]),
    ("60% of Evasion Rating also grants Elemental Damage reduction", [{"stat": "evasionToElemental", "value": 60.0}]),
    ("75% more Magnitude of Poison inflicted with Supported Skills", [{"kind": "more", "stat": "ailmentMagnitude", "tags": ["poison"], "value": 75.0}]),
    ("Base Critical Hit Chance for Spells is 15%", [{"stat": "spellBaseCrit", "value": 15.0}]),
    ("Never deal Critical Hits", [{"kind": "flag", "stat": "noCrit"}]),
    # Lines that grow with something the build has; all were counted for nothing.
    ("3% increased Spell Damage per 100 maximum Mana", [{"kind": "increased", "stat": "damage", "tags": ["spell"], "condition": "per:mana:100"}]),
    ("+1 to Evasion Rating per 1 Item Energy Shield on Equipped Helmet", [{"stat": "evasion", "value": 1.0, "condition": "per:item energyShield helmet:1"}]),
    ("4% increased Attack Damage per 75 Item Armour and Evasion on Equipped Shield", [{"tags": ["attack"], "condition": "per:item armour+evasion offhand:75"}]),
    ("1% increased Attack Speed per 20 Dexterity, up to a maximum of 12%", [{"stat": "attackSpeed", "condition": "per:dex:20:12"}]),
    ("+1 Life per 4 Dexterity", [{"kind": "flat", "stat": "life", "value": 1.0, "condition": "per:dex:4"}]),
    ("+1 to Maximum Spirit per 25 Maximum Life", [{"kind": "flat", "stat": "spirit", "value": 1.0, "condition": "per:life:25"}]),
    ("Hits with this Weapon have 3 to 6 Added Cold Damage per Player Level", [{"kind": "added", "value": 4.5, "tags": ["cold", "attack"], "condition": "per:level:1"}]),
    ("5 to 10 Added Attack Fire Damage per 25 Strength", [{"kind": "added", "value": 7.5, "tags": ["fire", "attack"], "condition": "per:str:25"}]),
    ("10% increased Weapon Damage per 10 Strength", [{"kind": "increased", "stat": "damage", "requires": ["attack"], "condition": "per:str:10"}]),
    # Was PoE 1's guess of 20 more chaos resistance.
    ("Chaos Resistance is doubled", [{"kind": "flag", "stat": "doubleChaosResistance"}]),
    ("Inherent Life granted by Strength is halved", [{"kind": "flag", "stat": "halfStrengthLife"}]),
    # PoE 1's vocabulary counts the 10% its Culling Strike is worth; a PoE 2 unique dies at 5%.
    ("Culling Strike", [{"kind": "more", "stat": "damage", "value": 5.0}]),
    # Was read as 4% more damage, PoE 1's worth of an explosion while clearing; nothing dies in a boss fight.
    ("Enemies you kill have a 10% chance to explode, dealing a quarter of their maximum Life as Chaos damage", []),
    # Was cut at "against" and left unread.
    ("Hits against you have 25% reduced Critical Damage Bonus", [{"stat": "critTakenLess", "value": 25.0}]),
    ("Attacks Gain 5% of Damage as Extra Fire Damage", [{"kind": "extra", "tags": ["fire"], "value": 5.0, "requires": ["attack"]}]),
    ("Projectiles deal 25% increased Damage with Hits against Enemies within 2m",
     [{"kind": "increased", "stat": "damage", "value": 25.0, "requires": ["projectile"], "condition": "other"}]),
    # PoE 1's vocabulary took these for the enemy's ailment and for being on full life.
    ("50% increased Armour while Bleeding", [{"stat": "armour", "condition": "ownAilment"}]),
    ("20% increased Damage when not on Full Life", [{"stat": "damage", "condition": "notFullLife"}]),
    ("15% increased Spell Damage if you've dealt a Critical Hit Recently", [{"stat": "damage", "tags": ["spell"], "condition": "recentCrit"}]),
    ("20% increased Damage while Shapeshifted", [{"stat": "damage", "condition": "shapeshifted"}]),
    ("20% increased Attack Damage while you have no Life Flask uses left", [{"stat": "damage", "condition": "noLifeFlask"}]),
    ("12% increased Attack Damage against Bleeding Enemies", [{"stat": "damage", "condition": "enemyBleeding"}]),
    ("12% increased Damage with Plant Skills", [{"kind": "increased", "stat": "damage", "tags": ["plant"], "value": 12.0}]),
    ("Body Armour grants regenerate 3% of maximum Life per second", [{"stat": "lifeRegenPercent", "value": 3.0}]),
    ("+20% of Armour also applies to Elemental Damage", [{"stat": "armourToElemental", "value": 20.0}]),
    ("Lose 5% of maximum Life per second", [{"stat": "lifeRegenPercent", "value": -5.0}]),
    ("Defend with 200% of Armour", [{"stat": "defendArmour", "value": 100.0}]),
    ("Leech 6% of Physical Attack Damage as Mana", [{"stat": "manaLeechPhysical", "value": 6.0, "tags": ["attack"]}]),
    ("30% increased Life and Mana Recovery from Flasks", [{"stat": "flaskMana", "value": 30.0}, {"stat": "flaskLife", "value": 30.0}]),
    ("Life Flasks gain 0.25 charges per Second", [{"kind": "flat", "stat": "lifeFlaskCharges", "value": 0.25}]),
    ("Flasks gain 0.3 charges per Second", [{"stat": "manaFlaskCharges", "value": 0.3}, {"stat": "lifeFlaskCharges", "value": 0.3}]),
    ("Mana Flasks gain 0.25 charges per Second", [{"stat": "manaFlaskCharges", "value": 0.25}]),
    ("15% increased chance to Shock", [{"stat": "shockChance", "value": 15.0}]),
    ("50% increased Magnitude of Shock inflicted", [{"stat": "shockMagnitude", "value": 50.0}]),
    ("15% increased Exposure Effect", [{"stat": "exposureEffect", "value": 15.0}]),
    ("10% increased Curse Magnitudes", [{"stat": "curseMagnitude", "value": 10.0}]),
    ("Cannot inflict Elemental Ailments", [{"stat": "noShock"}, {"stat": "noIgnite"}, {"stat": "noChill"}]),
    ("10% increased Duration of Elemental Ailments on Enemies", [{"kind": "increased", "stat": "shockDuration", "value": 10.0},
                                                                 {"kind": "increased", "stat": "damagingAilmentDuration", "tags": ["ignite"], "value": 10.0}]),
    ("Banner Skills have 12% increased Aura Magnitudes", [{"kind": "increased", "stat": "bannerMagnitude", "value": 12.0}]),
    ("12% increased Damage while affected by a Herald", [{"kind": "increased", "stat": "damage", "condition": "affectedBy:Herald", "value": 12.0}]),
    ("Double Activation Delay of Curses", [{"kind": "flat", "stat": "curseDelayTimes", "value": 1.0}]),
    ("30% more Armour and Evasion Rating", [{"kind": "more", "stat": "armour", "value": 30.0}, {"kind": "more", "stat": "evasion", "value": 30.0}]),
    ("20% increased Flammability Magnitude", [{"kind": "increased", "stat": "flammability", "value": 20.0}]),
    ("Damaging Ailments deal damage 8% faster", [{"kind": "increased", "stat": "damagingAilmentSpeed", "tags": ["poison", "bleed", "ignite"], "value": 8.0}]),
    ("Break Armour equal to 5% of Physical Damage dealt", [{"kind": "flat", "stat": "breakOfDamage", "tags": ["physical"], "value": 5.0}]),
    ("Break 10% increased Armour", [{"kind": "increased", "stat": "breakAmount", "value": 10.0}]),
    ("50% more Armour", [{"kind": "more", "stat": "armour", "value": 50.0}]),
    ("20% increased Damage against Enemies with Fully Broken Armour", [{"kind": "increased", "stat": "damage", "condition": "enemyArmourBroken", "value": 20.0}]),
    ("Fully Broken Armour you inflict also increases Cold and Lightning Damage Taken from Hits", [{"kind": "flag", "stat": "brokenTakes", "tags": ["cold", "lightning"]}]),
    ("Blind enemies on Hit", [{"kind": "flat", "stat": "blindChance", "value": 100.0}]),
    ("Attacks have 10% chance to Maim on Hit", [{"kind": "flat", "stat": "maimChance", "requires": ["attack"], "value": 10.0}]),
    ("Spells have a 25% chance to inflict Withered for 4 seconds on Hit", [{"kind": "flat", "stat": "witherChance", "requires": ["spell"], "value": 25.0}]),
    # Was read as armour alone.
    ("12% increased Armour and Evasion Rating", [{"kind": "increased", "stat": "armour", "value": 12.0}, {"kind": "increased", "stat": "evasion", "value": 12.0}]),
    # Were read as PoE 1's stand-in: 40 (or 10.5) more of all evasion (or energy shield).
    ("100% increased Evasion Rating from Equipped Body Armour", [{"kind": "increased", "stat": "slotDefence", "tags": ["evasion", "body"], "value": 100.0}]),
    ("70% increased Energy Shield from Equipped Helmet", [{"kind": "increased", "stat": "slotDefence", "tags": ["energyShield", "helmet"], "value": 70.0}]),
    # Names both defences, but is about damage.
    ("4% increased Attack Damage per 75 Item Armour and Evasion on Equipped Shield", [{"kind": "increased", "stat": "damage", "tags": ["attack"], "value": 4.0}]),
    ("Traps have 15% Surpassing Chance to Rearm", [{"kind": "flat", "stat": "trapRearm", "tags": ["trap"], "value": 15.0}]),
    ("+5 to Level of all Trap Skills", [{"kind": "level", "stat": "gemLevel", "tags": ["trap"], "value": 5.0}]),
    ("104% increased Critical Hit Chance with Traps", [{"kind": "increased", "stat": "critChance", "tags": ["trap"], "value": 104.0}]),
    ("+37% to Critical Damage Bonus with Traps", [{"kind": "flat", "stat": "critBonus", "tags": ["trap"], "value": 37.0}]),
    # Counted for nothing until 2026-12-26, though Ice Shards is a Hazard skill.
    ("12% increased Hazard Damage", [{"kind": "increased", "stat": "damage", "tags": ["hazard"], "value": 12.0}]),
    ("50% increased Hazard Critical Damage Bonus", [{"kind": "increased", "stat": "critBonus", "tags": ["hazard"], "value": 50.0}]),
    # Understood, and counts for nothing: no effect and not reported.
    ("20% increased Stun Buildup", []),
    # Where a projectile goes after the only enemy there is.
    ("Attacks Chain 2 additional times", []), ("60% chance for Lightning Skills to Chain an additional time", []), ("Arrows Fork", []), ("Projectiles Split towards +2 targets", []),
    ("Left ring slot: Projectiles from Spells cannot Chain", []), ("Projectiles from Supported Skills deal 20% less Damage for each Enemy they Pierce", []),
]
# An armour piece's own lines change the piece, not the character. The second was taken for the character's.
LOCAL_TO_ARMOUR = [
    "96% increased Energy Shield",
    "96% increased Evasion and Energy Shield",
    "96% increased Armour and Evasion",
    "96% increased Armour, Evasion and Energy Shield",
    "+54 to maximum Energy Shield",
]
# A line, another roll of it, and its template: the numbers that must stay and each effect's value in terms of the others.
TEMPLATES = [
    ("+40 to maximum Life", "+112 to Maximum Life", ({}, [{"v": [[1.0, 0]]}])),
    ("Adds 10 to 20 Fire damage to Attacks", "Adds 3 to 51 Fire Damage to Attacks", ({}, [{"v": [[0.5, 0], [0.5, 1]]}])),
    ("10% reduced Attack Speed", "8% reduced Attack Speed", ({}, [{"v": [[-1.0, 0]]}])),
    ("Remnants you create have 15% increased effect", "Remnants you create have 23% increased effect", ({}, [{"v": [[1.0, 0]]}])),
    ("-1 to Maximum Frenzy Charges", "+2 to Maximum Frenzy Charges", ({}, [{"v": [[1.0, 0]]}])),
    ("+2 to maximum Life per 10 Dexterity", "+3 to maximum Life per 10 Dexterity", ({"1": 10}, [{"v": [[1.0, 0]]}])),
]

UNREAD = [
    # Returning may hit the same enemy again: not known, so not read as nothing.
    "Arrows Return if they have Pierced a target which had Fully Broken Armour",
    "Supported Skills require 50 Glory to use", "Require 50 Glory to use",  # Zerphi's Infamy: counted as free until 2026-12-25
    "Totems reserve 75 Spirit each", "Totems only use Skills when you fire an Attack Projectile",
    "Minions deal 10% increased Damage with Command Skills",
    "Gain an additional Weapon Set", "20% less Reservation Efficiency of non-Companion Skills", "You can have two Companions of different types",
    "Your Life cannot change while you have Energy Shield",
    "Skills have +5 to Rage cost", "Apply 5 Critical Weakness to Enemies when Consuming a Mark on them",
]
MARKUP = [
    ("10% increased [Attack|Attack Speed]", "10% increased Attack Speed"),
    ("grants [[Tailwind (buff)|Tailwind]]", "grants Tailwind"),
]


def main():
    failed = 0
    for line, wanted in READ:
        is_right, effects, unread = is_read_as(line, wanted)
        print(("ok   " if is_right else "FAIL ") + line + ("" if is_right else f": {effects!r}, unread {unread!r}"))
        failed += 0 if is_right else 1
    for line in UNREAD:
        is_right = read_text([line])[1] != []
        print(("ok   " if is_right else "FAIL ") + line + " (left unread)")
        failed += 0 if is_right else 1
    for line in LOCAL_TO_ARMOUR:
        is_right = is_local(line, {"armour": True})
        print(("ok   " if is_right else "FAIL ") + line + " (the piece's own)")
        failed += 0 if is_right else 1
    for text, wanted in MARKUP:
        is_right = shown_text(text) == wanted
        print(("ok   " if is_right else "FAIL ") + "markup " + text + ("" if is_right else f": {shown_text(text)!r}"))
        failed += 0 if is_right else 1
    for line, asked, wanted in TEMPLATES:
        entry = template_entry(line)
        found = None if entry is None else (entry.get("at", {}), [effect["value"] for effect in entry["e"]])
        is_right = key_of(asked) == key_of(line) and found == wanted
        print(("ok   " if is_right else "FAIL ") + "template " + line + ("" if is_right else f": {found!r}"))
        failed += 0 if is_right else 1
    if failed:
        print(f"\n{failed} failed.")
        sys.exit(1)
    print("\nAll passed.")


if __name__ == "__main__":
    use_utf8_console()
    main()

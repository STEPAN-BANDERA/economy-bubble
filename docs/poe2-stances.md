# PoE 2 Duelist stances: getting into Sand and Blood Stance without the dance

*Part of the [project docs](README.md); the [main README](../README.md) covers building, running and maintaining the project.*

The Build maker (PoE 2) tab lists these ways in on the cards of skills that a stance strengthens ([build-maker-poe2.md](build-maker-poe2.md)); its figures count Blood Stance for Cyclone only ("Passives with options, and Master at Arms" there). The data is
`public/data/builds/stances-poe2.json` (written by hand, each entry with its poe2db.tw page and quoted stat text);
this page explains what it says. Read 2026-12-21, version 1.0.0. Where a fact comes from a guide and not the game
data, it says so.

## How the stances work

- **Ready Stance** is channelled: some sword skills, held down, leave you in it when they end. Using a skill ends it,
  except warcries, marks and Rending Dash. Many sword skills get a stronger form from it.
- **Blood** and **Sand Stance** count as Ready Stance and add more: Cyclone throws blood waves or sand disks, Blade
  Plunge leaves blood pools or sand disks, Perforate adds a blood nova or sand disks, Worldcutter blood ground or a
  wind wall. A skill benefits from one stance at a time unless you dual wield; then weapon set 1 prefers Blood and
  set 2 prefers Sand.
- **Entering them** (skill text):
  - Sand Scour: Sand Stance if it Heavy Stunned an enemy **or consumed a Frenzy Charge**.
  - Bloodied Blade: Blood Stance if it consumed Parried **or a Frenzy Charge**.
  - Gladiator's Prowess (dual swords): Blood on a blood explosion (a Parried target), Sand on a Heavy Stun. **With a
    Frenzy Charge it gives both**.
- **Standing in for them**: Sand-Ingrained and Blood-Soaked are buffs that a stance skill used outside the stance
  consumes to act as if it were in it. They are the way round the whole rotation.
- No source gives how long Blood or Sand Stance lasts. Cyclone's blood/sand enhancement lasts 6 seconds from the start
  of the spin (poe2db's Cyclone page: "Blood and Sand enhancements last 6 seconds"; a guide quoting a preview tooltip
  said 8), so a boss spin is restarted every 6 seconds and each restart uses up one Sand-Ingrained or Blood-Soaked.

## Why the usual rotation is clunky

Greentusk (off hand) → Engage applies Parried → Engage again consumes it for a Frenzy Charge → Gladiator's Prowess
spends it for both stances → Cyclone. Four presses and a weapon swap before the damage skill, and again each time the
effect runs out. Every step exists only to make Parried or a Frenzy Charge.

## Routes with fewer presses

From fewest presses up. "Ingrained" routes don't enter the stance, so Champion of Sarn / Champion of Theopolis and
Master of the Arena (which trigger on *entering* a stance) stay off with them.

1. **Hiltless (two-hand sword): "You are Blood-Soaked."** Every blood-stance effect with no stance at all, for 8% of
   maximum Life per attack (as Blood Loss). Two-handed, so one stance's benefit at a time: Blood only. Whether the
   buff stays after a skill consumes it isn't stated; the wording reads as permanent. Check it in game first: if it
   holds, this alone is the automatic blood Cyclone.
2. **Sand and Death + an outside Blind (the user's idea, and it works on paper).** Sand and Death on the damage skill
   (Cyclone, or any melee hit skill) gives Sand-Ingrained when it kills a Blinded enemy; the skill itself can't
   Blind, so the Blind must come from elsewhere:
   - **Vestige of Darkness** (helmet, level 65): "Enemies in your Presence are Blinded", at any life. Best fit: every
     kill near you feeds the next sand Cyclone. The Bodach's own kills don't count (not your skill's Hit).
   - **Surprise Attack on Herald of Blood**: Surprise Attack can support Herald of Blood; its explosions Blind the
     full-life enemies around each bleeding kill, ready for the next Sand and Death kill. Only full-life targets, and
     only after a first kill, so weaker than Vestige; useful before level 65. Sand and Death itself can't go on Herald
     of Blood (no Melee tag), and Herald kills don't grant Sand-Ingrained.
   - Sand Scour blinds on hit, but then it's a press again.

   Weak spot: it needs kills, so it does nothing against a single boss. Pair it with a frenzy route for bosses.
3. **Blood Reave**: the blood twin of Sand and Death (Blood-Soaked on killing a Bleeding enemy; the supported skill
   can't Bleed). The Bleeding must come from another source (Herald of Blood's explosions, another skill, gear).
   Its category differs from Sand and Death's, so one dual-wielded Cyclone could in principle hold both and earn
   both buffs (unchecked).
4. **Edge of Confluence (two-hand)**: sand disks inflict Wind Blades and 50 Wind Blades give Sand-Ingrained, so once
   sand Cyclone flies it feeds itself in packs and on bosses (+1 Wind Blade on unique targets).
5. **Elysium (one-hand)**: Sand-Ingrained after any skill used from Ready Stance. Hold any Ready skill briefly, then
   Cyclone gets sand. One extra press, no Parry or stun.
6. **Frenzy Charges instead of Parried**: each stance skill also accepts a Frenzy Charge, and Gladiator's Prowess
   turns one into both stances. Any steady Frenzy source cuts the rotation to Prowess → Cyclone. Found so far:
   Master at Arms' **Defensive Styles** (deflecting a hit gives a Frenzy Charge, once per "Recently"). poe2db's Frenzy
   Charge page wasn't reachable; other sources (on kill, on crit, gear) are still to find.
7. **Feasting Blade**: Blood Harvest gives Blood-Soaked for 10 seconds after enough leech.

A combination to try first: dual swords, Cyclone with Sand and Death, Vestige of Darkness for sand in packs, and
Gladiator's Prowess with a Frenzy source for bosses (both stances, so the Champion notables work too).

## Without the Duelist's ascendancies (a Gemling Legionnaire, for one)

The stance skills, supports and uniques are gems and items, so any class can use them. What a Mercenary loses is
Master at Arms: Defensive Styles (the free Frenzy Charge), Formative Years and Manifold Master. Whether Champion of
Sarn / Theopolis (passive ids `duelist34`, `duelist35`) are reachable from the Mercenary's start isn't on poe2db's
pages; check the tree.

So the routes that need no ascendancy carry the build:

- **Packs**: Cyclone with Sand and Death, Blinds from Vestige of Darkness (or Surprise Attack on Herald of Blood
  before level 65). Blood Reave on the same Cyclone if the Bleeding comes from elsewhere.
- **Bosses**, where nothing dies: a weapon that feeds itself. Edge of Confluence (two-hand: sand disks inflict Wind
  Blades, 50 give Sand-Ingrained, +1 on unique targets) or Hiltless (two-hand: always Blood-Soaked, if it holds).
  Dual swords instead: Elysium (Sand-Ingrained after any Ready Stance skill) with Gladiator's Prowess, but without a
  Frenzy source Prowess needs Parried and a Primed-for-Stun target again.

The Gemling's own nodes fit this (https://poe2db.tw/us/Gemling_Legionnaire): Sand and Death, Blood Reave and
Surprise Attack are Dexterity (green) supports, so a green-heavy Cyclone gets Integrated Efficiency's 6% Skill Speed
per connected green support and Gem Studded's "40% less Movement Speed Penalty from using Skills while Moving" when
green is the most numerous colour, which also eases Cyclone's and Ready Stance's slow. Implanted Gems gives +2 levels
to the sword skills (Str and Dex requirements).

## Buttons before the spin on a boss

Warcries and Marks keep Ready, Sand and Blood Stance (and Rending Dash does too), so they go *after* the stance and
before Cyclone. Every other skill ends the stance.

| Skill | What it gives the spin | Keeps the stance | Notes (poe2db page) |
|---|---|---|---|
| Whispers of the Damned | Empowered attacks gain (34-49)% of damage as extra Chaos; one per 10 enemy Power, up to 50 | yes (Warcry) | 6 s cooldown, Dex/Int, no weapon. Since 1.0.0C it empowers triggered attacks too |
| Infernal Cry | Empowers melee attacks (one per 10 Power, up to 50); Destabilises enemies 8 s | yes (Warcry) | 8 s cooldown, Str |
| Bloodhound's Mark | Blood Loss builds Heavy Stun on the marked target (300%); a Heavy Stun or death sets off a blood explosion | yes (Mark) | Blood Cyclone's Bleeding feeds it; a Heavy Stun then lets Sand Scour or Prowess enter Sand Stance |
| Rending Dash | A Frenzy Charge per kill (Rare 2, Unique 3) | yes | Kill adds on the way in, then spend the charge on Sand Scour / Bloodied Blade for the stance |
| Echoing Strikes | Spends all Frenzy Charges to Empower the next Strike with afterimages | page flag says yes, the stance rule says no | Competes with the stances for the same Frenzy Charges |
| Shock and Awe | 10 s buff: melee hits trigger Charged Bolts | page flag says yes | Needs 50 Glory; where a Mercenary would get Glory isn't on the page |

How many hits of a channelled Cyclone an Empowerment covers isn't stated; if it is one hit per Empowerment, a warcry
adds a short burst, not the whole spin. Whispers of Doom is a curse keystone, not a skill.

## Persistent buffs (Spirit) for the Vestige of Darkness setup

| Gem | Spirit | Why it fits (poe2db page) |
|---|---|---|
| Combat Frenzy | 30 | "Gain a Frenzy Charge when you Freeze, Electrocute or Pin an enemy, no more than once every (7.3-6.1) seconds". Vestige makes Physical Hits build Freeze, so a Freeze on the boss gives a Frenzy Charge every ~6 s, and Sand Scour, Bloodied Blade or Gladiator's Prowess turn it into a stance: the boss route that needs no Master at Arms and no Parry. Needs a real Freeze, not only buildup |
| Herald of Blood | 30 | Explosions on Bleeding kills; with Surprise Attack they Blind full-life packs for Sand and Death |
| Attrition | 30 | Hits against Rares and Uniques deal more the longer they have been in your Presence, up to (43-59)%, then Culling Strike. Don't count on it: players see a build whose boss lives long enough for it as short of damage, and the Build maker neither counts nor suggests it |
| Herald of Ice | 30 | Vestige's Chill and Freeze from Physical Hits lead to Shatters, which explode. A pack-clear choice in place of Herald of Blood |
| Wind Dancer | 30 | Evasion stages, Gale Force when hit. Defensive |

Left out: Eternal Rage (100 Spirit; Raging Cry on a warcry gives Rage per use, which is enough without constant
regeneration), Berserk (the user finds the degeneration too much), the Companion boar, Trinity (100 Spirit, needs
elemental hits; a physical Cyclone only feeds it through its quality's conversion).

## Open questions (check in game)

- Does Hiltless's Blood-Soaked stay after being consumed?
- Does Gladiator's Prowess with a Frenzy Charge enter both stances without hitting anything? (The Frenzy line was read
  from a summary of its page.)
- Do Sand-Ingrained and Blood-Soaked work together when not dual wielding (two buffs, one stance rule)?
- Greentusk in the main hand: "All Hits count as Consuming the Parried Debuff" — does that also fire Engage's
  explosion and Frenzy Charge?
- Engage's Frenzy Charges: 1 (1.0 data) or 2 (preview tooltip)?
- Vestige of Darkness's Presence radius and Blind duration.
- Sand Stance / Blood Stance durations.

## Sources

poe2db.tw pages, one per entry in the data file (Ready_Stance, Sand-Ingrained, Blood-Soaked, Sand_Scour,
Bloodied_Blade, Gladiators_Prowess, Engage, Sand_and_Death, Blood_Reave, Surprise_Attack, Herald_of_Blood,
Vestige_of_Darkness, Greentusk, Elysium, Edge_of_Confluence, Hiltless, Feasting_Blade, Master_at_Arms,
Defensive_Styles, Champion_of_Sarn, Champion_of_Theopolis). Guides used only where named:
[guides-factory.com](https://guides-factory.com/guides/poe2-duelist-class-guide),
[poecaddy.com](https://poecaddy.com/blog/path-of-exile-2-duelist-1-0). poewiki.net (PoE 2) refused automated reads.

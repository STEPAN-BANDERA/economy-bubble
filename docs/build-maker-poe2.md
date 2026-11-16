# How the Build maker (PoE 2) works

*Part of the [project docs](README.md); the [main README](../README.md) covers building, running and maintaining the project.*

The player chooses what they know (a skill, a class, a damage type, or nothing) and gets whole builds in seconds:
supports, gear, passive tree, ascendancy and Spirit buffs. Any piece of a card can be left out, and that build alone is
planned again. A slider shows the tree point by point, in an order it can be taken. **What people play** lists
poe.ninja's ten most played ascendancies.

| File | What it does |
|---|---|
| `scripts/build_poe2_builds.py` | builds the data (`npm run builds2:build`) |
| `scripts/mechanics_poe2.py` | reads PoE 2 stat lines: a layer over PoE 1's `mechanics_vocabulary.py`, which it never changes |
| `public/build2gen.js` | the engine: a build's figures from its pieces, and the planner of one build |
| `public/build2search.js` | from the limits to the cards: quick pass, which get a full plan |
| `public/build2-worker.js`, `public/build2maker.js` | the worker, and the tab |
| `public/build2resources.js` | charges, Rage and Infusions: what comes in and what is spent |
| `scripts/check_poe2_plans_with_pob.mjs`, `scripts/check_poe2_codes.mjs` | comparisons with Path of Building (below) |
| `scripts/test_builds_poe2.mjs`, `scripts/test_mechanics_poe2.py` | the tests (`npm run test:builds2`) |

It has its own engine because the games' rules differ (below). It shares the tree planner (`buildtree.js`), the tree view
(`buildtreeview.js`) and the support type rules (`buildgen.js`).

## The data

`public/data/builds/mechanics-poe2.json` (skills, supports, buffs, uniques), `tree-poe2.json` (GGG's tree export), `lines-poe2.json` (what each line of a pasted item means) and
`public/data/craft/gear-poe2.json` (bases, and affixes at three item levels from Craft of Exile's PoE 2 data, traps' from the wiki; not committed,
like the rest of `craft/`, and without it builds are planned without gear).

A line that can't be read whole is unread: it counts for nothing and the card lists it. On 2026-12-26 (version 1.0.1)
202 of 498 uniques, 213 of 579 supports and all but 503 lines of the tree were read whole (`npm run report:builds2`); what is unread is mostly about
things a plan leaves out. Many ascendancy lines are among them, so **an ascendancy scores by what could be read of it**, and the page says when points are left to place.

A line about a mechanic the plans leave out, and that only ever helps, is understood and not reported (`UNCOUNTED`). A
unique's random line ("+4 to Level of a random Curse") becomes one unread line starting "Random:". A unique whose line
is a keystone's name gets that keystone's text.

Gems that left the game are dropped by the wiki's marks (`removed_gems`): until 2026-12-25 the data held 102 supports, three curses and
a trigger gem that nobody can get any more. Two tables correct marks that the patch notes contradict.

### How often a skill hits

A use is one hit unless the skill says otherwise: of projectiles fired at the same time only one can hit a target, those fired in
sequence all can ([wiki](https://www.poe2wiki.net/wiki/Projectile)). The tables behind `hit_figures` hold the exceptions:

- `STAGED_SKILLS`, `SEQUENCE_SKILLS`: a channel's hits over all the uses it takes, with the wind-up and release the game files give.
  The release is counted whole, but for Flameblast and Gathering Storm (`CANCELLED_RECOVERY`), whose recovery is taken as cut short, by a dodge roll for
  example, at no cost in time: assumed, not measured.
- `LASTING_SKILLS`: only one can exist (Firestorm, Rain of Arrows), so using it faster adds nothing.
- `SPREAD_SKILLS`: several of a spread can hit one enemy. All count at their most, from right beside the boss: all 12 of Ethereal Knives' (16 with two daggers), all 5
  of Freezing Shards' and all 20 of Whirling Blades', though those fly in every direction. Whoever hits with fewer can lower the number in Path of Building.
- `FREE_REPEATS`: Freezing Salvo's Seals.
- `GATHERING_SKILLS`: ten Embers of Ember Fusillade gather, then fly 1.3 seconds after the last cast. The next ten are counted from there; what you cast in that wait isn't.
- `LANDED_SHARES`: 6 of 10 full charges of Flameblast reach the boss (judged), as you stand in the middle of the blast. 3 of 4 delayed explosions of Ice Shards and
  Siege Cascade do, and a quarter of Hailstorm Rounds' bolts, by area.
- `PART_SKILLS`: attacks whose damage isn't in the first part of their text (below).
- `bonuses_missing`: an arrow or bolt that explodes has two parts in the game files, the projectile and the explosion, and we count the projectile's hit alone. Bonuses
  to area damage do nothing for it (Concentrated Area included), as in Path of Building. A grenade's explosion is both at once and takes both bonuses in full; the swing
  of Falling Thunder or Charged Slash takes none for projectiles. Whether the explosion hits the same target again no source says: it isn't counted.
- `SET_UPS`: a second way to use a skill, planned as a skill of its own. "Flameblast on a Solar Orb" centres the blast on an orb put on the boss
  ([wiki](https://www.poe2wiki.net/wiki/Solar_Orb)), so every blast counts. It needs a Pyrophyte Staff, whose base grants the orb, takes 0.8 of every 10
  seconds, and counts the boss as ignited for half the fight (judged: only enemies very close to the orb are; the burn's damage and the orb's own pulses
  aren't counted). Plain Flameblast stays beside it, so calibration can compare both with what people play.

Where hits land needs a boss's size and distance, and no source has them: `BOSS_RADIUS` (1 metre) and `THROW_DISTANCE` (4 metres) are
our estimates, and the card says when they were used. `UNCOUNTED_HITS` lists the skills that do more by an amount no source gives: their
damage is the least they do, and the card says why.

Judged numbers are in tables in the builder, each with its reason: `BUFF_JUDGEMENTS` (what a Spirit buff averages),
`SITUATIONAL_SKILLS` (skills that need Glory, a corpse, a frozen enemy...: planned only when named), `STAGED_SKILLS`,
`HIDDEN_COST_PASSIVES` (passives with a price the engine can't count) and `HARMLESS_UNIQUE_LINES` (unread lines that only help).

### Crossbow ammunition and other parts of a gem's text

An ammunition gem loads the clip; a second skill of the game files fires it. `PART_SKILLS` names the part of the text that deals the damage and its place in the game
files, which give the damage of every level and the firing speed. The builder stops when the two disagree.

- **Reloading** (`reloadOf`): a clip is fired at the skill's speed, then loaded once. The time is the crossbow's own ([wiki](https://www.poe2wiki.net/wiki/Reload)), shortened by
  attack speed and reload speed added together, and by the crossbow's own attack speed ([wiki](https://www.poe2wiki.net/wiki/Attack_speed)). Additional bolts, bolts that cost none and
  immediate reloads count. Only ammunition reloads: grenades and totems don't.
- **[Fresh Clip](https://www.poe2wiki.net/wiki/Fresh_Clip) and Rapid Clip** count every bolt loaded in their seconds, over several reloads; a bolt that cost nothing isn't one.
- **[Merging](https://www.poe2wiki.net/wiki/Merging)**: the fragments of one shot are one larger hit. 3 in 4 hit the boss (judged; a player reports that most do from right beside it).
- Hailstorm Rounds fires its whole clip at once and loads bolt by bolt.
- Only by name, as they can't be used all the time: Elemental Sundering, Frozen Locus, Tempest Bell.
- What a card says "at least" for: explosions of Explosive Shot and beams of Galvanic Rounds (no source says whether they hit the same enemy), Heat, damage against Frozen,
  Immobilised or Armour Broken enemies, Glacial Bolt's walls, Stormblast Bolts set off by another skill.

The attack and spell gems still not planned are in `LEFT_OUT_SKILLS`, each with why, and the page lists them. The builder prints a new gem that is in neither place, and the page
shows it as "not looked at yet".

## Bleeding

A player reports that before 1.0 Plasma Blast was played for its bleeding and reached the damage over time cap (their report, not a measurement).
Our plans used to ignite with it instead, because of four gaps, all closed:

- What it is made of: "Elemental Damage also Contributes to Bleeding Magnitude" (Wildwood Persistence), and the same for fire or cold alone.
  Blistering Bond's bleeding is still counted as physical, though it deals fire damage.
- What starts it: "The final bolt of Crossbow Attacks inflicts Bleeding on Hit" is one bolt in a clip, so every shot of Plasma Blast. It is a Bloodforged
  modifier: a [Bloodvial of Komaki](https://www.poe2wiki.net/wiki/Forgemark) replaces a weapon's suffix with one of a small pool at random. The builder
  offers the three in `BLOODFORGED`, and the card says when a plan has one.
- [Aggravated](https://www.poe2wiki.net/wiki/Bleeding) bleeding deals twice as much; a chance to aggravate counts for its share. A moving target
  bleeds as much more too, which isn't counted: a boss often stands. Crimson Assault's one second is counted against it.
- An ailment that "deals damage faster" also ends sooner, so it only adds where the next one starts before it would have ended.

- Critical hits: only the strongest bleeding or ignite runs, so a critical hit's isn't replaced by the weaker ones after it (`ailmentDps`). "With
  Critical Hits" magnitudes and aggravating on a critical hit (The Smiling Knight) belong to those alone. For the same reason an ailment with a
  small chance no longer counts overlapping hits as more time. A fight starts with nothing running, so how likely one runs is averaged over its
  30 seconds (`shareOverFight`): a rare critical hit's bleeding comes late, and counting it from the start gave some crossbow builds a fifth too much. Maligaro's Virtuosity fixes the bonus at 250%.
- A bleeding plan is made again around each unique that aggravates (`withAggravatingUnique`), as those pay only once the passives go for it.

The player's pre-1.0 recipe, for comparison: Blood Mage aggravating with critical hits, a crossbow with three flat elemental modifiers, critical hit
chance and +5 projectile levels, a +3 amulet, Maligaro's Virtuosity, critical and damaging ailment passives, and a jewel with ailment magnitude on
critical hits and 60% increased effect of its prefixes or suffixes. Its critical passives are gone, today's Blood Mage has nothing that aggravates or
lets elements make bleeding. The jewel's 60% is [Potent Liquid Ferocity](https://www.poe2wiki.net/wiki/Potent_Liquid_Ferocity)'s, still in 1.0:
"(40-60)% increased Effect of Prefixes" as a suffix, or the reverse. Best in slot plans may use it on their jewels (`FEROCITY`), at 50% and with one
of the four modifiers given up for it. The jewel is chosen again for the finished tree, counted in every socket at once (`refitJewels`). Potent Liquid Contempt's "+1 Prefix Modifier allowed" isn't used: an item takes one crafted modifier.

One kind of damage over time counts for at most 2^31 - 1 a minute, 35.8 million a second. [A player's test](https://www.poe-vault.com/poe2/news/poe2-dot-cap-found-breaks-ignite-damage)
before 1.0 found that an ignite above it deals nothing, so a card near it warns. Whether 1.0 changed that, and whether several kinds count together, isn't known.

Path of Building doesn't read the final bolt line and shows no bleeding for it. With "100% chance to inflict Bleeding on Hit" in its place it finds
13.0 million a second for our Ritualist plan with the best gear, and we 17.4 (x1.34): the gap of the average hit itself, x1.40 (`npm run check:pob2 -- "Plasma Blast/Ritualist"`).

## The rules, from poe2wiki.net

- Level 92: 91 points and 24 from quests, 8 ascendancy points, 100 Spirit from quests, gem level 20.
- Life 28 + 12 a level + 2 per Strength; mana 34 + 4 a level + 2 per Intelligence, 4% regenerated a second; accuracy 6 a
  level + 6 per Dexterity.
- Chance to hit 1.25 A / (A + 0.3 E), between 5% and 100%. Armour takes A / (A + 10 x hit) off, 90% at most. Deflecting:
  (1 - accuracy / (accuracy + 0.12 x rating)) x 150%, 95% at most, and prevents 40% of the hit. Block stops at 50%.
- "+5 to Level of all Spell Skills": the wiki's tables end at gem level 20, so 21 to 40 come from the game files (`HigherLevels`): the
  column that holds the wiki's number at level 20 gives the others. Path of Building has the same numbers. A spell gains about 14% base
  damage a level, an attack 3% to 8%.
- Converting energy shield to mana (Eldritch Battery) or evasion to armour (Iron Reflexes) moves the base amount, so only the increases of
  what it became count. "Gain 10% of maximum Life as Extra maximum Energy Shield" is taken of base life (as Path of Building does).
- Inevitable Critical Hits: every hit crits; half the bonus is gone after one failed roll, all of it after two.
- Mageblood: `LEGACIES` has what each legacy gives (`withLegacies` in `public/linereader2.js` puts it in a pasted one's lines). A repeated one counts once and raises the effect of all.
- Damage gained as extra comes first, then conversion, then every modifier, by the type the damage has become.
- A critical hit adds 100% to start with. Poison: 20% of the physical and chaos hit a second for 4 s, one at a time. Bleeding:
  30% of the physical hit a second, 8 s on monsters. Both scale with the hit and with magnitude only.
- Chaos damage takes twice as much energy shield. Elemental resistances start at -60% in the endgame and stop at 75%.
- Five supports, no two of one category; a Lineage support only when the player allows them.
- Leech: a share of the damage the enemy takes, over one second; only the strongest leech recovers at a time, and a hit counts up to
  40,000. A level 82 monster resists 93.16% of it (game files, in hundredths of a percent).
- Mana flask: the best base's 310 mana over 3 seconds, seven uses (game files), before its modifiers.
- A level 82 monster's damage, evasion, accuracy and armour come from the game files.

- Quality on armour and on a weapon's physical damage multiplies ([wiki](https://www.poe2wiki.net/wiki/Quality)); rares are planned with 20%.
- Two affixes of one item with the same "more" stat (a staff's two spell damage prefixes) add up before they multiply.
- Some attack skills add a fixed time to every use that speed doesn't shorten (`extraTime`: Sunder 0.7 s, Boneshatter 0.45 s). It
  comes from an unnamed column of the game files (`EXTRA_TIME_COLUMN`); the builder stops if known values are no longer there.
- The campaign's permanent rewards count ([wiki](https://www.poe2wiki.net/wiki/List_of_quest_rewards)); where there is a choice the plan
  takes the one that raises its score, and the card names it.

Some lines change what one worn item gives (Stone Skin, Stalking Panther, Smith's Masterwork, "from Equipped Shield"). The
engine keeps each armour piece's own defences and applies those lines after the rest (`withGearRules`).

## What the plans assume (ours, not measured)

The constants at the top of `build2gen.js`, each with its reason: the boss resists 50% elemental and 30% chaos;
toughness is measured with a hit of five times a level 82 monster's, one type at a time; evading, deflecting and blocking count for
half their average; conditions count by `CONDITION_UPTIME`, and one that isn't there
never counts. The score is damage and toughness multiplied, weighed by the slider, and lowered for
missing attributes and resistances short of their maximum.

Mana is counted over a 30 second boss fight in which nothing dies: regeneration, leech, the flask's charges and the pool
itself. A build deals the share of its damage that this pays for; the card also says what it deals while the mana lasts.

## What the boss suffers

- **Curse**: one, and one more for each line that allows it, at the gem level (14 to 20) that suits the build, picked when it raises the score. A boss takes half its effect
  ([wiki](https://www.poe2wiki.net/wiki/Curse)). Casting it again whenever it runs out costs time and mana, the first seconds of the fight go
  without it, and its Intelligence counts as a requirement. Only curses that lower resistances or armour are planned.
  Through **Blasphemy** a curse is an aura: 60 Spirit instead of the cast, 41% weaker, and counted for 75% of the fight (judged: the boss has to stay near).
  The planner tries the aura and the buffs both ways round, since they want the same Spirit.
- **Exposure**: 30% off the elemental resistances, half on a boss ([wiki](https://www.poe2wiki.net/wiki/Exposure)). Counted when the skill, a
  passive or a unique applies it always, or a support does on shocking.
- **Shock**: 20% more damage taken for 8 seconds, with a chance that grows with the hit
  ([wiki](https://www.poe2wiki.net/wiki/Shock)). The boss's threshold is the game files' `AilmentThreshold` (71,303 at level 82); the wiki's own
  table is from an older patch. Its pages disagree on whether the hit counts before or after resistances: after is used, the lower. No source
  found gives uniques a threshold multiplier; if there is one, bosses are shocked less than shown.

- **Ignite**: 20% of the hit's fire damage a second for 5 seconds, only one at a time. Its chance is the Flammability on the boss: 20% for a hit as
  large as its ailment threshold, added up over 8 seconds of hits ([Ignite](https://www.poe2wiki.net/wiki/Ignite),
  [Flammability](https://www.poe2wiki.net/wiki/Flammability)). The average hit's ignite is counted, though the strongest burns.
- **Broken armour**: hits take armour off until none is left, then it stays gone for 15 seconds and physical hits deal 25% more
  ([wiki](https://www.poe2wiki.net/wiki/Fully_Broken_Armour)). Then it starts over. Counted where the skill, a support or a passive says how much a hit breaks.
- **Withered**: 5% more damage over time a stack, 10 at most ([wiki](https://www.poe2wiki.net/wiki/Withered)); a tenth is taken off for the first seconds.
  Withering Presence is counted for 75% of the fight.
- **Blind** (20% less accuracy and evasion, [wiki](https://www.poe2wiki.net/wiki/Blind)) and **Maim** (15% less evasion,
  [wiki](https://www.poe2wiki.net/wiki/Maim)), 4 seconds each: your attacks hit more often and the boss's less.
- **Chill** only for lines "against Chilled Enemies": a hit has to deal cold damage worth 30% of the threshold ([wiki](https://www.poe2wiki.net/wiki/Chill)).
- **Not counted**: Freeze, Electrocute, Stun, Pin and Daze, as no source found says how much build-up a boss takes; what a Mark does when one of them happens;
  Impale, since a skill that inflicts it can't take it out again ([wiki](https://www.poe2wiki.net/wiki/Impale)) and only one skill attacks; Critical
  Weakness; armour broken below nothing; compounding ignites (Incinerate, Flame Breath); exposure from ignites and freezes.

Shock, broken armour and Withered are all "increased damage taken", so they add up.

Resistances can go below zero this way, but penetration stops at zero.

## The endgame bar

A player's bar (2026-12-24): 2,000 life and 500,000 damage a second on one target (`ENDGAME_BAR`). Energy shield counts
towards the life, so a Chaos Inoculation build passes on its energy shield. A card says whether the build reaches it with the chosen gear and what it lacks; ready builds are listed first. A skill in
`UNCOUNTED_HITS` that falls short gets "can't tell", and one that gets there by our
estimate of its hits says so and is listed after the sure ones. It doesn't change the score.

## How a build is planned

1. **Quick pass**: every skill and weapon the limits leave gets gear and supports (about 25 ms), then each ascendancy's own passives.
2. **Full plans** for the best 24, at most two per skill and four per ascendancy unless chosen, and half per weapon: ascendancy, tree
   and jewels, then gear, supports and buffs again, twice; uniques at the end, each only if it beats the rare by 2%.

A planner that takes one step at a time never starts on a build whose pieces are worth nothing alone, and can commit too early to one that is. So
each full plan is made from more than one start and the best is kept (`fullPlan2`): the usual one; one that takes a passive with a rule in words
only on its way to another (`ignoresRules`, skipped when the first plan took none); one that chooses the ascendancy in the second round (`lateAscendancy`); one
without the supports that forbid ignites, when the first plan has one (`leavingOutStarts`: a Comet took 1.2 million damage a second from 0.66), and likewise one without Heavy Buffer; and, for weapons with a Bloodforged modifier that inflicts an ailment, one that starts as if every hit did.
The tree planner shared with PoE 1 measures an effect by its number, so rules without one are given the number 1 (`withRulesCounted`).
The quick pass scores an ascendancy that lets elements make bleeding as such a build too (`quickAilmentScore`), or it would never get a full plan.

Smith of Kitava is also tried with a normal body armour as a whole, since its price comes first and its gains points later.

Bonuses that build up over a long fight aren't counted. Attrition isn't even suggested (`BUFFS_LEFT_OUT`): a build whose boss
lives long enough for it is short of damage.

A drawback that is read but that the engine has no use for ("Deal no Elemental Damage") is a hidden price too (`UNCOUNTED_PRICES` in the
builder): when the engine learns to count one, take it off that list.

The planner never takes a piece with a hidden price by itself: a keystone with unread text, a passive in
`HIDDEN_COST_PASSIVES`, or a support or unique marked `hiddenCost` (a cooldown, a Combo cost, an unread line not known to be harmless). The player can still insist on a unique. Prices and poe.ninja's numbers never enter a plan.

## Defence

Toughness is what a build takes before it falls (life, energy shield and the rest, over the share of a hit that gets through), a little more with what comes back.
The card also shows the largest single hit of each type survived from full life, energy shield and mana, nothing evaded, blocked or deflected (`largestHits`), and what comes back each second.

- **Taken as another type** (`takenOfHit`): each portion of a hit is resisted, or reduced by armour, as what it has become. Of chaos damage, energy shield absorbs half as much.
- **Mana before life** (`lifeWithMana`, [wiki](https://www.poe2wiki.net/wiki/Mind_Over_Matter)): the skill spends the mana too, so half the pool counts (judged), and less by the share of its cost
  a build can't pay.
- **[Runic Ward](https://www.poe2wiki.net/wiki/Runic_Ward)** takes damage after life, and 5% of it comes back a second. What it does as a cost, or on Low Runic Ward, isn't counted.
- **Recharge** (`rechargeShare`): 12.5% of energy shield a second, 4 seconds after the last hit. It counts for a third of the fight (judged); with another delay d for (1/3)^(d/4) of it,
  as pauses twice as long are that much rarer again.
- **[Recoup](https://www.poe2wiki.net/wiki/Recoup)** gives a share of a hit back over 8 seconds. Only the first second of it counts, and in full only for a build that lives through two reference
  hits: it helps nobody the hit kills, and is worth less than what comes back at once (a player's judgement, as for PoE 1). Recouped mana isn't counted.
- **Life for each enemy hit** counts for attacks you make yourself; damage a totem takes for you half the time (judged).
- Left out: **[Guard](https://www.poe2wiki.net/wiki/Guard)** (seconds of it, from flasks, stuns or blocks whose timing no source gives); **[Parry](https://www.poe2wiki.net/wiki/Parry)** (you stop attacking for
  it, and the boss has to strike first; the 50% more attack damage it opens lasts 2 seconds and is spent by the skill that follows, such as Engage); less damage from
  critical hits, projectiles or ailments, as no source says how many of a boss's hits those are; "Life Recovery rate".

Path of Building works out the largest hits too. On 2026-12-25 ours matched within 2% for physical and chaos damage in the two of ten plans without Runic Influx, and energy shield recharge within 3% in all.
What differs is on purpose: their boss penetrates 3% elemental resistance (1.12 times), and they don't count Runic Influx: the average toughness takes the middle
of its 40% to 10%, the largest hit survived the 10% that is always there (1.11 times).

`npm run report:builds2` ends with the stats the reader knows and the engine has no use for, so none is dropped without anyone noticing.

## Hits that supports add

Some supports make the skill set off one of their own (Fan the Flames, Living Lightning...). The wiki heads that part of the text, and `gem_sections` cuts it off there: until
2026-12-25 its lines were read as the main skill's, such as Armour Implosion's 50% more damage. `joined_lines` puts back together lines that the wiki breaks in two.

`SUPPORT_HITS` (`scripts/build_poe2_builds.py`) names those that are counted, with what sets each off and how much of it reaches one boss; the engine (`addGrantedHits`) takes them like the
hits an ascendancy adds: after their cooldown, at the next event, with the build's passives and gear and none of the other supports. In five plans tried they added 0% to 8%, against 13% to 26% for a
support the planner picks. Every other such support carries its reason (`SUPPORT_HITS_LEFT_OUT`), and the card shows it.

**Detonate Dead** is counted with a normal monster's corpse. On a boss without other monsters you would blow up your own minions (Sacrifice, Sacrificial Lamb II), with about a third of the Life. That isn't
planned yet: no source says what becomes of a living minion.

## Not counted

Freeze and the other build-ups, Impale, defensive curses, charms, unique flasks, the runes and soul cores listed under "Runes, soul cores and idols",
skills split over two weapon sets, projectiles that return, Combo supports (Combo Finisher, Culmination) and most of the [Duelist's stances](poe2-stances.md) (below) aren't
in the figures; what is left out of charges, forms, minions, totems and triggers is listed in their sections below. The attributes that other skills' supports ask for aren't known. There is no value plan,
Path of Building import, and real characters' damage is far above ours ("Players' builds" below).

## What a build keeps up

"Against Bleeding Enemies", "if you've dealt a Critical Hit Recently": such a line counts for the share of the fight its condition holds.
`scripts/mechanics_poe2.py` (`CONDITION_CLAUSES`) gives each wording an id, and `public/build2gen.js` a share:

| Decided by | Conditions |
|---|---|
| The skill and weapon (`skillUptimes`) | channelling, Shapeshifted, attacked or cast a spell recently, a martial weapon, walking and standing still |
| The build's own figures (`figureUptimes`) | hit, crit or shocked recently, leeching, energy shield left, mana flask used, boss shocked, ignited, chilled, poisoned, bleeding, cursed, exposed, blinded, maimed, with broken armour or an ailment; affected by a Herald |
| Judgement (`CONDITION_UPTIME`) | full life (30%), hit recently (40%), boss on low life (30%), life flask (30%), Surrounded (never: there is one boss) |

The figures and the shares depend on each other, so they are worked out again until they agree, starting from nothing kept up. "Recently" is
4 seconds ([wiki](https://www.poe2wiki.net/wiki/Recently)). Judged, with no source: 30% of the fight on the move, with skills the game files mark
`UsableWhileMoving`; energy shield left for half of it. The card lists every condition that counts for part of the fight.

Not counted yet: Immobilised, Dazed and Pinned enemies, sprinting, distances, and lines on
flags ("Immune to Chill while ..."). `npm run report:builds2` lists the wordings still unknown.

Until 2026-12-25 "while Channelling", "while Leeching" and "if you've cast a Spell Recently" counted for every build, and the conditions about
shock, poison, bleeding and crits for none.

## Charges, Rage, Infusions and forms

`public/build2resources.js` works out what a build gains and spends over the fight, and `build2gen.js` counts lines "per charge", "if you've
consumed" and Rage by it. What pays for it can be the main skill itself, a passive, or a second skill pressed now and then (`helpers`, the card's
"Used beside it"), whose cast time is taken from the main skill. A skill that needs a charge is used no faster than charges come.

Left out: Barrage, Charged Staff, Pinnacle of Power, Engage and Combat Frenzy as sources; Snap; what an Infusion does to Ball Lightning, Frost
Darts, Ember Fusillade and Fireball; Lunar Blessing, Walking Calamity, Ferocious Roar; charges gained by culling or by being hit;
Rage lost while none is gained; a curse's cast in a form.

## Accuracy with two weapons

Accuracy on a weapon counts for that weapon alone, so with two of them a hit gets the average of the two (`otherHandsAccuracy`), not the sum.

## Aftershocks, Ancestral Boosts, Warcries and banners

- **Aftershock**: a slam deals its damage again in the same place a moment later ([wiki](https://www.poe2wiki.net/wiki/Aftershock)). The chances add up, past
  100% too ("Surpassing", on every source in the page's patch history); three quarters land (judged: the boss may have moved), and 40% weaker for the skills that say so. A slam that throws its aftershocks ahead and
  to the sides isn't counted for them.
- **Ancestral Boost**: 30% more damage for a boosted slam or spell; a strike is repeated by two spirits at half damage, and one of them is counted, as they
  look for other enemies first ([wiki](https://www.poe2wiki.net/wiki/Ancestral_Boost)). "Once every 4 seconds" is shared over the uses.
- **Warcries** (`WARCRIES`: Infernal Cry, Seismic Cry, Arctic Howl for the Wolf): a helper beside the main skill. A boss's 20 Power empowers two attacks
  (four with Arctic Howl), and the shout costs its use time and 8 second cooldown. Two attacks in eight seconds rarely pay for that, so the planner
  takes one mostly for slow slams with passives that shorten the cooldown (Earthquake). Skipping it with an Endurance Charge isn't counted.
- **Banners** (War, Defiance, Dread): 100 Glory, 10 from each attack hit on a boss, for 10 seconds, and Glory keeps coming meanwhile
  ([War Banner](https://www.poe2wiki.net/wiki/War_Banner), [Glory](https://www.poe2wiki.net/wiki/Glory)). A build that hits once a second nearly always
  has one; you stand by it for 75% of the fight (judged). Placing it costs half a second.
- **Heralds** act on kills, which a lone boss doesn't give, so only Herald of Blood's bleeding bonus counts by itself. Lines "while affected by" a Herald count when the
  build has it.

## Skills that items grant

`skills_of_items` reads the wiki's `inherent_skills` table: what each base and unique grants. Such a skill reserves no Spirit
([wiki](https://www.poe2wiki.net/wiki/Granted_skill)) and is counted at level 20, which a Perfect Flux gives it.

- **Caster weapons and sceptres**: a rare is tried on every base that grants something counted (`grantingBases`).
  - *Dueling Wand, [Spellslinger](https://www.poe2wiki.net/wiki/Spellslinger)*: each spell cast gives 20 Energy for a second of its base cast time, and 57% more of
    it at level 20; the socketed spell costs 100 for a second of its own. No supports on it, its mana is paid. Infusions from a triggered Living Bomb or Snap aren't
    counted, so it does at least this much.
  - *Chiming Staff, Sigil of Power*: 14% more spell damage a Stage, up to 4, one for each half of the maximum mana spent. The average over its 11.9 seconds, standing in it for
    75% (judged).
  - *Roaring Staff, Unleash*: a spell repeats twice, every second plus 10.1 cast times, for 0.75 seconds of casting.
  - *Sceptres*: Purity of Fire, Cold and Lightning, and Transience.
- **Spells to plan a build around** (`GRANTED_SPELLS`): Firebolt, Chaos Bolt, Lightning Bolt, Freezing Shards, Bone Blast, Enervating Nova and Reap, each only with its own base.
- **Lament, Portent and Absent Amulets** grant a random persistent buff of 30, 60 or 100 Spirit, reserve nothing for it, and have a prefix, a suffix or both less
  ([wiki](https://www.poe2wiki.net/wiki/Lament_Amulet)). Each is tried with every buff and trigger gem we count, and the Spirit that frees goes to others. The plan names the buff
  to look for; finding it is luck. Not used for "Starting out" gear.
- **Uniques**: buffs they grant count the same way, and Radiant Grief's Radiance keeps a near boss ignited 75% of the time (judged). Its burn isn't counted.

Not counted: Discipline (added after every increase), Malice, Fulmination, Heart of Ice, Consecrate, Galvanic Field, Mana Drain, Power Siphon, Wither, Shard of Winter, Crushing
Earth, Soulrend, buffs we list without figures (Trinity, Archmage, Ghost Dance...), and most skills only one unique grants.

## Two weapons and weapon sets

A skill's own text says what a second weapon does (`dual_wielding` in the builder): both hands hit in one use (Cyclone, Boneshatter, Viper
Strike...), with the loss of damage or speed the skill names, or the hands take turns and damage, speed and crit are averaged. Only a second
weapon of the same class is planned; the second hits of "First Attack Hits separately" skills aren't counted.

The tree's 115 points already include the 24 weapon-set points, all spent on the one set the plan uses. Splitting skills over two sets isn't modelled.

## Minions, totems and triggered skills

- **Minions** (`MINION_SKILLS`: Skeletal Sniper, Reaver, Brute, Arsonist): damage, speed and crit from the game files' monsters at the gem's level.
  As many as the Spirit left after buffs pays for, a fraction included, attacking `PROXY_UPTIME` (75%, judged) of the fight. Of the character's
  lines only those about minions and "Allies in your Presence" (75% of the time) count, and supports only for the minion. Left out: mages, Cleric,
  Zombies, Spirits, spectres, Command skills, a minion's own life and death. A plan also starts once without Chaos Inoculation, which ends an Infernalist's
  Spirit for each 25 life.
- **A sceptre's Spirit**: 100 of its own (the game files' `ItemSpirit`), and "increased Spirit" on it raises only that (`sceptreSpirit`). Until 2026-12-25
  the 100 were missing and the increase counted for all Spirit, which gave some minion plans up to a third too many minions.
- **Companions** ([wiki](https://www.poe2wiki.net/wiki/Companion)): Wolf Pack is planned as a main skill (60 Spirit once, six wolves at gem level 20, `PACKS`) and can be kept
  beside another one with Loyalty, which costs no Spirit. Beside it: lines with a companion, an ally or minions "in your Presence" hold 75% of the time; a
  tenth of the damage from hits goes to a wolf first, at most what one has life for (the game files' `AllyLife` times its multiplier); Inspiring Ally gives you the
  companions' increased damage. Its own damage isn't counted (about 1,000 a second without supports). Forced on six builds it cost 1 to 17% of the score against the buffs it
  replaced, so the planner seldom takes it. In a pasted code any companion counts as near you, but only Wolf Pack takes damage for you. Left out: other companions
  (the wiki's tables have no Spirit cost for them, or they are tamed beasts), a second companion (Trusted Kinship), damage taken from deflected hits.
- **Totems** (`TOTEM_SKILLS`: Artillery and Siege Ballista, Shockwave Totem): the attack the totem makes, up to the totem limit, the same 75%.
  The character's leech, Rage and "hit recently" don't come from them. Left out: Dark and Burning Effigy, totems that use a socketed skill,
  Shockwave Totem's second hit, a doubled limit.
- **Triggers** (`TRIGGER_GEMS`: Cast on Critical, Cast on Elemental Ailment, the Smith of Kitava's Fire Spell on Hit): one spell set off beside the
  main skill. It needs 1 Energy per 10 ms of cast time (game files); a crit or hit gives a boss's Power of 20 times the share of its
  ailment threshold the hit deals, at most all of it, and what one event gives past the full mark is lost
  ([Energy](https://www.poe2wiki.net/wiki/Energy), [Power](https://www.poe2wiki.net/wiki/Power)). The spell uses the build's passives and gear,
  no supports, and its mana is paid. Cast on Elemental Ailment counts shocks only. Left out: Invocations and gems fed by blocks, dodge rolls,
  charms or kills, Mjölner's, and several spells in one gem. On one boss this gives a few triggers in ten seconds, so an attack or spell build
  seldom gains from it: Cast on Critical added 1,000 to 4,000 damage a second to builds with over 300,000, for all 100 Spirit. The planner takes one
  only when it raises the score by 2% (none of 190 varied plans did), or when the player ticks the box that asks for one.

## Ascendancy mechanics

Rules of single ascendancies, in the engine (`withOwnRules`, `darknessFigures`, `addGrantedHits`...) or, whole lines, in `ASCENDANCY_LINES`
(`scripts/mechanics_poe2.py`), where each judged number has its reason. A boss fight is 30 seconds and starts with nothing gathered.

- **Valour** (Knight): 1% more Armour and Evasion Rating each, 40 at most, averaged over the filling. It rules out Rage and Darkness. **Jade**: 1% less
  physical damage taken each, 10 at most.
- **Darkness** (Assassin, Infiltrator): what is regenerated pays for a share of the uses, each stronger by 3% a point spent. Ambushes out of Stealth and
  Shades count for nothing: a boss sees through Stealth, and Shades miss their echoes.
- **Open Weakness**: there for 40% of the fight (judged). **Unholy Might**: 30% of damage as extra chaos. **Critical Weakness** adds to the finished crit chance.
- **Hits an ascendancy adds** (`GRANTED_HITS`: Elemental Expression, Elemental Storm, Hollow Resonance) go off on crits, after their cooldown, at the build's
  own crit rate, with its passives and gear and no supports.
- **Repeats and echoes** (Now and Again): by the gem's wiki tags. A repeating skill doesn't echo as well.
- **Opened slots**: a Ritualist's third ring, and the Lich's jewel, which counts twice. Manifold Master brings one free Weapon Mastery, the best for the build.
- **Traveller's Wisdom**: the attribute passives no requirement needs give damage, defences or cost efficiency instead, whichever scores best.
- **Defence**: damage that passes the energy shield, damage taken by type, and Sorcery Ward (half of it trusted, since it must recover). Life paid for
  skills is taken from recovery, which may go below zero.

An ascendancy notable with a part that isn't counted has the reason beside it (`WHY_NOT_COUNTED` in `scripts/build_poe2_builds.py`), shown on the card.
The builder stops when one has none. The largest groups left out: minions (the Keeper of the Flame among them), the djinn, stuns and freezes on a boss, and whatever works on kills.

### Passives with options, and Master at Arms

Some ascendancy passives are a choice (Lessons in War: Redblade, Mutewind or Brinerot). The tree export has every option, so each is a passive of its own in
`tree-poe2.json`: `g` names the passive they share, `a` how a Path of Building code writes it. A plan has one of each `g`: where the tree planner takes two, it
plans again with either alone (`withOneOfEach`). An option can look best early and keep better passives out, so a plan that took one is also made without any.

- **Warbands**: a second weapon, planned as good as the one in hand, stands by the boss; throwing it costs 8% of the time. Flare, Eruption, Ice Burst, Living
  Conduits and Brinerot Arc are in `GRANTED_HITS`, with the waits and limits of their gem pages. Within 3 metres of it: three quarters of the time, judged.
- **Heat Mirage** repeats one hit of the Strike, also for a skill that hits many times: no source says the mirage repeats them all.
- **Blades of the Blackguard**: two of up to five blades hit the boss, judged.
- **Bait and Switch**: half of the hits not deflected otherwise are the "first" one, judged, and a Frenzy Charge every 12 seconds.
- **Implanted Gems** gives its two levels to skills that ask for the attribute. **Point Blank** and **Far Shot** are measured from 4 metres.
- With no figure, each with its reason in `WHY_NOT_COUNTED`: covenants, concoctions, standards, Shades, the Heist items, Wind Blades, whether one slam reaches several Tempests.
  Main-tree passives behind another passive (`unlockConstraint`, such as Master of the Arena) are still left out.

**Blood Stance** is counted for Cyclone, as a skill of its own beside the plain one (`STANCES`): a wave of 218% every 0.62 seconds, quicker with attack speed, for
the 6 seconds the enhancement lasts. Parry, Engage, then Gladiator's Prowess or Bloodied Blade takes 2 seconds each time (judged). The waves' own, bigger Bleeding isn't
counted. Hiltless ("You are Blood-Soaked") gives plain Cyclone the waves without entering. A pasted code gets the stance when it has Bloodied Blade or Gladiator's Prowess.
Not counted: Sand Stance's disks (how fast they pass the boss is in no source), and Perforate, Worldcutter, Charged Slash, Haemorrhage and Earthrend, whose
form lasts one use, so entering costs about what it gives.

### Final Strikes, Combo and Molten Fissures

**Strikes that aren't alike** (`STRIKE_SEQUENCES` in the builder): Ice Strike, Primal Strikes, Tempest Flurry, Haemorrhage and Shadow Assault are used several times in a row, Rapid
Assault stabs six times in one use, Glacial Cascade ends in a spike. A planned use is the average of them: damage, time, conversion, and what a second weapon hits. Until
2026-12-25 only the first, weakest strike counted (Rapid Assault: 78% of 702%). Crescendo ("performed twice"), Crescendo II's faster other strikes and Ancestral Crescendo change
the Final Strike's share (`strikesChanged` in the engine). Glacial Cascade's spike is taken to come up under the boss, with one of its 8 bursts. Not counted: what needs Shock, Bleeding,
Freeze or a Detonator from another skill (the spirits, the ruptures, the thaw, the spearheads), and Shades that repeat a dash. The card says so.

**Tempest Bell** beside a Strike on a Quarterstaff, one bell at a time: a Strike that hits gives one Combo (more with passives, Practiced Combo and Martial Adept), four make a bell, and your
hits ring it at most every 0.3 seconds until 10 hits or 6 seconds are over. The boss stands by it three quarters of the time (judged). It has no supports of its own, like every added hit here, so
it about breaks even beside a main skill with five; a player who gives it supports gets more. Combo Finisher, Culmination and Garukhan's Resolve aren't planned: they need another attack to build
the Combo.

**Molten Fissures** Aftershock when another Slam hits them, one Aftershock for each fissure under the target (patch 1.0.0, [poe2db](https://poe2db.tw/us/Volcanic_Fissure)). Two ways to plan it:
- *Volcanic Fissure or Fury of the Mountain as the main skill*, with a plain Slam (Earthquake, Furious Slam) used only to set the fissures off. The planner picks the share of the time, 20 to 65%.
- *Volcanic Fissure beside another Slam*, keeping 1 to 8 fissures. Without supports it seldom pays.

Cataclysm (every 4 seconds) and Kaom's Roar (at a Warcry) set them off too. Three in four fissures lie under the boss, half for Fury of the Mountain's random ones: judged, no source says. Not
counted: branches, longer fissures, and the fissures of Forge Hammer, Crater and Upheaval.

### Chains, forks and splits

"Enemies cannot be targeted more than once in the same Chain" ([poe2db.tw/us/Chain](https://poe2db.tw/us/Chain)), and a boss alone leaves nobody to pierce, fork or split to: such lines are
read, and worth nothing. A line that also changes damage is still read for that. Projectiles that **return** may hit the same enemy again; no source says so, so they stay unread.

### Trap weapons

A trap gem is two skills in the game files, the throw (cost and cooldown) and what goes off (damage). A trap is thrown whenever its cooldown allows ([poe2db.tw/us/Traps](https://poe2db.tw/us/Traps));
uses saved up are a burst, not more damage a second. The other traps are thrown beside the main one, up to four, each with the main trap's supports where they fit, and take their time from
it (the throw takes one attack of the weapon, which no source states). Multitrap's three all go off under the boss, and a trap that rearms does so once: whether a rearmed trap can rearm
again isn't stated. Judged: half of Cluster Trap's 15 bombs and of Freezing Trap's 8 small explosions reach the boss (`SCATTERED_LAND`). Poison Trap's cloud keeps up one Necrotic Poison,
"a single Necrotic Poison from gas clouds at a time" ([poe2db.tw/us/Necrotic_Poison](https://poe2db.tw/us/Necrotic_Poison)), critical or not once a cloud (judged). Traps count as Hazards, by their gem tags.
Not counted: Impale, the order traps go off in when you leave Stealth, Weaver's Trap, Detonate, the Trap Limit (cooldowns allow fewer), and what Concussive Trap does to a Frozen or Ignited enemy.

Craft of Exile has no trap weapons yet, so their modifiers come from the wiki's spawn weights by item tag (`pool_by_item_tags`); made that way, a bow's come out the same as Craft of Exile's.

### Skills that make other attacks stronger

`EMPOWERING_SKILLS`, helpers beside the skill they fit (`readiedUse` in the engine). A plan with them is made apart from the plan without, and the better one kept.

| Skill | What is counted |
| --- | --- |
| Barrage | 2 repeats of half the damage for the next Repeatable attack, one more for each Frenzy Charge there is; its cooldown includes 4.1 times the attack time. Repeats take no time: not stated |
| Ice-Tipped Arrows | one of the 5 Ice Fragments of each of 4 attacks; again when its cooldown is over or a Frenzy Charge is there. The attacks' own damage turning to cold isn't |
| Mantra of Destruction | the extra Chaos damage of one attack for every 8 Combo |
| Charged Staff | the added Lightning damage and the shockwave of every attack, used at full Power Charges; nothing without a source of them |
| Shock and Awe | the added Lightning damage and one Charged Bolt a melee hit, once Shocks have given 50 Glory |

None is offered to a skill that spends the same charges. Left out, with the reason on the page: Echoing Strikes (whether its other places include the boss isn't stated) and Eclipse.

### Jagged Ground, Buried Blades and extra projectiles

**Jagged Ground.** Earthquake's erupts 4 seconds after the Slam for 666%, over five times the Slam itself, with 4 patches at most: one a second, so attacking faster adds only Slams. Three in
four find the boss still there (judged, as for other Aftershocks). Short Fuse and Caged Mammoth bring the eruptions sooner, Long Fuse later and stronger; Long Fuse counts for grenades too, but
the planner doesn't pick it by itself, as a boss has longer to walk away. Lines like "Enemies in Jagged Ground you create take 10% increased Damage" hold while the boss stands on
some, from Earthquake or from Furious Slam's uses that spend Rage. Not counted: ground made by Tectonic Ground, by the Jagged Ground support or by Despoliation, Stampede's (no source says
how long the run takes) and what Shockwave Totem makes of it.

**Buried Blades.** Earthrend leaves one at the end of its fissure, taken to come up under the boss. Blade Plunge explodes all there are, two and a half times as hard when held one attack time
longer: the planner compares both, and can use Earthrend for 35 to 75% of the time only to leave blades there first. One of the plunge's own three counts, and three in four of the others
(judged). "While a Buried Blade is in your Presence", "at least 5" and "per Buried Blade" go by how many stand there on average. Not counted: Galvanising Blades (its blades must be within 2
metres, and no source says how long a fissure is), blades charged by lightning, those of Rain of Steel and Blade Eruption.

**Extra projectiles** (`MORE_PROJECTILES`): only one of a group can hit a target, so on a boss they add nothing for most skills. They count for Ethereal Knives, Whirling Blades and Freezing Shards
(one more hit), Freezing Salvo (one more repeat, taken to cost no time) and Ember Fusillade (one more Ember waiting). A grenade more spends one more use of the cooldown, which is what limits
them. Whether a crossbow's extra bolt brings more fragments no source says.

The eruptions and explosions aren't counted among the hits a second: nothing gained "on Hit" and no ailment comes of them.

## Runes, soul cores and idols

The wiki's `augments` table gives each one's lines by item class; `augments` in the builder reads them like a modifier (311 read, 165 with a line that
isn't counted for some item, listed in `gear-poe2.json` as `augmentsLeftOut`). An augment isn't used where any of its lines can't be read or costs something the engine doesn't count.

- **Sockets** ([wiki](https://www.poe2wiki.net/wiki/Augment_socket)): two on body armour and two-handed weapons, one on other weapons, armour, shields and foci,
  none on quivers and jewellery. A third by corruption or an Exceptional base isn't counted on.
- **Limits**: "Limit 1" is one of that augment a character; all Ancient Augments share one place, and so do all Aldur's Legacies.
- **Which gear has them**: starting gear those that drop while levelling (level 30 and below, no limit); endgame gear the rest too, but Perfect Runes,
  Ancient Augments and Aldur's Legacies only at best in slot.
- **When**: in the planner's last round (`leavesSocketsEmpty`). Filled earlier they plugged holes the rest of the gear would have closed for less, and stayed:
  the first try wore Rune of the Prism (-10% maximum resistances) on nearly every build and ended below the same plan without runes. The
  modifiers are chosen again around what the sockets hold, and the sockets once more for the finished build.
- **Uniques** take augments too, but none that changes the item's own figures: their final figures are all we have.
- **Bonded** lines count with Wisdom of the Maji, and Runic Meridians has its five Rune-only sockets filled. Both are worth what the sockets hold, so for
  their ascendancies a plan with the sockets filled from the first is tried as well.
- A normal body armour (Smith of Kitava) is planned without augments.

With them, 12 builds gained 6% to 39% in score at endgame gear (2026-12-25, together with the flask and uniques below). The planner takes one step at a time,
so a small change anywhere can move a build's score by about 10% either way; a third round of refining didn't steady it.

## Flasks, jewels, charms, supports' attributes, uniques

- **Life flask**: an Ultimate one, 920 life in 3 seconds, 7 uses from 75 charges before its modifiers, as nothing dies in the fight. It is drunk on Low Life, so
  one use gives back at most 65% of maximum life, and energy shield nothing. It counts as recovery.
- **Flask modifiers**: one prefix and one suffix on each flask, the pair that gives back most over the 30 seconds (`chooseFlasks`). They come from the
  wiki's modifier tables with their spawn weights (`flask_modifiers`), the best tier each gear level allows. Left out: immunities, charges per kill,
  part of the recovery at once, recovery for minions, modifiers paid for with the other pool, and the seven unique flasks.
- **Jewels**: the tree is planned with one rare jewel for every socket; then each socket's is chosen again with the others in place (`fillEachSocket`). Unique
  jewels tried after that, in the sockets that give least: Prism of Belief (for the plan's skill, at its middle roll of +2), three Grand Spectrums (each
  gives its line three times), and The Adorned with a magic jewel in every other socket (they have to be corrupted). Ten jewels stay out: timeless
  ones, those that change or allocate passives around them, and those of random modifiers.
- **Charms** are left out on purpose: two uses without kills, of 3 or 4 seconds each, set off by one kind of hit.
- **Supports** ask for 5 points of their colour's attribute each ([wiki](https://www.poe2wiki.net/wiki/Support_gem)).
- **Uniques**: 72 of 497 are still `hiddenCost` (284 at first): lines whose price we can't work out, or keywords no public source explains (Feral, Packleader, Virtuous).
  Prices that are counted now: no elemental damage, evading, block, regeneration or Spirit, a resistance of zero, life or mana paid for each use, a longer cast,
  energy shield lost each second, more damage taken. `HARMLESS_UNIQUE_LINES` clears lines that only give something, uncounted. "Enemies
  in your Presence have no Elemental Resistances" and the like count for the 75% of the fight a boss is taken to stand near.
- Rune of the Prism and other lowered maximums don't make a build ready: resistance is measured from 75% at least.

## Lines that grow with the build

"3% increased Spell Damage per 100 maximum Mana", "+1 to Evasion Rating per 1 Item Energy Shield on Equipped Helmet": the reader gives them the
condition `per:<amount>:<step>`, with the most steps after a cap (`SCALING_AMOUNTS` in `scripts/mechanics_poe2.py`), and the engine counts the
whole steps of the build's own figures (`scalingAmounts`), in the same rounds that settle what a build keeps up. Amounts known: life (reserved
life included), mana, energy shield, Spirit, attributes, level, block chance, resistances and items' own defences. Charges and Rage work the same way (above). They counted for nothing until 2026-12-25.

## The Path of Building view

The tab's "Path of Building" view shows a pasted code, or one of our plans ("Open as a character" on its card), as PoE 1's view does: gear on a
body, the item read beside it, stats, both trees and the gems. "Copy Path of Building code" on a card gives the code to import there.

- `public/pobimport.js` reads both games' codes. PoE 2's have a `PathOfBuilding2` root, passives of one weapon set (`WeaponSet1`), a roll for each
  range of a line and runes; `game` on the build says which it is, and each view turns the other's codes away.
- `public/poblayout.js` holds what the two views share; `public/pobview.js` (PoE 1) and `public/pob2view.js` keep what differs: slots, pictures, trees.
- The worker sends a plan's XML with its card (`pobXml`, from `public/pob2export.js`); the page packs it into a code when asked.
- A plan shows our figures. A pasted build shows ours above those Path of Building saved in the code. `public/pob2dps.js` translates the build into the
  engine's pieces (and does no calculation); `scripts/check_poe2_codes.mjs` checks that same translation against the saved figures.
- **Stat lines** aren't read in the page: `scripts/mechanics_poe2.py` stays the only reader. When the data is built, `scripts/line_templates_poe2.py`
  gives it every wording an item can have (the wiki's modifier table, uniques, bases, augments) with several numbers, and stores what comes out as a
  template: "#% increased attack speed" and how each value follows from the line's numbers. A formula is kept only when a further set of numbers
  confirms it; a number that is part of the meaning ("per 50 maximum Life") stays in the template. `public/linereader2.js` looks lines up in
  `public/data/builds/lines-poe2.json`. On 2026-12-25 the two agreed on every counted line of 16,378 rolled ones but five, since fixed. A wording that
  isn't there is listed under "Not counted".
- **Changes to try** (`public/pob2changes.js`): each support, Spirit buff that fits the Spirit left, unique, and notable up to five points away, one at a time
  (about 600, half a second). A piece with a line we don't count is never offered for replacement, nor a new one with a hidden price. A skill that waits
  for charges is judged by its first use, others by their damage over the fight. A unique is compared with empty sockets. Cost to buy isn't looked at.
- Pictures are the Unique collection's; other items show their base's name, and gems have none.
- Passives on no tree of ours (campaign rewards, choices inside an ascendancy passive) are named from `notDrawn` in `tree-poe2.json`.

## Compared with Path of Building

`npm run check:pob2 [-- skill ...]` plans ten builds, writes each as a Path of Building (PoE 2) build (`public/pob2export.js`), has the
installed Path of Building calculate them headless, and compares 20 figures. It is a consultant: a difference is a reason to look at
the game files or the wiki, and nothing of it enters the data. It needs Path of Building Community (PoE2) installed.

On 2026-12-25 (Path of Building 0.26.0) every plan's defences, resistances, attributes and crit agreed within 10%, and so did our
increased and more damage where both count the same pieces. What still differs is on purpose:

| Difference | Why |
|---|---|
| Our hit is about 1.15 times theirs wherever Execute is used, a little more with other conditions | We count it for the 30% of the fight the boss is on low life; they show a boss on full life. |
| Infernalist spells: more fire damage | They don't count the skill Pyromantic Pact grants: 2% of damage as extra fire for every 100 mana, about 15% here. Demon Form agrees once they are told the stacks. |
| Bonestorm: our damage is 1.2 times theirs | Execute, Pyromantic Pact and Mana Tempest, which they don't apply here. The export tells them of all 20 spikes; left alone they show one for each 0.3 seconds, a seventh of ours. |
| Spark: fewer uses, a larger hit | The Cold-Infused cast takes 0.5 seconds longer, which their speed leaves out. The damage a second is within 6%. |
| Ethereal Knives: 28 times, Whirling Blades: 31 | They count one knife a use; we count every one two daggers throw. The rest is Execute and War Banner. |
| Flameblast: fewer uses, another average hit | They repeat the channel and show one stage; we count the whole charge. |
| Bleeding and ignite: half of theirs | One runs at a time. They take the strongest of the hits that overlap, often a critical one; we take the average hit. |
| Cyclone, Viper Strike, ballistas, Shockwave Totem: 1.3 times | Their data doesn't treat these as area damage, so Concentrated Area does nothing there. Cyclone's multiplier is also an older patch's. |
| Cyclone with two one-hand swords: 3.6 times | They count one sword's hit a use, the gem says both hit. The rest is the row above, Close Combat (they count none of it) and about 1.16 we put down to the older multiplier. |
| Cyclone from Blood Stance: 5.5 times | The same, and the waves, which they don't count. |
| Earthquake: 7 times, Freezing Salvo: 8, Earthrend: 3 | They show the Slam without what erupts later, one projectile without its repeats, the fissure without its blade. |
| Freezing Shards: 24,822 times | The skill comes with the staff. Their 30 a hit looks like another skill at its first level, not this one; not looked into. |
| Fire Trap: 4 times the average hit, 0.13 times the uses | They don't read the levels and critical hits "with Traps" of our lines, nor Multitrap's extra traps; we hold back for the cooldown. Their ignite is 11.7 times the hit, ours 20 with those critical hits. |
| Rapid Assault: 11 times, Glacial Cascade: 5, Tempest Flurry: 1.8 | They show the first strike or burst; we average the whole series. |
| Volcanic Fissure: 16 times | They count the Slam and no Aftershocks, and aren't told of Infernal Cry's empowered hits or Rageforged's Rage (together about twice the hit). |
| Siege Ballista: 4.6 times | They show the bolt without its explosion. |
| Totems: we have 3 ballistas, they 1 | They don't read the two passives that add one each. |
| Minions: 1.05 to 1.2 times each | Execute again. Both are compared for a single minion. |
| Triggers: Comet by Cast on Critical goes off 0.116 times a second in ours, 0.1155 in theirs; Fireball in a Viper Strike build 0.37 and 0.28 | Energy grows with the hit, and ours is larger there for the two reasons above; without them 0.29. |
| Yoke of Suffering: 1.4 to 1.6 times | They don't read its bonus for each elemental ailment on the enemy. We add it to shock's, as both are increased damage taken. |
| Broken armour, Blind, Maim: ours is higher | Path of Building is told of them only when they last at least half the fight. |
| Armour and evasion with a banner: ours is 0.85 to 0.9 times | Their banner is planted all fight, ours for the 70% to 85% its Valour lasts. |
| Fireball: 1.9 times the average hit | Execute, Pyromantic Pact, Cold Inhibitor (15%, which they give no line for), 80% increased damage against ignited enemies and on fire passives, and one gem level: their copy of the tree has Burnout without its "+1 to Level of all Fire Skills". |
| Sunder: 2 times the damage a second, Earthquake: 2.3 | They count no aftershocks. |
| Sunder: all damage | Their total leaves the poison and bleeding out for a skill shown by its average hit. Their poison alone is within 3% of ours. |

The export also sets what they would leave at its least: Bonestorm's spikes, Sigil of Power's stages, Demonflame, the infused form of Spark, Comet and Ice Nova, and a
planted banner. Before that the ten builds stood 0.7 to 12.6 times theirs, most of it from comparing unlike things; now it is 0.9 to 2.3, Flameblast aside.

Path of Building's switches are on or off, so the export turns on what our plan keeps up for at least half the fight (shock, bleeding,
"crit recently", a mana flask) and leaves the rest off.

Crossbows (2026-12-25, best in slot): shots a second agree within 7% (Armour Piercing Rounds, Rapid Shot), so clips and reloading do. Our average hit is 2.6 and 3.2 times
theirs; taking out one support at a time shows why. On purpose: Fresh Clip, 2.1 and 2.2 times, which PoB doesn't apply in its current wording, and Execute II's 15%. What is left is
1.1 to 1.3 times. Plasma Blast is 1.8 times theirs in all; both find that its ignite does most of the damage. For Hailstorm Rounds PoB counts one bolt a use.

### Players' builds

`npm run check:pob2-codes [-- file] [--sources] [--unread]` does the opposite: it reads players' codes (`pob-code2.txt`, gitignored, one a line),
translates them into our engine's pieces and compares our figures with those saved in the code. `--sources` lists our lines behind each figure
that differs. On 2026-12-25 ten builds of nine ascendancies gave these answers:

- **Characters agree**: life, mana, attributes and Spirit within 10% on all ten, and most defences and resistances. What differs is a buff or
  charges (Virtuous Barrier), or "while Surrounded" and "while moving", which they have switched on. Not
  explained: the elemental resistances of two builds, 20 to 50 points higher in the saved figures than in ours and in Path of Building 0.26.0's
  own recalculation of the same code.
- **Eviscerate** (four of the ten) needs a Frenzy Charge for every use. Players fill up with Parry and Engage, from a Greentusk on the weapon swap, and expect the
  boss to die in one use. The engine starts the fight once at the most charges the build can hold, beside Sniper's Mark, and `damage.burst` says what that first use deals. Path of Building shows the skill
  while it is used, with every charge held; the comparison takes our damage while it is used too. That first use is worked out apart (`addOpening`): the
  charges, full Rage (less what the use spends) and a banner already down. What it has over an average use is added to the fight's damage. Until
  2026-12-25 it was priced with the fight's average Rage, which is 0 for a skill used once: the largest part of a gap of 20 times to Path of Building.
  Only that first use has Into the Breach's purple flames (6 of 7% extra chaos damage, half as strong again at gem level 20, when "All Flames of Chayula
  that you manifest are Purple", else 2; Path of Building counts 10) and the buffs of Freezing Mark and Voltaic Mark (30% extra damage each), which need the
  boss Frozen or Electrocuted first: they count in a player's code, and the planner isn't offered them (`BUFFING_MARKS`). Withered already on the boss
  isn't counted. Path of Building also counts Execute for the whole fight; ours for the end of it.
  A plan of ours pasted into Path of Building 0.26.0 shows a small part of our damage: it doesn't know the skill's "480% more attack speed while striking"
  (`eviscerate_attack_speed_+%_final_while_flickering` is in its skill data, but nothing in it reads the stat), so it counts one strike a use.
- **Atalui's Bloodletting**: the skill's mana cost is paid from life, each 20 of it for 2% extra physical damage, up to 40%. A use that costs more life than there is deals nothing.
- **Close Combat** counts 60% of its bonus for melee attacks (made from 2 metres, judged) and nothing for others; **Heft** raises the top of the physical
  roll only; **Surrounded** needs five enemies, so against a boss it counts only with four fewer (Constricting Command's best roll).
- **Damage doesn't, by far**: ours is 13% to 95% of theirs for the other builds whose skill we plan (Eviscerate: 20% to 127%). Charges, Rage, infusions, demon form, marks,
  Combos and support gems we can't read yet are most of it, and their switches (30 Rage, all charges, a crit just now) show a build's best moment.
- **Detonate Dead, Arc and Ice Shot** were taken apart on 2026-12-25. Ours, and since fixed: the corpse's Life counted for nothing (it is ten times the gem's own
  damage; a corpse is now a normal monster of the boss's level, 32,956 Life, the game files' figure, and Path of Building's), the five elemental, chaos and
  physical Mastery supports ("+1 to Level of Supported ... Skills") and Unleash (a Seal every two of the gem's cast times, each a repeat for half the damage) were
  unread, and the code reader dropped curses, Frost Bomb and Sigil of Power. The planner can now use the last two as second skills of gem level 20: Frost
  Bomb's Exposure is counted at 40%, halfway between the 30% it starts with and its 50%.
  - *On purpose*: Ice Shot's shards fly at what stands behind the target ([wiki](https://www.poe2wiki.net/wiki/Ice_Shot)), so a boss alone is hit once; Path of Building
    0.26.0 counts one hit too, the older saved figure about four. Execute counts for the end of the fight only, Freezing Mark for an opening only.
  - *Left out still*: Ice Bite and Direstrike (on Freeze and on Low Life), Exposure from a crafted jewel modifier.
- **[Demon Form](https://www.poe2wiki.net/wiki/Demon_Form)** (Infernalist): 25% cast speed and 3% more spell damage a Demonflame, each costing 18.5 life a second. As a player told
  us it is played: ten are built up before the fight, and the form stays for the whole of it as long as regeneration, leech and flasks make up for the loss. `demonFormHeld`
  counts second by second, with flasks drunk when needed (the build-up included) and no faster than they pour, and leaves the form at Low Life (judged; the game
  ends it at 1 life). The loss also lowers survival. Mastered Darkness goes on from ten to 39 in a 30 second fight. Nothing for attacks, minions, or Chaos Inoculation.
  The boss's own hits on that life aren't part of the count.
- **[Mana Tempest](https://www.poe2wiki.net/wiki/Mana_Tempest)**: 78% of damage as extra lightning, for 1% of maximum mana a second plus 30% of all that was spent in the storm. It is
  offered as a second skill in four versions, each storm kept for 3, 6, 12 or 30 seconds (`TEMPEST_KEPT`), with a second of cooldown and the cast between two and three quarters of
  the time stood in it. The drain is part of the mana cost, so what a build can't pay for lowers its damage. A player's code is compared with the longest,
  as Path of Building has it on always and without the drain's growth.
- **Skills we don't plan**: Thunderous Impact, which a unique triggers.

The comparisons found these faults of ours, fixed since: gem levels past 20 counted for nothing; lines "per" something counted for nothing;
"Magnitude of Poison", Poison and Bleeding duration and "deal damage faster" counted for nothing; "additional Aftershock" was read as a chance to shock;
converted energy shield and evasion kept their old increases; "Chaos Resistance is doubled" and Giant's Blood were misread or unread; two-defence passives counted for armour alone; "Evasion and Energy Shield" on
a helmet, gloves or boots raised the whole character's; "from Equipped Body Armour" used PoE 1's stand-in; quality on armour was added
instead of multiplied; campaign rewards and the extra time of a use were missing;
"+5 to Dexterity and Intelligence" gave the first attribute only. A browser check found
one more: Ungil's Harmony's crits, which do no extra damage, were counted in full and doubled Eviscerate.

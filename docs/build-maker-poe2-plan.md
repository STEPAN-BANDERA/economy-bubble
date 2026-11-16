# Plan: Build maker (PoE 2)

*Part of the [project docs](README.md). How the tab works today: [build-maker-poe2.md](build-maker-poe2.md).*

Agreed order (2026-12-24): mechanics first, known and working, before anything is compared with popularity. Then Path of Building,
gear and costs; then markets and player choice; then calibration. PoE 1's calibration is a side quest that can run at any time.
Tick a box only when its "done when" holds.

## Where it stands (2026-12-24)

- 131 of 681 supports have an effect the planner can use, and 206 of 497 uniques have no line that may hide a cost.
- 489 conditional effects on the tree and supports have a condition the engine doesn't know, so they never count. The largest groups:
  while Shapeshifted (49 passives), while your Companion is in your Presence (26), while moving (22), while Surrounded (19).
- 12 of Master at Arms' 19 passives have unread lines, and it is the most played ascendancy (23%). Infiltrator (8%) has 7 of 17.
- Whole kinds of skill are never planned: minions and companions, totems, triggered and meta skills, warcries, marks, offerings, banners.
- No figure has been compared with Path of Building or a real character. (Both done on 2026-12-25; the figures above are from before.)

## What "known and working" means

A mechanic is done when all five hold:

1. Its rule has a source: game files, poe2wiki.net, poe2db.tw, patch notes, or a player's report marked as one.
2. Its lines are read, or listed as uncounted with the reason. Nothing is half read.
3. A test works the number out by hand (`test_builds_poe2.mjs`) and the readings are in `test_mechanics_poe2.py`.
4. At least one real build that uses it was compared with Path of Building, and every difference is sorted as left out, gap or on purpose.
5. The card says when the figure rests on an estimate.

Effects that need a long fight or a weak build to work (Attrition) are never counted.

## Phase 1: mechanics

Each step unlocks the ones after it. Within a step, the pieces most builds touch come first.

- [x] **1.0 Measuring tools.** A coverage report (unread lines and unknown conditions by mechanic and ascendancy), so progress is a number.
      A small Path of Building (PoE 2) code reader for checks only: without it, point 4 above can't be met. The full import is phase 2.
      Done (2026-12-25): `npm run report:builds2`, and `npm run check:pob2`, which has Path of Building calculate our own plans. The code
      reader is `npm run check:pob2-codes`, proved on ten players' builds.
- [ ] **1.1 What a build keeps up.** One model of a build's state in a boss fight (moving, stationary, Surrounded, Shapeshifted, recently hit, enemy
      Blinded, Immobilised, Dazed), each with an uptime that comes from the build's own pieces. Most later steps feed it.
      Done (2026-12-25): the model, for 26 conditions ("What a build keeps up" in build-maker-poe2.md). Left: Immobilised, Blinded and Dazed enemies
      (with 1.5) and distances.
- [x] **1.1b What ten players' builds showed (2026-12-25).** Gem levels past 20, lines that grow with the build ("per 100 maximum Mana"), conversion of
      defences, Inevitable Critical Hits, Mageblood's legacies.
- [x] **1.2 Charges and Rage.** Where they come from, how fast, what holding or spending them gives. Includes Eviscerate (needs Frenzy Charges), the
      main skill of four of those ten builds, and Charge Regulation. Done (2026-12-25).
- [x] **1.3 Weapon sets, stances, dual wielding.** Master at Arms in full (Weapon Masteries, third weapon set, Warbands, Ready, Sand and Blood
      Stance from [poe2-stances.md](poe2-stances.md)), weapon set passive points, both-hand hits.
      Done (2026-12-25): dual wielding; the 24 weapon-set points were already in the tree's budget. Master at Arms' and the
      other ascendancies' passives with options, Warbands, and Blood Stance for Cyclone. Left out with a note: Sand Stance, forms that last one use, skills
      split over two sets.
- [ ] **1.4 Extra parts of a skill.** Warcries and Empowered attacks, Aftershocks, Molten Fissures, Buried Blades, repeats, Combos and Final Strikes,
      more projectiles, chains and splits. Settles most of today's "can't tell" cards.
      Done (2026-12-25): Aftershocks, Ancestral Boosts, three Warcries, damage of Empowered attacks. Combos (Tempest Bell), Final Strikes
      and Molten Fissures. Also Jagged Ground, Buried Blades and extra projectiles, chains and splits (2026-12-26). Left: supports that need Combo, Ferocious Roar, Warcries paid with an Endurance Charge.
- [ ] **1.5 What else the boss suffers.** Ignite, Chill, Freeze, Electrocute, Stun and Pin (poise), Armour Break, Impale, Blind, Daze, Maim, Wither
      and Decay; exposure from ignites and freezes.
      Done (2026-12-25): Ignite, Chill as a condition, Armour Break, Blind, Maim, Withered. Impale only helps a second attack skill. Left: exposure from ignites;
      Freeze, Electrocute, Stun, Pin and Daze, for want of a source for a boss's build-up; Critical Weakness; Decay.
- [ ] **1.6 Spirit.** Heralds, marks, Blasphemy, a second curse, defensive curses, banners, and the persistent buffs that are only listed today.
      Done (2026-12-25): Blasphemy, a second curse, three banners, Withering Presence, lines about Heralds (Heralds themselves act on kills). Left: marks (they
      need Freeze and the like), defensive curses, and the other listed buffs.
- [x] **1.7 Shapeshifting, Infusions, Remnants, Archon.** Bear, Wolf and Wyvern forms; Elemental Infusions made and consumed.
      Done (2026-12-25, Demon Form the same day), but for the skills listed in build-maker-poe2.md.
- [ ] **1.8 Minions, companions, totems.** Their own damage, life and limits; Offerings; allies in your Presence.
      Done (2026-12-25): four skeletons, Wolf Pack, a companion or allies in your Presence, and three totems. Left: other minions and companions, Command skills, Offerings,
      and totems that use a socketed skill.
- [ ] **1.9 Triggers and meta gems.** Skills an item triggers (Thunderous Impact from Thunderstep). Energy gained and spent, Cast on Critical and the like, Invocations.
      Done (2026-12-25): Energy, Cast on Critical, Cast on Elemental Ailment (shocks only), Fire Spell on Hit. Left: Invocations, supports on the
      triggered spell, ailments other than shock (with 1.5), skills an item triggers.
      Done (2026-12-25): Spellslinger, and what weapon bases, sceptres and the Lament, Portent and Absent Amulets grant ("Skills that items grant").
- [x] **1.9b Gems our reader dropped without a word.** Done (2026-12-25): 19 skills added, 15 of them crossbow ammunition, with clips and reloading; the 27 gems still out are
      listed with reasons on the page ("Crossbow ammunition and other parts of a gem's text"). Left for later steps: skills that make other attacks stronger (Barrage,
      Echoing Strikes, Ice-Tipped Arrows...; Mana Tempest done 2026-12-25, five of the others and trap weapons 2026-12-26), attacks made with a shield, Flame Wall, ammunition used together (Heat, detonated bolts).
- [x] **1.9c Bleeding.** Done (2026-12-25): what it is made of, the crossbow's final bolt, aggravation, the damage over time cap, and rule passives the tree
      planner never took ("Bleeding" and "How a build is planned"). Critical hits' ailments too. Left: Blistering Bond's fire bleeding, Slicing Stance.
- [x] **1.10 Ascendancy leftovers.** Darkness, Shades and Stealth (Assassin, Infiltrator), Valour (Knight), Keeper of the Flame (Acolyte of Chayula),
      then every ascendancy with an unread passive.
      Done (2026-12-25): the rules in build-maker-poe2.md, "Ascendancy mechanics"; every notable with an uncounted part says why, on the card too. Left with a
      reason: Shades and Stealth on a boss, the Keeper of the Flame and other minions, the djinn.
- [x] **1.11 Gear.** Runes and Soul Cores in sockets, charms, life flasks and flask modifiers, more jewels, supports' attribute requirements, and the
      uniques marked `hiddenCost`, most used first.
      Done (2026-12-25): runes, soul cores and idols with their limits, Bonded lines and Runic Meridians, the life flask, supports' attributes, flask modifiers, a jewel for each
      socket with Prism of Belief, Grand Spectrum and The Adorned, and 212 uniques. Charms are left out on purpose. 72 uniques stay out, ten of them jewels: the reasons are in
      docs/build-maker-poe2.md. Those most worn come first once 4.1 counts them.
- [x] **1.11b Supports that add a hit.** Done (2026-12-25): seven kinds counted, the others with a reason ("Hits that supports add"); 22 supports whose added skill was read as the main
      skill's put right. Unknown details of single skills are left with a note from here on (the user's rule), so that wider mechanics come first.
- [x] **1.12 Defence.** Guard, Parry, Recoup, recharge delay, Runic Ward, damage taken as another type, the largest hit of each type survived.
      Done (2026-12-25): the rules in build-maker-poe2.md, "Defence", checked against Path of Building's largest hits. Guard and Parry are left out, with the reasons there.

**Gate to phase 2:** every ascendancy and every kind of skill can be planned; each unread line left is listed with a reason; ten real builds covering
different mechanics are compared with Path of Building and every difference is named.

## Phase 2: Path of Building, trees, gear, value and costs

One engine for both, as in PoE 1: the reader only translates a build into the engine's pieces. Path of Building stays a consultant.

- [x] **2.1 Export.** A button on each card copies the code; "Open as a character" shows it in the Path of Building view. Passive tree with both weapon sets' points, gems and supports, gear as text, the Configuration set to what the plan assumed.
- [x] **2.2a Import, to look at.** Paste a code and see its gear, stats, trees and gems (`public/pob2view.js`).
- [x] **2.2b Import, into our engine.** Our own figures for a pasted build, and the changes that raise its damage most, applied one after another.
      Still to come: a code of the changed build, and changes that raise its defences.
- [x] **2.3 Round trip.** Export, import, same figures (`checkRoundTrip` in `scripts/test_builds_poe2.mjs`).
- [ ] **2.4 Costs.** What a plan costs: uniques, supports, runes, and rares through the Crafting (PoE 2) tab's API. The source of PoE 2 unique prices has to
      be found first: poe.ninja's PoE 2 exchange prices (gems, runes, currency) are public, and the address PoE 1's uniques use isn't there for PoE 2.
- [ ] **2.5 Value plan.** A second plan chosen with prices, beside the power plan. Prices never reach the power score.
- [ ] **2.6 Budgets.** Gear levels tied to what they cost, instead of "Endgame" and "Best in slot" alone.

## Phase 3: markets and player choice

Explains why people play what they play. Nothing here enters the power score.

- [ ] **3.1 Price of entry.** What a build costs on day 1, in week 1 and later, from the price history.
- [ ] **3.2 Demand.** Prices that move with a build's popularity, and how thin the market of its key pieces is.
- [ ] **3.3 Other reasons.** Levelling, clear speed, buttons pressed, how safe it is, what streamers play: each named, and measured only where data exists.
- [ ] **3.4 On the card.** "Strong but rarely played" and "played but weak here", with the likely reason.

## Phase 4: calibration

- [ ] **4.0 A steadier planner.** A small change anywhere moves a build's score by about 10%, which would drown what calibration measures.
- [ ] **4.1 A source.** poe.ninja publishes only its ten most played PoE 2 ascendancies. Player counts per skill moved behind a path meant for its own site
      (noted 2026-11-23 in `fetch_build_meta.py`), and this project doesn't go around that. Ways forward: ask poe.ninja for access, or collect codes that
      players share, without names.
- [ ] **4.2 A first check with public data.** Are the ten most played ascendancies among our strong ones? Weak evidence, but free.
- [ ] **4.3 The PoE 1 measure.** For each skill with enough players, is their favourite ascendancy in our top 3? Recorded with the score of picking at random.
      Flameblast is in twice, plain and on a Solar Orb (`SET_UPS`): count its players for whichever staff or wand they hold, and check the 6 in 10 that
      plain blasts are counted at.
- [ ] **4.4 Reading the misses.** Each is a missing mechanic, a wrong number, or a choice phase 3 explains. Only the first two change the engine.
- [ ] **4.5 A floor** in `test:builds2`, set after the first run.

## Side quest: PoE 1's calibration

The last full run finished on 2026-12-10 at 02:36 and found 57 of 138 (41%). The engine, the line reader, the mechanics, the tree and the rare gear
data all changed after it, up to 2026-12-11 (minions' damage, conversion, luck and double damage, readings fixed against pasted builds). So the
builds on the page were older than the engine that shows them, until the full run of 2026-12-26. The player data dates from 2026-11-13 and can't be refreshed (see 4.1).

- [x] Start the calibration-only run on today's code (2026-12-24).
- [x] Record its line in [build-calibration.md](build-calibration.md), with what moved: 49 of 138 (2026-12-25).
- [x] If it fell, find out which change did it, before the full run: lucky block, which puts Gladiator first for 117 skills.
- [x] Decide how much lucky block counts, then check with a calibration-only run (about an hour): each block chance squared, good luck
      ignored, as Path of Building's "EHP calc unlucky"; 53 of 138 (2026-12-25).
- [x] Full run (4 to 5 hours with every core), which rewrites `generated-poe1.json`; then README's figure. 53 of 138 (2026-12-26).

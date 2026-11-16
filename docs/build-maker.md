# How the Build maker works

*Part of the [project docs](README.md); the [main README](../README.md) covers building, running and maintaining the project.*

The tab has four views. **Plan a build** (the default) plans builds on demand from at least two hard limits, in the
browser. **Path of Building** shows a pasted PoB code laid out as PoB does (below). **Our ideas** shows the builds the same generator composed in advance for every skill and ascendancy;
poe.ninja only reviews them afterwards. **What people play** narrows poe.ninja's real archetypes down by your
answers. The generator is the point of the tab: like the crafting planner, it has every piece and the rules for
combining them, and it hunts for combinations few people play that should work.

## The build planner ("Plan a build")

Precomputing every skill x ascendancy and sorting the list doesn't scale to more choices (weights, playstyles,
weapons), so the planner works like the Crafting tab: it plans what was asked for, when it is asked.

**Hard limits.** Class, ascendancy, damage type, weapon, weapon type (one-handed, staff or bow, with a shield) and
playstyle (hits of your own, damage over time, totems, traps and mines, minions). At least two must be chosen.
A class is a loose limit (it leaves three ascendancies) and counts once; an ascendancy narrows 21 to one and names
its class, so it counts as two and is enough on its own (every skill for that ascendancy, about 355 quick plans).
A weapon and its weapon type count once. They pick the ascendancies and the *skill variants*
(`skillVariants` in `public/buildsearch.js`): a skill, the weapons it may use, supports it must start with and
supports it may not take. A totem limit plans totem skills as they are, and every other spell or attack with each
support that makes it a totem (Fireball with Spell Totem, an attack with Ballista Totem); those supports can't be
swapped out later. "Hits" and "damage over time" forbid the totem, trap and mine supports, so the plan stays what was
asked. A damage type limit holds when at least a quarter of the finished build's damage is that type (the floor the
"What people play" view uses). A skill that lists no damage types deals physical damage, as the engine counts it.
Witch + fire leaves 77 variants x 3 ascendancies; Templar + totem 600 x 3.

**Tags** (`public/buildtags.js`). Every support, ascendancy notable, keystone, unique, aura, curse, flask, jewel
modifier, cluster notable, tree node and mastery option is tagged from its own effects as our vocabulary read them:
damage types, how it hits (attack, spell, area, projectile, damage over time, ailments), playstyle (minion, totem,
trap, mine, brand), weapons; a line with none of these is generic. Whether a piece fits a build is the engine's own
rule (`effectCanMatter`: a defence of your own, a rule, a conversion, or an effect that reaches the skill whatever
its condition), so a piece the tags skip is one whose every effect would add nothing, and skipping never changes a
plan (`npm run test:builds` checks this on every unique against a Fireball build). For a Witch's Fireball the tags
skip 68 of 225 supports, 93 of 196 jewel modifiers and 556 of 2,080 tree nodes; uniques nearly all carry a generic
line, so few are skipped. Path of Building marks its mods the same way (bit masks for how damage is dealt and for
keywords), which is where the idea was checked; nothing is read from it.

**Wide search** ignores the tags: skills that could reach the damage type only through conversion, and hits built on
an ailment (ignite for fire, bleeding for physical attacks, poison for physical or chaos) for a damage-over-time limit,
are planned too; each ascendancy's build gets its uniques shortlisted again from all of them (not from those that
reach the bare skill), and the tree measures every node. Witch + fire: 355 variants instead of 77. It is several times
slower and rarely changes the winner; it is there to find the exceptions.

**Include these items** (2026-11-25) names uniques every planned build must wear, typed in with the mechanics'
uniques suggested as you type, and counts as one limit. They are worn from each weapon plan's start
(`withRequiredUniques` in `public/buildgen.js`), and a weapon plan they can't be worn with is skipped, so Cyclone with
Starforge plans only two-handed swords. The agents, the gear rounds and the check that a rare beats a unique never
take them out, as with the unique that grants the skill, and a finished build without one is dropped (`keepsLimits`).
Items that can't be worn together (two body armours) leave no build.

**Time estimate**: beside the workers, the planner estimates how long a search takes from the quick plans, the 12
full plans and the worker count. It uses a quick plan at 0.31 s (wide 0.37 s) and a full plan at 60 s (wide 106 s),
measured on one desktop thread, and up to three times that for a slower device. More workers than 12 speed up only
the quick pass.

**Stages** (`public/buildstages.js`): single target (the offence index), area (the clear index), rarity (increased
rarity and quantity of items found, which the vocabulary now reads: the plain "of Items found" lines only), EHP (the
defence index; the card also shows the largest hit the standing pool takes and recovery a second) and speed
(movement speed, flasks at their uptime). The total is each stage's value raised to its weight, times the attribute
factor. The default weights (single target 0.5, area 0.15, EHP 0.5, rarity and speed 0) are the power score's own, and
with them the total *is* the power score, bit for bit (tested), so the planner composes exactly as the generator does
and calibration measures the same thing. Prices never enter a stage; the value plan divides the total by the price
penalty as it divides the power score.

**Quick pass, then full plans.** Every variant x ascendancy is composed without a passive tree (about 20 ms each)
and scored by the weights. The best 12 (at most three per skill) get the full plan: the class tree, the agents'
rounds, the tree planned again for what the agents settled on, the agents once more, and the value plan beside it
when the page has poe.ninja's prices. Up to six Web Workers (`public/build-worker.js`) share the work; cards appear
as they finish. Witch + fire takes about 3 s, Templar + totem about 5 s on a desktop; one thread in Node takes 5.5 s
and 12 s for the quick passes.

**The agents.** After the plan is composed, each stage with a weight takes a turn, in the order above, and proposes
the one change (remove, swap or add a support, ascendancy notable, unique, aura or curse, flask; `moveCandidates`
in `public/buildgen.js`, under the composer's own slot, hand, reservation and curse rules, with locked supports
never moved) that helps its own stage most. A change goes through only when the total rises by at least 0.5% and
every earlier stage keeps at least 1 - tolerance of the value it had when the rounds began (5% by default, our
estimate of a trade players accept). A later stage therefore consults the earlier ones before it trades their value
for its own; that is how the plan settles its ratio of attack to defence. The rounds stop when one changes nothing,
or after six. The card lists every accepted swap and what it did to each stage, e.g. "Single target: Xoph's Blood for
Rathpith Globe (single target +12%, ehp -8%)". The composer only adds pieces worth 1.5% each; the agents also swap
and take smaller steps, so they mostly add flasks the composer passed over and trade a unique or a support. With the
default weights the agents still change the plan, so a planner card can differ from the same pairing in "Our ideas".

**Gear rounds** (`improveGear` in `public/buildrevisit.js`). The agents swap uniques only from the skill's shortlist and
never solve the rare gear again, so once the set is formed a unique it now makes worth it, or a rare that now beats a
unique, goes unseen. After the agents, every gear slot and the jewel sockets are revisited the way the revisit panel
does it: each unique that fits the slot, whatever it costs (the power plan is price-blind), is ranked with the
displaced rare's resistances and attributes kept, and the best one, when it already beats the build, is scored again
with the other rares solved around it; for a slot holding a unique, a rare at the build's gear level is tried too.
The best change of a slot is taken when the total rises by at least 0.5%, the card's limits still hold and every
weighted stage keeps 1 - tolerance of its value (the agents' rules). The rounds stop when one changes nothing, or
after three; when they changed something the agents get one more turn. The card lists each change ("boots:
Rainbowstride for rare boots (total +3.6%, round 1)"). On four test plans in one Node thread (2026-11-23) they raised
the total 11% to 21% (Fireball Elementalist 238 to 280, Lightning Arrow Deadeye 79 to 95, Raise Spectre Necromancer 70
to 83, Cyclone Slayer 53 to 61) and took 1.3 to 1.7 times as long (Fireball 17 s to 23 s). `fullPlan(..., { gearRounds:
0 })` turns them off. "Our ideas" doesn't run them.

**Path of Building is a consultant**, like poe.ninja: it checks our work afterwards and is never an input.
`scripts/check_against_pob.py` (`npm run check:pob`, about 6 s) downloads PoB's `ModCache.lua` (its ~23,000 game stat
lines already read into mods; [Path of Building Community](https://github.com/PathOfBuildingCommunity/PathOfBuilding),
MIT) into `.cache/pob/` once a week, runs every line through our vocabulary and reports where we differ: conditions
PoB reads and we don't (these overrate a piece), disagreements of kind, value or damage type on the mods we compare,
the groups of lines PoB reads and we leave unread, and lines we read and it doesn't. A disagreement is a question:
fix a real misreading in our own words and add the line to `scripts/test_mechanics.py`. First run (2026-11-12):
PoB reads 19,105 of 23,201 lines and we read 15,921; on the 3,599 we compare value for value, 3,487 agree. Its
first real catch was "Burning Damage", which we read as ignite only; what it found next and what the vocabulary was
taught is under "The generator" below (after it: we read 16,170, and 3,578 of 3,650 compared agree). Running PoB's
own calculator headless on our finished builds, to compare DPS and EHP, is the next step for the consultant; it needs
Lua 5.1 or LuaJIT.

## A pasted Path of Building code ("Path of Building")

Paste a PoB code (Import/Export Build, "Generate") and the view shows the build: its gear on a body in the middle,
placed as the game's inventory places it (weapons at the sides, helmet over body armour, rings and amulet beside them,
belt below, gloves and boots in the lower corners), flasks and jewels under it; the item chosen, read in full beside
it; the stats down the right, as PoB's sidebar; and the passive tree and gem groups below. The code is read in the
browser and kept in local storage for the next visit; nothing is sent anywhere.

- `public/pobimport.js` reads the code: URL-safe base64, zlib (the browser's `DecompressionStream`), then PoB's XML
  with a small parser of our own, so the same code runs in the tests. It takes the active spec, skill set and item
  set (PoB keeps several; older builds have no sets), and reads item text the way PoB writes it: `{crafted}`,
  `{fractured}` and `{range:…}` markers (a roll's range is filled in), `{variant:…}` lines of other variants left out,
  "Corrupted" and influences as flags. A pasted XML text is read as it is; a link is refused with what to paste instead.
- `public/pobview.js` draws it, with the parts PoE 2's view uses too in `public/poblayout.js`. Pictures are those of the Build maker's icon file (gems, uniques, flasks, jewels,
  and since 2026-12-06 every armour, weapon, jewellery and quiver base); a rare shows its base's picture (a Citrine
  Amulet, Goliath Gauntlets), and its base's name only when the icon file has no picture for it. The tree is our tree view on our tree data, whose node ids are GGG's, as PoB's are:
  ascendancy passives are listed by name under it and large cluster jewel passives (PoB's ids from 65536) counted,
  since our tree data draws neither.
- **The stats are PoB's**, the `PlayerStat` figures it saved with the code, labelled so. Codes made by other tools,
  ours included (`public/pobexport.js`), carry no stats; the view says so.
- **Our DPS** stands beside them, labelled as ours: `public/pobdps.js` reads the build back into the pieces our
  engine scores (main skill and supports, ascendancy and bloodline notables, the tree with its masteries, uniques by
  name, rare items' lines matched against the Crafting data's mods, buffs, flasks, anointment) and evaluates it.
  Tree jewels are read too: rare and magic jewels by their lines, radius and timeless uniques (a typical seed), and
  cluster jewels of every size with their notables, small passives and the jewels in their sockets. A line shared by several
  mods (base pool, essence, influence, bench, veiled, Eldritch implicit) is read as the one on the line's side of the
  item whose tier is nearest its numbers; a roll written as a range is read at its middle, as PoB rolls it. What
  can't be read (unknown lines and gems) is listed, never guessed. Nothing of
  the pasted build enters our data or scores: PoB stays a consultant (see "Path of Building" above). Our own export
  read back must give the engine's DPS within 5% (tested).
- **Read as worn** (2026-12-09). A unique is read by name, then the version whose own lines match the item's most
  is taken (Grand Spectrum's), and every line of the item that isn't one of that version's own is read through the
  wiki's item mod lines (`lineReadings` in the mechanics data, from poewiki's `mods` table, read by the
  vocabulary): a corrupted implicit (+1 to Maximum Power Charges), the random modifier a unique rolled (Watcher's
  Eye's aura mods, Ralakesh's Impatience's charge modifier), a Foulborn unique's mutation. Uniques the generator
  doesn't wear (they add nothing it scores) are read too (`readableUniques`), and unique flasks are worn as uniques,
  not as their base flask. Forbidden Flame and Forbidden Flesh allocate the ascendancy notable they both name,
  whichever sockets they are in. The ascendancy's small passives are counted by the engine on the nodes the build allocated (the generator's
  own builds: the shortest way to each notable, notables passed on the way included), and a choice notable's option
  (Assassination Style's Knife in the Back) is read by node id from GGG's tree export. A
  line none of these knows is listed under "Left out".
- **Cluster jewels** (2026-12-10): every cluster jewel, large, medium or small, in an outer socket or nested in
  another cluster's socket (Megalomaniac and Voices included), is read passive by passive. PoB numbers a cluster's
  passives from 65536 by its socket's expansion index (large socket << 6, medium socket << 9), the jewel's size
  (<< 4) and the passive's place (PassiveSpec.lua, BuildSubgraph); the places of its sockets, notables and small
  passives follow from its size and counts, and its notables take theirs in the game's order (the game files'
  PassiveTreeExpansionSpecialSkills, by stat row: `jewels.notableOrder`). So the allocated ids say exactly which
  notables and how many small passives the build took. Small passives get the enchant's lines, every "also grant"
  line (poewiki's cluster mods, domain 21, in `lineReadings`) and the jewel's "increased Effect". The sockets inside
  clusters are in the tree data (`pob.innerClusterSockets`, from GGG's export by `scripts/build_sources.py`).
- **Rare items' other lines** (2026-12-10). Path of Building writes an item's enchantments among its implicits,
  marked `{crafted}`. An implicit the Crafting data's base doesn't have is read: a random implicit (Warlock Gloves,
  Necrotic Armour), a corruption, the implicit of an Experimented or other base the data lacks. A quality
  enchantment takes the item's quality off its physical damage or defences ("Quality does not increase Physical
  Damage") and gives its stat per step of the item's own quality ("1% increased Attack Speed per 8% Quality", rounded
  down); "8% increased Explicit Defence Modifier magnitudes" raises the explicit modifiers with those tags. Any line
  still unread is tried through `lineReadings`; lines that change nothing we count (modifier limits, vendor price,
  attribute requirements, Tower lines) aren't listed. A pasted item's own quality replaces the planned 20% on its
  defences and weapon damage (uniques too). An item's "Curse Enemies with Frostbite on Hit" adds that curse to the
  build's curses.
- **Reworded modifiers** (2026-12-31). 3.30 turned "30% increased Rarity of Items found" into "+30% to Item Rarity" and
  "nearby Enemies" into "Enemies within 6 metres"; Craft of Exile, poewiki and players' codes each changed over at their own
  time. Lines are compared in one wording (`comparableWording` in `public/definitions.js`, `comparable_wording` in
  `scripts/definitions.py`; the list is `modifierRewordings` in `definitionsdata.js`), never shown in it. When a patch rewords
  more, add a pattern there: the Crafting tab's pasted items and `fetch_ninja_targets.py` use the same list. Before this, an
  Animated Guardian's "nearby Enemies have -10% to all Resistances" was skipped without being listed as unread. The export
  writes the data's wording, which Path of Building reads (its `ModParser.lua` turns "within N metres" back into "nearby").
  `lineReadings` also held 0 for lines first met as a roll from below zero ("(-40-40)% to Item Rarity"), so a pasted "+10% to
  all Elemental Resistances" counted as nothing; these are now read at 1 and scaled (`with_numbers_to_scale`).
- **Jewels with variants** (2026-12-10). Foil uniques (PoB's `Rarity: RELIC`) are uniques. A line PoB writes as two
  ("... if" / "6 Shaper Items are Equipped") is joined again when the two make a line the unique's text, a rule or
  `lineReadings` knows and the second half isn't a line itself. Bound By Destiny's "if N Shaper Items are Equipped"
  holds when that many worn items have the influence. Split Personality's lines are raised by 25% per allocated
  passive between the class start and its socket (`allocatedPassivesBetween` in `public/buildradius.js`; through a
  cluster jewel, the way round its ring is counted too). Sublime Vision leaves only its aura among the build's auras.
  Forbidden Flame and Flesh can name a choice notable's option (Knife in the Back, the Ascendant's Gladiator).
  Watcher's Eye mods are read as their line under "while affected by" the aura, also when only a rule reads the line
  (`with_aura_condition` in `scripts/mechanics_vocabulary.py`). Abyss jewels, in the tree or in an item's abyssal
  socket, are read against their base's abyss mods; any jewel line our jewel mods lack is tried through
  `lineReadings`.
- **Tinctures and Foulborn** (2026-12-10): a tincture's lines (poewiki's tincture mods, domain 34) are worn as a buff
  raised by its own "increased effect", up 80% of a fight (`TINCTURE_UPTIME` in `public/buildgen.js`, our estimate).
  Foulborn mutations are read with the unique's other lines; Foulborn Mageblood's "Rightmost N" keeps the last N
  planned flasks up. Lines the wiki doesn't list yet (Foulborn Victario's Flight's action speed, the second line of
  The Covenant's vestigial life-from-armour modifier) are added by hand in `scripts/build_mechanics.py`
  (`ITEM_LINES_NOT_ON_THE_WIKI`).
- **Beside the character** (2026-12-09): a Wickerman's Viscera (3.30's Head, Body, Arm and Leg slots) are the
  character's lines. An Animated Guardian's gear, kept in an item set named for it, gives its lines about allies
  (Kingmaker's +50% crit multiplier, Leer Cast's increased damage) and about enemies (Legacy of Fury's scorch,
  exposure on hit); Path of Building calculates only the active set, so its figure leaves these out. Skills run
  beside the main one give their buffs (a golem's speed, Righteous Fire's more spell damage), and a support in
  another group its lines about the enemy (Bonechill on Summon Skitterbots). A flask's own "increased effect" lines
  raise its buff.
- **Gems as set** (every level since 2026-12-09): the view sets each gem's level from PoB (the main skill's
  `gemLevel`, each support's `level`, the imbued support at 1) and the engine does the rest, exactly as for our own
  builds (`withGemLevels` in `public/buildgen.js`): the link item's "+N to Level of Socketed (Support) Gems" lines and,
  when most of its sockets are red, Dialla's Malefaction's red-socket line (PoB doesn't save which socket a gem is
  in); lines naming the skill or its tags; Empower's level less one. Each gem's lines then take that level's values
  (a level 24 Concentrated Effect's 42% more area damage, a corrupted level 4 Greater Multistrike's 55% more attack
  speed), and the main skill's damage comes from its per-level table, from 1 to 40. The values per level are
  poewiki's text for each level, read by our vocabulary (`byLevel` on each effect; `effectsAtGemLevel`); where the
  wiki's level-20 row disagrees with the gem's own text (Fork, Blood and Sand, Awakened Empower) the gem keeps one
  value. A gem the build doesn't set is at its planned level (`plannedLevel`: 20, a Greater gem's 3, an Awakened gem's
  5), so our generated builds go through the same steps. Discharge's hit is its base per charge times the charges the
  build keeps, each use counted with all of them, as PoB counts it.
- **The situation** is the build's own Path of Building configuration: a ticked condition (enemy chilled, frozen,
  ignited, on full life, a rare or unique enemy nearby, the chill's effect) holds all the time, as PoB counts it,
  in place of our estimate; an unticked "enemy on full or low life" and "rare or unique nearby" doesn't hold.
- **The DPS is in numbers** (since 2026-12-09), for spells, attacks, damage over time, the ailment a hit leaves,
  totems, traps and mines, and minions (since 2026-12-10), with how it adds up stage by stage: see "Damage in
  numbers" in docs/build-generator.md. A skill whose base damage the wiki doesn't list, or a minion whose monster
  our data doesn't have, gets no figure.
- **Changes to try**: every change one step from the build (`moveCandidates`, the same moves the build planner's
  agents weigh: a support swapped or linked, a unique in place of the rare in its slot, an aura, curse or Offering, a
  flask, an ascendancy notable) is tried on our damage (`damageChangesOf` in `public/pobdps.js`, about a second for
  2,700 changes), and the best six of each kind that raise it by 1% or more are listed with what they do to effective
  HP. By default only those keeping effective HP within 5% are shown: the biggest gains are often glass (Abyssus on a
  Cyclone Gladiator, +33% DPS for 59% of its EHP). Applying one makes it the build and tries the changes again;
  they can be undone one at a time. The build as changed can be written as a Path of Building code
  (`public/pobexport.js`): our reading of it, so what we couldn't read stays out. The character's level and its flask
  slots (life flask and tinctures too) are written as pasted; a flask a change took out isn't, and an added one takes a free slot.
- `npm run test:builds` reads a hand-made code covering these forms and reads our own export back.

### Checking a pasted build against Path of Building

Every PoB code someone shares is a free test of our engine: PoB saved its own figures in the code (`PlayerStat`),
so ours can be put beside them. The standard procedure:

1. Put the codes in `pob-code.txt` in the repository root, one per line (or files in a `pob-codes/` folder; both
   are gitignored, since a pasted code carries the ids of the player's items), and run `npm run check:pob-codes`
   (`scripts/compare_pob_codes.mjs [file or folder] [--tolerance 0.1] [--json]`). It reads each build exactly as
   the "Path of Building" view does (`ourCalculationOf`) and prints, per build, what it read, our figure beside
   PoB's for DPS (PoB's `CombinedDPS` less `CullingDPS`, since we don't count culling), hit DPS, average hit, life,
   energy shield, armour, evasion, suppression, block and resistances, a verdict for each (within 10%, or 5
   points for percentages: "match"; else "ours higher" / "ours lower"), and what was left out. The full report,
   with our damage stages, goes to `.cache/pob/codes-report.json`.
2. Effective HP and largest hit are shown but not judged: ours are weighed against our reference boss hit, PoB's
   against its configured enemy per damage type. Compare their direction between builds, not their size.
3. Sort every figure that doesn't match into one of:
   - **left out**: a piece we couldn't read (the "left out" list) explains it. Teach the reader, or accept it.
   - **a gap**: we read the piece but count it wrongly or not at all (a missing stage in the damage, a resistance
     source not reaching the sheet). Fix it in the engine or `public/pobdps.js`, and add the case to
     `npm run test:builds`.
   - **on purpose**: we model the game differently and can say why (ailment stacks below full, warcry uptime,
     PoB's configuration ticking conditions a build can't hold). Then ours is the better figure; note the reason.
     PoB's configuration is the build's own, so a difference that comes from it is worth naming, not copying.
4. A fix must leave our own export reading back within 5% (`npm run test:builds`), and PoB's figures stay a
   consultant's: they never enter our data or scores.

### The export's regression test

`npm run test:pobexport` (`scripts/pob_export_regression.mjs`, 2026-12-29) checks `public/pobexport.js` on builds players
really made. Each of the 26 PoE 1 codes in `scripts/pob-export-regression/builds-poe1.txt` is read as the view reads it,
exported, and read back. The passives, masteries, gems, worn items, socketed jewels and the lines on rares and flasks are compared with
the original, and what is lost, added or reported as left out must equal `baseline.json`. That file is therefore also
the list of what the export can't carry yet. Class, ascendancy and main skill must always survive.

- A new loss is a regression. After an improvement, check the lines it prints, then save them with `-- --update`.
- It runs by hand or from the pre-commit hook, and there only when `pobexport.js`, `pobimport.js` or the test itself
  changes. A change to our reader (`public/pobdps.js`) or rebuilt crafting data can move the baseline too.
- `-- --add <file>` adds codes, one per line. It takes out what could lead back to a player: the game's unique id of each item,
  rare items' names, import settings, notes, titles, labels, the tree link and PoB's saved figures. It refuses a code
  whose export changes by that. Never add a code to the file by hand; the test fails on one that isn't clean.
- PoE 2 has no such test: `public/pob2export.js` writes our planner's plans, not a pasted build.

### The self test

Pasted codes test the builds players make; `npm run test:selftest` (`scripts/self_test_builds.mjs [--count 12]
[--seed 1] [--match 0.75] [--no-pob]`) makes its own, so every kind of piece gets tested, not only the popular ones
(2026-12-10):

1. Random builds from a seeded generator (the same seed gives the same builds): a main skill, an ascendancy, a weapon
   it can use, supports that fit it, ascendancy notables, uniques for the armour and jewellery slots (a weapon
   unique of the drawn kind), auras and heralds, and flasks. Each piece comes from the skill's archetype (its effects
   name one of the skill's tags or damage types) with the chance `--match`, else from all pieces, so most builds
   hang together and some are odd on purpose. The generator's planner grows the tree with its jewels and cluster
   jewels (`rebuildFromNames`), and the gear solver fills the rare slots.
2. Each build is exported (`public/pobexport.js`) to `.cache/pob/selftest/ours/`, and read back by the Path of
   Building view's reader: the **round trip** must give the engine's own DPS, life, energy shield, armour and
   evasion within 5%. A difference there is our export or our reader, not PoB.
3. Path of Building calculates each file and saves it again with its figures (`scripts/pob_headless.py`, which runs
   `scripts/pob_headless.lua` the way PoB's own `HeadlessWrapper.lua` does) into `.cache/pob/selftest/pob/`, and
   `compare_pob_codes.mjs` sets our figures beside PoB's as for pasted codes (report:
   `.cache/pob/selftest/report.json`; what each build was made of: `.cache/pob/selftest/builds.json`). The
   differences are sorted as above. Beside each calculated file PoB's whole numeric output (`*.output.json`, with
   its increased and more damage sums per damage type as `Inc:Cold`, `More:Cold`) and every damage and defence
   modifier it counted with its source (`*.modifiers.log`) are saved, so a difference can be traced to the line
   that makes it.

Running Path of Building without its window: `POB_DIR` names a folder with its Lua sources (an installed PoB
Community, or the `src` folder of a clone of its MIT repository); on Windows the installed copy in
`%APPDATA%\Path of Building Community` is found without it. The Lua runtime is `POB_LUAJIT` or a `luajit` on the PATH
(Linux, macOS: LuaJIT and the `lua-utf8` module PoB needs); without one, on Windows, the LuaJIT library the installed
PoB ships (`lua51.dll`) is loaded through Python's ctypes. The window stand-ins (`_SimpleGraphic.def.lua`) are fetched
once from PoB's repository at the installed version. A few seconds start PoB, then each build takes well under a
second. The stand-ins' `Inflate` does nothing, so the driver brings its own (zlib through LuaJIT's FFI) for the
timeless jewels' tables; PoB keeps a decompressed copy of each table it reads, as it does with its window. A build
PoB fails to calculate is listed with PoB's error, and the next one is calculated all the same.

What the self test made us fix (2026-12-10): the export now writes the 20% quality the engine assumes on armour and
weapons, the runegrafts (as PoB's Overrides on their masteries) and the link-holding weapon in Weapon 1; the reader
reads an off-hand weapon as a weapon, the main skill group's slot as the link item, a flask's duration and charge
lines (as the engine's crafted-flask terms), a timeless jewel's keystone from its conqueror, PoB's boss setting as a
unique enemy, and takes a modifier of several lines only when every number fits one of its tiers; the engine counts
the ascendancy's small passives (and notables passed on the way) and no longer raises a shield's block by "increased
Defences from Equipped Shield". The round trip evaluates the read-back build with the engine's own condition
weights, since PoB's Configuration holds conditions only as ticked or not. Later rounds (2026-12-11): solved rares
keep their base's implicit text, so the export writes it (a Vanguard Belt's armour and evasion were lost); a pasted
flask's "during Effect" lines are its buff; The Pariah's version goes by its socket colour, which the export writes;
an Eldritch implicit is never taken for the base's own implicit; and life is compared with PoB's unreserved life
(not under Chaos Inoculation). Seed 5: an item's supported-by line is refused only when it would change how the skill
is used (totem, trap, mine, Blasphemy-like aura, minions), not for any type it adds (an item's Multistrike counted
only beside a Multistrike gem); spectres take their kind from the linked gems only; a weapon base's own implicit is
recognised when read; a gem is exported at level 3 only when the wiki tags it Exceptional (Elemental Penetration is
drop restricted but goes to 20); and unnamed jewellery goes out on a base with no implicit (the Kalandra "Ring",
Unset Amulet, Cord Belt; quivers have none, so they still go out unnamed).

What the self test still shows, on purpose or not yet modelled: our DPS is higher on most builds (averaged
conditions PoB only counts when configured: Longshot, Point Blank, extra brands and traps; increases of every damage
type summed onto a multi-type hit; socketed-gem lines counted for both a body armour and a two-handed weapon as the
six-link), flask buffs count at their uptime where PoB counts a flask as always up (most of the evasion, armour,
suppression and chaos resistance gaps), PoB's base evasion of 15, and energy shield 10-30% above PoB's from a source
not yet found.

The reader's own gaps found on the way (2026-12-10): stance skills are read with PoB's Stance setting (Blood Stance
when unset, as PoB defaults), since our buffs are named by stance and "Blood and Sand" alone matched nothing; a unique
jewel with one version per line or ring (The Light of Meaning, Thread of Hope) is read as the version its lines name,
not the first; our export writes flask slots active, as PoB applies only an active flask; and a one-hander held with a
shield is named (`shieldHand`). docs/build-generator.md ("Readings fixed against 21 pasted builds") has the engine's.

## Where the game data comes from

Public sources only, so anyone with this repository can rebuild it (`npm run builds:build`), gathered by
`scripts/build_sources.py`. The rare-gear affixes come from the Crafting tab's data (Craft of Exile's public files,
`npm run craft:build`), which every clone can rebuild too:

| What | Source | How it's read |
|---|---|---|
| Keystones, notables, ascendancy notables, bloodlines, and which class each ascendancy belongs to | GGG's [passive tree export](https://github.com/grindinggear/skilltree-export), published for tool makers | Downloaded once a week into `.cache/skilltree/`. It is the authority on what is on the tree now: the wiki and the game files also keep removed and league-only nodes |
| Ruthless's tree, ascendancies and bloodlines | The same export's `ruthless.json` | Downloaded once a week into `.cache/skilltree/ruthless.json`; read like the main tree into `ruthless-poe1.json` and `tree-poe1-ruthless.json` |
| Abyss jewel mods (the eye jewels in uniques' abyssal sockets) | poewiki.net's `mods` and `mod_spawn_weights` tables (domain 13) | Each eye jewel's pool is the mods spawning with its tag (`abyss_jewel_summoner` for the Ghastly Eye) plus `default` |
| Named spectres (`scripts/spectre_monsters.py`) and Raise Spectre's maximum by gem level | [poedb](https://poedb.tw/), community-maintained like poewiki | Written by hand with a link per monster; the aura lines are read by the vocabulary |
| What named effects do when the wiki doesn't say: Malediction, shrine buffs (Impenetrable, Blunderbore's Lesser Brutal and Massive), Velka's Brine Ground and Barnacles | [poedb](https://poedb.tw/) pages, linked from each statement in `scripts/mechanics_statements.py` (read 2026-11-30) | Values written by hand as named constants; uptimes are our estimates (`movingLingering`, `noFlask` in `public/buildgen.js`) |
| Gems: tags, attribute and level requirements, stat text, cast time, effectiveness and crit at level 20 | poewiki.net's Cargo tables `items`, `skill_gems`, `skill`, `skill_levels` | `scripts/poewiki.py`: pages of 500 rows a second apart, cached a week in `.cache/poewiki/`, backing off on 429. The wiki keeps a skill's level-independent values on a "level 0" row, used when level 20 has none |
| Lines a pasted item can carry (corrupted implicits, random modifiers, Watcher's Eye mods, Foulborn mutations, enchantments, tinctures, cluster jewels' small passive lines): the PoB view only | poewiki.net's `mods` table, domains 1, 10 and 34, and 21 without its "Added Small Passive Skills also grant: " beginning (`scripts/build_sources.py`, `fetch_item_mod_lines`) | Each line read once by the vocabulary at the middle of its ranges, by template, into `lineReadings` (about 3,600 read; unread ones are left out and listed when a pasted item has them) |
| Every cluster jewel notable, of any size; the ascendancies' small passives and choice options (Knife in the Back): the PoB view only | poewiki.net's `passive_skills` (`affliction_` ids); GGG's tree export (`ascendancy_extras`) | Into `jewels.notables`, and each ascendancy's `smallPassives` and its notables' `choices` |
| Skills' own damage at level 20: a spell's hit, an attack's added damage, a damage over time per second (only for damage in numbers, never the power score) | poewiki.net's `skill_stats_per_level` (the game files' stat ids: `spell_minimum_base_fire_damage`, `attack_minimum_added_..._damage`, `base_..._damage_to_deal_per_minute`) | `scripts/build_sources.py` (`fetch_gem_damage`), the same paging and cache. Secondary effects (explosions, burning ground) are left out |
| Uniques: category, base, requirements, implicit and explicit stat text | poewiki.net's `items` table | The version that still drops stands for the item; legacy versions are dropped |
| Unique jewels' radius and limit | poewiki.net's `jewels` table (joined to `items`) | The size word under the item's name ("Medium", "Variable" for Thread of Hope); the sizes and rings themselves from GGG's game files (`PassiveJewelRadii`, exported into `.cache/dat/poe1-jewel-radii/`) |
| Keystones granted by timeless jewels | poewiki.net's `passive_skills` table | Only listed in `game-poe1.json`, so poe.ninja's keystone shares can be named; the generator doesn't pick them, since they need a specific jewel |
| What timeless jewels do to the passives in their radius | GGG's game files (`AlternateTreeVersions`, `AlternatePassiveSkills`, `AlternatePassiveAdditions`, the stat description files) | Exported into `.cache/dat/poe1-timeless/` and `.cache/dat/poe1-timeless-files/` once per patch by `scripts/timeless_conquest.py`; a typical seed, not a chosen one |
| Skill types and support rules | GGG's game files via `pathofexile-dat` (`ActiveSkills`, `GrantedEffects`, `ActiveSkillType`, `ItemClasses`) | Exported into `.cache/dat/poe1-skills/` once per patch. Also fill in gem tags the wiki lacks |
| Rare gear affixes and base items (the gear solver) | The Crafting tab's modifier data, from Craft of Exile's public data files (`npm run craft:build`): every mod source and base item; each base's implicit, defences and requirements from poewiki.net's `items` and `armours` tables | `scripts/build_gear_mods.py` into `public/data/craft/gear-poe1.json`, not committed. Optional: without it the generator uses fixed gear figures |

Requests carry a generic client name, nothing about who runs the script. `--refresh` on `build_game_data.py` or
`build_mechanics.py` asks again before a week is up.

## What people play (poe.ninja's archetypes)

**Archetypes** are poe.ninja's own pairing of an ascendancy and a main skill. `scripts/fetch_build_meta.py` asks
poe.ninja's search once per ascendancy, which counts that ascendancy's characters by main skill: every archetype
with 20 or more characters and its population. Auras and Vaal skills (cast beside the plain skill) don't count as
main skills. It then asks once per archetype for the 120 most played (80 in a past league): those answers aggregate
every matching character (the uniques worn, keystones, support gems, auras, bloodlines, as shares) and give columns
for the top 100 characters by level (life, energy shield, EHP, DPS, the damage split and whether the damage is a hit
or over time). Searches don't return armour, evasion, suppression or block; `fetch_build_meta.py 120 5` opens 5
characters per archetype for those, but that costs a request each and poe.ninja rate limits it (HTTP 429), so it is
off by default. On a 429 the requests wait as long as poe.ninja asks (30, 90, 240 s), then stop sampling;
`--cached` rebuilds from what is already in the disk cache without asking poe.ninja anything. Medians come from the
highest-level characters, so they describe finished builds.

**Since 2026-11-23 the script can't read new builds.** poe.ninja's `data/index-state` no longer lists the build
snapshots, and its own builds page (Covens league) now searches through `api/protected/poe1/builds/<hash>/search`, a
path meant for its site, which this script doesn't follow. `fetch_build_meta.py` stops with that message and leaves
the meta files as they are (Allflame and Mirage, built 2026-11-11); the refetched index-state also means `--cached`
has no snapshot list to rebuild from.

**Reading the answers.** The search answer is protobuf. Its dimension values are indexes into name lists in
poe.ninja's "NDIC" format (`builds/dictionary/<hash>`): a header with the entry count at byte 12, the block count
at 28 and the size of the lengths at 32, an 8-byte table entry per block, each name's length as a varint, then the
names (worked out from the files, 2026-11-10; `parse_dictionary` raises if the lengths stop adding up). The
per-skill `mode` column is 0 for hits (Winter Orb) and 2 for damage over time (Righteous Fire).

**Which leagues.** The running softcore trade league, plus each past one poe.ninja still lists whose address is its
name. Exilecon qualifiers are SSF events and are left out. Ancestors is left out too: it used Phrecia's
ascendancies, and poe.ninja answers a filter on an ascendancy nobody had with the whole league. An archetype played
in a past league with 20+ characters is marked **Proven** and ranks a quarter higher.

**Traits** (`public/builds.js`): damage types are those with 25%+ of the DPS, else the skill's tags; hit or DoT is the
majority of the measured mode, else a guess from the skill's description and a short list; the pool is energy
shield from 70% of life + ES, life under 30%, hybrid between; a defence layer counts from a median of 20,000
armour or evasion, 90% suppression or 50% block. Delivery (spell, melee, bow, totem, mine, trap, brand, minion,
trigger) comes from the skill's tags, with minions told apart by name and description because Absolution carries the
Minion tag.

**Budget.** The browser prices the uniques on poe.ninja through the same proxy as the Farming tab, and an
archetype's cost is each unique's price times the share of its players wearing it: a build half its players run
with Mageblood costs half a Mageblood. A unique listed several times is priced as its unlinked line with the most
listings, so uniques whose mods set the price (Watcher's Eye) read as their common roll and the cost undercounts
builds that need a specific one. Under 5 Divines is cheap, 5 to 30 medium, more is expensive.

**The questions** narrow the archetypes in order: class, ascendancy, damage type, hit or DoT, playstyle, life or
energy shield, defence layer, budget. Any can be skipped or changed from the chain; an option that would leave
nothing stays visible but disabled, and changing an early answer drops later ones that no longer fit. The chain is
kept in the link (`?b=class:Witch,ascendancy:Elementalist`) and in the browser.

**The spin wheel** holds up to 12 archetypes that fit the answers so far, outside the 20 most played, with 40+
characters, top characters at a median level of 95+ and 40,000+ EHP: niche but proven playable. With none left it
falls back to every remaining archetype and says so.

In the ideas view the wheel spins over a dozen of the best ideas that fit the answers and the player bands shown.

Planned next: advice rules in our own words with sources, leveling suggestions, and links to the Farming cards a
build suits.

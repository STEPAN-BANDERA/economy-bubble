# Crafting data and how the Crafting tab works (studied 2026-10-10)

PoE 1 only; PoE 2 has its own engine: [crafting-poe2.md](crafting-poe2.md).

*Part of the [project docs](README.md); the [main README](../README.md) covers building, running and maintaining the project.*

**Flasks** (2026-12-01). The flask bases (utility, Silver, Iron, life, mana and hybrid) are bases like the others,
marked `magicOnly` in `index-poe1.json` and holding only their base pool (no influence, essence, fossil, veiled or
bench mod reaches a flask). A flask is magic: one prefix and one suffix. The planner (`public/craft.js`,
`planMagicItem`) crafts it with a Transmutation and Alteration spam, until both targets show or one shows alone and an
Augmentation adds the other, with the same exact odds the rare plans use for their clean Alteration start
(`cleanAlterationOddsOf`). The Workbench shows only the currencies a flask takes (`actionAllowedOn`: Transmutation,
Alteration, Augmentation, Annulment, Scouring), and the engine refuses the rest. Harvest and bench crafts for flasks
and flask enchantments (Instilling Orbs) aren't modelled. `npm run test:craft` checks the planned chance per Alteration
against rolled Alterations.

**Craft of Exile** serves its data as plain JSON (`/json/data/main/poec_data.json`, about 8.6 MB). The useful parts:

- `modifiers`: every mod with its affix (`prefix`, `suffix`, `eldritch_red`/`eldritch_blue` for
  Exarch/Eater implicits), mod groups (two mods of the same group can't share an item), tags (what fossils
  and metamods act on), and a source group (`mgroup`): 1 base, 2–7 Shaper/Elder/Crusader/Hunter/Warlord/Redeemer,
  8 fossil, 10 veiled, 11 bench, 13 essence, 14 beast aspects.
- `tiers[mod][base]`: per base type, the tiers with item level, spawn weight and value ranges. Veiled mods
  aren't minable; their weights were measured by the Prohibited Library community. Eldritch implicits' weights are in the game
  files (`Mods` table, `SpawnWeight_Values`): on 2026-12-31 Craft of Exile's matched the 3.30 files for all four armour slots.
  The mod table's chance for one is its weight over all implicits of its side at that Ember or Ichor tier.
- `basemods`, `bases`, `bitems`, `bgroups`: which mods each base type can have, item names, affix limits.
- `fossils` (tag multipliers: `{"chaos":1000,"lightning":0}` is ×10 chaos, no lightning), `essences`
  (per base, the forced mod), and `poec_common.json` → `benchcosts` (bench costs per mod, base and tier).

Its JavaScript (`packages/package.js`) has two tools, which this site copies:

- **Emulator** (`poec_sim*`): apply one currency at a time to an item. A mod roll builds the pool (right
  item level, free prefix/suffix slot, no clashing mod group, metamod and fossil filters) and picks by
  weight. A reforge rolls 4/5/6 mods with chances 8/12, 3/12 and 1/12 (3/4 mods at 65/35% on jewels).
  Alterations give 1 or 2 mods, half and half. Chaos Orb keeps the side protected by "Prefixes/Suffixes Cannot
  Be Changed". Veiled Chaos rerolls with one veiled mod on a random open side; Veiled Exalt adds a veiled mod on a
  random open side, then removes another random mod (so it needs room and never fills the item); unveiling offers 3 by weight. Eldritch Chaos/Exalt/Annul act only on the
  dominant side (Exarch stronger: prefixes; Eater stronger: suffixes). Orb of Conflict raises one eldritch
  implicit a tier and lowers the other. Orb of Dominance needs two influenced mods, removes a random one and
  upgrades another (elevated past the top tier). The recombinator keeps either base, averages item level,
  pools both items' prefixes (and suffixes), draws how many survive from a table by pool size (2 → 1 or 2
  at 2/3 and 1/3), then picks them at random. Only one exclusive mod (crafted, metamod, essence, veiled,
  Aspect, elevated) can be kept; since 3.26.0 (2025-06-12 update) a second one picked still uses up its
  slot, so exclusive mods make a pool bigger without adding anything (crafted fillers no longer help). Beasts: Craicic Chimeral imprints a magic item, Farric Wolf
  Alpha swaps a prefix for a suffix, Farric Lynx Alpha the reverse, the four Firsts add an Aspect suffix.
- **Simulator** (`poec_nsim*`): you chain steps ("chaos until these mods, else go to step 2") and it runs
  the emulator thousands of times to report average cost. The Crafting tab does the same check per method,
  and instead of sampling it also computes each method's odds exactly: a recursion over which targets are
  hit, which are dead (their mod group taken by a wrong tier), and how many prefix and suffix slots are used.
  Junk mods can't repeat their group, so junk weight shrinks as junk lands: an even share per junk group,
  except that a junk group with a quarter or more of its side's junk weight is followed on its own. Fossils
  make that common (Aetheric + Corroded + Metallic + Shuddering on a wand: Spell Damage is 97% of the
  prefixes; once it lands, the gem prefixes are most of what's left, which gives Craft of Exile's 13 tries for
  both gem prefixes; with even shares it came out at about 2,700).
  The exact odds match 40,000-roll simulations within error, and they also work for one-in-a-billion crafts.

**poe.ninja builds**: `/poe1/api/data/index-state` gives the build snapshot version,
`/poe1/api/data/build-index-state` the top class + skill pairs, `/poe1/api/builds/<version>/search` is
protobuf (the character and account names are string columns: message 1, field 12, values in field 7), and
`/poe1/api/builds/<version>/character?account=&name=&overview=&type=exp` returns the items as JSON. The
script keeps only the rare items and drops player names. Hybrid mods show up as two separate lines, not
always next to each other, so it pairs lines when no single mod explains them, and again when a side holds more
mods than the base allows (`33% increased Armour and Evasion` and `15% increased Stun and Block Recovery` each
match a mod alone, but on a full item they are one hybrid prefix; two bench crafts can be one hybrid craft too).
Since 2026-11-23 `data/index-state` has no `snapshotVersions` (the same change `docs/build-maker.md` describes for
`fetch_build_meta.py`): the script then says so, leaves its target file as it is and exits normally, so
`npm run craft:build` still reaches the Ruthless step and the Popular builds keep their last suggestions.
An item that still doesn't fit is skipped: the game sums the same stat from two mods into one line
(`130% increased Energy Shield`), which can't be split back reliably.

**Plans.** The planner treats a craft as a Markov decision process. A state is which wanted mods are on the
item, which are blocked by a wrong tier of the same mod group, how many junk mods sit on each side, and which
wanted mod (if any) is fractured. From each state it knows every move and the exact odds of where it leads:

- reforges: Chaos, essences, fossils (Hollow included), Veiled Chaos, Harvest reforge with a type and "more
  likely", Eldritch Chaos on the dominant side, "Prefixes/Suffixes Cannot Be Changed" + Chaos;
- Fracturing Orb (a random mod becomes permanent; a junk fracture ruins the base);
- slams: Exalted Orb with a cheap bench craft blocking the other side, Exalted Orb under "Cannot roll
  Attack/Caster Modifiers", Eldritch Exalt, Veiled Exalt, Harvest "add a mod of a type";
- removals: Annul, Eldritch Annul, metamod lock + Annul (only the unlocked side can lose a mod; the metamod
  itself can eat the Annul), "Cannot roll Caster/Attack Modifiers" + Annul (Annulment, unlike any reforge,
  respects those metamods on explicit mods, so wanted caster mods stay: with "Prefixes Cannot Be Changed" +
  Veiled Chaos repeated, a wrong unveil is picked as a non-caster mod and annulled this way, which makes the
  veiled prefix nearly free next to two +1 gem prefixes; 3.30 ends that protection, see "Patch rules" below),
  metamod lock + Scour; Farric Wolf/Lynx Alpha swaps;
- metamod tricks: "Prefixes/Suffixes Cannot Be Changed" + Chaos or + Harvest reforge (today's "reforge keeping
  prefixes/suffixes"), "Cannot roll Attack/Caster Modifiers" before a slam, and "Can have up to 3 Crafted
  Modifiers" so a blocker and an Attack/Caster metamod share one slam;
- from a fresh base, Alteration (+Augmentation) then Regal, with or without a Craicic Chimeral imprint.

It finds the cheapest strategy from every state at once by policy iteration: start from a strategy that is
sure to finish, solve its expected costs exactly (a sparse linear system, solved directly by eliminating
states in Markowitz order), switch every state to its cheapest move, repeat until nothing changes. An
Alteration start is one more unknown in that system: with its rule for which Regal results to keep fixed, its
value is linear in the states' values, and a ruined item links back to it (`keptRow` in `craft.js`). Carried
over from the round before instead, the starting-over cost lagged behind, and every state that can ruin the
item was priced a little too high (6% on the chaos wand: the solver said 18,016c, its own strategy simulated at
16,938c; now 16,954c). The keep rule is improved like a move: a better one for the new values is another round.
Progress is
kept: an Annul that takes a wanted mod costs that mod, not the whole craft. Each method family is also solved
on its own (with every finishing move allowed) so they can be compared. Fossil combinations of up to four are
scored by the value of what they roll; the best three join the solve, and so do the three that hit the wanted
mods most cheaply in one reforge (when one hard mod dominates the cost, the whole-craft values barely differ), and
the two that hit one side's wanted mods most cheaply (fossil the gem prefixes, then do the suffixes another
way). Only the mods fossils roll count for those (a veiled or essence-only wanted mod never comes from them). The
"Ways to start" table also prices the alternative for each reforge: rolling until a chosen set of wanted mods lands
at once, then finishing. It can't beat the plan's stopping rule, which may stop at that set too. The plan shown is the likeliest
path through the strategy. Prices: the exchange; Harvest lifeforce amounts from Maxroll's 3.24 guide (Harvest
"reforge keeping prefixes/suffixes" is no longer in the game); beasts and recombinators use editable estimates.
What the chosen league hasn't traded enough in the day takes the realm's main league's price (`mainLeagueFallback` in app.js),
marked "estimate" with that league's name; on Ruthless it is converted at Ruthless's Chaos price. The supply check still
goes by the chosen league, so such an item counts as one bought from players, a few per craft. PoE 2 fills missing prices the same way.
The planner runs in Web Workers (`public/craft-worker.js`), two at once: one without fossils and one with them
(fossil plans, the fossil lab, Best mix and the Recombinators with fossils). Each worker hands over every plan
as soon as it is made (`plan`'s `onPlan`, a preview without the graph and currency count), so the list fills
in this order: Essence spam, Alteration / Regal, Chaos spam, Veiled Chaos, Harvest, Eldritch currency, Best
mix, prefixes first, suffixes first, the Recombinator. The fossil plans are worked out alongside but shown
last, once the other worker is done; the same plan from both workers keeps the cheaper version. While a plan
is being worked out the item's mods and settings are locked, and a new item waits for the current plan rather
than stopping the workers mid-run (on a big craft a worker holds about a gigabyte).

Memory: one solve is a graph of every reachable state with every move and reforge outcome (on a 6-mod wand,
13,164 states and about 2.7 million edges, 150 to 200 MB of objects). A method's solve is shrunk as soon as
its plan is made (`shrinkSolve`): only the states its strategy can reach keep their moves, the rest keep their
value and chosen action (all Best mix's warm start and fossil scoring read). Best mix stays whole: much is
built on it. Cutting rare reforge outcomes was tried and dropped: on hard crafts the hits are the rare
outcomes, so it changed costs by up to 7% (or by under 0.3% while saving nothing at a smaller cut).

**Hardest mod.** A table under the plans (`rankModDifficulty` in `craft.js`, instant) ranks the wanted mods by
their best chance per pick: a random roll (share of its side's pool at the wanted tier), an essence or bench
craft (always), Harvest "add a mod of a type" (share of that type on its side: the only mod of a type is always
added, only the tier is luck), Harvest reforge with a type, or veiled + unveil; and which types are shared with
other mods. The hardest one is the mod to buy fractured. It's a rule of thumb: the full plans below price
every method, and fossils and later steps can change the answer (a wand's two +1 gem prefixes come from
Aetheric + Corroded + Metallic + Shuddering, the veiled prefix from a locked Veiled Chaos, so the mod to fracture
is the one nothing forces).

**Fractured base and side order.** A button under the plans runs the whole planner once with nothing
fractured, then once per wanted mod starting from a base with that mod fractured (its price not counted), on a
third worker, and ranks them by what the rest of the craft costs. That measures how hard each mod is to get
later with every method, not its weight: a rare mod that a Harvest reforge or add can force (few mods share its
type) is easy later, so fracturing it wastes the item's one fracture. A mod whose rest costs more than "nothing
fractured" makes the craft dearer than no fractured base at all.

Each of those runs also prices the side-by-side way deterministic crafts are done (`spec.sideOrder`,
`planSideOrders` in `craft.js`): all the prefixes first, then the suffixes, and the reverse. The first side is
a solve of its own in which no move or reforge may aim only at the other side (a slam that can only bring a
suffix, or "Prefixes Cannot Be Changed" + Chaos, waits until the prefixes are done; `onlyAimsAtOtherSide`).
The strategy for the first side is chosen only for that side, as a crafter doing it would, with one exception:
a fractured wanted mod of the other side. While choosing, an end of the phase (the first side complete) is
worth what the best strategy pays to finish from it with the other side's wanted mods counted as junk, except a
fractured one (`keyWithOtherSideAsJunk`). So a wanted mod of the other side that lands by luck is a bonus it
doesn't aim for, but fracturing one first is worth aiming for: the usual opening (roll a suffix, fracture it,
then work on the prefixes, with a lock where it helps). The plan then says so ("Fracture a wanted suffix
first"). The phase ends as soon as that side is complete (`solve`'s `phaseGoal`: done states carry their cost
as `term`; an end state the best solve never reached has no price, and the phase plays on from it). The same
strategy is then priced twice (`phaseCostWithEnds`): with every end free, for what the first side alone costs,
and with each end at what finishing really costs from it, which counts luck and wanted mods an Annul knocked
off. That gives the cost of "this side first, then finish", which can't beat the best plan with no fixed order
(when it plays the same strategy, rounding can put it a hair below, so it is held at the best plan's cost), and
its steps, Fracturing Orb included (traced before the pricing, so they read as chosen). Without the fracture
exception the order that doesn't suit the item cost 3-4 times the best plan on the regression wands (finishing
that side under a lock needs two specific mods at once); with it, both orders cost within 2% of the best plan.
The plan list shows both orders as plans of their own (`spec.sidePlans`); the other plans
come out the same with or without them.

**Fossils.** The fossil thread scores every combination of up to four of the most useful fossils (Craft of
Exile's fossil calculator) and adds what only today's prices can tell. Before pricing, a quick score keeps the
150 best for all wanted mods together, plus the 25 best for each side's wanted mods alone (each mod's chance to
be on the item after one reforge, estimated with one pick per mod group and at most three mods per side, so
Shuddering blocking mana prefixes and Faceted's socketed-gem suffixes are counted). The **fossil lab** lists, per
combination, the chance one reforge rolls each wanted mod and all of them, cost and clicks per try and per full
hit, and the whole craft when it opens with that combination and then plays the cheapest strategy; the best of
each size (1 to 4) by each measure is on top. When both sides have wanted mods, it also lists the three cheapest
combinations to land each side's mods together, Craft of Exile's question when only, say, the gem prefixes are
asked for (on the regression's Opal Wand: Aetheric + Corroded + Metallic + Shuddering, 8.04% a try for both +1 gem
prefixes, against Craft of Exile's 8.031%). Besides the cheapest fossil plan there are two more:
**fewest clicks** (the same solve with every fossil, resonator, orb, beast or bench craft priced at one click;
bulk payments like dust, gold, lifeforce and sulphur don't count, so Harvest and the Allflame bench are left
out) and **cost and clicks balanced** (each click priced at what a click of the cheapest fossil plan costs,
shown only when no other plan is both cheaper and needs fewer clicks). Their chaos costs come from simulated
crafts. Every plan shows its clicks per craft from the same simulation.

**Fossils + Recombinator.** Two inputs, each rolled with fossils until it carries a set of wanted mods (or a
clean Alteration item), recombined into an item with 4-5. Each input is an exact spread of results: which extra
wanted mods it brought, how much junk on each side (junk goes into the pool and lowers the odds). A wanted mod
on both inputs is assumed to count twice in the pool (only one copy can stay); guides disagree on this (an
AoEAH 3.29 guide says duplicates "shrink the pool", while Pohx's sceptre recipes deliberately put damage over
time multiplier on both inputs). Every item a recombine can make is solved as a state, so the plan finishes
from wherever the recombine lands.

**Other starting points.** The steps follow the likeliest result. Under each plan, "Other starting points"
lists the other ways the opening (the first spam, Alteration and Regal, a recombine) can leave the item, with
their chance, what's left to pay, and the plan from there; the fossil plans also get a state graph per start.

**State graph.** For the three best plans the worker also runs the strategy about 500 times through the
state machine and draws it: columns by how many wanted mods the item has, boxes for classes of states
(prefixes/suffixes done, fractured, junk count, slots full, magic stage, imprint saved), arrows for the
moves the strategy makes (thicker = more often per craft; dashed arrows back are setbacks). Clicking a state
lists every move from it with its expected cost to finish, so you can see which choices are close and why the
strategy picks the one it does. The simulation also gives the spread of the total cost (median, 10th and
90th percentile) next to the exact average. `craftgraph.js` picks the states and arrows worth showing and
`craftgraphview.js` draws them, for the PoE 2 tab too ([crafting-poe2.md](crafting-poe2.md)).

**Crafting (Ruthless).** The same planner with Ruthless rules (GGG's "Announcing Ruthless" post and a
250-hour player review on the forum): no crafting bench (no bench crafts, metamods or blockers); no Veiled Chaos
Orbs, Orbs of Binding, Orbs of Dominance, influenced Exalted Orbs or Awakener's Orbs; no Harvest crafts at all
(reforges and resistance swaps are gone, and lifeforce is left unpriced so the rest are skipped too); no Wild
Bristle Matron (a wrong metamod comes off at the bench); no Chaotic Resonators, and essences only upgrade a normal
item, so an essence or fossil reforge is priced as Scour + essence, or Scour + fossils in an Alchemical
Resonator. Prices come from the last 24 hours of the Ruthless league in Orbs of Alchemy, the main currency there.
Its Popular builds come from poe.ninja's Ruthless league (`python3 scripts/fetch_ninja_targets.py 8 4 --ruthless`
writes `targets-poe1-ruthless.json`).
Not modelled: in Ruthless a reforged influenced item loses its influence. Ruthless lost unpredictable
recombination in 3.26.0, so plans there have no Recombinator routes and the Workbench offers predictable mode only.
The Workbench follows the same rules: no Veiled Chaos or influence buttons (influenced Exalts, Awakener's,
Dominance, the Harvest influence crafts), and a fossil reforge charges an Alchemical Resonator, plus an Orb of
Scouring on a rare item (`applyFossils` with `{ fossils, ruthless }`).

**The Simulator** (2026-12-22): the PoE 2 tab's simulator on this tab's engine, with the same page and flow
(steps, conditions, on success / on failure, results, costs, items, instructions: [crafting-poe2.md](crafting-poe2.md),
"The simulator"). Its methods (`public/craft1sim.js`) are the Workbench's currencies through `craft.js`'s `apply`:
the basic orbs, essences (best tier and the one below), single fossils, Veiled Chaos and Veiled Exalted Orbs (unveiled
at once, keeping a mod some condition wants when one is offered, otherwise the first), Harvest, influence, bench,
beast and Eldritch crafts, each where the base and Ruthless allow it. Left out: fossil combinations, Awakener's Orb
and the Recombinator (they need a second item), and the Allflame bench. It crafts the item picked on Popular builds
or in the Item builder, with its influences; a white base has no exchange price, so its price is typed into the
starting item's card. Saved per item in the browser (`craftSim`, Ruthless `craftSimRuthless`).
`npm run test:craftsim` checks it: every method runs, Alteration's pass rate against the exact odds, the cost per
item, unveiling. The Workbench's own "Simulator" box (one currency against the exact odds) stays as it was.

**Predictable recombination** (3.26+): you pick which mods to keep from the two items, and the game shows a
success chance that drops with more and higher-tier mods; a failure destroys both items. GGG hasn't published
the formula (one 3.29 guide reports about 8% for any crafted mod, down from 40-50% in 3.27), so the Workbench
takes the chance you read in-game, and plans still use the unpredictable mode.

**Allflame bench**, from 3.29 guides: 2 to 4 outcomes depending on the currency; Intangibility (the chance the
next craft shows one outcome) rises with each craft and carries over when the item is the base of a
recombination; 3.29.1 added Ancient Orbs and Orbs of Chance; Sulphur costs about 1,000-2,000 for most crafts
and 50,000+ for a Fracturing Orb, and less on jewels. It is off by default for now, until further notice: Vesper, who runs
it, isn't in the game. Switching it on (planner options or the manual bench) shows a warning saying so.
`npm run test:craft` keeps it on, so the baseline still covers that part of the engine.

## Changing the crafting engine

Refactoring the planner must not change its results:

- Keep the order of floating-point additions and of random-number draws the same (sums written as loops add in the
  same order as the `reduce` they replace; `mulberry32` draws must happen in the same sequence).
- Some sorts are in place on purpose (`likelyStop`, `trace`); they change later iteration order, so keep them.
- Check against saved outputs: run a fixed set of plans (several bases, phases, influences, Ruthless, a pasted
  item, supply data) plus seeded `apply()` sequences, before and after, and compare the JSON exactly.
  `simulateGraph` stops on a time budget, so freeze `Date.now` (for example `Date.now = () => 0`) while comparing.

Every change to the crafting engine (refactor or not) runs the **crafting regression test**: `npm run test:craft`
(`scripts/craft_regression.mjs`, about 2 minutes). It plans two fixed wands (`scripts/craft-regression/items.json`:
a Kinetic Wand with crit suffixes and a bench spell damage prefix, and a +1/+1 chaos DoT wand with a veiled
prefix and bench cast speed) at frozen prices (`prices.json`), the way the page does (with and without fossils),
and compares every plan's cost with `baseline.json`. A plan more than 0.5% dearer, gone or broken fails; so does
one that got cheaper, until its steps are checked (a dropped failure case also looks cheaper) and the baseline
is saved with `npm run test:craft -- --update`. The crafting data isn't committed, so the baseline records the
data's build date and the test says when the data was rebuilt. `.githooks/pre-commit` runs the test whenever a
commit touches `public/craft.js`, `public/craft-worker.js` or the test and its fixtures (enable per clone with
`git config core.hooksPath .githooks`; skip once with `git commit --no-verify`). Turning off the "Cannot roll Caster" + Annul
move, for example, makes the second wand's Best mix 129% dearer and fails the test.

## Patch rules

A few crafting rules changed between patches. `scripts/fetch_craft_data.py` records the newest league Craft of
Exile's data covers (`dataLeague` in `craft/index-poe1.json`), and `gameRulesOf` in `public/craft.js` picks the rules
by it: Allflame and earlier (or data without the field) are modelled as up to 3.29, anything newer as 3.30.

- **"Cannot roll Caster/Attack Modifiers" + Annul** (3.30.0 Item Changes): Annulment no longer respects these
  metamods, so the planner stops offering the move under 3.30 rules. The data has been on 3.30 since 2026-12-31
  (see "The bench" below for what that did to the fixed wands).
- **The bench** (`scripts/bench_crafts_poe1.py`): prices and partial locks come from Craft of Exile's new site
  (beta.craftofexile.com), everything else from its old one, which still has the bench of before 3.30: full locks at 2
  Divines, Orbs of Chance where 3.30 takes Orbs of Alteration, Exalted crafts at 1 to 3 instead of 4, and no price at all
  for some crafts, which made them free. GGG's patch notes agree with the new site on each. A craft is matched by side,
  text and numbers; one without a match keeps the old price and the build prints it (none on 2026-12-31). The two sites'
  other PoE 1 data was compared that day: the same ordinary and influence tiers, numbers and weights, but for four
  influence tiers on sceptres. (The new site stores attack mods on caster weapons at full weight, with their 50% beside it
  in `gvals`.) What the rebuild did to the fixed wands' cheapest plans at the frozen prices, step by step:

  | | Kinetic Wand | Opal Wand |
  |---|---|---|
  | old baseline (3.29 rules) | 19,163c | 15,512c |
  | 3.30's rules, old bench | 19,839c | 28,828c |
  | and the new bench prices | 21,073c | 30,920c |
  | and the partial locks (new baseline) | 22,011c | 30,049c |
- **Wild Bristle Matron**: it adds a random bench metamod that fits an open side, from the metamods the data lists.
  3.30 adds four ("1 Prefix Modifier cannot be changed", "2 Prefix Modifiers ...", and the suffix pair, 1 and 2
  Divines), so each metamod the Matron can give got rarer, and the planner prices it that way. 3.30 also reprices "Prefixes/Suffixes Cannot Be Changed" by item type (4 Divines plus a Sacred
  Orb on weapons, 4 Blessed Orbs on armour, 8 Exalted Orbs on jewellery); bench costs come from the data.
- **Partial locks** ("1 Prefix Modifier cannot be changed", "2 Suffix Modifiers ..."): the bench protects that many
  random mods of the side. The pick is made each time the lock is crafted, and the game doesn't show it, so the
  planner never recrafts until it looks right and never reads a later result as telling it the pick. It uses them
  two ways:
  - *Sure*: on a side with no more mods than the lock holds (junk included), the lock keeps all of them, so it
    does everything the full lock does (lock + Chaos, Veiled Chaos, Harvest reforge, Annul, Scour, Harvest
    augment) for 1 or 2 Divines instead of 3.30's 4 Divines and more. On a short side (Simplex Amulet 1 prefix/2
    suffixes, Focused Amulet 2/1, Helical Ring 1/4, Cogwork Ring 2/4, Manifold Ring 4/1, Geodesic Ring 4/2) that
    is every time. A Harvest augment only uses it when the kept side is full, since a new mod there wouldn't be
    protected.
  - *Blind*: on a fuller side, the lock and the orb after it (Chaos, Annul or Scour) are priced as one gamble,
    averaged over every pick the lock can make, each equally likely. The Allflame bench's best-of isn't offered
    for these, as its results would share the one hidden pick.
  The lock comes from the bench or a Wild Bristle Matron, whichever is cheaper. The four locks also join the
  Matron's pool, which makes every metamod it gives rarer. The simulation counts a fractured mod among the mods a
  lock can pick; how the game treats fractured mods, and Divine Orbs, under a partial lock is unknown. The locks
  are recognised by their text (`partialLockOf`). At the frozen test prices (2026-12-31) they take the Kinetic Wand's
  cheapest plan from 21,073c to 22,011c and the Opal Wand's from 30,920c to 30,049c. The rise is the Matron's bigger
  pool: with the Matron off, the locks only help (27,252c to 25,061c, and 32,245c to 30,049c). A Helical Ring (life;
  three resistances, all attributes) gained nothing from them when they were first added by hand (2026-11-12): its plan
  locks the four suffixes, more than a partial lock holds. They nearly double the planning time of such items. No cheapest plan there uses a blind lock, though some come within 1%.
  `npm run test:craft` checks the rule and the manual behaviour ("Patch rules").

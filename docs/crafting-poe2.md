# Crafting in PoE 2: the rules, the planner and its limits

*Part of the [project docs](README.md); the [main README](../README.md) covers building, running and maintaining the project.*

The Crafting (PoE 2) tab has an engine of its own, because PoE 2 has no orb that rerolls a whole rare item: a Chaos Orb
swaps one mod. A craft adds the right mods one at a time or starts again on a fresh base. At the prices of December 2026
a Greater Essence costs a few Exalted and a white base about a Chaos Orb while a Perfect Chaos Orb or a side omen costs
hundreds, so most plans throw the item away on a miss, and which base to start from matters more than in PoE 1.

| File | What it does |
|---|---|
| `scripts/fetch_craft_data_poe2.py` | the data: `public/data/craft/poe2/` from Craft of Exile's PoE 2 files (part of `npm run craft:build`; not committed) |
| `public/craft2.js` | the rules: what each orb, omen, essence, bone, catalyst, Flux and Forgemark does to an item, and its price list |
| `public/craft2plan.js`, `public/craft2-worker.js` | the planner, and the worker it runs in |
| `public/crafting2.js` | the tab |
| `public/craft2ideas.js` | the craft ideas and the guides' methods, with their sources |
| `public/craft2sim.js` | the Simulator's PoE 2 rules: the methods a step can use and what each does |
| `public/craftsim.js`, `public/craftsimview.js` | the Simulator's flow and page, shared with the PoE 1 tab (`public/craft1sim.js`): plays a sequence of steps the visitor writes on many fresh bases and counts the cost |

Shared with PoE 1: `craft.js`'s `prepareBase`, `forBaseItem`, `modText`, `tierLabel` and `meets` (the data files have
the same row format), the data and price API `craftdata.js` (`game: 'poe2'`, prices in Exalted Orbs), and
`craftview.js`, which draws a plan's steps, the currency icons, the mod chips and the example items in both tabs.

## The rules, and where they come from (read 2026-12-20, version 1.0)

- **Weights**: Craft of Exile's tier weights, as on the PoE 1 tab. Its PoE 2 file has none for One Hand and Two Hand
  Swords, Claws, Daggers, One and Two Hand Axes and Flails (checked 2026-12-22): every tier there has the placeholder
  weight 1, which would make each tier as likely as any other (T1 % increased Physical Damage 1 in 76 Chaos Orbs on a
  sword instead of about 1 in 1,400 at a mace's weights). `fetch_craft_data_poe2.py` (`WEIGHTS_BORROWED_FROM`) gives
  those bases' prefixes and suffixes the weights of the mace of the same hand; a mod no mace rolls takes them from the
  first other weapon that weights every tier it has, then from any other base (Dexterity comes from a Bow). The index
  records the donors per base (`borrowedWeights`) and the page says so under the results. Estimates, not the game's
  numbers: a sword may weight its mods differently from a mace. The Dagger's Maximum Darkness and Shade Limit have
  weights nowhere and keep 1, so they almost never roll. Desecrated mods are left alone (see Bones).

- **Minimum modifier level**: Greater 44 and Perfect 70 for Transmutation and Augmentation; 35 and 50 for Regal, Exalted
  and Chaos (poe2db's item pages; older guides say 55). A mod whose tiers are all below the minimum keeps its best one
  (Craft of Exile's calculator; the PoE2 Crafting Codex says the same).
- **Essences**: Lesser, normal and Greater turn a magic item rare with their mod; Perfect and corrupted ones and alloys
  swap a random mod of a rare item. An item holds one crafted mod (0.5 patch notes, quoted by the Codex). When the mod's
  side is full, a mod of that side goes (Craft of Exile's emulator).
- **Bones**: add an unrevealed Desecrated mod; on a full item a random mod goes first; one Desecrated mod per item
  (poe2db). The Well of Souls offers three mods, six with Omen of Abyssal Echoes, ordinary ones at their usual weights.
  A Desecrated one is rare unless the Sovereign, Liege or Blackblooded omen guarantees it. This is a player's report
  (2026-12-20): GGG publishes no odds, and Craft of Exile's data gives every Desecrated mod the placeholder weight 1
  (its emulator always shows at least one, which the report contradicts). `DESECRATED_REVEAL_CHANCE` (one in 10% of
  reveals, about 3.5% per option) is that player's estimate, not a count. It matters most on armour, where the lords'
  omens don't work.
- **Forgemarks** (Iron, Hide, Gold, Bloodstone): the marked mod becomes a random mod of the same side, fractured, at the
  usual weights (the weights are the same player's report; the side comes from PoE2Crafting). Plain materials take items
  up to level 64, Greater and Perfect ones have minimum modifier levels 35 and 50. A fractured item can't be marked. The
  game allows several marks before the one reforge; the engine and the plans do one. Crafted mods aren't marked in
  plans: no source says what happens.
- **Catalysts** (rings, amulets, Grasping Mails): quality up to 20%, plus 20% on a Breach Ring, 25% on a Refined one and
  20% with Essence of the Breach's mod; another type replaces it (poe2db). **Omen of Catalysing Exaltation** spends all
  of it on one Exalted Orb to make matching mods likelier. By how much isn't published: `catalysingFactor` (5 times at
  20%, 7.4 at 40%) and `catalystGain` (2% a catalyst at item level 82, so 10 for 20%) are Craft of Exile's, read
  second-hand from [a project that quotes them](https://github.com/huythinh2507/poe2crafting/pull/6). A mod matches when
  any of its tags does. Both mods of a Greater Exaltation get the boost (that project's reading). Plans fill the quality
  to 20%, or to a higher cap when that is worth it, before each such orb. Essence of the Breach's mod is fractured when
  applied, so plans only use it, and its higher cap, when the mod itself is wanted.
- **Fluxes** (Expedition): Blazing, Chilling, Crackling and Void Flux turn one random elemental resistance of a magic or
  rare item into fire, cold, lightning or chaos (poe2db). The tier stays, the numbers are rolled again, and fractured
  and Desecrated mods are safe (a player's report, 2026-12-20). Chaos has six tiers for the elements' eight:
  `CHAOS_TIER_OF_ELEMENTAL` is poe2db's table. An item can't get two of a type (1.0 patch notes), taken to mean that the
  Flux is refused then; no source says so outright, nor whether a crafted resistance can be changed (taken as yes, and
  it stays the crafted mod). The planner also follows the resistances you didn't ask for that a Flux could change
  (`resistancesToFlux`); when that makes a craft too big it goes without them.
- **A second crafted mod** needs the rune Astrid's Creativity in a socket (poe2db); not modelled.
- **No recombinator**: PoE 2 no longer has one (same player's report), so unlike the PoE 1 tab nothing here offers it.
- **Fracturing Orb**: needs four mods it can fracture; a Desecrated mod isn't one (1.0.0 patch notes).
- **Bases with other affix limits** (Dusk, Gloam, Penumbra, Tenebrous, ...) come from the base items' implicits. A magic
  one is taken to move its limits too, as PoE 1's do; that isn't confirmed for PoE 2.

Not modelled: Homogenising, Coronation and Alchemy omens, the quality a finished item keeps, refined catalysts, Essence
of the Abyss, Altered Collarbones, Bloodvials, upgrading Forgemarks, Hinekora's Lock, sockets, corruption. Flasks,
charms, waystones and tablets aren't in the data.

**Omen of Whittling** is planned for the last mod, its common use. While an item has exactly one unwanted mod the state
records below which wanted mods' levels it lies, and the omen is offered only when it is sure to take that mod, so the
odds are exact. With several unwanted mods, or one left over from several, the levels aren't followed and the plans go
without it: they can be dearer than good play, never cheaper. Two ways that didn't work: guessing the junk's levels from
what junk usually rolls (a ring planned at 217 Exalted cost 328 when played, because the high junk stays), and following
every low mod against one fixed level (too many states, and one low-level wanted mod made the omen useless everywhere).

## The planner

The comment at the top of `craft2plan.js` explains the method. In short: every state the item can be in, every move with
its exact odds, "start again" as a choice in every state, and policy iteration for the cheapest strategy.

- **Speed.** A solve starts from the best strategy without Annulment and Chaos, which never loops. Solving with them
  straight away gives the same costs but took 50 seconds instead of half a second on five mods. The first rounds of
  policy iteration measure each strategy only roughly; the last ones are exact, so the costs don't change. Ring plans
  with mods at the third-best tier or better (first plan / all plans): four mods 2 / 6 seconds, five 9 / 40, six 22 / 86
  (613,000 states). An amulet with six mods took 69 seconds for its first plan. Resistances a Flux could change about
  double that (life, mana, fire and chaos resistance: 16 / 42 seconds). The levels Whittling compares are merged to
  three different ones, two for six mods (`mergedLevels`): more of them went past `MAX_STATES`, and the costs tried
  didn't change. A strategy that leaves out only what the best mix doesn't use isn't solved again.
- **Plans.** "Best mix" may use everything; each other one leaves something out. Those that come out the same are shown
  once.
- **Two routes per plan.** "The route most crafts take" comes from the 400 simulated crafts (`typicalRoute`): the moves
  made on the items that got finished, grouped by rarity, fracture and number of wanted mods, with how many crafts used
  each and how often. Stages under a third of the crafts and moves under a fifth of a stage are left out. "The shortest
  path" follows the likeliest result that helps at each step; alone it hides loops such as Chaos on a fractured item
  with one other mod.
- **Better bases.** A solve prices every state, so the value of a magic item with a wanted mod, or a rare one with it
  fractured, is read off it: the craft's cost minus what is left from there.
- **Special bases** (other affix limits, or a Breach Ring's quality cap) are planned one by one (`compareBases`). "Worth
  up to, per base" is the price at which the same strategy costs as much as on the plain base.
- **Base prices** aren't on the exchange, so the visitor edits them. A white base starts at 1 Chaos Orb (a player's look
  at trade on 2026-12-20: 1,500 white item level 82 maces, the first 100 at 1 Chaos), a special one at 20 Exalted (a
  guess) or the white one's price if that is more. The plan doesn't know how many are listed: one that needs thousands
  of bases would run the market dry.

## The simulator

The planner finds the cheapest strategy by itself; the Simulator answers "what does my way cost?". Both Crafting tabs
have it, with the same page and flow (`craftsim.js`, `craftsimview.js`); only the currencies differ (each game's rules:
`craft2sim.js` here, `craft1sim.js` for PoE 1, see [crafting.md](crafting.md)). It is laid out like
Craft of Exile's simulator as the old site (www.craftofexile.com) has it, not the beta's flowchart editor: one table of
steps, each a method (a currency with its omens), conditions, and where to go on success (the next step, another step,
or the end: the item is finished) and on failure (the same step again, another step, or a fresh base from step one).
After a run: results per step (actions, passed, percent, ratio), costs per finished item, the first 60 finished items,
and the steps in words. Not copied from there: the flowchart and export views, importing an item's text, and the
"fixed" and "debug" generation types.

- **Starting item**: a white base of the Item builder's base and item level, or a fixed ("static") magic or rare one
  with the mods and tiers you give it (one may be fractured), the same at every restart and billed at the price you
  type, since such items aren't on the exchange.

- **Conditions** are groups: Count (at least `min` of the mods), And, Or, Not. A step passes when every group does; a step
  with none always passes. A mod meets an entry at that tier or better, as in the planner (`craft.js`'s `meets`); an
  entry marked "fractured" is met only by a fractured mod, so a Fracturing Orb step can restart unless it hit the
  right mod. Annulment and Chaos never take a fractured mod: an item left with only its fractured mod stops a Chaos
  step (nothing to swap), so such a sequence needs an Exalted Orb first.
- **Choices the game leaves to the player** follow the conditions: at the Well of Souls a mod some condition wants is
  picked when one is offered (with Abyssal Echoes the options are rerolled once first), otherwise the first; a
  Forgemark goes on the first mod no condition wants. "Catalysts up to full quality" is one step.
- **A step whose method doesn't fit the item** (an Augmentation on a rare item, say) stops the run and shows the item as
  it was, as Craft of Exile's "sequencing error" does: a sequence that relied on it would count nothing real. So does a
  craft that finishes nothing in `MAX_ACTIONS_PER_CRAFT` actions.
- **Costs**: a craft is everything from one finished item to the next, the bases thrown away included; a base is billed
  when the first currency goes on it. Prices are the tab's.
- The sequence is saved in the browser per base, base item and item level (`craft2Sim`). It runs on the page in slices of
  40 ms, so the page stays usable; a few hundred thousand actions a second.

## Checking a change

`npm run test:craft2` (one to two minutes) checks the rules, then plays the planner's strategy on real items with real
rolls and compares the average cost with the exact one, without the first base's price. Keep it that way: with a dear
base counted in, two errors in the odds hid inside the tolerance. It uses price sets: one that favours new bases and one
that favours repairs, since each exercises different moves, and more for Whittling, Forgemarks, catalysts and Fluxes.
The played strategy forgets the level of a mod left over from several, as the plan does; a player who reads it must do
no worse. When a case fails, price out one kind of currency at a time to find the move whose odds are off.
It also checks the Simulator: a Transmute-until-life sequence must pass as often as life's share of the pool, and cost
what that share says, bases included.

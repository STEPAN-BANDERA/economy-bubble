# How the Farming tab prices things

*Part of the [project docs](README.md); the [main README](../README.md) covers building, running and maintaining the project.*

**A line's price** (`priceLine` in `farming.js`), in order: the viewer's own number; "not counted" for a line whose old
price no longer means anything (`notInPastLeagues`, past leagues only); a poe.ninja line (live, or that day's dump in a
past league, discounted when selling); a label's estimate; the exchange; the line's fallback estimate; else no price,
which the card lists because an uncounted cost flatters the profit. Editing a number on a farm with a map or boss choice
pins that choice, or the card could swap away from what's being edited when another option became the best earner.

**Exchange prices** are the median of the window's hourly averages. In the Farming tab an item must also have traded in
at least a quarter of the window's hours (`farmExchangePrice` in `app.js`; the other tabs don't apply this). A median
can't filter a wealth transfer when there are only two hours of trades: 34 Alchemy Shards sold for 61 Divines once made
Harbinger read 288 Divines an hour.

**Items with many prices.** A Forbidden jewel's value depends on its random ascendancy notable, from 10 Chaos to 10 Divines
and beyond, so one price stands for all of them: the average across notables, leaving out the dearest tenth, whose thin
listings would swamp it. This assumes each notable drops equally often. Corpse items use the same rule across every corpse monster, because a
card can't say which ones drop, and past leagues, whose dumps have no corpses, fall back to an estimate. Wombgifts have one line per item level; live prices
use the line with the most listings, and the past-league dumps, which have no listing counts, keep the cheapest. Today
that's the same line, level 75, for all four types. Jewels poe.ninja lists once whatever their variant are editable
estimates when the single price would mislead: Sublime Vision and Impossible Escape take a player's figures. Thread of
Hope keeps the live price, since a player rates its Massive ring near worthless. A unique listed again by links is priced
as its plain copy, unless that is over 10 times its cheapest linked copy: links never make an item worth less, so the
plain price is then a few absurd listings (Allflame's plain Voidforge read 1,730 Divines on 11 listings, its 6-link 60).
Smaller gaps stand, since thin linked lines also sell cheap. A unique whose variant is rolled on the drop is priced as
its busiest variant, the common one: Bubonic Trail with one abyssal socket, Shroud of the Lightless
(`NINJA_NAMES_PRICED_BY_BUSIEST_VARIANT`). Timeless jewels have one poe.ninja line each whatever their seed, so they
are priced as the typical seed.

**Kill rates and removed content.** A farm's choices can override any card field, which is how each uber boss has its own
kills per hour. They're a player's estimates for a dedicated 0 HP miner: 15 for bosses whose invulnerability phases don't
slow it (Eater, Exarch, Fear, Neglect), 10 for Shaper, Elder and Sirus, 7 for Maven, 5 for Dread. `removedInLeague` hides a
card from that league on (Harbinger, from Mirage), and it reappears only when replaying an older league.

**Scarabs to Threads (3.30).** 3.30 removes scarabs and adds a Thread per primary league mechanic (Abyss, Bestiary,
Betrayal, Blight, Breach, Expedition, Incursion, Legion, Ritual, Ultimatum), up to eight per map. Every card keeps its
scarabs and lists `threads` beside them: 8 of its mechanic's Thread, or none where no Thread exists (Essence,
Strongbox, Delirium, Beyond, Harvest, Delve, Torment, Cartography, the uber fragments). `THREADS_ARE_LIVE` in
`public/farming.js` is on since 3.30's launch (2026-11-14): today's views load the Threads, replays of older leagues keep the
scarabs, and every card that used scarabs is marked rough until someone measures it with Threads. Thread edits are
saved apart from scarab edits. The Atlas passive advice on the cards is still 3.29's: 3.30 reworks every mechanic's
cluster.

**Measured 3.30 versions (`withThreads`, 2026-11-22).** A card can carry the farm as someone has measured it with
Threads and the new Atlas: its own runs an hour, map cost, inputs, Threads, drops, atlas and map notes, and a `source`
link the card shows. It applies only where scarabs are gone; a replay of 3.29 or older keeps the card as that league ran
it, and the 3.30 version has its own id so edits don't cross. A measured version isn't marked rough unless it says why
(`roughNumbers`). Harvest and Blight have one so far, both from Farm of Exile's write-ups of creators' recorded sessions
(the only first-week sources with samples: Maxroll's 3.30 guides give loadouts but no yields, and Wealthy Exile's
strategies give revenue an hour without the loot).

Week one compared with last league's (day 9 of each, every card priced on that day's exchange hours, Allflame's items
from poe.ninja's dump): Allflame's mapping cards made 0.6 to 5.5 Divines an hour (median about 2.2), and 3.30's measured
cards make Harvest 14.3 (Allflame's 3.29 card: 2.2) and Blight 5.3 (3.5). Guides claiming over 20 Divines an hour
(Farm of Exile's Mirage Ritual 27.5, Wealthy Exile's Legion/Bestiary/Abyss 43, boss and ZHP vault rushes 22 to 36) and
ones that lose money (Wealthy Exile's Harvest with red altars, -0.3) weren't used. Part of 3.30's lead is the league's own
content in every map (Fate Divines, Nightmare Maps), which the measured samples include.

**Demand** (`marketDemand`) compares a line's yield per hour with the units its exchange market traded per hour in the
window. Past 25% (the share routes assume), the extra is left out of the "within demand" figure, which you can sort by. Every
other profit figure stays uncapped. Volumes count flippers' resales, so real demand is lower. Lifeforce looks especially inflated: 42
million Vivid an hour in Allflame's week 3. poe.ninja gives no sold volumes, so its lines have no limit.

**League stages.** The exchange API serves any past hour, so a stage is 24 hours fetched on demand: the league's first
hour plus a number of days (`FARM_STAGES`). A running league's first hour is found by searching back weekly and then halving
the gap, and is remembered in the browser. poe.ninja's API has no daily history, so that league's poe.ninja items and
estimates stay at today's value in Divines, and cards say what share of their value that is. Finished leagues
(`PAST_LEAGUES`) get real daily item prices from a dump, and only estimates are carried back. Consoles don't get past
leagues: the dump is PC data.

**What replaying leagues showed.** With the same yields, the shape repeated in both leagues checked: Delve and the fragment
rush rise to a peak around weeks 2 to 4 and collapse by month 3 (Delve 22.8 and 24.7 Divines an hour at week 3 in Mirage and
Allflame, 2.5 and 2.2 at the end). Other farms don't transfer between leagues, and item prices can follow old rules: Vivid
Vulture sold for thousands of Chaos in Mirage for the synthesised implicit reroll, removed in 3.29.

**What it can't show.** Quantities and speed are fixed numbers, and they move most of all. Early on only the fastest players
can run endgame content; later casual players log out while rarity stackers and party farmers stay, and fast builds move to
harder content rather than clearing the same maps faster. No source publishes uber drop rates or beasts per map, so those
are guesses, and a replay tests the prices, not the guesses.

**Snapshots of a running league.** A GitHub Action keeps the prices a dump can't give yet on the `snapshots` branch, with no
secrets and about 7 requests per run. A league's dump replaces its snapshots once published. poe.ninja's docs don't address
storing or republishing live API data, so only the cards' items are kept. GitHub can delay or drop scheduled runs, so
expect gaps.

**Adding a finished league:** download its zip from https://poe.ninja/poe1/data, run `scripts/build_ninja_history.py`, and
add its name, file, first hour and last day to `PAST_LEAGUES`. The name is the exchange's (`Allflame`, not "Curse of the
Allflame"), and so is `SCARABS_REMOVED_IN_LEAGUE` (`Covens`). The first hour is the first one whose exchange hour lists
the league: Allflame's is 22:00 UTC on 2026-07-24, as the two hours before have no Allflame markets. Rebuilding
`public/data/items-poe1.json` (`npm run items:build`) keeps items a patch removed, marked `retiredIn`, because a past
league's exchange hours still name them: 3.30 removed every scarab, and without their names a replay of 3.29 would price its
scarabs as free.

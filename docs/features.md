# What the page does

*Part of the [project docs](README.md); the [main README](../README.md) covers building, running and maintaining the project.*

The tabs sit in six folders, with the open folder's tabs in a row below: **Economy** (everything that isn't in another
folder), **Crafting** (main, Ruthless and PoE 2), **Builds** (both Build makers), **Uniques** (the Unique collection), **Castle war**
(Conquerors of Wraeclast and Field battles) and **Settings / Guide** (the Guide and the Glossary; there's no settings page yet).
Visitors start on Economy. A folder reopens the tab last used in it, and a link like `#craft` opens the right folder.

**The Realm menu** says which game, and which platform's exchange, the whole page is on: prices, leagues, stars and tabs. The
open tab always belongs to that game (`public/tabs.js`; each tab's game is in `glossary.js`):

- Opening a tab about the other game, by a click, a link or the search, switches the realm to the one last used of that game.
- Choosing a realm of the other game moves a tab about the old one to its counterpart in the same folder (Crafting ↔ Crafting
  (PoE 2)), or to Top picks where the folder has none. Tabs about both games stay open.
- A folder opens its last tab that fits the realm, and switches the realm only when all its tabs are about the other game.
- The old realm's prices and leagues are dropped at the switch, so nothing is priced from the other game while the new one loads.

- **Search** (header button, "/" or Ctrl+K): finds tabs, views and sections, explained words ("whittling"), crafting bases and base
  items of both games ("mace"), craft ideas and guides, farming strategies (also by what they load or drop), weapons for
  "Plan a build", formulas, castle war troops and every exchange item. A result opens the right tab and view, scrolls to
  the heading and marks it; an item opens its price and chart. The realm is switched where the tab or item needs it,
  and the result says so beforehand. A misspelt word is replaced by the closest one the site has ("whitling"), and the pop-up says so.
  The **Glossary** tab lists every tab, section and explained word on one page.
- **Top picks:** the biggest earners in the newest hour ("quick") and gaps that held all day ("steady").
- **Flips:** the same item priced differently against two currencies (for example Chaos and Divine).
  Buy on the cheap side, sell on the dear side, convert back. Each one shows how long the gap held and the gold cost.
- **Routes:** loops through several markets that end with more than they started (Chaos → Alteration →
  Divine → Essence → Chaos). Every step is checked against demand: what actually traded that hour, and the
  buyers' stock that stayed on offer all hour (the hour's lowest stock). You're assumed to win only a share of
  that (25% by default). A route is only as big as its tightest step. Prices are the hour's average fills
  minus a safety margin per step, except in a wide step (the hour's low and high more than 50% apart), which is
  counted at its typical low because its average says little about any one fill. There's also a worst-case
  return at the hour's worst believable ratios: a lowest or highest trade more than 50% off the hour's average
  (one Divine sold for 1 Chaos) is a mistake, replaced by the other end mirrored around the average, and the
  worst case shows "–" when both ends are. Then a whole-unit plan. Steps with no buyers waiting are dropped, which removes fake prices from account transfers.
- **Recipes:** fixed upgrades such as 3 essences or oils → 1 of the next tier, runes and liquid emotions in
  PoE 2, and shard and splinter stacks.
- **Open maths:** every column with a "?" explains its formula. **Formulas** lets you change the coefficients
  everything uses: median vs VWAP prices, the safety margin, your share of demand, the value of gold, score
  weights and thresholds. Three presets set the safety margin and share in one click (`PRESETS` in
  `public/formulas.js`): Optimized (the defaults, 3% and 25%), Instant sell (take the orders already there: 5%
  and 50%) and Patient (place your own orders and wait: 1% and 10%); the Lab's margin and share fields follow
  them. The page recomputes live, and values are saved in your browser. Detail panels show
  the arithmetic with the real numbers filled in. The **Lab** tab has free calculators (flip, route, score,
  price ↔ in-game ratio) for any values you type. All coefficients live in `DEFAULTS` in `public/model.js`;
  the formula texts are in `public/formulas.js`.
- **Prices**, **Spreads** (buy low and sell high in one pair) and **Odd trades** (fat fingers, bait fills,
  and account-to-account transfers through dead markets).
- **Crafting** (PoE 1): step-by-step plans to craft the rare items worn by the most played builds on
  poe.ninja, or any base and mods you pick. Each plan is ranked by expected cost at the exchange's prices
  and covers chaos and alteration spam, augment/regal with a beast imprint, essences, fossils, Veiled
  Chaos and Veiled Exalted Orbs, Eldritch Chaos/Exalt/Annul with Embers, Ichors and Orb of Conflict,
  recombinators, Orb of Dominance, Farric Wolf/Lynx Alpha, bench blockers, metamods and bench crafts.
  "Any base" lists every explicit mod with its weight and per-roll chance, with a coloured tag for where it
  comes from (base, essence, veiled, bench, fossil, influence, Eldritch); the list folds away (Hide/Show), and
  the builder and popular builds plan only when you press **Start computing** (three or more mods take 10-20 seconds). Recombinator plans come with a recipe
  card: what to make as each input item, then what comes out and what to do next. The **Workbench** applies
  currencies one click at a time (predictable recombination included, at the success chance the game shows)
  and has a simulator that checks the planner's odds over 20,000 rolls.
- **Crafting (Ruthless)**: the same planner with Ruthless rules (no bench, no Harvest, no Veiled Chaos, essences
  and fossils only on normal items, ...), Ruthless prices in Orbs of Alchemy and builds from poe.ninja's Ruthless
  league. A plan costing 1,000+ Alchemy gets a warning to aim lower (a fractured base, fewer mods).
- **Crafting (PoE 2)**: plans with PoE 2's orbs, omens, essences, alloys, bones, catalysts, Fluxes, Forgemarks, rune-locked mods (Decay, Marksman, Chronomancy, Soul, Berserking,
  Destruction) and Bloodvials, in Exalted Orbs. **Craft ideas** are
  common goals to start from, the **Item builder** takes any base and mods, **Crafting guides** sums up the methods current
  guides describe with links, and the **Workbench** applies one currency at a time, the Well of Souls' choice of three
  included. Under the plans, "Better bases to look for" says what a magic item with a wanted mod or a fractured rare is
  worth, and rings and amulets can be compared with the bases that hold other numbers of prefixes and suffixes.
  Every plan has a state graph, as in PoE 1. It has no popular builds or pasted items. [crafting-poe2.md](crafting-poe2.md)
- **Unique collection** (both games): every unique the game's unique stash tab has a place for in a challenge league, in
  the tab's own categories, or all together by name ("All"), each with the share you have; those you don't have are dark.
  "Paste item" (or Ctrl+V) takes an item copied in the game with Ctrl+C, reads only its name and base, and says whether it is in the
  collection, with a button to mark it. Where several uniques share both, each is listed. The box at the top right of an item marks it as yours; the two
  icons at its foot open its wiki page and a trade site search in the chosen league. Show all, missing or owned, search
  every category by name or base, and set the size: 3 to 10 items per line, kept whatever the window's width, with the cards
  scaled to fit. Marks are kept per realm and league in the browser. Export saves all of them to a file, a line per item with
  its name, base and id; Import adds a file's marks (a line may also have just a name) and offers to drop those the file doesn't have. There is no
  trade icon on consoles, in private leagues, in PoE 2's Early Access leagues or for uniques the trade site doesn't know.
- **Expedition runes** (PoE 2): paste a screenshot of a remnant's "Runeshape Combinations" book (Ctrl+V, the "Paste from
  clipboard" button, drop or choose a file) and every line's reward is priced on the exchange in Exalted Orbs, dearest first
  or, with "As on the screenshot", in the book's order, to read them side by side. The picture is read in the
  browser and sent nowhere. A line it isn't sure of is marked, with the rewards it may be instead; a line it can't read is listed
  as such. Gems, unique items and rewards without a fixed item have no exchange price, so they show "–". A book that scrolls takes
  several screenshots: tick "Add the next screenshot".
  A dark picture may not be read. The ⇄ button beside "Paste from clipboard" moves it to the other side of the box, here and in
  Field battles; the choice is kept in the browser.
- **Valdo's maps** (PoE 1): every Valdo's map poe.ninja lists, its asking price, the unique it rewards and that
  unique's price, and the reward minus the map: positive means the map is worth buying to run, negative that it's
  worth more sold. Search by map, reward or modifier (a map opens to show its modifiers), hide thinly listed maps, or
  show only the cheapest map per reward. Under "All modifiers" (collapsible), every modifier on any map is listed with how many maps on screen
  carry it, sorted by that count or A–Z; ✓ requires a modifier and ✕ excludes it (the same buttons sit in each map's
  own modifier list). The rules are remembered, and until you change them "Players who Die in area are sent to the
  Void" (one death loses the map and its reward) starts out excluded. Modifiers are grouped into our own categories
  (`public/valdomods.js`: must finish to claim, can lose the map, slows you down, weakens your build, extra bosses,
  tougher monsters, loot and experience, solo and portals, extra content; a line no pattern reads goes to "Other"), and
  one ✕ excludes a whole category. A "Mods" column counts each map's modifiers. "Min reward" hides cheap or unpriced
  rewards. "Foil premium ×" scales every reward by the viewer's own estimate, since poe.ninja merges foil and plain
  copies. A price on 2 listings or fewer gets a "thin" badge, and a reward whose dearest variant is 5 or more times its
  cheapest a "varies" badge. ↗ beside each map and reward opens its poe.ninja page (the proxy passes poe.ninja's
  `detailsId` through for this), and "trade" searches the official trade site: the map by name, the reward as a foil
  copy (the trade site's `uniquefoil` rarity). poe.ninja names the reward in the map's variant ("Foil Mageblood"). The reward
  is priced as the ordinary unique, since poe.ninja doesn't list foil copies apart; a unique with rolled variants
  (Mageblood's flasks, Voices' passives) as its busiest variant, with the range beneath; a unique listed by links as
  its unlinked copy, by the Farming tab's rule ([farming.md](farming.md), "Items with many prices").
- **Farming strategies** (PoE 1): how players farm for currency, each as a card showing the Atlas passives to take,
  the scarabs and items to load, where to run, and what the drops are worth. The map mechanics (Essence, Strongbox,
  Ritual, Abyss, Legion, Breach, Expedition, Delirium, Blight, Betrayal, Incursion, Beyond, Harvest, Delve,
  Torment, Cartography) are joined by Pilfering for divination cards, Ritual with filled vessels, Einhar's red beasts,
  regular, Catalysing and Inscription Ultimatum, deep Delve mining, Uber Lab, the Nightmare map uber fragment rush, and
  uber boss kills. The last two pick a map or boss on the card, the most profitable until you choose.
  **Sort** by profit per hour or per run, difficulty (easiest first, best earners first within a band), required
  investment (lowest first, cheapest to keep running within a band), cost per run or name. Each card's largest figure
  is the one it's sorted by, and sorting by name shows profit per hour. A **compact list** shows every strategy as one
  row, with sortable columns and a click through to its card. **Prices come from three
  places**, tagged per line: the exchange (actual trades, the **median of the last 24 hours**, so one odd trade in a thin
  market can't swing a card), poe.ninja for what the exchange doesn't trade (uniques, beasts, Wombgifts, corpse items, Nightmare Maps; these are
  listings, not sales, so what you sell is discounted, 15% by default and editable) and an editable estimate for what
  neither prices (a Watcher's Eye, Inscribed Ultimatums). Your own number can replace any price but an exchange one.
  Every quantity is an editable estimate saved in the browser. Cards say when their numbers are unmeasured ("Rough
  numbers") and when an input has no price today (it would otherwise flatter the profit). Each drop the exchange lists
  shows **your yield against its market**: "You farm 10.8k/h. Over the last 24h, 21k/h sold, worth 6.2 div/h". Those
  volumes count resales too, so real demand is lower. When an hour's drops pass a quarter of what their market trades,
  the card says what you'd make selling only that quarter, and you can sort by that figure; every other profit figure stays uncapped. Negative cards are
  shown as such. A **league stage** menu (Day 1 to Month 3, in challenge leagues) re-prices every card from that day's
  real exchange trades, fetched only when picked. poe.ninja has no history here, so its items and the estimates stay at
  today's value in Divines and each card says how much of it that is; quantities and speed stay as you set them, though
  they shift the most over a league. A market that traded in under a quarter of the day's hours gets no price, because a
  median can't filter a wealth transfer through a dead market. The same menu replays **Mirage** and **Allflame**, the
  previous leagues, with real prices on both sides: its exchange hours, and item prices from poe.ninja's daily dumps. Prices that
  only made sense under old rules are left out and say why (Vivid Vulture, whose craft was removed in 3.29).
- **Build maker (PoE 2)** (in the Builds folder): choose a skill, class, ascendancy, weapon, damage type or playstyle, or none, how
  good the rares are and whether to lean to damage or toughness; it plans whole builds in seconds. A card shows
  the figures, supports, gear to look for, buffs, uniques with trade links, the tree with a slider for the points spent, and what
  isn't counted. The × beside a piece plans that build again without it and shows what changed. A card's code can be copied for Path of
  Building or opened as a character. **Path of Building**: paste a PoE 2 code to see its gear, stats, trees and gems, our figures
  for it and the changes that would raise its damage. **What people play**: poe.ninja's
  ten most played ascendancies. [build-maker-poe2.md](build-maker-poe2.md)
- **Castle war** (PoE 2, its own folder): the Conquerors of Wraeclast war from GGG's endgame castle API, for
  the league chosen in the Realm and League menus. An SSF button beside it shows that league's SSF war, since SSF has
  no exchange and so isn't in the menu. GGG's API refuses private leagues (401 "Unauthorized", December 2026), so for
  one the tab says so; a league without castles gets a button to the current castle league. A bar and a card per
  faction show its castles and share, commanders, average relative strength, castles on the front (bordering
  another faction's) and those taken in the last day, and the account holding the most. The map (turned like the Atlas in game, `block_x` to the top right and `block_y` to the top left, so the ocean is at the bottom right, by a player's report: the API doesn't say which way is up) places each castle
  on its Atlas block with its links: a link to another faction is a dashed front line, the circle grows with the
  logarithm of its commanders, a dashed ring marks a capture in the last 6 hours and "!" a flag (Blood Moon, under
  attack). Colour by faction, strength or how recently it was taken. Clicking a castle (on the map or in the table)
  shows its holder, capture time, strength, commanders, flags and neighbours. Below: accounts by castles held, and
  every castle, searchable by account, faction or index. The API has no history, so the browser keeps who held each
  castle at the last look (local storage) and lists what changed hands since, under **Updates since you last looked**, which
  folds away and stays folded (remembered); refreshed every five minutes while the tab is open.
  **War room** (`public/castlewar.js`): "I fight for" picks a faction (remembered). A table ranks the factions for
  joining: fewest castles first (the guides agree a faction with more castles has harder sieges), with its soft
  targets (enemy castles on its border under 25% garrison), its own castles about to fall, captures in the last day,
  and its signet and bloodvial prices. With a faction picked: **Where to attack** ranks the enemy castles touching
  its border, softest first (garrison, then hours until empty, then how many of its castles surround it), with Mark
  of Silas's price; **What to hold** lists its border castles, emptiest first. The garrison's drain is measured from
  GGG's five-minute updates while the tab is open, and against the previous visit's snapshot (which keeps
  strengths), per castle while its holder stays the same. A castle not measured yet is predicted by the rule GGG's
  data follows exactly: 1% of the garrison an hour per enemy neighbour, less 0.5% an hour of recovery (two Softcore
  copies ten minutes apart, December 2026), marked "est". Once 8 castles are measured in the browser it fits the two
  numbers again, so a patch that changes them shows up. "Empty in" is the garrison left over that drain. The map gets a "Your war" colouring: your castles, and
  enemy castles on your border brighter the softer they are. **War economy** prices the league's exchange items in
  Exalted through the Economy API (Mark of Silas, the three faction signets and bloodvials, Bloodvial of Sevira, the
  reforging materials), once the league's exchange data has loaded (SSF has none).
  Why strength reads as the garrison left: on GGG's data it falls with each enemy neighbour (Softcore, average 0.98
  with none, 0.76 with one, 0.39 with three) and hardly with time since capture.
- **Field battles** (PoE 2, in the Castle war folder): for the league's army battles. **Paste a screenshot** (Ctrl+V, "Paste from clipboard", drop or
  choose a file) of the mission window or the army window, and the cards are read from it: which troop, how many, and
  where the enemy's stand. The cards are shown beside their pictures to check, doubtful ones marked, and nothing is
  filled in before **Use these cards**. Veterans (the gold chevron) stay a stack of their own, as in the game; the search may field
  them beside the regulars. A stack counts 999,999 troops at most: our limit, since the game's, if any, isn't published (the largest seen is 128,330). A larger
  number typed in is cut to it, and one in a screenshot is misread. Where the window prints the Power, the cards' sum is compared with it. The
  picture is read in the browser and sent nowhere. The battlefield's round icons aren't read. Or copy the enemy's cards from the
  mission window (two rows of two to four cards, each a troop and how many); picking a campaign battle lists its
  troops first and, for Threatened Village and Bandit Caravan, fills in the cards a screenshot shows. **Your troops
  against these cards** says what each of your troops is good and weak against and which rule makes it so; **What to
  bring** names the best answers to each enemy card for the front and the back row, from the faction you pick.
  **Best layout of my troops** searches the layouts of the troops you entered; **Suggest an army** does the same over
  every troop in the faction, with at most the enemy's Power. Any layout can be edited by hand, and the estimate
  follows. **Siege engine** keeps a centre place of your back row free for the catapult, as sieges do (seven places for
  troops on a four-wide field). By a player's report it can't be destroyed and only shoots the gate, so the estimate
  leaves it out and guarding it earns a layout nothing. The front place before it is still always used: the search puts
  there whichever of your troops serves the battle best. Other places can stay empty when the estimate loses less Power that
  way; **Force fill all slots** (off by default, remembered) makes both searches use every place while there is a troop for it.
  **Set maximum army Power** (empty by default) and **Less army Power than enemy** (off by default) limit the Power of the layouts both
  searches find; with both, the lower limit counts. Where your stacks come to more, the search fields part of them, sharing the Power equally
  between the cards. **Suggest an army** never goes above the enemy's Power, even with a higher maximum. A layout edited by hand isn't limited. Entries stay in the browser (local storage). **Save or load as text** turns your army into lines such
  as "44 Ezomyte Soldier" to copy, keep, share or paste on another device; you can also type an army there.
  **Clear all army** removes every troop you entered and leaves the field as it is; **Clear the field** does the reverse.
  Every card on the field names the effects it is under, green when they strengthen it and red when they weaken it. Hovering a
  card (or moving the keyboard focus to it) tints the cards it affects, draws green arrows for strengthening and dashed
  red ones for weakening, to and from it, and opens a pop-up with each effect, its source, whom the card attacks first and what it is good and
  weak against. This describes the start of the battle: an effect ends when the troop giving it falls.
  **Attack these yourself first** names the enemy card where the player's own damage helps most: the same damage (10% of
  the enemy's life) is tried on each card in turn. Healers and troops that raise the dead are named besides, because their
  effect has no published size.
  Matchups are the game's own rules. The battle is our estimate: GGG publishes no attack speeds, ranges or targeting,
  so every troop attacks equally fast, goes for the nearest card it can reach and fights as a whole card at once,
  which flatters swarms. The player isn't in it, nor the boss, who waits behind the gates; effects without a published size (leech,
  healing, corpses) aren't counted, and Daze is counted low. The outcome shown gives the enemy 25% more life and damage
  (`enemyToughness` in `public/armybattle.js`): a player reports winning less overwhelmingly than the plain estimate said
  (December 2026, no counts given, so the size is a rough guess). The layout search keeps the plain figures, so its layouts are
  unchanged. A cap on how many melee troops reach one enemy was tried first and dropped: in most battles tried it lowered the predicted
  losses, and it changed the layouts. Use it to compare layouts, not to predict losses.
- **Legendary league-end flip:** opens behind a warning ("Danger, generational wealth ahead"), shown until the
  visitor proceeds once (saved in the browser; backing out keeps it). It compares the
  chosen challenge league with the permanent league its characters move to when it ends (Standard, or
  Hardcore, Ruthless, Hardcore Ruthless; `permanentLeagueOf` in `model.js`; the permanent leagues are listed in `definitionsdata.js`) over the last 24 hours, in a carry
  currency you pick. Each item's × is what 1 unit of that currency spent on it here is worth there, after the
  safety margin on both trades (`leagueEndRows`). The suggested luggage fills the wealth you want to move, best ×
  first, each item capped at your share of a few days of its trade on both sides (`luggagePlan`); the rest stays
  in the carry currency. The list folds away (click its heading; remembered). Prices are the past day's, not a forecast: a league's prices sink near its end, and
  everyone's luggage lands in the permanent league at once.
- **PoE 2's permanent leagues:** version 1.0 moved every older character to the Early Access leagues (`Early Access`,
  `HC Early Access`), which never merge into the new `Standard` and `Hardcore`, started empty with 1.0. The four are separate
  economies; the League menu says which is which, and none of them is treated as a challenge league (no league stages, no league-end flip).
  PoE 2's challenge leagues end in the new Standard or Hardcore.
- **Ruthless and private leagues:** a Ruthless league (or a private league trading mostly in Alchemy) is priced
  in Orbs of Alchemy everywhere, with lower default volume filters. Type a private league's name or PL number
  into "Private league": the page looks back up to a week for its trades and widens the window to reach them.
- Click any row for a chart of the last 24 hours, the exact in-game ratios, and a whole-unit trade calculator
  you can fill with live ratios.
- Stars, "New" badges, and an auto-update that pulls each hour as soon as GGG publishes it, with sound (off
  by default), on-screen and desktop alerts for new picks.

By default the page loads only the newest hour, a single request. History is fetched only when something
needs it: opening a row, the steady picks, odd trades, or a longer window.

All the maths runs in the browser. The only server-side pieces are two tiny Cloudflare Pages Functions that proxy
the exchange API and poe.ninja's item prices, because neither sends CORS headers. They fit the free plan.

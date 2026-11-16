# What the page does

*Part of the [project docs](README.md); the [main README](../README.md) covers building, running and maintaining the project.*

The tabs sit in three folders, with the open folder's tabs in a row below: **Economy** (everything below except Crafting
and the Guide), **Crafting** (main and Ruthless) and **Settings / Guide** (the Guide; there's no settings page yet).
Visitors start on Economy. A folder reopens the tab last used in it, and a link like `#craft` opens the right folder.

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
- **Legendary league-end flip:** opens behind a warning ("Danger, generational wealth ahead"), shown until the
  visitor proceeds once (saved in the browser; backing out keeps it). It compares the
  chosen challenge league with the permanent league its characters move to when it ends (Standard, or
  Hardcore, Ruthless, Hardcore Ruthless; `permanentLeagueOf` in `model.js`) over the last 24 hours, in a carry
  currency you pick. Each item's × is what 1 unit of that currency spent on it here is worth there, after the
  safety margin on both trades (`leagueEndRows`). The suggested luggage fills the wealth you want to move, best ×
  first, each item capped at your share of a few days of its trade on both sides (`luggagePlan`); the rest stays
  in the carry currency. The list folds away (click its heading; remembered). Prices are the past day's, not a forecast: a league's prices sink near its end, and
  everyone's luggage lands in the permanent league at once.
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

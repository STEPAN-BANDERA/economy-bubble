# Faustus Ledger

A free, browser-only dashboard for Path of Exile's Currency Exchange (PoE 1 and PoE 2, PC and consoles), built on
GGG's public hourly exchange history, with a crafting planner, farming strategies and a build maker.

This README is about building, running and maintaining the project. How each part works is in [`docs/`](docs/README.md).

## What it does

The tabs sit in five folders: **Economy**, **Crafting** (main and Ruthless), **Builds**, **Castle war** and
**Settings / Guide**. Every tab is
described in full in [docs/features.md](docs/features.md).

- **Economy:** Top picks, Flips (one item priced differently against two currencies), Routes (loops through several
  markets that end with more than they started), Recipes, Prices, Spreads, Odd trades, the Lab calculators and the
  editable Formulas behind every number. Ruthless and private leagues are priced in Orbs of Alchemy.
  How the exchange data reads: [docs/exchange-api.md](docs/exchange-api.md).
- **Legendary league-end flip:** what to carry from a challenge league into the permanent league it ends in.
- **Crafting** (PoE 1, main and Ruthless): step-by-step plans, ranked by expected cost at the exchange's prices, for
  the rare items the most played builds wear or any base and mods you pick; a workbench and a simulator.
  [docs/crafting.md](docs/crafting.md)
- **Valdo's maps** and **Farming strategies** (PoE 1): what each Valdo's map is worth against its reward, and farming
  strategies as cards priced from the exchange, poe.ninja and editable estimates, replayable over past leagues.
  [docs/farming.md](docs/farming.md)
- **Build maker** (PoE 1): what people play (poe.ninja's archetypes), a build planner, and the generator's own ideas
  with their passive tree and gear. [docs/build-maker.md](docs/build-maker.md),
  [docs/build-generator.md](docs/build-generator.md), [docs/build-gear.md](docs/build-gear.md)
- **Castle war** (PoE 2): the Conquerors of Wraeclast war between the three factions from GGG's castle API: a map of
  the castles and their links, each faction's share, who holds the most, and what changed since your last look. A
  war room ranks the factions for joining, the enemy castles to attack (softest garrisons, measured drain, hours
  until empty) and your own to hold, and prices the league's items from the exchange. Its **Field battles** tab
  takes the enemy's cards, says which troops beat them and why, and searches for the best layout of yours.

All the maths runs in the browser. The only server-side pieces are three small Cloudflare Pages Functions that proxy
the exchange API, poe.ninja's item prices and GGG's castle API, because none sends CORS headers. They fit the free plan. By default
the page loads only the newest hour, one request; history is fetched only when something needs it.

## Build and run

```
git clone https://github.com/STEPAN-BANDERA/economy-bubble.git && cd economy-bubble
npm install
npm run items:build   # game files -> public/data/items-{poe1,poe2}.json (names, categories, gold fees, icons)
npm run craft:build   # Craft of Exile mod data + poe.ninja build items (main and Ruthless) -> public/data/craft/
python3 scripts/build_ninja_history.py Mirage.zip Mirage   # optional: poe.ninja dump -> public/data/ninja-history/ (already committed)
npm run builds:build  # wiki + GGG tree export and game files + poe.ninja archetypes + the generator -> public/data/builds/ (committed)
npm run dev           # local server at http://localhost:8788
npm run deploy        # Cloudflare Pages
```

Re-run `items:build` after each game patch to pick up new items and fee changes.

### What the machine needs

- **Node.js 22 or newer** with npm. Wrangler 4 and its local server (miniflare) need 22; `pathofexile-dat` needs 20.
  `npm install` brings both, plus the platform's own `workerd` and `esbuild` binaries.
- **Python 3.8 or newer**, standard library only (no `pip install`). It runs `items:build`,
  `craft:build`, `builds:build`, the scripts run by hand and the stat-line test in `test:builds`. The page and
  `npm run dev` don't.
- **Git**. The pre-commit hook is a `sh` script: Linux and macOS have `sh`, and on Windows it comes with Git for Windows.
  Enable the hook once per clone with `git config core.hooksPath .githooks`.
- **Network**: `items:build` asks the game's patch servers for the current version over plain TCP
  (`patch.pathofexile.com:12995`, `patch.pathofexile2.com:13060`), so a firewall that only lets HTTPS out stops it
  there. The other builds use HTTPS only (poe.ninja, Craft of Exile, the trade site, the game's CDN, poewiki.net and
  GGG's passive tree export on GitHub).
- **A Cloudflare account** only to deploy (`npx wrangler login`); `npm run dev` works without one.

`public/data/craft/` isn't committed: run `npm run craft:build` once on each machine before using the Crafting tab
or `npm run test:craft`. The pre-commit hook skips the crafting test, with a warning, when that data is missing.

### Windows

The commands above work unchanged in PowerShell, cmd or Git Bash; Linux, macOS and Windows produce byte-identical
data files. What differs on Windows, and how the code handles it:

- **No `python3` command.** Python's Windows installer provides `py` and `python`, so the npm scripts start Python
  through `scripts/run_python.mjs`: `python3` then `python` on Linux and macOS, `py -3` then `python` then `python3`
  on Windows, using the first that reports Python 3 (a bare `python` can be the Microsoft Store stub). Set `PYTHON` to
  choose one. When you run a script by hand, write `py` where this README says `python3`.
- **Text encoding.** Up to Python 3.14, Python on Windows reads and writes text in the ANSI code page (cp1252), not
  UTF-8, and turns `\n` into `\r\n`. The scripts therefore read and write every text file through
  `scripts/text_files.py`: UTF-8 with `\n` line endings. Without it, `Maelström Talons` reached the Crafting tab as
  `Maelstr�m Talons`.
- **npm's `.bin` launchers.** On Windows, `node_modules/.bin/pathofexile-dat` is a shell script that can't be started
  directly, so `fetch_exchange_items.py` runs the `pathofexile-dat.cmd` wrapper npm puts next to it.
- **`import()` of a path.** Node's `import()` takes a URL, and a Windows path (`c:\...`) reads as one with the scheme
  `c:`. Node scripts convert paths with `pathToFileURL()` first, as `scripts/craft_regression.mjs` does.
- **Line endings in Git.** Git for Windows usually has `core.autocrlf=true`, which would check the pre-commit hook out
  with `\r\n` and break it under `sh`. `.gitattributes` keeps `.githooks/*` and `*.sh` on `\n`.
- `npm install` may warn that `esbuild` and `workerd` have install scripts it didn't run. Both still work, because
  their Windows binaries come as separate packages (`@esbuild/win32-x64`, `@cloudflare/workerd-windows-64`).

## Commands

| Command | What it does | When |
|---|---|---|
| `npm run dev` | local server at http://localhost:8788 (Wrangler) | working on the page |
| `npm run deploy` | publish `public/` to Cloudflare Pages | only when asked |
| `npm run items:build` | game files -> `public/data/items-{poe1,poe2}.json` (names, categories, gold fees, icons) | after each game patch |
| `npm run craft:build` | Craft of Exile's mod data and poe.ninja's build items (main and Ruthless) -> `public/data/craft/` (not committed) | once per machine, and when the data changes |
| `npm run builds:build` | the Build maker's data: game data, icons, mechanics, poe.ninja archetypes, unique prices, gear mods, then the generator -> `public/data/builds/` | when a league starts |
| `node scripts/generate_builds.mjs` | the generator alone (about 4 to 5 hours in 19 worker threads; `--workers N` sets the count) | after a change to the build model |
| `npm run builds:calibrate` / `builds:sample` | the generator's calibration only, all 138 tested skills or a fixed sample, compared skill by skill with the last such run | checking a model change before a full run |
| `npm run test:markets` | the Economy, Crafting and poe.ninja APIs | after changing `model.js`, `economy.js`, `craftdata.js`, `ninja.js` or `builddata.js` |
| `npm run test:craft` | the crafting regression test: two fixed wands at frozen prices (about 2 minutes) | after any change to `craft.js` or `craft-worker.js` |
| `npm run test:builds` | the Build maker's engines and the stat-line reader | after any Build maker change |
| `npm run test:proxy` | the poe.ninja proxy, offline | after changing `functions/api/ninja/` |
| `npm run check:pob` | our stat-line reading against Path of Building's ModCache (a consultant, never an input) | after changing the stat-line reader |
| `npm run test:selftest -- [--count 12] [--seed 1]` | random builds of our pieces (mostly of one archetype), exported to PoB, calculated by Path of Building itself run headless, and our figures beside PoB's; also checks our export reads back as the engine has it | after changing the engine, `pobdps.js` or `pobexport.js`; needs Path of Building Community (docs/build-maker.md, "The self test") |
| `npm run check:pob-codes -- [file]` | our DPS and defences for pasted PoB codes (default `pob-code.txt`, gitignored) beside the figures PoB saved in them | whenever someone shares a PoB code, and after changing `pobdps.js` or the engine's damage or defence |
| `npm run audit:tree` | the passive tree's lines as we read them, for review | after changing the tree reading |
| `python3 scripts/build_ninja_history.py <League>.zip <League>` | a finished league's poe.ninja dump -> `public/data/ninja-history/` (committed) | when a league ends, and after adding a Farming `ninja:` line |

`scripts/` holds the rest, each with its purpose in its first comment; [docs/files.md](docs/files.md) lists them.

## Maintaining it

- **A game patch:** `npm run items:build`. Crafting rules that changed between patches are picked by the data's
  league (`gameRulesOf` in `public/craft.js`, [docs/crafting.md](docs/crafting.md), "Patch rules").
- **A league start:** `npm run builds:build` (public sources only: GGG's tree exports and game files, poewiki.net,
  poedb.tw, poe.ninja), then check the Farming cards' prices. If the PoE 2 league has a castle war, set
  `CURRENT_LEAGUE` in `public/castles.js` to its name. After a patch that changes its troops, run
  `npm run army:build` (needs Pillow: `python3 -m pip install pillow`) and `npm run test:army`.
- **A league end:** add it to the Farming tab's past leagues ([docs/farming.md](docs/farming.md), "Adding a finished
  league"). Content that leaves the game gets `removedInLeague`, not deletion.
- **A crafting engine change:** `npm run test:craft` must cost the same as the baseline. A dearer plan is a
  regression; a cheaper one is checked before `npm run test:craft -- --update`. Planner refactors must give identical
  results: [docs/crafting.md](docs/crafting.md), "Changing the crafting engine". The pre-commit hook runs the test
  (enable per clone: `git config core.hooksPath .githooks`).
- **A build model change:** `npm run test:builds`, then `node scripts/generate_builds.mjs`, and compare its
  calibration line (the players' favourite ascendancy in the generator's top 3) with the latest figure, **51 of 138
  (37%) on 2026-12-07**. A change that lowers it needs a reason, recorded with the run in
  [docs/build-calibration.md](docs/build-calibration.md). `npm run test:builds` fails if it falls under 25%. Fixing a
  misread stat line means a case in `scripts/test_mechanics.py`.
- **The generated build file** must stay under Cloudflare Pages' 25 MiB a file (it is about 22 MiB).
- **poe.ninja:** don't hammer it. Character sampling is off by default because it triggers HTTP 429; rebuild offline
  with `fetch_build_meta.py --cached`.

## Layout

### One API per area

The page has four areas: the exchange (the Economy tabs), Crafting, the Build maker and Farming (with Valdo's maps).
Each thing is worked out in one place, and another area that needs it asks that area's API instead of working it
out again or reaching into the other area's files:

| Area | API | What other areas get from it |
|---|---|---|
| Exchange, inside its tabs | `quote(M, x, y)` in `public/model.js` | What a market pays: average, believable low/high, worst, spread, and the buy and sell prices a trade fills at. Routes, flips, recipes and spreads all price with it; the hourly lows and highs come from `rate()`, which drops trades that were plainly mistakes. |
| Exchange, for every other tab | `economyApi()` in `public/economy.js` | `price(name)`, `volume(name)`, `divine()`, `window()`. app.js makes one per market model: today (a day of history, else the window), Ruthless (in Alchemy), and a farming league stage. Every price goes through the same trust rule (an item must trade in a quarter of the day's hours). |
| Crafting | `public/craftdata.js` | The mod index and prepared bases (fetched once for every tab), the visitor's price overrides (one live object), `craftPriceInfo` (yours, the exchange, then estimates), the planner's price snapshot, and `cheapestCraftPlan` for the Build maker's rare items. |
| poe.ninja | `ninjaLines(league, type)` in `public/ninja.js` | Each list fetched once per visit and league, retried once on failure; what a tab does with the lines stays in that tab. |
| Build maker files | `fetchBuildFile(name)` in `public/builddata.js` | `public/data/builds/` for the Build maker, its ideas and its worker. |

The tabs get their area APIs from app.js (`X.economy`, `X.todayEconomy`) or import them; a tab that special-cases
something (Farming's poe.ninja variants, Crafting's Ruthless conversion) does it on top of the API's answer.

Where everything else lives, file by file: [docs/files.md](docs/files.md). In short: `public/` is the page (no build
step; the engines are plain ES modules that also run in Node), `functions/api/` the two proxies, `scripts/` the data
builds and tests, `public/data/` the generated data, and `docs/` how each part works.

## Code style (required)

The code is written to be read and debugged, not to be short. `public/craft.js` is the reference.

- **Explicit blocks.** Every `if`, `else` and `for` gets braces and its own lines. No `if (x) return y;` chains, no
  `cond ? a : b ? c : d` chains, no long `.map().filter().reduce()` one-liners: write the loop.
- **Full names.** `targetWeight`, `prefixCount`, `unveilChance`, not `tw`, `nP`, `q`. Helpers say what they do
  (`combineBills`, `triesUntilSuccess`, `modGroupsOn`). The one exception is the planner's state vocabulary inside
  `planOnce` (`F`, `st`, `jp`, `js`, `T`, `K`, `P`), which is explained in the comment above it.
- **Small named functions.** A function that grows several separate jobs gets split into named helpers (see
  `moves()`, `solve()` and the per-currency `apply*` functions).
- **Comments say why**, in plain sentences: game rules, sources, and what a number means.
- Verbose is fine. Token count and line count don't matter; clarity does.

Refactoring the crafting planner must not change its results; how to check that, and the crafting regression
test, are in [docs/crafting.md](docs/crafting.md) ("Changing the crafting engine").

## Data sources and credentials

None. Every source below is public and needs no API key, the repo contains no secrets, and the site has no
environment variables. To deploy your own copy you need your own Cloudflare account: `npx wrangler login`,
then change `--project-name` in `package.json` and `name` in `wrangler.toml`. Keep any local secrets in
`.env` or `.dev.vars`; both are gitignored.

| What | Source | Terms |
|---|---|---|
| Hourly market data | GGG's public [Currency Exchange API](https://www.pathofexile.com/developer/docs/reference#currencyexchange) (`web.poecdn.com/api/currency-exchange`) | Public, no key; GGG's developer terms |
| Item names, categories, gold fees | Path of Exile game files, read with [`pathofexile-dat`](https://github.com/SnosMe/poe-dat-viewer) and its community [dat schema](https://github.com/poe-tool-dev/dat-schema) | Game data © Grinding Gear Games; tool MIT |
| Item icons | Official trade site static data (`pathofexile.com/api/trade/data/static`), images hot-linked from `web.poecdn.com`. Items it has no image for: PoE 1 from the art path in the game files (`web.poecdn.com/image/Art/...png`, every divination card gets the shared card icon), PoE 2 from [poe.ninja](https://poe.ninja/poe2/economy)'s exchange overview (`assets.poe.ninja`) | © Grinding Gear Games |
| Beast and Recombinator icons (`public/img/wiki/`) | [PoE Wiki](https://www.poewiki.net/) | Artwork © Grinding Gear Games; wiki content CC BY-NC-SA 3.0 |
| Mod tiers, spawn weights, fossils, essences, bench costs | [Craft of Exile](https://www.craftofexile.com/) public JSON data, unminable weights by the Prohibited Library community | Generated locally, not committed |
| Popular-build items | [poe.ninja](https://poe.ninja/builds) builds API | Generated locally, not committed; player names are dropped |
| Build maker archetypes (`public/data/builds/meta-poe1-*.json`) | [poe.ninja](https://poe.ninja/builds) builds API: per-ascendancy and per-archetype searches, and a few characters per archetype | Committed as aggregates only (counts, shares, medians); no player or account names |
| Build maker game data (`public/data/builds/game-poe1.json`) | Gems and uniques from the [PoE Wiki](https://www.poewiki.net/)'s data tables; ascendancies, notables, keystones and bloodlines from GGG's [passive tree export](https://github.com/grindinggear/skilltree-export) | CC BY-NC-SA 3.0 (wiki-derived) |
| Build maker mechanics (`public/data/builds/mechanics-poe1.json`) | Gem and unique stat text from the [PoE Wiki](https://www.poewiki.net/), passive stat text from GGG's tree export, read by our own vocabulary; skill types and support rules from GGG's game files via [`pathofexile-dat`](https://www.npmjs.com/package/pathofexile-dat) | CC BY-NC-SA 3.0 (wiki-derived) |
| Build maker ideas (`public/data/builds/generated-poe1.json`) | Our generator (`public/buildgen.js`), each build checked against poe.ninja's per-ascendancy skill counts | Same licence as the mechanics it is made from; counts only, no names |
| Build planner verification (`scripts/check_against_pob.py`) | [Path of Building Community](https://github.com/PathOfBuildingCommunity/PathOfBuilding)'s `ModCache.lua`, compared against our own reading; a consultant only, never an input | MIT; downloaded into `.cache/pob/`, not committed |
| Harvest lifeforce costs | [Maxroll](https://maxroll.gg/poe/) 3.24 Harvest guide | Numbers only |
| Fee format, Mirage essences, Dominance rules | [poedb](https://poedb.tw/) | Facts only |
| Farming-strategy baselines (scarab loadouts, Atlas notes, drop estimates) | public 3.29 farming guides ([timesaver.gg](https://timesaver.gg/), [Maxroll](https://maxroll.gg/poe/), [AOEAH](https://www.aoeah.com/), [MMOexp](https://www.mmoexp.com/), Farm of Exile), [poedb](https://poedb.tw/) for fragment sources and scarab effects, and community sample runs ([Wealthy Exile](https://wealthyexile.com/) public strategies) | Facts and estimates only; editable in the tab |
| Prices of items the exchange doesn't trade (Farming tab), Valdo's maps and their rewards (Valdo's maps tab) | [poe.ninja](https://poe.ninja/economy) item overviews, fetched live through a cached proxy as [its API docs](https://poe.ninja/docs/api) advise | Not affiliated; public economy endpoints |
| Past-league item prices (Farming tab, `public/data/ninja-history/`) | [poe.ninja raw economy data dumps](https://poe.ninja/poe1/data); filtered to the cards' items, low-confidence rows removed, values rounded, renamed beasts given current names, the cheapest copy kept where a name has several, Forbidden jewels averaged across notables without the dearest tenth | cc-by-sa, as published by poe.ninja |
| Farming rates, loadouts and mechanics by card | Pilfering: [Wealthy Exile sample run](https://wealthyexile.com/strategies/2971/pilfering_div_cards_with_abyss). Ultimatum: [Maxroll](https://maxroll.gg/poe/currency/ultimatum-currency-strategy), [poedb](https://poedb.tw/us/Ultimatum_Scarab_of_Catalysing). Delve: [Maxroll](https://maxroll.gg/poe/currency/delve-farming-guide), [MMOexp session](https://www.mmoexp.com/News/poe-3-29-delve-farming-guide-best-low-investment-strategy-for-25-divines-per-hour.html). Ritual vessels: [poedb](https://poedb.tw/us/Blood-filled_Vessel), [AOEAH](https://www.aoeah.com/news/4733--poe-329-ritual-farm-strategy-atlas-maps--scarabs-setup). Einhar: [Timesaver](https://timesaver.gg/blog/poe-3-29-bestiary-farming-guide), [EZG](https://www.ezg.com/blog/poe-3-29-beast-farming-is-this-still-one-of-the-best-ways-to-make-currency). Uber Lab: [PoE forum guide](https://www.pathofexile.com/forum/view-thread/3878070), [PoE Vault](https://www.poe-vault.com/guides/uber-lab-farming-guide), routes on [poelab.com](https://www.poelab.com/). Uber fragments and bosses: [poedb](https://poedb.tw/us/Blazing_Fragment), [AOEAH](https://www.aoeah.com/news/4443--poe-328-voidstones--nightmare-maps-farm-guide), [Timesaver](https://timesaver.gg/blog/poe-uber-boss-farming-guide-3-29). Uber Incarnations: [poedb](https://poedb.tw/us/Traumatic_Fragment). Breach: [Maxroll low-investment](https://maxroll.gg/poe/currency/breach-league-start-strategy) and [Unstable Breach](https://maxroll.gg/poe/currency/unstable-breach-currency-farming) guides, [poedb](https://poedb.tw/us/Breach). Harbinger's removal: [poedb 3.28 notes](https://poedb.tw/us/Version_3.28.0) | Facts and estimates only; several are currency sellers' blogs, so treat their income claims with care |
| Castle war (PoE 2) | GGG's [endgame castle API](https://web.poecdn.com/api/endgame-castles/Conquerors%20of%20Wraeclast), one list per league (`HC `, `SSF `, `HC SSF ` before the name), fetched live through a proxy cached for five minutes | Public; account names are shown live as GGG publishes them and never stored by the site |
| Field battles' screenshot reader (`public/data/army-portraits-poe2.json`) | Portraits from [vaal.tools](https://vaal.tools/mechanics/conquerors-of-wraeclast/), kept as 20 x 26 averaged colours; digit shapes from the Fontin file pathofexile.com serves | Artwork © Grinding Gear Games, no image stored; Fontin by exljbris |
| Field battles (PoE 2, `public/data/army-poe2.json`, `public/armymissions.js`) | Troops' tags, Power, life, damage, traits and weaknesses from [vaal.tools](https://vaal.tools/mechanics/conquerors-of-wraeclast/); campaign battles from [9SKY](https://ninthskygames.com/en/poe2/guides/conquerors-of-wraeclast-army-battles-guide); two enemy layouts from screenshots by [raiddex](https://raiddex.com/en/path-of-exile-2/guides/conquerors-army) and [pathofexile.gg](https://pathofexile.gg/conquerors-of-wraeclast-army-troops-guide/) | Game facts only; game data © Grinding Gear Games |
| Font | [Cinzel](https://github.com/NDISCOVER/Cinzel) | SIL OFL 1.1 |
| Hosting and proxy | [Cloudflare Pages](https://pages.cloudflare.com/) + [Wrangler](https://github.com/cloudflare/workers-sdk) | Free plan; Wrangler MIT/Apache-2.0 |

Ideas borrowed with thanks from Divine Tendies, Path of Stonks, timeolord's poe-arbitrage and Maxroll's
flipping guide (see "Other tools seen" in [docs/exchange-api.md](docs/exchange-api.md)).

## Disclaimer, privacy and license

- A free fan project, not affiliated with or endorsed by Grinding Gear Games. Path of Exile, its item names,
  icons and game data belong to Grinding Gear Games.
- No ads, no accounts, no cookies, no analytics. The site collects nothing about visitors. Settings and stars
  live in the visitor's own browser storage. The Farming tab's item prices come from poe.ninja through this site's
  proxy, so visitors' browsers don't contact it. Item icons load directly from GGG's image server
  (`web.poecdn.com`, with no referrer sent), except about 90 PoE 2 icons the trade site doesn't list (lineage
  supports, idols, league items), which load from poe.ninja's (`assets.poe.ninja`, also with no referrer). The Cinzel font is served from this site, not a font CDN.
- Crafting mod weights come from [Craft of Exile](https://www.craftofexile.com/)'s public data files (some weights
  measured by the Prohibited Library community), and build items from [poe.ninja](https://poe.ninja/builds).
  Neither is affiliated with this project. The derived files are generated locally and not committed.
- Numbers are estimates from past trades, not financial advice.
- The code is MIT licensed (see `LICENSE`). Cinzel is SIL OFL 1.1 (`public/fonts/Cinzel-OFL.txt`). The images
  in `public/img/wiki/` are copies from the PoE Wiki (CC BY-NC-SA 3.0, artwork © Grinding Gear Games) and are
  not covered by the MIT license. The files in `public/data/ninja-history/` are derived from poe.ninja's data dumps,
  licensed cc-by-sa as poe.ninja publishes them, and aren't covered by it either. Nor is `public/data/builds/`:
  its game data comes from poewiki.net (CC BY-NC-SA 3.0) and GGG's own exports, and its archetypes are aggregates of
  poe.ninja's builds data (see the folder's `LICENSE.md`).
- `robots.txt` and `sitemap.xml` point at `https://ledger.poedle.xyz/`, the Pages project's custom domain (some
  ISPs block `*.pages.dev`; the custom domain avoids that, and `faustus-ledger.pages.dev` still works). Change
  them, and the canonical link in `index.html`, if you deploy under another name or domain.

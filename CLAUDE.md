# Notes for AI assistants

- README.md covers building, running and maintaining the project, its APIs and its sources; how each part works
  is in docs/ (index: docs/README.md). Keep it that way: details go in the doc for their area, not in README.
- Follow the "Code style (required)" section in README.md for all code: explicit `if`/`for` blocks with braces,
  full descriptive names, small named functions. Verbose is preferred over compact.
- Planner refactors must give identical results; docs/crafting.md ("Changing the crafting engine") explains how to
  check that.
- Scripts must run on Linux, macOS and Windows (README's "Windows" section). In Python, read and write text only
  through `scripts/text_files.py` (`read_utf8`, `write_utf8`, `use_utf8_console()` in `__main__`), never bare
  `open()`/`read_text()`/`write_text()`. npm scripts start Python as `node scripts/run_python.mjs <script.py>`, not
  `python3`. In Node, pass `import()` a `pathToFileURL(...).href`, not a path. Build paths with `pathlib`/`path.join`,
  not `/` string concatenation, and run npm `.bin` tools through their `.cmd` wrapper on Windows.
- One API per area (README's "One API per area"): a tab that needs another area's numbers or data asks that area's
  API (`quote` in `public/model.js`, `public/economy.js`, `public/craftdata.js`, `public/ninja.js`,
  `public/builddata.js`, `public/uniquedata.js`) and never works them out again or imports the other area's internals. Special handling goes
  on top of the API's answer, in the tab that needs it. `npm run test:markets` after changes to these.
- The Realm menu is the game the whole page is on (`public/tabs.js`, docs/features.md): a tab about one game is only ever shown on
  a realm of that game. Give a new tab its `game` in `public/glossary.js`; never write a wrong-game message, button or fallback in a tab.
- Commit, push or deploy only when asked, each time.
- Clean up after yourself before finishing a task: delete every temporary file and folder you created (downloads,
  samples, scratch scripts, logs; in the temp directory or the repo), stop any server or background process you
  started, and when you used the browser, close every tab and tab group you opened.
- Site search: a new tab, view, section or mechanic gets a line in `public/glossary.js`; run `npm run test:search`.
- Screenshot readers (Field battles, Expedition runes) share `public/screenshotinput.js`, `screenshotworker.js` and
  `imagematch.js`; a reader holds only its own recognition. After changing a shared file run `npm run test:army` and
  `npm run test:runes`. Players' real screenshots never go into the repo.
- Unique collection (`public/uniques.js`, `public/uniquemarks.js`; data from `scripts/build_unique_collection.py`): visitors' marks
  and exported files are kept by item id, so ids in `public/data/uniques-*.json` must never change, and an exported file must
  stay readable (raise `FILE_VERSION` only with code that still reads the old one). Run `npm run test:uniques` after changes.
- Farming cards: when poe.ninja lists an item many times by variant, one price must stand for them, so check for that before adding a
  `ninja:` line (docs/farming.md, "Items with many prices"). The user plays these farms: record their figures as a player's report, not a measurement.
  Content that leaves the game gets `removedInLeague`, not deletion.
- Farming cards (`public/farming.js`): yields are estimates, so label new ones honestly with `roughNumbers` when no measured
  sample backs them. Adding a `ninja:` line means rerunning `scripts/build_ninja_history.py` for each league in
  `PAST_LEAGUES`. `public/data/ninja-history/` is cc-by-sa, not MIT. docs/farming.md explains the rest.
- Build maker (`public/builds.js`, `public/buildmaker.js`, the generator in `public/buildgen.js`, `public/buildideas.js`,
  the flask crafting `public/buildflasks.js`,
  the tree planner `public/buildtree.js` and its view `public/buildtreeview.js`):
  run `npm run test:builds` after changes. Rebuild its data (`npm run builds:build`, public sources only) when a
  league starts. Advice rules and guide content go in our own words with a source link; never copy guide text.
  `public/data/builds/` is CC BY-NC-SA, not MIT, and holds aggregates only, never player or account names.
  Its game data comes only from public sources anyone can reach (GGG's tree exports, including `ruthless.json`, and
  game files, poewiki.net and poedb.tw, both community-maintained; fetched via `scripts/build_sources.py` or written
  by hand with a link); never read a private repository or local-only files, so every clone can rebuild.
  Rare gear relies on the Crafting tab's modifier data (`public/data/craft/`, built from Craft of Exile's public files
  by `npm run craft:build`): `scripts/build_gear_mods.py` turns it into `public/data/craft/gear-poe1.json` for the gear
  solver (`public/buildgear.js`). Like the rest of `public/data/craft/` it isn't committed, and the generator must keep
  working without it (the fixed gear figures).
- Build generator: two separate scores. The power score is the original, price-blind plan; poe.ninja's build data
  (player counts, archetypes) only reviews it and is never an input to it. The value score is a second plan whose
  pieces are chosen with poe.ninja's item prices (`scripts/fetch_unique_prices.py`); prices never reach the power
  score, and calibration is measured on the power score. Stat lines are read by
  `scripts/mechanics_vocabulary.py`; a line it can't read fully stays unread, never guessed (an unknown word may be
  the line's scope). Rules that aren't numbers go in `scripts/mechanics_statements.py`, each with a comment saying
  why its value is what it is. When a misreading is fixed, add the line to `scripts/test_mechanics.py`. After a
  model change, rerun `node scripts/generate_builds.mjs` and compare its calibration line (favourite ascendancy in
  the top 3) with the figure in README's "Maintaining it": a change that lowers it needs a reason, recorded with the
  run in docs/build-calibration.md (update README's figure too). Don't hammer poe.ninja: character
  sampling is off by default because it triggers HTTP 429; use `fetch_build_meta.py --cached` to rebuild offline.
- One set of definitions: the games and realms, item classes, damage types, gear slots, influences and affix sides (and, as they move there, other shared lists) are
  written once, in `public/definitionsdata.js` (strict JSON after `export default`, no JSON imports in pages or workers: Firefox); Python reads them through `scripts/definitions.py`, the pages
  through `public/definitions.js`. Derive a list or map from there; never write a second copy.
- One engine for both Build maker pages: the generator (a precalculated database of builds) and the Path of Building
  view (a live build editor) run the same calculations in `public/buildgen.js`. `public/pobdps.js` only translates a
  PoB build into the engine's pieces (gem levels as `build.skill.gemLevel` and each support's `level`); a calculation
  it needs goes in the engine, so the generator gets it too.
- Path of Building export (`public/pobexport.js`): run `npm run test:pobexport` after changes. Players' codes go into its builds
  only through `-- --add <file>`, which takes out what leads back to a player; never commit a code as pasted.
- Build maker (PoE 2) (`public/build2maker.js`, `build2search.js`, `build2-worker.js`, the engine `build2gen.js`; data from
  `scripts/build_poe2_builds.py`, whose stat lines `scripts/mechanics_poe2.py` reads): run `npm run test:builds2` after changes. A layer over
  PoE 1's vocabulary: never change that one for PoE 2. The page reads a pasted build's lines from templates that reader makes at
  build time (`lines-poe2.json`): never write a second reader. The planner never picks a piece with a hidden price by itself (an
  unread keystone, a passive in `HIDDEN_COST_PASSIVES`, a support or unique marked `hiddenCost`); judged numbers go in the builder's tables with the reason. When a
  misreading is fixed, add the line to `scripts/test_mechanics_poe2.py`. Rebuild with `npm run builds2:build` when a patch changes the tree or gems.
- Build planner (`public/buildtags.js`, `public/buildstages.js`, `public/buildsearch.js`, `public/build-worker.js`,
  `public/buildplanner.js`): tags and every calculation are ours. Path of Building is a consultant like poe.ninja:
  `npm run check:pob` compares our stat-line reading with its ModCache, and nothing from it enters our data or
  scores. The stage weights' defaults must keep the total equal to the power score (tested).
- After any change to the crafting engine (`public/craft.js`, `public/craft-worker.js`) run
  `npm run test:craft`: two fixed wands at frozen prices must cost the same as the baseline
  (`scripts/craft-regression/`). A plan that got dearer is a regression; one that got cheaper must be
  checked (a dropped failure case also looks cheaper) before `npm run test:craft -- --update`.
  (PoE 2 crafting is separate: after changes to `public/craft2.js`, `craft2plan.js` or `craft2ideas.js` run
  `npm run test:craft2`; docs/crafting-poe2.md. The simulator both tabs share, `craftsim.js` and `craftsimview.js` with
  `craft1sim.js` and `craft2sim.js`: `npm run test:craftsim` and `npm run test:craft2`.)
  The pre-commit hook in `.githooks/` runs it too (enable per clone: `git config core.hooksPath .githooks`).

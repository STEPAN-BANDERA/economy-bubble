# Project docs

How each part of Faustus Ledger works, in detail. The [main README](../README.md) covers building, running and
maintaining the project, its APIs and its data sources; read these when you work on a part.

| Doc | Read it when you |
|---|---|
| [features.md](features.md) | want the full description of every tab, as a visitor sees it |
| [files.md](files.md) | look for the file that does something, or what makes and reads a data file |
| [exchange-api.md](exchange-api.md) | touch the exchange proxy or `public/model.js`: what GGG's Currency Exchange API returns, the gold fee, what the data showed, caveats, other tools |
| [crafting.md](crafting.md) | change the Crafting tabs or the crafting engine (`public/craft.js`): Craft of Exile's data, the planner, Ruthless, the patch rules, and how to check a change to the engine |
| [crafting-poe2.md](crafting-poe2.md) | change the Crafting (PoE 2) tab, its rules (`public/craft2.js`) or its planner (`public/craft2plan.js`) |
| [farming.md](farming.md) | change the Farming tab or Valdo's maps: how a line is priced, items with many prices, league stages, past leagues and snapshots |
| [build-maker.md](build-maker.md) | change the Build maker's planner ("Plan a build"), its game data sources or the "What people play" view |
| [build-generator.md](build-generator.md) | change the generator ("Our ideas", `public/buildgen.js`): what it knows, how it reads stat lines, how it scores offence and defence, composes builds and plans the tree |
| [build-calibration.md](build-calibration.md) | rerun the generator after a model change: the quick checks, the calibration and its history run by run, and the known gaps |
| [build-gear.md](build-gear.md) | change the build gear: flask crafting, the rare gear solver, Open in Path of Building, Revisit gear, bloodlines, sockets and multi-link rares |
| [build-maker-poe2.md](build-maker-poe2.md) | change the Build maker (PoE 2) tab: its data, the rules its engine applies with their sources, how it plans, and what it leaves out |
| [build-maker-poe2-plan.md](build-maker-poe2-plan.md) | pick the next piece of work on the Build maker (PoE 2): the order agreed, what is missing, and when a step counts as done |
| [poe2-stances.md](poe2-stances.md) | work on PoE 2 builds: the Duelist's Ready, Sand and Blood Stances, what enters them or stands in for them, and the routes with the fewest presses |

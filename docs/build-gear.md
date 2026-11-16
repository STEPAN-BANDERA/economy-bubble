# Build gear: flasks, rare items and the slots around them

*Part of the [project docs](README.md); the [main README](../README.md) covers building, running and maintaining the project.*

## Flask crafting

With the crafting data built, the finished build's flasks get a prefix and a suffix each (2026-12-01,
`public/buildflasks.js`), the life flask too. Flasks belong to the Crafting area like every other base (see "Flasks"
under the Crafting tab): the Build maker reads the Crafting tab's utility, Silver, Iron and life flask pools
(`scripts/build_gear_mods.py`, `FLASK_POOLS`, into `gear-poe1.json`'s `flasks`, served by `craftdata.js`'s
`loadCraftGear` as the rare gear is), and each crafted flask on a card has a "Craft it" link that opens it in the
Crafting tab, which plans and prices it. A flask affix's lines are of three kinds: the flask's own (duration, effect, charges per
use, charge recovery; the life flask's amount, recovery rate and instant share), which change the buff's uptime or the
life the flask gives in the second after a hit; its buff ("... during Effect"), counted like the flask's own buff at
its uptime; and immunity to an ailment. Lines the engine has no figure for (maximum charges, charges when hit, curses
removed) are read and not counted, and an affix with a line left unread is never chosen. Each affix is at the best
tier an item level 84 flask rolls, at every gear level: flasks are cheap to craft.

The engine doesn't measure ailments on you, so immunities are a need, like capped resistances for the rare gear:
bleeding, freeze (with chill), ignite, poison and shock in that order, each on the free suffix where it costs the least
score (the life flask's suffix costs nothing; a utility flask's immunity suffix shortens it by about a third), unless
the build's other pieces already make it immune ("Cannot be Frozen"). With four utility flasks and the life flask all
five are covered. Then each flask's empty prefix and suffix takes the affix that raises the score most, if any does.
Crafting runs last in `finalizeTree`, after every flask is chosen, so it doesn't change which flasks are planned or the
calibration (which ranks the planning scores). The cards show the crafts under "Flask crafts"; the generated file
keeps them as affix ids (`flaskCrafts`).

Reading the flask affixes found three misreadings in the stat-line vocabulary, fixed for every source: "chance to
Avoid being Chilled" (and Ignited, Shocked...) read as a chance to inflict the ailment (Insulated, Alpha's Howl, The
Stormheart's 100% chance to shock), "chance to Freeze, Shock and Ignite" read as ignite alone (Elemental Hit,
Calamitous), and a hand-written statement followed by "during Effect" had an unknown condition instead of the flask's.

## Rare gear

With the crafting data built, the generator fills each build's rare slots with real affixes instead of fixed gear
figures (`public/buildgear.js`). The slots are body armour, helmet, gloves, boots, belt, amulet, two rings, a
shield or quiver when the weapon carries one, and every hand, less any slot a unique takes (a unique added
after the gear was solved takes its slot too: `wornGearItems`). No slot is left empty unless a piece says so: a
one-handed weapon without a shield is held twice (dual wielding: 15% chance to block attack damage and the "while dual
wielding" lines, for attacks and spells alike), a staff or bow takes both hands and a bow has a quiver, and a
two-handed unique (Starforge on a two-handed sword build) takes both hands, so no rare weapon is solved beside it. Spells used to be
planned with no weapon at all as one of their choices ('none'), which left both hands empty; that choice is gone
(2026-11-25). Each item gets up to three prefixes and
three suffixes, one per modifier group, from the Crafting tab's modifier data. `scripts/build_gear_mods.py` reads each
tier's text with the same vocabulary as everything else into `public/data/craft/gear-poe1.json`, which is generated
locally like the rest of `public/data/craft/`.

1. **Resistances first.** Every character ends the campaign at -60%, so fire, cold and lightning need gear to reach
   their cap (75% plus maximum resistance lines). The affix that covers most of what is missing goes in first. Lines
   from the build's own pieces count, and so does Tasalio's fire resistance shared at half with cold and lightning.
2. **Attributes next.** Level 20 active gems ask for about 155 of their attribute and supports about 111; uniques
   and the item bases have their own. The class's base attributes, the tree and the pieces are counted. A shortfall
   costs 0.2% of the score a point, down to 0.8, so the tree and gear see each point they make up.
3. **The rest by score.** Every affix that still fits is tried, and the one that raises the score most goes in, while
   any does.
4. **Uniques against rares.** The uniques were chosen against the fixed figures, so each one in a slot a rare item
   can fill is taken out in turn, and that slot alone filled. The best change is kept while any helps, and a build
   that lost a unique has its gear solved again in full. A Spark of the Nova Hierophant swaps Rathpith Globe for a
   rare spell shield this way.

The defence type (armour, evasion, both, or energy shield) is the one whose bare bases suit the build best. Base
defences and requirements are our figures for typical endgame bases. Defence lines on an armour piece are local:
they apply to its base, with 20% quality. Overcapped fire resistance, attribute stacking and resistance trades come
from the real items. A spell build's weapon is solved on a caster base (Prophecy Wand, Imperial Skean, Void Sceptre,
Eclipse Staff; with a shield whichever one-hander scores best; planned with wands, two caster wands, dual
wielding: 15% chance to block attack damage and the "while dual wielding" lines), its implicit and requirements from poewiki and only
its spell lines: the weapon's own attack lines (physical damage, attack speed, its crit chance, flat damage without
"to Spells", life per hit, accuracy) are left out. **An attack build's weapon** (2026-11-25) is solved on its
weapon type's endgame base, the one with the most physical DPS (Legion Sword, Royal Axe, Gavel, Imperial Claw, Sai,
Kinetic Wand, Imperial Staff, Citadel Bow, Vaal Greatsword, Karui Chopper, Imperial Maul; with a shield whichever
one-handed melee base scores best), with its damage,
speed, crit, implicit and requirements from poewiki. Its local lines are what matter, so they are read as the weapon's
own: increased and flat physical damage, attack speed and crit chance. The engine measures attacks against a
reference rare on the same base (`REFERENCE_RARE_WEAPON`: 170% increased physical damage, 32 flat physical, half
again two-handed, 20% attack speed, 20% quality), so the solved weapon counts as the share of that reference's
physical hit it reaches, times its speed over the reference's, with its crit on the base's (`solvedWeaponFactors`,
averaged over both hands when dual wielding; a unique weapon in a hand counts by its own hand). Its flat fire, cold,
lightning and chaos damage is added attack damage, half of it when dual wielding (each hand hits half the time), and
its accuracy lines replace the 300 assumed for the weapon. Lines about socketed gems count only on a body armour or a
two-handed weapon, where the main skill's six-link is. Without a solved weapon a smaller allowance
(SOLVED_GEAR_ALLOWANCE) stands in for its modifiers and power charges; with one only the power charges stay
(SOLVED_GEAR_WITH_WEAPON_ALLOWANCE). **Gear level**, in the planner: budget (three
tiers below the best an item level 84 base rolls), endgame (one below: the generator and calibration) or near-perfect
(the best). Each rare on a card has a **Craft it** link that opens the Crafting tab with its affixes as targets, where
it is planned and priced. Generation itself stays price-blind for gear. The generated file keeps each rare item as
its base and affix ids (`storeGear`), and the page brings back the text and tiers from the gear data: with the text
stored it was 27 MB, over Cloudflare Pages' 25 MiB file limit (`npm run test:builds` checks it). Without the gear data, the fixed figures are
used and cards show no rare items.

**Every mod source and base item** (2026-11-27). The solver used to take only the base pool's affixes on one plain
base per slot. It now takes everything the Crafting tab's data has for the slot, within a crafter's limits:
- Influenced mods (Shaper, Elder and the four Conquerors): at most two influences an item (an Awakener's Orb; one at
  budget level, every one on an Astrolabe Amulet). Searing Exarch and Eater of Worlds implicits on body armour,
  helmets, gloves and boots, one of each, never on an influenced item (eldritch currency needs an uninfluenced one).
- Mods a crafter places: one bench craft, one essence mod, one veiled mod and one beast craft at most, and at most
  one of them at budget level, two at endgame, all four near-perfect (`GEAR_LEVELS.maxPlaced`, our estimate of what
  each level pays for). Fossil-only mods roll like the others.
- Base items: every base of the slot from the crafting data, the best of each implicit (one plain base, Vermillion
  Ring, Marble Amulet, Convoking Wand, Two-Toned Boots, Fingerless Silk Gloves...), with the wiki's implicit, defences
  and requirements (armour pieces now use the real defences of their best plain base, not our fixed figures). The
  Experimented bases change the prefix and suffix counts and scale their side's values (Helical Ring, Focused Amulet,
  Astrolabe Amulet), as the Crafting tab does; a base whose implicit stops mods rolling (Cryonic Ring, Kinetic Wand)
  is checked with the Crafting tab's own rule (`baseBlocks` in `public/craft.js`). Attack bases within 85% of the
  type's best physical DPS are tried too, measured against the type's endgame base. The base is chosen on the
  finished set: every base of each slot is tried with the item's affixes, the best kept, and the set completed again.
- The fill estimates first: at each measuring every stat group the candidates carry is scored once and each affix
  estimated as the sum of its lines (as the tree planner does); only the twelve best estimates are scored exactly.
  Affixes bound to their item (local defences, a weapon's own damage, socketed-gem lines) are scored exactly at each
  measuring. Without it the pools, ten times larger, made the solver about ten times slower; with it a build takes
  about 1.3 times as long as before.
- Reading fixes found on the way: the gear script dropped every field but tags, condition, requirement and socketed,
  so "+1 to Level of all Raise Spectre Gems" counted for every gem and "Gain 10% of Physical Damage as Extra Fire
  Damage" lost its source. "Mine Throwing Speed" and "Trap Throwing Speed" were every skill's speed. "per 16
  Intelligence" lines (The Whispering Ice, Shaper's Touch, the Elder wand mod, 48 lines in all) were three stacks;
  they now count the build's own attribute. "Recover 4% of Life when you Block" was a rate nothing used; it now
  recovers at the build's block chance against one boss hit a second (our estimate). Conditions the items brought in
  have their own uptime instead of "other"'s half: Soul Gain Prevention (a Vaal skill, not planned: none), Focus
  (a quarter), a Pinnacle Atlas Boss in your presence (half, and steady for the defence index). A defence line with a
  condition is no longer applied to its item's base as a local line.
- The card names each rare's base and influences, and each affix's source (Shaper, essence, bench craft, an eldritch
  implicit); the Craft it link carries the base item, influences and bench crafts.
- Not modelled: the influenced and crafted mods the vocabulary can't read (113, mostly niche: reflect, socketed-gem
  quality, conflux, ground immunities), and what a seed or a fracture costs: generation stays price-blind for gear.

**Open in Path of Building** (each card, `public/pobexport.js`, 2026-12-01). Players change items and gems in Path of
Building, so a card's build goes out as a PoB import code: the build's XML, zlib-deflated, in URL-safe base64, as
PoB's Import/Export tab reads it. The code holds:

- the planned tree, its masteries, and the ascendancy and bloodline notables joined to their start;
- the skill with its supports, and each buff as its own gem group;
- every item as text: rares with the middle of their rolls (influence, crafted and eldritch lines tagged), uniques
  with their stat lines, abyss jewels, the tree's jewels in their sockets, the anointment on the amulet, and the
  flasks: the life flask and the utility flasks as magic items with their crafted prefix and suffix (plain bases when
  the crafting data isn't built), unique flasks with their lines.

PoB works out the numbers itself. The ids PoB needs come from GGG's tree export (the tree file's `pob`), and the unique
lines come from the wiki (the mechanics file's `text`). Timeless and cluster jewels, runegrafts and spectres aren't in
the code yet, and the panel lists what the player has to add. PoB opens a build from a link only on the sites it
knows (pobb.in, poe.ninja and others: its `BuildSiteTools.lua`), so the code is copied rather than uploaded.
`npm run test:builds` decodes a build's code and checks its nodes, ascendancy path, masteries, gems and slots.

**Revisit gear** (each card, `public/buildrevisit.js`, `public/buildrevisitview.js`, 2026-11-23). A character is
geared bit by bit, and what is worth buying moves with the economy, so a card's gear can be asked about again with
today's prices. The work runs in the build worker, on the card's build with its planned tree.

- **Upgrade a slot:** for one slot and a budget in Divines, the uniques that fit it and a rare at each gear level,
  ranked by the card's score, with the cost and the gain per Divine.
- **Unique jewels:** the unique jewels within a budget that add to the build. Jewels that work on the passives in
  their radius aren't offered here: the tree planner places them (see "Radius jewels" in [build-generator.md](build-generator.md)).
- **Uniques vs rares:** every rare slot given its best unique at or under a price in chaos, against the rares as they
  are, with both sides' cost.

When a unique takes a rare's slot, the rares left are solved again, so the resistances and attributes that rare gave
are made up elsewhere. The candidates are ranked first with a stand-in: the displaced rare's resistance and attribute
affixes only. Then the best eight (three a slot for the whole set) get the full solve. In the whole set, a swap is
taken only where the build still has its resistances and attributes met. Uniques are priced at poe.ninja's price.
Rares are priced by the Crafting tab's own planner (`public/rareprice.js`), using that tab's prices (your overrides,
the exchange, its estimates). It runs without fossils, which never came out cheaper on the endgame rares tried, and
it takes 30 to 70 seconds an item. Items are priced one at a time in the background, and each price is kept for a
day in the browser.

**Bloodlines** share the eight ascendancy points (3.28 patch notes). Each bloodline notable is offered with the
small passives on the path to it, at that path's cost, from one bloodline at most. Ascendancy notables cost 2; the
Ascendant's and Reliquarian's borrowed ones cost 4, which keeps them at two. Unlocking a bloodline takes a boss kill
per character; the generator treats them as unlocked. Oath of the Maji is taken with gloves and boots left without
gems, which costs their sockets.

**Sockets.** The main skill only has five supports in a six-link, which needs a body armour or two-handed weapon with
six sockets. Kaom's Heart (no sockets) on a one-handed build leaves a four-link, and only the three best supports
count. Fixed socket counts on uniques ("Has no Sockets", "Has 1 Socket") are read from their text, and buffs need
free sockets after the main skill's links and four utility gems.

# The generator ("Our ideas")

*Part of the [project docs](README.md); the [main README](../README.md) covers building, running and maintaining the project.*

**What it knows** (`scripts/build_mechanics.py` -> `public/data/builds/mechanics-poe1.json`): every current skill and
support gem, ascendancy notable, keystone, tree notable and unique. Where it comes from is in "Where the game data
comes from" below. Each
stat line is read into an *effect* by `scripts/mechanics_vocabulary.py`, a hand-written reading of how the game words
its stats: "Supported Skills deal 39% more Spell Damage" becomes `more damage [spell] 39, from the support`.
The grammar handles subjects (supported skills, minions, totems, enemies), conditions (weapon requirements become
hard requirements; "on low life", "recently", "per charge" become conditions weighed by how often they hold),
and the number patterns (increased, more, added, gem levels, conversion, penetration, exposure, block...). Rules
that aren't numbers (keystones, many ascendancy mechanics, a few build-defining uniques and supports) are written
once each in `scripts/mechanics_statements.py`, with our own estimate of what each is worth and why.
A line the vocabulary can't read fully is left out, never guessed: a stray unknown word may be the line's real scope
("Damage with Movement Skills"), and reading it as global would be worse than not reading it. The build prints how
much it understood (2026-11-11: ascendancy notables 97%, keystones 95%, tree notables 86%, uniques 79%, support lines
70% but the main effect of nearly every support) and writes the rest to `.cache/mechanics-unread.json`.
Auras, heralds, banners and curses word their stats from the outside ("You and nearby allies gain ...", "Buff
grants ...", "Cursed enemies have ..."); the vocabulary rewrites each into the words the same stat has on your own
character, and only those lines are kept for them (a herald's own burning damage or summoned minions aren't
something it gives the main skill). What enemies *deal* is read as damage you take ("Nearby Enemies deal 8% less
Elemental Damage" is 8% less damage taken), what they *take* or *have* as offence.
What `npm run check:pob` found and the vocabulary was taught (2026-11-12): "Burning Damage" is fire damage over time
(it was read as ignite only, so burning skills like Righteous Fire went without it); conditions after a special
shape or a hand-written statement were dropped ("+10% to Damage over Time Multiplier if you've Killed Recently"
read as always on), and now become the effect's condition when the line without them reads the same; a unique
flask's "during Effect" lines hold under the flask condition (they had become made-up stats); "while affected by
Hatred" holds exactly when the build runs Hatred; "from Cursed Enemies" is a condition; a burst of regeneration
every 4 seconds counts a quarter of its percent a second (a statement had made it 8% a second); "Effect of Curses
on you" is no longer the effect of your own curses. Aura, herald and curse effect is now modelled: "increased
effect of Non-Curse Auras from your Skills", "Anger has 20% increased Aura Effect" (that aura only), "Effect of
Herald Buffs" and "Effect of your Curses" scale those buffs' lines. Two rewrites of "within N metres" had backspace
characters where `\b` was meant and never matched. Conditions PoB reads and we don't fell from 477 to 300 (most of
the rest are PoB's own bookkeeping: weapon-local lines, "Flasks applied to you"), unread lines PoB reads from
4,750 to 4,501. The vocabulary also got about 300 times faster: its statement patterns were compiled again for
every line, there being more of them than Python's regex cache holds.

**The tree audit** (2026-11-23, `npm run audit:tree`, `scripts/audit_tree_reading.py`): every line of the passive tree, its mastery options
and the ascendancies, straight from GGG's export, sorted into unread, partly read (left out), read into a name no
engine file uses (so it changed nothing), and read. The coverage counts call the third kind understood, and it hid
misreadings. Of 2,897 distinct lines, 412 were unread, 102 partly read and 268 read into unused names; now 9 are
unread, none partly read, and the 251 still unused are rules the engine doesn't model yet (stun, avoidance, totem
life, cooldowns; see below). Coverage went from ascendancy notables 96%, keystones 95%, notables 86%, small passives
95% and mastery options 57% to 100%, 100%, 100%, 100% and 99.5%. What was wrong:
- GGG's export wraps a long stat inside its string, and a second half starting with a capital was read as a stat of
  its own: Arcane Capacitor's "10% increased Effect of Arcane Surge on you per / 200 Mana spent Recently, up to 50%"
  became `effect:arcaneSurgeOnYouPer`. A line now continues when the one before stops on a word no stat ends on.
- "increased Area of Effect" became `effect:areaOf` (the shape for "increased Effect of X" took it first) on 33
  nodes and every area support (Increased Area of Effect, Intensify, Pulverise), so area counted for nothing.
- Conditions were folded into made-up names ("Effect of Shocks you inflict on Cursed Enemies",
  "Curses on you during Effect of any Mana Flask"); they are now the effect's condition or requirement.
- "Recovery per second" was read as "per stack"; ailment duration "on you" as the duration of your own ailments;
  "fire an additional Projectile" was a flag nothing read; chance to deal double damage with a scope or condition
  stayed a chance nothing read; "Hex Master" and Supreme Ego wrote their curse and aura effect to names nothing read.
- "with Claws or Daggers", "Axes or Swords", "while wielding a Claw or Dagger" needed both weapons (or the first
  only). A tag written `claw|dagger` is now any of its parts.
- Claw Mastery's "Gain 25 Life per Enemy Hit with Main Hand Claw Attacks" was read as life on hit for every build.
New scope words come from skill types in GGG's files (Retaliation, Link, Mark, Stance); the rest are statements in
`scripts/mechanics_statements.py`, each group with its reason. Exposure counts as -10% resistance, our
understanding of the base value (poewiki couldn't be read to check it). The engine now reads leech rate and the leech
cap, "more" aura and curse effect, a named aura's reservation efficiency (it had applied to every aura) and "more"
reservation, Lone Messenger's disabled auras and the extra curse of Whispers of Doom and the Occultist, none of which
it checked before. Left unread on purpose: the Reliquarian's Blackflame, Shade of Solaris, Transfiguration of Soul,
Festering Resentment and Choir of the Storm, Bleeding Mastery's aggravation and "Critical Strikes do not inherently
Ignite": rules we can't value without guessing. Read but not modelled (the audit's "unused"): Slayer's base critical
strike chance for attacks, Inquisitor's spell critical strike chance from the weapon, Elementalist's "All Damage can
Ignite/Shock/Chill", Unbreakable's armour against chaos, Necromantic Aegis, mark and Elusive effect, power and frenzy
charge generation.

**Random modifier tables** (same day): poewiki lists the alternatives a unique can roll (Skin of the Lords' keystone,
Watcher's Eye's aura mods, Sublime Vision's aura bonus) in a table, and the reader took every alternative at once:
Skin of the Lords carried all 49 keystones and was in 1,826 of the 3,756 generated builds. The 35 uniques with such a
table are now read without it (their other lines as usual), and Skin of the Lords, which rolls one keystone and is
bought for it, comes in one version per keystone ("Skin of the Lords (Iron Reflexes)"), priced as the item, one worn
at a time, and its keystone never taken again in the tree or by the composer. Elemental Equilibrium's 10% more
elemental damage now holds under a condition: it gives a build of one element nothing, and its Skin of the Lords
version went on pure lightning builds. A keystone already held (a version, or a keystone the composer took) is never
allocated again in the tree, which it could be before.

**What every build wore** (2026-11-25): a keystone, unique or buff that builds of every kind take (attacks, spells,
minions, damage over time alike) is more often a misreading than a find, so the committed builds were counted. Of
3,769: the Frost Shield buff in 89%, Haunting Memories 55%, The Pariah 49%, Corrupted Soul 37%, Bitter Heresy (Lycia
bloodline) 26%, and masteries about ranged or melee situations in a third of all builds, bow builds included. What
was wrong:
- Haunting Memories' "(50-100)% of Suppressed Spell Damage taken Recouped as Energy Shield" read as 75% of *all* damage
  recouped as life. A recoup line with a scope is now read only for a damage type ("40% of Physical Damage taken
  Recouped as Life", the Assassin's Shadowed Blood, which had also read as all damage), weighed by that type's share
  of the reference hit; any other scope stays unread.
- The Pariah's "+(100-200) to Maximum Life per Red Socket" and its mana and energy shield lines read as "per stack" at
  three stacks: 450 life, mana and energy shield at once. The ring has one socket, so it gives one of them. A
  one-socket unique with colour lines (The Pariah, Crown of the Tyrant) now comes in one version per colour, like Skin
  of the Lords' keystones.
- Corrupted Soul's "50% of Non-Chaos Damage taken bypasses Energy Shield" was a flag nothing read, so its 15% of life
  as energy shield came free. Energy shield now takes only its share of each hit: the pool is life + energy shield
  when energy shield runs out first, and life over its share of the hit when life does (The Burden of Truth too).
- Bitter Heresy's Chaotic Might comes through Profane Ground you create, which needs a way to make Consecrated Ground
  (Sanctuary, the Inquisitor's and Righteous Fury's chances, Bottled Faith and other "Creates Consecrated Ground"
  flasks, Consecrated Path, Sanctify, Holy Relic). It counted half the time for everyone; now only with such a way.
- Conditions that hold for only some builds read as generic ones: "at Close Range" as "nearby" (always for melee, 30%
  ranged), "per Enemy in Close Range" as three stacks (1.5 melee, 0.3 ranged), "against Enemies that are on Full
  Life" as your own full life (5%: each enemy's first hit), "with Skills that Cost Life" as 50% (only when the skill is
  paid with life), "for each different Non-Instant Spell you've Cast Recently" as three (two). Ignite and shock no
  longer count 40% of the time for a build without fire or lightning damage (Fire Mastery's 100% increased damage
  against ignited enemies sat in 28% of builds).
Frost Shield's pool grows only while energy shield is lost, so it was riding on the false energy shield above. The
rerun's counts are under "Calibration".

The first rerun (3,778 kept builds) showed what was left. Haunting Memories, The Pariah and Bitter Heresy dropped out of
the most used. Frost Shield stayed at 87%, Corrupted Soul rose to 44% and Stasis Prison to 30%. All three are read
right and are the model's honest answer rather than misreadings:
- Frost Shield drains 730 energy shield a second and gains a stage every 0.3 seconds, so the 600 to 860 energy shield
  that life builds carry would reach about three stages in game. The model counts less than that.
- Corrupted Soul (Glorious Vanity) is 15% of life as extra energy shield. With half of each hit passing it by, that is
  still 15% more pool.
- Stasis Prison recoups (80-100)% of damage as life.
None of them is priced in the power plan. The rerun also showed melee builds losing ground (Berserker's top-3 places
95 to 54, Juggernaut's 93 to 66), which led to three real gaps:
- **Two-handed melee weapons were never planned.** A sword build was always a one-hander, so Boneshatter and
  Earthshatter never held the two-handed axes and maces their players use, and the tree's two-handed lines never
  counted. Two-handed swords, axes and maces are now weapon kinds of their own (`twoHandSword`, `twoHandAxe`,
  `twoHandMace`; still a sword, axe or mace to the tree, uniques and supports). A skill may hold them where its weapon
  rule names the two-handed class (`twoHandedWeapons` in the skill data).
- **The bare plan pruned staves and two-handers.** Each skill's weapons are first planned without a tree, and only the
  best two went on to the ascendancies. One-handers lead there, but on the tree a staff (staff block) or a two-hander
  can win: Heavy Strike Juggernaut scored 72.2 with a staff against 63.1 with one-handed swords. The best plan of each
  weapon group (one hand, staff, two-handed melee, bow) now goes on too (`keptWeaponPlans`).
- **No sword, axe or mace unique could be held.** poewiki calls the classes "One-Handed Sword" and "Two-Handed Axe",
  while the slots used GGG's "One Hand Sword" and "Two Hand Axe". So the 119 such uniques had no slot, and their
  local lines were read as global: Starforge's increased physical damage would have been the character's. Their
  categories are now GGG's.
A unique weapon used to count as hitting like the reference rare, with its other lines on top. The Grey Spire, a
staff with no physical damage lines and 350% increased global damage, carried that 350% on top of a rare's hit. Each
unique weapon now has its own hand (`weaponHand`): its base's damage, speed and crit from poewiki, with its local
lines at the middle of their rolls. It is weighed against the reference rare on the planned weapon's base, as a solved
rare is. "Implicit Modifier Magnitudes are Doubled" and "% increased Implicit Modifier magnitudes" now scale the
item's implicit (The Grey Spire blocks 50% of attacks, not 25%).

The second rerun put a staff in 48% of melee builds. Block is valued as Path of Building does it (effective HP over
1 − block, so each point near the cap is worth more), so the curve wasn't the bug. Two things were:
- **The weapon base never counted.** An attack's offence index had no weapon base damage in it, and each weapon was
  measured against its own bare skill, so a Karui Chopper (a good rare hits for about 589, 742 physical DPS) counted
  the same as an Imperial Staff (470, 648) or a Legion Sword (312, 449). A staff's block cost it no damage. Now an
  attack carries the reference rare's damage per second on its weapon base, flat added damage counts against that
  base's hit (not a fixed 250), and the baseline is the skill's best bare weapon (`referenceWeaponOf`, `bareOffence`).
- **Dual wielding's own bonuses** are +20% chance to block attack damage and 10% more attack speed (3.25). The model
  had 15% block and no speed, and Gladiator's "Inherent Bonuses from Dual Wielding are doubled" doubled the speed only.
Staves still win where block decides. Imperial Staff's implicit is 25% spell block, staves roll suffixes of up to 20%
attack and 20% spell block, and the tree's staff block adds 37% attack and 17% spell block. At the generator's gear
level (one tier below the best) that is close to capped block on both, which is how players describe staves at very
high investment; at lower investment axes do more.

Local item lines (a weapon's own increased physical damage, an armour's own armour) are dropped: a good rare of the
same kind gives about as much, and what makes a unique worth building around is its other lines. A unique weapon's
local damage, speed and crit lines are kept apart as its hand (`weaponHand`, above), since attacks hit with it.

**Weapon rules** come from the same game files (`ActiveSkills.WeaponRestriction_ItemClassesKeys`): until
2026-11-11 the item classes were looked up by their plural display names ("One Hand Maces") and matched nothing, so
every attack's weapon was guessed from its skill types (a transfigured Kinetic Blast was planned on a bow). Now 181
skills and 14 supports carry their weapons.

**Which support fits which skill** is exact: GGG's game files (read with `pathofexile-dat`, like the exchange item
list) give every skill's types and every support's allowed, added and excluded types, in postfix form (`Spell
Totemable AND`). `typeExpressionMatches` evaluates them as Path of Building does. A support that adds types (Spell
Totem adds SummonsTotem) lets further supports fit (Multiple Totems). A support that fits only a summoner's minions
(Melee Physical Damage on Summon Raging Spirit) applies to the minions. Trigger supports (Cast on Death and the
like) are left out until the generator can model a second skill.

**Skills a unique gives** (`UNIQUE_MAIN_SKILLS` in `scripts/build_mechanics.py`, 2026-11-22): an archetype built
around a skill no gem gives is a main skill of its own, named after its unique ("Summon Phantasm (Soulwrest)":
Soulwrest triggers level 25 Summon Phantasm when you consume a corpse). Its types come from GGG's game files
(`GrantedEffects` -> `ActiveSkills`). Every build of it wears the unique (it can't be dropped or traded for a rare,
and it doesn't count against the four uniques). The support gems socketed in the unique support the skill, so a
two-handed Soulwrest is the six-link, and other items' "socketed gems" lines don't reach it. The skill takes no
socket and costs nothing, but its set-up gems take sockets the buffs would have (Soulwrest: one gem that makes corpses
and one that consumes them, a player's report of "cyclone+desecrate+offering"). Its level is the unique's, so gem
level lines don't reach it.
**Unholy Might and Chaotic Might** are two buffs, each defined once (`might_buff` in `scripts/mechanics_statements.py`)
and used by every line that grants it. Unholy Might is read as it has been since 3.24: 100% of physical damage
converted to chaos and a 25% chance to wither on hit (we had its old 30% of physical as extra chaos, which 3.24 gave to
the new Chaotic Might). A buff gained at a chance for some seconds ("10% chance to gain Chaotic Might for 10 seconds on
Kill") counts the share of the time it is up, from our estimates of kills and crits a second. Because the generator
converts damage whatever a line's condition, a conditional Unholy Might's conversion is written already scaled by how
often the buff is up. Ghastly Gaze of the Lich's riders need three Ghastly Eye jewels, which aren't planned, so they're
left out (its penetration had been read as always on). Each Withered debuff is 6% increased chaos damage taken,
up to 15, and each expires 2 seconds after it lands. So the debuffs held are hits a second x chance x 2: a minion army
hitting about 10 times a second (our estimate, from a player's report) holds 5 from Unholy Might, counted as 30% more
chaos damage, and 12 from Severed in Sleep's 60% chance. Command of the Pit's "25% chance to gain Unholy Might on Hit
with Spells" reaches only minions that hit with spells. The buff is each minion's own (every new minion has to roll it),
so it holds 85% of the time, and not at all beside Unnatural Strength, whose minions always have it. Converting to
chaos costs the physical supports (Brutality deals no chaos), so the plan only takes Unholy Might where that pays.

**Scoring a build** (`public/buildgen.js`): an *offence index* (base rate x (1 + increased) x more multipliers x
crit or not, whichever is better x added damage x gem levels x speed x proxies (totems, mines, traps, Mirage Archers) x the enemy's resistances after
penetration and exposure x the share of hits that land), a *defence index* (effective HP, below) and a *clear
index* (area, projectiles, chains).
Rare gear is assumed (60% increased damage, 10% speed, for a crit build 100% increased crit and +40 multiplier),
so the first "increased" bonus isn't overvalued; the passive tree is planned for real (below).
**Ailments from hits** (`ailmentDamagePerSecond`, 2026-11-22): a hit planned on ignite, bleeding or poison scores its
hit plus the ailment it leaves. The ailment is a share of the plain hit (before crits): ignite 90% of the fire damage
per second for 4 seconds, bleeding 70% of the physical, poison 30% of the physical and chaos for 2 seconds (the game's
base rules; checked against Path of Building's constants, nothing read from it). Only the strongest ignite and bleed
deal damage, so they don't grow with hit rate; poisons stack with it. Lines about the ailment, damage over time
multiplier and faster ailments scale only that part, penetration only the hit, and Critical Strike Multiplier never
reaches the ailment: crits help it only through "from Critical Strikes" lines and Perfect Agony. **Perfect Agony**
uses the crit multiplier as the ailments' damage over time multiplier, crits deal no extra hit damage, and only crits
inflict ailments: stacking poisons scale with crit chance, a single ignite or bleed is up while a crit lands within its
duration, and a plan that doesn't crit leaves none (nor the "against bleeding enemies" lines that need one). **Crimson
Dance** counts 60% of the bleeds the hit rate could keep up, never more than 8, each at the keystone's 50% less and
without Aggravated bleeding: few setups keep the stacks through a fight, so this is our cautious estimate. Bleeding's
bonus against a moving enemy isn't counted (bosses mostly stand), and the chance to inflict the ailment and
"increased duration" lines aren't read yet: a planned ailment is taken to land on every hit.
**Proxies: totems, mines, traps and clones** (2026-12-01, `proxiesOf` in `public/buildgen.js`; the figures are
poewiki's Totem, Mine, Trap and Mirage Archer Support pages, read through its API). A proxy uses the build's skill with the build's
stats, so each one deals the skill's damage. *Totems:* one by default, plus every "+N to maximum number of Summoned
Totems" (Multiple Totems +2, a ballista skill +3, Pursuit of Faith +1, Runebinder -1); Multiple Totems' "Summon two
Totems instead of one" only halves the placements (it was counted as a fourth totem), and Cadigan's Authority caps a
skill at 2. "Per Summoned Totem" and "Each Totem applies" lines count the totems. *Mines:* a throw takes 0.3 seconds,
10% longer per additional mine thrown at once; only mine throwing speed changes it (throwing isn't casting or
attacking, so cast and attack speed don't). Each mine of a throw deals the skill's damage (Minefield: 4 more mines at
46% less throwing speed, 1.93 times the damage), up to 15 mines out. For damage, a throw counts as one use at the
skill's own rate times the throwing speed: the offence index's speeds run below a real character's, and measured
against them the game's fast throw made Locus Mine attacks score 6.6 to 11.7 times their best plan without mines. A
detonation sequence holds the mines of 2 seconds of throwing (our estimate, up to the limit), and the lines counted
per mine (Mine Mastery, High-Impact Mine's double damage, Icicle Mine's crit, Stormblast Mine's damage taken) count
the mines near the enemy as each one detonates, (n + 1) / 2, up to their own maximum; Blastchain Mine's prior mines
count (n - 1) / 2. Damaging mine skills are main skills now (their mine aura kept them out), and "Trap and Mine"
lines reach either kind (read as both, Trap and Mine Damage Support's 49% more reached neither). A minion skill thrown
as a mine only summons from it. *Traps:* a throw takes 0.6 seconds and, as with mines, only trap throwing speed
changes it, on the cast's scale. Each trap of a throw deals the skill's damage (Multiple Traps: 2 more traps at 52%
less damage, 1.44 times; Cluster Traps 1.35), up to 15 traps out plus the "additional Traps" lines. A skill with a
cooldown (Seismic, Lightning Spire, Flamethrower, Bear and Siphoning Trap; the cooldowns and stored uses come from
poewiki's skill levels) spends one use per trap and regains one each cooldown, so its traps a second stop at its
cooldown's rate, sped up by cooldown recovery (Advanced Traps' 107% throws 2.07 times as many). That rate is
measured against the skill's own bare rate, not the throw's: every skill deals one use's damage in the engine, while
a cooldown trap deals its damage in waves over its duration, so an 8 second cooldown against a 0.6 second throw would
have made it 13 times worse than its play. Past the cooldown, extra traps and throwing speed add nothing (Multiple
Traps on Seismic Trap leaves only its 52% less damage). A skill's own damage over time (Fire Trap's burning ground)
doesn't stack from trap to trap, so its traps' number doesn't count, as its rate doesn't. The skill is paid for on
each throw. Stored uses ("+1 Cooldown Use") are read but only make a burst, which a boss fight's steady rate doesn't
use, and trap duration and triggering delay aren't modelled. *Clones:* Mirage Archer is a clone that uses the skill with 31% less damage and 60%
less attack speed (1.28 times the damage; it was 25% more, our estimate); Occupying Force's two more archers (read as
two minions until now) count at half each, since they can't be summoned near each other (our estimate). Mirror and
Blink Arrow's clone versions are main skills, planned like the minion skills whose minions aren't counted; their
clones' bow damage and their cooldown aren't modelled. Not modelled: General's Cry's Mirage Warriors (corpses and
power), totem duration modifiers, and mines'
detonation delay. `node scripts/proxy_probe.mjs` scores fixed builds with and without each proxy piece next to the
game's figure, in seconds.

**Warcries and exerted attacks** (2026-12-02, `exertOf` in `public/buildgen.js`). A warcry exerts the next few
melee attacks (its gem: "Exerts the next 6 Melee Slam Attacks you perform"; Seismic Cry exerts slams, Ancestral Cry
strikes), and its own lines hold for those attacks: Intimidating Cry's double damage, Seismic Cry's 50% more area.
`scripts/build_mechanics.py` keeps each warcry's count, the attacks it exerts and those lines apart (`exert`). The
generator plans warcries the way warcry builds run them, on Autoexertion: up to five beside the other buffs, one
socket each and one for Autoexertion, 20% of mana each (3.28 patch notes), used as soon as their cooldown ends, 19%
faster with Autoexertion at level 20, and without their buffs ("Supported Warcries do not grant Buffs or Charges").
Each warcry exerts its count, doubled by Berserker's War Bringer ("Warcries Exert twice as many Attacks"), out of
the attacks the build makes in its cooldown, at most all of them; the attack rate is the offence's own, from one
speed probe, since exerts change damage and never speed. Warcries are taken as independent, so an attack is exerted
by at least one at 1 minus the product of the shares left, and by their sum on average. Lines read against those
shares: a warcry's own lines at its share, "Exerted Attacks ..." and "if Exerted" (Overexertion, Cry Wolf, Uul-Netol's
Kiss) at the exerted share, "for each Warcry Exerting them" (Overexertion, Echoes of Creation) once per exerting
warcry, and "if you've used a Warcry Recently" at the share of the time one was used in the past four seconds. A
build without warcries keeps the player's figures for that last condition (a melee Juggernaut 75% of a pinnacle
fight, a Berserker all of it, others half). Not modelled yet: warcry buffs cast by hand (power, buff effect), the
triggered skills (Infernal Cry's Combust, Battlemage's Cry's spell), Ancestral Cry's extra targets and Rallying
Cry's allies. Echoes of Creation's cost, 17.5% of life (the middle of 15-20%) taken on each attack for each warcry
exerting it, comes out of the recovery at the build's attack rate; it is physical damage but not a hit, so armour
doesn't reduce it (our understanding, not checked against a source), and the defences are worked out again once the
offence's attack rate is known. **The warcry package** (`withWarcryPackage`): one warcry at a
time, the greedy steps stop at one or two, since a second adds little until Overexertion and Echoes of Creation
count it, and those add little beside one. So the composer also tries packages whole and keeps one only when it
scores higher: every warcry that exerts the skill (weak ones dropped after), with and without Echoes; and the
player's package, four warcries (Battlemage's Cry triggering the curse, Intimidating, Seismic and Infernal Cry)
whose six-link's last socket is the curse (counted at full effect, as it is cast again on the exerted hits),
Enlighten at level 3 (92% reservation multiplier, poewiki's level table) or nothing, then Overexertion and Echoes of
Creation each when they score higher. Before Echoes' cost was counted an Earthshatter Juggernaut took the player's
package with both (every attack exerted, by 3.3 warcries on average); with it, Echoes at 1.6 exerting warcries and
1.8 attacks a second takes about 2,200 life a second, its recovery falls from 2,046 to 611 a second and its defence
index from 37.5 to 15.6, so the Juggernaut keeps Seismic and Intimidating Cry without it. A buff gem's own cooldown recovery line
(Blood and Sand's 50%, Temporal Rift's 38%) read as every skill's, so it sped up the warcries and trap throwing; it
now counts for that skill only (`buffNamesOf`, 2026-12-02): a Sunder Slayer's Intimidating Cry exerted 77% of its
attacks with them, 17% without. The quick calibration with the package and Echoes' cost (before that fix) gave 50 of
138 (36%), the full run 52 (see "Calibration" in [build-calibration.md](build-calibration.md)): 567 of 3,853 kept builds take a warcry (377 one, 184 two, 6 three
or more), 20 Overexertion, 7 Echoes of Creation (best a Tectonic Slam of Cataclysm Juggernaut, 247), and 27 link
Autoexertion to a curse (14) or Enlighten (13). The first runs before the package: a Boneshatter Juggernaut takes Intimidating
Cry (22% of its attacks exerted); an Earthshatter Berserker takes Seismic and Intimidating Cry (69% exerted by at
least one).

**Minions** (2026-11-22): **Offerings** (Flesh, Spirit, Bone) are buffs a minion build can run. Their lines count at
75% (`OFFERING_UPTIME`, our estimate: each recast needs a corpse and a cast), and the first Offering also takes a
socket for a gem that makes corpses (Desecrate or Unearth), which bosses don't leave. Bone Offering's block helps only
the minions, whose survival isn't scored, so it is never chosen. Necromancer's "Your Offerings also affect you" isn't
counted. **Raise Spectre**'s minion types in the game files are those of every monster it can raise, so a spectre is
planned as one kind: the first support that only attackers or only casters take decides, and the other kind's
supports and lines no longer reach it. Totem, trap, mine, channelling and warcry spectres are left out (few of them).
The spectre's own damage stays its bare skill, as for every skill (scaling is measured against it), so which monster
you raise is up to you. Minion **cast speed** now reaches minions that cast (Skeleton Mages, spell spectres) and attack
speed those that attack. **"Deal no ... Damage"** (Brutality, Void Manipulation, Starforge and others) loses the damage
of those types, converted or gained as extra included: before, Brutality beside Added Fire counted both.
**Spectres** (2026-11-29). *How many:* `minionCountOf` counts Raise Spectre's spectres: the gem's maximum at its
level (poedb's table: 1, 2 from gem level 13, 3 from 25; `SPECTRES_BY_GEM_LEVEL`), planned at level 20 plus the
"+N to Level" lines that reach it (a roll's middle, so +(1-2) is 1.5 and 24.5 levels count half a third spectre),
plus the "+N to maximum number of Raised Spectres" lines (Wraithlord's "per Socketed Ghastly Eye Jewel" once per
abyssal socket of its own, since any Ghastly Eye counts), times Congregation's "more maximum number of Minions"
(38% at level 3, the most an Exceptional gem reaches), rounded down as the game rounds a minion limit. A fixed cap
("Maximum number of Raised Spectres is 1") wins. The offence index grows with the spectres that deal the damage (two
for the bare skill), and "per Raised Spectre" lines (Umbral Army's 10% increased defences) and "per Minion" lines
(Bonemeld's 3-4% increased defences and -2% resistances; "all Resistances" named no element and reached nothing,
which also left Crown of the Tyrant's and Fenumus' Shroud's -10% to enemies' resistances unused, and is now the
elemental ones and chaos) count them; a line about another kind ("per Raised Zombie")
counts 0, as minions beside the main skill aren't planned. Other minion skills aren't counted yet: Congregation is
still that much more damage for them, and Raise Spectre of Transience (temporary spectres, its maximum between levels
1 and 20 isn't given) isn't counted. Wraithlord ("You cannot have Non-Spectre Minions") is offered to spectre builds
only. *Which monster:* `scripts/spectre_monsters.py` names a few, from poedb's monster pages (allowed as a source
like poewiki, 2026-11-29). The Wretched Defiler is a main spectre: a spell spectre whose damage is lightning (its
spiral of 9 lightning projectiles), and so is the Azmeri Hydra (an itemised corpse, not the Shaper's guardian): an
attack spectre whose bow skills convert half their physical damage to cold. Each is planned beside the generic spectre (`planSkill` tries each, `planGroupOf` keeps
the best of each to the ascendancies) and stored with the build (`spectreMonster`). Support spectres are buffs that
take a spectre slot instead of a socket (`mainMinionsOf`): the Perfect Spirit of Fortune (its Wrath's 18% more spell
lightning damage, and Lucky lightning, 13% more on a roll spread like the Defiler's, our arithmetic), never beside
your own Wrath (one aura of a name); and the Judgemental Spirit (its aura's added fire and chaos, written as about
10% more damage, our estimate, since flat damage isn't added to a minion's hit). *Abyss jewels:* each abyssal socket
of a worn unique gets a planned eye jewel (`withAbyssJewels`): the Ghastly Eye for minion builds, Hypnotic for
casters, Murderous for melee, Searching for ranged attacks, with up to four mods (two prefixes, two suffixes) picked
one at a time for what they add, from poewiki's abyss jewel mods (`mod_spawn_weights`: the base's own tag plus
"default"), one tier below the best. Darkness Enthroned's "increased Effect of Socketed Abyss Jewels" scales the jewel
in its own socket. Flat minion damage lines ("Minions deal 1 to 77 additional Lightning Damage") aren't read, like
every flat minion damage line. The design is stored by its mods' text (`abyssJewel`). On the committed data, before
any calibration, Raise Spectre Necromancer plans the Defiler with Wraithlord, Bonemeld and Congregation: 9 spectres.

**Ruthless** (2026-11-29): GGG's export has Ruthless's tree (`ruthless.json`), whose ascendancies are weaker (the
Necromancer's Mindless Aggression is 10% more minion life and 8% more damage, 20% and 10% outside; Commander of
Darkness has no 30% damage). `scripts/build_mechanics.py` reads its ascendancies, bloodlines, keystones and notables
into `public/data/builds/ruthless-poe1.json` and its tree into `tree-poe1-ruthless.json`; `ruthlessMechanics` puts them
over the main game's mechanics (gems, uniques and flasks are the same) and `node scripts/generate_builds.mjs
--ruthless` writes `generated-poe1-ruthless.json`. Lines only Ruthless has are statements in
`scripts/mechanics_statements.py` ("Ruthless's own ascendancy lines"). Not modelled: Ruthless's scarcer sockets,
currency and gem changes. There are no Ruthless player counts in the meta files yet, so a Ruthless run's bands and
calibration compare with the main league's players.

**Accuracy** (`accuracyOf`, `hitChanceOf`): an attack lands with chance 1.25 x accuracy / (accuracy + 937.5),
from 5% to 100%. The 937.5 is a quarter of 3,750, the player's report that 3,500 to 4,000 accuracy usually hits
an endgame boss every time. Accuracy is 2 a level (level 92), 2 per Dexterity, the gear's (600 assumed, or the
solved gear's lines and 300 from the weapon) and the pieces' lines. Spells, minions and unevadable hits (Resolute
Technique) always land, and the bare skill that scaling is measured against does too, so a miss costs an attack
as it would beside a spell. That makes crit or not a whole-build choice with accuracy in it: Resolute Technique
gives up crits for every hit landing, Precise Technique's 40% more holds when accuracy is above life, and an
Inquisitor's crit penetration still argues for crit.
Damage can't be compared between a minion, a spell and an attack, so offence is measured as how far the pieces scale
the bare skill. Score = scaling^0.5 x defence^0.5 x clear^0.15 (damage times effective health, as players weigh a
build), times 0.88 when the skill needs an attribute the class doesn't start near. These are indexes for comparing
builds, not DPS.

**Effective HP** (`defenceOf`): the build's pool over the share of a reference hit it takes, divided by the same
for a character with nothing defensive but gear (so 1 is "gear only"). All the numbers are our estimates:
- the hit: 10,000 damage from a pinnacle boss, half physical, 40% elemental, 10% chaos, half of the hits attacks;
  monster accuracy 2,000. poe.ninja's sampled top characters survive a median largest hit of about 13,000 (10%
  under 5,900), so this is a hit a ready build must take;
- the pool: 1,142 life at level 92 (38 + 12 a level) and the attributes' own bonuses, plus rare gear, tried four ways and the best kept: life bases (+700 life and
  3,000 armour, evasion or half of each) or energy shield bases (1,600 ES before increases). The build's own life,
  ES, armour and evasion lines scale these. The attributes give what they give in the game: each 2 Strength 1 life
  and each 5 Strength 1% increased melee physical damage, each 5 Dexterity 1% increased evasion rating (and 2
  accuracy for each point), each 5 Intelligence 1% increased energy shield (and 1 mana for each 2). Before 2026-12-03
  every build had about 200 Strength's life in its 1,250 and nothing else from its attributes; the defence index's
  reference character keeps that Strength (216), so the index keeps its scale. The life, evasion and energy shield
  count through the same "per attribute" reading as unique lines do, so an attribute commitment's assumed extra (see
  "stacking") counts for them: a Strength stacker gets its life;
- mitigation: armour as the game computes it (armour / (armour + 5 x the physical part), up to 90% with physical
  damage reduction); elemental resistances taken as capped at 75% plus maximum resistance lines (up to 90%), then
  elemental damage reduction; lines that make your own resistance less or reduced (Tempered by War's "50% less Cold
  Resistance", the Cowls', Enmity's Embrace) multiply it, and gear isn't taken to overcap it to make up; chaos
  resistance 20% from gear plus its lines; damage taken lines by type; "taken as" lines without a condition move
  their share of the hit to the other type (Tempered by War's cold and lightning taken as fire, Lightning Coil,
  Divine Flesh; until 2026-12-03 they were only shown on the card); The Ivory Tower's energy shield per 100 reserved
  life, added before increases;
  endurance charges (3 plus added maximum, 4% physical reduction each) when the build has a way to gain them;
- avoidance at its expected value: the game's evasion formula against attacks, block (a shield's own 25% included,
  up to 75% plus maximum block), spell block, suppression (half the damage of a suppressed spell, more with prevent);
- recovery within a second: regeneration, leech (each 1% leeched recovers about 4% of life a second while hitting,
  up to the 20% cap; not for minion or damage-over-time builds), life on hit at three hits a second, the life flask
  (the data's best, Divine Life Flask: what it gives in the second after a hit, its life over its duration, raised by
  "increased Life Recovery from Flasks" and its crafted prefix, see "Flask crafting" in [build-gear.md](build-gear.md); not with Chaos Inoculation or
  Vaal Pact), energy shield recharge (33.3% of energy shield a second, the game's
  rate, for the share of a fight you go unhit long enough for it to start: 15% at the base delay, more with a faster
  start, up to half; always when recharge can't be interrupted; to life with "recharge applies to life"), and recoup.
  Recoup gives a hit's damage back evenly over 4 seconds, so it counts as recovery, not as less damage taken: a
  quarter of the reference hit's damage after mitigation (the 1-second window's share of 4 seconds), and only in
  full when the build's largest survivable hit is at least two reference hits ((that share) squared below it). Life
  and energy shield gained on block or hit land at once and count in full, so they count for more than the same
  recoup. Recoup counted as up to 50% less damage taken before (2026-12-03), which doubled effective HP with Stasis
  Prison's 90% and put it in 7% of kept builds, and in many more builds from the tree's and rare gear's recoup lines; now 90% recoup adds about 9% to a sturdy build and nothing to a frail
  one, against 22% for 5% of life gained on block at 50% block;
- utility flasks (wiki `flasks` and `item_buffs` tables): up to four, fewer when unique flasks take slots, picked
  like any piece. Each one's buff counts at its uptime: duration x charges gained a second / charges per use, at most
  always, with 2 charges a second assumed in a fight (our estimate) plus "Flasks gain N Charges every M seconds"
  lines; increased flask duration, flask charges gained and flask effect lines raise it, and so does the flask's own
  crafted prefix and suffix (see "Flask crafting" in [build-gear.md](build-gear.md)). Minions don't drink them;
- keystones: Chaos Inoculation (life 1, chaos immune), Blood Magic (no mana; buffs reserve life, so the reserved
  share of life isn't there to take hits), Eldritch Battery and "bypasses Energy Shield" (ES isn't pool), Iron
  Reflexes, Mind over Matter (40% of damage from mana: up to two thirds of life more pool, if the unreserved mana is
  there), Vaal Pact (no regeneration), no helmet (gear pools 15% lower).
- mana and reservation: maximum mana is 34 + 6 a level at level 92, 1 per 2 intelligence, the pieces' and solved
  gear's mana lines (150 more with the fixed gear figures). Each aura, herald or reserved buff reserves its level 20
  share times 100 / (100 + reservation efficiency): the pieces' efficiency lines (a herald-only line counts for
  heralds; lines under a condition don't count) plus 10% assumed for what isn't planned (an Enlighten, cluster
  jewels, implicits; rare gear can't roll it). Mana can be reserved up to all of it: what is left has to pay for
  the main skill (the mana upkeep, below), and the score decides how much that is worth. Unreserved mana feeds Mind over Matter and Archmage (its 35% more is read at 1,000 unreserved mana and
  scales with the build's own, up to 8 times). Transfiguration of Mind (Divine Guidance) adds 30% of increased
  maximum mana as increased damage, Transfiguration of Body the same of increased life to attacks (GGG's tree text).
  Mana and life are two pools: Petrified Blood always reserves life (its gem protects the lower half of life), and
  with Blood Magic everything does; life holds at most 90%. Petrified Blood keeps life at low life (50%; "on low
  life" lines then always hold), and its lower half loses 40% less to a hit at once, 81% of that over 4 seconds, a
  quarter within the one-second window (level 20 gem text). **Eternal Blessing** is offered as its own buff for
  each aura it supports: the aura reserves nothing and has 19% more aura effect, it takes two sockets and the
  support's strength, only one can be on, and while it is, buffs reserving mana are disabled, so only life-reserving
  ones join it (Blood Magic, Petrified Blood). The buffs are chosen twice, with and without a Blessing aura, since it
  is often the best single buff but can lose to a set of reserved auras. **Flat reservations** (2026-11-14): Clarity,
  Vitality and Precision reserve an amount, not a share (poewiki's `mana_reservation_flat` at level 20: 279, 233
  and 186), taken from the build's own pool after efficiency; they weren't offered before. **Arrogance** is offered
  as its own buff for each aura it supports, like Eternal Blessing: the aura reserves life instead of mana at the
  support's 201% multiplier, with 19% more aura effect, in two sockets. The usual use, a player's report: an
  Eternal Blessing aura plus Precision on Arrogance (about 340 life after the assumed efficiency), whose accuracy
  an attack build tops up to a full hit chance with an accuracy line or a tree cluster. Life reserved by
  Arrogance doesn't put the build on low life (a low-life setup isn't modelled). Eldritch Battery's reservation
  from energy shield isn't modelled.
- **mana upkeep** (2026-11-13): each use of the main skill costs its gem's level-20 cost (poewiki's skill levels)
  times each linked support's cost multiplier (Elemental Focus 130%, Lifetap 300%), plus Archmage's 5% of unreserved
  mana before the multipliers, more or less by cost lines (Inspiration 34% less) and divided by 1 + cost efficiency.
  Uses per second: attacks at the weapon's rate, casts at 1 / cast time, both times the build's speed; totems as they
  are placed again (the totems out over their 8 seconds, half as many placements with Multiple Totems), mines per
  throw (see "Proxies"), brands 0.5 (recasts, our estimate), minion skills none. A mine build's placed mines also
  hold back their reservation (one use's cost each, a full detonation sequence of them) from the unreserved mana. Mana comes back from regeneration
  (1.75% of maximum mana a second, plus "% of mana per second" lines, times increased regeneration, plus flat), mana
  leech while hitting (each 1% recovers 4% of the pool a second, up to the 20% cap; a line's damage type and
  attack/spell scope must reach the skill), mana on hit (once per use) and on kill (half a kill a second). Without
  solved gear 80% increased regeneration stands in for an amulet's and rings' rolls, without a planned tree 60% for
  its nodes. Over a 20-second fight the unreserved mana carries the first uses and what comes back the rest; the
  share of the fight the skill keeps going scales its damage, and a build that can't pay for one use from what isn't
  reserved gets 1% of it. Skills paid with life (Lifetap, Transfusion, Blood Magic) spend at most a quarter of life
  before regeneration, life leech and life on hit must keep up (not the life flask or recharge). So cost efficiency,
  less cost, regeneration, leech of the right type and paying with life are worth exactly the casting they keep, and
  the auras fill what the skill doesn't need. Up to 6 buffs (was 4); the buffs are chosen again on the finished build
  and after the tree is planned, and a set chosen as if the skill cost nothing is tried with a tree planned for it,
  which then buys the regeneration and efficiency that pay for it. Clarity, mana flasks, Eldritch Battery paying
  costs from energy shield and "Attack Skills Cost Life instead of 10% of Mana Cost" aren't modelled.
- **stacking**: a plan can commit to one stat from the start, the way players build a mana-stacking Archmage, an
  evasion Dreamfeather build or a Strength stacker: mana (Archmage, Transfiguration of Mind), life (Righteous Fire,
  Transfiguration of Body for attacks), energy shield, armour or evasion (pieces that read them as damage), or
  Strength, Dexterity or Intelligence (lines that turn so much of the attribute into damage or speed: Replica
  Alberon's Warpath, Doon Cuebiyari, Hand of Wisdom and Action, Fractal Thoughts; defensive lines per attribute such
  as Magebane's don't offer it). A stat is offered when any of the skill's possible pieces scale with it; the
  committed plan picks its supports, uniques, keystones, notables and tree with the stat taken to be STACKING_EXTRA
  higher (3,000 mana or life, 5,000 energy shield, 30,000 armour or evasion, 1,000 of an attribute: what a committed
  tree and gear add, our estimates), then the gear is solved and the real figures decide. An attribute's extra counts
  only for the lines per so much of it (counted for accuracy too, about 100 attack skills committed to Dexterity just
  to drop Additional Accuracy). Before its supports, the committed plan wears the unique that makes the stat worth
  most (its score with the extra over its score without), kept like a required unique; only one that makes the stat
  worth 1% more and raises the score qualifies (picked by score alone, Crown of the Inward Eye rode along in 138 mana
  plans though it reads increases to mana, not mana). It is planned only when it gains 10% or more at that extra over
  the plain plan and 10% or more from the extra itself, and kept for an ascendancy only when it scores best there.
  Before 2026-12-03 only the supports were chosen for the stat, so payoffs that are uniques never qualified. Cards
  show it as "Stacks", with the reserved shares.
Elemental resistance lines add nothing (gear caps them), and overkill leech, mana leech and mana recoup are not
life recovery (fixed in the vocabulary: Slayer's Endless Hunger had read as 20% of all damage leeched, Timeclasp's
mana recoup as life recoup). Flask mods (the prefix and suffix on a magic flask) are crafted on the finished build (see
"Flask crafting"). The page's "Why" shows the build's effective HP.

**What a ready build looks like** (poe.ninja, the archetypes detailed in Allflame and Mirage, medians over each
one's top characters, nearly all level 100), and what the generator takes from it:

| | 10th percentile | median | 90th percentile |
|---|---|---|---|
| life (life builds) | 3,000 | 4,000 | 7,000-8,000 |
| energy shield (ES and CI builds) | 4,000-7,000 | 9,000 | 16,000-17,000 |
| effective HP (poe.ninja's figure) | 27,000-30,000 | 106,000-127,000 | 226,000-283,000 |
| DPS (poe.ninja's figure, non-minion) | 76,000-220,000 | 3.1-5.3 million | 27-33 million |

- **Life floor.** The lowest life medians among life archetypes are 2,300 to 3,000. A build under 3,000 life (or
  under 5,000 energy shield when it is built on ES) has its effective HP cut by the square of how far short it falls;
  life and ES aren't added for this, since a hybrid of the two is neither. Players' own rule of thumb for pinnacle
  bosses is the same 3,000 life.
- **Spell suppression is capped or skipped.** Of 50 Allflame archetypes with sampled defences, 28 run under 10% and
  13 at 90% or more; nine sit between. Suppression counts at its chance squared: 100% is worth all of it, 50% a
  quarter.
- **Conditional defences.** A defensive line under a condition (a guard skill, "if you haven't been hit recently",
  "while stationary") counts at its uptime and then at half again; players rarely prefer an inconsistent defence over
  a weaker steady one. Conditions that hold for a whole boss fight (per charge, against rare or unique enemies,
  nearby enemies, recently used a skill, fortified, enemy cursed, during a flask) aren't discounted.
- **Attack DPS** is estimated on the sheet (before enemy resistances, as poe.ninja shows it): the endgame weapon
  base with the most physical DPS for the build's weapon type (wiki `weapons` table: Legion Sword, Royal Axe, Gavel,
  Imperial Claw, Sai, Imperial Staff, Citadel Bow, Kinetic Wand), with our estimate of a good rare's local modifiers
  (170% increased physical damage, flat physical about 32 one-handed or 48 on a staff or bow, 20% attack speed, 20%
  quality) and about 30 flat attack damage from other gear, times the skill's effectiveness and attack speed
  multiplier and the offence index's own increases, more multipliers, crit, gem levels, speed and totems. It is shown
  in "Why" and stored as `dps`, but not scored: against poe.ninja's DPS for the same archetypes (Allflame's 14 most
  played hit attack builds) it is about a fourteenth (median ratio 0.07, from 0.01 to 3.8); jewels and cluster jewels
  barely moved it (Cyclone of Tumult Slayer 1.29 to 1.34 million), since they take tree points that went to similar
  nodes and the planner spends them on the score, not on DPS alone. poe.ninja's medians are
  each archetype's top 100 characters by level, far better geared than a good rare, and the estimate leaves out
  jewels, cluster jewels, unique weapons and the multipliers the vocabulary doesn't read; where it comes out
  higher, poe.ninja's figure is a trigger set-up's main skill, not its damage. A floor like players' "1 million DPS
  for pinnacle bosses" would need the estimate to be right within a factor of two first. Spells, minions and damage
  over time get no figure yet.

**Composing** (`planSkill`, `composeForAscendancy`): per skill, for each weapon it could use, five supports are
added greedily (each the one that raises the score most), and shortlists of the uniques and keystones that help it
are made; the best two weapons go on. Then for each of the 21 ascendancies: up to four notables (two for the
Ascendant and Reliquarian, whose borrowed notables are weaker), auras and heralds within the mana the skill doesn't
need after efficiency (see mana and reservation and mana upkeep above) and one curse, up to four uniques from the shortlists, then the supports
again with the rest in place. The supports are also tried first, with the reserved buffs out and chosen again after,
so a support that wants unreserved mana (Archmage) isn't shut out by auras picked before it; the better build is
kept. A class tree, planned before the buffs, takes them to reserve 60% (our estimate), so Blood Magic doesn't look
like free life. An aura's lines reach your minions too; a herald's buff is yours alone. A curse counts at 90% of
its value, our estimate for the time a cast curse isn't up (bosses take curses at full effect since 3.20). Curses that are damage skills
of their own (Bane, Hexblast) aren't picked as a curse. Hands and slots are respected (no two-handed weapon with a shield, two
rings, one helmet). A piece that adds under 1.5% isn't kept. `scripts/generate_builds.mjs` runs this for 355 main
skills x 21 ascendancies and keeps each skill's five best ascendancies plus every pairing people play.

**Two scores: power and value.** The *power score* is the original plan: every piece chosen for what it adds,
prices never seen. Fit, ranking and calibration use it. The *value score* comes from a second plan of the same skill
and ascendancy, whose pieces are chosen with prices: the score divided by, per unique, 1 + 0.04 x ln(1 + its price in
Divines). That is our estimate of what players pay for power: a 1-Divine unique has to add about 3%, a 10-Divine one
about 10%, a 100-Divine one about 20%. A unique poe.ninja doesn't list counts as 20 Divines, since hardly anyone sells
it. Each kept build stores its value plan beside it (`value`: its own pieces and tree, its power as `score`, its
`value` and the uniques' `cost`); when it picks the same pieces, the power plan's tree serves both. The page has a
Power plan / Value plan switch; the value plan's cards say how much of the power plan's power they keep.
Prices come from `scripts/fetch_unique_prices.py` -> `.cache/ninja/unique-prices-<league>.json`, a cache, not shipped:
poe.ninja's unique prices for the running league, priced like the Budget question (a unique listed several times is
its unlinked line with the most listings), refreshed once a day. Between leagues poe.ninja's economy can drop a league
its build data still lists (Allflame on 2026-11-11); the prices then come from Standard, and the output says so.
Without the file there is no value plan. poe.ninja's build counts never enter either score.

**The passive tree** (`public/buildtree.js`, data in `tree-poe1.json` from GGG's tree export): from the class's
start node, the planner repeatedly takes the target (a notable, a keystone, or a small node worth having) with the
best score gain per point, counting the small nodes on the path to it, until 110 points are spent (a level ~92
character with every quest point) or nothing left gains at least 0.04% a point. Every node's stat text is read by
the same vocabulary (94% of small-node lines, 86% of notables). Gains come from the generator's own scoring:
effects are grouped by everything but their number, each group's gain per point of value is measured, and measured
again every 10 points; keystones change rules, so each is scored exactly. Keystones therefore come only through the
tree, at their real distance from the class's start: Chaos Inoculation is cheap for a Witch, far for a Marauder.
While ascendancies are compared, one tree per class serves its three ascendancies; each kept build's tree is then
planned again with all its pieces in place (`finalizeTree`), which is also what the page does when a card's "Why"
is opened, so both agree. **Masteries** are targets too: a mastery costs one point once a notable of its cluster
is taken, so the planner weighs the path to the nearest unlocking notable plus the mastery's best option (each
option once per tree, as the game allows), and scores options exactly like keystones, skipping those that can't
change the score. Before a step is taken, its real gain is measured once; if it's far below the estimate, the
estimates are stale and are all measured again (lazy greedy). A keystone changes how everything after it is worth
(Elemental Overload turns a crit build into a non-crit one), so for the trees it keeps the generator also plans
once without each keystone the tree took and keeps the better tree. **Jewels** are planned with the tree. Every socket the planner can reach is a
target worth what goes in it, scored exactly: the build's rare jewel (the three jewel modifiers from the wiki's
`mods` table, domain 10, that raise this build's score most, at most two prefixes and two suffixes, at their middle
roll: our estimate of a good rare jewel), or, in one of the six outer sockets, a large cluster jewel (8 passives). A large cluster's
types, small passives and which notables each type can roll come from GGG's game files (`PassiveTreeExpansionSkills`
and the spawn weights of the `AfflictionNotable` mods; the notables' stat text from the wiki's `passive_skills`); one
gives its small passive on three small passives and its type's three best notables for the build, for 8 points inside
it (our estimates), and a build runs at most two. The card lists each socket's jewel; a jewel can't hold two modifiers that change the same stat.

**The tree view** (`public/buildtreeview.js`): opening a card's "Why these pieces" draws the whole passive tree as
SVG with the build's nodes, links, chosen masteries and jewel sockets lit (rare jewels green, large clusters purple),
like poe.ninja's or a tree planner's view. Positions come from GGG's tree export: `scripts/build_sources.py` works
each node out from its group's centre, its orbit's radius and its slot (orbits of 16 and 40 slots use the game's
uneven angles), and links between nodes on the same orbit of a group are drawn as arcs. Drag to move, wheel or the
buttons to zoom, "Fit build" and "Whole tree" to reset; hovering a node shows its name and GGG's own wording of it (the tree export's stat lines), a socket its
jewel and a mastery the chosen option. The zoom of each card is kept while the page redraws. Ascendancy nodes aren't
drawn (the card lists them). A socketed large cluster is drawn as the game lays out an 8-passive one with 3 notables:
12 places 30 degrees apart round a ring beside its socket (GGG's export places the ring through the socket's proxy
node, the entrance), the two inner jewel sockets at places 4 and 8, the notables at 6, 10 and 2 and the small passives
at 0, 7 and 5, all allocated and linked round the ring (Path of Building's cluster tables give the same places; a
check). Hovering one names the notable or reads the small passive. Drawing it showed the planner had counted four
small passives where the game has three; it counts three now. Medium and small cluster jewels
inside a large one aren't planned, nor abyss jewels in the tree's sockets; those in the abyssal sockets of uniques
are (see "Spectres" below).

**Timeless jewels, keystone first.** A timeless jewel in a socket conquers the passives in its radius; a keystone
there becomes one of its conquerors' keystones (Lethal Pride's Strength of Blood, Glorious Vanity's Divine Flesh,
Militant Faith's Inner Conviction...). The planner models that keystone and nothing else yet:
- Data, all public: the conqueror keystones and their stat text from the wiki's `passive_skills` table (read by our
  own vocabulary, like every keystone), the jewel each family comes in from its "Passives in radius are Conquered by
  the ..." line in the wiki's `items` table, and the radius from GGG's game files (`PassiveJewelRadii`: Large is
  1,500 game units). GGG's tree export is drawn at 1.2 times those units since 3.16, so the Large radius is 1,800 on
  the tree (Path of Building's radius tables, 960 / 1,440 / 1,800 for 800 / 1,200 / 1,500, agree; a check, not the
  source). 19 of the 21 main-tree sockets reach a keystone. Keystones the tree has anyway (the wiki also files
  Glancing Blows and three others under a family) and the four Abyss ones, whose jewels aren't "Historic" uniques,
  are left out: 17 keystones over six jewels.
- Planning: the build's three best conqueror keystones are offered at any socket with a keystone in its radius. The
  cost is the path to the socket and to that keystone, which must be allocated and whose own effect is replaced, so
  it isn't counted. A rare jewel already socketed can be swapped for a timeless one (the planner fills sockets
  early), and a keystone the tree already holds can be conquered; both are scored exactly. One per tree: timeless
  jewels are "Historic", limited to one. The card's jewel line names the keystone it conquers, and the tree's
  keystone list shows the conqueror's keystone in its place.
- What the jewel does to the other passives in its radius came later (see "Timeless jewels' radius" below). Its
  price in the value plan isn't modelled. A Fireball Elementalist takes Militant Faith for Inner Conviction; a
  Boneshatter Juggernaut doesn't, since the only sockets near its keystones cost more points than the keystone is
  worth to it.

**Radius jewels** (`scripts/radius_jewels.py`, `public/buildradius.js`, 2026-11-26). A unique jewel that works on the
passives in its radius is placed with the tree, not worn: what it is worth depends on its socket. Timeless jewels
reuse this (see "Timeless jewels' radius" below).
- Data, all public: each jewel's radius and limit from the wiki's `jewels` table, and the sizes from the game files
  (`PassiveJewelRadii`: Small 800, Medium 1,200, Large 1,500 game units, 960 / 1,440 / 1,800 on the tree; each size's
  ring for Thread of Hope). The radius lines become rules, and those lines are no longer read as stats of their own
  (Might of the Meek's "50% increased Effect" was a stat nothing used). A rule's stat ("instead grant: Minions take
  20% increased Damage") is read by our vocabulary; a rule with a line it can't read fully is dropped, and a jewel
  with no rule left stays an ordinary unique (Combat Focus, Unending Hunger, Inspired Learning).
- The rules: transforms (Healthy Mind's increased Life to increased Mana at 200%, Energy From Within, Energised
  Armour, the six attribute jewels like Brute Force Solution, which move "+X to all Attributes"' share too), Lioneye's
  Fall (melee and melee weapon tags become bow), Might of the Meek (small passives at 150%, notables nothing),
  Unnatural Instinct (allocated small passives nothing, the unallocated ones' bonuses granted), Fevered Mind and the
  Covenants (notables give the jewel's line instead), The Light of Meaning (each passive also grants its line; one
  version per line), the Dreams and Nightmares (a passive with the element's resistance also grants the charge chance
  or block at a share of it), Tempered and Transcendent Flesh, Mind and Spirit (lines per 10 of the attribute on
  allocated or unallocated passives, and "-1 Strength per 1 Strength"), and the free-allocation jewels below. A rule
  changes small passives and notables; attributes are counted on the passives' own lines, before any rule.
- Free allocation: Intuitive Leap (Small radius), Thread of Hope (one version per ring) and Impossible Escape (one
  version per keystone, its Small radius round that keystone, from any socket) let the tree take the passives in
  their area without a path, a point each. Such a passive connects to nothing: the planner never paths on from it.
- Planning: a radius jewel at a socket is estimated from the measured gains, like any node (its own lines, what each
  allocated passive in its area gives with it less what it gives now, and what it adds from the area as a whole), and
  the step chosen is then scored exactly; a jewel whose exact gain falls far below its estimate is set aside until
  the next step. Once placed, every passive in its area is valued as the jewel makes it, so the tree grows towards
  what the jewel improves. A free-allocation jewel is worth the best passives of its area, taken in the same step. A
  rare jewel already socketed can give its socket to a radius jewel. One of each item, unless its limit allows two.
  The build's list is kept short: jewels whose rules change passives are always tried, jewels that only add stats
  when those stats help, and of Impossible Escape's and The Light of Meaning's versions the three best.
- The card names each radius jewel; the drawn tree shows its area (dashed for free allocation) and the passives taken
  without a path, unlinked.
- Not modelled: the jewels' prices in the value plan (as for timeless jewels), the jewels the vocabulary can't read
  (above), and minions' damage taken, which Fortress Covenant's notables add: it is read, but the defence index
  covers the character only. A jewel without a limit is planned once although the game allows more. Planning takes
  longer (8 Cyclone, Fireball, Spark... builds: 3.6 to 15 seconds each, 2.6 to 9.5 before; the full run 232 minutes,
  201 before).
- Effect on 8 sample builds' power score: Lightning Arrow Deadeye +32%, Cyclone Slayer +24%, Fireball Elementalist
  +22%, Boneshatter Juggernaut +17%, Summon Raging Spirit Necromancer and Toxic Rain Pathfinder +4%, Spark Inquisitor
  and Raise Spectre Necromancer -1% (the greedy plan's path changes). Fortress Covenant had been in 18 kept builds
  without its notables' drawback.
- A fix found on the way: swapping one rare jewel for a timeless jewel was scored without every rare jewel in the
  tree (they share one effects list), so timeless swaps looked worse than they were.
- Why Fortress Covenant sits in skills that aren't minion skills (the 133 of the 291 builds above): they are
  minion builds all the same. 109 link Living Lightning Support (Barrage, Kinetic Rain, the Rain of Arrows and Rage
  Vortex skills), whose minions do the build's damage, 17 are Dominating Blow (its Sentinels are minions) and 7
  Holy Strike (its animated weapons). The jewel's notable drawback costs them nothing because the planner puts it
  where its radius holds no allocated notable (a Barrage Inquisitor's has 7 small passives, a Kinetic Rain
  Necromancer's 3), so only its own lines count, all minion ones: 40% increased minion damage and minion block.

**Timeless jewels' radius** (`scripts/timeless_conquest.py`, `scripts/stat_descriptions.py`, the conquer rule in
`public/buildradius.js`, 2026-11-27). A timeless jewel conquers every small passive and notable in its Large radius,
not only a keystone. What each passive becomes depends on the jewel's seed; the planner has no seed, so it plans a
typical one.
- Data, all GGG's game files: each conqueror's rules (`AlternateTreeVersions`), its passives (`AlternatePassiveSkills`)
  and additions (`AlternatePassiveAdditions`) with their spawn weights and rolls, and their wording from the stat
  description files (`Metadata/StatDescriptions/*.csd`), read by our vocabulary like any line. `AlternateTreeVersions`'
  columns have no names in the schema, so its file is read whole; the order of the columns comes from the rows
  themselves (two flags, then the least and most additions for small attribute passives, other small passives and
  notables, then the notable replacement weight). The script refuses to run if a known row no longer reads as
  expected. No Path of Building data and no seed tables: those would be another program's results.
- The rules, per conqueror: Lethal Pride (Karui) and Brutal Restraint (Maraketh) keep every passive and add to it:
  +2 Strength or Dexterity on a "+10 to an attribute" passive, +4 on another small one, and a notable gains one of 27
  additions. Glorious Vanity (Vaal) replaces every passive. Elegant Hubris (Eternal) empties the small passives and
  replaces the notables. Militant Faith (Templar) replaces the attribute passives with Devotion, adds 5 Devotion to
  the other small passives, and replaces one notable in five. Heroic Tragedy (Kalguur) adds Ward to the small
  passives and replaces every notable.
- A typical seed: each passive gets every replacement or addition it can roll, weighted by spawn weight and taken
  at the middle of its roll, and a notable replaced one time in five keeps four fifths of each of its numbers. A
  line without a number counts only where it is certain (an emptied passive gives nothing). A seed chosen for a build
  is better than this. 95% of the lines are read; Devotion isn't in the vocabulary, so Militant Faith's
  Devotion and its notables' Devotion conditions count as nothing.
- A conquered passive belongs to its timeless jewel alone: no other jewel's rule changes it (The Light of Meaning's
  "also grant", Might of the Meek, the transforms), whichever was socketed first. Thread of Hope and the other
  free-allocation jewels still reach it, and Unnatural Instinct grants it as conquered. Attributes in radius
  (Transcendent Flesh and the threshold jewels) are still counted on the passives' own lines.
- Planning: the timeless jewel is a placement like a radius jewel. At a socket it is worth its keystone (if it
  conquers one) and what it does to the passives already allocated in its radius. The step chosen is scored exactly,
  and set aside when far below its estimate. Once it is placed, the passives round it are valued as conquered, so
  the tree grows towards what it improves. Each jewel can also go where no keystone is wanted, offered when its
  typical passives could help the build at all. Its radius may hold no allocated keystone but the one it conquers,
  and once it is placed the other keystones in it are left alone (they would become the same conqueror's keystone).
  A swap of a rare jewel for a timeless one is now found at each measuring, like the radius swap, not at every step.
- Effect on 5 sample builds' power score, against the same code without the conquest data: Fireball Elementalist
  +3.3% (Brutal Restraint's Dance with Death, guarded by the Garb of the Ephemeral guardian), Boneshatter Juggernaut
  +2.6% without one (the greedy plan's path changes), Cyclone Slayer unchanged, Lightning Arrow Deadeye -2.9% (it had taken Glorious Vanity over three notables
  whose loss wasn't counted), Barrage Inquisitor +1.4% (Glorious Vanity moves to a socket with only small passives in
  its radius).

**The review.** Each build is then looked up in poe.ninja's per-ascendancy skill counts (every count down to one
character, from the searches the archetype data already makes): **nobody** (maybe our reasoning missed something,
maybe a find), **a handful** (1-9), **a working niche** (10-200: what the view hunts for), established (201-1000),
meta. Ideas are ranked by *fit*, how much better the ascendancy suits the skill than that skill's typical
ascendancy, blended with the build's own score.

// What the Crafting (PoE 2) tab offers before you build an item of your own: common crafts to start from, and the
// crafting methods the guides describe, in our own words with a link to each source. The planner doesn't read this file:
// it finds its own strategies from the rules and prices. scripts/test_craft2.mjs checks that every idea fits its base.

// mods: [text in the data, how many tiers below the best one is still fine, source ('base' when left out)].
// These are typical goals for the slot, not measured from what players wear.
export const IDEAS = [
  { name: 'Resistance ring', base: 'Ring', ilvl: 82, mods: [['+# to maximum Life', 2], ['+#% to Fire Resistance', 2], ['+#% to Cold Resistance', 2], ['+#% to Lightning Resistance', 2]] },
  { name: 'Four-prefix ring', base: 'Ring', item: 'Dusk Ring', ilvl: 82, mods: [['+# to maximum Life', 2], ['+# to maximum Mana', 2], ['+# to Evasion Rating', 2], ['+#% to Fire Resistance', 2]] },
  { name: 'Spell skills amulet', base: 'Amulet', ilvl: 82, mods: [['+# to Level of all Spell Skills', 1], ['#% increased maximum Energy Shield', 2], ['+# to maximum Life', 2]] },
  { name: 'Spirit amulet', base: 'Amulet', ilvl: 82, mods: [['+# to Spirit', 1], ['+# to maximum Life', 2], ['+#% to all Elemental Resistances', 1]] },
  { name: 'Life and resistance belt', base: 'Belt', ilvl: 82, mods: [['+# to maximum Life', 2], ['+#% to Fire Resistance', 2], ['+#% to Cold Resistance', 2], ['+#% to Lightning Resistance', 2]] },
  { name: 'Energy shield body armour', base: 'Body Armour (INT)', ilvl: 82, mods: [['#% increased Energy Shield', 1], ['+# to maximum Energy Shield', 1], ['+#% to Fire Resistance', 2], ['+#% to Cold Resistance', 2]] },
  { name: 'Spirit efficiency body armour', base: 'Body Armour (STR)', ilvl: 82, mods: [['+# to maximum Life', 2], ['#% increased Armour', 2], ['#% increased Spirit Reservation Efficiency of Skills', 0, 'desecrated']] },
  { name: 'Movement speed boots', base: 'Boots (DEX)', ilvl: 82, mods: [['#% increased Movement Speed', 1], ['+# to maximum Life', 2], ['+#% to Fire Resistance', 2], ['+#% to Cold Resistance', 2]] },
  { name: 'Attack gloves', base: 'Gloves (DEX)', ilvl: 82, mods: [['Adds # to # Physical Damage to Attacks', 2], ['+# to maximum Life', 2], ['#% increased Attack Speed', 1]] },
  { name: 'Projectile gloves (Marksman rune)', base: 'Gloves (DEX)', ilvl: 82, mods: [['+# to Level of all Projectile Skills', 0, 'marksman'], ['+# to maximum Life', 2], ['#% increased Attack Speed', 1]] },
  { name: 'Cooldown boots (Chronomancy rune)', base: 'Boots (INT)', ilvl: 82, mods: [['#% increased Movement Speed', 1], ['#% increased Cooldown Recovery Rate', 1, 'chronomancy'], ['+#% to Fire Resistance', 2]] },
  { name: 'Unleash amulet (Bloodvial)', base: 'Amulet', ilvl: 82, mods: [['+# to maximum Life', 2], ['#% increased maximum Energy Shield', 2], ['Grants Skill: Unleash', 0, 'bloodforged']] },
  { name: 'Lightning wand', base: 'Lightning Wand', ilvl: 82, mods: [['+# to Level of all Lightning Spell Skills', 1], ['#% more Spell Damage', 2], ['#% increased Cast Speed', 2]] },
  { name: 'Physical bow', base: 'Bow', ilvl: 82, mods: [['#% increased Physical Damage', 2], ['Adds # to # Physical Damage', 2], ['#% increased Attack Speed', 2]] },
  { name: 'Two-handed mace', base: 'Two Hand Mace', ilvl: 82, mods: [['#% increased Physical Damage', 2], ['Adds # to # Physical Damage', 2], ['+# to Level of all Melee Skills', 1]] },
];

const SOURCES = {
  fluxes: { name: 'poe2db, Void Flux', url: 'https://poe2db.tw/us/Void_Flux' },
  catalysts: { name: 'poe2db, Catalysts', url: 'https://poe2db.tw/us/Catalysts' },
  catalysing: { name: 'Craft of Exile\'s formulas, quoted by a crafting simulator', url: 'https://github.com/huythinh2507/poe2crafting/pull/6' },
  forgemarks: { name: 'PoE2Crafting, Forgemarks', url: 'https://poe2crafting.com/guides/poe2-reforging-bench-forgemarks' },
  outputlag: { name: 'OutputLag, Forgemark materials', url: 'https://outputlag.com/guides/path-of-exile-2-forgemarks-crimson-copper-iron-reforging/' },
  metabot: { name: 'MetaBot, crafting guide 1.0', url: 'https://metabot.gg/en/path-of-exile-2/guides/crafting-guide' },
  exiledbench: { name: 'Exiled Bench, crafting changes in 1.0', url: 'https://www.exiledbench.com/blog/poe2-1-0-crafting-changes' },
  pathguide: { name: 'PathofExile2Guide, crafting guide 1.0', url: 'https://pathofexile2guide.com/crafting-guide/' },
  codex: { name: 'PoE2 Crafting Codex', url: 'https://domistae.github.io/poe2-leveling/poe2_crafting_codex.html' },
  timesaver: { name: 'Timesaver, crafting methods', url: 'https://timesaver.gg/tools/poe-2/crafting' },
  insanebuild: { name: 'InsaneBuild, crafting changes in 1.0', url: 'https://insanebuild.gg/blog/path-of-exile-2/poe-2-crafting-changes-1-0' },
  runes: { name: 'poe2db, Kolr\'s Hunt', url: 'https://poe2db.tw/us/Kolrs_Hunt' },
  wikiForgemark: { name: 'PoE 2 Wiki, Forgemark', url: 'https://www.poe2wiki.net/wiki/Forgemark' },
  bloodmarks: { name: 'games.gg, Bloodmark modifiers', url: 'https://games.gg/path-of-exile-2/guides/path-of-exile-2-all-bloodmark-modifier-effects/' },
  poe2db: { name: 'poe2db, Desecrated modifiers', url: 'https://poe2db.tw/us/Desecrated_Modifiers' },
};

// strategy: the planner's plan that works this way (craft2plan.js), when there is one.
export const GUIDES = [
  {
    title: 'Magic base, then a Greater Essence', strategy: 'Essence start',
    when: 'Most crafts where an essence gives one of the mods. It is the cheapest opening at nearly any price.',
    steps: [
      'Buy several white bases whose item level allows the tiers you want.',
      'Greater or Perfect Transmutation, then Augmentation. Keep the item only with one or two wanted mods; otherwise take the next base.',
      'The Greater Essence of the mod you still miss: it makes the item rare and adds that mod for sure.',
      'Fill the open slots with Greater Exalted Orbs, steered to one side by an Omen of Sinistral or Dextral Exaltation when only that side has room for a wanted mod.',
    ],
    sources: [SOURCES.metabot, SOURCES.codex, SOURCES.timesaver],
  },
  {
    title: 'A bone for the last mod', strategy: 'Best mix',
    when: 'One more try at an ordinary mod: it has its usual weight, but you choose from three options, or six with Abyssal Echoes. Or a Desecrated mod, with the omen of its lord.',
    steps: [
      'Jawbones go on weapons and quivers, Ribs on armour, Collarbones on amulets, rings and belts.',
      'An Omen of Sinistral or Dextral Necromancy picks the side. On a full item the bone also removes a random mod.',
      'Desecrated mods seldom show up by themselves. On weapons and jewellery the Sovereign, Liege and Blackblooded omens guarantee a mod of Ulaman, Amanamu or Kurgal among the options.',
      'Only one Desecrated mod fits on an item. Omen of Light with an Annulment takes it off for another try.',
    ],
    sources: [SOURCES.poe2db, SOURCES.metabot, SOURCES.pathguide],
  },
  {
    title: 'Fracture the mod that is hard to get',
    when: 'A rare item with a very rare mod worth building around. Compare first: while bases are cheap the planner seldom finds a Fracturing Orb worth its price.',
    steps: [
      'Get the rare to four ordinary mods. Since 1.0 a Desecrated mod doesn\'t count towards the four and can\'t be fractured.',
      'The Fracturing Orb locks one of them at random, so with four mods the wanted one has a 25% chance.',
      'After that, Chaos and Annulment Orbs can\'t touch it. Desecrate last.',
    ],
    sources: [SOURCES.exiledbench, SOURCES.pathguide],
  },
  {
    title: 'Repair with Annulment and Chaos',
    when: 'The item is nearly done and worth far more than a fresh start. The omens that choose the side cost many times the orb.',
    steps: [
      'Omen of Sinistral or Dextral Annulment removes a mod only from the side with the junk.',
      'A Chaos Orb swaps one random mod for another; the Erasure omens pick the side it takes from.',
      'The usual way to roll the last mod is Omen of Whittling: the Chaos Orb then takes the mod with the lowest level. Compare the levels first, and stop when the new junk is higher than one of yours.',
    ],
    sources: [SOURCES.codex, SOURCES.pathguide],
  },
  {
    title: 'Catalyse the exalt on rings and amulets',
    when: 'The mod you still miss has a catalyst of its type: life, mana, defences, one element, chaos, attack, caster, speed, attributes.',
    steps: [
      'Use catalysts of that type until the quality stops at 20% (40% on a Breach Ring). Another type replaces what is there.',
      'Activate Omen of Catalysing Exaltation and use the Exalted Orb: matching mods come about five times as often at 20%. The omen spends all the quality, so fill it up again for the next try.',
      'Add Greater Exaltation for two mods from the same quality, or a Sinistral or Dextral omen to keep the orb on the right side.',
      'Essence of the Breach raises the cap too, but its mod comes fractured: it costs a prefix for good and the item\'s one fracture.',
    ],
    sources: [SOURCES.catalysts, SOURCES.catalysing],
  },
  {
    title: 'Turn a resistance into the one you need',
    when: 'The item rolled a good elemental resistance of the wrong type, or you want chaos resistance, which rolls a quarter as often.',
    steps: [
      'Blazing, Chilling and Crackling Fluxes turn a random resistance of the other two elements into fire, cold or lightning. A Void Flux turns any elemental one into chaos.',
      'The tier stays and the numbers are rolled again, so look for a high tier of any element first.',
      'It picks at random among the resistances it can take: use it before the item has another one you want to keep, or fracture that one.',
      'It can\'t give an item two of the same type, and fractured and Desecrated mods are safe from it.',
    ],
    sources: [SOURCES.fluxes],
  },
  {
    title: 'Start from a Forgemark',
    when: 'A rare with one mod to spare and nothing fractured yet. It is a start or a dead end: the new mod is fractured, good or bad.',
    steps: [
      'Pick the mod to replace: Iron marks weapons and quivers, Hide armour and belts, Gold amulets and rings. The plain materials stop at item level 64.',
      'Reforge the item at Varric\'s bench. The mark becomes a random mod of the same side, fractured.',
      'The weights are the usual ones, so a rare mod stays rare. Keep the item if the mod is one you want and build around it; otherwise it only holds a slot.',
      'An item with a fractured mod can\'t be Forgemarked, so every item gets one go.',
    ],
    sources: [SOURCES.forgemarks, SOURCES.outputlag],
  },
  {
    title: 'Socket a rune that unlocks mods', strategy: 'Best mix',
    when: 'You want a Decay or Marksman mod (gloves), Chronomancy (boots), Soul (body armour), Berserking (helmet) or Destruction (weapon). They only roll with their rune in a socket.',
    steps: [
      'Give the base a socket with an Artificer\'s Orb and put the rune in before you roll: Katla\'s Gloom for Decay, Kolr\'s Hunt for Marksman, Uhtred\'s Sidereus for Chronomancy, Medved\'s Tending for Soul, Vorana\'s Carnage for Berserking, Thrud\'s Might for Destruction.',
      'From then on every orb can bring one of them, next to the ordinary mods. The rune can\'t be taken out again, so a thrown-away item costs its rune too.',
      'With a dear rune, get the ordinary mods first and socket it when only its own mod is missing. The plans weigh that against the more tries an early rune gives.',
    ],
    sources: [SOURCES.runes],
  },
  {
    title: 'Mark a suffix with a Bloodvial', strategy: 'Best mix',
    when: 'You want a Bloodforged mod. Each vial has its own: Komaki for weapons, Eldra for armour, Rithva for rings and amulets, Sevira for amulets and belts.',
    steps: [
      'Take a rare item of level 65 or higher with nothing fractured and a suffix you can spare.',
      'The vial marks that suffix. The reforge turns it into a random one of the vial\'s mods for that slot, usually one of three to six, and fractures it.',
      'An item gets one try, so mark a cheap rare early and build on the ones that hit.',
    ],
    sources: [SOURCES.wikiForgemark, SOURCES.bloodmarks],
  },
  {
    title: 'Perfect essences and alloys',
    when: 'You want a mod only they give (more maximum Life in percent, damage as extra of an element, ...).',
    steps: [
      'They work on a rare item: one random mod goes, theirs comes for sure.',
      'An Omen of Sinistral or Dextral Crystallisation chooses the side that loses a mod.',
      'An item holds one crafted mod, so this can\'t be combined with a Greater Essence on the same item.',
    ],
    sources: [SOURCES.codex, SOURCES.pathguide],
  },
  {
    title: 'Pick the base before the method',
    when: 'Always. No orb rerolls a whole rare item, so the base decides more than in PoE 1.',
    steps: [
      'Item level 82 reaches the best resistance tiers; a lower one is cheaper and drops nothing when your tiers don\'t need it.',
      'Dusk and Penumbra rings and amulets trade suffixes for prefixes, Gloam and Tenebrous ones the other way round.',
      'A magic base that already shows one or two of your mods, or a rare with one fractured, can replace the opening. The table under the plans says how much each is worth.',
    ],
    sources: [SOURCES.codex, SOURCES.insanebuild],
  },
];

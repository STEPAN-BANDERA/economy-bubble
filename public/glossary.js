// What the site offers and the words it uses, written by hand, for the search and the Glossary tab (searchview.js).
// A new tab needs a line in TABS_EXPLAINED, a new view or section one in PLACES (npm run test:search checks the tabs).
//
// Where an entry leads, a "place": { tab, view (a view of that tab: craft, craft2, buildmaker and buildmaker2 have them), heading (the
// words a heading on the tab begins with, scrolled to), control (an element outside the tab, by CSS selector) }.
// words: other names people type. game: 'poe1' or 'poe2' when it is about one game only.

export const TABS_EXPLAINED = {
  picks: { text: 'The biggest earners right now, and gaps that held all day.', words: ['best flips', 'money', 'profit', 'steady', 'quick'] },
  flips: { text: 'The same item priced differently in two currencies: buy on the cheap side, sell on the dear one.', words: ['arbitrage', 'cross-currency', 'gap'] },
  routes: { text: 'Loops through several markets that end with more than they started, sized by real demand.', words: ['loop', 'chain', 'arbitrage', 'triangle'] },
  recipes: { text: 'Fixed upgrades worth doing: 3 to 1 essences and oils, shard and splinter stacks, runes, liquid emotions.', words: ['vendor', 'upgrade', '3 to 1', 'shards', 'splinters'] },
  prices: { text: 'What everything on the exchange is worth, with its change over the window.', words: ['price check', 'value', 'currency', 'worth', 'trend'] },
  spreads: { text: 'Buy low and sell high in one market, by placing orders on both sides.', words: ['market making', 'bid ask', 'margin'] },
  odd: { text: 'Trades far off the usual price: slips, bait and transfers between accounts.', words: ['fat finger', 'bait', 'scam', 'wealth transfer', 'outlier'] },
  farming: { game: 'poe1', text: 'How players farm currency: what to load, what it drops, and profit per run and per hour at today\'s prices.', words: ['atlas', 'maps', 'mapping', 'currency per hour', 'strategy', 'div per hour'] },
  valdo: { game: 'poe1', text: 'Every Valdo\'s map listed, its price against the foil unique it rewards, and filters by modifier.', words: ['valdo', 'foil', 'valdos puzzle box', 'map modifiers'] },
  uniques: { text: 'Mark the uniques you have, by the categories of the game\'s unique stash tab, or all together, with wiki and trade links. Paste an item from the game to see whether you have it. Export and import your marks.', words: ['uniques', 'all uniques', 'paste item', 'check item', 'unique stash tab', 'collection', 'checklist', 'ladder', 'missing uniques', 'export', 'import'] },
  runes: { game: 'poe2', text: 'Paste a screenshot of the Runeshape Combinations book: every line\'s reward gets its price.', words: ['runeshape', 'remnant', 'verisium', 'screenshot', 'combinations'] },
  leagueend: { text: 'What to buy before the league ends because it is worth more in the permanent league.', words: ['luggage', 'standard', 'end of league', 'migration'] },
  lab: { text: 'Free calculators for a flip, a route, the score, and price to in-game ratio.', words: ['calculator', 'ratio', 'maths'] },
  craft: { game: 'poe1', text: 'Step-by-step plans to craft an item, cheapest first, with exact odds.', words: ['craft', 'planner', 'craft of exile', 'odds'] },
  craftr: { game: 'poe1', text: 'The crafting planner with Ruthless rules, priced in Orbs of Alchemy.', words: ['ruthless', 'alchemy'] },
  craft2: { game: 'poe2', text: 'Plans with PoE 2\'s orbs, omens, essences, bones, catalysts, Fluxes, Forgemarks, runes and Bloodvials.', words: ['craft', 'planner', 'poe2 crafting', 'odds'] },
  buildmaker2: { game: 'poe2', text: 'Whole Path of Exile 2 builds in seconds from what you choose: supports, gear, passive tree, ascendancy and Spirit buffs.', words: ['build', 'poe2 build', 'planner', 'generator', 'character', 'passive tree', 'supports', 'spirit'] },
  buildmaker: { game: 'poe1', text: 'Plan a build from your limits, open a Path of Building code, or see what people play.', words: ['build', 'generator', 'character', 'skill tree', 'passive tree'] },
  castles: { game: 'poe2', text: 'The faction war for the Atlas castles: the map, who holds what, and where to attack.', words: ['castle war', 'castles', 'faction', 'siege', 'conquerors'] },
  battles: { game: 'poe2', text: 'Which of your troops beat the enemy\'s cards, and the best layout for them. Reads screenshots.', words: ['army', 'troops', 'castle war', 'layout', 'battlefield', 'screenshot'] },
  guide: { text: 'Your first flip, rules of thumb, where the numbers come from, privacy.', words: ['help', 'how to', 'about', 'privacy', 'tutorial'] },
  glossary: { text: 'Everything on this site and the words it uses, on one page.', words: ['search', 'index', 'dictionary', 'words'] },
};

// Views and sections inside the tabs, and the tools outside them.
export const PLACES = [
  { name: 'Item builder', game: 'poe1', place: { tab: 'craft', view: 'any' }, text: 'Pick a base and the mods you want; the planner prices every way to get there.', words: ['base', 'mods', 'mod weights', 'affixes', 'paste item'] },
  { name: 'Popular builds', game: 'poe1', place: { tab: 'craft', view: 'builds' }, text: 'Craft the rare items the most played builds wear.', words: ['poe.ninja', 'meta', 'gear'] },
  { name: 'State graph', game: 'poe1', place: { tab: 'craft', view: 'any' }, text: 'Under each plan: the states a craft goes through, the moves between them and what each costs to finish.', words: ['graph of states', 'state machine', 'diagram', 'flowchart'] },
  { name: 'Crafting workbench', game: 'poe1', place: { tab: 'craft', view: 'bench' }, text: 'Apply one currency at a time to an item, recombinator included, and check the odds.', words: ['emulator', 'recombinator', 'practice'] },
  { name: 'Crafting simulator', game: 'poe1', place: { tab: 'craft', view: 'sim' }, text: 'Write your own steps and see what they cost over many crafts.', words: ['simulation', 'sequence', 'steps'] },
  { name: 'Craft ideas', game: 'poe2', place: { tab: 'craft2', view: 'ideas' }, text: 'Common crafting goals to start from.', words: ['examples', 'starter'] },
  { name: 'Item builder', game: 'poe2', place: { tab: 'craft2', view: 'builder' }, text: 'Pick a base and the mods you want; the planner prices every way to get there.', words: ['base', 'mods', 'mod weights', 'affixes'] },
  { name: 'State graph', game: 'poe2', place: { tab: 'craft2', view: 'builder' }, text: 'Under each plan: the states a craft goes through, the moves between them and what each costs to finish.', words: ['graph of states', 'state machine', 'diagram', 'flowchart'] },
  { name: 'Crafting guides', game: 'poe2', place: { tab: 'craft2', view: 'guides' }, text: 'The methods current guides describe, in short, with their sources.', words: ['how to craft', 'methods', 'tutorial'] },
  { name: 'Crafting workbench', game: 'poe2', place: { tab: 'craft2', view: 'bench' }, text: 'Apply one currency at a time to an item, the Well of Souls included.', words: ['emulator', 'practice'] },
  { name: 'Crafting simulator', game: 'poe2', place: { tab: 'craft2', view: 'sim' }, text: 'Write your own steps and see what they cost over many crafts.', words: ['simulation', 'sequence', 'steps'] },
  { name: 'Plan a build', game: 'poe1', place: { tab: 'buildmaker', view: 'plan' }, text: 'Choose at least two limits (class, weapon, damage type, ...) and get the builds that fit.', words: ['build planner', 'class', 'ascendancy', 'weapon'] },
  { name: 'Plan a PoE 2 build', game: 'poe2', place: { tab: 'buildmaker2', view: 'plan' }, text: 'Choose a skill, a class, a damage type or nothing, and change any build it plans piece by piece.', words: ['build planner', 'class', 'ascendancy', 'levelling', 'skill', 'minion', 'totem', 'rune', 'soul core', 'idol', 'socket', 'life flask', 'flask modifiers', 'jewel', 'prism of belief', 'grand spectrum', 'the adorned', 'dual wield', 'trigger', 'cast on critical', 'rage', 'charges', 'warcry', 'barrage', 'trap', 'aftershock', 'banner', 'ignite', 'armour break', 'blasphemy', 'curse', 'flameblast', 'solar orb', 'spellslinger', 'lament amulet', 'crossbow', 'ammunition', 'reload', 'plasma blast', 'rapid shot', 'granted skill', 'radiance', 'valour', 'darkness', 'unholy might', 'third ring'] },
  { name: 'Path of Building viewer (PoE 2)', game: 'poe2', place: { tab: 'buildmaker2', view: 'pob' }, text: 'Paste a Path of Building (PoE 2) code, or open one of our plans, to see its gear, stats, trees and gems, our own figures, and the changes that would raise its damage.', words: ['changes', 'improve', 'pob', 'pob2', 'import', 'export', 'code', 'gear'] },
  { name: 'What PoE 2 players play', game: 'poe2', place: { tab: 'buildmaker2', view: 'played' }, text: 'The most played PoE 2 ascendancies on poe.ninja.', words: ['poe.ninja', 'meta', 'popular'] },
  { name: 'Path of Building viewer', game: 'poe1', place: { tab: 'buildmaker', view: 'pob' }, text: 'Paste a Path of Building code to see its gear, stats, tree and gems.', words: ['pob', 'import', 'code', 'dps'] },
  { name: 'Our ideas', game: 'poe1', place: { tab: 'buildmaker', view: 'ideas' }, text: 'Builds our generator composes from the game\'s mechanics.', words: ['generator', 'generated builds'] },
  { name: 'What people play', game: 'poe1', place: { tab: 'buildmaker', view: 'played' }, text: 'poe.ninja\'s most played builds, narrowed down by your answers.', words: ['poe.ninja', 'meta', 'popular'] },
  { name: 'War room', game: 'poe2', place: { tab: 'castles', heading: 'War room' }, text: 'Pick a faction: which castles to attack, which of yours are about to fall.', words: ['where to attack', 'what to hold', 'faction', 'which faction'] },
  { name: 'War economy', game: 'poe2', place: { tab: 'castles', heading: 'War economy' }, text: 'Prices of the war\'s own items: signets, bloodvials, reforging materials.', words: ['signet', 'bloodvial', 'mark of silas'] },
  { name: 'Castle map', game: 'poe2', place: { tab: 'castles', heading: 'The Atlas' }, text: 'Every castle on its Atlas block, coloured by faction, strength or last capture.', words: ['atlas', 'map', 'front line'] },
  { name: 'Who holds the most castles', game: 'poe2', place: { tab: 'castles', heading: 'Who holds the most' }, text: 'Accounts by the castles they hold.', words: ['ranking', 'leaderboard', 'account'] },
  { name: 'Every castle', game: 'poe2', place: { tab: 'castles', heading: 'Every castle' }, text: 'All castles in one table, searchable by account, faction or number.', words: ['castle list'] },
  { name: 'Troops you have', game: 'poe2', place: { tab: 'battles', heading: 'Troops you have' }, text: 'Enter your army by hand, as text or from a screenshot.', words: ['my army', 'save army'] },
  { name: 'Formulas and presets', place: { control: '#open-formulas' }, text: 'Change the numbers behind everything: safety margin, your share of demand, the value of gold.', words: ['settings', 'coefficients', 'margin', 'preset', 'instant sell', 'patient'] },
  { name: 'Find a private league', place: { control: '#plName' }, text: 'Type its name or PL number: the page looks back up to a week for its trades.', words: ['private league', 'pl number'] },
  { name: 'Realm: PoE 1, PoE 2 or console', place: { control: '#realm' }, text: 'The game and platform the whole page is on. Opening a tab about the other game switches it, and choosing the other game here moves you to its tabs.', words: ['xbox', 'playstation', 'ps5', 'poe2', 'switch game'] },
  { name: 'Alerts and auto-update', place: { control: '#live input' }, text: 'Sound or a desktop alert when a new pick shows up.', words: ['notification', 'sound', 'desktop alert'] },
];

const POE2_GUIDES = { tab: 'craft2', view: 'guides' };
const POE2_BUILDER = { tab: 'craft2', view: 'builder' };
const POE2_BENCH = { tab: 'craft2', view: 'bench' };
const POE1_BUILDER = { tab: 'craft', view: 'any' };
const POE1_BENCH = { tab: 'craft', view: 'bench' };

// Words explained, in our own words. The rules behind them, with their sources: docs/crafting.md, docs/crafting-poe2.md,
// docs/farming.md and docs/features.md.
export const TERMS = [
  // Crafting, PoE 2
  { name: 'Whittling', game: 'poe2', words: ['omen of whittling', 'lowest level mod', 'chaos orb'], place: { ...POE2_GUIDES, heading: 'Repair with Annulment and Chaos' }, text: 'With Omen of Whittling, a Chaos Orb takes off the mod with the lowest modifier level instead of a random one. The usual way to replace the last bad mod, as long as it is lower than the ones you want to keep.' },
  { name: 'Omens (crafting)', game: 'poe2', words: ['omen', 'ritual omen'], place: POE2_GUIDES, text: 'Items that change what your next orb, essence or bone does: which side it acts on, which mod it takes, or how many it adds.' },
  { name: 'Sinistral and Dextral', game: 'poe2', words: ['sinistral', 'dextral', 'prefix side', 'suffix side', 'erasure'], place: { ...POE2_GUIDES, heading: 'Repair with Annulment and Chaos' }, text: 'On an omen, Sinistral means prefixes and Dextral means suffixes. Exaltation adds there, Annulment removes there, Erasure picks the side a Chaos Orb takes from.' },
  { name: 'Desecrated mods and bones', game: 'poe2', words: ['desecrate', 'desecration', 'bone', 'jawbone', 'rib', 'collarbone', 'well of souls', 'abyssal echoes', 'necromancy', 'sovereign', 'liege', 'blackblooded'], place: { ...POE2_GUIDES, heading: 'A bone for the last mod' }, text: 'A bone adds a hidden mod, which the Well of Souls reveals as a choice of three (six with Omen of Abyssal Echoes). One per item.' },
  { name: 'Fluxes', game: 'poe2', words: ['flux', 'blazing', 'chilling', 'crackling', 'void flux', 'change resistance'], place: { ...POE2_GUIDES, heading: 'Turn a resistance' }, text: 'Expedition items that turn a random elemental resistance on an item into fire, cold, lightning or chaos resistance of the matching tier.' },
  { name: 'Forgemarks', game: 'poe2', words: ['forgemark', 'reforge', 'reforging', 'varric', 'crimson iron'], place: { ...POE2_GUIDES, heading: 'Start from a Forgemark' }, text: 'Marks one mod of a rare item. Reforging turns it into a random mod of the same side, fractured for good.' },
  { name: 'Rune modifiers (Decay, Marksman, ...)', game: 'poe2', words: ['decay', 'marksman', 'chronomancy', 'soul', 'berserking', 'destruction', 'katla\'s gloom', 'kolr\'s hunt', 'uhtred\'s sidereus', 'medved\'s tending', 'vorana\'s carnage', 'thrud\'s might', 'can roll', 'restricted'], place: { ...POE2_GUIDES, heading: 'Socket a rune that unlocks mods' }, more: [{ label: 'PoE 2 Item builder', place: POE2_BUILDER }], text: 'Mods that only roll with their rune in a socket: Decay and Marksman on gloves, Chronomancy on boots, Soul on body armour, Berserking on helmets, Destruction on weapons.' },
  { name: 'Bloodforged mods', game: 'poe2', words: ['bloodvial', 'bloodmark', 'bloodforged', 'komaki', 'eldra', 'rithva', 'sevira', 'reforge'], place: { ...POE2_GUIDES, heading: 'Mark a suffix with a Bloodvial' }, more: [{ label: 'PoE 2 Item builder', place: POE2_BUILDER }], text: 'A Bloodvial marks a suffix of a rare item; reforging turns it into one of the vial\'s own mods, fractured for good.' },
  { name: 'Catalysts and Catalysing Exaltation', game: 'poe2', words: ['catalyst', 'catalyse', 'quality', 'breach ring'], place: { ...POE2_GUIDES, heading: 'Catalyse the exalt' }, text: 'Catalysts give rings and amulets quality for one kind of mod. Omen of Catalysing Exaltation spends it to make such mods likelier on the next Exalted Orb.' },
  { name: 'Greater and Perfect orbs', game: 'poe2', words: ['greater exalted', 'perfect chaos', 'minimum modifier level'], place: POE2_BENCH, text: 'Versions of an orb that only roll mods from a minimum level up, so the lowest tiers can\'t appear.' },
  { name: 'Perfect essences and alloys', game: 'poe2', words: ['alloy', 'crystallisation', 'perfect essence'], place: { ...POE2_GUIDES, heading: 'Perfect essences and alloys' }, text: 'Used on a rare item: a random mod goes and theirs comes for sure. An item holds one such crafted mod.' },
  { name: 'Special bases (PoE 2)', game: 'poe2', words: ['dusk', 'gloam', 'penumbra', 'tenebrous', 'extra prefix', 'extra suffix'], place: POE2_BUILDER, text: 'Rings and amulets with other affix limits: Dusk and Penumbra trade suffixes for prefixes, Gloam and Tenebrous the other way round.' },
  // Crafting, PoE 1
  { name: 'Eldritch currency', game: 'poe1', words: ['ember', 'ichor', 'exarch', 'eater of worlds', 'eldritch chaos', 'eldritch annul', 'eldritch exalt', 'orb of conflict'], place: POE1_BENCH, text: 'Embers and Ichors add Exarch and Eater implicits. The stronger one decides which side Eldritch Chaos, Exalted and Annulment Orbs act on: Exarch prefixes, Eater suffixes.' },
  { name: 'Fossils and resonators', game: 'poe1', words: ['fossil', 'resonator', 'delve crafting', 'fossil lab'], place: POE1_BUILDER, text: 'Reroll an item with some kinds of mod made likelier and others blocked. Up to four fossils go in one resonator.' },
  { name: 'Metamods', game: 'poe1', words: ['metamod', 'prefixes cannot be changed', 'suffixes cannot be changed', 'cannot roll attack', 'multimod', 'bench'], place: POE1_BENCH, text: 'Bench mods that steer other currency, such as "Prefixes Cannot Be Changed", which protects one side of the item. Patch 3.30 changed them; the planner follows the league\'s rules.' },
  { name: 'Veiled mods', game: 'poe1', words: ['veiled', 'unveil', 'veiled chaos', 'veiled exalted', 'aisling'], place: POE1_BENCH, text: 'A hidden mod that you unveil as a choice of three. Veiled Chaos Orbs reroll the item with one, Veiled Exalted Orbs add one.' },
  { name: 'Recombinator', game: 'poe1', words: ['recombine', 'recomb'], place: POE1_BENCH, text: 'Merges two items into one that keeps some of the mods of both.' },
  { name: 'Influenced items', game: 'poe1', words: ['influence', 'shaper', 'elder', 'crusader', 'hunter', 'redeemer', 'warlord', 'conqueror', 'awakener', 'orb of dominance', 'elevated'], place: POE1_BUILDER, text: 'Items of Shaper, Elder and the four Conquerors can roll mods of their own. Orb of Dominance removes one influenced mod and upgrades another.' },
  { name: 'Beast crafting', game: 'poe1', words: ['imprint', 'beastcraft', 'craicic chimeral', 'farric wolf', 'farric lynx', 'bestiary', 'aspect'], place: POE1_BENCH, text: 'Crafts from captured beasts: an imprint that saves a magic item to go back to, or swapping a prefix for a suffix.' },
  { name: 'Harvest crafting', game: 'poe1', words: ['harvest', 'lifeforce', 'reforge'], place: POE1_BUILDER, text: 'Reforges or adds mods of a chosen kind, paid with lifeforce.' },
  // Crafting, both games
  { name: 'Fractured mod', words: ['fracture', 'fractured', 'fracturing orb', 'fractured base'], place: { ...POE2_GUIDES, heading: 'Fracture the mod' }, more: [{ label: 'PoE 1 Item builder', place: POE1_BUILDER }], text: 'A mod locked on the item for good. A Fracturing Orb locks a random one; in PoE 2 the item needs four ordinary mods first.' },
  { name: 'Essences (crafting)', words: ['essence', 'guaranteed mod', 'essence spam'], place: { ...POE2_GUIDES, heading: 'Magic base, then' }, more: [{ label: 'PoE 1 Item builder', place: POE1_BUILDER }], text: 'Guarantee one mod. In PoE 1 the rest of the item is rerolled; in PoE 2 most turn a magic item rare and add theirs.' },
  { name: 'Item level', words: ['ilvl', 'base level'], place: { ...POE2_GUIDES, heading: 'Pick the base' }, more: [{ label: 'PoE 1 Item builder', place: POE1_BUILDER }], text: 'Decides which tiers of a mod can roll. A lower one is cheaper, and costs nothing when your tiers don\'t need more.' },
  { name: 'Mod weight and tier', words: ['weight', 'weighting', 'tier', 't1', 'chance', 'prefix', 'suffix', 'affix'], place: POE1_BUILDER, more: [{ label: 'PoE 2 Item builder', place: POE2_BUILDER }], text: 'A mod\'s weight is how likely it rolls against the others of its side. Its tier is how strong it is, T1 the best. The Item builder shows both.' },
  // Farming, PoE 1
  { name: 'Threads', game: 'poe1', words: ['thread', 'scarab', 'scarabs', 'map device'], place: { tab: 'farming' }, text: 'Replaced scarabs in 3.30. Up to eight go into the map device to add their league\'s content to the map.' },
  { name: 'Blood-Filled Vessels', game: 'poe1', words: ['filled vessel', 'vessel'], place: { tab: 'farming', farm: 'ritual-vessels', heading: 'Ritual (filled vessels)' }, text: 'Go into maps that have Ritual Threads: two vessels from 4 Threads, three with 8.' },
  { name: 'League stage', game: 'poe1', words: ['day 1', 'week 1', 'league start', 'past league', 'mirage', 'allflame'], place: { tab: 'farming' }, text: 'Reprices every farming card as the market stood on an earlier day of this league, or in a past one.' },
  { name: 'Rough numbers', game: 'poe1', words: ['estimate', 'unmeasured', 'drop rate'], place: { tab: 'farming' }, text: 'A farming card whose yields no measured sample backs. GGG publishes no drop rates, so trust its prices more than its rank.' },
  { name: 'Void maps', game: 'poe1', words: ['void', 'sent to the void', 'one death'], place: { tab: 'valdo' }, text: 'Valdo\'s maps where dying sends the character to the Void, losing the map and its reward. Left out until you allow them.' },
  // Castle war, PoE 2
  { name: 'Garrison (castle strength)', game: 'poe2', words: ['garrison', 'strength', 'drain', 'empty in', 'soft target'], place: { tab: 'castles', heading: 'War room' }, text: 'How much of a castle\'s defence is left. It drains with every enemy castle next to it, so a surrounded one falls first.' },
  { name: 'Mark of Silas', game: 'poe2', words: ['bloodmoon', 'blood moon'], place: { tab: 'castles', heading: 'War economy' }, text: 'Used on a castle, it drains the garrison faster. Best spent on one that is already low.' },
  { name: 'Signets and bloodvials', game: 'poe2', words: ['signet', 'bloodvial', 'sevira'], place: { tab: 'castles', heading: 'War economy' }, text: 'The factions\' own items, priced on the exchange for the war league.' },
  { name: 'Power (troops)', game: 'poe2', words: ['power', 'army power', 'maximum army power', 'less power than enemy', 'veterans', 'chevron'], place: { tab: 'battles' }, text: 'The number the game shows for an army\'s size. You can set a maximum for the layouts the search finds, or keep them below the enemy\'s.' },
  // Exchange
  { name: 'Currency Exchange', words: ['faustus', 'alva', 'exchange', 'kingsmarch'], place: { tab: 'guide' }, text: 'The in-game market the prices here come from: Faustus in Kingsmarch in PoE 1, Alva in PoE 2. GGG publishes each finished hour, so prices are at least an hour old.' },
  { name: 'Gold fee', words: ['gold', 'gold cost'], place: { tab: 'prices' }, text: 'Gold the exchange charges per unit you receive. Cheap items in bulk eat gold fastest.' },
  { name: 'Ruthless', game: 'poe1', words: ['ruthless league', 'alchemy'], place: { tab: 'craftr' }, text: 'The mode with scarce items. Trade there runs on Orbs of Alchemy, so its leagues are priced in Alchemy.' },
  { name: 'Permanent leagues', words: ['standard', 'hardcore', 'early access'], place: { tab: 'leagueend' }, text: 'Leagues that never end, where characters go when a challenge league does. In PoE 2, older characters are in Early Access, apart from the new Standard.' },
];

// ---------- the fixed part of the search ----------
// tabNames: tab id -> the words on its button.
export function writtenEntries(tabNames) {
  const entries = [];
  for (const [tab, { text, words, game = null }] of Object.entries(TABS_EXPLAINED)) {
    entries.push({ kind: 'place', name: tabNames[tab], text, words, game, place: { tab }, isTab: true });
  }
  for (const place of PLACES) {
    entries.push({ kind: 'place', game: null, ...place });
  }
  for (const term of TERMS) {
    entries.push({ kind: 'term', game: null, ...term });
  }
  return entries;
}

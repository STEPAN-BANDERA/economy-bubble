// Tests the Build maker engine (public/builds.js) offline: `npm run test:builds`.
// A small hand-made league checks every rule against answers worked out by hand; then, when the real data
// files exist (npm run builds:build), a smoke check runs every question over them.
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const engine = await import(pathToFileURL(path.join(root, 'public', 'builds.js')).href);
const craftEngine = await import(pathToFileURL(path.join(root, 'public', 'craft.js')).href);

const failures = [];
function check(label, passed, detail = '') {
  console.log((passed ? 'ok   ' : 'FAIL ') + label + (passed ? '' : ' ' + detail));
  if (!passed) {
    failures.push(label);
  }
}

// ---------- a hand-made league ----------
const game = {
  classes: { Witch: ['Elementalist', 'Occultist'], Templar: ['Hierophant'] },
  skills: {
    'Winter Orb': { tags: ['Cold', 'Spell'], delivery: 'spell', weapon: null, damageTypes: ['cold'], hitOrDotGuess: 'hit' },
    'Righteous Fire': { tags: ['Spell', 'Fire'], delivery: 'spell', weapon: null, damageTypes: ['fire'], hitOrDotGuess: 'dot' },
    'Holy Flame Totem': { tags: ['Totem', 'Spell', 'Fire', 'Physical'], delivery: 'totem', weapon: null, damageTypes: ['fire', 'physical'], hitOrDotGuess: 'hit' },
    'Raise Spectre': { tags: ['Minion'], delivery: 'minion', weapon: null, damageTypes: [], hitOrDotGuess: 'hit' },
  },
};

function record(ascendancy, baseClass, skill, characters, extra) {
  return { baseClass, ascendancy, skill, characters, shareOfLeague: characters / 10000, levelMedian: 97, lifeMedian: 6000,
    energyShieldMedian: 200, ehpMedian: 80000, uniques: [], ...extra };
}

// The first 20 rank positions are filled with undetailed records (no levelMedian), so the detailed ones below
// sit outside the top 20 and can be niche, the way most real archetypes are.
const filler = [];
for (let index = 0; index < 20; index += 1) {
  filler.push({ baseClass: 'Witch', ascendancy: 'Occultist', skill: 'Filler ' + index, characters: 5000 - index, shareOfLeague: 0.5 });
}
const current = {
  league: 'Testflame', characters: 10000,
  archetypes: [
    ...filler,
    record('Occultist', 'Witch', 'Winter Orb', 900, { damageSplit: { cold: 100 }, hitShare: 1, energyShieldMedian: 9000, lifeMedian: 1,
      defences: { sampled: 5, armour: 3000, evasionRating: 25000, spellSuppressionChance: 100, blockChance: 10 },
      uniques: [['Mageblood', 0.5], ['Unpriced Thing', 0.2]] }),
    record('Elementalist', 'Witch', 'Winter Orb', 600, { damageSplit: { cold: 95 }, hitShare: 0.9,
      defences: { sampled: 5, armour: 40000, evasionRating: 1000, spellSuppressionChance: 20, blockChance: 60 },
      uniques: [['Cheap Ring', 1]] }),
    record('Hierophant', 'Templar', 'Holy Flame Totem', 300, { damageSplit: { fire: 60, physical: 40 }, hitShare: 1, energyShieldMedian: 3000 }),
    record('Elementalist', 'Witch', 'Righteous Fire', 200, { damageSplit: { fire: 100 }, hitShare: 0, ehpMedian: 20000 }),
    record('Occultist', 'Witch', 'Raise Spectre', 100, { hitShare: null, damageSplit: {} }),
  ],
};
const past = [{ league: 'Oldleague', archetypes: [{ ascendancy: 'Hierophant', skill: 'Holy Flame Totem', characters: 500 }] }];
const archetypes = engine.buildArchetypes(game, current, past);
const byId = new Map(archetypes.map(archetype => [archetype.id, archetype]));
const occultistOrb = byId.get('Occultist / Winter Orb');
const elementalistOrb = byId.get('Elementalist / Winter Orb');
const totem = byId.get('Hierophant / Holy Flame Totem');
const righteousFire = byId.get('Elementalist / Righteous Fire');
const spectre = byId.get('Occultist / Raise Spectre');

check('only detailed archetypes are offered', archetypes.length === 5, 'got ' + archetypes.length);
check('rank counts the undetailed ones too', occultistOrb.rank === 21, 'got ' + occultistOrb.rank);
check('energy shield pool from the medians', occultistOrb.traits.pool === 'es' && elementalistOrb.traits.pool === 'life' && totem.traits.pool === 'hybrid',
  [occultistOrb.traits.pool, elementalistOrb.traits.pool, totem.traits.pool].join());
check('layers from the sampled defences', occultistOrb.traits.layers.join() === 'evasion,suppression' && elementalistOrb.traits.layers.join() === 'armour,block',
  occultistOrb.traits.layers.join() + ' / ' + elementalistOrb.traits.layers.join());
check('no sample means no layer', totem.traits.layers.join() === 'none');
check('damage types over the 25% floor', totem.traits.damageTypes.join() === 'fire,physical');
check('damage types fall back to the skill\'s tags', spectre.traits.damageTypes.length === 0);
check('measured hit share decides hit or DoT', righteousFire.traits.hitOrDot === 'dot' && occultistOrb.traits.hitOrDot === 'hit');
check('no measurement falls back to the skill\'s guess', spectre.traits.hitOrDot === 'hit');
check('playstyle from the skill', totem.traits.playstyle === 'totem' && spectre.traits.playstyle === 'minion');
check('proven in a past league', totem.provenLeagues.join() === 'Oldleague' && occultistOrb.provenLeagues.length === 0);

// ---------- answering ----------
check('no answers keep every archetype', engine.remainingArchetypes(archetypes, {}).length === 5);
const witchCold = engine.remainingArchetypes(archetypes, { class: 'Witch', damage: 'cold' });
check('answers filter together', witchCold.length === 2 && witchCold.every(archetype => archetype.skill === 'Winter Orb'));
const ascendancyOptions = engine.optionsFor('ascendancy', archetypes, { class: 'Witch' });
const hierophantOption = ascendancyOptions.find(option => option.value === 'Hierophant');
check('a ruled-out option stays listed with nothing left', hierophantOption && hierophantOption.archetypes === 0);
let optionCharacters = 0;
for (const option of ascendancyOptions) {
  optionCharacters += option.characters;
}
check('single-valued options add up to the remaining players', optionCharacters === 900 + 600 + 200 + 100, 'got ' + optionCharacters);
check('options are sorted by players', ascendancyOptions[0].value === 'Occultist', ascendancyOptions[0].value);
check('a question ignores its own answer when listing options',
  engine.optionsFor('class', archetypes, { class: 'Witch' }).find(option => option.value === 'Templar').archetypes === 1);
const kept = engine.consistentAnswers(archetypes, { class: 'Templar', ascendancy: 'Occultist', damage: 'fire' });
check('answers that no longer fit are dropped, later ones kept', kept.class === 'Templar' && kept.ascendancy === undefined && kept.damage === 'fire',
  JSON.stringify(kept));
check('next question skips answered ones', engine.nextQuestion({ class: 'Witch' }).id === 'ascendancy');

// ---------- ranking ----------
const ranked = engine.rankArchetypes(archetypes);
check('ranking by share', ranked[0].id === 'Occultist / Winter Orb', ranked[0].id);
check('a proven league adds a quarter', Math.abs(engine.scoreOf(totem) - 0.03 * 1.25) < 1e-12);
const rankedAgain = engine.rankArchetypes([...archetypes].reverse());
check('ranking is stable whatever the input order', ranked.map(archetype => archetype.id).join() === rankedAgain.map(archetype => archetype.id).join());

// ---------- prices ----------
const prices = { Mageblood: 30000, 'Cheap Ring': 50 };
engine.priceArchetypes(archetypes, name => prices[name] ?? null, 200);
check('cost is price times share', occultistOrb.cost.chaos === 15000 && occultistOrb.cost.divines === 75, JSON.stringify(occultistOrb.cost));
check('unpriced uniques are counted as unpriced', occultistOrb.cost.unpricedUniques === 1);
check('budget bands', occultistOrb.traits.budget === 'expensive' && elementalistOrb.traits.budget === 'cheap', occultistOrb.traits.budget + ' ' + elementalistOrb.traits.budget);
check('no uniques costs nothing', totem.cost.chaos === 0 && totem.traits.budget === 'cheap');

// ---------- the spin wheel ----------
const firstSpin = engine.spinWheel(archetypes, {}, engine.mulberry32(42));
const secondSpin = engine.spinWheel(archetypes, {}, engine.mulberry32(42));
check('a seeded spin repeats', firstSpin.candidates.map(archetype => archetype.id).join() === secondSpin.candidates.map(archetype => archetype.id).join()
  && firstSpin.winnerIndex === secondSpin.winnerIndex);
check('the wheel holds only niche, playable builds', firstSpin.nicheOnly && firstSpin.candidates.every(engine.isNicheButPlayable));
check('a low-EHP build is not playable', !engine.isNicheButPlayable(righteousFire));
check('the winner is one of the candidates', firstSpin.winnerIndex >= 0 && firstSpin.winnerIndex < firstSpin.candidates.length);
const noNiche = engine.spinWheel(archetypes, { ascendancy: 'Elementalist', damage: 'fire' }, engine.mulberry32(1));
check('with no niche build the wheel falls back and says so', !noNiche.nicheOnly && noNiche.candidates.length === 1);
const nothing = engine.spinWheel(archetypes, { class: 'Templar', damage: 'cold' }, engine.mulberry32(1));
check('answers that leave nothing give an empty wheel', nothing.candidates.length === 0 && nothing.winnerIndex === -1);

// ---------- links and the random generator ----------
const answers = { class: 'Witch', damage: 'cold', ascendancy: 'Occultist' };
const encoded = engine.encodeAnswers(answers);
check('answers encode in question order', encoded === 'class:Witch,ascendancy:Occultist,damage:cold', encoded);
check('answers decode back', JSON.stringify(engine.decodeAnswers(encoded)) === JSON.stringify({ class: 'Witch', ascendancy: 'Occultist', damage: 'cold' }));
check('unknown questions in a link are ignored', Object.keys(engine.decodeAnswers('nonsense:1,class:Witch')).join() === 'class');
check('a name with a comma survives', engine.decodeAnswers(engine.encodeAnswers({ ascendancy: 'A, B' })).ascendancy === 'A, B');
const ours = engine.mulberry32(12345);
const crafts = craftEngine.mulberry32(12345);
let sameNumbers = true;
for (let index = 0; index < 1000; index += 1) {
  if (ours() !== crafts()) {
    sameNumbers = false;
  }
}
check('mulberry32 matches public/craft.js', sameNumbers);

// ---------- the real data, when built ----------
const buildsDirectory = path.join(root, 'public', 'data', 'builds');
const leaguesFile = path.join(buildsDirectory, 'leagues-poe1.json');
if (fs.existsSync(leaguesFile)) {
  const leagues = JSON.parse(fs.readFileSync(leaguesFile, 'utf8')).leagues;
  const realGame = JSON.parse(fs.readFileSync(path.join(buildsDirectory, 'game-poe1.json'), 'utf8'));
  const currentLeague = leagues.find(league => league.current);
  check('the real data has a running league', !!currentLeague);
  if (currentLeague) {
    const realCurrent = JSON.parse(fs.readFileSync(path.join(buildsDirectory, currentLeague.file), 'utf8'));
    const realPast = [];
    for (const league of leagues) {
      if (!league.current) {
        realPast.push(JSON.parse(fs.readFileSync(path.join(buildsDirectory, league.file), 'utf8')));
      }
    }
    const realArchetypes = engine.buildArchetypes(realGame, realCurrent, realPast);
    check('real: archetypes to offer', realArchetypes.length >= 50, 'got ' + realArchetypes.length);
    const defencesSampled = realArchetypes.some(archetype => archetype.defences && archetype.defences.sampled);
    for (const question of engine.QUESTIONS) {
      if (question.id === 'budget') {
        continue; // priced in the browser
      }
      if (question.id === 'layer' && !defencesSampled) {
        // Defence layers need characters opened (off by default, poe.ninja rate limits it); the tab skips the question.
        check('real: no defences sampled, so the layer question is skipped', engine.optionsFor('layer', realArchetypes, {}).length < 2);
        continue;
      }
      const options = engine.optionsFor(question.id, realArchetypes, {});
      check('real: ' + question.id + ' has a choice', options.length >= 2, 'got ' + options.map(option => option.value).join());
    }
    const realSpin = engine.spinWheel(realArchetypes, {}, engine.mulberry32(7));
    check('real: the wheel finds niche builds', realSpin.nicheOnly && realSpin.candidates.length > 0, 'got ' + realSpin.candidates.length);
  }
} else {
  console.log('(no public/data/builds yet: run npm run builds:build for the real-data checks)');
}

// ---------- the generator (public/buildgen.js) ----------
const generator = await import(pathToFileURL(path.join(root, 'public', 'buildgen.js')).href);

// Support rules: GGG's postfix expressions, the way Path of Building reads them.
const spellAndTotemable = ['Spell', 'Totemable', 'AND'];
check('rules: AND needs both types', generator.typeExpressionMatches(spellAndTotemable, new Set(['Spell', 'Totemable'])));
check('rules: AND fails with one type', !generator.typeExpressionMatches(spellAndTotemable, new Set(['Spell'])));
check('rules: a plain list means any of them', generator.typeExpressionMatches(['Attack', 'Spell'], new Set(['Spell'])));
check('rules: NOT flips a match', !generator.typeExpressionMatches(['Spell', 'NOT'], new Set(['Spell'])));

function supportFixture(name, allowed, added = [], excluded = [], extra = {}) {
  return { name, allowed, added, excluded, addedMinion: [], gemsOnly: false, ignoreMinionTypes: false, weapons: [], effects: [], ...extra };
}
const spellTotem = supportFixture('Spell Totem Support', spellAndTotemable, ['SummonsTotem']);
const multipleTotems = supportFixture('Multiple Totems Support', ['SummonsTotem']);
const meleeOnly = supportFixture('Melee Physical Damage Support', ['Melee']);
const fixtureSpell = { name: 'Fixture Bolt', types: ['Spell', 'Totemable', 'Damage'], minionTypes: [] };
check('rules: Multiple Totems does not fit a plain spell',
  generator.supportFits(multipleTotems, generator.typesWithSupports(fixtureSpell, []), new Set(), true) === null);
check('rules: Spell Totem makes the spell a totem skill, so Multiple Totems fits',
  generator.supportFits(multipleTotems, generator.typesWithSupports(fixtureSpell, [spellTotem]), new Set(), true) === 'skill');
check('rules: a melee support reaches a summoner\'s minions only',
  generator.supportFits(meleeOnly, new Set(['Spell', 'CreatesMinion']), new Set(['Attack', 'Melee']), true) === 'minion');
check('rules: excluded types win over allowed ones',
  generator.supportFits(supportFixture('Echo', ['Spell'], [], ['SummonsTotem']), new Set(['Spell', 'SummonsTotem']), new Set(), true) === null);

const mechanicsFile = path.join(buildsDirectory, 'mechanics-poe1.json');
const generatedFile = path.join(buildsDirectory, 'generated-poe1.json');
if (fs.existsSync(mechanicsFile) && fs.existsSync(generatedFile)) {
  const index = generator.prepareMechanics(JSON.parse(fs.readFileSync(mechanicsFile, 'utf8')));
  const generated = JSON.parse(fs.readFileSync(generatedFile, 'utf8'));
  const named = (list, name) => list.find(entry => entry.name === name);

  // Affliction's Wildwood ascendancies (back in the Phrecia event) sit in the tree export beside the bloodlines but
  // were only playable in those leagues (LEAGUE_ONLY_ALTERNATE_ASCENDANCIES in scripts/build_sources.py).
  const leagueOnly = ['Warden of the Maji', 'Warlock of the Mists', 'Wildwood Primalist'];
  const rawMechanics = JSON.parse(fs.readFileSync(mechanicsFile, 'utf8'));
  const leagueOnlyInData = leagueOnly.filter(name => rawMechanics.bloodlines && rawMechanics.bloodlines[name]);
  check('data: no league-only alternate ascendancy is a bloodline', leagueOnlyInData.length === 0, leagueOnlyInData.join(', '));
  const buildsWithLeagueOnly = generated.builds.filter(build => leagueOnly.includes(build.bloodline));
  check('generator: no build takes a league-only alternate ascendancy', buildsWithLeagueOnly.length === 0,
    `${buildsWithLeagueOnly.length} builds, e.g. ${buildsWithLeagueOnly[0]?.skill} ${buildsWithLeagueOnly[0]?.ascendancy} with ${buildsWithLeagueOnly[0]?.bloodline}`);

  // Dance with Death makes enemies' crits lucky; a build takes it only beside immunity to extra crit damage.
  const critImmune = new Set(index.uniques.filter(unique => unique.effects.some(effect => effect.stat === 'noExtraCritDamage')).map(unique => unique.name));
  check('data: The Brass Dome reads as immune to extra crit damage', critImmune.has('The Brass Dome'), [...critImmune].join(', '));
  const takesDanceWithDeath = build => (build.keystones || []).includes('Dance with Death')
    || (build.treeJewels || []).some(jewel => jewel.includes('Dance with Death'));
  // The other answer: an Animated Guardian in Garb of the Ephemeral (Nearby Enemies cannot deal Critical Strikes).
  const guardianBuff = index.buffs.find(buff => buff.kind === 'guardian');
  check('data: the Animated Guardian in Garb of the Ephemeral is a buff', guardianBuff && guardianBuff.effects.some(effect => effect.stat === 'neverCrit' && effect.subject === 'enemy'));
  const garb = index.uniques.find(unique => unique.name === 'Garb of the Ephemeral');
  check('data: Garb of the Ephemeral worn needs its +600 Strength and Intelligence', garb && garb.requirements.str >= 600 && garb.requirements.int >= 600, JSON.stringify(garb?.requirements));
  const guarded = build => (build.buffs || []).some(name => name.startsWith('Animate Guardian ('));
  const unprotected = generated.builds.filter(build => takesDanceWithDeath(build) && !build.uniques.some(name => critImmune.has(name)) && !guarded(build));
  check('generator: Dance with Death only with immunity to enemy crits', unprotected.length === 0,
    `${unprotected.length} builds, e.g. ${unprotected[0]?.skill} ${unprotected[0]?.ascendancy}`);

  // A unique added after the gear was solved takes its slot: the rare item there no longer counts (wornGearItems).
  const gearModuleForSlots = await import(pathToFileURL(path.join(root, 'public', 'buildgear.js')).href);
  const rareItem = slot => ({ slot, key: slot, prefixes: [], suffixes: [] });
  const solvedWithPariah = { weapon: 'shield', uniques: [{ name: 'The Pariah', slot: 'ring' }, { name: 'Haunting Memories', slot: 'amulet' }],
    gear: { level: 'endgame', items: ['helmet', 'amulet', 'ring', 'ring', 'offhand'].map(rareItem) } };
  const wornSlots = gearModuleForSlots.wornGearItems(solvedWithPariah).map(item => item.slot);
  check('gear: a unique ring and amulet push out a rare ring and the rare amulet', JSON.stringify(wornSlots) === JSON.stringify(['helmet', 'ring', 'offhand']), wornSlots.join(', '));
  const slotOfUnique = name => index.uniques.find(unique => unique.name === name)?.slot;
  const doubled = generated.builds.filter(build => {
    const rings = build.uniques.filter(name => slotOfUnique(name) === 'ring').length + (build.gear?.items || []).filter(item => item.slot === 'ring').length;
    const amulets = build.uniques.filter(name => slotOfUnique(name) === 'amulet').length + (build.gear?.items || []).filter(item => item.slot === 'amulet').length;
    return rings > 2 || amulets > 1;
  });
  check('generator: no build wears more than two rings or one amulet', doubled.length === 0, `${doubled.length} builds, e.g. ${doubled[0]?.skill} ${doubled[0]?.ascendancy}`);

  // Every hand is solved: a spell build's on a caster weapon (its spell lines only), an attack build's on its weapon
  // type's endgame base (its local damage, speed and crit as weapon stats).
  const gearFileForWeapons = path.join(root, 'public', 'data', 'craft', 'gear-poe1.json');
  if (fs.existsSync(gearFileForWeapons)) {
    const gearData = JSON.parse(fs.readFileSync(gearFileForWeapons, 'utf8'));
    const weaponBases = Object.entries(gearData.bases).filter(([key]) => key.startsWith('weapon:') && !key.startsWith('weapon:attack-'));
    check('gear data: caster weapons for wand, rune dagger, sceptre and staff', weaponBases.length === 4, weaponBases.map(([key]) => key).join(', '));
    const attackBases = Object.entries(gearData.bases).filter(([key]) => key.startsWith('weapon:attack-'));
    const attackTypes = attackBases.map(([, base]) => base.type).sort().join(', ');
    check('gear data: an attack weapon for every weapon type', attackTypes === 'axe, bow, claw, dagger, mace, staff, sword, twoHandAxe, twoHandMace, twoHandSword, wand', attackTypes);
    const weaponStats = new Set();
    for (const [, base] of attackBases) {
      for (const mod of base.mods) {
        for (const effect of mod.tiers[mod.tiers.length - 1][2]) {
          if (effect.local) {
            weaponStats.add(effect.stat + ' ' + effect.kind);
          }
        }
      }
    }
    check('gear data: attack weapons keep their physical damage, speed and crit', ['weaponPhysical increased', 'weaponPhysical flat', 'weaponAttackSpeed increased', 'weaponCrit increased'].every(stat => weaponStats.has(stat)),
      [...weaponStats].join(', '));
    const attackLines = [];
    for (const [, base] of weaponBases) {
      for (const mod of base.mods) {
        // A mod that is only the weapon's own attack line is left out; a hybrid (an essence's "Socketed Gems are
        // Supported by ..., #% increased Physical Damage") keeps its other line, never the attack one.
        const onlyAttackLine = !mod.text.includes(', ')
          && /increased Physical Damage$|increased Attack Speed$|Life per Enemy Hit$|^\+# to Accuracy Rating$/.test(mod.text);
        const attackEffect = mod.tiers.some(tier => tier[2].some(effect => !effect.subject && !effect.condition
          && ((effect.stat === 'attackSpeed' && !(effect.tags || []).length) || (effect.stat === 'damage' && (effect.tags || []).join() === 'physical' && effect.kind === 'increased'))
          && /increased (Physical Damage|Attack Speed)(,|$)/.test(mod.text) && !/Global/.test(mod.text)));
        if ((onlyAttackLine && mod.tiers.length > 0) || attackEffect) {
          attackLines.push(mod.text);
        }
      }
    }
    check('gear data: caster weapons leave out their own attacks\' lines', attackLines.length === 0, attackLines.join(' | '));
    const gearIndex = generator.prepareMechanics(JSON.parse(fs.readFileSync(mechanicsFile, 'utf8')), null, gearData);
    const scoreOf = build => generator.evaluateBuild(build).score;
    const caster = generator.bestBuildFor(named(gearIndex.skills, 'Arc'), named(gearIndex.ascendancies, 'Elementalist'), gearIndex);
    const casterShield = { ...caster.build, weapon: 'shield', uniques: caster.build.uniques.filter(unique => unique.slot !== 'weapon' && unique.slot !== 'offhand') };
    const solvedCaster = gearModuleForSlots.solveGear({ ...casterShield, gear: undefined }, gearIndex.gear, generator.gearEngineFor(scoreOf), 'endgame');
    const casterWeapon = solvedCaster.gear.items.find(item => item.slot === 'weapon');
    check('gear: a spell build with a shield gets a caster weapon', Boolean(casterWeapon), solvedCaster.gear.items.map(item => item.slot).join(', '));
    check('gear: the weapon is labelled by its kind', casterWeapon && /^Weapon: (Wand|Rune Dagger|Sceptre)$/.test(gearModuleForSlots.gearItemLabel(casterWeapon)), casterWeapon && gearModuleForSlots.gearItemLabel(casterWeapon));
    // Planned with wands, a spell build dual wields two caster wands (and counts as dual wielding).
    const casterWands = { ...casterShield, weapon: 'wand' };
    const solvedWands = gearModuleForSlots.solveGear({ ...casterWands, gear: undefined }, gearIndex.gear, generator.gearEngineFor(scoreOf), 'endgame');
    const wands = solvedWands.gear.items.filter(item => item.slot === 'weapon');
    check('gear: a spell build with wands dual wields two caster wands', wands.length === 2 && wands.every(item => item.key === 'weapon:wand'),
      solvedWands.gear.items.map(item => item.key).join(', '));
    check('gear: and no shield', !solvedWands.gear.items.some(item => item.slot === 'offhand'));
    check('generator: dual wands count as dual wielding', generator.evaluateBuild(solvedWands).tags.includes('dualWield'));
    // An attack build holds rare attack weapons in every hand; a better weapon scores better.
    const attacker = generator.bestBuildFor(named(gearIndex.skills, 'Cyclone'), named(gearIndex.ascendancies, 'Slayer'), gearIndex);
    // Set by hand, whatever the plan picks: no uniques, as the rares below need every slot (the gloves for the links too).
    const attackerSupports = ['Ice Bite', 'Added Chaos Damage', 'Impale', 'Additional Accuracy', 'Infused Channelling']
      .map(name => ({ support: named(gearIndex.supports, name + ' Support') }));
    const attackerBuild = { ...attacker.build, weapon: 'sword', supports: attackerSupports, uniques: [], gear: undefined };
    const solvedAttacker = gearModuleForSlots.solveGear(attackerBuild, gearIndex.gear, generator.gearEngineFor(scoreOf), 'endgame');
    const swords = solvedAttacker.gear.items.filter(item => item.slot === 'weapon');
    check('gear: a one-handed attack build dual wields two rare swords', swords.length === 2 && swords.every(item => item.key === 'weapon:attack-sword'),
      solvedAttacker.gear.items.map(item => item.key).join(', '));
    check('gear: an attack weapon is labelled by its kind', swords.length > 0 && gearModuleForSlots.gearItemLabel(swords[0]) === 'Weapon: Sword', swords[0] && gearModuleForSlots.gearItemLabel(swords[0]));
    const factors = gearModuleForSlots.solvedWeaponFactors(solvedAttacker);
    check('gear: solved swords are weighed against the reference rare', factors && factors.damage > 0.5 && factors.damage < 3, JSON.stringify(factors));
    const bareSwords = { ...solvedAttacker, gear: { ...solvedAttacker.gear, items: solvedAttacker.gear.items.map(item => (item.slot === 'weapon' ? { ...item, prefixes: [], suffixes: [], groups: new Set() } : item)) } };
    check('gear: a bare weapon scores below a solved one', scoreOf(bareSwords) < scoreOf(solvedAttacker), `${scoreOf(bareSwords)} vs ${scoreOf(solvedAttacker)}`);
    await checkFlaskCrafting(gearIndex, caster.build, scoreOf);
    // Every mod source and base item (2026-11-27): the crafter's limits hold on every solved item.
    const influenceSources = new Set((await import(pathToFileURL(path.join(root, 'public', 'definitions.js')).href)).INFLUENCES);
    const placedSources = new Set(['bench', 'essence', 'veiled', 'beast']);
    const limitProblems = [];
    for (const item of [...solvedCaster.gear.items, ...solvedAttacker.gear.items, ...solvedWands.gear.items]) {
      const affixes = [...item.prefixes, ...item.suffixes, ...(item.implicits || [])];
      const influences = new Set(affixes.map(affix => affix.source).filter(source => influenceSources.has(source)));
      const eldritch = affixes.filter(affix => affix.affix === 'r' || affix.affix === 'b');
      const placed = affixes.filter(affix => placedSources.has(affix.source));
      const exp = item.baseItem?.exp || {};
      if (influences.size > 2 && !exp.allInfl) {
        limitProblems.push(item.slot + ': ' + [...influences].join('+'));
      }
      if (eldritch.length > 0 && influences.size > 0) {
        limitProblems.push(item.slot + ': eldritch beside ' + [...influences].join('+'));
      }
      if (placed.length > 2 || new Set(placed.map(affix => affix.source)).size !== placed.length) {
        limitProblems.push(item.slot + ': placed ' + placed.map(affix => affix.source).join(', '));
      }
      if (item.prefixes.length > 3 + (exp.p || 0) || item.suffixes.length > 3 + (exp.s || 0)) {
        limitProblems.push(item.slot + ': ' + item.prefixes.length + ' prefixes, ' + item.suffixes.length + ' suffixes on ' + item.baseItem?.name);
      }
    }
    check('gear: influences, eldritch implicits and crafted mods within the crafter\'s limits', limitProblems.length === 0, limitProblems.join(' | '));
    const stored = gearModuleForSlots.storeGear(gearModuleForSlots.compactGear(solvedCaster.gear));
    const rebuilt = gearModuleForSlots.rebuildGear(stored, gearIndex.gear);
    check('gear: a stored item keeps its base item and scores the same rebuilt',
      rebuilt.items.every((item, position) => item.baseItem?.name === solvedCaster.gear.items[position].baseItem?.name)
      && Math.abs(scoreOf({ ...solvedCaster, gear: rebuilt }) - scoreOf(solvedCaster)) < 1e-9,
      rebuilt.items.map(item => item.baseItem?.name).join(', '));
    const spectreLevel = Object.values(gearData.bases).flatMap(base => base.mods).find(mod => /Level of all Raise Spectre Gems/.test(mod.text));
    check('gear data: "+1 to Level of all Raise Spectre Gems" keeps its skill', !spectreLevel || spectreLevel.tiers.every(tier => tier[2].every(effect => effect.skill === 'Raise Spectre')),
      spectreLevel && JSON.stringify(spectreLevel.tiers[0][2]));
    const solvedBow = gearModuleForSlots.solveGear({ ...attackerBuild, weapon: 'bow' }, gearIndex.gear, generator.gearEngineFor(scoreOf), 'endgame');
    const bowSlots = solvedBow.gear.items.map(item => item.slot).sort().join(', ');
    check('gear: a bow build holds one bow and a quiver', solvedBow.gear.items.filter(item => item.slot === 'weapon').length === 1 && bowSlots.includes('quiver'), bowSlots);
    // A two-handed sword build holds one rare two-handed sword and nothing in the off-hand.
    const twoHandSwordBuild = { ...attackerBuild, weapon: 'twoHandSword' };
    const solvedTwoHander = gearModuleForSlots.solveGear(twoHandSwordBuild, gearIndex.gear, generator.gearEngineFor(scoreOf), 'endgame');
    const twoHandWeapons = solvedTwoHander.gear.items.filter(item => item.slot === 'weapon');
    check('gear: a two-handed sword build holds one rare two-handed sword and no off-hand',
      twoHandWeapons.length === 1 && twoHandWeapons[0].key === 'weapon:attack-twoHandSword' && !solvedTwoHander.gear.items.some(item => item.slot === 'offhand'),
      solvedTwoHander.gear.items.map(item => item.key).join(', '));
    check('generator: a two-handed sword is a sword held in both hands', ['sword', 'twoHand'].every(tag => generator.evaluateBuild(solvedTwoHander).tags.includes(tag))
      && !generator.evaluateBuild(solvedTwoHander).tags.includes('dualWield'));
    // A two-handed unique fills both hands: no rare weapon and no off-hand. (No sword unique had a slot before the
    // wiki's "Two-Handed Sword" category was read as GGG's "Two Hand Sword", so this check was skipped, 2026-11-25.)
    const twoHandedUnique = gearIndex.uniques.find(unique => unique.name === 'Starforge');
    check('uniques: Starforge is a two-handed sword with its own hand', Boolean(twoHandedUnique) && twoHandedUnique.slot === 'weapon' && twoHandedUnique.twoHanded
      && twoHandedUnique.weapon === 'sword' && twoHandedUnique.weaponHand?.physicalIncreased > 300,
      twoHandedUnique && JSON.stringify(twoHandedUnique.weaponHand));
    check('uniques: Starforge\'s increased physical damage is its own, not the character\'s', Boolean(twoHandedUnique) && !twoHandedUnique.effects.some(effect => effect.stat === 'damage' && (effect.value || 0) > 300));
    if (twoHandedUnique) {
      const withTwoHander = gearModuleForSlots.solveGear({ ...twoHandSwordBuild, uniques: [...attackerBuild.uniques, twoHandedUnique] }, gearIndex.gear, generator.gearEngineFor(scoreOf), 'endgame');
      check('gear: a two-handed unique leaves no rare weapon or off-hand', !withTwoHander.gear.items.some(item => item.slot === 'weapon' || item.slot === 'offhand'),
        withTwoHander.gear.items.map(item => item.slot).join(', '));
    }
    // A unique weapon is weighed by its own base and local lines: The Grey Spire has no physical damage lines, so it
    // hits well below the reference rare (it counted as one, with its 350% global damage on top).
    const greySpire = gearIndex.uniques.find(unique => unique.name === 'The Grey Spire');
    const greySpireFactors = greySpire && gearModuleForSlots.solvedWeaponFactors({ ...attackerBuild, weapon: 'staff', uniques: [greySpire] }, null);
    check('uniques: The Grey Spire hits below the reference rare', Boolean(greySpireFactors) && greySpireFactors.damage < 0.6, JSON.stringify(greySpireFactors));
    check('uniques: The Grey Spire\'s implicit block is doubled', Boolean(greySpire) && greySpire.effects.some(effect => effect.stat === 'block' && effect.value === 50));
    checkMultiLinkRares(gearIndex, gearModuleForSlots, attackerBuild, scoreOf);
  }
  // Melee skills plan two-handed swords, axes and maces too, where their weapon rules allow them, and the best
  // two-handed plan reaches the ascendancies even when one-handers lead before the tree.
  const boneshatter = named(index.skills, 'Boneshatter');
  check('generator: Boneshatter may hold two-handed axes and maces', ['twoHandAxe', 'twoHandMace'].every(weapon => generator.weaponChoicesOf(boneshatter).includes(weapon)),
    generator.weaponChoicesOf(boneshatter).join(', '));
  // The weapon base's damage counts: a Karui Chopper out-damages an Imperial Staff, which out-damages a one-handed
  // axe (each weapon was measured against its own bare skill, so every base counted the same, 2026-11-25).
  const offenceWith = weapon => generator.evaluateBuild(generator.planSkill(boneshatter, index, { weapons: [weapon], noStacking: true }).plans[0].build).offence;
  check('generator: a two-handed axe out-damages a staff, and a staff a one-handed axe', offenceWith('twoHandAxe') > offenceWith('staff') && offenceWith('staff') > offenceWith('axe'),
    ['twoHandAxe', 'staff', 'axe'].map(weapon => weapon + ' ' + offenceWith(weapon).toFixed(1)).join(', '));
  const boneshatterPlans = generator.planSkill(boneshatter, index, { noStacking: true }).plans.map(plan => plan.weapon);
  check('generator: a two-handed plan and a one-handed plan are both kept', boneshatterPlans.some(weapon => ['staff', 'twoHandAxe', 'twoHandMace'].includes(weapon))
    && boneshatterPlans.some(weapon => ['axe', 'mace'].includes(weapon)), boneshatterPlans.join(', '));

  // Hidden Potential counts magic items worn; the builds wear none, so it is never worth a jewel socket.
  const withHiddenPotential = generated.builds.filter(build => build.uniques.includes('Hidden Potential'));
  check('generator: no build takes Hidden Potential', withHiddenPotential.length === 0, `${withHiddenPotential.length} builds`);

  // The same question twice gives the same build.
  const arc = named(index.skills, 'Arc');
  const elementalist = named(index.ascendancies, 'Elementalist');
  const firstArc = generator.bestBuildFor(arc, elementalist, index);
  const secondArc = generator.bestBuildFor(arc, elementalist, index);
  const namesOf = result => JSON.stringify([result.build.supports.map(entry => entry.support.name), result.build.notables.map(n => n.name), result.build.uniques.map(u => u.name)]);
  check('generator: deterministic', namesOf(firstArc) === namesOf(secondArc));
  const arcSupports = firstArc.build.supports.map(entry => entry.support.name);
  check('generator: Arc gets lightning supports', arcSupports.some(name => /Lightning/.test(name)), arcSupports.join(', '));

  // Ailments from hits: the ailment's part is the offence with it less the offence without it.
  const ailmentPartOf = build => generator.evaluateBuild(build).offence - generator.evaluateBuild({ ...build, ailment: null }).offence;
  const ignitingFireball = generator.bestBuildFor(named(index.skills, 'Fireball'), elementalist, index, { ailment: 'ignite' }).build;
  const moreCritMultiplier = { name: 'Test crit multiplier', effects: [{ kind: 'flat', stat: 'critMulti', value: 100 }] };
  const igniteBefore = ailmentPartOf(ignitingFireball);
  const igniteAfter = ailmentPartOf({ ...ignitingFireball, keystones: [...ignitingFireball.keystones, moreCritMultiplier] });
  check('ailments: an ignite adds damage to its hit', igniteBefore > 0, String(igniteBefore));
  check('ailments: crit multiplier does not reach the ignite', Math.abs(igniteAfter - igniteBefore) < 1e-9 * igniteBefore,
    `${igniteBefore} before, ${igniteAfter} after`);
  const lacerate = generator.bestBuildFor(named(index.skills, 'Lacerate'), named(index.ascendancies, 'Champion'), index, { ailment: 'bleed' }).build;
  const resolute = named(index.keystones, 'Resolute Technique');
  const perfectAgony = named(index.keystones, 'Perfect Agony');
  check('ailments: Perfect Agony inflicts none without crits', Math.abs(ailmentPartOf({ ...lacerate, keystones: [resolute, perfectAgony] })) < 1e-9);
  const crimsonDance = named(index.keystones, 'Crimson Dance');
  const bleedAlone = ailmentPartOf({ ...lacerate, keystones: [] });
  const bleedsDancing = ailmentPartOf({ ...lacerate, keystones: [crimsonDance] });
  // 60% of the bleeds the hit rate keeps up, never more than 8 (CRIMSON_DANCE_BLEEDS_KEPT), each at 50% less: never
  // more than 4 times one bleed. (The bound was 60% of 8, 2.4 times, which is not the rule: it held only while the
  // plan inflicted fewer than 8; on 2026-12-06 it inflicts 10.7 within their duration and keeps 6.4.)
  check('ailments: Crimson Dance counts the bleeds kept, no more', bleedsDancing <= bleedAlone * 8 * 0.5 + 1e-9,
    `${(bleedsDancing / bleedAlone).toFixed(2)} times one bleed`);

  // "Deal no Elemental Damage" (Brutality): fire gained as extra is lost, so Added Fire adds nothing beside it.
  const plainLacerate = { ...lacerate, ailment: null, keystones: [], supports: [] };
  const brutality = { support: named(index.supports, 'Brutality Support'), via: 'skill' };
  const addedFire = { support: named(index.supports, 'Added Fire Damage Support'), via: 'skill' };
  const brutalOnly = generator.evaluateBuild({ ...plainLacerate, supports: [brutality] }).offence;
  const brutalWithFire = generator.evaluateBuild({ ...plainLacerate, supports: [brutality, addedFire] }).offence;
  check('damage types: Brutality stops the fire Added Fire gives', Math.abs(brutalWithFire - brutalOnly) < 1e-9 * brutalOnly,
    `${brutalOnly} alone, ${brutalWithFire} with Added Fire`);
  check('damage types: Added Fire still helps without Brutality',
    generator.evaluateBuild({ ...plainLacerate, supports: [addedFire] }).offence > generator.evaluateBuild(plainLacerate).offence);

  // Proxies (2026-12-01; scripts/proxy_probe.mjs shows them all): totems, mines and Mirage Archers use the skill with
  // the character's stats, so their number multiplies its damage. The figures are poewiki's at gem level 20.
  const proxyOffence = (skillName, ascendancyName, supports, notables = [], lines = []) => {
    const skill = named(index.skills, skillName);
    const build = generator.rebuildFromNames({ skill: skillName, ascendancy: ascendancyName,
      weapon: generator.weaponChoicesOf(skill)[0] || 'none', supports, notables, keystones: [], uniques: [] }, index);
    build.notables.push(...lines);
    return generator.evaluateBuild(build).offence;
  };
  const near = (value, wanted) => Math.abs(value - wanted) < 0.005;
  const testCastSpeed = { name: 'Test cast speed', effects: [{ kind: 'increased', stat: 'castSpeed', tags: ['spell'], value: 30 }] };
  // One totem by default; Multiple Totems: +2 to the limit, 21% less damage. Its "two instead of one" is per placement.
  const multipleTotems = proxyOffence('Shockwave Totem', 'Hierophant', ['Multiple Totems Support'])
    / proxyOffence('Shockwave Totem', 'Hierophant', []);
  check('proxies: Multiple Totems makes three totems', near(multipleTotems, 3 * 0.79), multipleTotems);
  // Mines: a 0.3 s throw, 10% more throw time per additional mine; Minefield: 4 more mines at 46% less throwing speed.
  const minefield = proxyOffence('Pyroclast Mine', 'Saboteur', ['Minefield Support']) / proxyOffence('Pyroclast Mine', 'Saboteur', []);
  check('proxies: Minefield throws five mines', near(minefield, 5 * 0.54 / 1.4), minefield);
  check('proxies: cast speed doesn\'t throw mines faster',
    near(proxyOffence('Pyroclast Mine', 'Saboteur', [], [], [testCastSpeed]) / proxyOffence('Pyroclast Mine', 'Saboteur', []), 1));
  check('proxies: Trap and Mine Damage reaches a mine build',
    proxyOffence('Pyroclast Mine', 'Saboteur', ['Trap and Mine Damage Support']) > proxyOffence('Pyroclast Mine', 'Saboteur', []));
  // Traps: a 0.6 s throw that only trap throwing speed changes; Multiple Traps: 2 more traps at 52% less damage. A
  // cooldown trap (Seismic Trap, 8 s) spends a use per trap, so past its cooldown more traps and throwing speed add
  // nothing and cooldown recovery adds all it says.
  const testTrapSpeed = { name: 'Test trap speed', effects: [{ kind: 'increased', stat: 'speed', tags: ['trap'], value: 30 }] };
  const testCooldown = { name: 'Test cooldown recovery', effects: [{ kind: 'increased', stat: 'cooldown', value: 100 }] };
  const iceTrap = proxyOffence('Ice Trap', 'Saboteur', []);
  check('proxies: Multiple Traps throws three traps', near(proxyOffence('Ice Trap', 'Saboteur', ['Multiple Traps Support']) / iceTrap, 3 * 0.48));
  check('proxies: cast speed doesn\'t throw traps faster', near(proxyOffence('Ice Trap', 'Saboteur', [], [], [testCastSpeed]) / iceTrap, 1));
  check('proxies: trap throwing speed throws traps faster', near(proxyOffence('Ice Trap', 'Saboteur', [], [], [testTrapSpeed]) / iceTrap, 1.3));
  const seismicTrap = proxyOffence('Seismic Trap', 'Saboteur', []);
  check('proxies: a cooldown trap gets only Multiple Traps\' less damage',
    near(proxyOffence('Seismic Trap', 'Saboteur', ['Multiple Traps Support']) / seismicTrap, 0.48));
  check('proxies: trap throwing speed doesn\'t pass a cooldown',
    near(proxyOffence('Seismic Trap', 'Saboteur', [], [], [testTrapSpeed]) / seismicTrap, 1));
  check('proxies: cooldown recovery throws cooldown traps faster',
    near(proxyOffence('Seismic Trap', 'Saboteur', [], [], [testCooldown]) / seismicTrap, 2));
  // Mirage Archer: one archer with 31% less damage and 60% less attack speed.
  const mirageArcher = proxyOffence('Tornado Shot', 'Deadeye', ['Mirage Archer Support']) / proxyOffence('Tornado Shot', 'Deadeye', []);
  check('proxies: Mirage Archer adds a weaker clone', near(mirageArcher, 1 + 0.69 * 0.4), mirageArcher);
  check('proxies: Occupying Force adds Mirage Archers',
    proxyOffence('Tornado Shot', 'Deadeye', ['Mirage Archer Support'], ['Occupying Force'])
      > proxyOffence('Tornado Shot', 'Deadeye', ['Mirage Archer Support']));

  // Minions: Offerings are buffs on the minions at a share of a fight, minion cast speed reaches only minions that
  // cast, and a spectre is planned as one kind of monster, never with attack and spell supports together.
  const necromancer = named(index.ascendancies, 'Necromancer');
  const fleshOffering = named(index.buffs, 'Flesh Offering');
  const offeringSpeed = fleshOffering && fleshOffering.effects.find(effect => effect.stat === 'attackSpeed');
  check('minions: Flesh Offering is offered as a buff on the minions', Boolean(offeringSpeed) && fleshOffering.kind === 'offering'
    && offeringSpeed.subject === 'minion' && offeringSpeed.value < 30, JSON.stringify(offeringSpeed));
  const zombies = { ...generator.bestBuildFor(named(index.skills, 'Raise Zombie'), necromancer, index).build, buffs: [] };
  check('minions: Flesh Offering speeds up zombies',
    generator.evaluateBuild({ ...zombies, buffs: [fleshOffering] }).offence > generator.evaluateBuild(zombies).offence);
  const minionCastSpeed = { name: 'Test minion cast speed', effects: [{ kind: 'increased', stat: 'castSpeed', value: 50, subject: 'minion' }] };
  const mages = { ...generator.bestBuildFor(named(index.skills, 'Summon Skeletons of Mages'), necromancer, index).build, buffs: [] };
  check('minions: minion cast speed reaches Skeleton Mages',
    generator.evaluateBuild({ ...mages, keystones: [...mages.keystones, minionCastSpeed] }).offence > generator.evaluateBuild(mages).offence);
  check('minions: minion cast speed does not reach zombies',
    generator.evaluateBuild({ ...zombies, keystones: [...zombies.keystones, minionCastSpeed] }).offence === generator.evaluateBuild(zombies).offence);
  const spectre = generator.bestBuildFor(named(index.skills, 'Raise Spectre'), necromancer, index).build;
  const attackSpectreTypes = new Set(['Attack', 'Melee', 'MeleeSingleTarget', 'Damage', 'Area', 'Projectile']);
  const spellSpectreTypes = new Set(['Spell', 'Damage', 'Area', 'Projectile']);
  let attackOnlySupports = 0;
  let spellOnlySupports = 0;
  for (const entry of spectre.supports) {
    if (entry.via !== 'minion') {
      continue;
    }
    const fitsAttack = generator.supportFits(entry.support, new Set(), attackSpectreTypes, true) !== null;
    const fitsSpell = generator.supportFits(entry.support, new Set(), spellSpectreTypes, true) !== null;
    if (fitsAttack && !fitsSpell) {
      attackOnlySupports += 1;
    }
    if (fitsSpell && !fitsAttack) {
      spellOnlySupports += 1;
    }
  }
  check('minions: a spectre has attack supports or spell supports, not both', attackOnlySupports === 0 || spellOnlySupports === 0,
    spectre.supports.map(entry => entry.support.name).join(', '));

  // Spectre counts (2026-11-29): the gem keeps 2 at level 20 and 3 from level 25 (poedb's table), Wraithlord adds one
  // per Ghastly Eye in its four sockets, Congregation multiplies the lot and the game rounds down, and the damage and
  // the "per Raised Spectre" lines grow with the count.
  const raiseSpectre = named(index.skills, 'Raise Spectre');
  const wraithlord = named(index.uniques, 'Wraithlord');
  const bonemeld = named(index.uniques, 'Bonemeld');
  const congregation = named(index.supports, 'Congregation Support');
  const umbralArmy = (index.bloodlineNotables || []).find(notable => notable.name === 'Umbral Army');
  const bareSpectres = { skill: raiseSpectre, ascendancy: necromancer, weapon: 'none', ailment: null, supports: [], notables: [], keystones: [],
    uniques: [], buffs: [], flasks: [] };
  const countOf = build => generator.buildContext(build).minionCount;
  check('spectres: the gem keeps two at level 20', countOf(bareSpectres).count === 2, JSON.stringify(countOf(bareSpectres)));
  const withWraithlord = { ...bareSpectres, uniques: [wraithlord] };
  // Wraithlord's +(1-2) gem levels read as 1.5: 21.5 levels, still two, plus four from the sockets.
  check('spectres: Wraithlord adds one per abyssal socket', countOf(withWraithlord).count === 6, JSON.stringify(countOf(withWraithlord)));
  const congregated = { ...withWraithlord, supports: [{ support: congregation, via: 'skill' }] };
  // 6 x 1.38 = 8.28, kept as 8.
  check('spectres: Congregation multiplies the count, rounded down', countOf(congregated).count === 8, JSON.stringify(countOf(congregated)));
  check('spectres: more spectres deal more damage', generator.evaluateBuild(congregated).offence > generator.evaluateBuild(withWraithlord).offence * 1.25);
  check('spectres: Wraithlord is for spectre builds only', !generator.canAddUnique(zombies, wraithlord) && generator.canAddUnique(bareSpectres, wraithlord));
  const umbral = { ...congregated, notables: [umbralArmy] };
  // "Increased Defences" grows armour, evasion and energy shield: since chaos goes past energy shield (2026-12-06) the
  // bare build wears life and armour gear, so its energy shield is 0 and the growth is in armour.
  const defencesOf = build => {
    const sheet = generator.evaluateBuild(build).sheet;
    return sheet.armour + sheet.evasion + sheet.energyShield;
  };
  const umbralDefences = defencesOf(umbral);
  const plainDefences = defencesOf(congregated);
  check('spectres: Umbral Army\'s defences grow with the spectres', Boolean(umbralArmy) && umbralDefences > plainDefences,
    `${Math.round(umbralDefences)} vs ${Math.round(plainDefences)}`);
  check('spectres: Umbral Army gives a zombie build nothing from spectres',
    generator.evaluateBuild({ ...zombies, notables: [umbralArmy] }).energyShield === generator.evaluateBuild({ ...zombies, notables: [] }).energyShield);
  // Bonemeld's "-2% to all Resistances per Minion" read with no element until 2026-11-29, so it cost nothing. Chaos
  // resistance isn't capped by gear, so it shows the loss: 2% for each of the eight spectres.
  const chaosOf = build => generator.evaluateBuild(build).sheet.resistances.chaos;
  const bonemeldChaosLoss = chaosOf({ ...congregated, uniques: [wraithlord] }) - chaosOf({ ...congregated, uniques: [wraithlord, bonemeld] });
  check('spectres: Bonemeld costs resistance per spectre', Math.abs(bonemeldChaosLoss - 2 * 8) < 0.5, 'lost ' + bonemeldChaosLoss);

  // Named spectres: the Wretched Defiler is a lightning spell spectre; the Perfect Spirit of Fortune takes a slot,
  // gives its Wrath and lucky lightning, and never sits beside your own Wrath.
  const defiler = { ...congregated, spectreMonster: 'Wretched Defiler' };
  check('spectres: the Wretched Defiler deals lightning', generator.evaluateBuild(defiler).shares.lightning === 1,
    JSON.stringify(generator.evaluateBuild(defiler).shares));
  // The Azmeri Hydra: a bow-attack spectre, half its physical damage converted to cold (poedb).
  const hydra = { ...congregated, spectreMonster: 'Hydra' };
  const hydraShares = generator.evaluateBuild(hydra).shares;
  check('spectres: the Hydra deals half physical, half cold', Math.abs(hydraShares.physical - 0.5) < 1e-9 && Math.abs(hydraShares.cold - 0.5) < 1e-9,
    JSON.stringify(hydraShares));
  const fortune = named(index.buffs, 'Perfect Spirit of Fortune');
  const ownWrath = named(index.buffs, 'Wrath');
  check('spectres: Spirit of Fortune is a support spectre', Boolean(fortune) && fortune.spectreSlots === 1 && generator.canAddBuff(defiler, fortune));
  check('spectres: Spirit of Fortune never beside your Wrath', !generator.canAddBuff({ ...defiler, buffs: [ownWrath] }, fortune)
    && !generator.canAddBuff({ ...defiler, buffs: [fortune] }, ownWrath));
  check('spectres: a support spectre is not offered to other minions', !generator.canAddBuff(zombies, fortune));
  const withFortune = { ...defiler, buffs: [fortune] };
  check('spectres: Spirit of Fortune pays for its slot on lightning spectres', generator.evaluateBuild(withFortune).offence > generator.evaluateBuild(defiler).offence,
    `${generator.evaluateBuild(withFortune).offence} vs ${generator.evaluateBuild(defiler).offence}`);

  // Abyss jewels: each abyssal socket of a worn unique gets a planned jewel, Darkness Enthroned's at its increased
  // effect; the design is stored and rebuilt by its mods' text.
  const darknessEnthroned = named(index.uniques, 'Darkness Enthroned');
  const planned = generator.bestBuildFor(raiseSpectre, necromancer, index).build;
  const plannedJewels = planned.abyssJewels || [];
  const wearsWraithlord = planned.uniques.some(unique => unique.name === 'Wraithlord');
  check('abyss jewels: a worn Wraithlord gets four planned Ghastly Eyes', !wearsWraithlord
    || plannedJewels.some(jewel => jewel.unique === 'Wraithlord' && jewel.count === 4 && jewel.base === 'Ghastly Eye Jewel'),
    JSON.stringify(plannedJewels.map(jewel => [jewel.unique, jewel.count, jewel.base])));
  const storedSpectres = generator.compactBuild(planned, generator.evaluateBuild(planned));
  const rebuiltSpectres = generator.rebuildFromNames(storedSpectres, index);
  check('abyss jewels and spectre monster survive storing', Boolean(rebuiltSpectres)
    && Math.abs(generator.evaluateBuild(rebuiltSpectres).score - generator.evaluateBuild(planned).score) < 1e-9,
    `${storedSpectres.spectreMonster} ${JSON.stringify(storedSpectres.abyssJewel)}`);
  check('abyss jewels: Darkness Enthroned has one socket at increased effect', Boolean(darknessEnthroned) && darknessEnthroned.abyssalSockets === 1
    && darknessEnthroned.effects.some(effect => effect.stat === 'effect:socketedAbyssJewels'));

  // Ruthless: its own ascendancy lines from GGG's ruthless.json (Mindless Aggression is 10% more life and 8% more
  // damage there, 20% and 10% in the main game).
  const ruthlessFile = path.join(buildsDirectory, 'ruthless-poe1.json');
  if (fs.existsSync(ruthlessFile)) {
    const ruthlessIndex = generator.prepareMechanics(generator.ruthlessMechanics(JSON.parse(fs.readFileSync(mechanicsFile, 'utf8')),
      JSON.parse(fs.readFileSync(ruthlessFile, 'utf8'))));
    const ruthlessNecromancer = named(ruthlessIndex.ascendancies, 'Necromancer');
    const ruthlessAggression = named(ruthlessNecromancer.notables, 'Mindless Aggression');
    const mainAggression = named(necromancer.notables, 'Mindless Aggression');
    const moreDamageOf = notable => notable.effects.find(effect => effect.kind === 'more' && effect.stat === 'damage').value;
    check('ruthless: Mindless Aggression is weaker', moreDamageOf(ruthlessAggression) === 8 && moreDamageOf(mainAggression) === 10,
      `${moreDamageOf(ruthlessAggression)} vs ${moreDamageOf(mainAggression)}`);
    check('ruthless: gems and uniques stay the main game\'s', ruthlessIndex.skills.length === index.skills.length && ruthlessIndex.uniques.length === index.uniques.length);
  }

  // Reservation: auras take their share of mana after reservation efficiency, Blood Magic takes it from life, and
  // Mind over Matter only has the unreserved mana to draw on.
  const wrath = named(index.buffs, 'Wrath');
  const reserving = { ...firstArc.build, buffs: [wrath], keystones: [], uniques: [] };
  const reservingEvaluation = generator.evaluateBuild(reserving);
  check('reservation: an aura leaves less mana unreserved', reservingEvaluation.unreservedMana < reservingEvaluation.mana * 0.6,
    `${Math.round(reservingEvaluation.unreservedMana)} of ${Math.round(reservingEvaluation.mana)}`);
  const efficient = { ...reserving, uniques: [named(index.uniques, "Alpha's Howl")] };
  check('reservation: efficiency frees mana', generator.evaluateBuild(efficient).unreservedMana > reservingEvaluation.unreservedMana);
  const bloodMagic = named(index.keystones, 'Blood Magic');
  const onLife = generator.evaluateBuild({ ...reserving, keystones: [bloodMagic] });
  const onLifeNoAura = generator.evaluateBuild({ ...reserving, keystones: [bloodMagic], buffs: [] });
  check('reservation: Blood Magic reserves life and has no mana', onLife.mana === 0 && onLife.life < onLifeNoAura.life * 0.6,
    `${Math.round(onLife.life)} with Wrath, ${Math.round(onLifeNoAura.life)} without`);
  // Eternal Blessing: one aura with no reservation; beside it, only buffs that reserve life.
  const blessedWrath = named(index.buffs, 'Wrath (Eternal Blessing)');
  const herald = named(index.buffs, 'Herald of Thunder');
  const petrified = named(index.buffs, 'Petrified Blood');
  check('blessing: Eternal Blessing aura reserves nothing', Boolean(blessedWrath) && blessedWrath.reservation === 0 && blessedWrath.sockets === 2);
  const blessed = { ...reserving, buffs: [blessedWrath] };
  check('blessing: no mana-reserving buff beside it', !generator.canAddBuff(blessed, herald));
  check('blessing: Petrified Blood (life) beside it', generator.canAddBuff(blessed, petrified));
  check('blessing: not beside the same aura reserved', !generator.canAddBuff({ ...reserving, buffs: [wrath] }, blessedWrath));
  check('blessing: with Blood Magic a herald reserves life beside it', generator.canAddBuff({ ...blessed, keystones: [bloodMagic] }, herald));
  // Flat reservations and Arrogance: Precision reserves a flat amount of mana; on Arrogance it reserves twice that
  // much life instead, so it fits beside an Eternal Blessing aura.
  const precision = named(index.buffs, 'Precision');
  const precisionOnLife = named(index.buffs, 'Precision (Arrogance)');
  check('flat reservation: Precision is offered and reserves flat mana', Boolean(precision) && precision.reservationFlat > 100 && !precision.reservation,
    precision && precision.reservationFlat);
  const withPrecision = generator.evaluateBuild({ ...reserving, buffs: [precision] });
  const withoutAuras = generator.evaluateBuild({ ...reserving, buffs: [] });
  const flatManaTaken = withoutAuras.unreservedMana - withPrecision.unreservedMana;
  check('flat reservation: Precision takes about its flat mana', flatManaTaken > precision.reservationFlat * 0.8 && flatManaTaken <= precision.reservationFlat,
    Math.round(flatManaTaken) + ' mana');
  check('arrogance: Precision on Arrogance reserves life at about twice the amount', Boolean(precisionOnLife) && precisionOnLife.reservesLife
    && Math.abs(precisionOnLife.reservationFlat / precision.reservationFlat - 2.01) < 0.05 && precisionOnLife.sockets === 2);
  check('arrogance: fits beside an Eternal Blessing aura', generator.canAddBuff(blessed, precisionOnLife));
  check('arrogance: the plain Precision does not', !generator.canAddBuff(blessed, precision));
  const precisionLife = generator.evaluateBuild({ ...reserving, buffs: [precisionOnLife] });
  check('arrogance: life goes down, mana stays', precisionLife.life < withoutAuras.life && Math.round(precisionLife.unreservedMana) === Math.round(withoutAuras.unreservedMana),
    `${Math.round(precisionLife.life)} of ${Math.round(withoutAuras.life)} life`);
  // Petrified Blood: life reserved, the rest held at low life, the lower half protected.
  const withPetrified = generator.evaluateBuild({ ...reserving, buffs: [petrified] });
  const withoutBuffs = generator.evaluateBuild({ ...reserving, buffs: [] });
  check('petrified blood: life held at low life', withPetrified.life < withoutBuffs.life * 0.8 && withPetrified.life > withoutBuffs.life * 0.5,
    `${Math.round(withPetrified.life)} of ${Math.round(withoutBuffs.life)}`);

  // Cloudflare Pages takes files up to 25 MiB; the deploy fails on a bigger generated file.
  const generatedBytes = fs.statSync(generatedFile).size;
  check('generator: the generated file fits Cloudflare Pages (25 MiB)', generatedBytes < 25 * 1024 * 1024, generatedBytes + ' bytes');

  // Every stored build is one a character could actually wear.
  let duplicates = 0;
  let impossibleHands = 0;
  let triggerSupports = 0;
  let borrowedTooMany = 0;
  let overReserved = 0;
  let slowingJewels = 0;
  let twoCurses = 0;
  let unreadable = 0;
  for (const stored of generated.builds) {
    for (const field of ['supports', 'notables', 'keystones', 'uniques', 'buffs', 'flasks']) {
      if (new Set(stored[field] || []).size !== (stored[field] || []).length) {
        duplicates += 1;
      }
    }
    const build = generator.rebuildFromNames(stored, index);
    if (!build) {
      unreadable += 1;
      continue;
    }
    if (stored.value && !generator.rebuildFromNames({ ...stored, ...stored.value }, index)) {
      unreadable += 1;
    }
    const twoHanded = build.uniques.some(unique => unique.twoHanded);
    const shield = build.uniques.some(unique => unique.category === 'Shield');
    if (twoHanded && shield) {
      impossibleHands += 1;
    }
    if (build.supports.some(entry => entry.support.trigger)) {
      triggerSupports += 1;
    }
    if (build.ascendancy.notables.length > 12 && build.notables.length > 2) {
      borrowedTooMany += 1;
    }
    let curses = 0;
    for (const buff of build.buffs) {
      if (buff.kind === 'curse') {
        curses += 1;
      }
    }
    // The share after reservation efficiency, stored with the build (public/buildgen.js, RESERVABLE_MANA_PERCENT 100 and
    // RESERVABLE_LIFE_PERCENT 90).
    if ((stored.reserved ?? 0) > 100.05 || (stored.reservedLife ?? 0) > 90.05) {
      overReserved += 1;
    }
    // Transcendent Spirit slows the player for accuracy (2026-12-02): radius jewels that lower movement speed aren't offered.
    if ((stored.treeJewels || []).some(name => name.startsWith('Transcendent Spirit'))) {
      slowingJewels += 1;
    }
    // One, and one more for each passive or item that says so (Whispers of Doom).
    if (curses > generator.curseLimitOf(build)) {
      twoCurses += 1;
    }
  }
  check('generator: every stored build rebuilds from the mechanics file', unreadable === 0, unreadable + ' did not');
  check('generator: no piece twice in a build', duplicates === 0, duplicates + ' builds');
  check('generator: no two-handed weapon with a shield', impossibleHands === 0, impossibleHands + ' builds');
  check('generator: no trigger supports (not modelled yet)', triggerSupports === 0, triggerSupports + ' builds');
  check('generator: Ascendant and Reliquarian take at most two notables', borrowedTooMany === 0, borrowedTooMany + ' builds');
  check('generator: auras and heralds within the reservation budget', overReserved === 0, overReserved + ' builds');
  check('generator: no radius jewel that slows the player', slowingJewels === 0, slowingJewels + ' builds');
  check('generator: no more curses than the build can apply', twoCurses === 0, twoCurses + ' builds');
  // Auras and curses: a fire spell is helped by Flammability, a physical attack by an aura that adds damage to it.
  const fireball = generator.bestBuildFor(named(index.skills, 'Fireball'), named(index.ascendancies, 'Elementalist'), index);
  const fireballBuffs = fireball.build.buffs.map(buff => buff.name);
  check('buffs: Fireball curses with Flammability or Elemental Weakness',
    fireballBuffs.includes('Flammability') || fireballBuffs.includes('Elemental Weakness'), fireballBuffs.join(', '));
  // Mana upkeep: a use costs the gem's cost times each support's multiplier, less with Inspiration; Lifetap pays it
  // with life; a build that reserves the mana one use needs can't use its skill.
  const upkeepArcSkill = named(index.skills, 'Arc');
  const upkeepSupport = name => ({ support: named(index.supports, name) });
  const upkeepArc = { skill: upkeepArcSkill, ascendancy: { name: 'None', baseClass: 'Witch', notables: [] }, weapon: 'none',
    supports: [], notables: [], keystones: [], uniques: [], buffs: [], flasks: [] };
  const upkeepOf = build => generator.evaluateBuild(build).upkeep;
  const bareCost = upkeepOf(upkeepArc).costPerUse;
  const focusedCost = upkeepOf({ ...upkeepArc, supports: [upkeepSupport('Elemental Focus Support')] }).costPerUse;
  const inspiredCost = upkeepOf({ ...upkeepArc, supports: [upkeepSupport('Inspiration Support')] }).costPerUse;
  check('upkeep: Arc costs its gem cost', Math.abs(bareCost - upkeepArcSkill.cost.amount) < 0.01, bareCost.toFixed(1) + ' for ' + upkeepArcSkill.cost.amount);
  check('upkeep: a support multiplies the cost (Elemental Focus 130%)', Math.abs(focusedCost / bareCost - 1.3) < 0.01, (focusedCost / bareCost).toFixed(3));
  check('upkeep: Inspiration costs less than its multiplier alone', inspiredCost < bareCost * 1.2 * 0.8, (inspiredCost / bareCost).toFixed(3));
  check('upkeep: Lifetap pays with life', upkeepOf({ ...upkeepArc, supports: [upkeepSupport('Lifetap Support')] }).paidWith === 'life');
  const upkeepReservedArc = { ...upkeepArc, buffs: index.buffs.filter(buff => ['Hatred', 'Wrath'].includes(buff.name)) };
  upkeepReservedArc.buffs.push({ name: 'Test aura', kind: 'aura', reservation: 20, effects: [] });
  check('upkeep: a skill whose one use costs more than the unreserved mana can\'t be used', upkeepOf(upkeepReservedArc).share < 0.05,
    upkeepOf(upkeepReservedArc).share.toFixed(3));
  // Chaos damage goes past energy shield (2026-12-05): a low-life character with a big energy shield is one chaos hit
  // from death unless a line keeps chaos on the energy shield (Shavronne's Wrappings) or it takes Chaos Inoculation.
  const shieldLine = { kind: 'flat', stat: 'energyShield', tags: [], value: 9000, subject: 'self', condition: null };
  const shieldedArc = { ...upkeepArc, uniques: [{ name: 'Test energy shield', effects: [shieldLine] }] };
  const protectedArc = { ...upkeepArc, uniques: [{ name: 'Test energy shield', effects: [shieldLine,
    { kind: 'flat', stat: 'chaosEsProtected', tags: [], value: 100, subject: 'self', condition: null }] }] };
  const shieldedEhp = generator.evaluateBuild(shieldedArc).ehp;
  const protectedEhp = generator.evaluateBuild(protectedArc).ehp;
  check('defence: chaos going past energy shield leaves a low-life energy shield build far less ready',
    shieldedEhp < protectedEhp * 0.5, Math.round(shieldedEhp) + ' against ' + Math.round(protectedEhp) + ' with chaos kept on energy shield');
  // Weapons: a skill usable with many weapons gets only the held weapon's tree lines (a staff block line does
  // nothing for a sword Cyclone).
  const cyclone = generator.bestBuildFor(named(index.skills, 'Cyclone'), named(index.ascendancies, 'Gladiator'), index).build;
  const otherWeapon = cyclone.weapon === 'staff' ? 'sword' : 'staff';
  const staffBlock = { name: 'Test staff block', effects: [{ kind: 'flat', stat: 'block', value: 30, requires: [otherWeapon] }] };
  const withStaffBlock = { ...cyclone, notables: [...cyclone.notables, staffBlock] };
  check('weapons: another weapon\'s lines do nothing', generator.evaluateBuild(withStaffBlock).ehp === generator.evaluateBuild(cyclone).ehp,
    cyclone.weapon + ' build, ' + otherWeapon + ' line');
  // A skill a unique gives (Soulwrest's Phantasms): every build wears the unique, the supports are its six-link, and
  // gem levels don't reach the skill.
  const phantasm = named(index.skills, 'Summon Phantasm (Soulwrest)');
  check('unique skill: Soulwrest\'s Phantasms are a main skill', Boolean(phantasm && phantasm.main && phantasm.grantingUnique));
  if (phantasm) {
    const necromancer = named(index.ascendancies, 'Necromancer');
    const phantasmBuild = generator.bestBuildFor(phantasm, necromancer, index).build;
    check('unique skill: the build wears Soulwrest', phantasmBuild.uniques.some(unique => unique.name === 'Soulwrest'),
      phantasmBuild.uniques.map(unique => unique.name).join(', '));
    check('unique skill: five supports in the staff', phantasmBuild.weapon === 'staff' && generator.linkedSupports(phantasmBuild).length === 5,
      phantasmBuild.weapon + ', ' + generator.linkedSupports(phantasmBuild).length);
    const levelLine = { name: 'Test gem levels', effects: [{ kind: 'level', stat: 'gemLevel', value: 3, subject: 'minion', tags: ['minion'] }] };
    check('unique skill: gem levels don\'t reach it',
      generator.evaluateBuild({ ...phantasmBuild, notables: [...phantasmBuild.notables, levelLine] }).offence === generator.evaluateBuild(phantasmBuild).offence);
    const rebuilt = generator.rebuildFromNames({ skill: phantasm.name, ascendancy: 'Necromancer', weapon: 'staff',
      supports: [], notables: [], keystones: [], uniques: ['Soulwrest'] }, index);
    check('unique skill: a stored build keeps one Soulwrest', rebuilt.uniques.filter(unique => unique.name === 'Soulwrest').length === 1);
    // Unholy Might is one buff: Command of the Pit's chance to gain it adds nothing beside Unnatural Strength.
    const commandOfThePit = named(index.uniques, 'Command of the Pit (Has 2 Abyssal Sockets)');
    const unnaturalStrength = named(necromancer.notables, 'Unnatural Strength');
    const bare = { ...phantasmBuild, supports: [], uniques: [phantasm.grantingUnique], notables: [] };
    const withStrength = { ...bare, notables: [unnaturalStrength] };
    const withBoth = { ...withStrength, uniques: [...bare.uniques, commandOfThePit] };
    // 85%: each Phantasm has the buff that share of the time (minionUnholyMightOnHit).
    check('unholy might: Phantasms (spells) convert to chaos with Command of the Pit',
      Math.abs(generator.evaluateBuild({ ...bare, uniques: [...bare.uniques, commandOfThePit] }).shares.chaos - 0.85) < 1e-9);
    check('unholy might: a chance to gain it adds nothing when minions always have it',
      Math.abs(generator.evaluateBuild(withBoth).offence / generator.evaluateBuild(withStrength).offence - 1) < 1e-9,
      generator.evaluateBuild(withBoth).offence + ' vs ' + generator.evaluateBuild(withStrength).offence);
    const raiseZombie = named(index.skills, 'Raise Zombie');
    if (raiseZombie) {
      const zombies = { ...bare, skill: raiseZombie, weapon: 'none', uniques: [commandOfThePit] };
      check('unholy might: Command of the Pit doesn\'t reach minions that attack', generator.evaluateBuild(zombies).shares.chaos === 0);
    }
  }
  // A unique the wiki lists in several current versions is one unique per version (scripts/build_sources.py), and a
  // build wears only one of them.
  const lightpoacherOne = named(index.uniques, 'Lightpoacher (Has 1 Abyssal Socket)');
  const lightpoacherTwo = named(index.uniques, 'Lightpoacher (Has 2 Abyssal Sockets)');
  check('unique versions: Lightpoacher with one and with two abyssal sockets',
    lightpoacherOne && lightpoacherTwo && lightpoacherOne.abyssalSockets === 1 && lightpoacherTwo.abyssalSockets === 2);
  check('unique versions: Atziri\'s Splendour in its nine defence versions',
    index.uniques.filter(unique => unique.baseName === 'Atziri\'s Splendour').length === 9);
  if (lightpoacherOne && lightpoacherTwo) {
    const wearingOne = { ...generator.bestBuildFor(named(index.skills, 'Fireball'), index.ascendancies[0], index).build, uniques: [lightpoacherOne] };
    check('unique versions: a build wears one version of an item', !generator.canAddUnique(wearingOne, lightpoacherTwo));
  }
  // Elemental Focus: the main skill inflicts no elemental ailment, so "against Shocked Enemies" needs another source.
  const elementalFocus = named(index.supports, 'Elemental Focus Support');
  const sparkSkill = named(index.skills, 'Spark');
  if (elementalFocus && sparkSkill) {
    const bareSpark = { ...generator.bestBuildFor(sparkSkill, named(index.ascendancies, 'Elementalist'), index).build,
      supports: [], notables: [], keystones: [], uniques: [], buffs: [], flasks: [], tree: null, gear: undefined, anointment: null };
    const againstShocked = { name: 'Test shocked', effects: [{ kind: 'more', stat: 'damage', tags: [], value: 50, condition: 'enemyShocked' }] };
    const focused = { ...bareSpark, supports: [{ support: elementalFocus, via: 'skill' }] };
    const gainOf = build => generator.evaluateBuild({ ...build, notables: [againstShocked] }).offence / generator.evaluateBuild(build).offence;
    check('elemental focus: the skill\'s own shocks count without it', gainOf(bareSpark) > 1.1, String(gainOf(bareSpark)));
    check('elemental focus: no shocks of its own with it', Math.abs(gainOf(focused) - 1) < 1e-9, String(gainOf(focused)));
    const shocker = { name: 'Test shock source', effects: [{ kind: 'flag', stat: 'shockSource', tags: [], value: null }] };
    const withSource = { ...focused, keystones: [shocker] };
    check('elemental focus: another source shocks again', gainOf(withSource) > 1.1, String(gainOf(withSource)));
  }
  // Doppelgänger Guise is worn Sane (less damage taken) or Insane (more crit chance), each in full.
  const guiseSane = named(index.uniques, 'Doppelgänger Guise (Sane)');
  const guiseInsane = named(index.uniques, 'Doppelgänger Guise (Insane)');
  if (guiseSane && guiseInsane) {
    const bareGuise = { ...generator.bestBuildFor(named(index.skills, 'Fireball'), named(index.ascendancies, 'Elementalist'), index).build,
      uniques: [], tree: null, gear: undefined, anointment: null };
    const saneDefence = generator.evaluateBuild({ ...bareGuise, uniques: [guiseSane] }).defence;
    const insaneDefence = generator.evaluateBuild({ ...bareGuise, uniques: [guiseInsane] }).defence;
    check('doppelganger: Sane defends more than Insane', saneDefence > insaneDefence * 1.2, saneDefence + ' vs ' + insaneDefence);
    check('doppelganger: one stance at a time', !generator.canAddUnique({ ...bareGuise, uniques: [guiseSane] }, guiseInsane));
  }
  // Runegraft of Treachery: your auras reach enemies, who hit harder (Hatred) and resist more (Purity of Elements).
  const treachery = named(index.runegrafts || [], 'Runegraft of Treachery');
  const hatred = named(index.buffs, 'Hatred');
  const purity = named(index.buffs, 'Purity of Elements');
  if (treachery && hatred && purity) {
    const auraBase = { ...generator.bestBuildFor(named(index.skills, 'Fireball'), named(index.ascendancies, 'Elementalist'), index).build,
      buffs: [], tree: null, gear: undefined, anointment: null, runegrafts: [] };
    const graft = { name: treachery.name, masteryId: 'test', mastery: 'Test', effects: treachery.effects };
    const withHatred = { ...auraBase, buffs: [hatred] };
    const defenceOf = build => generator.evaluateBuild(build).defence;
    check('treachery: Hatred on enemies makes them hit harder', defenceOf({ ...withHatred, runegrafts: [graft] }) < defenceOf(withHatred),
      defenceOf({ ...withHatred, runegrafts: [graft] }) + ' vs ' + defenceOf(withHatred));
    const withPurity = { ...auraBase, buffs: [purity] };
    const offenceOf = build => generator.evaluateBuild(build).offence;
    check('treachery: Purity of Elements on enemies raises their resistances', offenceOf({ ...withPurity, runegrafts: [graft] }) < offenceOf(withPurity),
      offenceOf({ ...withPurity, runegrafts: [graft] }) + ' vs ' + offenceOf(withPurity));
  }
  // A skill that never hits inflicts no ailment of its own: Righteous Fire's burning isn't an ignite.
  const righteousFire = named(index.skills, 'Righteous Fire');
  if (righteousFire) {
    const bareFire = { ...generator.bestBuildFor(righteousFire, named(index.ascendancies, 'Chieftain'), index).build,
      supports: [], notables: [], keystones: [], uniques: [], buffs: [], flasks: [], tree: null, gear: undefined, anointment: null };
    const againstIgnited = { name: 'Test ignited', effects: [{ kind: 'more', stat: 'damage', tags: [], value: 50, condition: 'enemyIgnited' }] };
    const fireGain = generator.evaluateBuild({ ...bareFire, notables: [againstIgnited] }).offence / generator.evaluateBuild(bareFire).offence;
    check('ailments: Righteous Fire\'s burning ignites nothing', Math.abs(fireGain - 1) < 1e-9, String(fireGain));
    // A second skill that ignites (Fire Trap in four sockets) puts the ignite on the enemy for it.
    const igniter = index.buffs.find(buff => buff.kind === 'igniter');
    check('igniter: Fire Trap is offered as a four-socket piece', Boolean(igniter) && igniter.sockets === 4 && igniter.reservation === 0);
    if (igniter) {
      const withIgniter = { ...bareFire, buffs: [igniter] };
      const ignitedGain = generator.evaluateBuild({ ...withIgniter, notables: [againstIgnited] }).offence / generator.evaluateBuild(withIgniter).offence;
      check('igniter: against Ignited enemies counts again with it', Math.abs(ignitedGain - 1.4) < 1e-6, String(ignitedGain));
    }
  }
  // The amulet's anointment: a notable the build gets without a point, one the tree hasn't allocated.
  const anointed = generator.bestBuildFor(named(index.skills, 'Fireball'), named(index.ascendancies, 'Elementalist'), index).build;
  check('anointment: a composed build has one', Boolean(anointed.anointment), String(anointed.anointment && anointed.anointment.name));
  // Every utility flask slot is filled (unique flasks take theirs), unless the tree holds The Traitor.
  const flaskSlotsUsed = anointed.flasks.length + anointed.uniques.filter(unique => unique.slot === 'flask').length;
  check('flasks: every utility slot is filled', (anointed.tree?.keystones || []).includes('The Traitor') || flaskSlotsUsed === 4,
    anointed.flasks.map(flask => flask.name).join(', '));
  check('anointment: not a notable the tree allocated', !anointed.anointment || !(anointed.tree?.notables || []).includes(anointed.anointment.name));
  check('anointment: it is stored and rebuilt by name',
    generator.compactBuild(anointed, generator.evaluateBuild(anointed)).anointment === (anointed.anointment && anointed.anointment.name));
  check('anointment: only notables with a recipe of three oils', index.anointments.length > 0
    && index.anointments.every(notable => Array.isArray(notable.oils) && notable.oils.length === 3));
  const anointOptions = generator.anointmentOptions(anointed, index);
  check('anointment: the card\'s options are best first, the chosen one leading',
    anointOptions.length > 0 && anointOptions.every((option, position) => position === 0 || option[1] <= anointOptions[position - 1][1]),
    JSON.stringify(anointOptions.slice(0, 3)));
  const auraOnMinions = index.buffs.find(buff => buff.name === 'Hatred');
  check('buffs: an aura reaches minions too', auraOnMinions && auraOnMinions.effects.some(effect => effect.subject === 'minion'));
  // Two scores. With every unique made very dear, the power plan is unchanged (it never sees a price) and the value
  // plan buys none; both report the build's power.
  const pricedIndex = generator.prepareMechanics(JSON.parse(fs.readFileSync(mechanicsFile, 'utf8')));
  const dearPrices = {};
  for (const unique of pricedIndex.uniques) {
    dearPrices[unique.name] = 1e9;
  }
  generator.attachPrices(pricedIndex, dearPrices, 1);
  const fireballSkill = named(pricedIndex.skills, 'Fireball');
  const fireballAscendancy = named(pricedIndex.ascendancies, 'Elementalist');
  const powerFireball = generator.bestBuildFor(fireballSkill, fireballAscendancy, pricedIndex);
  const blindFireball = generator.bestBuildFor(named(index.skills, 'Fireball'), named(index.ascendancies, 'Elementalist'), index);
  check('prices: the power plan never sees a price', namesOf(powerFireball) === namesOf(blindFireball));
  const valueFireball = generator.bestBuildFor(fireballSkill, fireballAscendancy, pricedIndex, { priced: true });
  check('prices: the value plan buys nothing when every unique is priceless', valueFireball.build.uniques.length === 0, valueFireball.build.uniques.map(u => u.name).join(', '));
  check('prices: the value plan reports its power', Math.abs(valueFireball.evaluation.score - generator.evaluateBuild(valueFireball.build).score) < 1e-9);
  check('prices: value is power over the price penalty', generator.valueScore(powerFireball.build) < powerFireball.evaluation.score);
  const unlisted = { ...named(pricedIndex.uniques, 'Goldrim'), price: null };
  check('prices: an unlisted unique counts as 20 Divines', generator.costOf({ uniques: [unlisted] }) === 20);
  check('prices: without prices there is no cost', generator.costOf({ uniques: [named(index.uniques, 'Goldrim')] }) === null);
  // Effective HP: nothing defensive is the index's 1; armour, a shield's block and endurance charges each raise it.
  const bareArc = { skill: arc, ascendancy: named(index.ascendancies, 'Elementalist'), weapon: 'staff', ailment: null,
    supports: [], notables: [], keystones: [], uniques: [], buffs: [], flasks: [] };
  const bareDefence = generator.evaluateBuild(bareArc).defence;
  // The index's 1 is a character with typical Strength (216, the engine's REFERENCE_STRENGTH); the Witch starts with 14.
  const typicalStrength = { name: 'typical Strength', effects: [{ kind: 'flat', stat: 'strength', value: 216 - 14 }] };
  const typicalDefence = generator.evaluateBuild({ ...bareArc, notables: [typicalStrength] }).defence;
  check('defence: a build with nothing defensive and typical Strength is about 1', Math.abs(typicalDefence - 1) < 0.05, typicalDefence.toFixed(3));
  check('attributes: Strength’s own life raises effective HP', typicalDefence > bareDefence * 1.05, typicalDefence.toFixed(3) + ' vs ' + bareDefence.toFixed(3));
  // Recoup is recovery over 4 seconds, worth something only to a build that lives through the hit (2026-12-03: 90%
  // recoup counted as 50% less damage taken, which put Stasis Prison in 7% of kept builds).
  const recoup = { name: 'recoup', effects: [{ kind: 'flat', stat: 'recoup', value: 90 }] };
  const sturdy = { name: 'sturdy', effects: [{ kind: 'flat', stat: 'life', value: 4000 }, { kind: 'flat', stat: 'physicalReduction', value: 60 }] };
  const recoupGainOf = notables => generator.evaluateBuild({ ...bareArc, notables: [...notables, recoup] }).defence
    / generator.evaluateBuild({ ...bareArc, notables }).defence;
  const frailRecoupGain = recoupGainOf([typicalStrength]);
  const sturdyRecoupGain = recoupGainOf([typicalStrength, sturdy]);
  check('recoup: 90% recoup no longer doubles effective HP', sturdyRecoupGain < 1.3, sturdyRecoupGain.toFixed(3));
  check('recoup: it is worth more to a build that survives big hits', sturdyRecoupGain > frailRecoupGain * 1.05,
    sturdyRecoupGain.toFixed(3) + ' vs ' + frailRecoupGain.toFixed(3));
  const lotsOfIntelligence ={ name: 'Intelligence', effects: [{ kind: 'flat', stat: 'intelligence', value: 500 }, { kind: 'flat', stat: 'energyShield', value: 1000 }] };
  const onlyEnergyShield = { name: 'energy shield', effects: [{ kind: 'flat', stat: 'energyShield', value: 1000 }] };
  const withIntelligence = generator.evaluateBuild({ ...bareArc, notables: [lotsOfIntelligence] });
  const withoutIntelligence = generator.evaluateBuild({ ...bareArc, notables: [onlyEnergyShield] });
  check('attributes: Intelligence raises maximum energy shield (1% per 5)', withIntelligence.energyShield > withoutIntelligence.energyShield * 1.9,
    Math.round(withIntelligence.energyShield) + ' vs ' + Math.round(withoutIntelligence.energyShield));
  const withDetermination = generator.evaluateBuild({ ...bareArc, buffs: [index.buffs.find(buff => buff.name === 'Determination')] }).defence;
  check('defence: Determination raises effective HP', withDetermination > bareDefence * 1.05, withDetermination.toFixed(2));
  const withShield = generator.evaluateBuild({ ...bareArc, weapon: 'shield' }).defence;
  // Its block alone counts squared (BLOCK_CONSISTENCY_POWER), so a little; block at its 75% maximum counts as 56%.
  check('defence: a shield’s block raises effective HP', withShield > bareDefence * 1.01, withShield.toFixed(3) + ' vs ' + bareDefence.toFixed(3));
  const cappedBlock = { name: 'block', effects: [{ kind: 'flat', stat: 'block', value: 75 }, { kind: 'flat', stat: 'spellBlock', value: 75 }] };
  const withCappedBlock = generator.evaluateBuild({ ...bareArc, weapon: 'shield', notables: [cappedBlock] }).defence;
  check('defence: capped block about doubles effective HP', withCappedBlock > bareDefence * 1.8 && withCappedBlock < bareDefence * 2.6,
    withCappedBlock.toFixed(3) + ' vs ' + bareDefence.toFixed(3));
  const juggernaut = named(index.ascendancies, 'Juggernaut');
  const unflinching = juggernaut.notables.find(notable => notable.name === 'Unflinching');
  const withCharges = generator.evaluateBuild({ ...bareArc, ascendancy: juggernaut, notables: [unflinching] }).defence;
  check('defence: endurance charges raise effective HP', withCharges > bareDefence * 1.05, withCharges.toFixed(2));
  // Flasks: a Granite Flask's armour helps at its uptime, flask duration raises it; ES recharge helps an ES build.
  const granite = index.flasks.find(flask => flask.name === 'Granite Flask');
  check('flasks: the data has utility flasks with their buffs', granite && granite.effects.some(effect => effect.stat === 'armour'));
  const withGranite = generator.evaluateBuild({ ...bareArc, flasks: [granite] }).defence;
  check('flasks: a Granite Flask raises effective HP', withGranite > bareDefence * 1.01, withGranite.toFixed(3));
  const longerFlasks = { name: 'test', effects: [{ kind: 'increased', stat: 'flaskDuration', value: 100 }] };
  const withLongerGranite = generator.evaluateBuild({ ...bareArc, flasks: [granite], notables: [longerFlasks] }).defence;
  check('flasks: longer flask duration means more uptime', withLongerGranite > withGranite, withLongerGranite.toFixed(3));
  const esBuild = { name: 'test', effects: [{ kind: 'flat', stat: 'energyShield', value: 3000 }] };
  const rechargeRate = { name: 'test rate', effects: [{ kind: 'increased', stat: 'esRecharge', value: 100 }] };
  const esOnly = generator.evaluateBuild({ ...bareArc, notables: [esBuild] }).defence;
  const esWithRecharge = generator.evaluateBuild({ ...bareArc, notables: [esBuild, rechargeRate] }).defence;
  check('defence: faster energy shield recharge raises effective HP', esWithRecharge > esOnly, esWithRecharge.toFixed(3) + ' vs ' + esOnly.toFixed(3));
  // Ready-build rules: capped suppression is worth more than twice half of it; a guard-only defence counts for less
  // than the same always on; a build far under 3,000 life is cut hard.
  const line = (stat, value, extra = {}) => ({ name: stat + value, effects: [{ kind: 'flat', stat, value, ...extra }] });
  const defenceWith = notables => generator.evaluateBuild({ ...bareArc, notables }).defence;
  const halfSuppress = defenceWith([line('suppress', 50)]) - bareDefence;
  const fullSuppress = defenceWith([line('suppress', 100)]) - bareDefence;
  check('ready: capped suppression is worth more than twice half of it', fullSuppress > 2.5 * halfSuppress, fullSuppress.toFixed(3) + ' vs ' + halfSuppress.toFixed(3));
  const alwaysReduction = defenceWith([line('physicalReduction', 20)]);
  const guardReduction = defenceWith([line('physicalReduction', 20, { condition: 'guard' })]);
  const guardAtUptimeOnly = 1 + (alwaysReduction - 1) * 0.35;
  check('ready: a guard-only defence counts for less than its uptime', guardReduction < guardAtUptimeOnly, guardReduction.toFixed(3) + ' vs ' + guardAtUptimeOnly.toFixed(3));
  const lessLife = { name: 'less life', effects: [{ kind: 'more', stat: 'life', value: -60 }] };
  const lowLifeEvaluation = generator.evaluateBuild({ ...bareArc, notables: [lessLife] });
  check('ready: a build far under 3,000 life loses most of its effective HP', lowLifeEvaluation.defence < 0.3, lowLifeEvaluation.defence.toFixed(3) + ' at ' + Math.round(lowLifeEvaluation.life) + ' life');
  checkStackerPieces(index, bareArc, bareDefence);
  // Weapon rules come from the game files: Lightning Arrow is a bow skill, a transfigured Kinetic Blast a wand one.
  // (The item class lookup used plural display names and matched nothing, so every weapon was guessed.)
  check('weapons: Lightning Arrow needs a bow', JSON.stringify(named(index.skills, 'Lightning Arrow').weapons) === '["bow"]');
  check('weapons: Kinetic Blast of Clustering needs a wand', named(index.skills, 'Kinetic Blast of Clustering').weapons.includes('wand'));
  // DPS (2026-12-10): every build gets its total against a pinnacle boss, attacks and spells alike (damageOf).
  const lightningArrow = generator.bestBuildFor(named(index.skills, 'Lightning Arrow'), named(index.ascendancies, 'Deadeye'), index);
  check('dps: an attack build has a DPS', lightningArrow.evaluation.dps > 10000, String(Math.round(lightningArrow.evaluation.dps)));
  check('dps: a spell build has one too', firstArc.evaluation.dps > 10000, String(Math.round(firstArc.evaluation.dps)));
  checkDamageInNumbers(index, named, firstArc.build, lightningArrow.build);
  checkLuckAndDoubleDamage(firstArc.build);
  checkEveryBuildsDps(index, named, firstArc.build);
  // Jewels: the data has rare jewel modifiers and large cluster types with notables.
  check('jewels: rare jewel modifiers are read', (index.jewelMods || []).length > 100, String((index.jewelMods || []).length));
  check('jewels: large cluster types have notables', (index.largeClusters || []).length >= 15 && index.largeClusters.every(type => type.notables.length > 0));
  const heraldOfIce = index.buffs.find(buff => buff.name === 'Herald of Ice');
  check('buffs: a herald reserves 25%', heraldOfIce && heraldOfIce.reservation === 25, heraldOfIce && heraldOfIce.reservation);
  // The passive tree planner, on a real build: a connected tree from the class's start, within the budget.
  const treeFile = path.join(buildsDirectory, 'tree-poe1.json');
  if (fs.existsSync(treeFile)) {
    const treeIndex = generator.prepareMechanics(JSON.parse(fs.readFileSync(mechanicsFile, 'utf8')), JSON.parse(fs.readFileSync(treeFile, 'utf8')));
    const treeArc = named(treeIndex.skills, 'Arc');
    const treeElementalist = named(treeIndex.ascendancies, 'Elementalist');
    const planned = generator.finalizeTree(generator.bestBuildFor(treeArc, treeElementalist, treeIndex).build, treeIndex);
  // Jewels on a Spark Inquisitor's tree: a rare jewel, a large cluster and a timeless jewel. (Arc's tree held them only
  // while Haunting Memories and The Pariah were misread as huge defences; Fireball's went when it took The Grey Spire,
  // whose doubled implicit block is now read, 2026-11-25.)
  const jewelPlan = generator.finalizeTree(generator.bestBuildFor(named(treeIndex.skills, 'Spark'), named(treeIndex.ascendancies, 'Inquisitor'), treeIndex).build, treeIndex);
  const socketed = jewelPlan.tree.jewels || [];
  check('jewels: a Spark tree socket holds a jewel', socketed.length > 0, socketed.map(jewel => jewel.name).join(' | '));
  // Runegrafts on the finished tree: each on an allocated mastery of its own, one of each.
  const grafts = jewelPlan.runegrafts || [];
  const graftedMasteries = new Set(grafts.map(entry => entry.masteryId));
  check('runegrafts: each on its own allocated mastery', graftedMasteries.size === grafts.length
    && grafts.every(entry => jewelPlan.tree.masteries.some(mastery => mastery.id === entry.masteryId)),
    grafts.map(entry => entry.name + ' on ' + entry.mastery).join(' | '));
  check('runegrafts: one of each', new Set(grafts.map(entry => entry.name)).size === grafts.length);
  check('jewels: no more than two large cluster jewels', socketed.filter(jewel => jewel.kind === 'cluster').length <= 2);
  check('jewels: each sits on an allocated jewel socket', socketed.every(jewel => jewelPlan.tree.nodes.includes(jewel.socket) && treeIndex.tree.nodes.get(jewel.socket).kind === 'jewel'),
    socketed.map(jewel => jewel.socket).join(','));
  check('jewels: large clusters only in outer sockets', socketed.filter(jewel => jewel.kind === 'cluster').every(jewel => treeIndex.tree.nodes.get(jewel.socket).largeCluster));
  // The tree view draws a socketed large cluster's passives on its socket's ring, so the cluster names them.
  const largeSockets = [...treeIndex.tree.nodes.values()].filter(node => node.largeCluster);
  check('tree view: every outer socket has a ring to draw a cluster on', largeSockets.length > 0 && largeSockets.every(node => Array.isArray(node.clusterRing) && node.clusterRing.length === 4),
    largeSockets.length + ' outer sockets');
  const plannedClusters = socketed.filter(jewel => jewel.kind === 'cluster');
  check('tree view: a socketed cluster names its notables for the drawing', plannedClusters.every(jewel => (jewel.notables || []).length >= 1 && jewel.clusterType),
    JSON.stringify(plannedClusters.map(jewel => jewel.notables)));
  check('tree view: most nodes have a position to draw', [...treeIndex.tree.nodes.values()].filter(node => node.position).length > 1900);
    // "Why these pieces": the worker plans a card's tree and the page rebuilds the card from it; both builds match.
    const storedArc = generated.builds.find(build => build.skill === 'Arc') || generated.builds[0];
    const rebuiltHere = generator.rebuildFromNames(storedArc, treeIndex);
    const handedOver = structuredClone(generator.plannedTreeOf(rebuiltHere));
    const rebuiltFromTree = generator.rebuildFromNames(storedArc, treeIndex, { plannedTree: handedOver });
    check('why: a handed-over tree gives the same build', JSON.stringify(generator.pieceGains(rebuiltFromTree)) === JSON.stringify(generator.pieceGains(rebuiltHere))
      && generator.evaluateBuild(rebuiltFromTree).score === generator.evaluateBuild(rebuiltHere).score);
    const allocated = new Set(planned.tree.nodes);
    const start = treeIndex.tree.starts.Witch;
    let disconnected = 0;
    // A passive taken through a free-allocation jewel (Thread of Hope) stands alone; the radius checks cover those.
    const takenWithoutPath = new Set(planned.tree.floating || []);
    for (const id of allocated) {
      if (id === start || takenWithoutPath.has(id)) {
        continue;
      }
      if (!treeIndex.tree.nodes.get(id).neighbours.some(neighbour => allocated.has(neighbour))) {
        disconnected += 1;
      }
    }
    check('tree: starts at the class\'s start node', allocated.has(start));
    check('tree: every node touches the rest of the tree', disconnected === 0, disconnected + ' loose nodes');
    const masteries = planned.tree.masteries;
    // Points: one per node past the start, one per mastery, and the points spent inside large cluster jewels (8 each).
    const clusterPoints = (planned.tree.jewels || []).filter(jewel => jewel.kind === 'cluster').length * 8;
    check('tree: within the point budget', planned.tree.points <= treeIndex.tree.budget
      && planned.tree.points === allocated.size - 1 + masteries.length + clusterPoints,
      planned.tree.points + ' points, ' + allocated.size + ' nodes, ' + masteries.length + ' masteries, ' + clusterPoints + ' in clusters');
    let lockedMasteries = 0;
    const optionTexts = new Set();
    for (const chosen of masteries) {
      const mastery = treeIndex.tree.masteries.find(entry => entry.id === chosen.id);
      if (!mastery.unlockedBy.some(id => allocated.has(id))) {
        lockedMasteries += 1;
      }
      optionTexts.add(chosen.name + '|' + chosen.text);
    }
    check('tree: takes masteries', masteries.length > 0);
    check('tree: each mastery sits beside a taken notable of its cluster', lockedMasteries === 0, lockedMasteries + ' without one');
    check('tree: no mastery option taken twice', optionTexts.size === masteries.length);
    // Planning the same build again gives the same tree. Finalizing a finalized build may find a better one (its buffs
    // chosen again, then a tree for them: finalizeTree's "the greedy planner can miss a tree it kept before"), never
    // a worse one. With radius jewels Arc's does (2026-11-26).
    const plannedAgain = generator.finalizeTree(generator.bestBuildFor(treeArc, treeElementalist, treeIndex).build, treeIndex);
    check('tree: the same tree every time', JSON.stringify(plannedAgain.tree.nodes) === JSON.stringify(planned.tree.nodes));
    const replanned = generator.finalizeTree(planned, treeIndex);
    check('tree: planning a finished tree again never lowers it', generator.evaluateBuild(replanned).score >= generator.evaluateBuild(planned).score);
    check('tree: an Arc build takes lightning notables', planned.tree.notables.some(name => /Thunder|Lightning|Storm/.test(name)),
      planned.tree.notables.join(', '));
  }

  // Calibration: the generator picks players' favourite ascendancy far more often than chance (3 in 21).
  const calibration = generated.calibration.favouriteAscendancyInTop3;
  check('generator: favourite ascendancy in its top 3 for at least 25% of skills', calibration >= 0.25, 'got ' + calibration);
} else {
  console.log('(no generated builds yet: run npm run builds:build for the generator checks)');
}

// ---------- the build planner: tags, stages, limits, agents (public/buildtags.js, buildstages.js, buildsearch.js) ----------
const plannerMechanicsFile = path.join(buildsDirectory, 'mechanics-poe1.json');
const plannerTreeFile = path.join(buildsDirectory, 'tree-poe1.json');
if (fs.existsSync(plannerMechanicsFile) && fs.existsSync(plannerTreeFile)) {
  const tags = await import(pathToFileURL(path.join(root, 'public', 'buildtags.js')).href);
  const stages = await import(pathToFileURL(path.join(root, 'public', 'buildstages.js')).href);
  const search = await import(pathToFileURL(path.join(root, 'public', 'buildsearch.js')).href);
  const mechanics = JSON.parse(fs.readFileSync(plannerMechanicsFile, 'utf8'));
  const quickIndex = generator.prepareMechanics(mechanics);
  const fullIndex = generator.prepareMechanics(mechanics, JSON.parse(fs.readFileSync(plannerTreeFile, 'utf8')));
  const named = (list, name) => list.find(entry => entry.name === name);
  const fireball = named(quickIndex.skills, 'Fireball');
  const elementalist = named(quickIndex.ascendancies, 'Elementalist');

  // Tags: from our own reading of each piece's effects; a piece fits when one of its effects can matter.
  const coldSpells = { name: 'test cold', effects: [{ kind: 'increased', stat: 'damage', tags: ['cold', 'spell'], value: 40 }] };
  const plainLife = { name: 'test life', effects: [{ kind: 'flat', stat: 'life', value: 50 }] };
  const axeAttacks = { name: 'test axe', effects: [{ kind: 'increased', stat: 'damage', tags: ['attack', 'axe'], value: 20 }] };
  check('tags: a piece is tagged from its effects', JSON.stringify(tags.tagsOfPiece(coldSpells)) === '["cold","spell"]' && JSON.stringify(tags.tagsOfPiece(plainLife)) === '["generic"]');
  const fireballBuild = generator.bestBuildFor(fireball, elementalist, quickIndex).build;
  const fireballContext = generator.buildContext(fireballBuild);
  check('tags: cold spell damage does not fit a fire spell', !tags.pieceFits(coldSpells, fireballContext));
  check('tags: axe attack damage does not fit a spell', !tags.pieceFits(axeAttacks, fireballContext));
  check('tags: life fits any build', tags.pieceFits(plainLife, fireballContext));
  // A skipped piece must add nothing: the tags only spare the planner work, they never change a plan. Its score
  // stays the same, or drops to 0 when the piece can't be used at all (a wand on a shield build).
  let skippedThatMattered = 0;
  const fireballScore = generator.evaluateBuild(fireballBuild).score;
  for (const unique of quickIndex.uniques) {
    if (tags.pieceFits(unique, fireballContext)) {
      continue;
    }
    const withUnique = generator.evaluateBuild({ ...fireballBuild, uniques: [...fireballBuild.uniques, unique] });
    const unusable = withUnique.problems.length > 0;
    if (withUnique.score !== fireballScore && !unusable) {
      skippedThatMattered += 1;
    }
  }
  check('tags: a unique the tags skip never changes the score of a build that can use it', skippedThatMattered === 0, skippedThatMattered + ' did');
  tags.tagIndex(fullIndex);
  check('tags: every tree node and unique is tagged', [...fullIndex.tree.nodes.values()].every(node => Array.isArray(node.tags)) && fullIndex.uniques.every(unique => Array.isArray(unique.tags)));

  // Buff effect: "Hatred has 30% increased Aura Effect" scales Hatred's lines, and only Hatred's; "while affected by
  // Hatred" holds only when the build runs Hatred.
  const hatred = quickIndex.buffs.find(buff => buff.name === 'Hatred');
  const anger = quickIndex.buffs.find(buff => buff.name === 'Anger');
  // Hatred adds cold damage as extra damage from physical, so a physical attack shows it.
  const coldSkill = named(quickIndex.skills, 'Cyclone');
  const coldBase = { skill: coldSkill, ascendancy: elementalist, weapon: 'sword', ailment: null, supports: [], notables: [], keystones: [], uniques: [], buffs: [hatred], flasks: [] };
  const hatredEffect = { name: 'test hatred effect', effects: [{ kind: 'increased', stat: 'effect:aura', skill: 'Hatred', value: 30 }] };
  const angerEffect = { name: 'test anger effect', effects: [{ kind: 'increased', stat: 'effect:aura', skill: 'Anger', value: 30 }] };
  const plainHatred = generator.evaluateBuild(coldBase).scaling;
  check('buffs: an aura\'s own effect lines scale it', generator.evaluateBuild({ ...coldBase, notables: [hatredEffect] }).scaling > plainHatred);
  check('buffs: another aura\'s effect lines do nothing', generator.evaluateBuild({ ...coldBase, notables: [angerEffect] }).scaling === plainHatred);
  const whileHatred = { name: 'test while hatred', effects: [{ kind: 'increased', stat: 'damage', tags: [], value: 40, condition: 'affectedBy:Hatred' }] };
  check('conditions: "while affected by Hatred" holds with Hatred', generator.evaluateBuild({ ...coldBase, notables: [whileHatred] }).scaling > plainHatred);
  check('conditions: and not without it', generator.evaluateBuild({ ...coldBase, buffs: [anger], notables: [whileHatred] }).scaling
    === generator.evaluateBuild({ ...coldBase, buffs: [anger] }).scaling);

  // Timeless jewels: the keystones they grant come from our own reading; a socket reaches the keystones in a Large
  // radius (1,500 game units, 1,800 on the tree); a planned tree holds at most one, and its keystone list shows the
  // conqueror's keystone, not the one it replaced.
  check('timeless: conqueror keystones are read', fullIndex.timeless.length >= 15 && fullIndex.timeless.some(choice => choice.keystone === 'Strength of Blood'),
    String(fullIndex.timeless.length));
  check('timeless: most sockets reach a keystone', fullIndex.tree.keystonesNearSocket.size >= 10, String(fullIndex.tree.keystonesNearSocket.size));
  // Planned without bloodlines: with them the build spends its points on Oath of the Maji and its tree no longer
  // wants Inner Conviction, which says nothing about whether timeless jewels are planned right.
  const withoutBloodlines = { ...fullIndex, bloodlineNotables: [] };
  // Skin of the Lords is left out for the same reason: since it comes in one version per keystone (2026-11-23) the
  // build wears it with Iron Will, and its tree no longer wants a timeless keystone.
  withoutBloodlines.uniques = fullIndex.uniques.filter(unique => !unique.baseName);
  // And the radius jewels (2026-11-26): Unnatural Instinct and The Red Dream take the sockets near its keystones.
  withoutBloodlines.radiusJewels = [];
  const timelessFireball = generator.finalizeTree(generator.bestBuildFor(named(fullIndex.skills, 'Fireball'), named(fullIndex.ascendancies, 'Elementalist'), withoutBloodlines).build, withoutBloodlines);
  const timelessJewels = (timelessFireball.tree.jewels || []).filter(jewel => jewel.kind === 'timeless');
  // Since timeless jewels pay for what they conquer (2026-11-27) this Fireball may take none; it never takes two,
  // and across the generated builds they are used, one at most each.
  check('timeless: a Fireball Elementalist takes one at most', timelessJewels.length <= 1, (timelessFireball.tree.jewels || []).map(jewel => jewel.name).join(' | '));
  const timelessNames = /^(Lethal Pride|Brutal Restraint|Glorious Vanity|Elegant Hubris|Militant Faith|Heroic Tragedy)\b/;
  const generatedBuilds = JSON.parse(fs.readFileSync(path.join(buildsDirectory, 'generated-poe1.json'), 'utf8')).builds;
  const timelessCounts = generatedBuilds.map(build => (build.treeJewels || []).filter(name => timelessNames.test(name)).length);
  check('timeless: generated builds hold them, never two', timelessCounts.some(count => count === 1) && timelessCounts.every(count => count <= 1),
    timelessCounts.filter(count => count > 0).length + ' builds');
  // A keystone held through an item (a version of Skin of the Lords) isn't allocated again in the tree, and an item
  // comes in one version per keystone, priced as the item.
  const skinVersions = fullIndex.uniques.filter(unique => unique.baseName === 'Skin of the Lords');
  check('keystones: Skin of the Lords comes in one version per keystone', skinVersions.length > 20
    && skinVersions.every(unique => unique.name === 'Skin of the Lords (' + unique.variant + ')'), String(skinVersions.length));
  const heldFireball = generator.bestBuildFor(named(fullIndex.skills, 'Fireball'), named(fullIndex.ascendancies, 'Elementalist'), fullIndex).build;
  const held = generator.keystonesHeldBy(heldFireball);
  const heldTree = generator.finalizeTree(heldFireball, fullIndex);
  const heldTwice = heldTree.tree.nodes.filter(id => fullIndex.tree.nodes.get(id).kind === 'keystone' && held.has(fullIndex.tree.nodes.get(id).name));
  check('keystones: one held through an item is not taken in the tree', heldTwice.length === 0, [...held].join(', '));
  // "with Claws or Daggers" is either weapon ("claw|dagger"), not both.
  const eitherWeapon = { kind: 'increased', stat: 'damage', tags: ['claw|dagger'], value: 10, subject: 'self', condition: null };
  const contextWith = weapon => ({ isMinion: false, tags: new Set([weapon, 'attack']), skill: { name: 'test' }, minionTypes: new Set(), shares: {} });
  check('tags: an any-of tag reaches either weapon', generator.effectReaches(eitherWeapon, contextWith('dagger'))
    && generator.effectReaches(eitherWeapon, contextWith('claw')) && !generator.effectReaches(eitherWeapon, contextWith('sword')));
  // Lone Messenger disables auras: a build with Wrath loses Wrath's damage when it takes the keystone.
  const wrathBuild = { ...heldFireball, buffs: heldFireball.buffs.filter(buff => buff.kind === 'aura') };
  if (wrathBuild.buffs.length > 0) {
    const loneMessenger = named(fullIndex.keystones, 'Lone Messenger');
    const withKeystone = { ...wrathBuild, keystones: [...wrathBuild.keystones, loneMessenger] };
    const withoutAuras = { ...withKeystone, buffs: [] };
    check('keystones: Lone Messenger disables the build auras',generator.evaluateBuild(withKeystone).scaling === generator.evaluateBuild(withoutAuras).scaling,
      generator.evaluateBuild(withKeystone).scaling.toFixed(3) + ' vs ' + generator.evaluateBuild(withoutAuras).scaling.toFixed(3));
  }
  // A timeless jewel without a keystone (socketed for the passives in its radius, since 2026-11-27) conquers none.
  if (timelessJewels.length === 1 && timelessJewels[0].keystone) {
    check('timeless: the conquered keystone shows as the conqueror\'s', timelessFireball.tree.keystones.includes(timelessJewels[0].keystone)
      && !timelessFireball.tree.keystones.includes(timelessJewels[0].conquers), timelessFireball.tree.keystones.join(', '));
  }

  // Radius jewels (public/buildradius.js): each rule on the real tree, then a planned tree that holds them.
  // Unique utility flasks are flasks (scripts/build_mechanics.py, unique_flask_of; 2026-12-01): their duration is
  // their base flask's changed by their own lines, never the skill's, and their "during Effect" lines are the buff.
  const replicaRumis = fullIndex.uniques.find(unique => unique.name === "Replica Rumi's Concoction");
  check("unique flasks: Replica Rumi's lasts a tenth of its Granite Flask and leaves skill duration alone",
    replicaRumis && replicaRumis.flask && Math.abs(replicaRumis.flask.duration - 0.6) < 0.01
    && !replicaRumis.effects.some(effect => effect.stat === 'duration')
    && replicaRumis.flask.effects.some(effect => effect.stat === 'block'), JSON.stringify(replicaRumis && replicaRumis.flask));
  const sinsRebirth = fullIndex.uniques.find(unique => unique.name === "Sin's Rebirth");
  check("unique flasks: Sin's Rebirth's Unholy Might is its buff, not always on",
    sinsRebirth && !sinsRebirth.effects.some(effect => effect.kind === 'conversion')
    && sinsRebirth.flask.effects.some(effect => effect.kind === 'conversion'));
  const radiusModule = await import(pathToFileURL(path.join(root, 'public', 'buildradius.js')).href);
  const passiveTree = fullIndex.tree;
  const radiusChoice = name => fullIndex.radiusJewels.find(choice => choice.name === name);
  check('radius: radius jewels are tree choices, not worn uniques', fullIndex.radiusJewels.length >= 30
    && !fullIndex.uniques.some(unique => unique.name === 'Might of the Meek' || unique.name === 'Fortress Covenant'),
    String(fullIndex.radiusJewels.length));
  // The socket with the most notables and small passives in a Large radius, for the rules below.
  let busiestSocket = null;
  let busiestCount = -1;
  for (const node of passiveTree.nodes.values()) {
    if (node.kind !== 'jewel' || !node.position || node.largeCluster) {
      continue;
    }
    const count = radiusModule.areaOf(passiveTree, node.id, radiusChoice('Might of the Meek')).size;
    if (count > busiestCount) {
      busiestSocket = node.id;
      busiestCount = count;
    }
  }
  const placedAt = name => radiusModule.placementOf(passiveTree, busiestSocket, radiusChoice(name));
  const meek = placedAt('Might of the Meek');
  const inArea = kind => [...meek.area].map(id => passiveTree.nodes.get(id)).find(node => node.kind === kind && node.effects.some(effect => typeof effect.value === 'number'));
  const areaSmall = inArea('small');
  const areaNotable = inArea('notable');
  const meekSmall = radiusModule.nodeEffectsWith(areaSmall, [meek]);
  check('radius: Might of the Meek raises a small passive by half and empties a notable',
    meekSmall.every((effect, index) => typeof effect.value !== 'number' || Math.abs(effect.value - areaSmall.effects[index].value * 1.5) < 1e-9)
    && radiusModule.nodeEffectsWith(areaNotable, [meek]).length === 0, areaSmall.name + ' / ' + areaNotable.name);
  // Healthy Mind: increased Life in its area becomes increased Mana at twice the value.
  const lifeNode = [...passiveTree.nodes.values()].find(node => node.kind === 'small' && node.effects.length === 1
    && node.effects[0].kind === 'increased' && node.effects[0].stat === 'life' && !node.effects[0].subject && !(node.effects[0].tags || []).length);
  const healthy = { socket: 'test', choice: radiusChoice('Healthy Mind'), area: new Set([lifeNode.id]) };
  const healthyEffects = radiusModule.nodeEffectsWith(lifeNode, [healthy]);
  check('radius: Healthy Mind turns increased Life into twice the increased Mana',
    healthyEffects.length === 1 && healthyEffects[0].stat === 'mana' && healthyEffects[0].value === lifeNode.effects[0].value * 2,
    JSON.stringify(healthyEffects));
  // Brute Force Solution: a Strength passive gives Intelligence; "+X to all Attributes" moves its Strength share.
  const strengthNode = [...passiveTree.nodes.values()].find(node => node.kind === 'small' && node.effects.length === 1
    && node.effects[0].kind === 'flat' && node.effects[0].stat === 'strength');
  const bruteForce = { socket: 'test', choice: radiusChoice('Brute Force Solution'), area: new Set([strengthNode.id]) };
  const bruteEffects = radiusModule.nodeEffectsWith(strengthNode, [bruteForce]);
  check('radius: Brute Force Solution turns Strength into Intelligence', bruteEffects.length === 1 && bruteEffects[0].stat === 'intelligence',
    JSON.stringify(bruteEffects));
  // Unnatural Instinct: allocated small passives give nothing; the unallocated ones give their bonuses.
  const instinct = placedAt('Unnatural Instinct');
  const instinctSmalls = [...instinct.area].filter(id => passiveTree.nodes.get(id).kind === 'small');
  const oneAllocated = new Set([instinctSmalls[0]]);
  const instinctAdded = radiusModule.jewelAdditions(passiveTree, instinct, oneAllocated);
  const expectedCount = instinctSmalls.slice(1).reduce((total, id) => total + passiveTree.nodes.get(id).effects.length, 0);
  check('radius: Unnatural Instinct grants the unallocated small passives and empties the allocated one',
    instinctSmalls.length > 1 && instinctAdded.length === expectedCount
    && radiusModule.nodeEffectsWith(passiveTree.nodes.get(instinctSmalls[0]), [instinct]).length === 0,
    instinctSmalls.length + ' smalls, ' + instinctAdded.length + ' effects');
  // Transcendent Flesh: its lines count per 10 Strength on allocated or unallocated passives in its area.
  const flesh = { socket: 'test', choice: radiusChoice('Transcendent Flesh'), area: new Set([strengthNode.id]) };
  const fleshAllocated = radiusModule.jewelAdditions(passiveTree, flesh, new Set([strengthNode.id]));
  const fleshUnallocated = radiusModule.jewelAdditions(passiveTree, flesh, new Set());
  check('radius: Transcendent Flesh counts Strength on allocated and unallocated passives',
    fleshAllocated.some(effect => effect.stat === 'strength' && effect.value === -strengthNode.effects[0].value)
    && fleshUnallocated.some(effect => effect.stat === 'critMulti' && effect.value === 7 * Math.floor(strengthNode.effects[0].value / 10)),
    JSON.stringify(fleshAllocated) + ' | ' + JSON.stringify(fleshUnallocated));
  // Thread of Hope's ring leaves out the passives inside it; Impossible Escape's area is round its keystone.
  const ringChoice = radiusChoice('Thread of Hope (Large Ring)');
  const ring = radiusModule.areaOf(passiveTree, busiestSocket, ringChoice);
  const socketPosition = passiveTree.nodes.get(busiestSocket).position;
  const ringDistances = [...ring].map(id => Math.hypot(passiveTree.nodes.get(id).position.x - socketPosition.x, passiveTree.nodes.get(id).position.y - socketPosition.y));
  check('radius: Thread of Hope reaches only its ring', ring.size > 0
    && ringDistances.every(distance => distance > ringChoice.area.inner && distance <= ringChoice.area.outer), String(ring.size));
  // A typical seed's few hundredths of a percent of "chance to gain an Endurance Charge" keep no charges.
  // (on the quick index: the full one's tree already gives this build its charges)
  const plainIndex = generator.prepareMechanics(JSON.parse(fs.readFileSync(path.join(buildsDirectory, 'mechanics-poe1.json'), 'utf8')));
  const enduranceTrial = { ...generator.bestBuildFor(named(plainIndex.skills, 'Fireball'), named(plainIndex.ascendancies, 'Elementalist'), plainIndex).build };
  const withTinyChance = { ...enduranceTrial, notables: [...enduranceTrial.notables, { name: 'tiny', effects: [{ kind: 'chance', stat: 'enduranceCharge', value: 0.04, condition: 'onKill' }] }] };
  const withRealChance = { ...enduranceTrial, notables: [...enduranceTrial.notables, { name: 'real', effects: [{ kind: 'chance', stat: 'enduranceCharge', value: 5, condition: 'onKill' }] }] };
  // "increased Elusive Effect" scales the Elusive lines (scaledBy, withFamilyScales; read into an unused stat before
  // 2026-12-04): the same two notables with and without the increase.
  const elusiveLine = { name: 'elusive', effects: [{ kind: 'flat', stat: 'damageTakenLess', value: 8, scaledBy: 'elusive' }] };
  const elusiveIncrease = { name: 'elusive effect', effects: [{ kind: 'increased', stat: 'effect:elusive', value: 100 }] };
  const inertIncrease = { name: 'elusive effect', effects: [] };
  const withElusive = { ...enduranceTrial, notables: [...enduranceTrial.notables, elusiveLine, inertIncrease] };
  const withElusiveRaised = { ...enduranceTrial, notables: [...enduranceTrial.notables, elusiveLine, elusiveIncrease] };
  check('effect families: increased Elusive Effect raises the Elusive line',
    generator.evaluateBuild(withElusiveRaised).ehp > generator.evaluateBuild(withElusive).ehp,
    [withElusive, withElusiveRaised].map(build => Math.round(generator.evaluateBuild(build).ehp)).join(' / '));
  // A shock is worth damage by itself, and "increased Effect of Lightning Ailments" raises it (shockFactorOf,
  // 2026-12-04): Fireball with "All Damage can Shock", without and with the increase.
  const canShock = { name: 'shock', effects: [{ kind: 'flag', stat: 'allDamageCanShock' }, { kind: 'flat', stat: 'ailmentChance', tags: ['shock'], value: 100 }] };
  const shockEffect = { name: 'shock effect', effects: [{ kind: 'increased', stat: 'effect:lightningAilments', value: 100 }] };
  const shockInert = { name: 'shock effect', effects: [] };
  const offenceOf = build => generator.evaluateBuild(build).scaling;
  // Without Shaper of Storms, which shocks by itself with a floor of its own.
  const noStorms = enduranceTrial.notables.filter(notable => notable.name !== 'Shaper of Storms');
  // And without Elemental Focus, whose hits can't shock at all (the generator gives it to this build since The
  // Annihilating Light's Triple Damage is read, 2026-12-09).
  const shockSupports = enduranceTrial.supports.filter(entry => entry.support.name !== 'Elemental Focus Support');
  const plainShock = { ...enduranceTrial, supports: shockSupports, notables: [...noStorms, shockInert, shockInert] };
  const shocking = { ...enduranceTrial, supports: shockSupports, notables: [...noStorms, canShock, shockInert] };
  const shockingMore = { ...enduranceTrial, supports: shockSupports, notables: [...noStorms, canShock, shockEffect] };
  check('shock: shocking the enemy adds damage, and its effect increases add more',
    offenceOf(shocking) > offenceOf(plainShock) && offenceOf(shockingMore) > offenceOf(shocking),
    [plainShock, shocking, shockingMore].map(build => offenceOf(build).toFixed(2)).join(' / '));
  // The same count of notables without the line: Primal Aegis (an Elementalist's) grows with each notable allocated.
  const withInertNotable = { ...enduranceTrial, notables: [...enduranceTrial.notables, { name: 'inert', effects: [] }] };
  check('endurance: a typical seed\'s tiny charge chance is no source, a real one is',
    generator.evaluateBuild(withTinyChance).ehp === generator.evaluateBuild(withInertNotable).ehp
    && generator.evaluateBuild(withRealChance).ehp > generator.evaluateBuild(withInertNotable).ehp,
    [withInertNotable, withTinyChance, withRealChance].map(build => Math.round(generator.evaluateBuild(build).ehp)).join(' / '));
  // Timeless jewels conquer the passives in their radius (scripts/timeless_conquest.py, the conquer rule), for a
  // typical seed, and a conquered passive is theirs alone: no other jewel's rule changes it.
  const timelessJewel = name => fullIndex.timeless.find(choice => choice.jewel === name && choice.keystone === null);
  const conqueredAt = (name, node) => radiusModule.nodeEffectsWith(node, [radiusModule.placementOf(passiveTree, busiestSocket, timelessJewel(name))]);
  const attributeSmall = [...passiveTree.nodes.values()].find(node => node.kind === 'small' && node.effects.length === 1
    && node.effects[0].kind === 'flat' && node.effects[0].stat === 'strength' && meek.area.has(node.id));
  const otherSmall = [...meek.area].map(id => passiveTree.nodes.get(id)).find(node => node.kind === 'small'
    && node.effects.length > 0 && node.effects.every(effect => effect.kind !== 'flat' || effect.stat !== 'strength'));
  check('timeless: every timeless jewel has a conquest and a choice without a keystone',
    ['Lethal Pride', 'Brutal Restraint', 'Glorious Vanity', 'Elegant Hubris', 'Militant Faith', 'Heroic Tragedy'].every(name => timelessJewel(name)?.rules[0]?.rule === 'conquer'),
    fullIndex.timeless.filter(choice => choice.keystone === null).map(choice => choice.jewel).join(', '));
  const prideAttribute = conqueredAt('Lethal Pride', attributeSmall);
  const prideOther = conqueredAt('Lethal Pride', otherSmall);
  check('timeless: Lethal Pride adds 2 Strength to an attribute passive and 4 to another small one',
    prideAttribute.length === 2 && prideAttribute[1].stat === 'strength' && prideAttribute[1].value === 2
    && prideOther.length === otherSmall.effects.length + 1 && prideOther.at(-1).stat === 'strength' && prideOther.at(-1).value === 4,
    JSON.stringify(prideAttribute) + ' | ' + JSON.stringify(prideOther));
  check('timeless: Elegant Hubris empties small passives', conqueredAt('Elegant Hubris', otherSmall).length === 0
    && conqueredAt('Elegant Hubris', attributeSmall).length === 0);
  const vanityNotable = conqueredAt('Glorious Vanity', areaNotable);
  check('timeless: Glorious Vanity replaces a notable with its typical one',
    vanityNotable.length > 10 && !vanityNotable.some(effect => areaNotable.effects.includes(effect)), String(vanityNotable.length));
  const faithNotable = conqueredAt('Militant Faith', areaNotable);
  const firstNumber = areaNotable.effects.find(effect => typeof effect.value === 'number');
  check('timeless: Militant Faith keeps a notable four times in five',
    faithNotable.some(effect => effect.stat === firstNumber.stat && Math.abs(effect.value - firstNumber.value * 0.8) < 1e-9),
    JSON.stringify(faithNotable.slice(0, 3)));
  const light = fullIndex.radiusJewels.find(choice => choice.baseName === 'The Light of Meaning');
  const lightAt = radiusModule.placementOf(passiveTree, busiestSocket, light);
  const prideAt = radiusModule.placementOf(passiveTree, busiestSocket, timelessJewel('Lethal Pride'));
  check('timeless: a conquered passive takes no other jewel\'s rule, whichever came first',
    JSON.stringify(radiusModule.nodeEffectsWith(otherSmall, [lightAt, prideAt])) === JSON.stringify(prideOther)
    && JSON.stringify(radiusModule.nodeEffectsWith(otherSmall, [prideAt, lightAt])) === JSON.stringify(prideOther)
    && radiusModule.nodeEffectsWith(otherSmall, [lightAt]).length === otherSmall.effects.length + light.rules[0].effects.length,
    light.name);
  const escape = fullIndex.radiusJewels.find(choice => choice.baseName === 'Impossible Escape');
  // Its area is the passives round its keystone from any socket, never the keystone itself (a player's report,
  // 2026-12-06).
  const escapeArea = radiusModule.areaOf(passiveTree, busiestSocket, escape);
  const escapeCentre = passiveTree.nodes.get(escape.area.around);
  check('radius: Impossible Escape reaches the passives round its keystone from any socket, not the keystone',
    escapeArea.size > 0 && !escapeArea.has(escape.area.around) && [...escapeArea].every(id => {
      const node = passiveTree.nodes.get(id);
      return Math.hypot(node.position.x - escapeCentre.position.x, node.position.y - escapeCentre.position.y) <= escape.area.outer;
    }), escape.name);
  // A planned tree: every radius jewel is placed once at most, the passives taken without a path lie in a
  // free-allocation jewel's area, and every other passive joins the class start without passing through them.
  const radiusBuild = generator.finalizeTree(generator.bestBuildFor(named(fullIndex.skills, 'Cyclone'), named(fullIndex.ascendancies, 'Slayer'), fullIndex).build, fullIndex);
  const radiusJewelsPlaced = (radiusBuild.tree.jewels || []).filter(jewel => jewel.kind === 'radius');
  const baseNames = radiusJewelsPlaced.map(jewel => jewel.baseName);
  check('radius: a Cyclone Slayer places radius jewels, one of each', radiusJewelsPlaced.length > 0 && new Set(baseNames).size === baseNames.length,
    baseNames.join(', '));
  const floatingNodes = new Set(radiusBuild.tree.floating || []);
  const freeAreas = radiusJewelsPlaced.filter(jewel => jewel.free).map(jewel => radiusModule.areaOf(passiveTree, jewel.socket, radiusChoice(jewel.name)));
  check('radius: passives taken without a path lie in a free-allocation area',
    [...floatingNodes].every(id => freeAreas.some(area => area.has(id))), [...floatingNodes].join(', '));
  const startId = passiveTree.starts[radiusBuild.ascendancy.baseClass];
  const joined = new Set([startId]);
  let reachedNow = [startId];
  while (reachedNow.length > 0) {
    const next = [];
    for (const id of reachedNow) {
      for (const neighbour of passiveTree.nodes.get(id).neighbours) {
        if (radiusBuild.tree.nodes.includes(neighbour) && !floatingNodes.has(neighbour) && !joined.has(neighbour)) {
          joined.add(neighbour);
          next.push(neighbour);
        }
      }
    }
    reachedNow = next;
  }
  const unjoined = radiusBuild.tree.nodes.filter(id => !joined.has(id) && !floatingNodes.has(id));
  check('radius: every other passive joins the start without a free-allocated one', unjoined.length === 0, unjoined.join(', '));
  // A mastery is unlocked by a notable joined to the tree, never by one taken without a path (2026-12-06).
  const unjoinedMasteries = (radiusBuild.tree.masteries || []).filter(taken => {
    const mastery = passiveTree.masteries.find(entry => entry.id === taken.id);
    return !mastery || !mastery.unlockedBy.some(id => radiusBuild.tree.nodes.includes(id) && !floatingNodes.has(id));
  });
  check('radius: every mastery is unlocked by a notable joined to the tree', unjoinedMasteries.length === 0,
    unjoinedMasteries.map(taken => taken.name).join(', '));

  // Stages: the default weights are the power score, bit for bit.
  let mismatches = 0;
  for (const skillName of ['Fireball', 'Cyclone', 'Raise Spectre', 'Toxic Rain']) {
    const build = generator.bestBuildFor(named(quickIndex.skills, skillName), elementalist, quickIndex).build;
    const evaluation = generator.evaluateBuild(build);
    if (stages.totalOf(evaluation, stages.DEFAULT_WEIGHTS) !== evaluation.score) {
      mismatches += 1;
    }
  }
  check('stages: the default total is the power score exactly', mismatches === 0, mismatches + ' builds differ');
  const defaultScored = generator.bestBuildFor(fireball, elementalist, quickIndex, { scoreOf: stages.scoreFunctionFor(stages.DEFAULT_WEIGHTS) });
  const plainNames = build => JSON.stringify([build.supports.map(entry => entry.support.name), build.notables.map(n => n.name), build.uniques.map(u => u.name), build.buffs.map(b => b.name)]);
  check('stages: planning by the default weights gives the generator\'s plan', plainNames(defaultScored.build) === plainNames(fireballBuild));
  const rarityWeights = { ...stages.DEFAULT_WEIGHTS, rarity: 0.5 };
  const rarityPlan = generator.bestBuildFor(fireball, elementalist, quickIndex, { scoreOf: stages.scoreFunctionFor(rarityWeights) });
  check('stages: weighing rarity buys rarity', rarityPlan.evaluation.itemRarity > generator.evaluateBuild(fireballBuild).itemRarity,
    rarityPlan.evaluation.itemRarity + ' vs ' + generator.evaluateBuild(fireballBuild).itemRarity);

  // Agents: they never lower the total, and an earlier stage never loses more than the tolerance.
  const agentWeights = { ...stages.DEFAULT_WEIGHTS, speed: 0.2 };
  const agentPlan = generator.planSkill(fireball, quickIndex, { scoreOf: stages.scoreFunctionFor(agentWeights) });
  const agentStart = generator.composeForAscendancy(agentPlan, elementalist, quickIndex, { scoreOf: stages.scoreFunctionFor(agentWeights) }).build;
  const settled = stages.negotiate(agentStart, { weights: agentWeights, tolerance: 0.05, uniques: agentPlan.plans[0].uniques, index: quickIndex });
  const startTotal = stages.totalOf(generator.evaluateBuild(agentStart), agentWeights);
  check('agents: the total never falls', stages.totalOf(settled.evaluation, agentWeights) >= startTotal);
  check('agents: single target keeps at least 95% while later stages trade', settled.after.singleTarget >= settled.before.singleTarget * 0.95,
    settled.after.singleTarget.toFixed(1) + ' vs ' + settled.before.singleTarget.toFixed(1));
  check('agents: every swap is logged with its stage', settled.log.every(entry => stages.STAGES.some(stage => stage.id === entry.agent) && (entry.added || entry.removed)));

  // Limits: at least two, class and ascendancy counting once; playstyles pick and seed the right skills.
  check('limits: an ascendancy counts as two, alone enough to plan', search.limitCount({ ascendancy: 'Elementalist' }) === 2
    && search.limitCount({ class: 'Witch', ascendancy: 'Elementalist' }) === 2);
  check('limits: a class alone is one, not enough', search.limitCount({ class: 'Witch' }) === 1);
  check('limits: class and damage are two', search.limitCount({ class: 'Witch', damage: 'fire' }) === 2);
  // "Include these items": the uniques are worn from the start, only on weapons they fit, and kept to the end.
  check('limits: included items count as one limit', search.limitCount({ class: 'Duelist', uniques: ['Starforge', 'Mageblood'] }) === 2);
  const includeLimits = { class: 'Duelist', uniques: ['Starforge'] };
  const cycloneVariant = search.skillVariants(quickIndex, includeLimits, false).find(variant => variant.skill === 'Cyclone');
  const cycloneWithStarforge = generator.planSkill(named(quickIndex.skills, 'Cyclone'), quickIndex, { requiredUniques: ['Starforge'], noStacking: true });
  check('include items: a required two-handed sword leaves only two-handed sword plans', cycloneWithStarforge.plans.length > 0
    && cycloneWithStarforge.plans.every(plan => plan.weapon === 'twoHandSword' && plan.build.uniques.some(unique => unique.name === 'Starforge')),
    cycloneWithStarforge.plans.map(plan => plan.weapon).join(', '));
  const includeQuick = search.quickPlans(cycloneVariant, quickIndex, ['Slayer'], { limits: includeLimits });
  check('include items: the quick pass keeps the build', includeQuick.length === 1);
  const twoBodies = search.quickPlans(cycloneVariant, quickIndex, ['Slayer'], { limits: { class: 'Duelist', uniques: ['Kaom\'s Heart', 'Stasis Prison'] } });
  check('include items: two body armours can\'t both be worn, so no build', twoBodies.length === 0);
  const includedCard = search.fullPlan(cycloneVariant, 'Slayer', fullIndex, { limits: includeLimits, gearRounds: 0 });
  check('include items: the full plan still wears it after the agents', Boolean(includedCard) && includedCard.uniques.includes('Starforge'),
    includedCard && includedCard.uniques.join(', '));
  const totemVariants = search.skillVariants(quickIndex, { playstyle: 'totem', damage: 'fire' }, false);
  check('limits: Fireball is planned as a totem with Spell Totem', totemVariants.some(variant => variant.skill === 'Fireball' && variant.seedSupports.includes('Spell Totem Support')));
  check('limits: Holy Flame Totem is a totem as it is', totemVariants.some(variant => variant.skill === 'Holy Flame Totem' && variant.seedSupports.length === 0));
  const hitVariants = search.skillVariants(quickIndex, { playstyle: 'hit', damage: 'fire' }, false);
  check('limits: a hit build has no minion or totem skills', !hitVariants.some(variant => ['Raise Zombie', 'Holy Flame Totem', 'Summon Raging Spirit'].includes(variant.skill)));
  const staffVariants = search.skillVariants(quickIndex, { weapon: 'staff', damage: 'physical' }, false);
  check('limits: a weapon limit plans only that weapon', staffVariants.length > 0 && staffVariants.every(variant => JSON.stringify(variant.weapons) === '["staff"]'));
  check('limits: a wide search plans more skills', search.skillVariants(quickIndex, { class: 'Witch', damage: 'fire' }, true).length
    > search.skillVariants(quickIndex, { class: 'Witch', damage: 'fire' }, false).length);
  const fireballTotem = totemVariants.find(variant => variant.skill === 'Fireball' && variant.seedSupports.includes('Spell Totem Support'));
  const totemQuick = search.quickPlans(fireballTotem, quickIndex, ['Hierophant'], { limits: { playstyle: 'totem', damage: 'fire' } });
  check('limits: a seeded totem plan is scored', totemQuick.length === 1 && totemQuick[0].total > 0);
  const totemCard = search.fullPlan(fireballTotem, 'Hierophant', fullIndex, { limits: { playstyle: 'totem', damage: 'fire' } });
  check('planner: a full plan keeps its seeded support', totemCard && totemCard.supports.includes('Spell Totem Support'), totemCard && totemCard.supports.join(', '));
  check('planner: a full plan has a tree, stages and a tag report', totemCard && totemCard.treePoints > 0 && totemCard.stages.ehp > 0 && totemCard.tagsSkipped.length > 0);
  check('planner: a damage type limit holds on the finished build', totemCard && search.keepsLimits(generator.evaluateBuild(generator.rebuildFromNames(totemCard, fullIndex)), { damage: 'fire' }));
} else {
  console.log('(no mechanics or tree data: run npm run builds:build for the planner checks)');
}

// Rare gear solved from the Crafting tab's data (public/buildgear.js): resistances capped, attribute shortfalls made
// up where an item can, at most three prefixes and three suffixes an item with one affix per group, nothing in a
// unique's slot, and the same gear back from a stored build.
const gearFile = path.join(root, 'public', 'data', 'craft', 'gear-poe1.json');
if (fs.existsSync(plannerMechanicsFile) && fs.existsSync(plannerTreeFile) && fs.existsSync(gearFile)) {
  const mechanics = JSON.parse(fs.readFileSync(plannerMechanicsFile, 'utf8'));
  const named = (list, name) => list.find(entry => entry.name === name);
  const gearIndex = generator.prepareMechanics(mechanics, JSON.parse(fs.readFileSync(plannerTreeFile, 'utf8')),
    JSON.parse(fs.readFileSync(gearFile, 'utf8')));
  const geared = generator.bestBuildFor(named(gearIndex.skills, 'Boneshatter of Complex Trauma'), named(gearIndex.ascendancies, 'Juggernaut'), gearIndex).build;
  const needs = generator.gearNeedsOf(geared);
  check('gear: resistances are capped', Object.values(needs.resistanceShort).every(short => short <= 0), JSON.stringify(needs.resistanceShort));
  const items = geared.gear ? geared.gear.items : [];
  check('gear: rare items are filled', items.length >= 5 && items.every(item => item.prefixes.length + item.suffixes.length > 0), String(items.length));
  // Three of each, unless an Experimented base moves them (Helical Ring: one prefix, four suffixes).
  check('gear: at most three prefixes and three suffixes, or what the base allows', items.every(item => {
    const moved = (item.baseItem && item.baseItem.exp) || {};
    return item.prefixes.length <= 3 + (moved.p || 0) && item.suffixes.length <= 3 + (moved.s || 0);
  }), items.map(item => item.baseItem.name + ' p' + item.prefixes.length + ' s' + item.suffixes.length).join(', '));
  check('gear: one affix per modifier group', items.every(item => {
    const groups = [...item.prefixes, ...item.suffixes].flatMap(affix => affix.groups || []);
    return new Set(groups).size === groups.length;
  }));
  const uniqueSlots = new Set(geared.uniques.filter(unique => unique.slot !== 'ring').map(unique => unique.slot));
  check('gear: no rare in a unique\'s slot', items.every(item => !uniqueSlots.has(item.slot)));
  const stored = generator.compactBuild(geared, generator.evaluateBuild(geared));
  const rebuilt = generator.rebuildFromNames(stored, gearIndex);
  // The items, affix by affix (a rebuilt build's tree is planned again, so its score is compared elsewhere).
  const affixIds = gear => (gear ? gear.items : []).map(item => item.key + ':' + [...item.prefixes, ...item.suffixes].map(affix => affix.id).join(','));
  // The generated file keeps gear short (storeGear) and the page expands it: the same items come back.
  const gearModule = await import(pathToFileURL(path.join(root, 'public', 'buildgear.js')).href);
  const shortForm = gearModule.storeGear(stored.gear);
  const expanded = gearModule.compactGear(gearModule.rebuildGear(shortForm, gearIndex.gear));
  check('gear: the short stored form expands to the same items', JSON.stringify(expanded) === JSON.stringify(stored.gear));
  check('gear: a stored build gets its gear back', rebuilt && JSON.stringify(affixIds(rebuilt.gear)) === JSON.stringify(affixIds(geared.gear)));
  // Uniques are weighed against the rare that would take their slot: a rare spell shield (+1 to lightning spell gems,
  // lightning damage, spell critical strike chance) beats Rathpith Globe for a Spark of the Nova Hierophant.
  const caster = generator.bestBuildFor(named(gearIndex.skills, 'Spark of the Nova'), named(gearIndex.ascendancies, 'Hierophant'), gearIndex).build;
  const casterShield = (caster.gear ? caster.gear.items : []).find(item => item.slot === 'offhand');
  // (A staff build, as the plan became on 2026-12-05 once Rathpith Globe's sacrifice counted, holds no shield. Since
  // 2026-12-10 it holds The Squire, whose sockets support the main-hand Spark: worth 150% to the plan once added
  // damage of any type counted, so a unique that beats the rare may hold the slot; Rathpith Globe still may not.)
  const otherUniqueShield = caster.uniques.some(unique => unique.slot === 'offhand' && unique.name !== 'Rathpith Globe');
  check('gear: a rare shield replaces a weaker unique shield', !caster.uniques.some(unique => unique.name === 'Rathpith Globe')
    && (caster.weapon !== 'shield' || Boolean(casterShield) || otherUniqueShield), caster.weapon + ': ' + caster.uniques.map(unique => unique.name).join(', '));
  // A stacking commitment chosen early: Spark of the Nova on Hierophant commits to mana. It took Archmage while
  // Archmage's own cost (5% of unreserved mana per use, before the supports' multipliers) went unread; paying for it
  // now leaves it short of mana, so the test asks that the mana it stacks keeps its skill going. Since Skin of the
  // Lords comes in one version per keystone (2026-11-23) the plain plan in it scores about 11% above the stacked one,
  // so the test plans the stacked commitment on its own rather than asking it to win. Its upkeep was 0.99 while Skin of
  // the Lords was read with all 49 keystones at once (Eldritch Battery among them); read as one, the stacked plan wears
  // Belly of the Beast and pays for about 85% of its uses, so the bar is 80%.
  const sparkPlan = generator.planSkill(named(gearIndex.skills, 'Spark of the Nova'), gearIndex, {});
  const manaPlan = sparkPlan.plans.find(plan => plan.stacking === 'mana');
  const stackedCaster = manaPlan ? generator.composeForAscendancy({ ...sparkPlan, plans: [manaPlan] }, named(gearIndex.ascendancies, 'Hierophant'), gearIndex, {}).build : null;
  const casterUpkeep = stackedCaster ? generator.evaluateBuild(stackedCaster).upkeep : { share: 0 };
  check('stacking: Spark Hierophant has a mana plan that pays for its skill', stackedCaster !== null && stackedCaster.stacking === 'mana' && casterUpkeep.share >= 0.8,
    (stackedCaster ? String(stackedCaster.stacking) : 'no mana plan') + ', upkeep ' + casterUpkeep.share.toFixed(2));
  // Attribute stacking (2026-12-03): Caustic Arrow of Poison commits to Strength wearing Replica Alberon's Warpath,
  // whose chaos damage per 80 Strength is the payoff; the plan keeps the boots through the composition.
  const causticPlan = generator.planSkill(named(gearIndex.skills, 'Caustic Arrow of Poison'), gearIndex, {});
  const strengthPlan = causticPlan.plans.find(plan => plan.stacking === 'strength');
  const strengthPayoff = strengthPlan ? (strengthPlan.build.requiredUniques || []).map(unique => unique.name) : [];
  check('stacking: Caustic Arrow of Poison commits to Strength with Replica Alberon\'s Warpath', strengthPayoff.includes("Replica Alberon's Warpath"),
    strengthPlan ? strengthPayoff.join(', ') : 'no Strength plan');
  // The assumed extra of an attribute counts only for lines per so much of it: counted for accuracy too, it had about
  // 100 attack skills commit to Dexterity to drop Additional Accuracy.
  const plainCaustic = causticPlan.plans.find(plan => !plan.stacking).build;
  const accuracyOf = build => generator.evaluateBuild(build).accuracy;
  check('stacking: an assumed extra of Dexterity adds no accuracy',
    accuracyOf({ ...plainCaustic, stacking: 'dexterity', stackingPending: true }) === accuracyOf(plainCaustic));
  // A payoff unique has to make the stat worth more: Crown of the Inward Eye (Transfiguration of Mind reads increases
  // to mana, not mana) is no mana payoff.
  const manaPayoffs = sparkPlan.plans.filter(plan => plan.stacking === 'mana').flatMap(plan => (plan.build.requiredUniques || []).map(unique => unique.name));
  check('stacking: a mana plan doesn\'t wear Crown of the Inward Eye as its payoff', !manaPayoffs.includes('Crown of the Inward Eye'), manaPayoffs.join(', '));

  // Revisiting gear (public/buildrevisit.js) at made-up prices: every unique at 0.01 Divines, The Caged Mammoth at 3.
  const revisit = await import(pathToFileURL(path.join(root, 'public', 'buildrevisit.js')).href);
  const revisitPrices = {};
  for (const unique of gearIndex.uniques) {
    revisitPrices[unique.name] = 1;
  }
  revisitPrices['The Caged Mammoth'] = 300;
  generator.attachPrices(gearIndex, revisitPrices, 100);
  const powerOf = build => generator.evaluateBuild(build).score;
  const gloves = revisit.slotOptions(geared, gearIndex, 'gloves', 1, { scoreOf: powerOf });
  const gloveUniques = gloves.options.filter(option => option.kind === 'unique');
  check('revisit: a slot offers only uniques of that slot', gloveUniques.length > 0
    && gloveUniques.every(option => named(gearIndex.uniques, option.name).category === 'Gloves'), gloveUniques.map(option => option.name).join(', '));
  check('revisit: a slot keeps to its budget', gloveUniques.every(option => option.price <= 1) && !gloveUniques.some(option => option.name === 'The Caged Mammoth'));
  const gloveRares = gloves.options.filter(option => option.kind === 'rare');
  check('revisit: a rare at each gear level, with an item to price', gloveRares.length === 3 && gloveRares.every(option => option.item && option.item.craftBase),
    gloveRares.map(option => option.level).join(', '));
  // A unique taking the gloves' place has the rares left solved again, so the build's resistances stay capped.
  const firstGloves = named(gearIndex.uniques, gloveUniques[0].name);
  const withGloves = { ...geared, uniques: [...geared.uniques, firstGloves], gear: { ...geared.gear, items: geared.gear.items.filter(item => item.slot !== 'gloves') } };
  const regeared = gearModule.solveGear({ ...withGloves, gear: undefined }, gearIndex.gear, generator.gearEngineFor(), geared.gear.level);
  check('revisit: rares solved again around a new unique keep resistances capped',
    Object.values(generator.gearNeedsOf(regeared).resistanceShort).every(short => short <= 0), JSON.stringify(generator.gearNeedsOf(regeared).resistanceShort));
  const jewels = revisit.jewelOptions(geared, gearIndex, 1, { scoreOf: powerOf });
  check('revisit: unique jewels offered are jewels that add to the build', jewels.options.length > 0
    && jewels.options.every(option => named(gearIndex.uniques, option.name).category === 'Jewel' && option.change > 0));
  const cheapSet = revisit.setComparison(geared, gearIndex, 0.05, { scoreOf: powerOf });
  const swappedSlots = cheapSet.slots.filter(entry => entry.unique !== null);
  check('revisit: the cheap-unique set takes uniques under the cap and sums their prices', swappedSlots.length > 0
    && swappedSlots.every(entry => entry.unique.price <= 0.05) && Math.abs(cheapSet.uniquesCost - swappedSlots.length * 0.01) < 1e-9,
    JSON.stringify(cheapSet.slots.map(entry => entry.unique && entry.unique.name)));
  // The planner's gear rounds (improveGear): every change logged raises the score by at least 0.5%, the result is
  // never worse than the start, it wears one of each item, and a change the planner refuses isn't made.
  const rounds = revisit.improveGear(geared, gearIndex, { scoreOf: powerOf });
  check('gear rounds: never lower the score', powerOf(rounds.build) >= powerOf(geared),
    powerOf(rounds.build).toFixed(2) + ' vs ' + powerOf(geared).toFixed(2));
  check('gear rounds: each change gains at least 0.5%', rounds.log.every(entry => entry.change >= 0.005), JSON.stringify(rounds.log));
  const itemNames = rounds.build.uniques.map(unique => unique.baseName || unique.name);
  check('gear rounds: one of each item', new Set(itemNames).size === itemNames.length, itemNames.join(', '));
  const refused = revisit.improveGear(geared, gearIndex, { scoreOf: powerOf, accept: () => false });
  check('gear rounds: a refused change is not made', refused.log.length === 0 && refused.build === geared);
  await checkPathOfBuildingExport(generator.finalizeTree(geared, gearIndex), gearIndex);
} else {
  console.log('(no gear data: run npm run craft:build and scripts/build_gear_mods.py for the gear checks)');
}

// The "Open in Path of Building" code (public/pobexport.js, 2026-12-01): PoB's format (zlib in URL-safe base64)
// decodes to XML whose tree names only nodes the tree data has, whose ascendancy nodes join their start, whose
// masteries name real options, and which holds the skill, its supports and an item in every worn slot.
async function checkPathOfBuildingExport(build, index) {
  const exporter = await import(pathToFileURL(path.join(root, 'public', 'pobexport.js')).href);
  const { inflateSync } = await import('node:zlib');
  const { code, leftOut } = await exporter.pathOfBuildingCode(build, index);
  const xml = inflateSync(Buffer.from(code.replace(/-/g, '+').replace(/_/g, '/'), 'base64')).toString('utf8');
  const pob = index.tree.pob;
  const nodeIds = (xml.match(/ nodes="([^"]*)"/) || [, ''])[1].split(',').filter(Boolean);
  const masteryIds = new Set(index.tree.masteries.map(mastery => mastery.id));
  // A large cluster's passives are numbered by PoB (from 65536) and its inner sockets aren't main-tree nodes
  // (pobexport.js, clusterNodeIds).
  const innerSockets = new Set(Object.values(pob.clusterSockets || {}).flatMap(socket => Object.values(socket.inner)));
  const isClusterNode = id => Number(id) >= 0x10000 || innerSockets.has(id);
  const unknown = nodeIds.filter(id => !index.tree.nodes.has(id) && !pob.nodes[id] && !masteryIds.has(id) && !isClusterNode(id));
  check('PoB export: the code decodes to the build XML', xml.startsWith('<?xml') && xml.includes('<PathOfBuilding>'));
  check('PoB export: every tree node is one the tree data has', nodeIds.length > 0 && unknown.length === 0, unknown.join(','));
  const ascendancy = pob.ascendancies[build.ascendancy.name];
  const ascendancyNodes = nodeIds.filter(id => pob.nodes[id] && pob.nodes[id][0] === ascendancy.key);
  const reached = new Set(ascendancyNodes.filter(id => pob.nodes[id][3] === 1));
  let grew = true;
  while (grew) {
    grew = false;
    for (const id of ascendancyNodes) {
      if (!reached.has(id) && pob.nodes[id][2].some(neighbour => reached.has(neighbour))) {
        reached.add(id);
        grew = true;
      }
    }
  }
  const ascendancyNotables = build.notables.filter(notable => !notable.bloodline).map(notable => notable.name);
  check('PoB export: the ascendancy notables are joined to its start',
    ascendancyNotables.every(name => ascendancyNodes.some(id => pob.nodes[id][1] === name)) && reached.size === ascendancyNodes.length,
    ascendancyNodes.map(id => pob.nodes[id][1]).join(', '));
  // The points are those of the real tree, ascendancy and bloodline together (a Slayer had allocated ten, 2026-12-01).
  const spentPoints = nodeIds.filter(id => pob.nodes[id] && pob.nodes[id][0] && pob.nodes[id][3] !== 1).length;
  check('PoB export: no more than eight ascendancy points', spentPoints <= 8, spentPoints + ' points');
  // A keystone that forbids helmets closes the slot: its rare isn't worn or counted (Dance with Death, 2026-12-01).
  const gearModuleForHelmet = await import(pathToFileURL(path.join(root, 'public', 'buildgear.js')).href);
  const withoutHelmet = { ...build, tree: { ...build.tree, effects: [...build.tree.effects, { kind: 'flag', stat: 'noHelmet' }] } };
  check('gear: a keystone forbidding helmets leaves the helmet unworn',
    !gearModuleForHelmet.wornGearItems(withoutHelmet).some(item => item.slot === 'helmet')
    && (build.gear.items.every(item => item.slot !== 'helmet') || gearModuleForHelmet.wornGearItems(build).some(item => item.slot === 'helmet')));
  // The Bringer of Rain's "Can't use Chest armour" closes the body armour slot the same way (2026-12-04).
  const withoutBody = { ...build, tree: { ...build.tree, effects: [...build.tree.effects, { kind: 'flag', stat: 'noBodyArmour' }] } };
  check('gear: a piece forbidding body armour leaves the body armour unworn',
    !gearModuleForHelmet.wornGearItems(withoutBody).some(item => item.slot === 'body')
    && gearModuleForHelmet.forbiddenSlots(withoutBody).includes('body'));
  check('PoB export: the class and tree version are set', xml.includes(' classId="' + pob.classes[ascendancy.class] + '"')
    && xml.includes(' ascendClassId="' + ascendancy.id + '"') && xml.includes(' treeVersion="' + pob.treeVersion + '"'));
  const masteryCount = (xml.match(/\{\d+,\d+\}/g) || []).length;
  check('PoB export: every planned mastery names its option', masteryCount === (build.tree.masteries || []).length, masteryCount + ' of ' + (build.tree.masteries || []).length);
  check('PoB export: the skill and its supports are gems', xml.includes('skillId="' + build.skill.id + '"')
    && build.supports.every(entry => xml.includes('skillId="' + entry.support.id + '"')));
  const slotCount = (xml.match(/<Slot /g) || []).length;
  check('PoB export: the worn items are in slots', slotCount >= build.gear.items.length, slotCount + ' slots for ' + build.gear.items.length + ' rare items');
  // The gear data's lines (scripts/build_gear_mods.py, mod_lines): a hybrid affix in two, a presence condition and a
  // "..., up to" tail kept with their stat.
  const shownOf = template => {
    for (const base of Object.values(JSON.parse(fs.readFileSync(gearFile, 'utf8')).bases)) {
      const mod = base.mods.find(entry => entry.text === template);
      if (mod) {
        return mod.tiers[mod.tiers.length - 1][4];
      }
    }
    return null;
  };
  const hybrid = shownOf('#% increased Armour, +# to maximum Life');
  const presence = shownOf('While a Pinnacle Atlas Boss is in your Presence, #% increased Armour');
  const tail = shownOf('#% increased Attack and Cast Speed for each nearby Enemy, up to a maximum of 30%');
  check('gear data: hybrid lines split, conditions kept whole', hybrid !== null && hybrid.split('\n').length === 2
    && presence !== null && !presence.includes('\n') && (tail === null || !tail.includes('\n')), JSON.stringify([hybrid, presence, tail]));
  await checkRadiusJewelExport(exporter, build, index);
  checkConfigExport(exporter, xml);
  checkWarcryUptime(build, index);
  checkAutoexertionLinks(exporter, build, index);
  await checkPathOfBuildingImportOfExport(code, build, xml);
  await checkOurCalculationOfExport(code, build, index);
  checkGemLevels(index);
  checkReflectedRing(build, index);
  console.log('     (left out of the code: ' + (leftOut.join('; ') || 'nothing') + ')');
}

// The Path of Building view (public/pobimport.js, 2026-12-04) reads our own export back: class, ascendancy, tree,
// gems and slotted items as written.
async function checkPathOfBuildingImportOfExport(code, build, xml) {
  const importer = await import(pathToFileURL(path.join(root, 'public', 'pobimport.js')).href);
  const read = await importer.readPathOfBuildingCode(code);
  const writtenNodes = (xml.match(/ nodes="([^"]*)"/) || [, ''])[1].split(',').filter(Boolean);
  check('PoB import: our export reads back with its class and ascendancy', read.ascendancyName === build.ascendancy.name && read.className !== '',
    read.className + ' / ' + read.ascendancyName);
  check('PoB import: our export\'s tree reads back node for node', read.tree !== null && read.tree.nodes.join(',') === writtenNodes.join(','),
    (read.tree ? read.tree.nodes.length : 0) + ' of ' + writtenNodes.length);
  check('PoB import: our export\'s main skill is the build\'s skill', importer.mainSkillOf(read) === build.skill.name, String(importer.mainSkillOf(read)));
  const slotCount = (xml.match(/<Slot /g) || []).length;
  check('PoB import: every slotted item reads back', read.slots.length === slotCount && read.slots.every(slot => read.items.get(slot.itemId).name !== ''),
    read.slots.length + ' of ' + slotCount);
}

// Damage in numbers (damageOf, 2026-12-09): the skill's base damage through each stage, beside the power score's
// index, which it must leave as it was.
// Every build's DPS (2026-12-10): minions from their monsters (scripts/minion_monsters.py), corpse explosions from the
// corpse's life, Bear Trap's "secondary" hit; a supported minion trigger doesn't make an attack a minion skill; the
// DPS floor; and every main skill a player can use gets a figure.
function checkEveryBuildsDps(index, named, arcBuild) {
  // Without the plan's uniques: one may raise the skill's gem level (Skin of the Lords' "+2 to Level of Socketed Gems",
  // worn by the Arc plan since 2026-12-10), and these checks read the level-20 figures.
  const bareOf = skill => ({ ...arcBuild, skill, supports: [], uniques: [],
    weapon: generator.weaponChoicesOf(skill)[0] || arcBuild.weapon, spectreMonster: undefined });
  const zombie = named(index.skills, 'Raise Zombie');
  const zombieDamage = generator.damageOf(bareOf(zombie));
  check('every DPS: Raise Zombie\'s minions get a figure', zombieDamage.kind === 'minion' && zombieDamage.totalDps > 0,
    JSON.stringify(zombieDamage.reason));
  check('every DPS: a zombie hits for the monster damage at its level times its multiplier',
    Math.abs(zombieDamage.stages[0].value - 413.01 * 1.65) < 1, String(zombieDamage.stages[0].value));
  const zombieStage = zombieDamage.stages.find(stage => stage.key === 'minions');
  check('every DPS: Raise Zombie keeps its gem\'s six zombies', zombieStage && zombieStage.factor >= 6, JSON.stringify(zombieStage));
  const spirits = generator.damageOf(bareOf(named(index.skills, 'Summon Raging Spirit')));
  const spiritStage = spirits.stages.find(stage => stage.key === 'minions');
  check('every DPS: raging spirits expire, so the build keeps what its casts raise in 5 seconds, under the limit of 20',
    spiritStage && spiritStage.factor > 1 && spiritStage.factor < 20, JSON.stringify(spiritStage));
  const barrage = named(index.skills, 'Barrage');
  const livingLightning = index.supports.find(support => support.name === 'Living Lightning Support');
  if (barrage && livingLightning) {
    const supported = { ...bareOf(barrage), supports: [{ support: livingLightning, via: 'skill' }] };
    const supportedDamage = generator.damageOf(supported);
    check('every DPS: Living Lightning Support doesn\'t make Barrage a minion skill', supportedDamage.kind === 'hit',
      String(supportedDamage.kind));
  }
  const scavenging = named(index.skills, 'Detonate Dead of Scavenging');
  const scavengingDamage = generator.damageOf(bareOf(scavenging));
  check('every DPS: Detonate Dead of Scavenging deals a share of the corpse\'s life', scavengingDamage.kind === 'hit'
    && scavengingDamage.base.corpse > 1000, JSON.stringify(scavengingDamage.base));
  const bearTrap = named(index.skills, 'Bear Trap');
  check('every DPS: Bear Trap\'s trap hit is its base', Boolean(bearTrap.baseDamage && bearTrap.baseDamage.physical),
    JSON.stringify(bearTrap.baseDamage));
  // The floor: a build under 100,000 DPS takes (DPS / 100,000) squared; one over it nothing.
  const evaluation = generator.evaluateBuild(arcBuild);
  const expectedReadiness = evaluation.dps >= 100000 ? 1 : Math.pow(evaluation.dps / 100000, 2);
  check('every DPS: the score takes the DPS floor', Math.abs(evaluation.dpsReadiness - expectedReadiness) < 1e-9,
    evaluation.dpsReadiness + ' at ' + Math.round(evaluation.dps));
  const withoutFloor = Math.pow(evaluation.scaling, generator.POWER_SCORE_WEIGHTS.offence)
    * Math.pow(evaluation.defence, generator.POWER_SCORE_WEIGHTS.defence)
    * Math.pow(evaluation.clear, generator.POWER_SCORE_WEIGHTS.clear) * evaluation.attributes;
  check('every DPS: the floor multiplies the power score', evaluation.problems.length > 0
    || Math.abs(evaluation.score - withoutFloor * evaluation.dpsReadiness) <= 1e-9 * evaluation.score,
    evaluation.score + ' vs ' + withoutFloor * evaluation.dpsReadiness);
  // Every main skill a player can use gets a figure (the generator's output must have one for any build). It can be 0:
  // a bare Discharge has no charges to spend.
  const missing = [];
  for (const skill of index.skills) {
    if (!skill.main) {
      continue;
    }
    const damage = generator.damageOf(bareOf(skill));
    if (damage.totalDps === null || !Number.isFinite(damage.totalDps)) {
      missing.push(skill.name + ' (' + damage.reason + ')');
    }
  }
  check('every DPS: every main skill gets a figure', missing.length === 0, missing.length + ': ' + missing.slice(0, 12).join('; '));
}

// Lucky rolls and chances to deal Double or Triple Damage (2026-12-11), as the game rolls them: double damage chances
// add up to 100% (they were each a "more" multiplier), a triple damage hit isn't doubled again, a lucky chance is the
// better of two rolls and lucky damage the better of two rolls over the hit's range.
function checkLuckAndDoubleDamage(arcBuild) {
  // The build without lines of either kind of its own (an Arc build may wear The Annihilating Light, whose Triple
  // Damage on every hit leaves no room for double damage).
  const isLuckOrChance = effect => effect.kind === 'lucky' || Boolean(effect.as && effect.as.endsWith('Damage'));
  const withoutThem = piece => ({ ...piece, effects: piece.effects.filter(effect => !isLuckOrChance(effect)) });
  const bare = { ...arcBuild, uniques: arcBuild.uniques.map(withoutThem), notables: arcBuild.notables.map(withoutThem),
    keystones: arcBuild.keystones.map(withoutThem), tree: arcBuild.tree ? withoutThem(arcBuild.tree) : arcBuild.tree };
  const totalWith = effects => generator.damageOf({ ...bare, notables: [...bare.notables, { name: 'test lines', effects }] }).totalDps;
  const plain = generator.damageOf(bare).totalDps;
  check('double damage: the test build has no chance of its own', generator.damageOf(bare).doubleDamage.factor === 1,
    JSON.stringify(generator.damageOf(bare).doubleDamage));
  const doubleChance = value => ({ kind: 'more', stat: 'damage', value, as: 'doubleDamage' });
  const tripleChance = value => ({ kind: 'more', stat: 'damage', value, as: 'tripleDamage' });
  const near = (actual, wanted) => Math.abs(actual / wanted - 1) < 0.005;
  const twoChances = totalWith([doubleChance(30), doubleChance(30)]) / plain;
  check('double damage: two 30% chances add up to 60%, not 69%', near(twoChances, 1.6), twoChances.toFixed(4));
  const overCap = totalWith([doubleChance(80), doubleChance(80)]) / plain;
  check('double damage: chances stop at 100%', near(overCap, 2), overCap.toFixed(4));
  const tripleAndDouble = totalWith([tripleChance(100), doubleChance(50)]) / plain;
  check('double damage: a triple damage hit is not doubled again', near(tripleAndDouble, 3), tripleAndDouble.toFixed(4));
  const noFlags = new Set();
  check('lucky: a lucky 50% chance is 75%, unlucky 25%', generator.luckyChance(0.5, 1, noFlags) === 0.75
    && generator.luckyChance(0.5, -1, noFlags) === 0.25);
  check('lucky: Azadi Crest\'s three rolls make it 87.5%, Runegraft of Stability\'s middle roll keeps 50%',
    generator.luckyChance(0.5, 1, new Set(['extremeLuck'])) === 0.875 && generator.luckyChance(0.5, 1, new Set(['unexcitingLuck'])) === 0.5);
  const [least, most] = arcBuild.skill.baseDamage.lightning;
  // What a block chance is worth to the damage taken: squared, with good luck ignored and bad luck kept.
  check('block: 80% counts as 64%, lucky or not; an unlucky 80% rolls 64% and counts as 41%', near(generator.steadyBlockChance(0.8, 0, noFlags), 0.64)
    && near(generator.steadyBlockChance(0.8, 1, noFlags), 0.64) && near(generator.steadyBlockChance(0.8, -1, noFlags), 0.4096)
    && generator.steadyBlockChance(1, 0, noFlags) === 1 && generator.steadyBlockChance(0, 1, noFlags) === 0);
  const luckyRatio = ((least + 2 * most) / 3) / ((least + most) / 2);
  const lucky = totalWith([{ kind: 'lucky', stat: 'damage', value: 100, tags: [] }]) / plain;
  check('lucky: lucky damage is the better of two rolls over the skill\'s own range', near(lucky, luckyRatio),
    lucky.toFixed(4) + ' vs ' + luckyRatio.toFixed(4));
  const fireOnly = totalWith([{ kind: 'lucky', stat: 'damage', value: 100, tags: ['fire'] }]) / plain;
  check('lucky: lucky fire damage does nothing for a lightning spell', near(fireOnly, 1), fireOnly.toFixed(4));
  // The figure shows them as stages of their own, after the "more" lines, and the cards say what they are.
  const shown = generator.damageOf({ ...bare, notables: [...bare.notables, { name: 'test lines',
    effects: [doubleChance(30), doubleChance(30), { kind: 'lucky', stat: 'damage', value: 100, tags: [] }] }] });
  const stageOf = key => shown.stages.find(stage => stage.key === key);
  check('double damage: the figure has its own stage after "more"', stageOf('doubleDamage') && near(stageOf('doubleDamage').factor, 1.6)
    && stageOf('lucky') && near(stageOf('lucky').factor, luckyRatio) && stagesMultiplyUp(shown),
    JSON.stringify(shown.stages.map(stage => [stage.key, stage.factor])));
  check('double damage: the cards say "chance to deal double damage" and "is lucky"',
    generator.describeEffect(doubleChance(30)) === '30% chance to deal double damage'
    && generator.describeEffect({ kind: 'lucky', stat: 'critChance', value: 100 }) === 'critical strike chance is lucky',
    generator.describeEffect(doubleChance(30)) + ' / ' + generator.describeEffect({ kind: 'lucky', stat: 'critChance', value: 100 }));
}

function checkDamageInNumbers(index, named, arcBuild, lightningArrowBuild) {
  const before = generator.evaluateBuild(arcBuild);
  const arcDamage = generator.damageOf(arcBuild);
  const after = generator.evaluateBuild(arcBuild);
  check('damage: working it out in numbers leaves the evaluation as it was', before.score === after.score && before.offence === after.offence,
    before.score + ' vs ' + after.score);
  check('damage: a spell hit gets a figure in numbers', arcDamage.kind === 'hit' && arcDamage.totalDps > 0, JSON.stringify(arcDamage.reason));
  const arcBase = (arcBuild.skill.baseDamage.lightning[0] + arcBuild.skill.baseDamage.lightning[1]) / 2;
  check('damage: a spell starts from its level-20 base hit', arcDamage.stages[0].key === 'base' && arcDamage.stages[0].value >= arcBase,
    arcDamage.stages[0].value + ' vs ' + arcBase);
  check('damage: the stages multiply up to the total', stagesMultiplyUp(arcDamage), JSON.stringify(arcDamage.stages.map(stage => [stage.key, stage.factor, stage.value])));
  const arcStageKeys = arcDamage.stages.map(stage => stage.key);
  check('damage: increased comes before more, and resistances before uses per second',
    arcStageKeys.indexOf('increased') < arcStageKeys.indexOf('more') && arcStageKeys.indexOf('resistance') < arcStageKeys.indexOf('speed'),
    arcStageKeys.join(', '));
  check('damage: the sheet figure is before the enemy\'s resistances', arcDamage.sheetDps > 0 && arcDamage.sheetDps !== arcDamage.totalDps,
    arcDamage.sheetDps + ' vs ' + arcDamage.totalDps);
  // A line lowering the enemy's lightning resistance, written as a curse's is ("-20% to Lightning Resistance").
  const lowered = { name: 'lowered resistance',
    effects: [{ kind: 'resistance', stat: 'resistance', tags: ['lightning'], subject: 'enemy', value: -20 }] };
  const loweredDamage = generator.damageOf({ ...arcBuild, notables: [...arcBuild.notables, lowered] });
  check('damage: lowering the enemy\'s resistance raises the damage', loweredDamage.totalDps > arcDamage.totalDps,
    Math.round(loweredDamage.totalDps) + ' vs ' + Math.round(arcDamage.totalDps));
  const attackDamage = generator.damageOf(lightningArrowBuild);
  check('damage: an attack starts from its weapon hit', attackDamage.kind === 'hit' && attackDamage.base.source === 'weapon' && attackDamage.totalDps > 0,
    JSON.stringify(attackDamage.base));
  const essenceDrain = named(index.skills, 'Essence Drain');
  if (essenceDrain && essenceDrain.baseDotPerSecond) {
    const drainDamage = generator.damageOf({ ...arcBuild, skill: essenceDrain, supports: [] });
    // Essence Drain hits and then drains (2026-12-10): its damage over time is its own part, ownDot.
    const drainOverTime = drainDamage.ownDot;
    // At the gem level the build's lines give it (its own table past 20; a fractional level between two rows).
    const drainLevel = drainOverTime.base.level;
    const chaosAt = level => (level === 20 ? essenceDrain.baseDotPerSecond.chaos : essenceDrain.baseDotByLevel[String(level)].chaos);
    const lowerLevel = Math.floor(drainLevel);
    const upperLevel = Math.ceil(drainLevel);
    const expectedBase = chaosAt(lowerLevel) + (chaosAt(upperLevel) - chaosAt(lowerLevel)) * (drainLevel - lowerLevel);
    check('damage: a damage over time skill starts from its base per second', drainOverTime.stages[0].key === 'base'
      && Math.abs(drainOverTime.stages[0].value - expectedBase) < 1,
      JSON.stringify(drainOverTime.stages[0]) + ' vs ' + expectedBase + ' at level ' + drainLevel);
    // Its hit counts too, and the damage over time is added on top of it.
    const ownDotStage = drainDamage.stages.find(stage => stage.key === 'ownDot');
    check('damage: a skill that hits and deals damage over time counts both', drainDamage.kind === 'hit'
      && drainDamage.hitDps > 0 && ownDotStage && Math.abs(drainDamage.totalDps - drainDamage.hitDps - drainOverTime.dps) < 1,
      JSON.stringify({ hit: drainDamage.hitDps, overTime: drainOverTime.dps, total: drainDamage.totalDps }));
  }
}

function stagesMultiplyUp(damage) {
  let running = damage.stages[0].value;
  for (const stage of damage.stages.slice(1)) {
    running = stage.factor === null ? running + stage.added : running * stage.factor;
    if (Math.abs(running / stage.value - 1) > 1e-9) {
      return false;
    }
  }
  return Math.abs(running / damage.totalDps - 1) < 1e-9;
}

// Gems at every level (2026-12-09): poewiki's text per level read into each effect's byLevel (scripts/
// build_mechanics.py), and effectsAtGemLevel picking a level's value, the nearest known one where the wiki has none.
// Concentrated Effect's more area damage is 25% at level 1, 39% at 20 and 50% at 40; its 30% less area doesn't change.
// A level-20 skill's damage table now starts at level 1 (Fireball). Discharge deals a base per charge it removes.
function checkGemLevels(index) {
  const concentrated = index.supports.find(support => support.name === 'Concentrated Effect Support');
  const moreArea = concentrated.effects.find(effect => effect.stat === 'damage' && effect.kind === 'more');
  const lessArea = concentrated.effects.find(effect => effect.stat === 'area');
  check('gem levels: Concentrated Effect has its more area damage per level', moreArea.byLevel && moreArea.byLevel[1] === 25
    && moreArea.byLevel[20] === moreArea.value && moreArea.byLevel[40] === 50 && !lessArea.byLevel, JSON.stringify(moreArea));
  const atOne = generator.effectsAtGemLevel(concentrated.effects, 1);
  const atFifty = generator.effectsAtGemLevel(concentrated.effects, 50);
  check('gem levels: effectsAtGemLevel reads a level, past 40 the level 40 value', atOne[0].value === 25
    && atFifty[0].value === 50 && atOne[1].value === lessArea.value, JSON.stringify([atOne, atFifty]));
  const gaps = { ...moreArea, byLevel: moreArea.byLevel.map((value, level) => (level === 7 ? null : value)) };
  check('gem levels: a level without a figure takes the nearest below', generator.effectsAtGemLevel([gaps], 7)[0].value === moreArea.byLevel[6]);
  const fireball = index.skills.find(skill => skill.name === 'Fireball');
  check('gem levels: a skill\'s damage table runs from level 1', fireball && fireball.baseDamageByLevel
    && fireball.baseDamageByLevel['1'] !== undefined && fireball.baseDamageByLevel['40'] !== undefined);
  const discharge = index.skills.find(skill => skill.name === 'Discharge');
  check('gem levels: Discharge deals a base per charge removed', discharge && discharge.baseDamagePerCharge
    && discharge.baseDamagePerCharge.lightning.charge === 'power', JSON.stringify(discharge && discharge.baseDamagePerCharge));
}

// Kalandra's Touch (2026-12-09): "Reflects opposite Ring" copies the other ring's lines, so a Romira's Banquet
// corrupted with +1 to Maximum Power Charges (as a pasted one is) gives it twice. A pasted build's "Use Power Charges"
// holds the maximum (situation.chargesHeld).
function checkReflectedRing(build, index) {
  const plainRomira = index.uniques.find(unique => unique.name === "Romira's Banquet");
  const corruptedLine = { kind: 'limit', stat: 'powerCharges', value: 1 };
  const romira = plainRomira ? { ...plainRomira, effects: [...plainRomira.effects, corruptedLine] } : null;
  const kalandra = index.uniques.find(unique => unique.name === "Kalandra's Touch");
  if (!romira || !kalandra) {
    check('Kalandra\'s Touch: both rings are in the data', false);
    return;
  }
  const withoutRings = build.uniques.filter(unique => unique.slot !== 'ring');
  const held = { chargesHeld: { power: 'maximum' } };
  const powerOf = uniques => generator.damageOf({ ...build, uniques, situation: held }).charges.power;
  const alone = powerOf([...withoutRings, romira]);
  const reflected = powerOf([...withoutRings, romira, kalandra]);
  check('Kalandra\'s Touch: the other ring\'s maximum Power Charge counts again', reflected === alone + 1, alone + ' -> ' + reflected);
}

// Our DPS for a pasted build (public/pobdps.js, 2026-12-06): our own export read back gives the engine's DPS again,
// within 5%, since every piece it wrote can be read (rolls written as ranges are read at their middle), and the
// configuration's stance comes back. A skill without a sheet DPS (spells, minions) gets none.
async function checkOurCalculationOfExport(code, build, index) {
  const ownExportDpsTolerance = 0.05;
  const importer = await import(pathToFileURL(path.join(root, 'public', 'pobimport.js')).href);
  const pobdps = await import(pathToFileURL(path.join(root, 'public', 'pobdps.js')).href);
  const read = await importer.readPathOfBuildingCode(code);
  const ours = pobdps.ourCalculationOf(read, index);
  // Under the configuration the code holds: PoB's conditions are on or off, the engine's own count part of the time.
  const engineDps = generator.evaluateBuild({ ...build, situation: ours.build ? ours.build.situation : undefined }).dps;
  if (engineDps === null || engineDps === undefined) {
    check('our DPS: a skill without a sheet DPS gets none, its pieces still read', ours.dps === null && ours.read !== null,
      String(ours.dps));
  } else {
    const ratio = ours.dps / engineDps;
    const baseOf = damage => (damage ? damage.stages.map(stage => stage.label + ' ' + (stage.factor === null ? Math.round(stage.value) : 'x' + stage.factor.toFixed(3))).join(' > ') : '-');
    const weaponOf = candidate => {
      const item = candidate.gear ? candidate.gear.items.find(entry => entry.slot === 'weapon') : null;
      return candidate.weapon + (item ? ' / ' + item.baseItem.name + ' (' + item.key + ')' : '');
    };
    const levelsOf = supports => supports.map(entry => entry.support.name.replace(/ Support$/, '') + ' ' + (entry.level ?? '-')).join(', ');
    check('our DPS: our own export reads back to the engine\'s DPS', Math.abs(ratio - 1) <= ownExportDpsTolerance,
      Math.round(ours.dps) + ' vs ' + Math.round(engineDps) + ' (left out: ' + ours.leftOut.join('; ') + '; read: ' + baseOf(ours.damage)
      + ' [' + levelsOf(ours.build.supports) + '] ' + weaponOf(ours.build) + '; engine: ' + baseOf(generator.damageOf(build)) + ' [' + levelsOf(build.supports) + '] ' + weaponOf(build) + ')');
  }
  const supportNames = build.supports.map(entry => entry.support.name);
  check('our DPS: the main skill and its supports are read', ours.read !== null && ours.read.skill === build.skill.name
    && supportNames.every(name => ours.read.supports.includes(name)),
    JSON.stringify(ours.read) + ' vs ' + supportNames.join(', '));
  const configXml = '<?xml version="1.0"?><PathOfBuilding><Build level="90" className="Duelist"/>'
    + '<Config activeConfigSet="2"><ConfigSet id="1"><Input name="bloodSandStance" string="BLOOD"/></ConfigSet>'
    + '<ConfigSet id="2"><Input name="bloodSandStance" string="SAND"/><Input name="usePowerCharges" boolean="true"/>'
    + '<Input name="overridePowerCharges" number="3"/></ConfigSet></Config></PathOfBuilding>';
  const config = importer.readPathOfBuildingXml(configXml).config;
  check('PoB import: the active configuration set is read', config.bloodSandStance === 'SAND' && config.usePowerCharges === true
    && config.overridePowerCharges === 3, JSON.stringify(config));
}

// A code as Path of Building writes it (public/pobimport.js): skill and item sets, the active spec, PoB's markers on
// item lines (variants, rolls, crafted and fractured), flags after the mods, entities, and the stats it saved.
async function checkPathOfBuildingImport() {
  const importer = await import(pathToFileURL(path.join(root, 'public', 'pobimport.js')).href);
  const { deflateSync } = await import('node:zlib');
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding>
 <Build level="94" targetVersion="3_0" className="Witch" ascendClassName="Elementalist" mainSocketGroup="2">
  <PlayerStat stat="Life" value="4521"/><PlayerStat stat="CombinedDPS" value="1234567.8"/>
 </Build>
 <Tree activeSpec="2"><Spec treeVersion="3_24" nodes="99"/><Spec title="Endgame" treeVersion="3_25" classId="3" ascendClassId="2" nodes="1,2,3" masteryEffects="{4,5},{6,7}"><Sockets><Socket nodeId="9" itemId="3"/><Socket nodeId="10" itemId="0"/></Sockets></Spec></Tree>
 <Skills activeSkillSet="1"><SkillSet id="1">
  <Skill slot="Helmet" enabled="true"><Gem nameSpec="Hatred" skillId="Hatred" level="20" quality="20" enabled="true"/></Skill>
  <Skill slot="Body Armour" enabled="true" mainActiveSkill="2"><Gem nameSpec="Fireball" skillId="Fireball" level="21" quality="20"/><Gem nameSpec="Spell Echo" skillId="SupportMulticast" level="20"/><Gem nameSpec="Frostbolt" skillId="FrostBolt" level="20"/></Skill>
 </SkillSet></Skills>
 <Items activeItemSet="1"><Item id="1">
Rarity: RARE
Doom Visor
Hubris Circlet
Item Level: 86
Quality: 20
Sockets: B-B-B-B
Shaper Item
Implicits: 1
{crafted}+1 to Level of Socketed Gems
{range:0.5}+(60-80) to maximum Life
{fractured}+40% to Fire Resistance &amp; more
</Item><Item id="2">
Rarity: UNIQUE
Kaom's Heart
Glorious Plate
Selected Variant: 2
Implicits: 0
{variant:1}+500 to maximum Life
{variant:2}+1000 to maximum Life
Corrupted
</Item><Item id="3">
Rarity: MAGIC
Cobalt Jewel of the Pupil
Implicits: 0
+10 to Intelligence
</Item><ItemSet id="1"><Slot name="Helmet" itemId="1"/><Slot name="Body Armour" itemId="2"/><Slot name="Gloves" itemId="0"/></ItemSet></Items>
 <Notes>Hello &lt;notes&gt;</Notes>
</PathOfBuilding>`;
  const code = deflateSync(Buffer.from(xml)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
  const build = await importer.readPathOfBuildingCode(code);
  check('PoB import: class, level and ascendancy', build.className === 'Witch' && build.level === 94 && build.ascendancyName === 'Elementalist');
  check('PoB import: the active spec, its masteries and filled sockets', build.tree.title === 'Endgame' && build.tree.nodes.join(',') === '1,2,3'
    && JSON.stringify(build.tree.masteries) === '[{"id":"4","optionId":"5"},{"id":"6","optionId":"7"}]'
    && build.tree.sockets.length === 1 && build.tree.sockets[0].nodeId === '9', JSON.stringify(build.tree));
  check('PoB import: the main skill is the main group\'s chosen active gem', importer.mainSkillOf(build) === 'Frostbolt'
    && build.skillGroups[1].gems[1].support && !build.skillGroups[1].gems[0].support, String(importer.mainSkillOf(build)));
  check('PoB import: only filled slots of the active item set', build.slots.map(slot => slot.name).join(',') === 'Helmet,Body Armour',
    build.slots.map(slot => slot.name).join(','));
  const helmet = build.items.get('1');
  check('PoB import: a rare\'s name, base, header and lines', helmet.name === 'Doom Visor' && helmet.base === 'Hubris Circlet'
    && helmet.itemLevel === 86 && helmet.quality === 20 && helmet.sockets === 'B-B-B-B' && helmet.influences.join() === 'Shaper'
    && helmet.implicits.length === 1 && helmet.implicits[0].crafted && helmet.explicits.length === 2, JSON.stringify(helmet));
  check('PoB import: a roll fills in its range, markers become flags, entities are decoded',
    helmet.explicits[0].text === '+70 to maximum Life' && helmet.explicits[1].fractured && helmet.explicits[1].text === '+40% to Fire Resistance & more',
    JSON.stringify(helmet.explicits));
  const body = build.items.get('2');
  check('PoB import: a unique keeps its selected variant\'s lines and "Corrupted" is a flag',
    body.explicits.length === 1 && body.explicits[0].text === '+1000 to maximum Life' && body.corrupted, JSON.stringify(body));
  const jewel = build.items.get('3');
  check('PoB import: a magic item\'s name is its base', jewel.base === jewel.name && jewel.explicits.length === 1, JSON.stringify(jewel));
  check('PoB import: the saved stats and notes', importer.statValue(build, 'Life') === 4521 && importer.statValue(build, 'Missing') === null
    && build.notes === 'Hello <notes>');
  let refused = '';
  try {
    await importer.readPathOfBuildingCode('not a code!');
  } catch (error) {
    refused = error.message;
  }
  check('PoB import: text that isn\'t a code is refused with a reason', refused.includes('isn\'t a Path of Building code'), refused);
}
await checkPathOfBuildingImport();

// The Configuration tab (2026-12-02): the plan's assumptions as PoB inputs. Kept charges with their count, Rage, a
// condition held at least half the time on and one held less off, a totem build's two totem questions; the
// generated build's XML has a filled <Config> of <Input> elements PoB loads.
// ---------- multi-link rares (2026-12-06) ----------
// The main skill's links in another item than the six-link: its supported-by lines add supports (public/buildgen.js,
// itemSupportsOf), its sockets set how many socketed ones link (linkLimitOf), and The Squire adds the shield's three
// to a one-handed weapon's link.
function checkMultiLinkRares(gearIndex, gearModule, attackerBuild, scoreOf) {
  const engine = generator.gearEngineFor(scoreOf);
  const shieldBuild = { ...attackerBuild, weapon: 'shield', gear: undefined, supportReserve: undefined,
    uniques: attackerBuild.uniques.filter(unique => unique.slot !== 'offhand') };
  const baseName = name => name.replace(/ Support$/, '').toLowerCase();

  // Elder gloves holding a Cyclone's links.
  const gloved = gearModule.solveGearWithLinksIn(shieldBuild, gearIndex.gear, engine, 'endgame', 'gloves');
  const gloves = gloved.gear.items.find(item => item.slot === 'gloves');
  check('multi-link: the gloves hold the links, and only they', gloved.gear.linkSlot === 'gloves' && Boolean(gloves) && gloves.links === true
    && gloved.gear.items.filter(item => item.links).length === 1, gloved.gear.items.map(item => item.slot + (item.links ? '*' : '')).join(' '));
  const glovesText = gloves ? [...gloves.prefixes, ...gloves.suffixes].map(affix => affix.shown.toLowerCase()).join(' | ') : '';
  const fromGloves = generator.mainSkillSupports(gloved).filter(entry => entry.fromItem);
  check('multi-link: Cyclone takes supports from its gloves\' supported-by mods', fromGloves.length >= 1
    && fromGloves.every(entry => glovesText.includes('level ' + entry.level + ' ' + baseName(entry.support.name))),
    fromGloves.map(entry => entry.support.name + '@' + entry.level).join(', ') + ' / ' + glovesText);
  check('multi-link: four-socket gloves link three socketed supports', generator.linkedSupports(gloved).length <= 3,
    generator.linkedSupports(gloved).map(entry => entry.support.name).join(', '));
  check('multi-link: the gloves\' supports count in the score', scoreOf(gloved) > scoreOf({ ...gloved, gear: { ...gloved.gear,
    items: gloved.gear.items.map(item => (item.links ? { ...item, links: false } : item)) } }));
  const stored = gearModule.rebuildGear(gearModule.storeGear(gearModule.compactGear(gloved.gear)), gearIndex.gear);
  check('multi-link: stored gear keeps the link slot', stored.linkSlot === 'gloves' && stored.items.find(item => item.slot === 'gloves')?.links === true);
  check('multi-link: the card names the link item', gearModule.gearItemLabel(gearModule.compactGear(gloved.gear).items.find(item => item.slot === 'gloves')).includes('main skill\'s links'));

  // A stand-in link item with one supported-by line.
  const supportNamed = name => gearIndex.supports.find(support => support.name === name);
  const linkedIn = (slot, lines, build = shieldBuild) => ({ ...build, gear: { level: 'endgame', linkSlot: slot, items: [{ slot, key: 'standIn',
    links: true, baseItem: null, prefixes: [{ effects: lines }], suffixes: [], implicits: [], groups: new Set() }] } });
  const supportLine = (stat, value) => ({ kind: 'socketedSupport', stat, value });
  const fasterAttacks = generator.mainSkillSupports(linkedIn('gloves', [supportLine('Faster Attacks', 20)])).filter(entry => entry.fromItem);
  check('multi-link: a supported-by line counts as its support gem', fasterAttacks.length === 1 && fasterAttacks[0].support.name === 'Faster Attacks Support',
    fasterAttacks.map(entry => entry.support.name).join(', '));
  // Its level's own values (2026-12-09: poewiki's per level; an estimate of 2.5% a level below 20 before).
  const speedLine = supportNamed('Faster Attacks Support').effects.find(effect => effect.stat === 'attackSpeed');
  const lowSpeed = generator.mainSkillSupports(linkedIn('gloves', [supportLine('Faster Attacks', 16)])).find(entry => entry.fromItem)
    ?.support.effects.find(effect => effect.stat === 'attackSpeed').value;
  check('multi-link: a level 16 support has the gem\'s level 16 values', speedLine.byLevel && lowSpeed === speedLine.byLevel[16]
    && lowSpeed < speedLine.value, `${lowSpeed} of ${speedLine.value}`);
  check('multi-link: a support that changes how the skill is used doesn\'t count (Spell Totem on an attack)',
    generator.mainSkillSupports(linkedIn('boots', [supportLine('Spell Totem', 20)])).every(entry => !entry.fromItem));
  check('multi-link: a line on an item that doesn\'t hold the links counts nothing',
    generator.mainSkillSupports({ ...linkedIn('gloves', [supportLine('Faster Attacks', 20)]), gear: { ...linkedIn('gloves', [supportLine('Faster Attacks', 20)]).gear, linkSlot: 'helmet',
      items: [{ ...linkedIn('gloves', []).gear.items[0], links: false, prefixes: [{ effects: [supportLine('Faster Attacks', 20)] }] }] } }).every(entry => !entry.fromItem));

  // The same support socketed and from the item: the socket goes to the next one.
  const fasterAttacksEntry = { support: supportNamed('Faster Attacks Support'), via: 'skill' };
  const reserveEntry = { support: supportNamed('Brutality Support'), via: 'skill' };
  const withDuplicate = linkedIn('gloves', [supportLine('Faster Attacks', 20)],
    { ...shieldBuild, supports: [fasterAttacksEntry, ...shieldBuild.supports.filter(entry => entry.support.name !== 'Faster Attacks Support' && entry.support.name !== 'Brutality Support').slice(0, 2)],
      supportReserve: [reserveEntry] });
  const duplicateLinked = generator.linkedSupports(withDuplicate).map(entry => entry.support.name);
  check('multi-link: a support the item gives frees its socket for the reserve', !duplicateLinked.includes('Faster Attacks Support')
    && duplicateLinked.includes('Brutality Support') && duplicateLinked.length === 3, duplicateLinked.join(', '));

  // The Squire: two supports in the one-handed weapon, three in the shield.
  const squire = gearIndex.uniques.find(unique => unique.name === 'The Squire');
  check('multi-link: The Squire is read as supporting the main hand', Boolean(squire) && squire.slot === 'offhand'
    && squire.effects.some(effect => effect.kind === 'flag' && effect.stat === 'socketedSupportsMainHand'));
  if (squire) {
    const fiveSupports = shieldBuild.supports.slice(0, 5);
    const squired = { ...shieldBuild, supports: fiveSupports, uniques: [...shieldBuild.uniques, squire] };
    check('multi-link: with The Squire the main hand holds the links', gearModule.linkSlotOf(squired) === 'weapon');
    check('multi-link: the weapon and The Squire link five supports', generator.linkedSupports(squired).length === fiveSupports.length,
      generator.linkedSupports(squired).length + ' of ' + fiveSupports.length);
    const weaponOnly = { ...shieldBuild, supports: fiveSupports, gear: { level: 'endgame', linkSlot: 'weapon', items: [] } };
    check('multi-link: a one-handed weapon alone links two', generator.linkedSupports(weaponOnly).length === Math.min(2, fiveSupports.length));
    // A supported-by line on the weapon adds a sixth support to The Squire's five links: more than a six-link's five.
    // (Which mods the solver takes is the score's choice: under the DPS floor it can prefer the weapon's own damage,
    // 2026-12-10, so the mechanic is checked on a weapon that carries the line.)
    const squiredWithLine = { ...linkedIn('weapon', [supportLine('Faster Attacks', 20)], squired) };
    const squiredSupports = generator.mainSkillSupports(squiredWithLine);
    check('multi-link: a weapon with The Squire passes a six-link', squiredSupports.some(entry => entry.fromItem)
      && squiredSupports.length > 5, squiredSupports.map(entry => entry.support.name).join(', '));
    const solvedSquire = gearModule.solveGearWithLinksIn(squired, gearIndex.gear, engine, 'endgame', 'weapon');
    check('multi-link: the solver keeps The Squire\'s five links', generator.mainSkillSupports(solvedSquire).length >= 5,
      generator.mainSkillSupports(solvedSquire).map(entry => entry.support.name).join(', '));
  }

  // The Bringer of Rain: no body armour, so its own three supports link the skill in the helmet.
  const bringer = gearIndex.uniques.find(unique => unique.name === 'The Bringer of Rain');
  if (bringer) {
    const rained = { ...shieldBuild, uniques: [...shieldBuild.uniques.filter(unique => unique.slot !== 'helmet' && unique.slot !== 'body'), bringer] };
    const fromBringer = generator.mainSkillSupports(rained).filter(entry => entry.fromItem).map(entry => entry.support.name);
    check('multi-link: The Bringer of Rain supports the skill linked in it', ['Melee Physical Damage Support', 'Faster Attacks Support'].every(name => fromBringer.includes(name)),
      fromBringer.join(', '));
    check('multi-link: without a body armour the link is a four-link', generator.linkedSupports(rained).length <= 3);
  }
}

function checkConfigExport(exporter, xml) {
  const inputs = exporter.configInputs({
    uptimes: { onslaught: 0.5, enemyShocked: 0.4, closeRange: 1, totem: 1, channel: 0, other: 0.9 },
    charges: { frenzy: 3, power: 0, endurance: 2.6 }, rage: 25,
  });
  const byName = new Map(inputs.map(input => [input.name, input.boolean ?? input.number ?? input.string]));
  check('PoB export: config sets charges, Rage and conditions held half the time or more',
    byName.get('useFrenzyCharges') === 'true' && byName.get('overrideFrenzyCharges') === 3
    && byName.get('overrideEnduranceCharges') === 3 && !byName.has('usePowerCharges') && byName.get('multiplierRage') === 25
    && byName.get('buffOnslaught') === 'true' && byName.get('conditionAtCloseRange') === 'true'
    && byName.get('conditionSummonedTotemRecently') === 'true' && byName.get('conditionHaveTotem') === 'true'
    && !byName.has('conditionEnemyShocked') && !byName.has('conditionChannelling') && byName.get('enemyIsBoss') === 'Pinnacle'
    && inputs.length === 10,
    JSON.stringify(inputs));
  const config = (xml.match(/<Config>(.*?)<\/Config>/s) || [, null])[1];
  check('PoB export: the build carries a Configuration of inputs',
    config !== null && config.length > 0 && /^(<Input name="\w+" (boolean="true"|number="\d+"|string="\w+")\/>)+$/.test(config), String(config));
  const shown = [...(config || '').matchAll(/name="(\w+)" (?:boolean="true"|number="(\d+)"|string="(\w+)")/g)].map(match => match[1] + (match[2] || match[3] ? '=' + (match[2] || match[3]) : ''));
  console.log('     (PoB configuration: ' + (shown.join(', ') || 'nothing') + ')');
}

// Warcries (2026-12-02). Without planned warcries, the player's report: a melee Juggernaut uses them 75% of a pinnacle
// fight, a Berserker all of it, others the generic half. With them, the exert model (exertOf): Intimidating Cry is a
// warcry buff on Autoexertion reserving 20% mana; it exerts a share of the attacks below 1, twice that with War
// Bringer's doubled exerts; a "per exerting warcry" line counts that share, an "exerted attacks" line reaches the skill
// only with a warcry, and a spell is never exerted.
function checkWarcryUptime(plannedBuild, index) {
  // Without supports that make the skill never exerted (Multistrike adds NeverExertable): the exert checks need a
  // skill a warcry can exert.
  const build = { ...plannedBuild, supports: plannedBuild.supports.filter(entry => !((entry.support || entry).added || []).includes('NeverExertable')) };
  const warcryLine = { name: 'Warcry test line', effects: [{ kind: 'more', stat: 'damage', tags: ['attack', 'melee'], value: 12, condition: 'warcry' }] };
  const withoutWarcries = { ...build, buffs: build.buffs.filter(buff => buff.kind !== 'warcry') };
  const withLine = ascendancyName => ({ ...withoutWarcries, ascendancy: { ...build.ascendancy, name: ascendancyName }, notables: [...build.notables, warcryLine] });
  const uptimeOf = ascendancyName => generator.assumedConditionsOf(withLine(ascendancyName)).uptimes.warcry;
  check('warcry: without warcries, a melee Juggernaut 75%, a Berserker 100%, a Slayer the generic 50%',
    build.skill.tags.includes('melee') && uptimeOf('Juggernaut') === 0.75 && uptimeOf('Berserker') === 1 && uptimeOf('Slayer') === 0.5,
    [uptimeOf('Juggernaut'), uptimeOf('Berserker'), uptimeOf('Slayer')].join(', '));
  const intimidating = index.buffs.find(buff => buff.name === 'Intimidating Cry');
  check('warcry: Intimidating Cry is a warcry buff on Autoexertion with its double damage',
    intimidating?.kind === 'warcry' && intimidating.reservation === 20 && intimidating.exert.count === 2
    && intimidating.effects.some(effect => effect.value === 100 && effect.condition === 'exertedBy:Intimidating Cry'), JSON.stringify(intimidating));
  if (!intimidating) {
    return;
  }
  const perWarcry = { name: 'Per warcry test line', effects: [{ kind: 'more', stat: 'damage', tags: ['attack', 'melee'], value: 10, condition: 'perExertingWarcry' }] };
  const exertedLine = { name: 'Exerted test line', effects: [{ kind: 'increased', stat: 'damage', tags: ['attack', 'exerted'], value: 30 }] };
  const doubled = { name: 'Doubled exerts', effects: [{ kind: 'flag', stat: 'doubleExerts' }] };
  const withCry = { ...withoutWarcries, buffs: [...withoutWarcries.buffs, intimidating], notables: [...build.notables, perWarcry, exertedLine] };
  const exert = generator.assumedConditionsOf(withCry).exert;
  const doubledExert = generator.assumedConditionsOf({ ...withCry, notables: [...withCry.notables, doubled] }).exert;
  check('warcry: Intimidating Cry exerts part of the attacks, twice as many with doubled exerts',
    exert !== null && exert.shares['Intimidating Cry'] > 0 && exert.shares['Intimidating Cry'] < 0.5
    && Math.abs(doubledExert.shares['Intimidating Cry'] - Math.min(1, 2 * exert.shares['Intimidating Cry'])) < 1e-9
    && Math.abs(exert.perAttack - exert.shares['Intimidating Cry']) < 1e-9, JSON.stringify([exert, doubledExert]));
  const context = generator.buildContext(withCry);
  const bareContext = generator.buildContext(withoutWarcries);
  check('warcry: exerted-attack lines reach the skill only when a warcry exerts it',
    generator.effectReaches(exertedLine.effects[0], context) && !generator.effectReaches(exertedLine.effects[0], bareContext));
  // A buff's own cooldown line is about that skill: Blood and Sand's 50% didn't speed up the warcries (2026-12-02).
  const bloodAndSand = index.buffs.find(buff => buff.name === 'Blood and Sand (Blood Stance)');
  const withStance = bloodAndSand ? generator.assumedConditionsOf({ ...withCry, buffs: [...withCry.buffs, bloodAndSand] }).exert : null;
  check("warcry: a buff's own cooldown line doesn't speed up the warcries",
    withStance !== null && Math.abs(withStance.shares['Intimidating Cry'] - exert.shares['Intimidating Cry']) < 0.02,
    JSON.stringify([withStance?.shares, exert.shares]));
  // Stances (2026-12-06): a stance buff is offered in each stance, a build holds one stance, and its lines count only in
  // it; the export sets Path of Building's Stance.
  const fleshSand = index.buffs.find(buff => buff.name === 'Flesh and Stone (Sand Stance)');
  const fleshBlood = index.buffs.find(buff => buff.name === 'Flesh and Stone (Blood Stance)');
  check('stance: Flesh and Stone is offered in either stance', Boolean(fleshSand && fleshBlood));
  check('stance: a build holds one stance', Boolean(fleshSand && bloodAndSand)
    && !generator.canAddBuff({ ...withCry, buffs: [bloodAndSand] }, fleshSand));
  if (fleshSand && fleshBlood) {
    const sandBuild = { ...withCry, buffs: [fleshSand] };
    const bloodBuild = { ...withCry, buffs: [fleshBlood] };
    check('stance: Sand Stance lowers damage taken, Blood Stance does not',
      generator.evaluateBuild(sandBuild).defence > generator.evaluateBuild(bloodBuild).defence,
      generator.evaluateBuild(sandBuild).defence + ' vs ' + generator.evaluateBuild(bloodBuild).defence);
    check('stance: the plan reports its stance for Path of Building', generator.assumedConditionsOf(sandBuild).stance === 'sand');
  }
  const spell = index.skills.find(skill => skill.name === 'Fireball');
  const spellExert = spell ? generator.assumedConditionsOf({ ...withCry, skill: spell, supports: [] }).exert : null;
  check('warcry: a spell is never exerted', spellExert !== null && spellExert.share === 0, JSON.stringify(spellExert));
}

// The player's four-warcry package (2026-12-02): Battlemage's, Intimidating, Seismic and Infernal Cry on Autoexertion,
// the six-link's last socket the curse Battlemage's Cry triggers, Enlighten, or nothing. Enlighten reserves 92% as
// much for the warcries; with a sixth link no fifth warcry fits; the triggered curse counts at full effect; the PoB
// export puts the curse or Enlighten in the warcry group.
function checkAutoexertionLinks(exporter, build, index) {
  const named = name => index.buffs.find(buff => buff.name === name);
  const warcries = ["Battlemage's Cry", 'Intimidating Cry', 'Seismic Cry', 'Infernal Cry'].map(named);
  const curse = build.buffs.find(buff => buff.kind === 'curse');
  if (warcries.some(warcry => !warcry) || !curse) {
    check('package: the four warcries and a curse are in the data and the build', false);
    return;
  }
  const packed = { ...build, buffs: [curse, ...warcries] };
  const reservedOf = link => generator.compactBuild({ ...packed, autoexertionLink: link }, generator.evaluateBuild({ ...packed, autoexertionLink: link })).reserved;
  check('package: Enlighten reserves 92% as much for the warcries', Math.abs(reservedOf('enlighten') / reservedOf(null) - 0.92) < 0.01,
    reservedOf('enlighten') + ' vs ' + reservedOf(null));
  const rallying = named('Rallying Cry');
  check('package: with a sixth link no fifth warcry fits',
    !generator.canAddBuff({ ...packed, autoexertionLink: 'curse' }, rallying) && !generator.canAddBuff({ ...packed, autoexertionLink: 'enlighten' }, rallying));
  const scoreOf = link => generator.evaluateBuild({ ...packed, autoexertionLink: link }).score;
  check('package: the curse Battlemage\'s Cry triggers counts at full effect', scoreOf('curse') > scoreOf(null),
    scoreOf('curse').toFixed(2) + ' vs ' + scoreOf(null).toFixed(2));
  const { xml } = exporter.pathOfBuildingXml({ ...packed, autoexertionLink: 'curse' }, index);
  const group = (xml.match(/label="Warcries \(Autoexertion\)"[^>]*>(.*?)<\/Skill>/) || [, ''])[1];
  const curseGroups = xml.split('label="' + curse.name + '"').length - 1;
  const enlightenXml = exporter.pathOfBuildingXml({ ...packed, autoexertionLink: 'enlighten' }, index).xml;
  check('package: the PoB export links the curse or Enlighten in the warcry group',
    group.includes('nameSpec="' + curse.name + '"') && curseGroups === 0 && /label="Warcries \(Autoexertion\)"[^>]*>.*nameSpec="Enlighten" skillId="SupportEnlighten" level="3"/.test(enlightenXml), group);
  // The Grey Spire has no sockets: the main skill's six-link goes in the body armour and the warcry group in a
  // four-socket item, Autoexertion and three warcries (2026-12-02: a Tectonic Slam Juggernaut linked five gems there).
  const spire = index.uniques.find(unique => unique.name === 'The Grey Spire');
  if (!spire) {
    check('package: The Grey Spire is in the data', false);
  } else {
    const spireBuild = { ...build, uniques: [...build.uniques.filter(unique => unique.slot !== spire.slot), spire] };
    const threeWarcries = { ...spireBuild, buffs: [curse, ...warcries.slice(0, 3)] };
    const twoWarcries = { ...spireBuild, buffs: [curse, ...warcries.slice(0, 2)] };
    check('package: with The Grey Spire the warcry group fits a four-socket item',
      !generator.canAddBuff(threeWarcries, warcries[3]) && generator.canAddBuff(twoWarcries, warcries[2])
      && !generator.canAddBuff({ ...twoWarcries, autoexertionLink: 'curse' }, warcries[2]));
  }
  // "while Leeching" holds for a build with life leech that reaches its skill, and never without (it read as "other",
  // half the time for every build, until 2026-12-02).
  const perseverance = [...index.tree.nodes.values()].find(node => node.name === "Gladiator's Perseverance");
  if (!perseverance) {
    check("leeching: Gladiator's Perseverance is in the tree", false);
  } else {
    const withNotable = { ...build, tree: { ...build.tree, effects: [...build.tree.effects, ...perseverance.effects] } };
    const uptime = generator.assumedConditionsOf(withNotable).uptimes.leeching;
    const attack = build.skill.types.includes('Attack');
    check("leeching: Gladiator's Perseverance's leech makes an attack build leech, not a spell build", attack ? uptime === 0.9 : uptime === 0,
      build.skill.name + ' ' + uptime);
  }
}

// PoB reads a jewel's radius only from its "Radius:" line; an Impossible Escape without one fails PoB's import
// (PassiveSpec.lua, NodesInIntuitiveLeapLikeRadius: nodesInRadius[nil]). A ring (Thread of Hope) is "Variable".
// Flask crafting (public/buildflasks.js, 2026-12-01): every ailment gets an immunity while suffixes are free, the
// life flask's suffix first; affixes that change a flask count in its uptime; stored crafts come back the same.
async function checkFlaskCrafting(gearIndex, build, scoreOf) {
  const flaskModule = await import(pathToFileURL(path.join(root, 'public', 'buildflasks.js')).href);
  const pools = gearIndex.flaskCrafts;
  check('flasks: the gear data has the utility and life flask pools', Boolean(pools?.utility && pools?.life),
    Object.keys(pools || {}).join(', '));
  if (!pools?.utility || !pools?.life) {
    return;
  }
  const flaskNamed = name => gearIndex.flasks.find(flask => flask.name === name);
  const flasks = ['Granite Flask', 'Jade Flask', 'Quicksilver Flask', 'Iron Flask'].map(flaskNamed).filter(Boolean);
  const plain = { ...build, flasks };
  const crafted = flaskModule.withCraftedFlasks(plain, pools, scoreOf, new Set());
  const immunities = new Set(flaskModule.craftImmunitiesOf(crafted.lifeFlaskCraft));
  for (const flask of crafted.flasks) {
    for (const ailment of flaskModule.craftImmunitiesOf(flask.craft)) {
      immunities.add(ailment);
    }
  }
  const missing = flaskModule.FLASK_AILMENTS.filter(ailment => !immunities.has(ailment));
  check('flasks: four utility flasks and the life flask cover all five ailments', missing.length === 0, 'missing ' + missing.join(', '));
  check('flasks: the life flask\'s suffix covers bleeding', flaskModule.craftImmunitiesOf(crafted.lifeFlaskCraft).includes('bleed'),
    crafted.lifeFlaskCraft?.suffix?.shown);
  const coveredFreeze = flaskModule.withCraftedFlasks(plain, pools, scoreOf, new Set(['freeze']));
  const freezeAffixes = coveredFreeze.flasks.filter(flask => flaskModule.craftImmunitiesOf(flask.craft).includes('freeze'));
  check('flasks: no freeze immunity crafted when the build already can\'t be frozen', freezeAffixes.length === 0,
    freezeAffixes.map(flask => flask.name).join(', '));
  // A Granite Flask is up a fraction of a fight, so a longer duration raises its armour and the score.
  const granite = { ...build, flasks: [flaskNamed('Granite Flask')] };
  const duration = pools.utility.prefixes.find(affix => affix.local.duration > 0 && Object.keys(affix.local).length === 1);
  const longer = { ...granite, flasks: [{ ...granite.flasks[0], craft: { prefix: duration, suffix: null } }] };
  check('flasks: an increased-duration prefix raises a Granite Flask\'s worth', Boolean(duration) && scoreOf(longer) > scoreOf(granite),
    `${scoreOf(longer)} vs ${scoreOf(granite)}`);
  const lifeAmount = pools.life.prefixes.find(affix => affix.local.amountRecovered > 0 && !affix.local.recoveryRate);
  const recovering = { ...build, flasks: [], lifeFlaskCraft: { prefix: lifeAmount, suffix: null } };
  check('flasks: more life recovered by the life flask raises the score', Boolean(lifeAmount) && scoreOf(recovering) > scoreOf({ ...build, flasks: [] }));
  const stored = flaskModule.storeFlaskCrafts(crafted);
  const restored = flaskModule.withStoredFlaskCrafts(plain, stored, pools);
  check('flasks: stored crafts come back the same', scoreOf(restored) === scoreOf(crafted), `${scoreOf(restored)} vs ${scoreOf(crafted)}`);
}

async function checkRadiusJewelExport(exporter, build, index) {
  const escapeName = [...index.uniqueItems.keys()].find(name => name.startsWith('Impossible Escape ('));
  const threadName = [...index.uniqueItems.keys()].find(name => name.startsWith('Thread of Hope ('));
  const socketIds = [...index.tree.nodes.entries()].filter(([, node]) => node.kind === 'jewel').map(([id]) => id);
  const jewels = [];
  if (escapeName) {
    jewels.push({ kind: 'radius', name: escapeName, socket: socketIds[0] });
  }
  if (threadName) {
    jewels.push({ kind: 'radius', name: threadName, socket: socketIds[1] });
  }
  // A timeless jewel goes in with a middle seed and the conqueror of its keystone (2026-12-01; it was left out, an
  // empty socket in PoB): Brutal Restraint's Dance with Death is Asenath's.
  jewels.push({ kind: 'timeless', name: 'Brutal Restraint: Dance with Death', jewel: 'Brutal Restraint', keystone: 'Dance with Death',
    conquers: 'Elemental Equilibrium', socket: socketIds[2] });
  const withJewels = { ...build, tree: { ...build.tree, jewels } };
  const { xml } = exporter.pathOfBuildingXml(withJewels, index);
  check('PoB export: Impossible Escape has its Small radius, Thread of Hope a Variable one',
    escapeName !== undefined && threadName !== undefined
    && /Impossible Escape\s+Viridian Jewel\s+Radius: Small\s/.test(xml) && /Thread of Hope\s+Crimson Jewel\s+Radius: Variable\s/.test(xml),
    String(escapeName) + ', ' + String(threadName));
  check('PoB export: a timeless jewel has its seed and its keystone\'s conqueror',
    xml.includes('Denoted service of 4250 dekhara in the akhara of Asenath') && xml.includes('Radius: Large'));
  await checkClusterJewelExport(exporter, build, index);
}

// A large cluster jewel goes in with its enchant and notables, and its 8 passives are allocated by the ids PoB gives
// them (2026-12-02; it was left out, an empty socket in PoB). The outer socket 2491 has expansion index 3, so PoB
// numbers its places from 0x10000 + 3 * 64 + 2 * 16 = 65760; its inner sockets 0 and 2 are 10532 and 46519.
async function checkClusterJewelExport(exporter, build, index) {
  const type = (index.largeClusters || []).find(entry => entry.name === 'Axe and Sword Damage');
  const socket = '2491';
  if (!type || !index.tree.pob?.clusterSockets?.[socket]) {
    check('PoB export: the tree data has the large cluster sockets and cluster types', false);
    return;
  }
  const notables = type.notables.slice(0, 3).map(notable => notable.name);
  // Its two inner sockets hold the build's rare jewel (2026-12-02; they were left empty).
  const innerJewels = [{ name: 'Rare jewel', lines: ['7% increased maximum Life'] }, { name: 'Rare jewel', lines: ['7% increased maximum Life'] }];
  const jewel = { kind: 'cluster', name: 'Large Cluster Jewel (Axe and Sword Damage)', clusterType: type.name, notables, socket, innerJewels };
  const withCluster = { ...build, tree: { ...build.tree, nodes: [...build.tree.nodes, socket], jewels: [jewel] } };
  const { xml, leftOut } = exporter.pathOfBuildingXml(withCluster, index);
  const nodeIds = xml.match(/ nodes="([^"]*)"/)[1].split(',');
  const expected = ['65760', '65762', '65765', '65766', '65767', '65770', '10532', '46519'];
  check('PoB export: a large cluster jewel has its enchant and notables',
    !leftOut.includes(jewel.name) && xml.includes('Added Small Passive Skills grant: Axe Attacks deal 12% increased Damage with Hits and Ailments')
    && xml.includes('2 Added Passive Skills are Jewel Sockets') && notables.every(name => xml.includes('1 Added Passive Skill is ' + name))
    && xml.includes('<Socket nodeId="2491"'));
  check('PoB export: a large cluster jewel\'s 8 passives are allocated by PoB\'s ids',
    expected.every(id => nodeIds.includes(id)) && xml.includes('clusterHashFormatVersion="2"'),
    expected.filter(id => !nodeIds.includes(id)).join(', '));
  check('PoB export: a large cluster jewel\'s inner sockets hold the rare jewel',
    xml.includes('<Socket nodeId="10532"') && xml.includes('<Socket nodeId="46519"'));
  // Our DPS reads the cluster back (public/pobdps.js): its type, notables and passives, and the inner sockets' jewels.
  const importer = await import(pathToFileURL(path.join(root, 'public', 'pobimport.js')).href);
  const pobdps = await import(pathToFileURL(path.join(root, 'public', 'pobdps.js')).href);
  const clusterLeftOut = pobdps.ourCalculationOf(importer.readPathOfBuildingXml(xml), index).leftOut;
  check('our DPS: a large cluster jewel, its passives and its inner jewels are read',
    !clusterLeftOut.some(entry => /cluster|socket our tree|passives our tree|7% increased maximum Life/.test(entry)),
    clusterLeftOut.join('; '));
  // PoB finds a two-line type by its enchant lines in the game's order (2026-12-02: a Mace and Staff cluster had them
  // the other way round, Mace first, and PoB read no type): Staff comes first, Claw before Dagger.
  const maceStaff = (index.largeClusters || []).find(entry => entry.tag === 'affliction_mace_and_staff_damage');
  const maceJewel = { ...jewel, name: 'Large Cluster Jewel (Mace and Staff)', clusterType: maceStaff?.name, notables: (maceStaff?.notables || []).slice(0, 3).map(notable => notable.name) };
  const maceXml = maceStaff ? exporter.pathOfBuildingXml({ ...withCluster, tree: { ...withCluster.tree, jewels: [maceJewel] } }, index).xml : '';
  check('PoB export: a two-line cluster enchant is in the game\'s order',
    maceXml.includes('Added Small Passive Skills grant: Staff Attacks deal 12% increased Damage with Hits and Ailments\n'
      + '{crafted}Added Small Passive Skills grant: Mace or Sceptre Attacks deal 12% increased Damage with Hits and Ailments'));
  // A bloodline's small passive is a piece of its own, and lies on its notable's path: a Cyclone Slayer took Unlight
  // Silhouette, which did nothing for it, for the Life passive before it (a player's report, 2026-12-02).
  const life = (index.bloodlineNotables || []).find(entry => entry.name === 'Life (path to Unlight Silhouette)');
  const unlight = (index.bloodlineNotables || []).find(entry => entry.name === 'Unlight Silhouette');
  check('bloodline: a small passive on a notable\'s path is a one-point piece the notable already counts',
    Boolean(life && unlight) && life.points === 1 && unlight.pathNodeIds.includes(life.nodeId));
  await checkChargesKept(build);
}

// Charges are kept as often as their sources trigger (2026-12-02): any source counted as the full maximum, and a
// "+1 to Minimum" line counted as an endless source. 20% on block brings 0.2 x 0.5 x 10 = 1 Power Charge in a
// charge's duration; a minimum alone keeps the minimum; a sure charge on hit keeps the maximum, which Masterful
// Form's added Frenzy Charge raises, and its Endurance Charges with it.
// Stacker pieces whose lines were misread until 2026-12-03: Tempered by War's less resistance and its damage taken
// as fire, The Ivory Tower's energy shield per reserved life, Replica Alberon's Warpath's chaos-only damage and Dark
// Bargain of Trarthus's life sacrifice.
function checkStackerPieces(index, bareArc, bareDefence) {
  const named = (list, name) => list.find(entry => entry.name === name);
  const temperedByWar = timelessKeystoneNamed(index, 'Tempered by War');
  const temperedDefence = generator.evaluateBuild({ ...bareArc, keystones: [temperedByWar] }).defence;
  check('stackers: Tempered by War lowers effective HP when nothing raises fire resistance', temperedDefence < bareDefence,
    temperedDefence.toFixed(3) + ' vs ' + bareDefence.toFixed(3));
  const physicalAsLightning = { name: 'physical taken as lightning', effects: [{ kind: 'flat', stat: 'damageTakenAs', tags: ['lightning'], from: ['physical'], value: 50 }] };
  const takenAsDefence = generator.evaluateBuild({ ...bareArc, notables: [physicalAsLightning] }).defence;
  check('stackers: physical damage taken as lightning meets lightning resistance', takenAsDefence > bareDefence * 1.1,
    takenAsDefence.toFixed(3) + ' vs ' + bareDefence.toFixed(3));

  const ivoryTower = named(index.uniques, 'The Ivory Tower');
  const lifeAura = index.buffs.find(buff => buff.reservesLife && buff.kind === 'aura' && buff.reservationFlat > 0);
  const energyShieldOf = build => generator.evaluateBuild(build).energyShield;
  const towerGain = energyShieldOf({ ...bareArc, uniques: [ivoryTower] }) - energyShieldOf(bareArc);
  const towerGainReserving = energyShieldOf({ ...bareArc, uniques: [ivoryTower], buffs: [lifeAura] }) - energyShieldOf({ ...bareArc, buffs: [lifeAura] });
  check('stackers: The Ivory Tower gives energy shield for reserved life only', towerGain < 1 && towerGainReserving > 50,
    (lifeAura ? lifeAura.name : 'no life aura') + ': ' + towerGain.toFixed(1) + ' without, ' + towerGainReserving.toFixed(1) + ' reserving');

  const replicaAlberon = named(index.uniques, "Replica Alberon's Warpath");
  const arcOffence = generator.evaluateBuild(bareArc).offence;
  const chaosOnlyOffence = generator.evaluateBuild({ ...bareArc, uniques: [replicaAlberon] }).offence;
  check('stackers: Replica Alberon\'s Warpath stops a lightning skill\'s damage', chaosOnlyOffence < arcOffence * 0.1,
    chaosOnlyOffence.toFixed(3) + ' vs ' + arcOffence.toFixed(3));

  const trarthus = named(index.skills, 'Dark Bargain of Trarthus');
  const bareTrarthus = { ...bareArc, skill: trarthus, weapon: 'none' };
  const moreLife = line => ({ name: 'life ' + line, effects: [{ kind: 'flat', stat: 'life', value: line }] });
  const trarthusOffence = generator.evaluateBuild(bareTrarthus).offence;
  const trarthusWithLife = generator.evaluateBuild({ ...bareTrarthus, notables: [moreLife(3000)] }).offence;
  check('stackers: Dark Bargain of Trarthus deals more with more life', trarthusWithLife > trarthusOffence * 1.5,
    trarthusWithLife.toFixed(3) + ' vs ' + trarthusOffence.toFixed(3));
  const sacrificeUpkeep = generator.evaluateBuild(bareTrarthus).upkeep;
  check('stackers: Dark Bargain of Trarthus\'s sacrifice needs life to come back', sacrificeUpkeep.share < 1 && sacrificeUpkeep.limitedBySacrifice === true,
    sacrificeUpkeep.share.toFixed(3));
}

// A timeless jewel's keystone as a piece, read from the shipped mechanics file (the test index may be prepared
// without the tree the timeless choices need).
function timelessKeystoneNamed(index, name) {
  const mechanics = JSON.parse(fs.readFileSync(mechanicsFile, 'utf8'));
  for (const jewel of mechanics.timeless.jewels) {
    for (const keystone of jewel.keystones) {
      if (keystone.name === name) {
        return { name, effects: keystone.effects };
      }
    }
  }
  return null;
}

async function checkChargesKept(build) {
  const generator = await import(pathToFileURL(path.join(root, 'public', 'buildgen.js')).href);
  const piece = effects => ({ name: 'charge test', effects });
  const chargesWith = effects => {
    // Without the build's supports too: one may be a charge source of its own (Ice Bite's Frenzy Charges, linked to
    // the Boneshatter plan since added damage of any type counts, 2026-12-10).
    const plain = { ...build, supports: [], notables: [piece(effects)], keystones: [], uniques: [], buffs: [], flasks: [], tree: null, gear: null };
    return generator.buildContext(plain);
  };
  const onBlock = chargesWith([{ kind: 'chance', stat: 'powerCharge', value: 20, condition: 'onBlock' }]);
  const minimumOnly = chargesWith([{ kind: 'limit', stat: 'minimumFrenzyCharges', value: 1 }]);
  const sure = [{ kind: 'chance', stat: 'frenzyCharge', value: 100, condition: 'onHit' }, { kind: 'chance', stat: 'enduranceCharge', value: 100, condition: 'onHit' }];
  const masterful = chargesWith([...sure, { kind: 'limit', stat: 'frenzyCharges', value: 1 }, { kind: 'flag', stat: 'enduranceMaxEqualsFrenzy' }]);
  check('charges: kept as often as their source triggers, a minimum alone kept at the minimum',
    Math.abs(onBlock.powerCharges - 1) < 1e-9 && minimumOnly.frenzyCharges === 1,
    onBlock.powerCharges + ' power, ' + minimumOnly.frenzyCharges + ' frenzy');
  check('charges: Masterful Form raises Frenzy and Endurance Charges together', masterful.frenzyCharges === 4 && masterful.enduranceCharges === 4,
    masterful.frenzyCharges + ' frenzy, ' + masterful.enduranceCharges + ' endurance');
}

if (failures.length > 0) {
  console.log('\n' + failures.length + ' failed.');
  process.exit(1);
}
console.log('\nAll passed.');

// Tests of the Build maker (PoE 2)'s engine and search (npm run test:builds2): the rules it applies, worked out by hand
// here, and whole plans of a few skills held to what a build must be. Reads the committed data files and, where the
// site was built with the crafting data, the gear; without it the gear checks are skipped and said so.
import fs from 'node:fs';
import os from 'node:os';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const load = name => import(pathToFileURL(path.join(ROOT, 'public', name)).href);
const { prepareMechanics2, evaluateBuild, fullPlan2, summarizeBuild, contextOf, effectCounts, ascendanciesOf, treeOfClass, ascendancyTreeOf,
  SUPPORT_SOCKETS, spiritCost, endgameVerdict, ENDGAME_BAR, withAugments, shareOverFight, armourEffects, withSameStatsAdded, weaponOf,
  jewelsWorn, fillEachSocket, planOptions2, largestHits, treeAsDrawn, idsOnTree, hitsGrantedBy, strikesBeside, supportAllowed } = await load('build2gen.js');
const { pathOfBuilding2Xml } = await load('pob2export.js');
const { encodePathOfBuildingCode, readPathOfBuildingCode, readItemText, mainSkillOf } = await load('pobimport.js');
const { passivesByTree, slotRows } = await load('pob2view.js');
const { ourCalculation2, factsForChanges } = await load('pob2dps.js');
const { triedChanges, changesToShow, factsAfter } = await load('pob2changes.js');
const { readLine, withLegacies } = await load('linereader2.js');
const { emptyLimits, skillWeaponPairs, allowedAscendancies, quickScores, chooseForFullPlans2, plannedCard, FULL_PLANS2 } = await load('build2search.js');

// The slow blocks are parts: each runs in a process of its own, a few at a time, when the quick ones are done.
const PART_FLAG = '--part=';
const onlyPart = process.argv.map(word => (word.startsWith(PART_FLAG) ? word.slice(PART_FLAG.length) : null)).find(name => name !== null) ?? null;
const partNames = [];
let isInPart = false;
let failures = 0;

function part(name, run) {
  partNames.push(name);
  if (name === onlyPart) {
    isInPart = true;
    run();
    isInPart = false;
  }
}

// A part that waits for something: call it with await, or its later checks count for nothing.
async function waitingPart(name, run) {
  partNames.push(name);
  if (name === onlyPart) {
    isInPart = true;
    await run();
    isInPart = false;
  }
}

function runPart(name) {
  return new Promise(resolve => {
    execFile(process.execPath, [fileURLToPath(import.meta.url), PART_FLAG + name], { maxBuffer: 1 << 26 }, (error, output, problems) => {
      process.stdout.write('---- ' + name + '\n' + output + problems);
      resolve(error === null);
    });
  });
}

async function runParts() {
  const waiting = [...partNames];
  const oneAfterAnother = async () => {
    while (waiting.length > 0) {
      const name = waiting.shift();
      if (!await runPart(name)) {
        failures += 1;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.floor(os.availableParallelism() / 2)) }, oneAfterAnother));
}


function check(name, isRight, detail = '') {
  if ((onlyPart !== null) !== isInPart) {
    return; // another process checks it
  }
  if (!isRight) {
    failures += 1;
  }
  console.log((isRight ? 'ok    ' : 'FAIL  ') + name + (isRight || !detail ? '' : ': ' + detail));
}

function near(name, actual, expected, tolerance = 1e-6) {
  check(name, Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), actual + ', expected ' + expected);
}

// The share of a 30 second fight with one of the last `hits` hits having done it, added up in small steps from the first hit on.
function shareInFight(chance, hits, hitsPerSecond = 1) {
  const steps = 200000;
  let sum = 0;
  for (let step = 0; step < steps; step += 1) {
    const seconds = (step + 0.5) / steps * 30;
    sum += 1 - Math.pow(1 - chance, Math.min(hits, 1 + seconds * hitsPerSecond));
  }
  return sum / steps;
}

function readJson(...parts) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', ...parts), 'utf8'));
}

const gearFile = path.join(ROOT, 'public', 'data', 'craft', 'gear-poe2.json');
const gear = fs.existsSync(gearFile) ? readJson('craft', 'gear-poe2.json') : null;
const mechanics = readJson('builds', 'mechanics-poe2.json');
const lineData = readJson('builds', 'lines-poe2.json');
const index = prepareMechanics2(mechanics, readJson('builds', 'tree-poe2.json'), gear);

// ---------- the rules, on a build small enough to work out by hand ----------
// An attack of 100 physical at 100%, once a second, with no crit, against a monster without armour or evasion.
function plainBuild(changes = {}) {
  const skill = { name: 'Test', attack: true, tags: ['attack', 'melee', 'physical'], types: ['Attack', 'Melee'], levels: { 20: { mult: 100 }, 21: { mult: 110 } } };
  const weapon = { damage: { physical: 100, fire: 0, cold: 0, lightning: 0, chaos: 0 }, speed: 1, crit: 0, critBonus: 0 };
  const build = { skill, weaponClass: 'Two Hand Sword', offhandClass: null, classData: { name: 'Test', str: 0, dex: 0, int: 0 }, level: 1, gemLevel: 20,
    monster: { damage: 100, evasion: 0, accuracy: 1000, armour: 0, ailmentThreshold: 1000, leechResistance: 90 }, focus: 0.5, supports: [], buffs: [], gear: {}, weapon, tree: { effects: [] },
    ascendancyTree: null, anyAttribute: 'str', ...changes };
  build.context = contextOf(build.skill, build.weaponClass, build.offhandClass);
  return build;
}

function withEffects(...effects) {
  return evaluateBuild(plainBuild({ tree: { effects } }));
}

const damage = (kind, value, tags = [], extra = {}) => ({ kind, stat: 'damage', value, tags, ...extra });

near('a plain hit deals its weapon damage', withEffects().damage.dps, 100);
near('increases add up and "more" multiplies', withEffects(damage('increased', 50), damage('increased', 50, ['melee']), damage('more', 20)).damage.dps, 240);
near('a line for another scope does nothing', withEffects(damage('increased', 50, ['spell']), damage('increased', 50, ['cold'])).damage.dps, 100);
near('a condition nobody can promise counts for nothing', withEffects(damage('more', 100, [], { condition: 'other' })).damage.dps, 100);
near('a minion line does nothing', withEffects(damage('more', 100, [], { subject: 'minion' })).damage.dps, 100);
{
  // Levels past 20 come from the game files. Arc at 30 is a check against another source: Path of Building has 110 to 2096.
  const levelsOf = name => mechanics.skills.find(skill => skill.name === name).levels;
  check('Arc at level 30 deals 110 to 2096', levelsOf('Arc')[30].base.lightning.join(' ') === '110 2096', JSON.stringify(levelsOf('Arc')[30]));
  const short = mechanics.skills.filter(skill => !skill.levels[40]).map(skill => skill.name);
  check('all but a few main skills have levels up to 40', short.length <= 3, short.join(', '));
  const base = damage => damage.reduce((sum, value) => sum + value, 0);
  const falling = mechanics.skills.filter(skill => skill.levels[30] && (skill.levels[30].mult < skill.levels[20].mult
    || Object.entries(skill.levels[20].base || {}).some(([type, damage]) => base(skill.levels[30].base[type]) <= base(damage))));
  check('no skill gets weaker with levels', falling.length === 0, falling.map(skill => skill.name).join(', '));
}
{
  // Lines that grow with the build count its whole steps, by its own figures: 95 Dexterity is four steps of 20, and a cap stops at two.
  const dexterity = { kind: 'flat', stat: 'dexterity', value: 95 };
  near('a line per 20 Dexterity counts four steps at 95', withEffects(dexterity, damage('increased', 10, [], { condition: 'per:dex:20' })).damage.dps, 140);
  near('and no more than its cap', withEffects(dexterity, damage('increased', 10, [], { condition: 'per:dex:20:2' })).damage.dps, 120);
  const base = withEffects().pools.life;
  const fromLife = withEffects({ kind: 'flat', stat: 'life', value: 1000 - base }, { kind: 'flat', stat: 'energyShield', value: 1, condition: 'per:life:8' });
  near('energy shield per 8 maximum life', fromLife.pools.energyShield, 125);
  const reserved = withEffects({ kind: 'flat', stat: 'life', value: 1000 - base }, { kind: 'flat', stat: 'lifeReservedByItem', value: 50 },
    { kind: 'flat', stat: 'energyShield', value: 1, condition: 'per:life:8' });
  near('reserved life is still maximum life', reserved.pools.energyShield, 125);
  const helmet = { base: {}, effects: [{ kind: 'flat', stat: 'energyShield', value: 200 }], own: { armour: 0, evasion: 0, energyShield: 200, plain: [], baseBlock: 0, blockFactor: 1 } };
  const masked = evaluateBuild(plainBuild({ gear: { helmet }, tree: { effects: [{ kind: 'flat', stat: 'evasion', value: 1, condition: 'per:item energyShield helmet:1' }] } }));
  near('evasion per item energy shield on the helmet', masked.pools.evasion - withEffects().pools.evasion, 200);
}
{
  const flat = (stat, value) => ({ kind: 'flat', stat, value });
  const increased = (stat, value) => ({ kind: 'increased', stat, value });
  const plain = withEffects().pools;
  // Eldritch Battery: 1000 energy shield becomes 1000 base mana, which only increased mana scales.
  const battery = withEffects(flat('energyShield', 1000), increased('energyShield', 100), increased('mana', 50), { kind: 'flag', stat: 'energyShieldToMana' }).pools;
  near('energy shield turned into mana scales with mana only', battery.mana, (plain.mana + 1000) * 1.5);
  near('and none is left', battery.energyShield, 0);
  const reflexes = withEffects(flat('evasion', 1000), increased('evasion', 100), increased('armour', 50), { kind: 'flag', stat: 'evasionToArmour' }).pools;
  near('evasion turned into armour scales with armour only', reflexes.armour, (plain.evasion + 1000) * 1.5);
  const gained = withEffects(flat('life', 1000 - plain.life), increased('life', 50), increased('energyShield', 100), flat('lifeToEnergyShield', 10)).pools;
  near('a tenth of 1000 base life as extra energy shield, then doubled', gained.energyShield, 200);
  // 50% to crit with a bonus of 100%: half the hits keep 100%, a quarter 50%, a quarter nothing.
  const inevitable = withEffects(flat('critChance', 50), { kind: 'flag', stat: 'inevitableCrits' }).damage.crit;
  near('inevitable crits always happen', inevitable.chance, 100);
  near('and lose half the bonus with each failed roll', inevitable.bonus, 62.5);
  const chaos = value => ({ kind: 'resistance', stat: 'resistance', tags: ['chaos'], value });
  near('doubled chaos resistance doubles all of it', withEffects(chaos(22), chaos(11), { kind: 'flag', stat: 'doubleChaosResistance' }).resistances.chaos.value, 66);
}
{
  // 100 physical, 50% gained as cold, then all physical turned to fire: 100 fire and 50 cold, at half against 50% resistance.
  const figures = withEffects(damage('extra', 50, ['cold']), damage('conversion', 100, ['fire'], { from: ['physical'] }));
  near('gained damage comes before conversion: fire', figures.damage.byType.fire, 100);
  near('gained damage comes before conversion: cold', figures.damage.byType.cold, 50);
  near('and is resisted as what it became', figures.damage.hitDps, 75);
}
{
  const figures = withEffects(damage('conversion', 100, ['cold'], { from: ['lightning'] }));
  near('converting lightning leaves physical alone', figures.damage.byType.physical, 100);
}
near('physical increases don\'t scale damage turned to fire',
  withEffects(damage('conversion', 100, ['fire'], { from: ['physical'] }), damage('increased', 100, ['physical'])).damage.byType.fire, 100);
near('a critical hit adds 100% to start with', withEffects({ kind: 'flat', stat: 'critChance', value: 50, tags: [] }).damage.dps, 150);
near('"cannot critically hit" takes it away', withEffects({ kind: 'flat', stat: 'critChance', value: 50, tags: [] }, { kind: 'flag', stat: 'neverCrit' }).damage.dps, 100);
near('one gem level is the next row', withEffects({ kind: 'level', stat: 'gemLevel', value: 1, tags: [] }).damage.dps, 110);
near('a staged skill hits once a release', evaluateBuild(plainBuild({ skill: { ...plainBuild().skill, shareOfUse: 0.5 } })).damage.dps, 50);
{
  // One poison at a time: 20% of 100 a second, less 30% chaos resistance, however many hits land.
  const always = { kind: 'chance', stat: 'poison', value: 100, tags: [] };
  near('poison doesn\'t stack by itself', withEffects(always).damage.poisonDps, 14);
  near('a second poison needs a line for it', withEffects(always, { kind: 'flat', stat: 'poisonStacks', value: 1, tags: [] }).damage.poisonDps, 28);
}
{
  const figures = withEffects({ kind: 'flat', stat: 'energyShield', value: 1000, tags: [] });
  near('level 1 has 28 life', figures.pools.life, 28);
  const { fire, chaos } = figures.toughness.byType;
  // Fire at -60% resistance takes 1.6 times; chaos has no penalty but takes the shield at double.
  near('fire meets the whole shield', fire, 1028 / 1.6);
  near('chaos takes twice the shield', chaos, 528);
}
{
  const figures = withEffects({ kind: 'resistance', stat: 'resistance', value: 200, tags: ['fire'] });
  near('resistance stops at its maximum', figures.resistances.fire.value, 75);
}
{
  const needy = plainBuild();
  needy.skill = { ...needy.skill, requires: { int: 30 } };
  needy.tree = { effects: [{ kind: 'flat', stat: 'anyAttribute', value: 40, tags: [] }] };
  const { attributes } = evaluateBuild(needy);
  near('free attributes go to requirements first', attributes.int, 30);
  near('and the rest where chosen', attributes.str, 10);
  near('nothing is missing then', attributes.missing, 0);
}
// ---------- lines that change what a worn item gives ----------
// ---------- mana and leech ----------
{
  // Level 1: 34 mana, 4% a second regenerated, the pool spread over 30 seconds. 10 mana a use, once a second.
  const costly = plainBuild();
  costly.skill = { ...costly.skill, levels: { 20: { mult: 100, cost: 10 }, 21: { mult: 100, cost: 10 } } };
  const supply = 34 * 0.04 + 34 / 30;
  near('damage falls to the share the mana pays for', evaluateBuild(costly).damage.sustained, 100 * supply / 10);
  costly.manaFlask = { mana: 60, seconds: 3, charges: 25, perUse: 10 };
  near('a flask gives whole uses only', evaluateBuild(costly).mana.flask, 2 * 60 / 30);
  costly.tree = { effects: [{ kind: 'flat', stat: 'manaLeechPhysical', value: 10, tags: ['attack'] }] };
  near('leech: a tenth of the hit, a tenth of that past the resistance', evaluateBuild(costly).mana.leech, 1);
  costly.weapon = { ...costly.weapon, speed: 4 };
  near('only the strongest leech recovers at a time', evaluateBuild(costly).mana.leech, 1);
  costly.weapon = { ...costly.weapon, damage: { ...costly.weapon.damage, physical: 80000 } };
  near('a hit counts up to 40,000 for leech', evaluateBuild(costly).mana.leech, 400);
}

const flat = (stat, value) => ({ kind: 'flat', stat, value, tags: [] });

function withGear(gearWorn, ...effects) {
  return evaluateBuild(plainBuild({ gear: gearWorn, tree: { effects } }));
}

function armourPiece(own, extra = []) {
  const plain = Object.entries(own).map(([stat, value]) => flat(stat, value));
  return { base: { name: 'Test' }, effects: [...plain, ...extra], own: { armour: 0, evasion: 0, energyShield: 0, baseBlock: 0, blockFactor: 1, ...own, plain } };
}

near('"more Armour from Equipped Body Armour" leaves the helmet alone',
  withGear({ body: armourPiece({ armour: 100 }), helmet: armourPiece({ armour: 100 }) }, flat('bodyArmourMore', 50)).pools.armour, 250);
near('doubled evasion from the small pieces, halved from the body',
  withGear({ body: armourPiece({ evasion: 100 }), helmet: armourPiece({ evasion: 100 }) }, flat('smallPiecesEvasion', 100), flat('bodyEvasion', -50)).pools.evasion, 250);
near('life from the body armour\'s energy shield', withGear({ body: armourPiece({ energyShield: 100 }) }, flat('lifeOfBodyEnergyShield', 100)).pools.life, 128);
near('"only a Normal Body Armour" takes its modifiers away',
  withGear({ body: armourPiece({ armour: 100 }, [flat('life', 80)]) }, { kind: 'flag', stat: 'normalBody' }).pools.life, 28);
near('a bonus to rings and amulets is a share of what they give',
  withGear({ ring: { base: {}, effects: [flat('life', 100)] } }, flat('jewelleryBonus', 25)).pools.life, 153);
{
  const shielded = plainBuild({ offhandClass: 'Buckler', gear: { offhand: armourPiece({ evasion: 100 }) },
    tree: { effects: [{ kind: 'increased', stat: 'evasion', value: 100, tags: [] }, { kind: 'increased', stat: 'shieldDefences', value: 100, tags: [] }] } });
  near('increases from the shield add to the other increases', evaluateBuild(shielded).pools.evasion, 300);
}
{
  const worn = { body: armourPiece({ evasion: 100 }), helmet: armourPiece({ evasion: 100 }) };
  const fromBody = { kind: 'increased', stat: 'slotDefence', value: 100, tags: ['evasion', 'body'] };
  // The body's 100 with 50% + 100% increased, the helmet's with 50%.
  near('an increase from the body armour adds to the others, for the body alone',
    withGear(worn, { kind: 'increased', stat: 'evasion', value: 50, tags: [] }, fromBody).pools.evasion, 400);
}
{
  const increased = { kind: 'increased', stat: 'armour', value: 50, tags: [] };
  // (100 + 100) x 1.5 x 1.2: quality multiplies the local increase, it doesn't add to it.
  near('quality multiplies a piece\'s defences', armourEffects({ armour: 100 }, [flat('armour', 100), increased], 20)[0].value, 360);
  const more = (value, tags) => ({ kind: 'more', stat: 'damage', value, tags });
  const added = withSameStatsAdded([more(60, ['spell']), more(30, ['spell']), more(10, ['attack'])]);
  check('the same "more" stat twice on one item adds up', added.length === 2 && added[0].value === 90 && added[1].value === 10);
  const slow = plainBuild();
  slow.skill = { ...slow.skill, extraTime: 1 };
  near('time added to each use halves one use a second', evaluateBuild(slow).damage.uses, 0.5);
  slow.weapon = { ...slow.weapon, speed: 2 };
  near('and speed doesn\'t shorten it', evaluateBuild(slow).damage.uses, 1 / 1.5);
  near('the campaign\'s rewards count', evaluateBuild(plainBuild({ quests: { picks: [], effects: [flat('life', 20)] } })).pools.life, 48);
}
near('reserved life takes no damage', withEffects(flat('lifeReservedByItem', 50)).pools.life, 14);
near('fire resistance shared with the others', withEffects({ kind: 'resistance', stat: 'resistance', value: 60, tags: ['fire'] }, flat('fireResistanceToOthers', 50))
  .resistances.cold.value, -30);
near('less reservation makes a buff cheaper', spiritCost({ spirit: 60 }, withEffects({ kind: 'more', stat: 'reservation', value: -50, tags: [] })), 30);

check('the engine says what it counts', effectCounts(damage('increased', 10), plainBuild().context) && !effectCounts({ kind: 'grants', stat: 'x' }, plainBuild().context));

{
  const figures = (life, energyShield, sustained) => ({ pools: { life, energyShield }, damage: { sustained } });
  const { life, damage: needed } = ENDGAME_BAR;
  check('the endgame bar: both figures reached', endgameVerdict(figures(life, 0, needed), {}).isReady);
  check('energy shield counts with life', endgameVerdict(figures(1, life, needed), {}).isReady);
  check('too little life is said', endgameVerdict(figures(life - 1, 0, needed), {}).life);
  check('too little damage is said', endgameVerdict(figures(life, 0, needed - 1), {}).damage);
  const uncertain = endgameVerdict(figures(life, 0, needed - 1), { hitsMore: 'it hits again' });
  check('a skill counted at its least isn\'t called weak, nor ready', uncertain.isUnknown && !uncertain.damage && !uncertain.isReady);
}

{
  const weaponOf = changes => ({ damage: { physical: 0, fire: 0, cold: 0, lightning: 0, chaos: 0, ...changes }, speed: 1, crit: 0, critBonus: 0 });
  const skillOf = e => ({ ...plainBuild().skill, e });
  const curse = { name: 'Test curse', castTime: 1, duration: 10, cost: 0, requires: {}, resistance: { fire: 40 } };
  // Resistance 50, less 40 x half on a unique x 27.5 of 30 seconds; a tenth of the time goes on casting.
  near('a curse: half on a boss, less its delay and cast time', evaluateBuild(plainBuild({ weapon: weaponOf({ fire: 100 }), curses: [curse] })).damage.hitDps,
    100 * (1 - (50 - 40 * 0.5 * 27.5 / 30) / 100) * 0.9);
  const armoured = { ...plainBuild().monster, armour: 1000 };
  near('Vulnerability can\'t take armour below nothing', evaluateBuild(plainBuild({ monster: armoured, curses: [{ ...curse, resistance: undefined, armour: 1e6 }] })).damage.dps, 90);
  near('exposure: 15 of 30 on a boss', evaluateBuild(plainBuild({ weapon: weaponOf({ cold: 100 }), skill: skillOf([{ kind: 'flag', stat: 'exposure' }]) })).damage.dps, 65);
  near('exposure does nothing for physical damage', evaluateBuild(plainBuild({ skill: skillOf([{ kind: 'flag', stat: 'exposure' }]) })).damage.dps, 100);
  // 500 of 1,000 lightning gets past the resistance: half the threshold, 12.5% a hit, 8 hits in a shock's 8 seconds.
  const uptime = 1 - Math.pow(1 - 0.125, 8);
  const shocking = evaluateBuild(plainBuild({ weapon: weaponOf({ lightning: 1000 }) })).damage;
  near('shock: how long the boss is shocked', shocking.shock.uptime, uptime);
  near('shock: 20% more damage while it lasts', shocking.dps, 500 * (1 + 0.2 * uptime));
  near('a skill that can\'t shock', evaluateBuild(plainBuild({ weapon: weaponOf({ lightning: 1000 }), skill: skillOf([{ kind: 'flag', stat: 'noShock' }]) })).damage.dps, 500);
  near('fire damage doesn\'t shock', evaluateBuild(plainBuild({ weapon: weaponOf({ fire: 1000 }) })).damage.hitDps, 500);
  check('every curse planned reaches a level 82 boss', mechanics.curses.length > 0 && mechanics.curses.every(one => !one.text.some(line => line.includes('does not apply'))));
}

part('Solar Orb plan', () => {
  const dpsWith = changes => evaluateBuild(plainBuild({ skill: { ...plainBuild().skill, ...changes } })).damage.dps;
  near('hits a use', dpsWith({ shareOfUse: 2.5 }), 250);
  near('a lasting skill hits by itself, however fast it is used', dpsWith({ lasting: { hits: 3, seconds: 6 } }), 300);
  near('a lasting skill used too slowly to last', dpsWith({ lasting: { hits: 3, seconds: 0.5 } }), 150);
  near('repeats that come by themselves', dpsWith({ freeRepeats: 1.5 }), 250);
  near('a release after the channel', dpsWith({ releaseSeconds: 1 }), 50);
  near('its own attack time replaces the weapon\'s', dpsWith({ attackTime: 2 }), 50);
  check('ready by an estimate is marked as one', endgameVerdict({ pools: { life: 3000, energyShield: 0 }, damage: { sustained: 1e6 } }, { hitsGuess: 'x' }).isGuess);
  const skill = name => index.skills.get(name);
  // 10 stages of 75% more; 3 projectiles in 3.5 + 3 + 10 uses; 4 stages, 3 x 150% more, in 0.5 + 4 + 0.5 uses.
  const onOrb = skill('Flameblast on a Solar Orb');
  near('Flameblast: one hit of 8.5 in ten uses, 6 of 10 landing', skill('Flameblast').shareOfUse, 0.51, 0.01);
  check('and says that this is an estimate', Boolean(skill('Flameblast').hitsGuess) && !onOrb.hitsGuess);
  check('the recovery after Flameblast and Gathering Storm is cut short', ['Flameblast', 'Flameblast on a Solar Orb', 'Gathering Storm'].every(name => skill(name).releaseSeconds === undefined)
    && skill('Gathering Storm').shareOfUse === undefined);
  check('that of other channels isn\'t', skill('Supercharged Slam').releaseSeconds > 0 && skill('Snipe').shareOfUse < 1);
  near('all 12 Ethereal Knives hit', skill('Ethereal Knives').shareOfUse, 12);
  near('and all 20 Whirling Blades', skill('Whirling Blades').shareOfUse, 20);
  near('on a Solar Orb every blast lands', onOrb.shareOfUse, 0.85, 0.01);
  near('the orb takes 0.8 of every 10 seconds', dpsWith({ setUp: onOrb.setUp }), 92);
  check('the orb ignites the boss half of the time', evaluateBuild(plainBuild({ skill: { ...plainBuild().skill, setUp: onOrb.setUp, e: [
    { kind: 'more', stat: 'damage', value: 10, condition: 'enemyIgnited' }] } })).keptUp.enemyIgnited === 0.5);
  const plan = fullPlan2(index, onOrb, 'Staff', ascendanciesOf(index).find(one => one.name === 'Infernalist'), {});
  check('its staff is the one that grants the orb', (plan.gear.weapon.unique?.base ?? plan.gear.weapon.base.name) === 'Pyrophyte Staff', plan.gear.weapon);
  check('only a staff will do', skillWeaponPairs(index, { ...emptyLimits(), skill: onOrb.name }).map(pair => pair.weaponClass).join() === 'Staff');
  near('Oil Barrage: three hits, wind-up and recovery included', skill('Oil Barrage').shareOfUse, 3 / 16.5, 0.01);
  near('Volcano: the eruption at its last stage', skill('Volcano').shareOfUse, 5.5 / 5, 0.01);
  check('one projectile of a simultaneous group hits', skill('Lightning Arrow').shareOfUse === undefined && skill('Spiral Volley').hitsMore === undefined);
  check('a skill the files say never shocks', skill('Lightning Conduit').e.some(one => one.stat === 'noShock'));
});

// ---------- what a build keeps up ----------
{
  const doubledWhen = (condition, changes = {}, ...others) => evaluateBuild(plainBuild({ tree: { effects: [damage('more', 100, [], { condition }), ...others] }, ...changes })).damage.dps;
  const skillWith = changes => ({ skill: { ...plainBuild().skill, ...changes } });
  const chance = (stat, value) => ({ kind: 'chance', stat, value, tags: [] });
  near('"while Channelling" does nothing for a skill that doesn\'t channel', doubledWhen('channel'), 100);
  near('and holds for one that does', doubledWhen('channel', skillWith({ tags: ['attack', 'melee', 'physical', 'channel'] })), 200);
  near('"while Shapeshifted" holds for an animal form\'s skill', doubledWhen('shapeshifted', skillWith({ types: ['Attack', 'Shapeshift'] })), 200);
  near('and for no other', doubledWhen('shapeshifted'), 100);
  near('nobody is surrounded by one boss', doubledWhen('surrounded'), 100);
  near('"while moving": 30% of the fight, for a skill used on the move', doubledWhen('moving', skillWith({ types: ['Attack', 'UsableWhileMoving'] })), 130);
  near('and not for one that stops you', doubledWhen('moving'), 100);
  near('an attack build hasn\'t cast a spell', doubledWhen('recentSpell'), 100);
  near('it has attacked', doubledWhen('recentAttack'), 200);
  near('nobody leeches without leech', doubledWhen('leeching'), 100);
  // One hit a second, a 20% crit chance (120 a hit): at least one crit in the last four hits, 1 - 0.8^4 = 59% of the time.
  near('"if you\'ve crit recently": from the crit chance and the hits', doubledWhen('recentCrit', {}, { kind: 'flat', stat: 'critChance', value: 20, tags: [] }), 120 * (1 + 1 - Math.pow(0.8, 4)));
  // Bleeding lasts 8 seconds and deals 30% of the hit: 10% a hit, eight hits, one bleeding at a time. The bonus raises the hit and so the bleeding.
  const share = shareInFight(0.1, 8);
  near('"against bleeding enemies": as long as the build makes it bleed', doubledWhen('enemyBleeding', {}, chance('bleed', 10)), 100 * (1 + share) * (1 + 0.3 * share));
  near('nor when a support forbids it', doubledWhen('enemyBleeding', {}, chance('bleed', 10), { kind: 'flag', stat: 'noBleed' }), 100);
  near('and never without a chance to', doubledWhen('enemyBleeding'), 100);
  const kept = withEffects(damage('increased', 10, [], { condition: 'fullLife' }), damage('increased', 10, [], { condition: 'surrounded' })).keptUp;
  check('the figures say which conditions they count, and not the others', kept.fullLife === 0.3 && kept.surrounded === undefined, JSON.stringify(kept));
  // Four hits in a poison's four seconds at 50%.
  near('how long the boss is poisoned', withEffects(chance('poison', 50)).damage.poisonUptime, 1 - Math.pow(0.5, 4));
}

// ---------- charges, Infusions and Rage ----------
{
  const flatStat = (stat, value, extra = {}) => ({ kind: 'flat', stat, value, tags: [], ...extra });
  const mark = { name: 'Test mark', gives: 'frenzy', amount: 3, castTime: 0, cost: 0, cooldown: 6 };
  const spender = { kind: 'frenzy', hits: [1, 2, 4, 8] };
  const dpsOf = (spends, helpers, ...effects) => evaluateBuild(plainBuild({ skill: { ...plainBuild().skill, spends }, helpers, tree: { effects } })).damage.dps;
  // One use a second; three charges every six seconds make one use in six an eightfold one.
  near('a sixth of the uses has three charges', dpsOf(spender, [mark]), 100 * (8 + 5) / 6);
  near('without charges it is a plain skill', dpsOf(spender, []), 100);
  near('a skill that needs charges waits for them', dpsOf({ ...spender, needs: true, hits: [0, 2, 4, 8] }, [mark]), 100 * 8 / 6);
  near('and does nothing without', dpsOf({ ...spender, needs: true, hits: [0, 2, 4, 8] }, []), 0);
  near('charges over the maximum are lost', dpsOf(spender, [mark], flatStat('chargeMaximum', -1, { tags: ['frenzy'] })), 100 * (4 + 5) / 6);
  near('the mark takes time to use', dpsOf(undefined, [{ ...mark, castTime: 0.6 }]), 90);
  near('charges nobody spends stay at their maximum', dpsOf(undefined, [mark], damage('increased', 10, [], { condition: 'per:charges frenzy:1' })), 130);
  near('and none are held without a source', dpsOf(undefined, [], damage('increased', 10, [], { condition: 'per:charges frenzy:1' })), 100);
  near('"while you have a Frenzy Charge" doesn\'t hold for who spends them', dpsOf(spender, [mark], damage('more', 100, [], { condition: 'has:frenzy' })), 100 * 13 / 6);
  near('Resonance turns them into Power Charges', dpsOf(spender, [mark], { kind: 'flag', stat: 'frenzyBecomesPower' }), 100);
  near('"consumed Recently": 4 of every 6 seconds', dpsOf(spender, [mark], damage('increased', 30, [], { condition: 'spentRecently:frenzy' })), 120 * 13 / 6);
  // An Infusion every 5 seconds, spent one at a time: a fifth of the uses deals 3 times as cold instead.
  const spell = { ...plainBuild().skill, attack: false, tags: ['spell', 'fire'], types: ['Spell'], castTime: 1, levels: { 20: { base: { fire: [100, 100] } } },
    spends: { kind: 'coldInfusion', one: true, hits: [1, 1], time: [1, 1], base: { cold: 3 } } };
  const infused = evaluateBuild(plainBuild({ skill: spell, helpers: [{ name: 'Test bomb', gives: 'coldInfusion', amount: 1, castTime: 0, cost: 0, cooldown: 5 }] })).damage;
  near('an infused fifth of the casts: the plain damage of the others', infused.byType.fire, 80);
  near('and its own', infused.byType.cold, 60);

  // Rage: 5 a second fills 30 in six seconds of thirty, so 27 on average, each 1% more attack damage.
  near('Rage: 1% more attack damage each, built up from none', withEffects(flatStat('rageRegeneration', 5)).damage.dps, 127);
  near('Rage does nothing for a spell', evaluateBuild(plainBuild({ skill: { ...spell, spends: undefined }, tree: { effects: [flatStat('rageRegeneration', 5)] } })).damage.hitDps, 50);
  const fast = plainBuild({ tree: { effects: [flatStat('rageOnHit', 1, { tags: ['melee'] })] } });
  fast.weapon = { ...fast.weapon, speed: 10 };
  near('Rage from hits comes twice a second at most', evaluateBuild(fast).damage.dps, 1000 * 1.225);
  near('"Every 10 Rage": whole steps', withEffects(flatStat('rageRegeneration', 5), damage('increased', 12, [], { condition: 'per:rage:10' })).damage.dps, 127 * 1.24);
  near('Rage spent on every use is never held', withEffects(flatStat('rageRegeneration', 5), flatStat('rageSpent', 10), damage('more', 35, [], { condition: 'spent:rage' })).damage.dps, 117.5);
  near('Rage without effect', withEffects(flatStat('rageRegeneration', 5), { kind: 'flag', stat: 'noRageEffect' }).damage.dps, 100);
  const bear = plainBuild({ skill: { ...plainBuild().skill, form: 'bear', rageUse: { points: 10, hits: 1.5 } }, tree: { effects: [flatStat('rageRegeneration', 5)] } });
  const slam = evaluateBuild(bear);
  near('half the slams are enraged', slam.damage.dps, 125);
  near('a Bear gains an Endurance Charge for 15 Rage spent', slam.resources.supplies.endurance.perSecond, 1 / 3);

  const skill = name => index.skills.get(name).spends;
  // The opener fills it up once a fight: one use with all three charges over 30 seconds, and nothing else to spend.
  const opened = evaluateBuild(plainBuild({ skill: { ...plainBuild().skill, spends: skill('Eviscerate') } })).damage;
  near('Eviscerate: the opener feeds one use a fight', opened.burst.perFight, 1);
  near('with every charge it can hold', opened.burst.charges, 3);
  near('and is all its damage', opened.burst.damage, opened.dps * 30);
  near('nine strikes of a use at 30 Rage', opened.burst.damage, 1.3 * 100 * (9 + 0.05 * 36));
  const more = evaluateBuild(plainBuild({ skill: { ...plainBuild().skill, spends: skill('Eviscerate') }, tree: { effects: [{ kind: 'flat', stat: 'chargeMaximum', tags: ['frenzy'], value: 1 }] } })).damage;
  near('and one more with a higher maximum', more.burst.damage, 1.3 * 100 * (12 + 0.05 * 66));
  // The use spends 10 of the 30 Rage for 35% more, and the banner stands.
  const ready = evaluateBuild(plainBuild({ skill: { ...plainBuild().skill, spends: skill('Eviscerate') }, buffs: [{ name: 'banner', banner: true, spirit: 0, e: [] }],
    tree: { effects: [flatStat('rageSpent', 10), damage('more', 35, [], { condition: 'spent:rage' }), damage('more', 25, [], { condition: 'banner' })] } })).damage;
  near('the first use has the Rage and the banner ready', ready.burst.damage, 1.2 * 1.35 * 1.25 * 100 * 10.8);
  near('Heft raises the top of the roll', withEffects({ kind: 'more', stat: 'maximumPhysical', value: 30 }).damage.dps,
    100 * (1 + 0.3 * (1 + (plainBuild().weapon.physicalSpread ?? 0)) / 2));
  // Six purple flames of 7%, half as strong again: 63% of the damage as extra chaos damage,
  // of which the boss resists 30%. A mark's buff is there for the first use too; it resists half of the cold.
  const opens = effects => evaluateBuild(plainBuild({ skill: { ...plainBuild().skill, spends: skill('Eviscerate') }, tree: { effects } })).damage.burst.damage / (1.3 * 100 * 10.8);
  near('purple flames held at the start', opens([flatStat('purpleFlames', 6)]), 1 + 0.63 * 0.7);
  near('with Remnants 20% stronger', opens([flatStat('purpleFlames', 6), { kind: 'increased', stat: 'remnantEffect', value: 20 }]), 1 + 0.714 * 0.7);
  near('a mark set off before', opens(index.mechanics.marks.find(mark => mark.name === 'Freezing Mark').e), 1 + 0.3 * 0.5);
  near('and only for the first use', withEffects(...index.mechanics.marks[0].e).damage.dps, 100);
  // Bloodletting: a cost of 90 is 4 steps of 20 Life, 8%; 900 is more than the 40% allowed, if the life is there.
  const bleeding = (cost, life) => evaluateBuild(plainBuild({ skill: { ...plainBuild().skill, levels: { 1: { ...Object.values(plainBuild().skill.levels)[0], cost } } },
    tree: { effects: [{ kind: 'flag', stat: 'costsLifeInstead' }, flatStat('physicalPerLifeCost', 2), flatStat('life', life)] } })).damage;
  near('Bloodletting by the Life a use costs', bleeding(90, 2000).sustained, 108);
  near('up to 40%', bleeding(900, 2000).sustained, 140);
  near('no mana is paid', bleeding(900, 2000).manaPerSecond, 0);
  near('nothing without the Life for it', bleeding(90000, 0).sustained, 0);
  const surrounded = damage('increased', 50, [], { condition: 'surrounded' });
  near('Surrounded needs more than the boss', withEffects(surrounded).damage.dps, 100);
  near('or four enemies fewer', withEffects(surrounded, flatStat('fewerToSurround', 4)).damage.dps, 150);
  // 9 strikes, each 5% stronger than the one before, in 9 / 5.8 uses.
  near('Eviscerate with three charges', skill('Eviscerate').hits[3], 9 + 0.05 * 36);
  near('Comet, infused: as much fire as cold', skill('Comet').base.fire + skill('Comet').base.cold, 2);
  near('Spark, infused: the wiki\'s 207 to 310 cold over 11 to 216 lightning', skill('Spark').base.cold, (207 + 310) / (11 + 216), 0.001);
}

// ---------- two weapons ----------
{
  const held = (physical, speed) => ({ weapon: { damage: { physical, fire: 0, cold: 0, lightning: 0, chaos: 0 }, speed, crit: 0, critBonus: 0 }, effects: [], base: {} });
  const gearHeld = { weapon: held(100, 1), offhand: held(50, 2) };
  const dpsOf = (dualWield, ...effects) => evaluateBuild(plainBuild({ weaponClass: 'One Hand Sword', offhandClass: 'One Hand Sword', weapon: weaponOf(gearHeld),
    skill: { ...plainBuild().skill, dualWield }, tree: { effects } })).damage.dps;
  near('hands that take turns: the average hit at the average speed', dpsOf({}), 75 * 1.5);
  near('both at once with 30% less damage', dpsOf({ hits: 2, damage: -30 }), 75 * 1.5 * 2 * 0.7);
  near('"while Dual Wielding" holds', dpsOf({}, damage('increased', 100, [], { requires: ['dualWield'] })), 75 * 1.5 * 2);
  near('and not with one weapon', withEffects(damage('increased', 100, [], { requires: ['dualWield'] })).damage.dps, 100);
  check('what two weapons do is read from the skill\'s text', JSON.stringify(index.skills.get('Cyclone').dualWield) === '{"hits":2,"speed":-35}'
    && JSON.stringify(index.skills.get('Boneshatter').dualWield) === '{"hits":2,"damage":-30}', JSON.stringify(index.skills.get('Cyclone').dualWield));
  // Accuracy on a weapon is that weapon's: 200 on each of two is 200 for every hit, not 400.
  const accuracyWith = offhand => evaluateBuild(plainBuild({ weaponClass: 'One Hand Sword', offhandClass: 'One Hand Sword',
    gear: { weapon: { ...gearHeld.weapon, effects: [flat('accuracy', 200)] }, offhand: { ...gearHeld.offhand, effects: offhand } } })).damage.accuracy;
  near("a second weapon's accuracy doesn't help the first", accuracyWith([flat('accuracy', 200)]) - accuracyWith([]), 100);
  check('a bow skill has no such rule', index.skills.get('Lightning Arrow').dualWield === undefined);
}

// ---------- minions ----------
part('minion plan', () => {
  const brute = { ...plainBuild().skill, attack: false, minion: true, spirit: 40, castTime: 2, crit: 0, tags: ['minion', 'attack', 'melee'], types: ['Minion'], minionTypes: ['Attack', 'Melee'],
    levels: { 20: { base: { physical: [80, 120] } } } };
  const minions = (extra, ...effects) => evaluateBuild(plainBuild({ skill: brute, weaponClass: 'Sceptre', tree: { effects }, ...extra })).damage;
  const ofMinions = effect => ({ ...effect, subject: 'minion' });
  // 100 Spirit pays for two at 40 each; each hits for 100 every 2 seconds, three quarters of the fight.
  near('two minions attack, the Spirit for half a third buys none', minions({}).dps, 2 * 100 / 2 * 0.75);
  check('how many there are is told', minions({}).minions.count === 2, JSON.stringify(minions({}).minions));
  near('the character\'s own damage gives them nothing', minions({}, damage('increased', 100, [])).dps, 75);
  near('minion damage does', minions({}, ofMinions(damage('increased', 100, []))).dps, 150);
  near('and nothing to a character that attacks itself', withEffects(ofMinions(damage('increased', 100, []))).damage.dps, 100);
  near('a support of their gem counts for them', minions({ supports: [{ name: 'x', e: [damage('more', 50, [])] }] }).dps, 112.5);
  near('one that raises the reservation leaves fewer', minions({ supports: [{ name: 'x', e: [], reservationMultiplier: 130 }] }).dps, 37.5);
  near('a buff takes Spirit from them', minions({ buffs: [{ name: 'x', spirit: 30, e: [] }] }).dps, 37.5);
  near('reservation efficiency of minions lets in a third', minions({}, { kind: 'increased', stat: 'reservation', tags: ['minion'], value: 25 }).dps, 112.5);
  check('levels of melee skills aren\'t the minions\' gem', minions({}, { kind: 'level', stat: 'gemLevel', tags: ['melee'], value: 3 }).gemLevel === 20
    && minions({}, { kind: 'level', stat: 'gemLevel', tags: ['minion'], value: 3 }).gemLevel === 23);
  const plan = fullPlan2(index, index.skills.get('Skeletal Brute'), 'Sceptre', ascendanciesOf(index).find(one => one.name === 'Infernalist'), {});
  check('a whole minion plan holds a sceptre and pays for its minions', plan.weaponClass === 'Sceptre' && plan.figures.damage.minions.count > 5
    && plan.figures.damage.minions.count * plan.figures.damage.minions.each <= plan.figures.spirit, JSON.stringify(plan.figures.damage.minions));
  check('no support that shuts minions out', plan.supports.every(support => !support.excluded.includes('Minion')), plan.supports.map(support => support.name).join());
});

// ---------- companions and allies ----------
{
  const pack = index.mechanics.buffs.find(buff => buff.companion);
  check('Wolf Pack costs its Spirit and comes with Loyalty', pack.name === 'Wolf Pack' && pack.spirit === 60 && pack.supports.join() === 'Loyalty', JSON.stringify(pack.e));
  const withPack = (...effects) => evaluateBuild(plainBuild({ buffs: [pack], tree: { effects } }));
  const nearIt = damage('increased', 100, [], { condition: 'companionNear' });
  near('a line for a companion near you needs one', withEffects(nearIt).damage.dps, 100);
  near('and counts for three quarters of the time', withPack(nearIt).damage.dps, 175);
  near('an ally is one too', withPack(damage('increased', 100, [], { condition: 'allyNear' })).damage.dps, 175);
  near('six wolves are four and a half near you: four steps', withPack(damage('increased', 10, [], { condition: 'per:minions:1:16' })).damage.dps, 140);
  const ofCompanions = damage('increased', 100, [], { subject: 'companion' });
  near('a companion\'s damage isn\'t yours', withPack(ofCompanions).damage.dps, 100);
  near('unless Inspiring Ally says so', withPack(ofCompanions, { kind: 'flag', stat: 'companionDamageToYou' }).damage.dps, 200);
  const alone = evaluateBuild(plainBuild({ buffs: [{ ...pack, e: pack.alone }] }));
  near('a tenth of a hit goes to it while it is near', withPack().toughness.average / alone.toughness.average, 1 / (1 - 0.075));
  const large = { kind: 'flat', stat: 'life', value: 1e6 };
  near('never more than it has life for', withPack(large).pools.maximumLife / withPack(large).toughness.average * (withPack(large).toughness.average - evaluateBuild(plainBuild({ buffs: [{ ...pack, e: pack.alone }], tree: { effects: [large] } })).toughness.average),
    0.7 * pack.alone.find(effect => effect.stat === 'companionLife').value, 5);
  const wolves = index.skills.get('Wolf Pack');
  const packOf = (effects, supports = []) => evaluateBuild(plainBuild({ skill: { ...wolves, crit: 0 }, weaponClass: 'Sceptre', supports, tree: { effects } })).damage;
  check('one pack for its Spirit, however much is left', packOf([]).minions.count === 6 && packOf([{ kind: 'flat', stat: 'spirit', value: 200 }]).minions.count === 6);
  near('companion damage is the pack\'s', packOf([ofCompanions]).dps / packOf([]).dps, 2);
  near('and an ally\'s, while near', packOf([damage('increased', 100, [], { subject: 'ally', condition: 'allyNear' })]).dps / packOf([]).dps, 1.75);
}

// ---------- a sceptre's own Spirit ----------
{
  const own = lineData.bases['Rattling Sceptre'].e;
  const spiritWith = (...effects) => evaluateBuild(plainBuild({ gear: { weapon: { slot: 'weapon', class: 'Sceptre', base: {}, effects: [...own, ...effects] } } })).spirit;
  check('a sceptre has 100 Spirit', spiritWith() === evaluateBuild(plainBuild()).spirit + 100, spiritWith());
  check('and raises only its own', spiritWith({ kind: 'increased', stat: 'sceptreSpirit', value: 50 }) === spiritWith() + 50);
  check('its uniques have it too', index.mechanics.uniques.filter(unique => unique.class === 'Sceptre').every(unique => unique.e.some(effect => effect.stat === 'sceptreSpirit' && effect.kind === 'flat')
    && !unique.e.some(effect => effect.stat === 'spirit' && effect.kind === 'increased')));
}

// ---------- totems ----------
{
  const ballista = { ...plainBuild().skill, totem: true, speed: 50, tags: ['totem', 'attack', 'projectile'] };
  const totems = (...effects) => evaluateBuild(plainBuild({ skill: ballista, tree: { effects } }));
  const limit = tags => ({ kind: 'limit', stat: 'totems', tags, value: 1 });
  near('one totem at half the weapon\'s speed, three quarters of the fight', totems().damage.dps, 37.5);
  near('a second one doubles it', totems(limit(['totem'])).damage.dps, 75);
  near('one more melee totem isn\'t for it', totems(limit(['totem', 'melee'])).damage.dps, 37.5);
  near('the character\'s own damage counts for its totems', totems(damage('increased', 100, [])).damage.dps, 75);
  near('and what holds with a totem out', totems(damage('increased', 100, [], { condition: 'totem' })).damage.dps, 75);
  check('a support that hardens the totem gives the character no life', evaluateBuild(plainBuild({ skill: ballista, supports: [{ name: 'x', e: [{ kind: 'more', stat: 'life', value: 40 }] }] })).pools.maximumLife
    === totems().pools.maximumLife);
  check('the totems\' figures come from the game files', index.skills.get('Artillery Ballista').speed === 25 && index.skills.get('Artillery Ballista').levels[20].mult === 52
    && index.skills.get('Shockwave Totem').levels[20].mult === 66);
  check('a passive with a price hidden in a totem line is marked', Object.values(index.treeData.ascendancies).some(tree => JSON.stringify(tree).includes('totems wait for the character')));
}

// ---------- aftershocks, Ancestral Boosts and Warcries ----------
{
  const slam = { ...plainBuild().skill, tags: ['attack', 'melee', 'slam'] };
  const strike = { ...slam, tags: ['attack', 'melee', 'strike'] };
  const dpsOf = (skill, helpers, ...effects) => evaluateBuild(plainBuild({ skill, helpers, tree: { effects } })).damage.dps;
  const flat = (stat, value, extra = {}) => ({ kind: 'flat', stat, value, ...extra });
  near('40% chance for an Aftershock, three quarters of them landing', dpsOf(slam, [], flat('aftershock', 40, { tags: ['slam'] })), 130);
  near('Aftershocks of a skill that deal 40% less', dpsOf({ ...slam, aftershockDamage: 0.6 }, [], flat('aftershock', 40, { tags: ['slam'] })), 118);
  near('a strike has none', dpsOf(strike, [], flat('aftershock', 40, { tags: ['slam'] })), 100);
  near('every second slam boosted by 30%', dpsOf(slam, [], flat('boostedShare', 50)), 115);
  near('one use a second, a boost every 4 seconds', dpsOf(slam, [], flat('boostsPerSecond', 0.25)), 107.5);
  near('a boosted strike gets one spirit with half its damage', dpsOf(strike, [], flat('boostedShare', 50)), 125);
  near('double effect', dpsOf(slam, [], flat('boostedShare', 50), { kind: 'flag', stat: 'doubleBoost' }), 130);
  near('damage of boosted attacks counts for their share', dpsOf(slam, [], flat('boostedShare', 50), damage('increased', 20, [], { condition: 'boosted' })), 110 * 1.15);
  // Two attacks empowered every 8 seconds, half a second to shout: 15 of 16 of the time left, of which 2 / 7.5 uses are empowered.
  const cry = { name: 'Cry', perPower: 10, mostPower: 50, empowers: 'attack', castTime: 0.5, cooldown: 8, cost: 0,
    e: [damage('increased', 50, [], { condition: 'empowered:Cry' })] };
  near('a Warcry takes time and empowers two attacks', dpsOf(slam, [cry]), 100 * (7.5 / 8) * (1 + 0.5 * 2 / 7.5));
  near('damage with empowered attacks', dpsOf(slam, [{ ...cry, e: [] }], damage('increased', 30, [], { condition: 'empowered' })), 100 * (7.5 / 8) * (1 + 0.3 * 2 / 7.5));
  near('one more attack each', dpsOf(slam, [cry], flat('warcryExtra', 1)), 100 * (7.5 / 8) * (1 + 0.5 * 3 / 7.5));
  near('nothing to shout with', dpsOf(slam, [cry], { kind: 'flag', stat: 'noWarcries' }), 100 * 7.5 / 8);
  check('the three Warcries are read', index.mechanics.helpers.filter(one => one.perPower).map(one => one.name + ' ' + one.e.length).join() === 'Arctic Howl 1,Infernal Cry 1,Seismic Cry 0',
    JSON.stringify(index.mechanics.helpers.filter(one => one.perPower).map(one => one.e)));
}

// ---------- ignite, chill, broken armour, Blind, Maim and Withered ----------
{
  const hitOf = damageTypes => ({ damage: { physical: 0, fire: 0, cold: 0, lightning: 0, chaos: 0, ...damageTypes }, speed: 1, crit: 0, critBonus: 0 });
  const flat = (stat, value, extra = {}) => ({ kind: 'flat', stat, value, ...extra });
  const figuresOf = (damageTypes, monster, ...effects) => evaluateBuild(plainBuild({ weapon: hitOf(damageTypes), monster: { ...plainBuild().monster, ...monster }, tree: { effects } }));
  const burnt = (...effects) => figuresOf({ fire: 100 }, {}, ...effects).damage;
  // A tenth of the threshold: 2% Flammability a hit, 8 hits of it there at once: 16%. A fifth of 100 a second for 5 seconds, half of it resisted.
  const lit = 10 * shareInFight(0.16, 5); // at least one of the last five hits ignited
  near('ignite: Flammability of 8 seconds of hits', burnt().igniteDps, lit);
  near('25% increased Flammability', burnt({ kind: 'increased', stat: 'flammability', value: 25 }).igniteDps, 10 * shareInFight(0.2, 5));
  near('never more than one at a time', burnt({ kind: 'more', stat: 'flammability', value: 1000 }).igniteDps, 10);
  near('Ignite Magnitude, speed', burnt({ kind: 'increased', stat: 'ailmentMagnitude', tags: ['ignite'], value: 50 }, { kind: 'increased', stat: 'damagingAilmentSpeed', tags: ['ignite', 'poison'], value: 10 }).igniteDps, 10 * 1.5 * 1.1 * shareInFight(0.16, 5 / 1.1));
  // The same damage in less time: it only adds where the next ignite is there before the last one ends.
  near('faster: more a second when it never runs out', burnt({ kind: 'more', stat: 'flammability', value: 1000 }, { kind: 'increased', stat: 'damagingAilmentSpeed', tags: ['ignite'], value: 10 }).igniteDps, 11);
  near('a poison line does nothing for it', burnt({ kind: 'increased', stat: 'ailmentMagnitude', tags: ['poison'], value: 50 }).igniteDps, lit);
  near('Cannot Ignite', burnt({ kind: 'flag', stat: 'noIgnite' }).igniteDps, 0);
  near('cold only ignites where a line says so', figuresOf({ cold: 100 }, {}, { kind: 'flag', stat: 'igniteByCold' }).damage.igniteDps, lit);
  near('a chill under 30% is none', figuresOf({ cold: 500 }, {}).damage.chilledUptime, 0);
  near('350 of 1000 after resistance is one', figuresOf({ cold: 700 }, {}).damage.chilledUptime, 1);

  // 1000 armour takes half of a hit of 100. Broken by 100 a hit it is gone after 10 seconds, for 15: 0.6 of the time, and then 125 lands.
  const breaking = (...effects) => figuresOf({ physical: 100 }, { armour: 1000 }, flat('breakArmour', 100), ...effects).damage;
  near('broken armour', breaking().dps, 0.4 * 50 + 0.6 * 125);
  near('100% more broken: 5 seconds', breaking({ kind: 'more', stat: 'breakAmount', value: 100 }).dps, 0.25 * 50 + 0.75 * 125);
  near('the effect of it', breaking({ kind: 'increased', stat: 'brokenEffect', value: 20 }).dps, 0.4 * 50 + 0.6 * 130);
  near('damage against it', breaking(damage('increased', 50, [], { condition: 'enemyArmourBroken' })).armourBroken, 0.6);
  near('10% of the damage dealt: 5 a hit is never done in 30 seconds', figuresOf({ physical: 100 }, { armour: 1000 }, flat('breakOfDamage', 10, { tags: ['physical'] })).damage.dps, 50);
  const lightning = figuresOf({ lightning: 100 }, { armour: 1000, ailmentThreshold: 1e12 }, flat('breakArmour', 100), { kind: 'flag', stat: 'brokenTakes', tags: ['cold', 'lightning'] });
  near('lightning too, where a passive says so', lightning.damage.dps, 50 * (1 + 0.6 * 0.25));

  const sight = figuresOf({ physical: 100 }, { evasion: 30 }, flat('blindChance', 100), flat('maimChance', 100));
  near('Blind and Maim: 35% less evasion', sight.damage.sight.evasionLeft, 0.65);
  check('and a better chance to hit and to evade', sight.damage.hitChance > figuresOf({ physical: 100 }, { evasion: 30 }).damage.hitChance, String(sight.damage.hitChance));

  const poison = { kind: 'chance', stat: 'poison', value: 100 };
  const poisoned = (...effects) => figuresOf({ physical: 100 }, {}, poison, ...effects).damage.poisonDps;
  near('5 stacks of Withered, a tenth lost to the first seconds', poisoned(flat('witherStacks', 5)), poisoned() * 1.225);
  near('never more than 10', poisoned(flat('witherStacks', 50)), poisoned() * 1.45);
  near('40% increased Magnitude of Poison', poisoned({ kind: 'increased', stat: 'ailmentMagnitude', tags: ['poison'], value: 40 }), poisoned() * 1.4);

  // Bleeding: 30% of the hit a second, before what the boss takes off (its resistances halve these hits).
  const rule = stat => ({ kind: 'flag', stat });
  const bled = (damageTypes, ...effects) => figuresOf(damageTypes, {}, { kind: 'chance', stat: 'bleed', value: 100 }, ...effects).damage.bleedDps;
  near('elemental damage makes no bleeding', bled({ fire: 60, cold: 40 }), 0);
  near('unless a passive says so', bled({ fire: 60, cold: 40 }, rule('bleedByElemental')), 30);
  near('or a ring, for fire', bled({ fire: 60, cold: 40 }, rule('bleedByFire')), 18);
  near('aggravated: twice as much', bled({ physical: 100 }, rule('aggravatedBleeding')), 60);
  near('a 25% chance to aggravate', bled({ physical: 100 }, flat('aggravateChance', 25)), 37.5);
  near('Crimson Assault lasts a second: enough at a hit a second', bled({ physical: 100 }, rule('shortBleeding')), 30);
  near('and faster only makes it end sooner', bled({ physical: 100 }, rule('shortBleeding'), { kind: 'increased', stat: 'damagingAilmentSpeed', tags: ['bleed'], value: 100 }), 30);
  // Half the hits are critical, for twice the damage. The strongest bleeding counts, and one of eight hits is nearly always critical.
  const half = flat('critChance', 50);
  const mostly = shareInFight(0.5, 8);
  near('a critical hit\'s bleeding outlasts the weaker ones', bled({ physical: 100 }, half), 30 * (2 * mostly + 1 - mostly));
  near('its own magnitude is for it alone', bled({ physical: 100 }, half, { kind: 'increased', stat: 'critAilmentMagnitude', tags: ['bleed'], value: 50 }), 30 * (3 * mostly + 1 - mostly));
  near('and so is aggravating with critical hits', bled({ physical: 100 }, half, rule('aggravateOnCrit')), 30 * (4 * mostly + 1 - mostly));
  near('Maligaro\'s Virtuosity: 250% whatever else', bled({ physical: 100 }, half, flat('critBonusSet', 250), { kind: 'increased', stat: 'critBonus', value: 80 }), 30 * (3.5 * mostly + 1 - mostly));
  near('and no critical hit is rolled twice', figuresOf({ physical: 100 }, {}, half, rule('inevitableCrits'), rule('noCritReroll')).damage.crit.chance, 50);
  near('never more than the game can hold', bled({ physical: 1e12 }), (2 ** 31 - 1) / 60);
  near('no damage over time', poisoned({ kind: 'flag', stat: 'noDamageOverTime' }), 0);
}

// ---------- banners, Heralds and curses as auras ----------
{
  const flat = (stat, value) => ({ kind: 'flat', stat, value });
  const banner = { name: 'Test Banner', spirit: 30, banner: true, tags: [], e: [damage('more', 25, ['attack'], { condition: 'banner' })] };
  const standing = (...effects) => evaluateBuild(plainBuild({ buffs: [banner], tree: { effects } })).damage.dps;
  // 10 Glory a hit, just under one hit a second: about 10.6 seconds for the first, then nearly always one, three quarters of it near you.
  const uses = 1 - 0.5 / 10;
  const gathering = 100 / (10 * uses);
  near('a banner: its Glory, half a second to place it', standing(), 100 * uses * (1 + 0.25 * 0.75 * (10 / gathering) * (1 - gathering / 30)));
  near('a stronger aura', standing({ kind: 'increased', stat: 'bannerMagnitude', value: 20 }), 100 * uses * (1 + 0.25 * 1.2 * 0.75 * (10 / gathering) * (1 - gathering / 30)));
  near('Glory by itself: 100 in the first second', standing(flat('bannerGloryPerSecond', 1e9)), 100 * uses * (1 + 0.25 * 0.75));
  const herald = { name: 'Herald of Ash', spirit: 30, tags: ['herald'], e: [] };
  const affected = buffs => evaluateBuild(plainBuild({ buffs, tree: { effects: [damage('increased', 40, [], { condition: 'affectedBy:Herald of Ash' }), damage('increased', 12, [], { condition: 'affectedBy:Herald' })] } })).damage.dps;
  near('"while affected by Herald of Ash"', affected([herald]), 152);
  near('and without it', affected([]), 100);

  const fire = { damage: { physical: 0, fire: 100, cold: 0, lightning: 0, chaos: 0 }, speed: 1, crit: 0, critBonus: 0 };
  const curse = { name: 'Test curse', castTime: 1, duration: 10, cost: 0, requires: {}, resistance: { fire: 40 } };
  const cursed = (curses, ...effects) => evaluateBuild(plainBuild({ weapon: fire, curses, tree: { effects } })).damage.hitDps;
  // 40 x half on a unique x 41% less x three quarters of the fight, and no time spent casting.
  near('a curse through Blasphemy', cursed([{ ...curse, aura: 'Blasphemy', spirit: 60, less: 41, castTime: 0 }]), 50 + 40 * 0.5 * 0.59 * 0.75);
  near('two curses add up, each with its cast', cursed([curse, { ...curse, name: 'Other' }]), (50 + 2 * 20 * 27.5 / 30) * 0.8);
  near('no Activation Delay', cursed([curse], { kind: 'flag', stat: 'noCurseDelay' }), (50 + 20 * 29 / 30) * 0.9);
  near('a doubled one', cursed([curse], flat('curseDelayTimes', 1)), (50 + 20 * 26 / 30) * 0.9);
  check('Blasphemy is in the data', index.mechanics.curseAura.spirit === 60 && index.mechanics.curseAura.less === 41, JSON.stringify(index.mechanics.curseAura));
  check('the banners grant something', index.mechanics.buffs.filter(buff => buff.banner).map(buff => buff.e.length).join() === '3,1,3', JSON.stringify(index.mechanics.buffs.filter(buff => buff.banner)));
}

part('form plan', () => {
  // Immolate gives damage against ignited enemies and stops the skill from igniting them.
  const plan = fullPlan2(index, index.skills.get('Rolling Magma'), 'Talisman', ascendanciesOf(index).find(one => one.name === 'Shaman'), {});
  const idle = plan.supports.filter(support => evaluateBuild({ ...plan, supports: plan.supports.filter(one => one !== support) }).score >= plan.figures.score);
  check('no support of a plan does nothing', idle.length === 0, idle.map(support => support.name).join(', '));
});

// ---------- crossbow ammunition, and damage in a later part of a gem's text ----------
part('ammunition plan', () => {
  // A shot a second, a clip of 10 and a second to load it.
  const shooting = { name: 'Test shot', attack: true, tags: ['attack', 'projectile'], types: ['Attack', 'Projectile'], clip: { bolts: 10 }, levels: { 20: { mult: 100 } } };
  const weapon = { ...plainBuild().weapon, reload: 1 };
  const shots = (clip, ...effects) => evaluateBuild(plainBuild({ skill: { ...shooting, clip: { bolts: 10, ...clip } }, weaponClass: 'Crossbow', weapon, tree: { effects } })).damage;
  near('10 shots, then a second to load', shots({}).uses, 10 / 11);
  near('30% less Reload speed', shots({ reloadSpeed: 70 }).uses, 10 / (10 + 1 / 0.7));
  near('attack speed shortens loading as well', shots({}, { kind: 'increased', stat: 'attackSpeed', value: 100 }).uses, 2 * 10 / 11);
  near('it adds up with reload speed', shots({}, { kind: 'increased', stat: 'attackSpeed', value: 100 }, { kind: 'increased', stat: 'reloadSpeed', value: 100 }).uses, 10 / (5 + 1 / 3));
  near('two more bolts', shots({}, { kind: 'flat', stat: 'bolts', value: 2 }).uses, 12 / 13);
  near('half the bolts free: twice the shots from a clip', shots({}, { kind: 'flat', stat: 'keptBolts', value: 50 }).uses, 20 / 21);
  near('reloads that are half the time immediate', shots({}, { kind: 'flat', stat: 'instantReload', value: 50 }).uses, 10 / 10.5);
  // 10/11 bolts loaded a second, so 80/11 in 8 seconds: 7.3% more.
  near('Fresh Clip', shots({}, { kind: 'more', stat: 'damage', value: 8, condition: 'boltsReloaded' }).dps / shots({}).dps, 1 + 0.08 * 10 / 11);
  near('a clip fired at once: a second to fire, ten to load', shots({ burst: true }).uses, 1 / 11);
  // One bolt of ten bleeds, and 10 shots take 11 seconds: a tenth of the 7.3 shots in 8 seconds, by chance.
  near('the final bolt of a clip bleeds', shots({}, { kind: 'flag', stat: 'finalBoltBleeds' }).bleedDps / shots({}).hitDps, 0.3 * shareInFight(0.1, 80 / 11, 10 / 11) / (10 / 11));
  near('no crossbow, no clip', evaluateBuild(plainBuild({ skill: shooting })).damage.uses, 1);
  const skill = name => index.skills.get(name);
  check('Armour Piercing Rounds', skill('Armour Piercing Rounds').levels[20].mult === 91 && skill('Armour Piercing Rounds').speed === 425 && skill('Armour Piercing Rounds').clip.bolts === 21);
  near('ten fragments of 49%, 3 in 4 land, as one hit', skill('Permafrost Bolts').levels[20].mult, 367.5);
  near('both slams of Rolling Slam', skill('Rolling Slam').levels[20].mult * skill('Rolling Slam').shareOfUse, 272 + 543, 0.001);
  near('Hailstorm Rounds: a quarter of 50 bolts', skill('Hailstorm Rounds').shareOfUse, 12.5);
  check('every crossbow but Redemption can be loaded', index.mechanics.uniques.filter(unique => unique.class === 'Crossbow' && !unique.weapon.reload).map(unique => unique.name).join() === 'Redemption');
  const plan = fullPlan2(index, skill('Rapid Shot'), 'Crossbow', ascendanciesOf(index).find(one => one.name === 'Tactician'), { wanted: ['Redemption'] });
  check('and no plan fires ammunition with it', plan.gear.weapon.unique?.name !== 'Redemption' && plan.wantedLeft.length === 1);
  check('each gem left out says why, and none is planned too', index.mechanics.leftOut.length > 0
    && index.mechanics.leftOut.every(gem => gem.reason && gem.reason !== 'not looked at yet' && !index.skills.has(gem.name)));
});

// ---------- skills that items grant ----------
part('granted skills', () => {
  const { grantingBases } = index.mechanics;
  const base = (classId, skill) => grantingBases[classId].find(one => one.grants.includes(skill));
  // A spell of 100 damage cast once a second.
  const spell = { name: 'Test spell', attack: false, tags: ['spell'], types: ['Spell', 'Unleashable'], castTime: 1, levels: { 20: { base: { physical: [100, 100] }, cost: 1 } } };
  const holding = (weaponBase, changes = {}) => evaluateBuild(plainBuild({ skill: spell, weaponClass: 'Staff', weapon: null, gear: { weapon: { effects: weaponBase.e || [], base: weaponBase } }, ...changes }));
  const bare = holding({});
  near('Unleash: 2 more casts and 0.75 s every 11.85 s', holding(base('Staff', 'Unleash (skill)')).damage.dps / bare.damage.dps, 1 + (2 - 0.75) / 11.85, 0.001);
  near('and nothing for a skill that can\'t repeat', holding(base('Staff', 'Unleash (skill)'), { skill: { ...spell, types: ['Spell'] } }).damage.dps, bare.damage.dps);
  // 34 mana: a Stage for every 17 spent. 0.6 of 11.9 seconds go into the Sigil, so a cost of 4 spends 3.8 a second and gives a Stage each 4.48 s.
  const sigilAt = cost => holding(base('Staff', 'Sigil of Power'), { skill: { ...spell, levels: { 20: { base: { physical: [100, 100] }, cost } } },
    tree: { effects: [{ kind: 'increased', stat: 'manaRegen', value: 2000 }] } }).keptUp.sigil ?? 0;
  near('Sigil of Power: two Stages reached, for three quarters of the time', sigilAt(4), 0.75 * ((1 - 4.476 / 11.9) + (1 - 8.952 / 11.9)) / 4, 0.01);
  near('none when little mana is spent', sigilAt(1), 0);
  check('more mana, more Stages', sigilAt(8) > sigilAt(4));
  // 1 s of casting gives 20 x 1.57 Energy, and a spell of 1 s needs 100.
  const gem = index.mechanics.triggers.find(one => one.name === 'Spellslinger');
  near('Spellslinger from a Dueling Wand', holding(base('Wand', 'Spellslinger'), { trigger: { gem, spell } }).damage.triggered.rate, 0.314);
  near('but not from another wand', holding({}, { trigger: { gem, spell } }).damage.triggered.rate, 0);
  near('nor from attacks', evaluateBuild(plainBuild({ trigger: { gem, spell }, gear: { weapon: { effects: [], base: base('Wand', 'Spellslinger') } } })).damage.triggered.rate, 0);
  const radiance = index.uniques.get('Radiant Grief');
  check('Radiance ignites what stands near', evaluateBuild(plainBuild({ gear: { helmet: { unique: radiance, base: {}, effects: [...radiance.e, { kind: 'more', stat: 'damage', value: 10, condition: 'enemyIgnited' }] } } })).keptUp.enemyIgnited === 0.75);

  check('three amulets grant a buff, each short of an affix or two', grantingBases.Amulet.map(one => one.name + one.spirit + Object.keys(one.fewer).join('')).join() === 'Absent Amulet100ps,Lament Amulet30p,Portent Amulet60s');
  const plan = fullPlan2(index, index.skills.get('Viper Strike'), 'Dagger', ascendanciesOf(index).find(one => one.name === 'Assassin'), { gearLevel: 'endgame', uniques: false });
  const granted = plan.buffs.find(buff => buff.fromItem);
  check('a Lament Amulet\'s buff takes no Spirit', plan.gear.amulet.base.name === 'Lament Amulet' && granted.spirit === 0 && plan.gear.amulet.base.grants[0] === granted.name, plan.gear.amulet.base);
  check('and is there once', plan.buffs.filter(buff => buff.name === granted.name).length === 1);
  check('the amulet has a prefix less', plan.gear.amulet.affixes.filter(affix => affix.side === 'p').length <= 2);
  check('left out when the player says so', !fullPlan2(index, index.skills.get('Viper Strike'), 'Dagger', plan.ascendancy, { gearLevel: 'endgame', banned: ['Lament Amulet'] }).buffs.some(buff => buff.fromItem === 'Lament Amulet'));

  const ember = index.skills.get('Ember Fusillade');
  near('Ember Fusillade: ten Embers, each 5% more than the last', ember.shareOfUse, 1.225);
  near('and 1.3 seconds of hovering', ember.releaseSeconds * 10, 1.3);
  check('its damage is the explosion\'s', ember.levels[20].base.fire.join() === '195,293');
  check('a spell from a staff needs that staff', fullPlan2(index, index.skills.get('Firebolt'), 'Staff', plan.ascendancy, {}).gear.weapon.base.name === 'Ashen Staff');
});

// ---------- triggers ----------
{
  const spell = { ...plainBuild().skill, name: 'x', attack: false, tags: ['spell'], castTime: 1, crit: 0, levels: { 20: { base: { physical: [200, 200] }, cost: 50 } } };
  const gem = { name: 'y', on: 'crit', energy: 1, damage: -20, increased: 57, spirit: 0, requires: {} };
  const triggered = (extraGem, threshold, ...effects) => evaluateBuild(plainBuild({ trigger: { gem: { ...gem, ...extraGem }, spell }, monster: { ...plainBuild().monster, ailmentThreshold: threshold },
    tree: { effects: [{ kind: 'flat', stat: 'critChance', value: 50 }, ...effects] } })).damage;
  // A crit every 2 seconds, over the threshold: 20 Power x 1.57 = 31.4 Energy. The spell needs 100, so every fourth crit.
  near('a crit in two seconds, four for the spell', triggered({}, 1).triggered.rate, 0.5 / 4);
  near('200 a cast, 20% less from the gem, half its casts crit for double', triggered({}, 1).triggered.dps, 200 * 0.8 * 1.5 / 8);
  near('it is part of the build\'s damage', triggered({}, 1).dps - triggered({}, 1).hitDps, 30);
  near('a crit for half the threshold gives half the Energy', triggered({}, 400).triggered.rate, 0.5 / 7); // 200 of 400: 15.7 each
  near('more Energy, fewer crits', triggered({}, 1, { kind: 'increased', stat: 'energy', value: 43 }).triggered.rate, 0.5 / 3); // 40 each
  near('without a shock Cast on Shock does nothing', triggered({ on: 'shock' }, 1).triggered.rate, 0);
  near('a melee hit for a quarter of the threshold gives three quarters of the Power', triggered({ on: 'meleeHit', energy: 3 }, 600).triggered.rate, 1 / 5); // 150 of 600: 23.6 each
  near('a passive\'s gem does nothing without the passive', triggered({ on: 'meleeHit', needs: 'grantsFireSpellOnHit' }, 1).triggered.rate, 0);
  near('and works with it', triggered({ on: 'meleeHit', needs: 'grantsFireSpellOnHit' }, 1, { kind: 'flag', stat: 'grantsFireSpellOnHit' }).triggered.rate, 1 / 4);
  near('the spell\'s cost is paid', triggered({}, 1).manaPerSecond - evaluateBuild(plainBuild()).damage.manaPerSecond, 50 / 8);
  check('the trigger gems are read', index.mechanics.triggers.map(one => one.name + one.spirit + ' ' + one.increased).join() === 'Cast on Critical100 57,Cast on Elemental Ailment100 57,Fire Spell on Hit0 57,Spellslinger0 57');
  const gems = [...index.mechanics.skills, ...index.mechanics.supports, ...index.mechanics.curses, ...index.mechanics.triggers].map(one => one.name);
  check('gems that left the game aren\'t offered', !['Inexorable Critical', 'Poison III', 'Conductivity', 'Cast on Shock', 'Brutus\' Brain'].some(name => gems.includes(name)));
}

part('asked trigger', () => {
  const triggering = fullPlan2(index, index.skills.get('Viper Strike'), 'Dagger', ascendanciesOf(index).find(one => one.name === 'Assassin'), { useTrigger: true });
  check('a player can ask for a trigger, and its Spirit is paid', triggering.figures.damage.triggered.dps > 0
    && triggering.trigger.gem.spirit + triggering.buffs.reduce((sum, buff) => sum + buff.spirit, 0) <= triggering.figures.spirit, triggering.trigger?.gem.name);
});

near('crits that do no extra damage add none', withEffects({ kind: 'flat', stat: 'critChance', value: 50 }, { kind: 'flag', stat: 'noCritDamage' }).damage.dps, 100);
check('a drawback the engine can\'t count marks its unique', ['The Bringer of Rain', 'Coward\'s Legacy', 'Bonemeld', 'Cat O\' Nine Tails'].every(name =>
  index.mechanics.uniques.find(unique => unique.name === name).hiddenCost));
check('Attrition is neither counted nor suggested', mechanics.buffs.length > 0 && !mechanics.buffs.some(buff => buff.name === 'Attrition'));

// ---------- defence (docs/build-maker-poe2.md, "Defence") ----------
part('defence', () => {
  const flat = (stat, value, extra = {}) => ({ kind: 'flat', stat, value, ...extra });
  const increased = (stat, value) => ({ kind: 'increased', stat, value });
  const plain = withEffects();
  const life = plain.pools.life;
  const ratio = (type, ...effects) => withEffects(...effects).toughness.byType[type] / plain.toughness.byType[type];
  // A naked character has -60% elemental resistance, none to chaos and no armour.
  const asFire = value => flat('damageTakenAs', value, { tags: ['fire'], from: ['physical'] });
  near('half of physical taken as fire: 0.5 + 0.5 x 1.6', ratio('physical', asFire(50)), 1 / 1.3);
  near('with 75% fire resistance: 0.5 + 0.5 x 0.25', ratio('physical', asFire(50), { kind: 'resistance', stat: 'resistance', value: 135, tags: ['fire'] }), 1 / 0.625);
  near('never more than the whole hit', ratio('physical', asFire(80), asFire(80)), 1 / 1.6);
  near('fire hits stay as they are', ratio('fire', asFire(50)), 1);
  // 1,000 energy shield is worth 1,000 against physical, 500 against chaos.
  const shield = flat('energyShield', 1000);
  const asChaos = flat('damageTakenAs', 100, { tags: ['chaos'], from: ['physical'] });
  near('chaos damage it becomes takes twice the energy shield', withEffects(shield, asChaos).toughness.byType.physical, withEffects(shield).toughness.byType.chaos);

  const mana = flat('mana', 10 * life - plain.pools.mana);
  near('a fifth from mana: life goes 1.25 times as far', ratio('fire', mana, flat('manaBeforeLife', 20)), 1.25);
  near('all of it: life and half of the mana', ratio('fire', mana, flat('manaBeforeLife', 100)), 6);
  near('elemental damage only', ratio('physical', mana, flat('manaBeforeLife', 100, { tags: ['elemental'] })), 1);
  near('no more than the mana there', ratio('fire', flat('manaBeforeLife', 90)), (life + plain.pools.mana / 2) / life);
  const costly = { ...plainBuild().skill, levels: { 20: { mult: 100, cost: 5000 } } };
  const dry = evaluateBuild(plainBuild({ skill: costly, tree: { effects: [mana, flat('manaBeforeLife', 100)] } }));
  near('less in a build that runs dry', dry.toughness.byType.fire / plain.toughness.byType.fire, 1 + 5 * dry.mana.paid);
  check('by what it can\'t pay', dry.mana.paid < 0.5, dry.mana.paid);

  const influx = [{ kind: 'more', stat: 'damageTaken', value: -25 }, { kind: 'more', stat: 'worstTaken', value: 20 }];
  near('Runic Influx: the hit survived counts its lowest 10%', largestHits(withEffects(...influx)).physical / largestHits(plain).physical, 1 / 0.9);
  near('and the average its middle', ratio('physical', ...influx), 1 / 0.75);
  near('less damage from projectiles alone counts for nothing', ratio('physical', { kind: 'increased', stat: 'damageTaken', value: -10, tags: ['projectile'] }), 1);
  near('Runic Ward stands behind life', ratio('chaos', flat('runicWard', life)), 2);
  near('and 5% of it comes back each second', withEffects(flat('runicWard', 200), increased('runicWardRegen', 50)).recovery.ward, 15);

  const recovery = (...effects) => withEffects(shield, ...effects).recovery;
  near('energy shield recharges 12.5% a second, a third of the time', recovery().recharge * recovery().rechargeShare, 125 / 3);
  near('60% faster', recovery(increased('esRecharge', 60)).recharge, 200);
  near('twice as soon: the square root of a third', recovery(increased('esRechargeStart', 100)).rechargeShare, Math.sqrt(1 / 3));
  near('a second sooner', recovery(flat('rechargeDelay', -1)).rechargeShare, Math.pow(1 / 3, 3 / 4));

  // 5,000 life against a reference hit of 500: more than two of them, so recoup counts whole: half of what a hit takes, over 8 seconds.
  const healthy = flat('life', 5000 - life);
  const recouped = withEffects(healthy, flat('recoup', 50)).recovery.recoup;
  const { average } = withEffects(healthy).toughness;
  near('recoup: a hit\'s share over 8 seconds', recouped, 5000 * 500 / average * 0.5 / 8);
  near('faster', withEffects(healthy, flat('recoup', 50), increased('recoupSpeed', 40)).recovery.recoup, 1.4 * recouped);
  check('worth next to nothing to someone the hit kills', withEffects(flat('recoup', 50)).recovery.recoup < 0.01 * recouped);
  near('life for each hit', withEffects(flat('onHitRecovery', 5)).recovery.onHit, 5);
  near('damage a totem takes for you: half the time', ratio('fire', flat('damageTakenLess', 30)), 1 / 0.85);

  near('the largest fire hit: life over 1.6', largestHits(plain).fire, life / 1.6, 0.01);
  // Armour stops A / (A + 10 x hit): a hit x with x (1 - A / (A + 10 x)) = life.
  const armoured = largestHits(withEffects(flat('armour', 1000))).physical;
  near('the largest physical hit through armour', armoured * (1 - 1000 / (1000 + 10 * armoured)), life, 0.01);
});

// ---------- ascendancy mechanics (docs/build-maker-poe2.md) ----------
part('ascendancies', () => {
  const flat = (stat, value, extra = {}) => ({ kind: 'flat', stat, value, ...extra });
  const flag = stat => ({ kind: 'flag', stat });
  const plain = withEffects();
  const holding = changes => evaluateBuild(plainBuild(changes));
  const weapon = changes => ({ ...plainBuild().weapon, ...changes });

  // Valour: 2 a second reach 40 after 20 of the fight's 30 seconds, so 40 x (1 - 20 / 60) = 26.7 on average.
  const evasion = flat('evasion', 1000);
  near('Valour: 26.7% more Evasion Rating', withEffects(evasion, flat('valourRegeneration', 2)).pools.evasion / withEffects(evasion).pools.evasion, 1 + 40 * (1 - 20 / 60) / 100);
  near('and no Rage beside it', withEffects(flat('rageRegeneration', 5), flat('valourRegeneration', 2)).damage.dps, 100);
  // Jade: 10 stacks after 10 seconds, 8.33 on average.
  near('Jade: 8.3% less physical damage', withEffects(flag('gainsJade')).toughness.byType.physical / plain.toughness.byType.physical, 1 / (1 - 10 * (1 - 10 / 60) / 100));

  near('Unholy Might: 30% of damage gained as chaos', withEffects(flat('unholyMight', 30)).damage.dps, withEffects(damage('extra', 30, ['chaos'])).damage.dps);
  near('half as strong again', withEffects(flat('unholyMight', 30), { kind: 'increased', stat: 'unholyMight', value: 50 }).damage.dps, withEffects(damage('extra', 45, ['chaos'])).damage.dps);
  const soulless = withEffects(flag('noManaRegen'), flat('manaRegenOfLife', 6));
  near('Soulless Form: mana from life', soulless.mana.regen, soulless.pools.maximumLife * 0.06);
  // 10% of a hit goes past the shield: life is gone once the hit is ten times it, whatever the shield still holds.
  const shield = flat('energyShield', 19 * plain.pools.life);
  near('and the shield is worth nine lives at most', withEffects(shield, flat('shieldBypass', 10)).toughness.byType.fire / plain.toughness.byType.fire, 10);
  near('a small shield is worth all of itself', withEffects(flat('energyShield', plain.pools.life), flat('shieldBypass', 10)).toughness.byType.fire / plain.toughness.byType.fire, 2);

  near('10 Critical Weakness: 10% more chance to crit after all else', holding({ weapon: weapon({ crit: 5 }), tree: { effects: [{ kind: 'increased', stat: 'critChance', value: 100 }, flat('totalCrit', 10)] } }).damage.crit.chance, 20);
  near('Penetrate: a quarter of the weapon\'s 400 Accuracy', holding({ weapon: weapon({ accuracy: 400 }), tree: { effects: [flat('weaponAccuracyAsDamage', 25)] } }).damage.dps, 200);
  // 80 to 120: the better of two rolls averages 106.67.
  near('Lucky physical damage of 80 to 120', holding({ weapon: weapon({ physicalSpread: 0.2 }), tree: { effects: [flag('luckyPhysical')] } }).damage.dps, 320 / 3);
  const spell = changes => ({ name: 'Bolt', attack: false, tags: ['spell'], types: ['Spell'], castTime: 1, levels: { 20: { base: { physical: [100, 100] } } }, ...changes });
  const again = [flat('repeatChance', 20), flat('echoChance', 20)];
  near('Now and Again: a fifth of the casts repeat, 5% longer', holding({ skill: spell({ repeatable: true }), tree: { effects: again } }).damage.dps, 120 / 1.01);
  near('or echo', holding({ skill: spell({ types: ['Spell', 'Cascadable'] }), tree: { effects: again } }).damage.dps, 120);
  near('a repeating one doesn\'t echo', holding({ skill: spell({ repeatable: true, types: ['Spell', 'Cascadable'] }), tree: { effects: again } }).damage.dps, 136 / 1.01);
  near('and nothing for other spells', holding({ skill: spell({}), tree: { effects: again } }).damage.dps, 100);
  near('Unleash: a Seal every two cast times repeats a cast for half the damage', holding({ skill: spell({}), tree: { effects: [flat('sealCastTimes', 2)] } }).damage.dps, 125);
  near('no more Seals than casts', holding({ skill: spell({}), tree: { effects: [flat('sealCastTimes', 0.5)] } }).damage.dps, 150);
  const helperOf = page => mechanics.helpers.find(helper => helper.page === page && helper.leaves);
  const fireSpell = spell({ levels: { 20: { base: { fire: [100, 100] } } } });
  const exposed = [flag('exposure'), flat('exposureAdded', 10)];
  near('Frost Bomb: 40% Exposure for a tenth of the time', holding({ skill: fireSpell, helpers: [helperOf('Frost Bomb')] }).damage.hitDps, 0.9 * holding({ skill: fireSpell, tree: { effects: exposed } }).damage.hitDps);
  near('Sigil of Power gives nothing when no mana is spent in it', holding({ skill: spell({}), helpers: [helperOf('Sigil of Power')] }).damage.dps, 100 * (1 - 0.6 / 11.9));
  const mana = { ...spell({}), levels: { 20: { base: { physical: [100, 100] }, cost: 40 } } };
  const storm = mechanics.helpers.find(helper => helper.drain?.kept === 6);
  const stormy = holding({ skill: mana, helpers: [storm] });
  const casts = 1 - 0.6 / 7.6;
  near('Mana Tempest: 78% as lightning, in it three quarters of 6 seconds out of 7.6', storm.e[0].value, 78 * 0.75 * 6 / 7.6, 0.001);
  near('its drain: 1% of mana a second and 30% of what was spent in it', stormy.damage.manaPerSecond,
    40 * casts + 0.75 * (0.01 * stormy.pools.mana * 6 + 0.3 * 40 * casts * 18) / 7.6);
  // 5,000 life and nothing coming back: 55 seconds of one Demonflame before the fight (1,017.5 life), then 185 life a second down to 1,750.
  const possessed = [flag('demonForm'), damage('more', 30, ['spell'], { condition: 'demonflame' })];
  const demon = (extra, lifeFlask = null) => holding({ skill: spell({}), lifeFlask, tree: { effects: [flag('noLifeRegen'), flat('life', 5000 - plain.pools.life), ...possessed, ...extra] } });
  const formSeconds = (5000 * 0.65 - 18.5 * 55) / 185;
  near('Demon Form: until Low Life', demon([]).demonForm.capped.share, formSeconds / 30, 0.005);
  near('two flasks of 900 life hold it longer', demon([], { life: 900, seconds: 3, charges: 20, perUse: 10 }).demonForm.capped.share, (5000 * 0.65 - 18.5 * 55 + 1800) / 185 / 30, 0.005);
  const slowFlask = { life: 900, seconds: 45, charges: 20, perUse: 10 }; // pours 20 a second, less than either flask holds
  check('but no faster than a flask pours', demon([], slowFlask).demonForm.capped.share < demon([], { ...slowFlask, seconds: 3 }).demonForm.capped.share);
  near('30% more spell damage for that long', demon([]).damage.dps, 100 * (1 + 0.3 * formSeconds / 30), 0.005);
  near('the whole fight with enough life back', demon([flat('life', 1e5)]).damage.dps, 130, 0.005);
  check('its life loss lowers survival', demon([]).survival < demon([]).toughness.average);
  near('nothing for an attack', withEffects(...possessed).demonForm.lost, 0);
  const endless = [flag('endlessDemonflame'), damage('more', 30, ['spell'], { condition: 'demonflameBeyond' })];
  near('without a maximum: 24.5 on average over a fight held through', demon([flat('life', 1e6), ...endless]).damage.dps, 100 * (1 + 0.03 * 24.5), 0.005);
  const tagged = (name, tag) => !(mechanics.skills.find(one => one.name === name).noBonusFor || []).includes(tag);
  check('no area bonus for a projectile whose explosion is another part', ['Bonestorm', 'Fireball', 'Lightning Arrow', 'Plasma Blast'].every(name => !tagged(name, 'area')));
  check('but for hits that are areas', ['Gas Arrow', 'Molten Blast', 'Ember Fusillade', 'Detonate Dead', 'Ice Shards'].every(name => tagged(name, 'area')));
  check('nor a projectile bonus for a swing', !tagged('Falling Thunder', 'projectile') && tagged('Falling Thunder', 'area'));
  const areaBonus = noBonusFor => evaluateBuild(plainBuild({ skill: { ...plainBuild().skill, tags: ['attack', 'projectile', 'area'], noBonusFor }, tree: { effects: [damage('increased', 100, ['area'])] } })).damage.dps;
  near('an explosion takes the whole bonus', areaBonus(undefined), 200);
  near('and the arrow before it none', areaBonus(['area']), 100);
  // 10.7% of the 32,956 Life of a normal monster of level 82.
  near('Detonate Dead: a share of the corpse\'s Life', mechanics.skills.find(one => one.name === 'Detonate Dead').levels[20].base.physical[0], 3526.292);
  near('Inevitable Agony: a fifth of the hits again', withEffects(flat('hitDamageAgain', 20)).damage.dps, 120);

  // Dark Torture: 30 Darkness for 90% more damage, 30% less with its own line. 3 a second pay for a tenth of the attacks.
  const torture = [flat('darknessSpent', 30), { kind: 'more', stat: 'darknessEffect', value: -30 }];
  near('Darkness: a tenth of the attacks deal 63% more', withEffects(...torture, flat('darknessRegeneration', 3)).damage.dps, 106.3);
  near('with increased damage of Ambushing Skills on those', withEffects(...torture, flat('darknessRegeneration', 3), damage('increased', 20, [], { condition: 'spent:darkness' })).damage.dps, 106.3 * 1.02);
  near('none without Darkness', withEffects(...torture).damage.dps, 100);
  near('none beside Valour', withEffects(...torture, flat('darknessRegeneration', 3), flat('valourRegeneration', 2)).damage.dps, 100);

  const colder = withEffects({ kind: 'more', stat: 'damageTaken', value: -20, tags: ['cold'] }).toughness.byType;
  near('20% less cold damage taken', colder.cold / plain.toughness.byType.cold, 1.25);
  near('of cold only', colder.fire, plain.toughness.byType.fire);
  const guarded = [flat('armour', 1000), flat('evasion', 1000)];
  const warded = withEffects(...guarded, flat('defenceWard', 30));
  const ward = 0.5 * 0.3 * (warded.pools.armour + warded.pools.evasion);
  near('Sorcery Ward: half of 30% of armour and evasion before life', warded.toughness.byType.fire / withEffects(...guarded).toughness.byType.fire, 1 + ward / warded.pools.life);
  near('not for physical hits', warded.toughness.byType.physical, withEffects(...guarded).toughness.byType.physical);
  near('but with Ceremonial Ablution', withEffects(...guarded, flat('defenceWard', 30), flag('wardTakesAll')).toughness.byType.physical / warded.toughness.byType.physical, 1 + ward / warded.pools.life);

  const skill = { ...plainBuild().skill, levels: { 20: { mult: 100, cost: 10 } } };
  near('Sanguimancy: the mana cost in life too', holding({ skill, tree: { effects: [flag('costsLifeToo')] } }).recovery.spent, 10);
  const near40 = { kind: 'increased', stat: 'speed', value: 40, condition: 'openWeaknessNear' };
  near('In for the Kill needs a weakness revealed', withEffects(near40).damage.dps, 100);
  near('and then holds for 0.4 of the time, within reach three quarters of it', withEffects(near40, flag('revealsWeakness')).damage.dps, 112);
  const curse = { name: 'Test', castTime: 1, duration: 5, cost: 0, resistance: {} };
  near('a curse of 5 seconds takes a fifth of the time to keep', holding({ curses: [curse] }).damage.dps, 80);
  near('an endless one is cast once', holding({ curses: [curse], tree: { effects: [flag('endlessCurses')] } }).damage.dps, 100 * 29 / 30);
  const reds = ['red', 'red', 'blue'].map(colour => ({ name: colour, e: [], colour }));
  near('20% increased damage for each red support', holding({ supports: reds, tree: { effects: [damage('increased', 20, [], { condition: 'per:supports red:1' })] } }).damage.dps, 140);
  near('blue isn\'t the most numerous', holding({ skill, supports: reds, tree: { effects: [{ kind: 'more', stat: 'cost', value: -30, condition: 'mostSupports:blue' }] } }).damage.manaPerSecond, 10);
  near('now it is', holding({ skill, supports: reds.slice(1), tree: { effects: [{ kind: 'more', stat: 'cost', value: -30, condition: 'mostSupports:blue' }] } }).damage.manaPerSecond, 7);
  const ring = { base: {}, effects: [flat('spirit', 50)] };
  near('no Spirit from equipment', holding({ gear: { ring } }).spirit - holding({ gear: { ring }, tree: { effects: [flag('noGearSpirit')] } }).spirit, 50);
  near('six passives that needn\'t give attributes: 30% increased damage', holding({ anyAttribute: 'damage', tree: { effects: [flat('anyAttribute', 30), flag('attributePassivesChange')] } }).damage.dps, 130);

  // One crit a second, each for double: the explosion is ready 0.25 s after the last and waits a second for a crit, so 0.8 a second of 400.
  const part = { when: 'str', skill: { name: 'Explosion', attack: true, tags: ['attack', 'area'], types: ['Attack', 'Area'], levels: { 20: { mult: 200, cost: 0 } }, e: [] } };
  const hit = { name: 'Explosion', needs: 'grantsElementalExpression', on: 'meleeCrit', cooldown: 0.25, by: 'attributes', hits: 1, parts: [part] };
  const granted = effects => holding({ classData: { name: 'Test', str: 10, dex: 0, int: 0 }, weapon: weapon({ crit: 100 }), grantedHits: [{ hit, parts: [] }], tree: { effects } }).damage;
  near('a hit granted on a melee crit', granted([flag('grantsElementalExpression')]).dps, 200 + 0.8 * 400);
  near('only with its passive', granted([]).dps, 200);

  // Supports that set off a skill of their own. The attacker of these tests makes one attack a second for 100, double on a crit.
  const added = { name: 'Added', attack: true, tags: ['attack', 'area'], types: ['Attack', 'Hit', 'Area'], levels: { 20: { mult: 300, cost: 0 } }, e: [] };
  const supporting = (hitOfSupport, more = {}) => holding({
    supports: [{ name: 'Test', e: [], hit: { name: 'Test', by: null, hits: 1, parts: [{ when: null, skill: added }], ...hitOfSupport } }], ...more }).damage;
  const alone = holding({}).damage;
  near('on a hit, 4 seconds after the last and at the next', (supporting({ on: 'hit', cooldown: 4 }).dps - alone.dps) / alone.dps, 3 / 5);
  near('at 5% of the hits', (supporting({ on: 'hit', cooldown: 0, chance: 5 }).dps - alone.dps) / alone.dps, 3 * 0.05);
  near('on Bleeding, never without', supporting({ on: 'bleed', cooldown: 0 }).dps, alone.dps);
  near('on lightning damage, never without', supporting({ on: 'lightningHit', cooldown: 0 }).dps, alone.dps);
  near('three bolts, but two summoned that need 4 seconds for each', (supporting({ on: 'hit', cooldown: 0, hits: 3, limit: 2, parts: [{ when: null, skill: added, seconds: 4 }] }).dps - alone.dps) / alone.dps, 3 * 0.5);
  near('pulses while it is there', (supporting({ on: 'hit', cooldown: 1, pulse: { every: 0.5, seconds: 1 } }).dps - alone.dps) / alone.dps, 3 * 0.5 / 0.5);
  near('an attack takes the attack\'s part', supporting({ on: 'hit', cooldown: 0, by: 'matching', parts: [{ when: 'spell', skill: added }] }).dps, alone.dps);
  near('one with damage of its own doesn\'t use the weapon', supporting({ on: 'hit', cooldown: 0, parts: [{ when: null, skill: { ...added, crit: 0, ownDamage: { physical: 50 } } }] }).dps - alone.dps, 150);
  const known = name => index.mechanics.supports.find(support => support.name === name);
  check('its lines are its own: Armour Implosion\'s 50% more isn\'t the skill\'s', known('Armour Implosion').e.every(effect => effect.kind !== 'more'));
  check('and the totems\' Life isn\'t yours', ['Hardy Totems II', 'Tawhoa\'s Tending'].every(name => known(name).e.every(effect => effect.stat !== 'life' || effect.subject === 'totem')), JSON.stringify(known('Hardy Totems II').e));
  check('a hit that isn\'t counted says why', index.mechanics.supports.every(support => !(support.unread || []).some(line => line.startsWith('The skill it sets off')) || support.why));
  check('Elemental Expression deals its element', index.mechanics.grantedHits[0].parts.every(part => part.skill.e.some(effect => effect.kind === 'conversion' && effect.value === 100)));

  const uncounted = [];
  for (const ascendancy of Object.values(index.treeData.ascendancies)) {
    for (const node of Object.values(ascendancy.nodes)) {
      const isUncounted = node.u || (node.e || []).some(effect => effect.kind === 'grants' || effect.kind === 'trigger' || ['other', 'perStack'].includes(effect.condition));
      if (['n', 'k'].includes(node.t) && isUncounted && !node.w) {
        uncounted.push(node.n);
      }
    }
  }
  check('every ascendancy passive with something uncounted says why', uncounted.length === 0, uncounted.join(', '));
});
function plannedAtEndgame(skill, weaponClass, name) {
  return fullPlan2(index, index.skills.get(skill), weaponClass, ascendanciesOf(index).find(one => one.name === name), { gearLevel: 'endgame' });
}

// The Path of Building view (public/pob2view.js) reads our own export back, and what only PoE 2's codes have.
async function checkRoundTrip(planned, xml) {
  const read = await readPathOfBuildingCode(await encodePathOfBuildingCode(xml));
  check('our code reads back as a PoE 2 build', read.game === 'poe2' && read.ascendancyName === planned.ascendancy.name && mainSkillOf(read) === planned.skill.name, mainSkillOf(read));
  const passives = passivesByTree(read, index);
  const treeStart = index.treeData.starts[planned.classData.name];
  const plannedNodes = [...planned.tree.nodes].filter(id => id !== treeStart);
  check('with every passive it plans', plannedNodes.every(id => passives.main.includes(id)) && passives.unknown === 0, passives.unknown + ' unknown');
  const worn = Object.entries(planned.gear).filter(([, item]) => item).length;
  check('and a slot for each item', read.slots.length >= worn, read.slots.length + ' of ' + worn);
  await checkOurFigures(planned, read);
}

const MOST_ROUND_TRIP_DIFFERENCE = 0.05; // flasks' modifiers aren't read from a code, and a socketed rune's local lines are in the item's

async function checkOurFigures(planned, read) {
  const calculated = ourCalculation2(read, index, lineData);
  const { figures, build, outline } = calculated;
  const own = evaluateBuild(planned);
  const isNear = (one, other) => Math.abs(one - other) <= Math.max(2, MOST_ROUND_TRIP_DIFFERENCE * other);
  for (const pool of ['maximumLife', 'mana', 'armour', 'evasion', 'energyShield']) {
    check('and our figures come back: ' + pool, isNear(figures.pools[pool], own.pools[pool]), figures.pools[pool] + ' for ' + own.pools[pool]);
  }
  for (const type of ['fire', 'cold', 'lightning', 'chaos']) {
    check('and our figures come back: ' + type + ' resistance', isNear(figures.resistances[type].total, own.resistances[type].total),
      figures.resistances[type].total + ' for ' + own.resistances[type].total);
  }
  check('and its damage', isNear(figures.damage.dps, own.damage.dps), figures.damage.dps + ' for ' + own.damage.dps);
  const facts = factsForChanges(read, outline);
  const tried = await triedChanges(build, index, facts, () => true);
  const shown = changesToShow(tried, { keepsDefences: true });
  const besidePack = ourCalculation2({ ...read, skillGroups: [...read.skillGroups, { enabled: true, gems: [{ name: 'Companion: Test Beast', enabled: true }] }] }, index, lineData);
  check('a tamed beast in a code is a companion near you', besidePack.build.buffs.some(buff => buff.companion), besidePack.build.buffs.map(buff => buff.name).join());
  check('changes are tried, and those shown help without costing toughness', tried.length > 100 && shown.every(change => change.gain >= 0.01 && change.defence >= -0.05), tried.length + ' tried');
  check('none has a price we can\'t count', !tried.some(change => index.mechanics.supports.some(support => support.name === change.added && support.hiddenCost)));
  const passive = tried.find(change => change.kind === 'passive');
  check('a passive\'s way is taken with it', passive.points === passive.path.length && factsAfter(facts, passive).taken.length === facts.taken.length + passive.points);
  check('a search can be stopped', await triedChanges(build, index, facts, () => false) === null);
}

// A line's meaning comes from its template (scripts/line_templates_poe2.py), whatever its roll.
const valuesOf = line => readLine(line, lineData)?.e.map(effect => effect.value);
check('a roll no data file has is read', valuesOf('+137 to maximum Life')?.join() === '137');
check('and one below nothing', valuesOf('+-7% to Fire Resistance')?.join() === '-7');
check('two numbers make one value', valuesOf('Adds 3 to 51 Fire damage to Attacks')?.join() === '27');
check('a number that is part of the meaning has to match', readLine('+3 to Maximum Life per 9999 Dexterity', lineData) === null);
check('an unknown wording stays unread', readLine('Doubles everything', lineData) === null);
// Two spare legacies at 45% each: all of them have 90% more effect, and a pair counts once.
check('legacies of a rolled Mageblood', withLegacies(['All Mage\'s Legacies have 45% increased effect per duplicate Mage\'s Legacy you have', 'Legacy of Diamond', 'Legacy of Diamond',
  'Legacy of Silver', 'Legacy of Silver'], lineData.legacies).join('; ') === '142% increased Critical Hit Chance; 57% increased Skill Speed');

const WEAPON_SETS_XML = '<PathOfBuilding2><Build level="90" className="Ranger" ascendClassName="Deadeye" mainSocketGroup="1"/><Tree activeSpec="1">'
  + '<Spec treeVersion="1_0" ascendancyInternalId="Ranger1" nodes="7855,1"><WeaponSet1 nodes="1"/></Spec></Tree><Items activeItemSet="1"><Item id="1">Rarity: RARE\nA\nCrude Bow\n'
  + 'Rune: None\nRune: Iron Rune\nImplicits: 0\n{range:0,1}Adds (1-3) to (5-9) Physical Damage</Item><ItemSet id="1"><Slot name="Weapon 1 Swap" itemId="1"/><Slot name="Arm 1" itemId="1"/></ItemSet></Items></PathOfBuilding2>';
{
  const read = await readPathOfBuildingCode(WEAPON_SETS_XML);
  const item = read.items.get(read.slots[0].itemId);
  check('a weapon set\'s own passives are read', read.tree.weaponSetNodes['1']?.join() === '1' && read.tree.ascendancyId === 'Ranger1');
  check('a line has a roll for each range', item.explicits[0].text === 'Adds 1 to 9 Physical Damage', item.explicits[0].text);
  check('runes are read, empty sockets aren\'t', item.runes.join() === 'Iron Rune');
  const passives = passivesByTree(read, index);
  check('a campaign reward is named, a passive we don\'t know counted', passives.others.join() === 'Tattoo of Ngamahu' && passives.unknown === 1, passives.others.join());
  const rows = slotRows(read);
  check('every filled slot has a tile', rows.swaps.length === 1 && rows.others.length === 1);
}

part('gems with a shared name', () => {
  if (!gear) {
    return;
  }
  const bolt = pathOfBuilding2Xml(plannedAtEndgame('Lightning Bolt', 'Staff', 'Stormweaver'), index);
  check('the export says which Lightning Bolt it means', bolt.includes('nameSpec="Lightning Bolt" skillId="LightningBoltPlayer"'));
});
part('third ring', () => {
  if (!gear) {
    return;
  }
  const ritualist = plannedAtEndgame('Lightning Spear', 'Spear', 'Ritualist');
  check('Unfurled Finger: a third ring', ritualist.ascendancyTree.effects.some(effect => effect.stat === 'ringSlot') && ritualist.gear.ring3?.class === 'Ring');
  check('and PoB is told of it', pathOfBuilding2Xml(ritualist, index).includes('Ring 3'));
});
part('jewel in the Phylactery', () => {
  if (!gear) {
    return;
  }
  const lich = plannedAtEndgame('Spark', 'Wand', 'Lich');
  const { phylactery } = lich.gear;
  check('the Crystalline Phylactery\'s jewel gives twice what it says', phylactery?.effects.length > 0
    && phylactery.effects.reduce((sum, effect) => sum + (effect.value ?? 0), 0) === 2 * phylactery.affixes.flatMap(affix => affix.at[phylactery.level].e).reduce((sum, effect) => sum + (effect.value ?? 0), 0));
});
part('no slots for others', () => {
  if (!gear) {
    return;
  }
  check('no such slots for others', !Object.keys(plannedAtEndgame('Lightning Arrow', 'Bow', 'Deadeye').gear).some(slot => ['ring3', 'phylactery'].includes(slot)));
});
part('stances and Warbands', async () => {
  const flat = (stat, value, tags = []) => ({ kind: 'flat', stat, value, tags });
  const flag = stat => ({ kind: 'flag', stat });
  const using = (tags, ...effects) => {
    const skill = { ...plainBuild().skill, tags: ['attack', 'melee', ...tags] };
    const grantedHits = hitsGrantedBy(effects, skill, index).map(hit => ({ hit, parts: [] }));
    return evaluateBuild(plainBuild({ skill, grantedHits, tree: { effects } })).damage;
  };
  const added = (tags, ...effects) => using(tags, ...effects).granted.map(hit => hit.name).join();
  check('Redblade: a Strike brings the Flare, a Slam the Eruption', added(['strike'], flag('grantsForge')) === 'Flare (Redblade-Forged)' && added(['slam'], flag('grantsForge')) === 'Eruption (Molten Sphere)');
  const flare = using(['strike'], flag('grantsForge')).granted[0];
  near('one Flare 0.6 s after the last, at the next strike, within its 3 metres three quarters of the time', flare.rate, 0.75 / 1.6, 0.001);
  near('at most six Eruptions for a Sphere of ten seconds', using(['slam'], flag('grantsForge'), { kind: 'increased', stat: 'speed', value: 900, tags: [] }).granted[0].rate, 0.6, 0.001);
  check('the mirage repeats one strike', added(['strike'], flag('strikeEchoes')) === 'Forged Mirage' && added(['slam'], flag('strikeEchoes')) === '');
  near('the thrown weapon adds its cold damage', evaluateBuild(plainBuild({ weapon: { damage: { physical: 0, fire: 0, cold: 100, lightning: 0, chaos: 0 }, speed: 1, crit: 0, critBonus: 0 },
    tree: { effects: [flat('thrownShare', 30, ['cold'])] } })).damage.hitDps, 130 * 0.5);
  check('Bait and Switch deflects half of what isn\'t deflected', withEffects(flat('deflectsFirst', 50)).toughness.average > withEffects().toughness.average);

  // A spin every 1 / 3.3 s for 72%, a wave every 0.62 s for 218%: 1.48 times more; entering takes 2 of every 8 seconds.
  const spinning = (name, ...effects) => {
    const skill = index.skills.get(name);
    return evaluateBuild(plainBuild({ skill, tree: { effects } })).damage.hitDps;
  };
  const waves = 218 / 72 / (3.3 * 0.62);
  near('Cyclone from Blood Stance', spinning('Cyclone from Blood Stance') / spinning('Cyclone'), (1 + waves) * 0.75, 0.001);
  near('Blood-Soaked: the waves without entering', spinning('Cyclone', flag('bloodSoaked')) / spinning('Cyclone'), 1 + waves, 0.001);
  const armour = { kind: 'increased', stat: 'speed', value: 10, tags: [], condition: 'enteredBlood' };
  check('a Champion only with its stance', spinning('Cyclone', armour) === spinning('Cyclone') && spinning('Cyclone from Blood Stance', armour) > spinning('Cyclone from Blood Stance'));

  const own = index.treeData.ascendancies.Duelist1.nodes;
  const tree = ascendancyTreeOf(index, 'Duelist1');
  const taken = Object.keys(own).find(id => own[id].n === 'Lessons in War: Brinerot');
  const drawn = [...treeAsDrawn(tree, own, new Set([taken])).nodes.keys()];
  check('of the Warbands only the one taken is drawn', drawn.includes(taken) && !drawn.some(id => id !== taken && own[id].g === own[taken].g));
  const { nodes, option } = own[taken].a;
  check('a code\'s passive and option are ours', idsOnTree(own, nodes, { [nodes[0]]: option }).join() === taken && idsOnTree(own, nodes, {}).join() === nodes.join());
  if (!gear) {
    return;
  }
  const planned = plannedAtEndgame('Cyclone from Blood Stance', 'Two Hand Sword', 'Master at Arms');
  const places = planned.ascendancyTree.nodes.map(id => own[id].g).filter(Boolean);
  check('a plan has one option of each kind', places.length > 0 && new Set(places).size === places.length, places);
  const read = await readPathOfBuildingCode(await encodePathOfBuildingCode(pathOfBuilding2Xml(planned, index)));
  const start = index.treeData.ascendancies.Duelist1.start;
  check('and they come back from our code', planned.ascendancyTree.nodes.filter(id => id !== start).every(id => passivesByTree(read, index).ascendancy.includes(id)));
  check('a code with a way into the stance is read as fighting from it', ourCalculation2(read, index, lineData).build.skill.name === 'Cyclone from Blood Stance');
  check('the card names the stance', summarizeBuild(planned, index).stance.opener.includes('Engage') && mainSkillOf(read) === 'Cyclone');
});
part('final strikes, Combo and Molten Fissures', () => {
  const flat = (stat, value) => ({ kind: 'flat', stat, value });
  const flag = stat => ({ kind: 'flag', stat });
  const figure = name => index.skills.get(name);
  // Ice Strike: 187, 187 and 405 in 1 + 1 + 2 attacks' time. Tempest Flurry: 140, 140, three times 140 and 452.
  near('Ice Strike: the average of three', figure('Ice Strike').levels[20].mult, (187 * 2 + 405) / 3, 0.001);
  near('the last takes twice as long', figure('Ice Strike').speed, 140 / (4 / 3), 0.001);
  near('Tempest Flurry: the third strikes three times', figure('Tempest Flurry').levels[20].mult, (140 * 5 + 452) / 4, 0.001);
  near('Rapid Assault: six stabs a use', figure('Rapid Assault').levels[20].mult * figure('Rapid Assault').shareOfUse, 78 * 5 + 312, 0.001);
  const using = (skill, ...effects) => evaluateBuild(plainBuild({ skill: { ...plainBuild().skill, ...skill }, tree: { effects } })).damage.dps;
  // Three strikes of 50, 50 and 200 in 0.75, 0.75 and 1.5 seconds; with the last one twice, 500 in 4.5.
  const finalStrike = { strikes: 3, damage: 2, time: 1.5 };
  near('a Final Strike twice', using({ finalStrike }, flag('finalTwice')), 500 / 4.5);
  near('the others 25% faster', using({ finalStrike }, flat('otherStrikesSpeed', 25)), 100 / ((1.5 / 1.25 + 1.5) / 3));
  near('an Ancestral Boost on the last', using({ finalStrike }, flag('finalBoosted')), 100 * (3 + 2 * 0.5) / 3);
  near('a skill without one gains nothing', using({}, flag('finalTwice'), flat('otherStrikesSpeed', 25)), 100);

  const helperOf = (page, matches = () => true) => index.mechanics.helpers.find(helper => helper.page === page && matches(helper));
  const beside = (helper, changes, ...effects) => evaluateBuild(plainBuild({ weaponClass: helper.weapons?.[0] ?? 'Two Hand Mace', helpers: [helper], tree: { effects }, ...changes }));
  const bell = { ...helperOf('Tempest Bell'), cost: 0 };
  const strike = { ...plainBuild().skill, tags: ['attack', 'melee', 'strike'] };
  // One strike a second: 4 Combo in 4 s, but the bell stands 6; each strike rings it, three quarters of the time.
  const rung = beside(bell, { skill: strike });
  const row = rung.resources.helpers[0];
  near('a bell every 6 seconds or so', row.period, 6, 0.001);
  near('it rings at every strike', row.rates[1], 0.75 * rung.damage.uses, 0.05);
  near('more Combo doesn\'t bring it sooner than the last one ends', beside(bell, { skill: strike }, flat('comboExtra', 100)).resources.helpers[0].period, 6, 0.001);
  const fast = { kind: 'increased', stat: 'speed', value: 400 };
  near('ten hits use it up', beside(bell, { skill: strike }, fast).resources.helpers[0].period, 2.5, 0.35);
  check('and it needs Strikes and a Quarterstaff', strikesBeside(bell, { ...strike, page: 'Test' }, bell.weapons[0]) && !strikesBeside(bell, { ...strike, tags: ['attack', 'slam'] }, bell.weapons[0])
    && !strikesBeside(bell, strike, 'Two Hand Mace'));

  const slam = { ...plainBuild().skill, tags: ['attack', 'melee', 'slam'] };
  const four = { ...helperOf('Volcanic Fissure', helper => helper.fissures.kept === 4), cost: 0 };
  const cracked = beside(four, { skill: slam });
  near('four fissures of 12 seconds: 12 casts in 30', cracked.resources.helpers[0].period, 2.5, 0.001);
  near('every slam draws an Aftershock from each', cracked.damage.granted[0].rate, 12 / 30 + 4 * 0.75 * cracked.damage.uses, 0.001);
  check('one more limit, or more of them, is more', beside(four, { skill: slam }, flat('moreFissures', 50)).damage.granted[0].rate > cracked.damage.granted[0].rate);

  // The skill's own fissures: one a second for 12 seconds is more than the 8 allowed; each Aftershock is worth 0.6 of a hit and 3 in 4 find the boss.
  const own = { ...slam, page: 'Volcanic Fissure', molten: { seconds: 12, limit: 8, lands: 0.75 }, aftershockDamage: 0.6 };
  near('Cataclysm: eight Aftershocks every 4 seconds', using(own, flat('fissureAftershocks', 0.25)), 100 * (1 + 8 * 0.25 * 0.75 * 0.6));
  near('nothing without it', using(own), 100);
  const setter = { ...helperOf('Earthquake', helper => helper.share === 0.5), cost: 0 };
  const setOff = beside(setter, { skill: own });
  near('half of the time for other Slams', setOff.damage.uses, 0.5);
  // Earthquake takes 0.2 s besides the weapon's second.
  near('each sets off the six fissures there', setOff.damage.dps / 100, 0.5 + 6 * (0.5 / 1.2) * 0.75 * 0.6, 0.001);
});
part('traps', () => {
  const flat = (stat, value, tags = ['trap']) => ({ kind: 'flat', stat, value, tags });
  const named = name => index.skills.get(name);
  const test = { ...plainBuild().skill, tags: ['attack', 'area', 'trap'], types: ['Attack', 'ThrowsTrap'], trap: true, cooldown: 4, uses: 2 };
  const using = (skill, changes, ...effects) => evaluateBuild(plainBuild({ weaponClass: 'TrapTool', skill: { ...test, ...skill }, tree: { effects }, ...changes }));
  near('a trap goes off as often as its cooldown allows', using({}, {}).damage.dps, 25);
  near('two more a throw', using({}, {}, flat('extraTraps', 2)).damage.dps, 75);
  near('every one rearming once', using({}, {}, flat('trapRearm', 100)).damage.dps, 50);
  near('and no more than once', using({}, {}, flat('trapRearm', 250)).damage.dps, 50);
  near('a faster cooldown', using({}, {}, { kind: 'increased', stat: 'cooldown', value: 100, tags: ['trap'] }).damage.dps, 50);
  near('nothing for other skills', evaluateBuild(plainBuild({ tree: { effects: [flat('extraTraps', 2), flat('trapRearm', 100)] } })).damage.dps, 100);
  // Fire Trap: 449% in the wiki and the game files; its levels past 20 and what it costs come from the files.
  near('Fire Trap\'s explosion', named('Fire Trap').levels[20].mult, 449);
  near('at level 25', named('Fire Trap').levels[25].mult, 652);
  near('Cluster Trap with half its 15 bombs', named('Cluster Trap').levels[20].mult * named('Cluster Trap').shareOfUse, 181 + 7.5 * 62, 1);
  near('Freezing Trap with half its small explosions', named('Freezing Trap').levels[20].mult * named('Freezing Trap').shareOfUse, 181 + 4 * 31, 1);
  // One poison of a cloud at a time, kept up: 20% a second of the hit, less a boss's 30% chaos resistance, however many clouds or stacks. No crits here.
  const cloud = { poisonOnly: true, onePoison: true, lasting: { hits: 2, seconds: 8 } };
  near('a cloud keeps up one poison', using(cloud, {}).damage.dps, 14, 0.05);
  near('more stacks don\'t matter to it', using(cloud, {}, flat('poisonStacks', 3, [])).damage.dps, 14, 0.05);
  // Another trap beside it: its own cooldown, its own hit, the main trap's supports.
  const second = { ...index.mechanics.helpers.find(helper => helper.page === 'Fire Trap'), cost: 0, cooldown: 5, hits: [{ ...test, name: 'Second', levels: { 20: { mult: 200 } } }] };
  const both = using({}, { helpers: [second] });
  near('a second trap adds its own', both.damage.dps, 25 + 40);
  const { helpers } = index.mechanics;
  check('every other trap can be thrown beside one', helpers.filter(helper => helper.trap).length === 7 && strikesBeside(second, { ...test, page: 'Cluster Trap' }, 'TrapTool')
    && !strikesBeside(second, named('Fire Trap'), 'TrapTool') && !strikesBeside(second, named('Sunder'), 'Two Hand Mace'));
  if (gear) {
    const plan = fullPlan2(index, named('Fire Trap'), 'TrapTool', ascendanciesOf(index).find(one => one.name === 'Deadeye'), { gearLevel: 'endgame' });
    check('a trap build holds a trap and throws others', plan.gear.weapon.class === 'TrapTool' && plan.helpers.some(helper => helper.trap), plan.helpers.map(helper => helper.name).join());
    check('no more than four others', plan.helpers.filter(helper => helper.trap).length <= 4);
    const multitrap = index.mechanics.supports.find(support => support.name === 'Multitrap');
    const options = planOptions2({});
    check('Multitrap needs a second use', supportAllowed(multitrap, { ...plan, skill: named('Fire Trap') }, [], options) && !supportAllowed(multitrap, { ...plan, skill: named('Null Trap') }, [], options));
  }
});

part('skills that make others stronger', () => {
  const helperOf = page => ({ ...index.mechanics.helpers.find(helper => helper.page === page), cost: 0, castTime: 0 });
  const charges = (kind, perSecond) => ({ kind: 'flat', stat: 'chargePerSecond', value: perSecond, tags: [kind] });
  const beside = (page, skill, ...effects) => evaluateBuild(plainBuild({ weaponClass: helperOf(page).weapons[0], helpers: [helperOf(page)], skill: { ...plainBuild().skill, ...skill }, tree: { effects } }));
  const arrow = { tags: ['attack', 'projectile'], repeatable: true };
  // One attack a second: a cooldown of 2 + 4.1 seconds, then 2 repeats of half the damage, and one more for each of the 3 Frenzy Charges.
  const barrage = beside('Barrage', arrow);
  near('Barrage\'s cooldown grows with the attack time', barrage.resources.helpers[0].period, 6.1);
  near('its repeats', barrage.damage.dps, 100 + 100 / 6.1, 0.5);
  near('more with Frenzy Charges', beside('Barrage', arrow, charges('frenzy', 1)).damage.dps, 100 + 250 / 6.1, 0.5);
  const tipped = beside('Ice-Tipped Arrows', arrow);
  near('four attacks in 12 seconds send Ice Fragments', tipped.damage.dps, 100 + 187 * 4 / 12, 0.5);
  near('sooner with Frenzy Charges, but not before they are used up', beside('Ice-Tipped Arrows', arrow, charges('frenzy', 5)).damage.dps, 287, 0.5);
  const strike = { tags: ['attack', 'melee', 'strike', 'physical'] };
  near('Mantra of Destruction: one strike in 8', beside('Mantra of Destruction', strike).damage.dps, 100 * (1 + 0.69 / 8), 0.7);
  near('Charged Staff without Power Charges is nothing', beside('Charged Staff', strike).damage.dps, 100);
  // 3 charges: 34.5 added lightning and a shockwave of 66% of the hit with every attack, for 18 seconds; one charge a second is enough.
  near('with them it is always on', beside('Charged Staff', strike, charges('power', 1)).damage.dps, 134.5 * 1.66, 2);
  near('with few, part of the time', beside('Charged Staff', strike, charges('power', 1 / 12)).resources.helpers[0].share, 1.5, 0.01);
  const glory = helperOf('Shock and Awe').readies;
  check('Shock and Awe needs Shocks', glory.glory === 50 && glory.gloryPerShock === 5 && beside('Shock and Awe', strike).resources.helpers.length === 0);
  const [skill, bow] = [{ ...plainBuild().skill, ...arrow, page: 'Test' }, 'Bow'];
  check('Barrage takes no charges a skill lives on', strikesBeside(helperOf('Barrage'), skill, bow) && !strikesBeside(helperOf('Barrage'), { ...skill, spends: { kind: 'frenzy' } }, bow)
    && !strikesBeside(helperOf('Barrage'), { ...skill, repeatable: false }, bow));
  check('and Ice-Tipped Arrows no Sustained skill', !strikesBeside(helperOf('Ice-Tipped Arrows'), { ...skill, types: ['Attack', 'Sustained'] }, bow));
});

part('Jagged Ground, Buried Blades and extra projectiles', () => {
  const flat = (stat, value) => ({ kind: 'flat', stat, value });
  const more = (stat, value) => ({ kind: 'more', stat, value });
  const using = (skill, ...effects) => evaluateBuild(plainBuild({ skill: { ...plainBuild().skill, ...skill }, tree: { effects } })).damage;
  // Patches that erupt after 4 seconds for 5 times the Slam, 4 of them at most; 3 in 4 find the boss. One Slam a second is just as many as there is room for.
  const slam = { tags: ['attack', 'melee', 'slam'], jagged: { seconds: 4, limit: 4, strength: 5, lands: 0.75 } };
  near('every Slam erupts later', using(slam).dps, 100 * (1 + 5 * 0.75));
  near('and is still one hit', using(slam).hitsPerSecond, 1);
  near('twice as fast leaves no more of them', using(slam, more('speed', 100)).dps, 100 * (2 + 5 * 0.75));
  near('unless they erupt sooner', using(slam, more('speed', 100), more('detonationTime', -50)).dps, 100 * (2 + 2 * 5 * 0.75));
  near('a longer fuse: fewer and stronger', using(slam, { kind: 'increased', stat: 'detonationTime', value: 60 }, more('detonationDamage', 30)).dps, 100 * (1 + 5 * 0.75 * 1.3 / 1.6));
  near('the damage of detonations is all of a grenade\'s', using({ types: ['Attack', 'DetonatesAfterTime'] }, more('detonationDamage', 30)).dps, 130);
  near('and none of a plain hit\'s', using({}, more('detonationDamage', 30)).dps, 100);
  const onJagged = { kind: 'increased', stat: 'enemyTakes', value: 20, condition: 'jagged' };
  near('a boss on Jagged Ground takes more, while it stands there', using(slam, onJagged).dps, 100 * (1 + 5 * 0.75) * 1.15);
  near('without any it doesn\'t', using({}, onJagged).dps, 100);

  const rend = index.skills.get('Earthrend');
  near('Earthrend: the fissure and its blade', rend.levels[20].mult * rend.shareOfUse, 94 + 78, 0.001);
  const leaves = { blades: { perUse: 1, seconds: 8, limit: 12 } };
  const near5 = { kind: 'increased', stat: 'damage', value: 35, condition: 'fiveBladesNear' };
  near('one blade a second: eight stand there', using(leaves, near5).dps, 135);
  near('at half the speed only four', using(leaves, near5, more('speed', -50)).dps, 50);
  near('2% for each of the eight', using(leaves, { kind: 'increased', stat: 'damage', value: 2, condition: 'per:blades:1' }).dps, 116);
  const plunge = { page: 'Blade Plunge', shareOfUse: 0.5, blades: { perUse: 3, near: 1, lands: 0.75, seconds: 8, limit: 12, eruption: 1, explosion: 1, primed: 2.5, release: 2 } };
  near('Blade Plunge alone: the plunge, a blade and its explosion every 2 seconds', using(plunge).dps, 100 * 3 / 2);
  const setter = { ...index.mechanics.helpers.find(helper => helper.sets === 'Blade Plunge' && helper.share === 0.5), cost: 0 };
  const buried = evaluateBuild(plainBuild({ helpers: [setter], skill: { ...plainBuild().skill, ...plunge } })).damage;
  // Half of the time each: a primed plunge every 6 seconds, with the 3 blades left between two of them.
  near('with blades left by Earthrend, primed', buried.dps, 100 / 6 * (1 + 1 + 2.5 * (1 + 0.75 * 3)), 0.01);

  const shooting = { tags: ['attack', 'projectile'], types: ['Attack', 'Projectile'] };
  const extra = { ...flat('projectiles', 2), tags: ['projectile'] };
  near('two more arrows add nothing where only one can hit', using(shooting, extra).dps, 100);
  near('two more knives of four are half as many again', using({ ...shooting, shareOfUse: 4, moreProjectiles: { as: 'spread', of: 4 } }, extra).dps, 600);
  near('Freezing Salvo repeats for each', using({ ...shooting, freeRepeats: 1, moreProjectiles: { as: 'repeats', of: 1 } }, extra).dps, 400);
  check('the skills it helps', ['Ethereal Knives', 'Whirling Blades', 'Freezing Shards', 'Freezing Salvo', 'Ember Fusillade'].every(name => index.skills.get(name).moreProjectiles) && !index.skills.get('Spiral Volley').moreProjectiles);
});
part('free Weapon Mastery', () => {
  if (!gear) {
    return;
  }
  const planned = plannedAtEndgame('Cyclone', 'One Hand Sword', 'Master at Arms');
  const master = summarizeBuild(planned, index);
  const crater = index.mechanics.supports.find(support => support.name === 'Crater');
  check('a support\'s reason reaches the card', summarizeBuild({ ...planned, supports: [crater] }, index).supports[0].why === crater.why && crater.why.length > 0, crater.why);
  check('Manifold Master brings one free Weapon Mastery', master.ascendancyTree.notables.filter(notable => notable.mastery).length === 1 && !master.ascendancyTree.notables.some(notable => notable.name.startsWith('Weapon Mastery')));
});

// ---------- runes, soul cores and idols ----------
{
  near('a one in ten chance, eight hits, a 30 second fight', shareOverFight(0.1, 8, 1), shareInFight(0.1, 8));
  near('longer than the fight', shareOverFight(0.05, 60, 1), shareInFight(0.05, 60));
  const life = { name: 'Life Rune', rune: true, x: ['+30 to maximum Life'], e: [{ kind: 'flat', stat: 'life', value: 30 }], bonded: { x: ['+20 to maximum Life'], e: [{ kind: 'flat', stat: 'life', value: 20 }] } };
  const worn = { unique: { name: 'Test' }, base: {}, effects: life.e, augments: [life] };
  const lifeOf = changes => evaluateBuild(plainBuild(changes)).pools.life;
  const bare = lifeOf({});
  const taken = (...stats) => ({ effects: stats.map(stat => ({ kind: 'flag', stat })) });
  // The boss keeps its 50% resistance for the quarter of the fight it is out of your Presence.
  const coldHit = (...effects) => evaluateBuild(plainBuild({ weapon: { damage: { physical: 0, fire: 0, cold: 100, lightning: 0, chaos: 0 }, speed: 1, crit: 0, critBonus: 0 }, tree: { effects } })).damage.hitDps;
  near('"no Elemental Resistances" in your Presence', coldHit({ kind: 'flat', stat: 'elementalRemoved', value: 75 }), 100 * (1 - 0.25 * 0.5));
  near('and penetration only for the rest', coldHit({ kind: 'flat', stat: 'elementalRemoved', value: 75 }, { kind: 'penetration', stat: 'resistance', tags: ['cold'], value: 20 }), 100 * (1 - 0.25 * 0.3));
  // 5 points a support of a colour: three green ones ask for 15 Dexterity of a character with none.
  near('supports ask for their attribute', evaluateBuild(plainBuild({ supports: ['green', 'green', 'green', 'red'].map(colour => ({ name: colour, colour, e: [], text: [] })) })).attributes.missing, 20);
  // 7 uses of 75 charges in 30 seconds; a character of 1,000 life has 650 missing on Low Life, one of 2,000 has room for all 920.
  const flaskOf = (extraLife, ...effects) => evaluateBuild(plainBuild({ lifeFlask: { life: 920, seconds: 3, charges: 75, perUse: 10 },
    tree: { effects: [{ kind: 'flat', stat: 'life', value: extraLife - bare }, ...effects] } })).recovery.flask;
  near('the life flask gives back what is missing on Low Life', flaskOf(1000), 7 * 650 / 30);
  near('or all it holds', flaskOf(2000), 7 * 920 / 30);
  near('charges that come by themselves', flaskOf(2000, { kind: 'flat', stat: 'lifeFlaskCharges', value: 0.25 }), 8 * 920 / 30);
  // A flask's own modifiers: 3 seconds at 50% increased Recovery rate are 2, and 0.25 charges a second are 7.5 more in the fight.
  const flaskWith = flask => evaluateBuild(plainBuild({ lifeFlask: { life: 920, seconds: 3, charges: 75, perUse: 10, ...flask }, tree: { effects: [{ kind: 'flat', stat: 'life', value: 2000 - bare }] } })).recovery.flask;
  near('a flask that fills itself', flaskWith({ chargesPerSecond: 0.25 }), 8 * 920 / 30);
  near('no life from flasks', flaskOf(2000, { kind: 'flag', stat: 'noFlaskLife' }), 0);
  check('flask modifiers of both kinds, none with a price', ['life', 'mana'].every(flask => ['p', 's'].every(side => mechanics.flaskModifiers[flask].some(affix => affix.side === side)))
    && !JSON.stringify(mechanics.flaskModifiers).includes('Removes'));

  // Prices of uniques, each by hand.
  const wearing = (...effects) => evaluateBuild(plainBuild({ tree: { effects } }));
  const flag = stat => ({ kind: 'flag', stat });
  const flat = (stat, value, tags = []) => ({ kind: 'flat', stat, value, tags });
  near('"Deal no Elemental Damage"', coldHit(flag('noElemental')), 0);
  near('a resistance that is zero stays zero', wearing(flat('resistanceGone', 100, ['fire']), { kind: 'resistance', stat: 'resistance', tags: ['fire'], value: 200 }).resistances.fire.value, 0);
  near('no life regeneration', wearing(flag('noLifeRegen'), flat('lifeRegenFlat', 50)).recovery.regen, 0);
  near('no block', wearing(flag('noBlock'), flat('block', 50)).avoidance.block, 0);
  near('no evading', wearing(flag('noEvasion'), flat('evasion', 5000)).avoidance.evade, 0);
  near('no Spirit', wearing({ kind: 'more', stat: 'spirit', value: -100 }, flat('spirit', 100)).spirit, 0);
  near('Geofri\'s Sanctuary: energy shield is 250% of Strength', wearing(flat('shieldOfStrength', 250), flat('strength', 100), flat('energyShield', 900)).pools.energyShield, 250);
  near('no mana from Intelligence', wearing(flag('noInherentIntelligence'), flat('intelligence', 100)).pools.mana, wearing().pools.mana);
  near('armour turned to evasion', wearing(flag('armourToEvasion'), flat('armour', 300)).pools.evasion, wearing().pools.evasion + 300);
  // 260% Fire Resistance less the endgame's 60%: 200% increased armour, though only 75% of it protects.
  near('Skin of the Loyal goes by the whole resistance', wearing(flag('armourOfFire'), flat('armour', 100), { kind: 'resistance', stat: 'resistance', tags: ['fire'], value: 260 }).pools.armour, 300);
  near('Saffell\'s Frame: maximum block raises resistances', wearing(flag('blockMaximumToResistances'), flat('maxBlock', 5)).resistances.fire.maximum, 80);
  // One attack a second at 10 mana, half of it paid in life too; and 2% of 1,000 life a use.
  const costing = { name: 'Test', attack: true, tags: ['attack', 'melee'], types: ['Attack', 'Melee'], levels: { 20: { mult: 100, cost: 10 } } };
  near('part of the mana cost paid in life', evaluateBuild(plainBuild({ skill: costing, tree: { effects: [flat('manaCostAsLife', 50)] } })).recovery.spent, 5);
  near('a share of life for each use', evaluateBuild(plainBuild({ skill: costing, tree: { effects: [flat('costOfLife', 2), flat('life', 1000 - bare)] } })).recovery.spent, 20);
  near('energy shield lost each second', wearing(flat('energyShieldLost', 5), flat('energyShield', 400)).recovery.spent, 20);
  const spell = { name: 'Test', attack: false, castTime: 0.9, tags: ['spell', 'fire'], types: ['Spell'], levels: { 20: { fire: [10, 10] } } };
  near('a tenth of a second on every cast', evaluateBuild(plainBuild({ skill: spell, weapon: null, tree: { effects: [flat('castSeconds', 0.1)] } })).damage.uses, 1);
  const ringBonus = evaluateBuild(plainBuild({ gear: { ring: { base: {}, effects: [flat('life', 100)] }, ring2: { base: {}, effects: [flat('life', 100)] } }, tree: { effects: [flat('ringBonus', 25)] } }));
  near('Ingenuity: a quarter more from one ring', ringBonus.pools.life - bare, 225);
  // Yoke of Suffering: 17.5% for each of two ailments that never end add up to 35%, they don't multiply.
  near('damage taken adds up', wearing({ kind: 'increased', stat: 'enemyTakes', value: 17.5 }, { kind: 'increased', stat: 'enemyTakes', value: 17.5 }).damage.dps / wearing().damage.dps, 1.35);
  // Fire in place of lightning: The Three Dragons.
  const fireHit = { damage: { physical: 0, fire: 500, cold: 0, lightning: 0, chaos: 0 }, speed: 1, crit: 0, critBonus: 0 };
  const swapped = evaluateBuild(plainBuild({ weapon: fireHit, tree: { effects: [flag('swappedAilments')] } })).damage;
  check('The Three Dragons: fire shocks and doesn\'t ignite', swapped.shock.chance > 0 && swapped.igniteDps === 0);
  near('a rune gives its own line', lifeOf({ gear: { helmet: worn } }) - bare, 30);
  near('the Bonded line only with Wisdom of the Maji', lifeOf({ gear: { helmet: worn }, ascendancyTree: taken('bondedAugments') }) - bare, 50);
  near('tattooed runes count for nothing without Runic Meridians', lifeOf({ tattoos: [{ slot: 'helmet', augment: life }] }) - bare, 0);
  near('and as worn ones with it', lifeOf({ tattoos: [{ slot: 'helmet', augment: life }], ascendancyTree: taken('runeTattoos') }) - bare, 30);
}
if (gear) {
  const kind = 'str';
  const base = gear.bases.armour.body[kind];
  const iron = gear.augments['Body Armour'].find(augment => augment.name === 'Greater Iron Rune');
  const plain = withAugments({ slot: 'body', class: 'Body Armour', kind, base, affixes: [], level: 'endgame' }, [], gear);
  const socketed = withAugments(plain, [iron, iron], gear);
  near('two Greater Iron Runes add up on the armour itself', socketed.own.armour / plain.own.armour, 1 + 2 * iron.l[0].value / 100, 0.01);
  check('two sockets on body armour and two-handed weapons, one elsewhere, none on jewellery', gear.sockets['Body Armour'] === 2 && gear.sockets.Bow === 2 && gear.sockets.Wand === 1 && gear.sockets.Helmet === 1 && !gear.sockets.Ring);
  check('an augment that isn\'t read whole isn\'t there', !Object.values(gear.augments).flat().some(augment => augment.name === 'Legacy of Mjölner' || augment.name === 'Stone Rune'));
}

// ---------- whole plans ----------
const ELEMENTS = ['fire', 'cold', 'lightning'];
const PLANS = [
  { skill: 'Lightning Arrow', weaponClass: 'Bow', ascendancy: 'Deadeye' },
  { skill: 'Fireball', weaponClass: 'Wand', ascendancy: 'Infernalist' },
  { skill: 'Cyclone', weaponClass: 'Two Hand Sword', ascendancy: 'Master at Arms' },
  { skill: 'Fireball', weaponClass: 'Staff', ascendancy: 'Lich' },
  { skill: 'Poisonburst Arrow', weaponClass: 'Bow', ascendancy: 'Pathfinder' },
  { skill: 'Eviscerate', weaponClass: 'Two Hand Sword', ascendancy: 'Master at Arms' },
];

function plan(entry, options = {}) {
  const ascendancy = ascendanciesOf(index).find(candidate => candidate.name === entry.ascendancy);
  return fullPlan2(index, index.skills.get(entry.skill), entry.weaponClass, ascendancy, options);
}

// Every node after the first touches one taken before it, so the slider's every step is a tree that can be taken.
function isTakenInOrder(nodes, tree) {
  const taken = new Set([nodes[0]]);
  for (const id of nodes.slice(1)) {
    if (!tree.nodes.get(id).neighbours.some(other => taken.has(other))) {
      return false;
    }
    taken.add(id);
  }
  return true;
}

function familiesClash(supports) {
  const seen = new Set();
  for (const family of supports.flatMap(support => support.families)) {
    if (seen.has(family)) {
      return true;
    }
    seen.add(family);
  }
  return false;
}

for (const entry of PLANS) {
  part('plan of ' + entry.skill + ' as ' + entry.ascendancy, () => {
    const build = plan(entry);
    const name = entry.skill + ' ' + entry.ascendancy;
    const summary = summarizeBuild(build, index);
    check(name + ': deals damage', build.figures.damage.dps > 0 && Number.isFinite(build.figures.score));
    check(name + ': at most five supports, no two of a category', build.supports.length <= SUPPORT_SOCKETS && !familiesClash(build.supports));
    check(name + ': no support with a hidden price', build.supports.every(support => !support.hiddenCost));
    check(name + ': no unique with a hidden price, no unread keystone', Object.values(build.gear).every(item => !item?.unique?.hiddenCost)
      && summary.tree.notables.every(row => row.kind !== 'keystone' || row.unread.length === 0));
    check(name + ': no passive with a cost it can\'t count', build.tree.nodes.every(id => !index.treeData.nodes[id].c)
      && build.ascendancyTree.nodes.every(id => !index.treeData.ascendancies[build.ascendancy.id].nodes[id].c));
    check(name + ': the tree stays within its points', build.tree.nodes.length - 1 <= index.treeData.budget, build.tree.nodes.length - 1);
    check(name + ': the tree can be taken in its order', isTakenInOrder(build.tree.nodes, treeOfClass(index, build.classData.name)));
    check(name + ': the ascendancy too, within 8 points', build.ascendancyTree.nodes.length - 1 <= 8
      && isTakenInOrder(build.ascendancyTree.nodes, ascendancyTreeOf(index, build.ascendancy.id)));
    check(name + ': buffs fit the Spirit', build.buffs.reduce((sum, buff) => sum + spiritCost(buff, build.figures), 0) <= build.figures.spirit);
    check(name + ': the card is plain data', JSON.stringify(structuredClone(summary)) === JSON.stringify(summary));
    if (gear) {
      check(name + ': elemental resistances capped', ELEMENTS.every(type => build.figures.resistances[type].total >= build.figures.resistances[type].maximum));
      check(name + ': can wear what it wears', build.figures.attributes.missing < 1, build.figures.attributes.missing);
    }
  });
}
part('what options change', () => {
  const smith = plan({ skill: 'Cyclone', weaponClass: 'Two Hand Sword', ascendancy: 'Smith of Kitava' });
  const isNormal = smith.ascendancyTree.effects.some(effect => effect.stat === 'normalBody');
  check('a normal body armour is planned without modifiers', !gear || !isNormal || (!smith.gear.body.unique && smith.gear.body.affixes.length === 0));
  const first = plan(PLANS[0]);
  check('the same plan twice is the same', plan(PLANS[0]).figures.score === first.figures.score);
});
part('a piece left out', () => {
  const first = plan(PLANS[0]);
  const banned = first.supports[0].name;
  check('a piece left out stays out', !plan(PLANS[0], { banned: [banned] }).supports.some(support => support.name === banned));
});
part('the focus', () => {
  const tough = plan(PLANS[0], { focus: 0.25 }).figures;
  const deadly = plan(PLANS[0], { focus: 0.75 }).figures;
  check('the focus moves the plan', tough.survival > deadly.survival && deadly.damage.dps > tough.damage.dps);
});
await waitingPart('choices, sockets and export', async () => {
  const first = plan(PLANS[0]);
  check('every campaign choice is made once', first.quests.picks.length > 0
    && new Set(first.quests.picks.map(pick => pick.from)).size === first.quests.picks.length);
  const augments = Object.values(first.gear).filter(Boolean).flatMap(item => item.augments || []);
  const limited = augments.filter(augment => augment.limit).map(augment => (augment.limit === 'one' ? augment.name : augment.limit));
  check('sockets are filled, no further than they go', augments.length > 0
    && Object.values(first.gear).filter(Boolean).every(item => (item.augments || []).length <= (gear?.sockets[item.class] ?? 0)));
  check('a limited augment is worn once', new Set(limited).size === limited.length);
  check('no Perfect Rune without the best gear', !augments.some(augment => augment.from === 'best'));
  const xml = pathOfBuilding2Xml(first, index);
  await checkRoundTrip(first, xml);
  check('the export names the runes', augments.every(augment => xml.includes('Rune: ' + augment.name.replace(/'/g, '\'')) || xml.includes('Rune: ' + augment.name.replace(/'/g, '&apos;'))));
  check('the export holds nothing that isn\'t a value', !/undefined|NaN|\[object|\[\[/.test(xml));
  check('the export names a passive for every jewel', (xml.match(/<Socket nodeId="\d+"/g) || []).length === (first.tree.jewels || []).length);
});
part('a wanted unique', () => {
  const wanted = mechanics.uniques.find(unique => unique.slot === 'helmet').name;
  check('a wanted unique is worn', plan(PLANS[0], { wanted: [wanted] }).gear.helmet?.unique?.name === wanted);
});

// ---------- rules on passives ----------
part('rules on passives', () => {
  if (!gear) {
    return;
  }
  // "Elemental Damage also Contributes to Bleeding Magnitude" has no number, and pays only with a chance to bleed on the weapon and supports for it.
  const ritualist = ascendanciesOf(index).find(ascendancy => ascendancy.name === 'Ritualist');
  const build = fullPlan2(index, index.skills.get('Plasma Blast'), 'Crossbow', ritualist, { gearLevel: 'endgame' });
  const { damage: found } = evaluateBuild(build);
  check('a Ritualist\'s Plasma Blast is planned around bleeding', found.bleedDps > 3 * (found.igniteDps + found.hitDps), String(found.bleedDps));
  check('with the passive and the weapon modifier it needs', build.ascendancyTree.effects.some(effect => effect.stat === 'bleedByElemental')
    && build.gear.weapon.effects.some(effect => effect.stat === 'finalBoltBleeds'));
});

// ---------- jewels crafted with Potent Liquid Ferocity ----------
part('jewels', () => {
  if (!gear) {
    return;
  }
  const jewelOf = gearLevel => fullPlan2(index, index.skills.get('Plasma Blast'), 'Crossbow', ascendanciesOf(index).find(one => one.name === 'Ritualist'), { gearLevel }).jewel;
  const best = jewelOf('best');
  const plan = fullPlan2(index, index.skills.get('Plasma Blast'), 'Crossbow', ascendanciesOf(index).find(one => one.name === 'Ritualist'), { gearLevel: 'endgame' });
  // The tree holds what every socket's jewel gives: at least that much of each line.
  const worn = jewelsWorn(plan);
  const isSame = (one, other) => ['kind', 'stat', 'condition'].every(field => one[field] === other[field]) && String(one.tags || []) === String(other.tags || []);
  const ofJewels = worn.flatMap(jewel => jewel.item.effects);
  const jewelsGive = effect => ofJewels.filter(one => isSame(one, effect)).reduce((total, one) => total + one.value, 0);
  check('the tree counts the jewel in every socket', worn.length > 0 && worn.length === plan.tree.jewels.length && ofJewels.every(effect =>
    plan.tree.effects.some(one => isSame(one, effect) && one.value >= jewelsGive(effect) - 1e-6)));

  // Made-up Grand Spectrums, strong enough to be worn: three of them, each giving its line three times.
  const mostLife = plan.figures.pools.maximumLife;
  const asUnique = (name, e) => ({ name, base: 'Ruby', class: 'Jewel', slot: 'jewel', level: 1, e, text: ['test'] });
  const withJewels = (uniques, options = {}) => {
    const copy = { ...plan, gear: { ...plan.gear }, jewel: options.startsWith ?? plan.jewel };
    fillEachSocket(copy, { ...index, mechanics: { ...mechanics, uniques } }, { ...planOptions2({ gearLevel: 'endgame' }), ...options });
    return copy;
  };
  const spectrum = withJewels([asUnique('Grand Spectrum', [{ kind: 'increased', stat: 'life', value: 40, condition: 'perStack' }])]);
  const spectrums = jewelsWorn(spectrum).filter(jewel => jewel.item.unique);
  check('three Grand Spectrums, each for all three', spectrums.length === 3 && spectrums.every(jewel => jewel.item.effects[0].value === 120), spectrums.length);
  check('they raise life', evaluateBuild(spectrum).pools.maximumLife > 2 * mostLife);
  const prism = withJewels([asUnique('Prism of Belief', [{ kind: 'level', stat: 'gemLevel', value: 5 }])]);
  check('one Prism of Belief at most', jewelsWorn(prism).filter(jewel => jewel.item.unique).length === 1);
  const barred = withJewels([asUnique('Prism of Belief', [{ kind: 'level', stat: 'gemLevel', value: 5 }])], { banned: new Set(['Prism of Belief']) });
  check('none when the player says so', !jewelsWorn(barred).some(jewel => jewel.item.unique));
  // Against rares of two suffixes, magic jewels of two modifiers at 1.75 times their worth win.
  const { gearLevel } = planOptions2({ gearLevel: 'endgame' });
  const adorned = jewelsWorn(withJewels([asUnique('The Adorned', [])], { gearLevel: { ...gearLevel, prefixes: 0 }, startsWith: { ...plan.jewel, affixes: [], effects: [] } }));
  const magic = adorned.filter(jewel => !jewel.item.unique).map(jewel => jewel.item);
  check('The Adorned with magic jewels around it', adorned.length - magic.length === 1 && magic.every(item => item.affixes.filter(affix => affix.side === 'p').length <= 1
    && item.affixes.filter(affix => affix.side === 's').length <= 1), magic.map(item => item.affixes.length).join());
  const crafted = best.affixes.filter(affix => affix.isCrafted);
  check('one crafted modifier on a best jewel, among its four', crafted.length === 1 && best.affixes.length === 4, best.affixes.map(affix => affix.at.best.x).join('; '));
  const raised = best.affixes.filter(affix => !affix.isCrafted && affix.side !== crafted[0].side);
  const plainPool = Object.values(gear.pools.Jewel).flat();
  check('it raises the other side by half, and what the line says with it', raised.length === 2 && raised.every(affix => {
    const plain = plainPool.find(one => one.groups.join() === affix.groups.join() && one.at.best.e[0].stat === affix.at.best.e[0].stat);
    return affix.at.best.e[0].value === Math.trunc(plain.at.best.e[0].value * 1.5) && affix.at.best.x.includes(String(affix.at.best.e[0].value));
  }), raised.map(affix => affix.at.best.x).join('; '));
  check('not on lesser gear', !jewelOf('endgame').affixes.some(affix => affix.isCrafted));
});

// ---------- the search ----------
part('search', () => {
  const limits = { ...emptyLimits(), damage: 'cold', className: 'Monk' };
  const pairs = skillWeaponPairs(index, limits);
  check('a damage type leaves skills of it', pairs.length > 0 && pairs.every(pair => index.skills.get(pair.skill).tags.includes('cold')));
  check('a class leaves its ascendancies', allowedAscendancies(index, limits).every(ascendancy => ascendancy.className === 'Monk'));
  const everything = skillWeaponPairs(index, emptyLimits());
  check('skills that can\'t be repeated are left out unless named', everything.every(pair => !index.skills.get(pair.skill).situational)
    && skillWeaponPairs(index, { ...emptyLimits(), skill: 'Hammer of the Gods' }).length > 0);
  const scores = pairs.slice(0, 6).flatMap(pair => quickScores(index, pair, limits, {}));
  const chosen = chooseForFullPlans2(scores, limits);
  check('the best quick plans are chosen, best first', chosen.length > 0 && chosen.length <= FULL_PLANS2 && chosen[0].score === Math.max(...scores.map(entry => entry.score)));
  const card = plannedCard(index, chosen[0], limits, {});
  check('a finished card keeps its damage type or is dropped', card === null || card.figures.damage.byType.cold > 0);
});

if (onlyPart === null) {
  await runParts();
  if (!gear) {
    console.log('skipped the gear checks: no public/data/craft/gear-poe2.json (npm run builds2:build)');
  }
  console.log(failures === 0 ? '\nAll PoE 2 build tests passed.' : '\n' + failures + ' failed.');
}
process.exitCode = failures === 0 ? 0 : 1;

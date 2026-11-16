// A quick look at how the generator scores proxies (totems, mines, traps, clones): fixed builds without a tree or solved
// gear (the fixed figures stand in), each scored with and without one proxy piece, and the ratio of their offence
// next to the figure the game's own numbers give (poewiki's Mine, Trap, Totem and Mirage Archer Support pages, read
// 2026-12-01). It plans nothing, so it runs in seconds: a check after each step of a proxy change.
//
//   node scripts/proxy_probe.mjs
//
// "game" is our arithmetic from the wiki's numbers at gem level 20, for a boss standing still; a dash means the
// game's figure depends on things the probe doesn't fix (how many mines a sequence holds).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUILDS = path.join(ROOT, 'public', 'data', 'builds');
const engine = await import(pathToFileURL(path.join(ROOT, 'public', 'buildgen.js')).href);

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

// A line written for the probe, as the vocabulary would read it.
function testLine(name, effects) {
  return { name, effects };
}

const CAST_SPEED_LINE = testLine('Test cast speed', [{ kind: 'increased', stat: 'castSpeed', tags: ['spell'], value: 30 }]);
const ATTACK_SPEED_LINE = testLine('Test attack speed', [{ kind: 'increased', stat: 'attackSpeed', tags: ['attack'], value: 30 }]);

// Each case: a build, and what is added to it for the second score. "game" is the expected ratio, or null.
const CASES = [
  // Totems: one totem by default; Multiple Totems gives +2 to the limit and 21% less damage (gem level 20).
  { label: 'Shockwave Totem + Multiple Totems', skill: 'Shockwave Totem', ascendancy: 'Hierophant',
    supports: [], addSupports: ['Multiple Totems Support'], game: 3 * 0.79 },
  { label: 'Fireball Spell Totem + Multiple Totems', skill: 'Fireball', ascendancy: 'Hierophant',
    supports: ['Spell Totem Support'], addSupports: ['Multiple Totems Support'], game: 3 * 0.79 },
  // Pursuit of Faith: +1 totem. With Multiple Totems that is 4 totems against 3.
  { label: 'Shockwave Multiple Totems + Pursuit of Faith', skill: 'Shockwave Totem', ascendancy: 'Hierophant',
    supports: ['Multiple Totems Support'], addNotables: ['Pursuit of Faith'], game: 4 / 3 },
  // A ballista has +3 (Artillery's gem data) over the 1: 4 totems; Pursuit of Faith makes 5.
  { label: 'Artillery Ballista + Pursuit of Faith', skill: 'Artillery Ballista', ascendancy: 'Hierophant',
    supports: [], addNotables: ['Pursuit of Faith'], game: 5 / 4 },
  // Speed lines: the fixed gear figures already hold some increased speed, so 30% more of it is less than 1.3 times.
  // Self-cast Fireball is the reference: totems and Mirage Archers use the character's speed, so they gain the same.
  { label: 'Fireball self-cast + 30% cast speed (reference)', skill: 'Fireball', ascendancy: 'Hierophant',
    supports: [], addLines: [CAST_SPEED_LINE], game: null },
  { label: 'Shockwave Totem + 30% cast speed', skill: 'Shockwave Totem', ascendancy: 'Hierophant',
    supports: [], addLines: [CAST_SPEED_LINE], game: null },
  // Mines: a 0.3 s throw, 10% more throw time per additional mine; Minefield: 4 more mines, 46% less throwing
  // speed. Each mine deals the skill's damage: 5 * 0.54 / 1.4.
  { label: 'Pyroclast Mine + Minefield', skill: 'Pyroclast Mine', ascendancy: 'Saboteur',
    supports: [], addSupports: ['Minefield Support'], game: 5 * 0.54 / 1.4 },
  // Throwing a mine isn't casting: cast speed doesn't change how fast mines are thrown.
  { label: 'Pyroclast Mine + 30% cast speed', skill: 'Pyroclast Mine', ascendancy: 'Saboteur',
    supports: [], addLines: [CAST_SPEED_LINE], game: 1 },
  { label: 'Icicle Mine + 30% cast speed', skill: 'Icicle Mine', ascendancy: 'Saboteur',
    supports: [], addLines: [CAST_SPEED_LINE], game: 1 },
  // Fireball thrown by mines against Fireball cast: (0.75 s cast / 0.3 s throw) * 55% less, before the per-mine
  // lines; the model's per-use damage of a slow skill decides the rest.
  { label: 'Fireball self-cast -> High-Impact Mine', skill: 'Fireball', ascendancy: 'Saboteur',
    supports: [], addSupports: ['High-Impact Mine Support'], game: null },
  // Traps: a 0.6 s throw that only trap throwing speed changes. Multiple Traps: 2 more traps, 52% less damage;
  // Cluster Traps: 2 more, 55% less.
  { label: 'Ice Trap + Multiple Traps', skill: 'Ice Trap', ascendancy: 'Saboteur',
    supports: [], addSupports: ['Multiple Traps Support'], game: 3 * 0.48 },
  { label: 'Ice Trap + Cluster Traps', skill: 'Ice Trap', ascendancy: 'Saboteur',
    supports: [], addSupports: ['Cluster Traps Support'], game: 3 * 0.45 },
  { label: 'Ice Trap + 30% cast speed', skill: 'Ice Trap', ascendancy: 'Saboteur',
    supports: [], addLines: [CAST_SPEED_LINE], game: 1 },
  // Seismic Trap: an 8 s cooldown, one use per trap. Its traps a second are its cooldown's, so Multiple Traps leaves
  // only its less damage, and Advanced Traps' 107% cooldown recovery throws 2.07 times as many (its 34% throwing
  // speed adds nothing past the cooldown).
  { label: 'Seismic Trap + Multiple Traps', skill: 'Seismic Trap', ascendancy: 'Saboteur',
    supports: [], addSupports: ['Multiple Traps Support'], game: 0.48 },
  { label: 'Seismic Trap + Advanced Traps', skill: 'Seismic Trap', ascendancy: 'Saboteur',
    supports: [], addSupports: ['Advanced Traps Support'], game: 2.07 },
  { label: 'Fireball self-cast -> Trap Support', skill: 'Fireball', ascendancy: 'Saboteur',
    supports: [], addSupports: ['Trap Support'], game: null },
  // Mirage Archer: one archer, 31% less damage and 60% less attack speed: 1 + 0.69 * 0.4.
  { label: 'Tornado Shot + Mirage Archer', skill: 'Tornado Shot', ascendancy: 'Deadeye',
    supports: [], addSupports: ['Mirage Archer Support'], game: 1 + 0.69 * 0.4 },
  // Occupying Force: +2 Mirage Archers, which can't be summoned near each other (a boss fight keeps fewer up).
  { label: 'Tornado Shot Mirage Archer + Occupying Force', skill: 'Tornado Shot', ascendancy: 'Deadeye',
    supports: ['Mirage Archer Support'], addNotables: ['Occupying Force'], game: null },
  { label: 'Tornado Shot Mirage Archer + 30% attack speed', skill: 'Tornado Shot', ascendancy: 'Deadeye',
    supports: ['Mirage Archer Support'], addLines: [ATTACK_SPEED_LINE], game: null },
];

function storedBuild(skillName, ascendancyName, supports, notables, index) {
  const skill = index.skills.find(candidate => candidate.name === skillName);
  if (!skill) {
    return null;
  }
  const weapon = engine.weaponChoicesOf(skill)[0] || 'none';
  return { skill: skillName, ascendancy: ascendancyName, weapon, supports, notables, keystones: [], uniques: [] };
}

function offenceOf(stored, extraLines, index) {
  const build = engine.rebuildFromNames(stored, index);
  if (!build) {
    return null;
  }
  for (const line of extraLines) {
    build.notables.push(line);
  }
  return engine.evaluateBuild(build).offence;
}

function formatRatio(value) {
  if (value === null || value === undefined) {
    return '   -  ';
  }
  return value.toFixed(3).padStart(6);
}

function runCase(probeCase, index) {
  const before = storedBuild(probeCase.skill, probeCase.ascendancy, probeCase.supports, [], index);
  const after = storedBuild(probeCase.skill, probeCase.ascendancy, [...probeCase.supports, ...(probeCase.addSupports || [])],
    probeCase.addNotables || [], index);
  if (!before || !after) {
    return { label: probeCase.label, missing: true };
  }
  const offenceBefore = offenceOf(before, [], index);
  const offenceAfter = offenceOf(after, probeCase.addLines || [], index);
  if (offenceBefore === null || offenceAfter === null) {
    return { label: probeCase.label, missing: true };
  }
  return { label: probeCase.label, offenceBefore, offenceAfter, ratio: offenceAfter / offenceBefore, game: probeCase.game };
}

function main() {
  const mechanics = readJson(path.join(BUILDS, 'mechanics-poe1.json'));
  const index = engine.prepareMechanics(mechanics);
  console.log('ratio  game   offence before -> after   case');
  for (const probeCase of CASES) {
    const result = runCase(probeCase, index);
    if (result.missing) {
      console.log(`  (a piece of "${result.label}" isn't in the data)`);
      continue;
    }
    const offences = `${result.offenceBefore.toFixed(2).padStart(8)} -> ${result.offenceAfter.toFixed(2).padEnd(8)}`;
    console.log(`${formatRatio(result.ratio)} ${formatRatio(result.game)}  ${offences}  ${result.label}`);
  }
}

main();

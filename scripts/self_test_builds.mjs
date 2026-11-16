#!/usr/bin/env node
// The self test: random builds made of our pieces, exported to Path of Building, calculated by PoB itself, and our
// figures set beside PoB's.
//
//   node scripts/self_test_builds.mjs [--count 12] [--seed 1] [--match 0.75] [--no-pob]
//   npm run test:selftest -- [options]
//
// 1. Each build is drawn at random with a seeded generator (the same seed gives the same builds): a main skill, an
//    ascendancy and a weapon it can use, then supports that fit it, ascendancy notables, uniques, auras and heralds,
//    and flasks. Each piece is drawn from those of the skill's archetype (its effects name one of the skill's tags or
//    damage types: attack, spell, minion, fire, ...) with the chance --match, else from all of them, so the builds are
//    mostly coherent and sometimes odd. The generator's own planner (rebuildFromNames, finalizeTree) then grows the
//    tree, its jewels and cluster jewels, and solves the rare gear.
// 2. The build is exported as Path of Building's XML (public/pobexport.js, the "Open in Path of Building" code) into
//    .cache/pob/selftest/ours/, and our engine's own figures are kept (evaluateBuild).
// 3. Path of Building, run without its window (scripts/pob_headless.py), loads each file, calculates it and saves it
//    again with its figures into .cache/pob/selftest/pob/.
// 4. scripts/compare_pob_codes.mjs reads those files back through the Path of Building view's reader
//    (public/pobdps.js) and sets our figures beside PoB's, as for pasted codes; its report goes to
//    .cache/pob/selftest/report.json.
// 5. Our export read back must give the engine's own figures (the round trip): a difference there is our reader or
//    our export, not a difference with PoB. It is listed per build.
//
// Sorting a difference with PoB is as for pasted codes (docs/build-maker.md, "Checking a pasted build against Path of
// Building"): a piece left out, a gap to fix, or a place we model the game differently on purpose. PoB stays a
// consultant: nothing from it enters our data or scores. With --no-pob (or without a Path of Building to run) only
// the round trip is checked.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const buildsDirectory = path.join(root, 'public', 'data', 'builds');
const gearFile = path.join(root, 'public', 'data', 'craft', 'gear-poe1.json');
const workDirectory = path.join(root, '.cache', 'pob', 'selftest');
const oursDirectory = path.join(workDirectory, 'ours');
const pobDirectory = path.join(workDirectory, 'pob');
const reportFile = path.join(workDirectory, 'report.json');

const DEFAULT_COUNT = 12;
const DEFAULT_SEED = 1;
const DEFAULT_MATCH = 0.75;
// Tries to draw a build that our planner can put together, per build asked for.
const ATTEMPTS_PER_BUILD = 8;
// How many of each piece a build draws.
const SUPPORT_COUNT = 5;
const NOTABLE_COUNT = { least: 2, most: 4 };
const UNIQUE_COUNT = { least: 1, most: 4 };
const BUFF_COUNT = { least: 0, most: 2 };
const FLASK_COUNT = { least: 2, most: 4 };
// The round trip: our export read back must give the engine's figures within this share.
const ROUND_TRIP_TOLERANCE = 0.05;
// Slots a unique can take, and how many of each a character wears.
const SLOT_LIMITS = { helmet: 1, body: 1, gloves: 1, boots: 1, amulet: 1, ring: 2, belt: 1, flask: 0, jewel: 0 };

// ---------- the options ----------
function optionsOf(argv) {
  const options = { count: DEFAULT_COUNT, seed: DEFAULT_SEED, match: DEFAULT_MATCH, pob: true };
  for (let position = 0; position < argv.length; position += 1) {
    const argument = argv[position];
    if (argument === '--count') {
      options.count = Number(argv[position + 1]);
      position += 1;
    } else if (argument === '--seed') {
      options.seed = Number(argv[position + 1]);
      position += 1;
    } else if (argument === '--match') {
      options.match = Number(argv[position + 1]);
      position += 1;
    } else if (argument === '--no-pob') {
      options.pob = false;
    } else {
      throw new Error('unknown option ' + argument);
    }
  }
  return options;
}

// ---------- the random draws ----------
// A small seeded generator (mulberry32), so a seed always gives the same builds.
function randomGenerator(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x6D2B79F5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function pickOne(random, list) {
  if (list.length === 0) {
    return null;
  }
  return list[Math.floor(random() * list.length)];
}

function countBetween(random, range) {
  return range.least + Math.floor(random() * (range.most - range.least + 1));
}

// One piece: from the archetype's pieces with the chance matchShare (when there are any), else from all of them.
function pickWeighted(random, pieces, isArchetype, matchShare) {
  const matching = pieces.filter(isArchetype);
  if (matching.length > 0 && random() < matchShare) {
    return pickOne(random, matching);
  }
  return pickOne(random, pieces);
}

// The skill's archetype: its tags and damage types ("attack", "melee", "fire", "minion", ...).
function archetypeOf(skill) {
  return new Set([...(skill.tags || []), ...(skill.damageTypes || [])]);
}

// A piece is of the archetype when one of its effects names one of the archetype's tags.
function effectsMatch(effects, archetype) {
  for (const effect of effects || []) {
    for (const tag of effect.tags || []) {
      if (archetype.has(tag)) {
        return true;
      }
    }
  }
  return false;
}

// ---------- one random build ----------
function drawNames(random, index, generator, gearModule, matchShare) {
  const skill = pickOne(random, index.skills.filter(entry => entry.main));
  const ascendancy = pickOne(random, index.ascendancies);
  const weapon = pickOne(random, generator.weaponChoicesOf(skill));
  if (!skill || !ascendancy || !weapon) {
    return null;
  }
  const archetype = archetypeOf(skill);
  return {
    skill: skill.name,
    ascendancy: ascendancy.name,
    weapon,
    supports: drawSupports(random, index, generator, skill, archetype, matchShare),
    notables: drawDistinct(random, ascendancy.notables, countBetween(random, NOTABLE_COUNT),
      notable => effectsMatch(notable.effects, archetype), matchShare).map(notable => notable.name),
    keystones: [],
    uniques: drawUniques(random, index, weapon, gearModule, archetype, matchShare),
    buffs: drawDistinct(random, index.buffs.filter(buff => buff.kind === 'aura' || buff.kind === 'herald'),
      countBetween(random, BUFF_COUNT), buff => effectsMatch(buff.effects, archetype), matchShare).map(buff => buff.name),
    flasks: drawDistinct(random, index.flasks, countBetween(random, FLASK_COUNT),
      flask => effectsMatch(flask.effects, archetype), matchShare).map(flask => flask.name),
  };
}

function drawDistinct(random, pieces, count, isArchetype, matchShare) {
  const chosen = [];
  let left = [...pieces];
  while (chosen.length < count && left.length > 0) {
    const piece = pickWeighted(random, left, isArchetype, matchShare);
    chosen.push(piece);
    left = left.filter(entry => entry !== piece);
  }
  return chosen;
}

// Supports that fit the skill as the supports already drawn change its types (supportFits, as the generator checks).
function drawSupports(random, index, generator, skill, archetype, matchShare) {
  const chosen = [];
  const minionTypes = new Set(skill.minionTypes || []);
  while (chosen.length < SUPPORT_COUNT) {
    const types = generator.typesWithSupports(skill, chosen);
    const fitting = index.supports.filter(support => !chosen.includes(support) && !support.awakened
      && generator.supportFits(support, types, minionTypes, true));
    if (fitting.length === 0) {
      break;
    }
    chosen.push(pickWeighted(random, fitting, support => effectsMatch(support.effects, archetype), matchShare));
  }
  return chosen.map(support => support.name);
}

// Uniques for the armour and jewellery slots, as many of a slot as a character wears; a weapon unique only of the
// weapon kind drawn, held the same way (it takes the main hand): Kitava's Feast, a two-handed axe, was drawn for a
// one-handed axe build (2026-12-11).
function drawUniques(random, index, weapon, gearModule, archetype, matchShare) {
  const used = {};
  const chosen = [];
  const count = countBetween(random, UNIQUE_COUNT);
  const fits = unique => {
    if (unique.slot === 'weapon') {
      return unique.weapon === gearModule.weaponFamilyOf(weapon)
        && Boolean(unique.twoHanded) === gearModule.isTwoHandedWeapon(weapon) && !(used.weapon > 0);
    }
    const limit = SLOT_LIMITS[unique.slot];
    return limit !== undefined && (used[unique.slot] || 0) < limit;
  };
  for (let tries = 0; chosen.length < count && tries < count * 4; tries += 1) {
    const candidates = index.uniques.filter(unique => fits(unique) && !chosen.includes(unique));
    const unique = pickWeighted(random, candidates, entry => effectsMatch(entry.effects, archetype), matchShare);
    if (!unique) {
      break;
    }
    chosen.push(unique);
    used[unique.slot] = (used[unique.slot] || 0) + 1;
  }
  return chosen.map(unique => unique.name);
}

// ---------- our figures ----------
// The engine's own figures and those of our export read back by the PoB view's reader (the round trip).
const ROUND_TRIP_FIGURES = [
  { label: 'DPS', of: evaluation => evaluation && evaluation.damage && evaluation.damage.totalDps },
  { label: 'Life', of: evaluation => evaluation && evaluation.sheet && evaluation.sheet.life },
  { label: 'Energy shield', of: evaluation => evaluation && evaluation.sheet && evaluation.sheet.energyShield },
  { label: 'Armour', of: evaluation => evaluation && evaluation.sheet && evaluation.sheet.armour },
  { label: 'Evasion', of: evaluation => evaluation && evaluation.sheet && evaluation.sheet.evasion },
];

function roundTripDifferences(engineEvaluation, readBack) {
  const differences = [];
  for (const figure of ROUND_TRIP_FIGURES) {
    const engine = figure.of(engineEvaluation);
    const read = figure.of(readBack.evaluation);
    if (typeof engine !== 'number' || typeof read !== 'number') {
      continue;
    }
    const scale = Math.max(Math.abs(engine), Math.abs(read), 1);
    if (Math.abs(engine - read) / scale > ROUND_TRIP_TOLERANCE) {
      differences.push(figure.label + ' ' + Math.round(engine) + ' engine, ' + Math.round(read) + ' read back');
    }
  }
  return differences;
}

// ---------- the steps ----------
async function loadModules() {
  const load = file => import(pathToFileURL(path.join(root, 'public', file)).href);
  return { generator: await load('buildgen.js'), gear: await load('buildgear.js'), exporter: await load('pobexport.js'),
    importer: await load('pobimport.js'), pobdps: await load('pobdps.js') };
}

function loadIndex(generator) {
  const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!fs.existsSync(gearFile)) {
    console.log('(no gear data: the builds wear no rare items; npm run craft:build and scripts/build_gear_mods.py make it)');
  }
  const gear = fs.existsSync(gearFile) ? readJson(gearFile) : null;
  return generator.prepareMechanics(readJson(path.join(buildsDirectory, 'mechanics-poe1.json')),
    readJson(path.join(buildsDirectory, 'tree-poe1.json')), gear);
}

function freshDirectory(directory) {
  fs.rmSync(directory, { recursive: true, force: true });
  fs.mkdirSync(directory, { recursive: true });
}

// Draws, plans and exports the builds; returns what each one was made of and its round trip.
function makeBuilds(options, modules, index) {
  const random = randomGenerator(options.seed);
  const made = [];
  for (let number = 1; number <= options.count; number += 1) {
    let entry = null;
    for (let attempt = 0; attempt < ATTEMPTS_PER_BUILD && entry === null; attempt += 1) {
      entry = makeOneBuild(random, number, options, modules, index);
    }
    if (entry === null) {
      console.log('build ' + number + ': no build could be put together in ' + ATTEMPTS_PER_BUILD + ' draws');
      continue;
    }
    made.push(entry);
    console.log('build ' + number + ': ' + entry.names.ascendancy + ', ' + entry.names.skill + ' (' + entry.names.weapon + '); '
      + entry.names.supports.join(', ') + '; uniques ' + (entry.names.uniques.join(', ') || 'none'));
  }
  return made;
}

function makeOneBuild(random, number, options, modules, index) {
  const names = drawNames(random, index, modules.generator, modules.gear, options.match);
  if (names === null) {
    return null;
  }
  let build = null;
  try {
    build = modules.generator.rebuildFromNames(names, index, { keepGear: false });
  } catch (error) {
    return null;
  }
  if (!build) {
    return null;
  }
  // Rare gear for the empty slots, solved for this build as the generator solves it (finalizeTree only solves gear
  // again for a build that has some).
  if (index.gear) {
    build = modules.gear.solveGear({ ...build, gear: undefined }, index.gear, modules.generator.gearEngineFor(),
      modules.gear.DEFAULT_GEAR_LEVEL);
  }
  const evaluation = modules.generator.evaluateBuild(build);
  const { xml, leftOut } = modules.exporter.pathOfBuildingXml(build, index);
  const file = path.join(oursDirectory, 'build-' + String(number).padStart(3, '0') + '.xml');
  fs.writeFileSync(file, xml);
  const readBack = modules.pobdps.ourCalculationOf(modules.importer.readPathOfBuildingXml(xml), index);
  // The round trip checks the pieces: PoB's Configuration holds conditions as ticked or not, while the engine weighs
  // them by how often they hold (a rare or unique enemy half the time), so the read-back build is evaluated with the
  // engine's own weights, as the build it was exported from.
  const readEvaluation = readBack.build ? modules.generator.evaluateBuild({ ...readBack.build, situation: undefined }) : null;
  return { number, file, names, exportLeftOut: leftOut,
    roundTrip: roundTripDifferences(evaluation, { evaluation: readEvaluation }), readLeftOut: readBack.leftOut };
}

function runPathOfBuilding() {
  const runner = path.join(root, 'scripts', 'run_python.mjs');
  const result = spawnSync(process.execPath, [runner, path.join('scripts', 'pob_headless.py'), oursDirectory, pobDirectory],
    { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const lastLine = String(result.stdout || '').trim().split(/\r?\n/).pop();
  if (result.status !== 0) {
    console.log('Path of Building could not be run: ' + (lastLine || result.stderr));
    return false;
  }
  console.log(lastLine);
  for (const name of fs.readdirSync(pobDirectory).filter(entry => entry.endsWith('.error.log'))) {
    const message = fs.readFileSync(path.join(pobDirectory, name), 'utf8').replace(/\^\d/g, '').split('\n').filter(Boolean);
    console.log('  ' + name.replace('.error.log', '') + ': PoB failed: ' + message.slice(0, 3).join(' | '));
  }
  return true;
}

function compareWithPathOfBuilding() {
  const comparer = path.join(root, 'scripts', 'compare_pob_codes.mjs');
  const result = spawnSync(process.execPath, [comparer, pobDirectory, '--report', reportFile],
    { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: 'inherit' });
  return result.status === 0;
}

function printRoundTrip(made) {
  console.log('');
  console.log('Round trip (our export read back against the engine, within ' + ROUND_TRIP_TOLERANCE * 100 + '%):');
  let clean = 0;
  for (const entry of made) {
    const notes = [...entry.roundTrip];
    if (entry.exportLeftOut.length > 0) {
      notes.push('the export left out: ' + entry.exportLeftOut.join('; '));
    }
    if (notes.length === 0) {
      clean += 1;
      continue;
    }
    console.log('  build ' + entry.number + ' (' + entry.names.skill + '): ' + notes.join('; '));
  }
  console.log('  ' + clean + ' of ' + made.length + ' builds read back as the engine has them');
}

// ---------- main ----------
async function main() {
  const options = optionsOf(process.argv.slice(2));
  const modules = await loadModules();
  const index = loadIndex(modules.generator);
  freshDirectory(oursDirectory);
  freshDirectory(pobDirectory);
  const made = makeBuilds(options, modules, index);
  fs.writeFileSync(path.join(workDirectory, 'builds.json'), JSON.stringify(made, null, 2));
  printRoundTrip(made);
  if (!options.pob || made.length === 0) {
    return;
  }
  console.log('');
  if (runPathOfBuilding()) {
    compareWithPathOfBuilding();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

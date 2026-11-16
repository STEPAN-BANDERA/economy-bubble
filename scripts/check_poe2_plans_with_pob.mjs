#!/usr/bin/env node
// Plans PoE 2 builds with our engine, has Path of Building (PoE 2) calculate the same builds, and compares the figures.
//
//   node scripts/check_poe2_plans_with_pob.mjs [skill ...] [--stages]
//   npm run check:pob2 -- Bonestorm Sunder "Plasma Blast/Ritualist"
// Without an ascendancy after the slash, the best one of the quick pass is taken.
//
// Path of Building is a consultant, as in PoE 1 (docs/build-maker.md): nothing it works out enters our data or scores. A
// difference is a question to sort: left out, gap, or on purpose (docs/build-maker-poe2.md, "Compared with Path of
// Building"). Needs PoB for PoE 2 (scripts/pob_headless.py says where it is looked for) and the gear data.
// The report goes to .cache/pob2/report.json; the builds and PoB's own breakdowns stay in .cache/pob2/ too.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import os from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { TOLERANCE, compare, printRows } from './poe2_pob_figures.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORK = path.join(ROOT, '.cache', 'pob2');
const INPUT = path.join(WORK, 'plans');
const OUTPUT = path.join(WORK, 'calculated');
const load = name => import(pathToFileURL(path.join(ROOT, 'public', name)).href);
const { prepareMechanics2, fullPlan2, weaponChoices2, ascendanciesOf, scoreWithAscendancy, quickPlan2 } = await load('build2gen.js');
const { pathOfBuilding2Xml } = await load('pob2export.js');

// One skill for each way of dealing damage, so a run touches most of the engine.
const DEFAULT_SKILLS = ['Bonestorm', 'Sunder', 'Lightning Arrow', 'Fireball', 'Ice Strike', 'Earthquake', 'Essence Drain', 'Spark', 'Boneshatter', 'Flameblast'];
const PLAN_OPTIONS = { gearLevel: 'best', focus: 0.5 };

function readJson(...parts) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', ...parts), 'utf8'));
}

function bestPlan(index, wantedPlan) {
  const [skillName, ascendancyName] = wantedPlan.split('/');
  const skill = index.skills.get(skillName);
  if (!skill) {
    throw new Error('no such main skill: ' + skillName);
  }
  let best = null;
  for (const weaponClass of weaponChoices2(skill)) {
    for (const ascendancy of ascendanciesOf(index)) {
      if (ascendancyName && ascendancy.name !== ascendancyName) {
        continue;
      }
      const quick = quickPlan2(index, skill, weaponClass, ascendancy, PLAN_OPTIONS);
      const score = scoreWithAscendancy(index, quick, ascendancy, PLAN_OPTIONS);
      if (best === null || score > best.score) {
        best = { score, weaponClass, ascendancy };
      }
    }
  }
  if (best === null) {
    throw new Error('no such ascendancy: ' + ascendancyName);
  }
  return fullPlan2(index, skill, best.weaponClass, best.ascendancy, PLAN_OPTIONS);
}

function fileNameOf(skillName) {
  return skillName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
}

function runPathOfBuilding() {
  const output = execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'run_python.mjs'), path.join(ROOT, 'scripts', 'pob_headless.py'), INPUT, OUTPUT, 'poe2'],
    { encoding: 'utf8' });
  console.log(output.match(/Path of Building calculated \d+ builds/)?.[0] ?? output.slice(-2000)); // the rest is PoB's own start-up log
}

// The items PoB didn't take over (a base it doesn't know): without one the figures can't be compared.
function droppedItems(planFile, calculatedFile) {
  const kept = itemNames(fs.readFileSync(calculatedFile, 'utf8'));
  return [...itemNames(fs.readFileSync(planFile, 'utf8'))].filter(name => !kept.has(name));
}

function itemNames(xml) {
  const names = new Set();
  for (const [, text] of xml.matchAll(/<Item [^>]*>([^<]*)/g)) {
    const [rarity, ...lines] = text.trim().split(/\r?\n/);
    names.add(rarity.includes('NORMAL') ? lines[0] : lines[0] + ', ' + lines[1]);
  }
  return names;
}

function emptyFolder(folder) {
  fs.rmSync(folder, { recursive: true, force: true });
  fs.mkdirSync(folder, { recursive: true });
}

// Planning takes a minute or more a build, so each has a thread; at most a quarter of the processors, to leave room for other work.
const MOST_THREADS = Math.max(1, Math.floor(os.availableParallelism() / 4));

function loadIndex() {
  return prepareMechanics2(readJson('builds', 'mechanics-poe2.json'), readJson('builds', 'tree-poe2.json'), readJson('craft', 'gear-poe2.json'));
}

// One plan in a thread of its own: {skillName, title, figures, file}, with the build for PoB written to its file.
function planInThread(skillName) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { skillName } });
    worker.once('message', resolve);
    worker.once('error', reject);
  });
}

function planHere(skillName) {
  const index = loadIndex();
  const build = bestPlan(index, skillName);
  const file = fileNameOf(skillName) + '.xml';
  fs.writeFileSync(path.join(INPUT, file), pathOfBuilding2Xml(build, index), 'utf8');
  return { title: skillName + ' ' + build.ascendancy.name + ' (' + build.weaponClass + ')', figures: build.figures, file };
}

async function planAll(skillNames) {
  const plans = new Array(skillNames.length);
  let next = 0;
  const takeTurns = async () => {
    while (next < skillNames.length) {
      const place = next;
      next += 1;
      plans[place] = await planInThread(skillNames[place]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(MOST_THREADS, skillNames.length) }, takeTurns));
  return plans;
}

async function main() {
  const wanted = process.argv.slice(2).filter(argument => !argument.startsWith('--'));
  const showsAll = process.argv.includes('--stages');
  emptyFolder(INPUT);
  emptyFolder(OUTPUT);
  const plans = await planAll(wanted.length > 0 ? wanted : DEFAULT_SKILLS);
  runPathOfBuilding();

  const report = [];
  for (const { title, figures, file } of plans) {
    const outputFile = path.join(OUTPUT, file + '.output.json');
    if (!fs.existsSync(outputFile)) {
      const errorFile = path.join(OUTPUT, file + '.error.log');
      console.log('\n' + title + ': not calculated. ' + (fs.existsSync(errorFile) ? fs.readFileSync(errorFile, 'utf8').trim() : ''));
      continue;
    }
    const dropped = droppedItems(path.join(INPUT, file), path.join(OUTPUT, file));
    if (dropped.length > 0) {
      console.log('\n' + title + ': PoB dropped ' + dropped.join(', '));
    }
    const rows = compare(figures, JSON.parse(fs.readFileSync(outputFile, 'utf8')));
    report.push({ title, rows });
    console.log('\n' + title + ': ' + rows.filter(row => row.isNear).length + ' of ' + rows.length + ' within ' + 100 * TOLERANCE + '%');
    printRows(rows, showsAll);
  }
  fs.writeFileSync(path.join(WORK, 'report.json'), JSON.stringify(report, null, 1), 'utf8');
}

if (isMainThread) {
  await main();
} else {
  parentPort.postMessage(planHere(workerData.skillName));
}

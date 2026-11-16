#!/usr/bin/env node
// Compares our engine's figures for pasted Path of Building builds with the figures PoB saved in them.
//
//   node scripts/compare_pob_codes.mjs [file or folder ...] [--tolerance 0.1] [--json] [--report file]
//   npm run check:pob-codes -- [file or folder ...]
//
// With no path it reads pob-code.txt in the repository root (gitignored: a pasted code
// carries the ids of the player's items; scripts/pob_export_regression.mjs keeps cleaned copies). A file holds one or more codes, one per line (blank lines between them are fine), or one build's XML; a
// folder is read file by file (.txt and .xml). Each build goes through the same reader and calculation as the Build
// maker's "Path of Building" view (public/pobimport.js, ourCalculationOf in public/pobdps.js), with the mechanics, the
// tree and, when it's built, the Crafting tab's gear data (public/data/craft/gear-poe1.json).
//
// Path of Building is a consultant here, as in scripts/check_against_pob.py: its figures are what we compare with,
// and nothing from them enters our data or scores. A difference is a question, not an answer: docs/build-maker.md
// ("Checking a pasted build against Path of Building") says how to sort each one into a gap to fix, a piece we
// couldn't read, or a place where we model the game differently on purpose.
//
// The report (every build, every figure) also goes to .cache/pob/codes-report.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const buildsDirectory = path.join(root, 'public', 'data', 'builds');
const gearFile = path.join(root, 'public', 'data', 'craft', 'gear-poe1.json');
const reportFile = path.join(root, '.cache', 'pob', 'codes-report.json');
const defaultInput = path.join(root, 'pob-code.txt');
const defaultTolerance = 0.1;
const pointTolerance = 5;

// ---------- the figures compared ----------
// ours: where our figure is in ourCalculationOf's result. pob: PoB's PlayerStat names, the first one present and
// not zero is used (PoB saves FullDPS 0 when nothing is added to its Full DPS list), or a function of the build.
// sameMeaning false marks figures whose definitions differ (shown for the trend, not judged). points: a percentage,
// compared in percentage points (pointTolerance) rather than as a share.
const DAMAGE_FIGURES = [
  { label: 'DPS against the enemy (hits + ailments)', ours: result => result.damage && result.damage.totalDps,
    pob: pobDpsWithoutCulling, sameMeaning: true },
  { label: 'Hit DPS', ours: result => result.damage && result.damage.hitDps,
    pob: ['TotalDPS'], sameMeaning: true },
  { label: 'Average hit', ours: result => result.damage && result.damage.averageHit,
    pob: ['AverageHit', 'AverageDamage'], sameMeaning: true },
];
const DEFENCE_FIGURES = [
  // Our sheet's life is what reservation leaves (Petrified Blood, auras on life): PoB's LifeUnreserved, else its Life.
  // Under Chaos Inoculation life is 1 and PoB's unreserved life can go below 0: not compared.
  { label: 'Life', ours: result => sheetValue(result, 'life'), pob: ['LifeUnreserved', 'Life'], sameMeaning: true,
    differsWhen: result => hasKeystone(result, 'Chaos Inoculation') },
  { label: 'Energy shield', ours: result => sheetValue(result, 'energyShield'), pob: ['EnergyShield'], sameMeaning: true },
  { label: 'Armour', ours: result => sheetValue(result, 'armour'), pob: ['Armour'], sameMeaning: true },
  { label: 'Evasion', ours: result => sheetValue(result, 'evasion'), pob: ['Evasion'], sameMeaning: true },
  { label: 'Spell suppression %', ours: result => sheetValue(result, 'suppress'),
    pob: ['EffectiveSpellSuppressionChance', 'SpellSuppressionChance'], sameMeaning: true, points: true },
  { label: 'Block %', ours: result => sheetValue(result, 'block'), pob: ['EffectiveBlockChance', 'BlockChance'],
    sameMeaning: true, points: true },
  { label: 'Spell block %', ours: result => sheetValue(result, 'spellBlock'),
    pob: ['EffectiveSpellBlockChance', 'SpellBlockChance'], sameMeaning: true, points: true },
  { label: 'Fire resistance', ours: result => resistanceValue(result, 'fire'), pob: ['FireResist'], sameMeaning: true, points: true },
  { label: 'Cold resistance', ours: result => resistanceValue(result, 'cold'), pob: ['ColdResist'], sameMeaning: true, points: true },
  { label: 'Lightning resistance', ours: result => resistanceValue(result, 'lightning'), pob: ['LightningResist'],
    sameMeaning: true, points: true },
  // Under Chaos Inoculation our sheet shows the immunity as 100%, PoB the resistance the character would have.
  { label: 'Chaos resistance', ours: result => resistanceValue(result, 'chaos'), pob: ['ChaosResist'], sameMeaning: true, points: true,
    differsWhen: result => hasKeystone(result, 'Chaos Inoculation') },
  // Our effective HP and largest hit are weighed against our reference boss hit (public/buildgen.js, the defence
  // section); PoB's TotalEHP and MaximumHitTaken are against its configured enemy, per damage type.
  { label: 'Effective HP', ours: result => result.evaluation && result.evaluation.ehp, pob: ['TotalEHP'], sameMeaning: false },
  { label: 'Largest hit (ours: mixed; PoB: physical)', ours: result => result.evaluation && result.evaluation.maxHit,
    pob: ['PhysicalMaximumHitTaken'], sameMeaning: false },
];

// PoB's CombinedDPS adds Culling Strike's share (CullingDPS) on top of the hits and ailments; our engine doesn't
// count culling, so it is taken off. Without CombinedDPS, the hits and the damage over time.
function pobDpsWithoutCulling(pobBuild, importer) {
  const combined = importer.statValue(pobBuild, 'CombinedDPS');
  if (combined !== null && combined > 0) {
    const culling = importer.statValue(pobBuild, 'CullingDPS') || 0;
    return { name: 'CombinedDPS - CullingDPS', value: combined - culling };
  }
  const hits = importer.statValue(pobBuild, 'TotalDPS');
  if (hits === null) {
    return null;
  }
  const overTime = importer.statValue(pobBuild, 'TotalDotDPS') || 0;
  return { name: 'TotalDPS + TotalDotDPS', value: hits + overTime };
}

function sheetValue(result, key) {
  if (!result.evaluation || !result.evaluation.sheet) {
    return null;
  }
  const value = result.evaluation.sheet[key];
  if (value === undefined) {
    return null;
  }
  return value;
}

function resistanceValue(result, type) {
  if (!result.evaluation || !result.evaluation.sheet || !result.evaluation.sheet.resistances) {
    return null;
  }
  const value = result.evaluation.sheet.resistances[type];
  if (value === undefined) {
    return null;
  }
  return value;
}

// ---------- reading the input ----------
function argumentsOf(argv) {
  const options = { paths: [], tolerance: defaultTolerance, json: false, report: reportFile };
  for (let position = 0; position < argv.length; position += 1) {
    const argument = argv[position];
    if (argument === '--tolerance') {
      options.tolerance = Number(argv[position + 1]);
      position += 1;
    } else if (argument === '--json') {
      options.json = true;
    } else if (argument === '--report') {
      // Another report file (the self test's, scripts/self_test_builds.mjs), so the pasted codes' stays.
      options.report = path.resolve(argv[position + 1]);
      position += 1;
    } else {
      options.paths.push(path.resolve(argument));
    }
  }
  if (options.paths.length === 0) {
    options.paths.push(defaultInput);
  }
  return options;
}

function inputFilesOf(paths) {
  const files = [];
  for (const inputPath of paths) {
    if (!fs.existsSync(inputPath)) {
      throw new Error('no such file or folder: ' + inputPath);
    }
    if (fs.statSync(inputPath).isDirectory()) {
      for (const name of fs.readdirSync(inputPath).sort()) {
        if (/\.(txt|xml)$/i.test(name)) {
          files.push(path.join(inputPath, name));
        }
      }
    } else {
      files.push(inputPath);
    }
  }
  return files;
}

// Each code with where it came from: a whole XML file is one build; otherwise each non-empty line is a code.
function codesOf(files) {
  const codes = [];
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    if (text.trim().startsWith('<')) {
      codes.push({ source: path.basename(file), code: text });
      continue;
    }
    const lines = text.split(/\r?\n/);
    let codeNumber = 0;
    for (const line of lines) {
      if (line.trim() === '') {
        continue;
      }
      codeNumber += 1;
      codes.push({ source: path.basename(file) + ' #' + codeNumber, code: line.trim() });
    }
  }
  return codes;
}

// ---------- the index ----------
async function loadIndex() {
  const generator = await import(pathToFileURL(path.join(root, 'public', 'buildgen.js')).href);
  const mechanics = JSON.parse(fs.readFileSync(path.join(buildsDirectory, 'mechanics-poe1.json'), 'utf8'));
  const tree = JSON.parse(fs.readFileSync(path.join(buildsDirectory, 'tree-poe1.json'), 'utf8'));
  let gear = null;
  if (fs.existsSync(gearFile)) {
    gear = JSON.parse(fs.readFileSync(gearFile, 'utf8'));
  } else {
    console.log('(no gear data: rare items are left out; npm run craft:build and scripts/build_gear_mods.py read them)');
  }
  return generator.prepareMechanics(mechanics, tree, gear);
}

// ---------- comparing ----------
function pobValueOf(pobBuild, statNames, importer) {
  if (typeof statNames === 'function') {
    return statNames(pobBuild, importer);
  }
  for (const name of statNames) {
    const value = importer.statValue(pobBuild, name);
    if (value !== null && value !== 0) {
      return { name, value };
    }
  }
  for (const name of statNames) {
    const value = importer.statValue(pobBuild, name);
    if (value !== null) {
      return { name, value };
    }
  }
  return null;
}

// 'match' within the tolerance, else 'ours higher' / 'ours lower'; 'not compared' when a side has no figure.
function verdictOf(ours, pob, tolerance, figure) {
  if (ours === null || ours === undefined || pob === null) {
    return 'not compared';
  }
  if (!figure.sameMeaning) {
    return 'different definitions';
  }
  let share = (ours - pob.value) / Math.max(Math.abs(pob.value), 1);
  let allowed = tolerance;
  if (figure.points) {
    share = ours - pob.value;
    allowed = pointTolerance;
  }
  if (Math.abs(share) <= allowed) {
    return 'match';
  }
  if (share > 0) {
    return 'ours higher';
  }
  return 'ours lower';
}

function hasKeystone(result, name) {
  const keystones = result.build && result.build.tree && result.build.tree.keystones;
  return Boolean(keystones && keystones.includes(name));
}

function compareFigures(figures, result, pobBuild, tolerance, importer) {
  const rows = [];
  for (const figure of figures) {
    const ours = figure.ours(result);
    const pob = pobValueOf(pobBuild, figure.pob, importer);
    const differs = figure.differsWhen && figure.differsWhen(result);
    const row = { label: figure.label, ours: ours ?? null, pob: pob ? pob.value : null, pobStat: pob ? pob.name : null,
      ratio: null, verdict: differs ? 'different definitions' : verdictOf(ours, pob, tolerance, figure) };
    if (!figure.points && ours !== null && ours !== undefined && pob !== null && pob.value !== 0) {
      row.ratio = ours / pob.value;
    }
    rows.push(row);
  }
  return rows;
}

async function compareCode(entry, index, modules, tolerance) {
  const pobBuild = await modules.importer.readPathOfBuildingCode(entry.code);
  const mainSkill = modules.importer.mainSkillOf(pobBuild);
  const result = modules.pobdps.ourCalculationOf(pobBuild, index);
  const report = {
    source: entry.source,
    character: describeCharacter(pobBuild, mainSkill),
    read: result.read,
    damage: compareFigures(DAMAGE_FIGURES, result, pobBuild, tolerance, modules.importer),
    defence: compareFigures(DEFENCE_FIGURES, result, pobBuild, tolerance, modules.importer),
    leftOut: result.leftOut,
    stages: result.damage && result.damage.stages ? result.damage.stages.map(stage => ({ label: stage.label,
      factor: stage.factor, value: stage.value, note: stage.note })) : [],
    noDamageReason: result.damage && result.damage.reason ? result.damage.reason : null,
  };
  return report;
}

function describeCharacter(pobBuild, mainSkill) {
  const parts = [];
  if (pobBuild.ascendancyName) {
    parts.push(pobBuild.ascendancyName);
  } else if (pobBuild.className) {
    parts.push(pobBuild.className);
  }
  if (pobBuild.level) {
    parts.push('level ' + pobBuild.level);
  }
  if (mainSkill) {
    parts.push(mainSkill);
  }
  return parts.join(', ');
}

// ---------- printing ----------
function formatNumber(value) {
  if (value === null || value === undefined) {
    return '-';
  }
  if (Math.abs(value) >= 100) {
    return Math.round(value).toLocaleString('en-US');
  }
  return String(Math.round(value * 10) / 10);
}

function formatRatio(ratio) {
  if (ratio === null) {
    return '';
  }
  return '×' + ratio.toFixed(2);
}

function printRows(title, rows) {
  console.log('  ' + title);
  for (const row of rows) {
    if (row.ours === null && row.pob === null) {
      continue;
    }
    const label = row.label.padEnd(44);
    const ours = formatNumber(row.ours).padStart(16);
    const pob = formatNumber(row.pob).padStart(16);
    console.log('    ' + label + ours + pob + '  ' + formatRatio(row.ratio).padEnd(7) + ' ' + row.verdict);
  }
}

function printReport(report) {
  console.log('');
  console.log(report.source + ': ' + report.character);
  if (report.read) {
    console.log('  read: ' + report.read.skill + ' + ' + report.read.supports.join(', ') + '; '
      + report.read.uniques.length + ' uniques, ' + report.read.rares + ' rares');
  }
  if (report.noDamageReason) {
    console.log('  no DPS in numbers: ' + report.noDamageReason);
  }
  console.log('    ' + ''.padEnd(44) + 'ours'.padStart(16) + 'PoB'.padStart(16));
  printRows('Damage', report.damage);
  printRows('Defence', report.defence);
  if (report.leftOut.length > 0) {
    console.log('  left out (' + report.leftOut.length + '):');
    for (const entry of report.leftOut) {
      console.log('    - ' + entry);
    }
  }
}

function printSummary(reports, reportPath) {
  const counts = { match: 0, 'ours higher': 0, 'ours lower': 0 };
  for (const report of reports) {
    for (const row of [...report.damage, ...report.defence]) {
      if (counts[row.verdict] !== undefined) {
        counts[row.verdict] += 1;
      }
    }
  }
  console.log('');
  console.log(reports.length + ' builds: ' + counts.match + ' figures match, ' + counts['ours higher'] + ' higher, '
    + counts['ours lower'] + ' lower than PoB (report: ' + path.relative(root, reportPath) + ')');
}

// ---------- main ----------
async function main() {
  const options = argumentsOf(process.argv.slice(2));
  const codes = codesOf(inputFilesOf(options.paths));
  if (codes.length === 0) {
    throw new Error('no codes found in ' + options.paths.join(', '));
  }
  const modules = {
    importer: await import(pathToFileURL(path.join(root, 'public', 'pobimport.js')).href),
    pobdps: await import(pathToFileURL(path.join(root, 'public', 'pobdps.js')).href),
  };
  const index = await loadIndex();
  const reports = [];
  for (const entry of codes) {
    try {
      reports.push(await compareCode(entry, index, modules, options.tolerance));
    } catch (error) {
      reports.push({ source: entry.source, error: error.message, damage: [], defence: [], leftOut: [] });
    }
  }
  fs.mkdirSync(path.dirname(options.report), { recursive: true });
  fs.writeFileSync(options.report, JSON.stringify(reports, null, 2));
  if (options.json) {
    console.log(JSON.stringify(reports, null, 2));
    return;
  }
  for (const report of reports) {
    if (report.error) {
      console.log('');
      console.log(report.source + ': could not be read: ' + report.error);
      continue;
    }
    printReport(report);
  }
  printSummary(reports, options.report);
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});

#!/usr/bin/env node
// Calculates players' Path of Building (PoE 2) builds with our engine and compares the figures with those PoB saved in them.
//
//   node scripts/check_poe2_codes.mjs [file] [--stages] [--unread] [--sources]
//   npm run check:pob2-codes
//
// The file (pob-code2.txt in the repository root, gitignored: other players' builds aren't ours to commit) holds one code a
// line. For checks only: it translates a build into the engine's pieces, and nothing of it enters our data or scores.
// Where the main skill isn't one our data plans, a plain attack or spell stands in and only the character is compared.
// What it leaves out is printed: radius jewels, charms, flasks and buffs the engine doesn't count.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { TOLERANCE, compare, printRows } from './poe2_pob_figures.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const load = name => import(pathToFileURL(path.join(ROOT, 'public', name)).href);
const { prepareMechanics2 } = await load('build2gen.js');
const { readPathOfBuildingCode } = await load('pobimport.js');
const { ourCalculation2, effectsByPiece } = await load('pob2dps.js');

const DAMAGE_FIGURES = new Set(['uses a second', 'crit chance', 'crit multiplier', 'hit chance', 'average hit', 'hit damage a second', 'all damage a second']);

function readJson(...parts) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'data', ...parts), 'utf8'));
}

// PoB saves a resistance as its capped value and what is over the cap.
function outputOf(stats) {
  const output = { ...stats };
  for (const type of ['Fire', 'Cold', 'Lightning', 'Chaos']) {
    output[type + 'ResistTotal'] = stats[type + 'Resist'] + (stats[type + 'ResistOverCap'] || 0);
  }
  return output;
}

// Which of the figures' names in the comparison a line's stat belongs to, for --sources.
const SOURCE_STATS = { life: ['life'], mana: ['mana'], 'energy shield': ['energyShield', 'defences'], armour: ['armour', 'defences'], evasion: ['evasion', 'defences'],
  spirit: ['spirit'], 'fire resistance': ['resistance'], 'cold resistance': ['resistance'], 'lightning resistance': ['resistance'], 'chaos resistance': ['resistance'],
  'average hit': ['damage', 'gemLevel'], 'uses a second': ['speed', 'attackSpeed', 'castSpeed'], 'crit chance': ['critChance'], 'crit multiplier': ['critBonus'] };

// Every line of ours behind the figures that differ, one a line: figure, piece, kind, value and what it depends on.
function printSources(outline, rows) {
  const stats = new Set(rows.filter(row => !row.isNear).flatMap(row => SOURCE_STATS[row.label] || []));
  for (const [name, effects] of effectsByPiece(outline)) {
    for (const effect of effects.filter(entry => stats.has(entry.stat) && !entry.subject)) {
      const limits = [...(effect.tags || []), ...(effect.requires || []), effect.condition || ''].filter(text => text !== '').join(' ');
      console.log('    ' + [effect.stat, effect.kind, effect.value, limits, name].join('\t'));
    }
  }
}

const file = process.argv.slice(2).find(argument => !argument.startsWith('--')) || path.join(ROOT, 'pob-code2.txt');
const showsAll = process.argv.includes('--stages');
const index = prepareMechanics2(readJson('builds', 'mechanics-poe2.json'), readJson('builds', 'tree-poe2.json'), null);
const lineData = readJson('builds', 'lines-poe2.json');
const codes = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(line => line.trim() !== '');
const unread = new Map();
for (const code of codes) {
  const read = await readPathOfBuildingCode(code);
  if (read.game !== 'poe2') {
    console.log('skipped: not a Path of Exile 2 build');
    continue;
  }
  const { build, figures, isStandIn, mainName, unread: lines, outline } = ourCalculation2(read, index, lineData);
  const output = outputOf(Object.fromEntries(read.stats.map(({ stat, value }) => [stat, value])));
  const rows = compare(figures, output).filter(row => !isStandIn || !DAMAGE_FIGURES.has(row.label));
  lines.forEach(line => unread.set(line, (unread.get(line) || 0) + 1));
  console.log('\n' + mainName + ' ' + read.ascendancyName + ' (' + build.weaponClass + (isStandIn ? ', skill not in our data: character only' : '') + '): '
    + rows.filter(row => row.isNear).length + ' of ' + rows.length + ' within ' + 100 * TOLERANCE + '%, ' + lines.length + ' lines unread');
  printRows(rows, showsAll);
  if (process.argv.includes('--sources')) {
    printSources(outline, rows);
  }
}
if (process.argv.includes('--unread')) {
  console.log('\nUnread lines:');
  for (const [line, times] of [...unread].sort((first, second) => second[1] - first[1])) {
    console.log('  ' + times + '  ' + line);
  }
}

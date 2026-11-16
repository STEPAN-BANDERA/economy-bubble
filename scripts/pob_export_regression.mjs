// Path of Building export regression test: reads real builds (scripts/pob-export-regression/builds-poe1.txt) the way
// the "Path of Building" view does, writes each one out again with public/pobexport.js, reads that code back, and
// compares what survived with the saved baseline (baseline.json). Run it after a change to public/pobexport.js:
//
//   npm run test:pobexport                        compare with the baseline (exit code 1 on any difference)
//   npm run test:pobexport -- --update            save the current results as the new baseline
//   npm run test:pobexport -- --add <file>        clean the codes in a file (one per line) and add them to the builds
//
// The baseline lists what the export loses or adds in each build, so it is also a list of what the exporter can't
// carry yet. A new loss is a regression. A piece that is no longer lost fails too, until --update records it.
// Class, ascendancy and main skill must always survive, whatever the baseline says.
//
// The builds are players' codes with everything that could lead back to a player taken out (cleanXml below): above all
// "Unique ID", the game's own number for one exact item. Every run checks that they are clean. Path of Building's
// saved figures are taken out too: it stays a consultant, and this test is about pieces, not damage.
//
// Rare gear is read with the crafting data (public/data/craft/), which is generated locally and not committed. The
// baseline records that data's build date, since a rebuilt data set, or a change to our reader (public/pobdps.js),
// can move the results without the exporter having changed.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const buildsPath = path.join(here, 'pob-export-regression', 'builds-poe1.txt');
const baselinePath = path.join(here, 'pob-export-regression', 'baseline.json');
const gearPath = path.join(root, 'public', 'data', 'craft', 'gear-poe1.json');
const craftIndexPath = path.join(root, 'public', 'data', 'craft', 'index-poe1.json');

const importer = await loadPublicModule('pobimport.js');
const generator = await loadPublicModule('buildgen.js');
const pobReader = await loadPublicModule('pobdps.js');
const exporter = await loadPublicModule('pobexport.js');
const { comparableWording } = await loadPublicModule('definitions.js');

function loadPublicModule(name) {
  return import(pathToFileURL(path.join(root, 'public', name)).href);
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function readCodes(file) {
  const codes = [];
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (line.trim() !== '') {
      codes.push(line.trim());
    }
  }
  return codes;
}

// ---------- cleaning a player's code ----------
// Parts of the XML our reader doesn't need: the import settings (they can name the account and character), the free
// notes, a party's pasted builds, Path of Building's saved figures and view settings, and the link to the tree.
const REMOVED_ELEMENTS = ['Import', 'Notes', 'NotesHTML', 'Party', 'Calcs', 'TreeView', 'PlayerStat', 'MinionStat', 'FullDPSSkill', 'URL'];
// Titles are free text. These are Path of Building's own; the reader finds the Animated Guardian's gear by its title.
const KEPT_TITLES = new Set(['Default', 'Animate Guardian']);
const RARE_NAME = 'Rare Item';

function cleanXml(xml) {
  let cleaned = xml;
  for (const name of REMOVED_ELEMENTS) {
    cleaned = cleaned.replace(new RegExp('<' + name + '\\b[^>]*/>', 'g'), '');
    cleaned = cleaned.replace(new RegExp('<' + name + '\\b[^>]*>[\\s\\S]*?</' + name + '>', 'g'), '');
  }
  cleaned = cleaned.replace(/^[ \t]*Unique ID: .*\r?\n/gm, '');
  cleaned = cleaned.replace(/(Rarity: RARE\r?\n)[^\r\n]*/g, '$1' + RARE_NAME);
  cleaned = cleaned.replace(/ title="([^"]*)"/g, (whole, title) => {
    if (KEPT_TITLES.has(title)) {
      return whole;
    }
    return ' title="Default"';
  });
  cleaned = cleaned.replace(/ label="[^"]*"/g, ' label=""');
  return cleaned.replace(/^[ \t]*\r?\n/gm, '');
}

// Adds a file's codes to the builds. A code whose export changes by the cleaning is refused: the cleaning took out
// something the reader uses.
async function addCodes(file, index) {
  const known = new Set(fs.existsSync(buildsPath) ? readCodes(buildsPath) : []);
  let added = 0;
  for (const code of readCodes(file)) {
    const xml = await importer.decodePathOfBuildingCode(code);
    const cleaned = cleanXml(xml);
    if (exportOf(importer.readPathOfBuildingXml(xml), index).xml !== exportOf(importer.readPathOfBuildingXml(cleaned), index).xml) {
      throw new Error('cleaning a code changed its export: cleanXml takes out something our reader uses');
    }
    const cleanCode = await importer.encodePathOfBuildingCode(cleaned);
    if (!known.has(cleanCode)) {
      known.add(cleanCode);
      added += 1;
    }
  }
  fs.writeFileSync(buildsPath, [...known].join('\n') + '\n');
  console.log(added + ' builds added, ' + known.size + ' in all. Run with --update to save their baseline.');
}

// ---------- what survives the export ----------
function exportOf(pobBuild, index) {
  const calculation = pobReader.ourCalculationOf(pobBuild, index);
  if (!calculation.build) {
    throw new Error('our reader made no build of it: ' + calculation.leftOut.join('; '));
  }
  return exporter.pathOfBuildingXml(calculation.build, index);
}

function passiveLabel(nodeId, index) {
  const pobNode = index.tree.pob.nodes[nodeId];
  if (pobNode && pobNode[1]) {
    return 'passive ' + nodeId + ' (' + pobNode[1] + ')';
  }
  return 'passive ' + nodeId;
}

// A rare is known by its base, since the export gives it a name of its own; anything else by its name.
function itemLabel(place, item) {
  if (item.rarity === 'RARE') {
    return place + ': rare ' + item.base;
  }
  return place + ': ' + item.name;
}

// Every piece of a build as one line of text, a repeated piece as often as it is there.
function piecesOf(pobBuild, index) {
  const pieces = ['level ' + pobBuild.level];
  if (pobBuild.bloodlineName !== '') {
    pieces.push('bloodline ' + pobBuild.bloodlineName);
  }
  for (const nodeId of pobBuild.tree.nodes) {
    pieces.push(passiveLabel(nodeId, index));
  }
  for (const mastery of pobBuild.tree.masteries) {
    pieces.push('mastery ' + mastery.id + ' option ' + mastery.optionId);
  }
  for (const group of pobBuild.skillGroups) {
    for (const gem of group.gems) {
      pieces.push('gem ' + gem.name);
    }
  }
  for (const slot of pobBuild.slots) {
    if (pobBuild.items.has(slot.itemId)) {
      pieces.push(itemLabel(slot.name, pobBuild.items.get(slot.itemId)));
    }
  }
  for (const socket of pobBuild.tree.sockets) {
    if (pobBuild.items.has(socket.itemId)) {
      pieces.push(itemLabel('socket ' + socket.nodeId, pobBuild.items.get(socket.itemId)));
    }
  }
  return pieces;
}

// The stat lines on worn rares and in the flask slots, without their numbers: the export writes some rolls from our
// gear data.
function wornLinesOf(pobBuild) {
  const lines = [];
  for (const slot of pobBuild.slots) {
    const item = pobBuild.items.get(slot.itemId);
    if (item && (item.rarity === 'RARE' || importer.POB_FLASK_SLOTS.has(slot.name))) {
      for (const line of [...item.implicits, ...item.explicits]) {
        lines.push(slot.name + ': ' + line.text.replace(/\d+(\.\d+)?/g, '#'));
      }
    }
  }
  return lines;
}

// A line the game has reworded is the same line in either wording: the gear data is in the current one, a player's code
// can be older.
function comparisonKey(entry) {
  return comparableWording(entry).toLowerCase();
}

// The entries of one list that the other doesn't have, counting repeats.
function missingFrom(entries, others) {
  const remaining = others.map(comparisonKey);
  const missing = [];
  for (const entry of entries) {
    const position = remaining.indexOf(comparisonKey(entry));
    if (position >= 0) {
      remaining.splice(position, 1);
    } else {
      missing.push(entry);
    }
  }
  return missing.sort();
}

async function resultOf(code, index) {
  const original = await importer.readPathOfBuildingCode(code);
  const calculation = pobReader.ourCalculationOf(original, index);
  if (!calculation.build) {
    throw new Error('our reader made no build of it: ' + calculation.leftOut.join('; '));
  }
  const exported = await exporter.pathOfBuildingCode(calculation.build, index);
  const readBack = await importer.readPathOfBuildingCode(exported.code);
  const before = [...piecesOf(original, index), ...wornLinesOf(original)];
  const after = [...piecesOf(readBack, index), ...wornLinesOf(readBack)];
  const broken = [];
  for (const [what, was, now] of [
    ['class', original.className, readBack.className],
    ['ascendancy', original.ascendancyName, readBack.ascendancyName],
    ['main skill', importer.mainSkillOf(original), importer.mainSkillOf(readBack)],
  ]) {
    if (was !== now) {
      broken.push('the ' + what + ' was ' + was + ' and came back as ' + now);
    }
  }
  return {
    name: original.ascendancyName + ', ' + importer.mainSkillOf(original),
    broken,
    kept: before.length - missingFrom(before, after).length,
    pieces: before.length,
    saved: { lost: missingFrom(before, after), added: missingFrom(after, before), leftOut: [...exported.leftOut].sort() },
  };
}

// ---------- comparing with the baseline ----------
const WORDS_OF_LIST = {
  lost: { more: 'LOST NOW', fewer: 'no longer lost (--update to keep)' },
  added: { more: 'ADDED NOW, not in the build', fewer: 'no longer added (--update to keep)' },
  leftOut: { more: 'reported as left out now', fewer: 'no longer reported as left out (--update to keep)' },
};

function problemsOf(result, saved) {
  const problems = [...result.broken];
  if (!saved) {
    problems.push('no baseline for this build: run with --update');
    return problems;
  }
  for (const [listName, words] of Object.entries(WORDS_OF_LIST)) {
    for (const entry of missingFrom(result.saved[listName], saved[listName])) {
      problems.push(words.more + ': ' + entry);
    }
    for (const entry of missingFrom(saved[listName], result.saved[listName])) {
      problems.push(words.fewer + ': ' + entry);
    }
  }
  return problems;
}

// Changes tried on a pasted build ("Changes to try" in public/pobview.js) must reach its flask slots: a flask taken out
// leaves its slot, and one added takes the free slot or is reported when there is none.
async function flaskChangeProblems(codes, index) {
  const problems = [];
  let triedCount = 0;
  for (const code of codes) {
    const { build } = pobReader.ourCalculationOf(await importer.readPathOfBuildingCode(code), index);
    const added = index.flasks.find(flask => !build.flasks.some(worn => worn.name === flask.name));
    const taken = build.pastedFlasks.find(pasted => pasted.field === 'flasks');
    if (!taken || build.pastedFlasks.length < importer.POB_FLASK_SLOTS.size) {
      continue;
    }
    triedCount += 1;
    const crowded = exporter.pathOfBuildingXml({ ...build, flasks: [...build.flasks, added] }, index);
    if (!crowded.leftOut.includes('the flask ' + added.name + ' (no free flask slot)')) {
      problems.push('a flask added to five worn ones isn\'t reported as left out: ' + added.name);
    }
    const remaining = build.flasks.filter(flask => flask.name !== taken.pieceName);
    const swapped = importer.readPathOfBuildingXml(exporter.pathOfBuildingXml({ ...build, flasks: [...remaining, added] }, index).xml);
    const slot = swapped.slots.find(entry => entry.name === taken.slotName);
    if (!slot || swapped.items.get(slot.itemId).name !== added.name) {
      problems.push(added.name + ' in place of ' + taken.pieceName + ' isn\'t in ' + taken.slotName);
    }
  }
  if (triedCount === 0) {
    problems.push('no build has five flasks to try a change on');
  }
  return problems;
}

// The players' builds are in the wording of before 3.30, or in both. Rewritten to 3.30's, each must read as the same build.
const NEWER_WORDINGS = [
  [/(\d+)% increased Rarity of Items found/g, '+$1% to Item Rarity'],
  [/(\d+)% reduced Rarity of Items found/g, '-$1% to Item Rarity'],
  [/\bnearby (Enemies|Allies)\b/gi, '$1 within 6 metres'],
  [/\bis Nearby\b/g, 'is within 6 metres'],
];

async function newerWordingProblems(codes, index) {
  const problems = [];
  let rewrittenCount = 0;
  let buildNumber = 0;
  for (const code of codes) {
    buildNumber += 1;
    const xml = await importer.decodePathOfBuildingCode(code);
    let newer = xml;
    for (const [older, replacement] of NEWER_WORDINGS) {
      newer = newer.replace(older, replacement);
    }
    if (newer === xml) {
      continue;
    }
    rewrittenCount += 1;
    const before = pobReader.ourCalculationOf(importer.readPathOfBuildingXml(xml), index);
    const after = pobReader.ourCalculationOf(importer.readPathOfBuildingXml(newer), index);
    if (before.dps !== after.dps) {
      problems.push('#' + buildNumber + ' deals ' + after.dps + ' in the newer wording and ' + before.dps + ' in its own');
    }
    for (const entry of missingFrom(after.leftOut, before.leftOut)) {
      problems.push('#' + buildNumber + ' can\'t be read in the newer wording: ' + entry);
    }
  }
  if (rewrittenCount === 0) {
    problems.push('no build has a line that 3.30 reworded');
  }
  return problems;
}

function saveBaseline(results, dataBuilt) {
  const builds = {};
  for (const [label, result] of Object.entries(results)) {
    builds[label] = result.saved;
  }
  const baseline = { note: 'What the Path of Building export loses, adds and reports as left out. Written by scripts/pob_export_regression.mjs --update.',
    dataBuilt, builds };
  fs.writeFileSync(baselinePath, JSON.stringify(baseline, null, 1) + '\n');
  console.log('Saved the baseline.');
}

async function runTest(index, isUpdate) {
  const dataBuilt = readJson(craftIndexPath).built ?? null;
  const baseline = !isUpdate && fs.existsSync(baselinePath) ? readJson(baselinePath) : { builds: {} };
  if (!isUpdate && baseline.dataBuilt !== dataBuilt) {
    console.log('Note: the crafting data was built ' + dataBuilt + ', the baseline\'s ' + baseline.dataBuilt + ': rare gear can read differently.');
  }
  const results = {};
  let hasFailed = false;
  let buildNumber = 0;
  for (const code of readCodes(buildsPath)) {
    buildNumber += 1;
    const xml = await importer.decodePathOfBuildingCode(code);
    const result = await resultOf(code, index);
    const label = '#' + buildNumber + ' ' + result.name;
    results[label] = result;
    const problems = isUpdate ? [...result.broken] : problemsOf(result, baseline.builds[label]);
    if (cleanXml(xml) !== xml) {
      problems.push('the saved code isn\'t clean: add codes with --add only');
    }
    console.log((problems.length === 0 ? 'ok   ' : 'FAIL ') + label + ': ' + result.kept + ' of ' + result.pieces + ' pieces and item lines kept');
    for (const problem of problems) {
      console.log('       ' + problem);
    }
    hasFailed = hasFailed || problems.length > 0;
  }
  const flaskProblems = await flaskChangeProblems(readCodes(buildsPath), index);
  console.log((flaskProblems.length === 0 ? 'ok   ' : 'FAIL ') + 'a changed flask reaches its slot');
  for (const problem of flaskProblems) {
    console.log('       ' + problem);
  }
  hasFailed = hasFailed || flaskProblems.length > 0;
  const wordingProblems = await newerWordingProblems(readCodes(buildsPath), index);
  console.log((wordingProblems.length === 0 ? 'ok   ' : 'FAIL ') + 'the builds read the same in 3.30\'s wording');
  for (const problem of wordingProblems) {
    console.log('       ' + problem);
  }
  hasFailed = hasFailed || wordingProblems.length > 0;
  if (isUpdate && !hasFailed) {
    saveBaseline(results, dataBuilt);
  }
  return !hasFailed;
}

if (!fs.existsSync(gearPath) || !fs.existsSync(craftIndexPath)) {
  console.error('The crafting data is missing (npm run craft:build, then scripts/build_gear_mods.py): pasted rares can\'t be read without it.');
  process.exit(1);
}
const mechanicsIndex = generator.prepareMechanics(readJson(path.join(root, 'public', 'data', 'builds', 'mechanics-poe1.json')),
  readJson(path.join(root, 'public', 'data', 'builds', 'tree-poe1.json')), readJson(gearPath));
const addAt = process.argv.indexOf('--add');
if (addAt >= 0) {
  await addCodes(process.argv[addAt + 1], mechanicsIndex);
} else {
  const hasPassed = await runTest(mechanicsIndex, process.argv.includes('--update'));
  process.exit(hasPassed ? 0 : 1);
}

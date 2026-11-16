// How much of Path of Exile 2 the Build maker counts: the lines it can't read, by where they stand, and the conditions it
// reads but never counts, by their words. The figures the plan's mechanics steps are measured with
// (docs/build-maker-poe2-plan.md).
//
//     npm run report:builds2                 totals, and the ascendancies with most unread
//     npm run report:builds2 -- --lines      every unread passive line too
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DATA = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'data', 'builds');
const SHOWN = 15;
const CONDITION_WORDS = /\b(while|if you|if |when|during|against|for each|per )\b.*$/i;

const { contextOf, effectCounts } = await import(pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'build2gen.js')).href);
const mechanics = readJson('mechanics-poe2.json');
const trees = readJson('tree-poe2.json');

function readJson(name) {
  return JSON.parse(fs.readFileSync(path.join(DATA, name), 'utf8'));
}

function count(tally, key, amount = 1) {
  tally.set(key, (tally.get(key) || 0) + amount);
}

function mostFirst(tally) {
  return [...tally].sort((one, other) => other[1] - one[1]);
}

// {pieces, whole, unreadLines, lines} of a list of {unread} pieces.
function coverageOf(pieces) {
  const lines = pieces.flatMap(piece => piece.unread);
  return { pieces: pieces.length, whole: pieces.filter(piece => piece.unread.length === 0).length, lines };
}

function passivesOf(nodes) {
  return Object.values(nodes).map(node => ({ name: node.n, text: node.s, unread: node.u || [], effects: node.e || [] }));
}

function gemsOf(gems) {
  return gems.map(gem => ({ name: gem.name, text: (gem.text || []).join('\n'), unread: gem.unread || [], effects: gem.e || [] }));
}

function printCoverage(label, pieces) {
  const { pieces: total, whole, lines } = coverageOf(pieces);
  console.log(label.padEnd(26) + String(whole).padStart(5) + ' of ' + String(total).padEnd(5) + ' read whole, ' + lines.length + ' lines unread');
}

function printAscendancies() {
  const names = new Map(mechanics.classes.flatMap(entry => entry.ascendancies.map(ascendancy => [ascendancy.id, ascendancy.name])));
  const rows = Object.entries(trees.ascendancies).map(([id, ascendancy]) => {
    const passives = passivesOf(ascendancy.nodes);
    return { name: names.get(id) || id, passives: passives.length, unread: passives.filter(passive => passive.unread.length > 0).length };
  });
  rows.sort((one, other) => other.unread / other.passives - one.unread / one.passives);
  console.log('\nAscendancies, passives with an unread line:');
  for (const row of rows.slice(0, SHOWN)) {
    console.log('  ' + String(row.name).padEnd(24) + row.unread + ' of ' + row.passives);
  }
}

// A line whose condition the reader doesn't know has an effect with condition "other": counted for nothing. Those it knows
// and never counts on purpose (Surrounded, by one boss) aren't listed.
function printUncountedConditions(pieces) {
  const tally = new Map();
  for (const piece of pieces) {
    if (!piece.effects.some(effect => effect.condition === 'other')) {
      continue;
    }
    for (const line of piece.text.split('\n')) {
      const words = line.match(CONDITION_WORDS);
      if (words) {
        count(tally, words[0].toLowerCase());
      }
    }
  }
  console.log('\nConditions read but not counted, by their words:');
  for (const [words, times] of mostFirst(tally).slice(0, SHOWN)) {
    console.log('  ' + String(times).padStart(3) + '  ' + words);
  }
}

// A stat the reader knows and the engine has no use for changes nothing, whatever it says: each needs a reason (docs/build-maker-poe2.md,
// "Not counted") or a rule. A stat has a use when one line with it counts, tried without its conditions on a skill with that line's tags.
const NO_CHANGE = new Set(['minor', 'grants', 'trigger']);

function printStatsWithoutUse(pieces) {
  const tally = new Map();
  const used = new Set();
  for (const effect of pieces.flatMap(piece => piece.effects)) {
    const isOwn = !NO_CHANGE.has(effect.kind) && (effect.subject ?? 'self') === 'self';
    if (!isOwn) {
      continue;
    }
    const stat = effect.kind + ' ' + effect.stat;
    count(tally, stat);
    const context = contextOf({ tags: ['attack', 'spell', ...(effect.tags || [])], types: [] }, 'One Hand Mace', null);
    if (effectCounts({ ...effect, condition: null, requires: [] }, context)) {
      used.add(stat);
    }
  }
  used.forEach(stat => tally.delete(stat));
  console.log('\nStats read that the engine has no use for:');
  for (const [stat, times] of mostFirst(tally).slice(0, 3 * SHOWN)) {
    console.log('  ' + String(times).padStart(3) + '  ' + stat);
  }
}

const passives = passivesOf(trees.nodes);
const ascendancyPassives = Object.values(trees.ascendancies).flatMap(ascendancy => passivesOf(ascendancy.nodes));
const supports = gemsOf(mechanics.supports);
const buffs = gemsOf(mechanics.buffs);
printCoverage('Passives', passives);
printCoverage('Ascendancy passives', ascendancyPassives);
printCoverage('Supports', supports);
printCoverage('Spirit buffs', buffs);
printCoverage('Uniques', gemsOf(mechanics.uniques));
printAscendancies();
printUncountedConditions([...passives, ...ascendancyPassives, ...supports, ...buffs]);
printStatsWithoutUse([...passives, ...ascendancyPassives, ...supports, ...buffs, ...gemsOf(mechanics.uniques)]);
if (process.argv.includes('--lines')) {
  const lines = new Map();
  for (const line of [...passives, ...ascendancyPassives].flatMap(passive => passive.unread)) {
    count(lines, line);
  }
  console.log('\nUnread passive lines:');
  for (const [line, times] of mostFirst(lines)) {
    console.log('  ' + times + '  ' + line);
  }
}

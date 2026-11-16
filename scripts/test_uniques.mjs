// Tests for the Unique collection: its data files, the marks and their file (public/uniquemarks.js), and the trade links.
//   npm run test:uniques
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const load = name => import(pathToFileURL(path.join(root, 'public', name)).href);
const { collectionKey, countMarks, exportText, markedIn, marksFromText, mergedMarks, replacedMarks, withMark } = await load('uniquemarks.js');
const { uniqueTradeUrl } = await load('tradelinks.js');

let failures = 0;
function check(label, ok, detail = '') {
  if (ok) {
    console.log('ok   ' + label);
  } else {
    failures += 1;
    console.log('FAIL ' + label + (detail === '' ? '' : ': ' + detail));
  }
}

function refuses(text) {
  try {
    marksFromText(text);
    return false;
  } catch (error) {
    return error.message.startsWith('That file');
  }
}

// ---------- the data ----------
for (const game of ['poe1', 'poe2']) {
  const { categories } = JSON.parse(fs.readFileSync(path.join(root, 'public', 'data', `uniques-${game}.json`), 'utf8'));
  const items = categories.flatMap(category => category.items);
  check(`${game}: hundreds of uniques in categories`, items.length > 400 && categories.length > 15, `${items.length} in ${categories.length}`);
  check(`${game}: every id is used once`, new Set(items.map(item => item.id)).size === items.length);
  check(`${game}: every item has a name`, items.every(item => item.name));
  const strayIcons = items.filter(item => item.icon && !item.icon.startsWith('https://web.poecdn.com/'));
  check(`${game}: every picture is on GGG's image server`, strayIcons.length === 0, strayIcons.map(item => item.name).join(', '));
  const withPicture = items.filter(item => item.icon).length;
  check(`${game}: nearly every item has a picture`, withPicture / items.length > 0.95, `${withPicture} of ${items.length}`);
}

// ---------- marks ----------
const POE2 = collectionKey('poe2', 'Conquerors of Wraeclast');
const POE1 = collectionKey('', 'Standard');
let marks = withMark({}, POE2, 'RingA', true);
marks = withMark(marks, POE2, 'RingB', true);
marks = withMark(marks, POE1, 'Axe', true);
check('marks are kept per realm and league', markedIn(marks, POE2).size === 2 && markedIn(marks, POE1).has('Axe') && markedIn(marks, 'xbox|Standard').size === 0);
check('unmarking removes only that one', [...markedIn(withMark(marks, POE2, 'RingA', false), POE2)].join() === 'RingB');
check('and marking twice counts once', countMarks(withMark(marks, POE1, 'Axe', true)) === 3);

// ---------- the file ----------
const file = exportText(marks, new Date(0));
const readBack = marksFromText(file);
check('an export reads back the same', JSON.stringify(readBack) === JSON.stringify(marks), JSON.stringify(readBack));
check('importing into an emptied browser restores everything', JSON.stringify(mergedMarks({}, readBack)) === JSON.stringify(marks));
const here = { [POE2]: ['RingB', 'RingC'], 'poe2|Standard': ['Bow'] };
check('importing keeps the marks already here', mergedMarks(here, readBack)[POE2].join() === 'RingB,RingC,RingA');
const replaced = replacedMarks(here, readBack);
check('matching the file drops the others, in its leagues only', replaced[POE2].join() === 'RingA,RingB' && replaced['poe2|Standard'].join() === 'Bow');
check('an empty collection exports and reads back', countMarks(marksFromText(exportText({}, new Date(0)))) === 0);
check('text that isn\'t JSON is refused', refuses('hello'));
check('so is another site\'s JSON', refuses('{"items": []}') && refuses('null'));
check('a newer version', refuses(file.replace('"version": 1', '"version": 2')));
check('and a damaged collection', refuses(file.replace('"poe2"', '"poe3"')) && refuses(file.replace('"RingA"', '7')));

// ---------- trade links ----------
const queryOf = address => JSON.parse(new URL(address).searchParams.get('q')).query;
{
  const address = uniqueTradeUrl('poe2', 'Conquerors of Wraeclast', 'Kaom\'s Heart');
  check('a PoE 2 unique is searched on PoE 2\'s trade site', address.startsWith('https://www.pathofexile.com/trade2/search/poe2/Conquerors%20of%20Wraeclast?q=') && queryOf(address).name === 'Kaom\'s Heart');
  check('without PoE 1\'s Foulborn filter', !address.includes('foulborn'));
}
check('a PoE 1 unique on PoE 1\'s', uniqueTradeUrl('', 'Standard', 'Goldrim').startsWith('https://www.pathofexile.com/trade/search/Standard?q='));
check('a shared name is narrowed by its base', queryOf(uniqueTradeUrl('poe2', 'Standard', 'Grand Spectrum', 'Ruby')).type === 'Ruby');
check('no link in leagues the trade site doesn\'t have', ['Early Access', 'My league (PL123)', null].every(league => uniqueTradeUrl('poe2', league, 'Goldrim') === null));
check('nor on consoles', uniqueTradeUrl('xbox', 'Standard', 'Goldrim') === null);

if (failures > 0) {
  console.log(failures + ' failed');
  process.exit(1);
}

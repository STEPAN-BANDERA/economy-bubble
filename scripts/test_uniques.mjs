// Tests for the Unique collection: its data files, the marks and their file (public/uniquemarks.js), and the trade links.
//   npm run test:uniques
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const load = name => import(pathToFileURL(path.join(root, 'public', name)).href);
const { collectionKey, countMarks, exportText, markedIn, marksFromText, itemsOfCopy, mergedMarks, replacedMarks, withMark } = await load('uniquemarks.js');
const { copiedUnique } = await load('itemtext.js');
const { compareNames, uniquesFromFile } = await load('uniquedata.js');
const { REALMS } = await load('definitions.js');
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

const NO_ITEMS = { poe1: [], poe2: [] };
function refuses(text) {
  try {
    marksFromText(text, NO_ITEMS);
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
  const misplaced = [];
  for (const category of categories) {
    for (let i = 1; i < category.items.length; i += 1) {
      if (compareNames(category.items[i - 1].name, category.items[i].name) > 0) {
        misplaced.push(category.items[i].name);
      }
    }
  }
  check(`${game}: every category is in alphabetical order, whatever the capitals`, misplaced.length === 0, misplaced.join(', '));
  const { all, pictureOf } = uniquesFromFile({ categories });
  check(`${game}: "All" has every unique once, by name`, new Set(all.items).size === items.length
    && all.items.every((item, i) => i === 0 || compareNames(all.items[i - 1].name, item.name) <= 0));
  check(`${game}: a picture is found by the unique's name`, items.every(item => pictureOf.has(item.name)));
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
const ITEMS = {
  poe1: [{ id: 'Axe', name: 'Soul Taker', base: 'Siege Axe' }],
  poe2: [
    { id: 'RingA', name: 'Grip of Kulemak', base: 'Abyssal Signet' },
    { id: 'RingB', name: 'Grip of Kulemak', base: 'Abyssal Signet' },
    { id: 'RingC', name: 'Dream Fragments', base: 'Sapphire Ring' },
    { id: 'JewelA', name: 'Grand Spectrum', base: 'Ruby' },
    { id: 'JewelB', name: 'Grand Spectrum', base: 'Emerald' },
  ],
};
const file = exportText(marks, new Date(0), ITEMS);
const { marks: readBack } = marksFromText(file, ITEMS);
check('an item is a line of the file, with its real name', file.split('\n').some(line => line.trim() === '{"name":"Soul Taker","base":"Siege Axe","id":"Axe"}'), file);
check('items that share a name are numbered', file.includes('{"name":"Grip of Kulemak","base":"Abyssal Signet","number":"2 of 2","id":"RingB"}'));
check('an export reads back the same', JSON.stringify(readBack) === JSON.stringify(marks), JSON.stringify(readBack));
check('importing into an emptied browser restores everything', JSON.stringify(mergedMarks({}, readBack)) === JSON.stringify(marks));
const here = { [POE2]: ['RingB', 'RingC'], 'poe2|Standard': ['Bow'] };
check('importing keeps the marks already here', mergedMarks(here, readBack)[POE2].join() === 'RingB,RingC,RingA');
const replaced = replacedMarks(here, readBack);
check('matching the file drops the others, in its leagues only', replaced[POE2].join() === 'RingA,RingB' && replaced['poe2|Standard'].join() === 'Bow');
check('a file with any realm of the menu is read', REALMS.every(realm => countMarks(marksFromText(exportText({ [collectionKey(realm, 'Standard')]: ['Axe'] }, new Date(0), ITEMS), ITEMS).marks) === 1));
check('an empty collection exports and reads back', countMarks(marksFromText(exportText({}, new Date(0), ITEMS), ITEMS).marks) === 0);
check('without the item data the marks still export and read back', JSON.stringify(marksFromText(exportText(marks, new Date(0), NO_ITEMS), NO_ITEMS).marks) === JSON.stringify(marks));
const fileOf = (version, have) => JSON.stringify({ kind: 'faustus-ledger unique collection', version, collections: [{ realm: 'poe2', league: 'Standard', have }] });
const readHave = (version, have) => marksFromText(fileOf(version, have), ITEMS);
check('a version 1 file, of bare ids, is still read', readHave(1, ['RingA', 'RingC']).marks['poe2|Standard'].join() === 'RingA,RingC');
check('an entry with only a name is found by it', readHave(2, [{ name: 'Dream Fragments' }, { name: 'Grand Spectrum', base: 'Emerald' }]).marks['poe2|Standard'].join() === 'RingC,JewelB');
check('and so is one whose id has changed', readHave(2, [{ name: 'Dream Fragments', id: 'OldRing' }]).marks['poe2|Standard'].join() === 'RingC');
check('a name that fits no item, or several, is reported', readHave(2, [{ name: 'Nothing' }, { name: 'Grand Spectrum' }]).notFound.join() === 'Nothing,Grand Spectrum');
check('text that isn\'t JSON is refused', refuses('hello'));
check('so is another site\'s JSON', refuses('{"items": []}') && refuses('null'));
check('a newer version', refuses(file.replace('"version": 2', '"version": 3')));
check('and a damaged collection', refuses(file.replace('"poe2"', '"poe3"')) && refuses(file.replace('"RingA"', '7')));

// ---------- an item copied from the game ----------
const copyOf = (...head) => ['Item Class: Rings', ...head, '--------', 'Item Level: 80', '--------', '+20 to maximum Life'].join('\r\n');
const foundIn = text => itemsOfCopy(ITEMS.poe2, copiedUnique(text)).map(item => item.id).join();
check('a copied unique is found by its name', foundIn(copyOf('Rarity: Unique', 'Dream Fragments', 'Sapphire Ring')) === 'RingC');
check('its base tells a shared name apart', foundIn(copyOf('Rarity: Unique', 'Grand Spectrum', 'Emerald')) === 'JewelB');
check('all that share name and base are found', foundIn(copyOf('Rarity: Unique', 'Grip of Kulemak', 'Abyssal Signet')) === 'RingA,RingB');
check('an item the character can\'t use is read', foundIn(copyOf('Rarity: Unique', 'You cannot use this item. Its stats will be ignored', '--------', 'Dream Fragments', 'Sapphire Ring')) === 'RingC');
check('a Foulborn unique is its plain one', copiedUnique(copyOf('Rarity: Unique', 'Foulborn Goldrim', 'Leather Cap')).name === 'Goldrim');
check('an unidentified unique has no name to read', copiedUnique(copyOf('Rarity: Unique', 'Superior Sapphire Ring')).error?.includes('unidentified'));
check('a rare item is refused, and so is other text', copiedUnique(copyOf('Rarity: Rare', 'Doom Loop', 'Sapphire Ring')).error?.includes('rare') && Boolean(copiedUnique('hello').error) && Boolean(copiedUnique('').error));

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

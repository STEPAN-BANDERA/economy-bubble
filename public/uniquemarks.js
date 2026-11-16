// The marks of the Unique collection tab: which uniques the visitor has, one set per realm and league (the game keeps a
// unique stash tab per league), and the file they are exported to and imported from. Pure functions; the tab
// (uniques.js) does the storing. scripts/test_uniques.mjs (npm run test:uniques) tests them.
//
// Marks: { "poe2|Standard": ["FourUniqueRing1", ...] }. The key is the Realm menu's value (PoE 1 on PC is the empty
// string) and the league; the ids are those of public/data/uniques-<game>.json.
//
// The file names every item, so that it can be read and edited by hand and an item is still found if its id ever
// changes: { "name": "Grand Spectrum", "base": "Ruby", "number": "1 of 3", "id": "FourUniqueJewel1" }. The id stays
// because some uniques share both name and base (Impresence). Version 1 held bare ids, and is still read.

import { REALMS, gameOfRealm } from './definitions.js';
import { compareNames } from './uniquedata.js';

const FILE_KIND = 'faustus-ledger unique collection';
const FILE_VERSION = 2;
const READABLE_VERSIONS = [1, 2];
const LONGEST_NAME = 200; // of a league or an id: anything longer isn't ours

export function collectionKey(realm, league) {
  return realm + '|' + league;
}

function splitKey(key) {
  const end = key.indexOf('|');
  return { realm: key.slice(0, end), league: key.slice(end + 1) };
}

export function markedIn(marks, key) {
  return new Set(marks[key] ?? []);
}

export function withMark(marks, key, id, isMarked) {
  const ids = markedIn(marks, key);
  if (isMarked) {
    ids.add(id);
  } else {
    ids.delete(id);
  }
  return { ...marks, [key]: [...ids] };
}

export function countMarks(marks) {
  let count = 0;
  for (const ids of Object.values(marks)) {
    count += ids.length;
  }
  return count;
}

// Uniques that share a name ("Grand Spectrum") are numbered, "1 of 3".
export function sameNameNote(item, items) {
  const sameName = items.filter(other => other.name === item.name);
  if (sameName.length < 2) {
    return null;
  }
  return `${sameName.indexOf(item) + 1} of ${sameName.length}`;
}

// The items a copied unique may be: those with its name, narrowed by its base where that tells them apart. Several are
// left when they share both (Impresence).
export function itemsOfCopy(items, copied) {
  const named = items.filter(item => item.name.toLowerCase() === copied.name.toLowerCase());
  const withBase = named.filter(item => item.base === copied.base);
  if (withBase.length > 0) {
    return withBase;
  }
  return named;
}

// ---------- the file ----------
// An id the data doesn't have (or whose data didn't load) is written alone: a mark is never left out.
function fileEntry(id, items) {
  const item = items.find(candidate => candidate.id === id);
  if (!item) {
    return { id };
  }
  const entry = { name: item.name };
  if (item.base) {
    entry.base = item.base;
  }
  const number = sameNameNote(item, items);
  if (number) {
    entry.number = number;
  }
  entry.id = id;
  return entry;
}

function compareEntries(first, second) {
  return compareNames(first.name ?? '', second.name ?? '') || compareNames(first.id, second.id);
}

// One line per item.
function collectionText(key, ids, itemsByGame) {
  const { realm, league } = splitKey(key);
  const entries = ids.map(id => fileEntry(id, itemsByGame[gameOfRealm(realm)])).sort(compareEntries);
  const lines = entries.map(entry => '    ' + JSON.stringify(entry));
  return `  {"realm": ${JSON.stringify(realm)}, "league": ${JSON.stringify(league)}, "have": [\n${lines.join(',\n')}\n  ]}`;
}

// `itemsByGame`: { poe1: [item, ...], poe2: [...] }, the items of the data files.
export function exportText(marks, date, itemsByGame) {
  const collections = [];
  for (const [key, ids] of Object.entries(marks)) {
    if (ids.length > 0) {
      collections.push(collectionText(key, ids, itemsByGame));
    }
  }
  return `{
 "kind": ${JSON.stringify(FILE_KIND)},
 "version": ${FILE_VERSION},
 "exported": ${JSON.stringify(date.toISOString())},
 "collections": [
${collections.join(',\n')}
 ]
}
`;
}

function isName(value) {
  return typeof value === 'string' && value !== '' && value.length <= LONGEST_NAME;
}

// Version 1's entries are bare ids; a later one needs a name or an id.
function isEntry(entry) {
  if (typeof entry === 'string') {
    return isName(entry);
  }
  const { id, name, base } = entry ?? {};
  const fieldsAreNames = [id, name, base].every(field => field === undefined || isName(field));
  return fieldsAreNames && (id !== undefined || name !== undefined);
}

// The id an entry stands for: its own if the data has it, else that of the one item with its name (and base, if it
// gives one), else its own all the same. Null when it has none and the name fits no item, or several.
function idOfEntry(entry, items) {
  const { id, name, base } = typeof entry === 'string' ? { id: entry } : entry;
  if (items.some(item => item.id === id)) {
    return id;
  }
  const named = items.filter(item => item.name === name && (base === undefined || item.base === base));
  if (named.length === 1) {
    return named[0].id;
  }
  return id ?? null;
}

function isCollection(collection) {
  return REALMS.includes(collection?.realm) && isName(collection.league)
    && Array.isArray(collection.have) && collection.have.every(isEntry);
}

// The marks in an exported file, and the names in it that fit no single item. Throws an Error whose message is for the
// visitor; nothing is read halfway.
export function marksFromText(text, itemsByGame) {
  let file;
  try {
    file = JSON.parse(text);
  } catch {
    throw new Error('That file can\'t be read: it isn\'t an exported collection, or it is damaged.');
  }
  if (file?.kind !== FILE_KIND || !Array.isArray(file.collections)) {
    throw new Error('That file isn\'t a unique collection exported from this site.');
  }
  if (!READABLE_VERSIONS.includes(file.version)) {
    throw new Error('That file comes from a newer version of this site. Reload the page and try again.');
  }
  const marks = {};
  const notFound = [];
  for (const collection of file.collections) {
    if (!isCollection(collection)) {
      throw new Error('That file is damaged: one of its collections can\'t be read.');
    }
    const key = collectionKey(collection.realm, collection.league);
    const ids = new Set(marks[key] ?? []);
    for (const entry of collection.have) {
      const id = idOfEntry(entry, itemsByGame[gameOfRealm(collection.realm)]);
      if (id === null) {
        notFound.push(entry.name);
      } else {
        ids.add(id);
      }
    }
    marks[key] = [...ids];
  }
  return { marks, notFound };
}

// Everything marked in either: an import never takes a mark away by itself.
export function mergedMarks(marks, imported) {
  const merged = { ...marks };
  for (const [key, ids] of Object.entries(imported)) {
    merged[key] = [...new Set([...(marks[key] ?? []), ...ids])];
  }
  return merged;
}

// The file's leagues exactly as the file has them; leagues it doesn't hold stay as they are.
export function replacedMarks(marks, imported) {
  return { ...marks, ...imported };
}

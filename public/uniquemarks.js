// The marks of the Unique collection tab: which uniques the visitor has, one set per realm and league (the game keeps a
// unique stash tab per league), and the file they are exported to and imported from. Pure functions; the tab
// (uniques.js) does the storing. scripts/test_uniques.mjs (npm run test:uniques) tests them.
//
// Marks: { "poe2|Standard": ["FourUniqueRing1", ...] }. The key is the Realm menu's value (PoE 1 on PC is the empty
// string) and the league; the ids are those of public/data/uniques-<game>.json.

const FILE_KIND = 'faustus-ledger unique collection';
const FILE_VERSION = 1;
const REALMS = ['', 'poe2', 'xbox', 'sony'];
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

// ---------- the file ----------
export function exportText(marks, date) {
  const collections = [];
  for (const [key, ids] of Object.entries(marks)) {
    if (ids.length > 0) {
      collections.push({ ...splitKey(key), have: [...ids].sort() });
    }
  }
  return JSON.stringify({ kind: FILE_KIND, version: FILE_VERSION, exported: date.toISOString(), collections }, null, 1) + '\n';
}

function isName(value) {
  return typeof value === 'string' && value !== '' && value.length <= LONGEST_NAME;
}

function isCollection(collection) {
  return REALMS.includes(collection?.realm) && isName(collection.league)
    && Array.isArray(collection.have) && collection.have.every(isName);
}

// The marks in an exported file. Throws an Error whose message is for the visitor; nothing is read halfway.
export function marksFromText(text) {
  let file;
  try {
    file = JSON.parse(text);
  } catch {
    throw new Error('That file can\'t be read: it isn\'t an exported collection, or it is damaged.');
  }
  if (file?.kind !== FILE_KIND || !Array.isArray(file.collections)) {
    throw new Error('That file isn\'t a unique collection exported from this site.');
  }
  if (file.version !== FILE_VERSION) {
    throw new Error('That file comes from a newer version of this site. Reload the page and try again.');
  }
  const marks = {};
  for (const collection of file.collections) {
    if (!isCollection(collection)) {
      throw new Error('That file is damaged: one of its collections can\'t be read.');
    }
    const key = collectionKey(collection.realm, collection.league);
    marks[key] = [...new Set([...(marks[key] ?? []), ...collection.have])];
  }
  return marks;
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

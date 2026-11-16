// The site search's matching: pure functions over a list of entries, used by the pop-up (searchview.js) and tested by
// scripts/test_search.mjs. What can be found comes from glossary.js and, for bases, items and troops, the data files.
//
// An entry: { kind, name, words (other names people type), text (a description), game ('poe1', 'poe2' or null for
// both), ... }. Whatever else it holds is the caller's. Every word typed must be found in an entry. A typed word that
// nothing on the site has is taken for a misspelling and replaced by the closest word there is ("whitling").

// How much a kind counts beside how well it matches, so an explanation comes before the 40 items named after it.
const KIND_BONUS = { term: 8, place: 7, base: 6, idea: 5, farm: 5, weapon: 5, guide: 4, formula: 3, troop: 1, item: 1, baseItem: 0 };
const SAME_GAME_BONUS = 4;

const WHOLE_NAME = 100;
const WHOLE_OTHER_NAME = 90;
const NAME_BEGINS = 70;
// What one typed word scores, by where it is found.
const NAME_WORD = 60;
const NAME_WORD_BEGINS = 50;
const OTHER_NAME_WORD_BEGINS = 40;
const INSIDE_NAME = 25;
const TEXT_WORD_BEGINS = 12;
const SHORTEST_INSIDE = 3; // letters: "ing" inside a name says little, "or" nothing

// Lower case, without accents and apostrophes ("Kurgal's" is found by "kurgals"), other signs as spaces.
export function plainText(text) {
  return String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f'’]/g, '').toLowerCase().replace(/[^a-z0-9+%]+/g, ' ').trim();
}

function wordsOf(plain) {
  return plain === '' ? [] : plain.split(' ');
}

export function prepareSearch(entries) {
  const vocabulary = new Set();
  const prepared = entries.map(entry => {
    const name = plainText(entry.name);
    const otherNames = (entry.words ?? []).map(plainText);
    const nameWords = wordsOf(name);
    const otherWords = otherNames.flatMap(wordsOf);
    const textWords = wordsOf(plainText(entry.text));
    for (const word of [...nameWords, ...otherWords, ...textWords]) {
      vocabulary.add(word);
    }
    return { entry, name, otherNames, nameWords, otherWords, textWords };
  });
  return { prepared, vocabulary: [...vocabulary] };
}

// ---------- misspellings ----------
// The letters to change, add, drop or swap to turn one word into the other; `most` + 1 when it is more than `most`.
export function editDistance(first, second, most) {
  if (Math.abs(first.length - second.length) > most) {
    return most + 1;
  }
  let beforeLast = [];
  let last = Array.from({ length: second.length + 1 }, (_, index) => index);
  for (let row = 1; row <= first.length; row += 1) {
    const current = [row];
    for (let column = 1; column <= second.length; column += 1) {
      const change = first[row - 1] === second[column - 1] ? 0 : 1;
      let distance = Math.min(last[column] + 1, current[column - 1] + 1, last[column - 1] + change);
      if (row > 1 && column > 1 && first[row - 1] === second[column - 2] && first[row - 2] === second[column - 1]) {
        distance = Math.min(distance, beforeLast[column - 2] + 1);
      }
      current.push(distance);
    }
    beforeLast = last;
    last = current;
  }
  return Math.min(last[second.length], most + 1);
}

function mistakesAllowed(word) {
  if (word.length < 4) {
    return 0;
  }
  return word.length < 7 ? 1 : 2;
}

// The closest word on the site, or null. A word still being typed is compared with the beginnings of longer ones too.
function closestWord(word, vocabulary) {
  let closest = null;
  let fewest = mistakesAllowed(word) + 1;
  for (const candidate of vocabulary) {
    if (candidate[0] !== word[0] && candidate[1] !== word[1]) {
      continue; // two wrong letters at the very start is another word
    }
    const whole = editDistance(word, candidate, fewest);
    const beginning = candidate.length > word.length ? editDistance(word, candidate.slice(0, word.length), fewest) + 0.5 : whole;
    const distance = Math.min(whole, beginning);
    if (distance < fewest) {
      fewest = distance;
      closest = candidate;
    }
  }
  return closest;
}

function isKnown(word, vocabulary) {
  return vocabulary.some(candidate => candidate.startsWith(word) || (word.length >= SHORTEST_INSIDE && candidate.includes(word)));
}

// "maces" finds "mace": an s at the end is dropped when nothing on the site has the word with it.
function knownForm(word, vocabulary) {
  if (isKnown(word, vocabulary)) {
    return word;
  }
  if (word.length > 3 && word.endsWith('s') && isKnown(word.slice(0, -1), vocabulary)) {
    return word.slice(0, -1);
  }
  return closestWord(word, vocabulary) ?? word;
}

// ---------- ranking ----------
function wordScore(word, candidate) {
  if (candidate.nameWords.includes(word)) {
    return NAME_WORD;
  }
  if (candidate.nameWords.some(nameWord => nameWord.startsWith(word))) {
    return NAME_WORD_BEGINS;
  }
  if (candidate.otherWords.some(otherWord => otherWord.startsWith(word))) {
    return OTHER_NAME_WORD_BEGINS;
  }
  if (word.length >= SHORTEST_INSIDE && candidate.name.includes(word)) {
    return INSIDE_NAME;
  }
  if (candidate.textWords.some(textWord => textWord.startsWith(word))) {
    return TEXT_WORD_BEGINS;
  }
  return 0;
}

// 0 when a typed word isn't in the entry at all.
function entryScore(candidate, words, game) {
  let total = 0;
  for (const word of words) {
    const score = wordScore(word, candidate);
    if (score === 0) {
      return 0;
    }
    total += score;
  }
  let score = total / words.length;
  const typed = words.join(' ');
  if (candidate.name === typed) {
    score = WHOLE_NAME;
  } else if (candidate.otherNames.includes(typed)) {
    score = WHOLE_OTHER_NAME;
  } else if (candidate.name.startsWith(typed)) {
    score = Math.max(score, NAME_BEGINS);
  }
  score += KIND_BONUS[candidate.entry.kind] ?? 0;
  if (candidate.entry.game === game) {
    score += SAME_GAME_BONUS;
  }
  return score - candidate.name.length / 50; // of equals, the shorter name
}

// Returns { results: entries, best first; corrected: what was searched instead, when a word was misspelt, else null }.
export function searchFor(search, query, game) {
  const typed = wordsOf(plainText(query));
  if (typed.length === 0) {
    return { results: [], corrected: null };
  }
  const words = typed.map(word => knownForm(word, search.vocabulary));
  const isCorrected = words.some((word, index) => !typed[index].startsWith(word));
  const found = [];
  for (const candidate of search.prepared) {
    const score = entryScore(candidate, words, game);
    if (score > 0) {
      found.push({ entry: candidate.entry, score });
    }
  }
  found.sort((first, second) => second.score - first.score || first.entry.name.localeCompare(second.entry.name));
  return { results: found.map(({ entry }) => entry), corrected: isCorrected && found.length > 0 ? words.join(' ') : null };
}

// The results by kind, the kind with the best result first: [{ kind, entries }].
export function groupedByKind(results) {
  const groups = new Map();
  for (const entry of results) {
    if (!groups.has(entry.kind)) {
      groups.set(entry.kind, []);
    }
    groups.get(entry.kind).push(entry);
  }
  return [...groups].map(([kind, entries]) => ({ kind, entries }));
}

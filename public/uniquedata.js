// The uniques of the game's unique stash tab, for every tab that needs them: the Unique collection, and the PoE 2 Path of
// Building view for its pictures. The files are public/data/uniques-poe1.json and uniques-poe2.json, from the game files
// (scripts/build_unique_collection.py). Each is fetched once per page visit, whichever tab asks first.
//
//   loadUniques(game) -> Promise of { categories, all, pictureOf }; it throws when the file doesn't load, and the next
//   call asks again.
//     categories: the stash tab's own, in its order: { id, name, items: [{ id, name, base?, icon?, noTrade? }] }
//     all: one more category, with every unique by name whatever its type
//     pictureOf: a Map from a unique's name to its picture's address

export const ALL_UNIQUES = 'all'; // the id of `all`, which the game's own categories never use

const loaded = new Map(); // game -> promise

// By name, capitals or not, as the game sorts and as the builder sorts each category (alphabetical_place there).
export function compareNames(first, second) {
  const firstName = first.toLowerCase();
  const secondName = second.toLowerCase();
  if (firstName === secondName) {
    return 0;
  }
  return firstName < secondName ? -1 : 1;
}

export function uniquesFromFile({ categories }) {
  const items = categories.flatMap(category => category.items);
  items.sort((first, second) => compareNames(first.name, second.name)); // items that share a name keep their order
  return {
    categories,
    all: { id: ALL_UNIQUES, name: 'All', items },
    pictureOf: new Map(items.map(item => [item.name, item.icon])),
  };
}

async function fetchUniques(game) {
  const response = await fetch(`data/uniques-${game}.json`);
  if (!response.ok) {
    throw new Error('HTTP ' + response.status);
  }
  return uniquesFromFile(await response.json());
}

export function loadUniques(game) {
  if (!loaded.has(game)) {
    const loading = fetchUniques(game);
    loading.catch(() => loaded.delete(game));
    loaded.set(game, loading);
  }
  return loaded.get(game);
}

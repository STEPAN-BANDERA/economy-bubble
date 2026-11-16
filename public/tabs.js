// The page's tabs and folders, and the one rule for the Realm menu: the realm is the game, and the exchange of that game,
// that the whole page is on. A tab about one game is only ever shown on a realm of that game: opening it switches the
// realm, and choosing a realm of the other game moves to a tab that game has (app.js: showTab, switchRealm). So a tab
// never has to handle the wrong game. Which game a tab is about is written in glossary.js.
import { gameOfRealm } from './definitions.js';
import { TABS_EXPLAINED } from './glossary.js';

// The tab bar has two rows: the folders, and below them the tabs of the open folder.
// The open folder is never stored: it's always the folder holding the open tab, so a link to
// #craft or a "Try them in the Lab" button opens the right folder without extra work.
export const TAB_FOLDERS = [
  { id: 'economy', tabs: ['picks', 'flips', 'routes', 'recipes', 'prices', 'spreads', 'odd', 'farming', 'valdo', 'runes', 'leagueend', 'lab'] },
  { id: 'crafting', tabs: ['craft', 'craftr', 'craft2'] },
  { id: 'builds', tabs: ['buildmaker', 'buildmaker2'] },
  { id: 'uniques', tabs: ['uniques'] },
  { id: 'war', tabs: ['castles', 'battles'] },
  { id: 'settings', tabs: ['guide', 'glossary'] },
];
const FIRST_TAB = 'picks'; // about both games

// The realm a game opens on until the visitor has picked one of its realms.
const DEFAULT_REALMS = { poe1: '', poe2: 'poe2' };

export function folderOfTab(tab) {
  for (const folder of TAB_FOLDERS) {
    if (folder.tabs.includes(tab)) {
      return folder;
    }
  }
  return TAB_FOLDERS[0];
}

// 'poe1' or 'poe2', or null for a tab about both games.
export function gameOfTab(tab) {
  return TABS_EXPLAINED[tab]?.game ?? null;
}

export function doesTabFitGame(tab, game) {
  const tabGame = gameOfTab(tab);
  return tabGame === null || tabGame === game;
}

// The realm a tab opens on: the one on show where it fits, else the last one used of the tab's game.
//   lastRealms: { poe1: realm, poe2: realm }, a game missing until it was used
export function realmForTab(tab, realm, lastRealms) {
  if (doesTabFitGame(tab, gameOfRealm(realm))) {
    return realm;
  }
  return realmOfGame(gameOfTab(tab), lastRealms);
}

// The last realm used of a game, so that a console player comes back to their console.
export function realmOfGame(game, lastRealms) {
  return lastRealms[game] ?? DEFAULT_REALMS[game];
}

// The tab to show when the page moves to a game: the open one where it fits, else the first of its folder that does
// (Crafting <-> Crafting (PoE 2)), else Top picks.
export function tabForGame(tab, game) {
  if (doesTabFitGame(tab, game)) {
    return tab;
  }
  return folderOfTab(tab).tabs.find(other => doesTabFitGame(other, game)) ?? FIRST_TAB;
}

// The tab a folder opens: the one last used in it, or its counterpart for the game on show, so that opening a folder
// changes the realm only where everything in it is about the other game (Castle war).
export function tabOfFolder(folder, lastTab, game) {
  if (doesTabFitGame(lastTab, game)) {
    return lastTab;
  }
  return folder.tabs.find(tab => doesTabFitGame(tab, game)) ?? lastTab;
}

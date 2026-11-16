// Tests for the site search: the matching (public/search.js) over the real entries (public/glossary.js,
// public/searchentries.js), and that every place an entry leads to exists. The crafting indexes aren't committed
// (npm run craft:build), so what needs them is skipped where they are missing.
//   npm run test:search
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const load = name => import(pathToFileURL(path.join(root, 'public', name)).href);
const { editDistance, prepareSearch, searchFor } = await load('search.js');
const { TABS_EXPLAINED, writtenEntries } = await load('glossary.js');
const { craftEntries, itemEntries, listedEntries, troopEntries } = await load('searchentries.js');
const { farmsForSearch } = await load('farming.js');
const { GUIDES } = await load('craft2ideas.js');
const tabs = await load('tabs.js');
const { REALMS, gameOfRealm } = await load('definitions.js');

let failures = 0;
function check(label, ok, detail = '') {
  if (ok) {
    console.log('ok   ' + label);
  } else {
    failures += 1;
    console.log('FAIL ' + label + (detail === '' ? '' : ': ' + detail));
  }
}

function readPublic(...parts) {
  return fs.readFileSync(path.join(root, 'public', ...parts), 'utf8');
}

const page = readPublic('index.html');
const tabNames = {};
for (const [, tab, name] of page.matchAll(/data-tab="(\w+)"[^>]*>([^<]+)</g)) {
  tabNames[tab] = name;
}

const fixed = [...writtenEntries(tabNames), ...listedEntries()];
const entries = [
  ...fixed,
  ...itemEntries(JSON.parse(readPublic('data', 'items-poe1.json')).items, 'poe1'),
  ...itemEntries(JSON.parse(readPublic('data', 'items-poe2.json')).items, 'poe2'),
  ...troopEntries(JSON.parse(readPublic('data', 'army-poe2.json'))),
];
const hasCraftData = fs.existsSync(path.join(root, 'public', 'data', 'craft', 'index-poe1.json'))
  && fs.existsSync(path.join(root, 'public', 'data', 'craft', 'poe2', 'index.json'));
if (hasCraftData) {
  entries.push(...craftEntries(JSON.parse(readPublic('data', 'craft', 'index-poe1.json')), 'poe1'));
  entries.push(...craftEntries(JSON.parse(readPublic('data', 'craft', 'poe2', 'index.json')), 'poe2'));
}
const search = prepareSearch(entries);
const find = (query, game = 'poe1') => searchFor(search, query, game);
const firstName = (query, game) => find(query, game).results[0]?.name;

// ---------- the Realm menu's rule (tabs.js) ----------
{
  const inFolders = tabs.TAB_FOLDERS.flatMap(folder => folder.tabs);
  check('every tab is in one folder', [...inFolders].sort().join() === Object.keys(tabNames).sort().join());
  const fits = (tab, realm) => tabs.doesTabFitGame(tab, gameOfRealm(realm));
  const pairs = inFolders.flatMap(tab => REALMS.map(realm => [tab, realm]));
  check('a tab opens on a realm of its game', pairs.every(([tab, realm]) => fits(tab, tabs.realmForTab(tab, realm, {}))));
  check('and keeps the realm where it fits', pairs.every(([tab, realm]) => !fits(tab, realm) || tabs.realmForTab(tab, realm, {}) === realm));
  check('a realm moves to a tab of its game', pairs.every(([tab, realm]) => fits(tabs.tabForGame(tab, gameOfRealm(realm)), realm)));
  check('the counterpart is in the same folder', tabs.tabForGame('craft', 'poe2') === 'craft2' && tabs.tabForGame('buildmaker2', 'poe1') === 'buildmaker');
  check('without one, Top picks', tabs.tabForGame('castles', 'poe1') === 'picks' && tabs.tabForGame('farming', 'poe2') === 'picks');
  check('a console player comes back to their console', tabs.realmForTab('craft', 'poe2', { poe1: 'xbox' }) === 'xbox');
  const crafting = tabs.folderOfTab('craft');
  check('a folder opens a tab of the game on show', tabs.tabOfFolder(crafting, 'craft', 'poe2') === 'craft2' && tabs.tabOfFolder(crafting, 'craftr', 'poe1') === 'craftr');
  check('or its last tab where it has none', tabs.tabOfFolder(tabs.folderOfTab('castles'), 'battles', 'poe1') === 'battles');
  const wrongGame = fs.readdirSync(path.join(root, 'public')).filter(name => name.endsWith('.js') && /X\.realm\(\) [!=]== 'poe2'/.test(readPublic(name)));
  check('no tab handles the wrong game itself', wrongGame.length === 0, wrongGame.join(', '));
}

// ---------- where the entries lead ----------
{
  const missing = Object.keys(tabNames).filter(tab => !TABS_EXPLAINED[tab]);
  check('every tab is explained in glossary.js', missing.length === 0, missing.join(', '));
  const unknown = Object.keys(TABS_EXPLAINED).filter(tab => !tabNames[tab]);
  check('and every explained tab exists', unknown.length === 0, unknown.join(', '));
}
{
  const views = {
    craft: ['builds', 'any', 'bench', 'sim'], craftr: ['builds', 'any', 'bench', 'sim'],
    craft2: ['ideas', 'builder', 'guides', 'bench', 'sim'], buildmaker: ['plan', 'pob', 'ideas', 'played'],
    buildmaker2: ['plan', 'pob', 'played'],
  };
  const farms = new Map(farmsForSearch().map(farm => [farm.key, farm.name]));
  const wrong = [];
  for (const entry of entries) {
    for (const place of [entry.place, ...(entry.more ?? []).map(other => other.place)]) {
      const isTabWrong = place.tab && !tabNames[place.tab];
      const isViewWrong = place.view && !views[place.tab]?.includes(place.view);
      const isGuideWrong = place.view === 'guides' && place.heading && !GUIDES.some(guide => guide.title.startsWith(place.heading));
      const isFarmWrong = place.farm && farms.get(place.farm) !== place.heading;
      if (isTabWrong || isViewWrong || isGuideWrong || isFarmWrong || !(place.tab || place.item || place.control || place.formula)) {
        wrong.push(entry.name);
      }
    }
  }
  check('every place leads to a tab, view, guide or farm that exists', wrong.length === 0, wrong.join(', '));
}

// ---------- finding ----------
check('"whittling" is explained first', firstName('whittling') === 'Whittling');
{
  const { results, corrected } = find('whitling');
  check('so is the misspelt "whitling", saying what was searched', results[0]?.name === 'Whittling' && corrected === 'whittling', corrected);
}
check('and lists the omen with its price', find('whittling').results.some(entry => entry.kind === 'item' && entry.name === 'Omen of Whittling'));
check('"mace" finds builds and the craft idea', ['weapon', 'idea'].every(kind => find('mace').results.some(entry => entry.kind === kind)));
if (hasCraftData) {
  const bases = find('mace').results.filter(entry => entry.kind === 'base').map(entry => entry.game + ' ' + entry.name);
  check('and the mace bases of both games', ['poe1 Two Hand Mace', 'poe2 Two Hand Mace', 'poe1 One Hand Mace', 'poe2 One Hand Mace'].every(base => bases.includes(base)), bases.join(', '));
  check('the game on show comes first', find('two hand mace', 'poe2').results[0].game === 'poe2' && find('two hand mace', 'poe1').results[0].game === 'poe1');
  check('a base item by name', firstName('vaal regalia') === 'Vaal Regalia');
} else {
  console.log('skip the crafting bases: no crafting data (npm run craft:build)');
}
check('a plural finds the singular', find('maces').results.length > 0);
check('words in any order', find('orb divine').results.some(entry => entry.name === 'Divine Orb'));
check('an item by its whole name', firstName('Divine Orb') === 'Divine Orb');
check('without the apostrophe', firstName('eshs catalyst', 'poe2') === 'Esh\'s Catalyst');
check('a tab by another name', firstName('castle war', 'poe2') === tabNames.castles || firstName('castle war', 'poe2') === tabNames.battles, firstName('castle war', 'poe2'));
check('"pob" finds the Path of Building viewer', firstName('pob') === 'Path of Building viewer');
check('"scarab" explains the Threads that replaced them', firstName('scarabs') === 'Threads', firstName('scarabs'));
check('a farm by what it drops', find('elegant hubris').results.some(entry => entry.kind === 'farm' && entry.name === 'Legion'));
check('nonsense finds nothing', find('qqxzzv').results.length === 0);
check('an empty box finds nothing', find('  ').results.length === 0);
check('swapped letters are one mistake', editDistance('mcae', 'mace', 2) === 1);
check('and a distance over the limit stops there', editDistance('mace', 'whittling', 2) === 3);
{
  const start = performance.now();
  for (const query of ['m', 'ma', 'mac', 'mace', 'whitl', 'whitling']) {
    find(query);
  }
  const each = (performance.now() - start) / 6;
  check('a search takes under 50 ms', each < 50, each.toFixed(0) + ' ms');
}

if (failures > 0) {
  console.log(failures + ' failed');
  process.exit(1);
}

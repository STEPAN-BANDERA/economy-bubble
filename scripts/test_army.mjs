// Tests for the Field battles tab's engine (public/armybattle.js) and its troop data
// (public/data/army-poe2.json): the game's published rules, Power sums read off the game's own
// screens, and the layout search against trying every layout.
//   npm run test:army
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const engine = await import(pathToFileURL(path.join(root, 'public', 'armybattle.js')).href);
const battles = await import(pathToFileURL(path.join(root, 'public', 'armymissions.js')).href);
const data = JSON.parse(fs.readFileSync(path.join(root, 'public', 'data', 'army-poe2.json'), 'utf8'));
const troopById = new Map(data.troops.map(troop => [troop.id, troop]));

let failures = 0;
function check(label, ok, detail = '') {
  if (ok) {
    console.log('ok   ' + label);
  } else {
    failures += 1;
    console.log('FAIL ' + label + (detail === '' ? '' : ': ' + detail));
  }
}

function card(id, count) {
  if (!troopById.has(id)) {
    throw new Error('no troop ' + id);
  }
  return { troop: troopById.get(id), count };
}

function factorOf(attackerId, defenderId) {
  return engine.matchup(troopById.get(attackerId), troopById.get(defenderId)).factor;
}

function verdictOf(troopId, opponentId) {
  return engine.compareTroops(troopById.get(troopId), troopById.get(opponentId)).verdict;
}

// ---------- the data ----------
check('every troop has its figures', data.troops.every(troop => troop.power > 0 && troop.life > 0 && troop.damage > 0));
check('troop ids are unique', troopById.size === data.troops.length);
const withoutPicture = data.troops.filter(troop => !fs.existsSync(path.join(root, 'public', 'img', 'troops', troop.id + '.webp')));
check('every troop has its portrait for the cards', withoutPicture.length === 0, withoutPicture.map(troop => troop.id).join(', '));
check('every trait has its text', data.troops.every(troop => troop.traits.every(trait => data.traits[trait])));

// ---------- the missions ----------
for (const mission of battles.MISSIONS) {
  check(mission.name + ': every troop is known', mission.troops.every(id => troopById.has(id)));
  if (mission.layout) {
    const slots = mission.layout.slots.map(entry => (entry ? card(entry[0], entry[1]) : null));
    check(mission.name + ': its layout adds up to the Power the game shows',
      engine.formationPower(slots) === mission.layout.power, engine.formationPower(slots));
    check(mission.name + ': its layout fits its columns', slots.length === engine.ROW_COUNT * mission.layout.columns);
  }
}

// ---------- the published rules ----------
check('Spearwoman deals double to beasts', factorOf('faridun-spearwoman', 'quadrilla') === 2);
check('Spearwoman is good against Serpent Clan', verdictOf('faridun-spearwoman', 'serpent-clan') === 'good');
check('Spearwoman is weak against ghouls', verdictOf('faridun-spearwoman', 'skulking-ghoul') === 'weak');
check('Hedge Knight is among the top front-row answers to ghouls',
  engine.bestCounters(troopById.get('skulking-ghoul'), data.troops, 3).front.some(counter => counter.troop.id === 'hedge-knight'));
check('Hedge Knight deals double to ghouls', factorOf('hedge-knight', 'skulking-ghoul') === 2);
check('fire deals double to humans', factorOf('iron-thaumaturgist', 'ezomyte-cleaver') === 2);
check('fire and shields multiply', factorOf('ezomyte-sharpshooter', 'ezomyte-soldier') === 0.5);
check('fire deals half to a fire-resistant troop', factorOf('ezomyte-sharpshooter', 'iron-pyromancer') === 0.5);
check('physical hits barely touch an Intangible troop', factorOf('ezomyte-cleaver', 'ancestral-channeler') === 0.1);
check('elements ignore Intangible', factorOf('iron-thaumaturgist', 'ancestral-channeler') === 2);
check('Unholy Magic does nothing to a Royal Knight', factorOf('faridun-tormentor', 'royal-knight') === 0);

// ---------- the battle ----------
const cleavers = card('ezomyte-cleaver', 20);
const enemyFront = [card('ezomyte-cleaver', 20), null, null, null];
const mirror = engine.simulateBattle([cleavers, null, null, null], enemyFront, 2);
check('equal sides finish together', Math.abs(mirror.mine.powerLeft - mirror.theirs.powerLeft) < 1e-6);
const doubled = engine.simulateBattle([card('ezomyte-cleaver', 40), null, null, null], enemyFront, 2);
check('twice the troops win', doubled.won);

const plainBattle = engine.simulateBattle([card('ezomyte-cleaver', 40), null, null, null], enemyFront, 2);
const shownBattle = engine.expectedBattle([card('ezomyte-cleaver', 40), null, null, null], enemyFront, 2);
check('the outcome shown costs more than the plain estimate', shownBattle.won && shownBattle.mine.powerLost > plainBattle.mine.powerLost);
check('an enemy of toughness 1 fights by the plain figures',
  engine.simulateBattle([cleavers, null, null, null], enemyFront, 2, null, 1).score === mirror.score);

function scoreOf(mine, enemy, columns) {
  return engine.simulateBattle(mine, enemy, columns).score;
}

const bigEnemy = [card('karui-warrior', 40), card('karui-warrior', 40), null, null];
const soothsayer = card('cultist-soothsayer', 5);
const front = card('ezomyte-cleaver', 30);
check('a Soothsayer helps behind a card, not beside it',
  scoreOf([front, null, soothsayer, null], bigEnemy, 2) > scoreOf([front, null, null, soothsayer], bigEnemy, 2));
const hornbearer = card('ancestral-hornbearer', 10);
check('a Hornbearer helps its own row',
  scoreOf([front, hornbearer, null, null], bigEnemy, 2) > scoreOf([front, null, null, hornbearer], bigEnemy, 2));
const archers = [card('gemling-sniper', 20), null, null, null];
const shielded = card('ezomyte-soldier', 20);
const unshielded = { troop: { ...shielded.troop, traits: [] }, count: 20 };
check('shields save troops from archers',
  scoreOf([shielded, null, null, null], archers, 2) > scoreOf([unshielded, null, null, null], archers, 2));
const ghouls = card('skulking-ghoul', 60);
const threeGhoulCards = [ghouls, card('winged-horror', 10), card('blood-horde', 10), null];
const cardsAlone = engine.simulateBattle([ghouls, null, null, null], bigEnemy, 2);
check('a battle always ends', cardsAlone.mine.powerLeft === 0 || cardsAlone.theirs.powerLeft === 0);
check('vampiric cards together do better than their best alone',
  scoreOf(threeGhoulCards, bigEnemy, 2) > scoreOf([ghouls, null, null, null], bigEnemy, 2));

// ---------- the search ----------
// Every way to place the cards on a 2-column field, each card at most once and places allowed empty.
// With a siegeIndex that place stays empty and the one in front of it must hold a card.
function bestScoreByTryingAll(cards, enemySlots, columns, siegeIndex = null) {
  let best = -Infinity;
  function place(index, slots) {
    if (index === slots.length) {
      if (siegeIndex !== null && (slots[siegeIndex] || !slots[siegeIndex - columns])) {
        return;
      }
      best = Math.max(best, scoreOf(slots, enemySlots, columns));
      return;
    }
    for (const option of [null, ...cards]) {
      if (option && slots.includes(option)) {
        continue;
      }
      const next = slots.slice();
      next[index] = option;
      place(index + 1, next);
    }
  }
  place(0, new Array(engine.ROW_COUNT * columns).fill(null));
  return best;
}

const roster = [
  card('ezomyte-soldier', 15), card('ezomyte-sharpshooter', 11), card('hedge-knight', 5),
  card('iron-thaumaturgist', 7), card('ezomyte-cleaver', 7), card('cultist-archer', 12),
];
for (const mission of battles.MISSIONS) {
  if (!mission.layout || mission.layout.columns !== 2) {
    continue;
  }
  const enemySlots = mission.layout.slots.map(entry => (entry ? card(entry[0], entry[1]) : null));
  const found = engine.bestLayout(roster, enemySlots, 2).result.score;
  const exact = bestScoreByTryingAll(roster, enemySlots, 2);
  check(mission.name + ': the search comes within 1% of trying every layout', found >= exact * 0.99, found + ' of ' + exact);
}

const pool = data.troops.filter(troop => troop.faction !== 'Sanguar');
const largeEnemy = [
  card('ezomyte-soldier', 80), card('gemling-shieldbearer', 30), card('faridun-butcher', 30), card('quadrilla', 40),
  card('faithful-archer', 40), card('azak-shaman', 40), card('lost-men-zealot', 40), card('iron-thaumaturgist', 40),
];
const startedAt = performance.now();
const suggestion = engine.bestLayout(engine.cardsForPower(pool, engine.formationPower(largeEnemy), 4), largeEnemy, 4);
const milliseconds = performance.now() - startedAt;
console.log('     largest search: ' + Math.round(milliseconds) + ' ms, won: ' + suggestion.result.won);
check('a suggested army beats an equal-Power enemy', suggestion.result.won);
console.log('     it fills ' + suggestion.slots.filter(slot => slot).length + ' of 8 places');

// ---------- whom the player attacks ----------
const archersBehind = [card('karui-warrior', 30), card('karui-warrior', 30), card('faithful-archer', 25), null];
const myLine = [card('ezomyte-cleaver', 40), card('hedge-knight', 25), card('iron-thaumaturgist', 10), null];
const targets = engine.playerTargets(myLine, archersBehind, 2);
check('the player is sent at the archers behind the line', targets[0].card.troop.id === 'faithful-archer');
check('every enemy card is weighed', targets.length === 3);
check('the player never makes it worse', targets.every(target => target.gain >= -0.01), targets.map(target => target.gain).join(', '));
for (const mission of battles.MISSIONS) {
  if (mission.layout) {
    const enemySlots = mission.layout.slots.map(entry => (entry ? card(entry[0], entry[1]) : null));
    const layout = engine.bestLayout(roster, enemySlots, mission.layout.columns);
    const ranked = engine.playerTargets(layout.slots, enemySlots, mission.layout.columns);
    console.log('     ' + mission.name + ': ' + ranked.map(target => target.card.troop.name + ' ' + target.gain.toFixed(3)).join(', '));
  }
}

// ---------- an army as text ----------
const savedArmy = engine.readArmyText(engine.armyText(roster), data.troops);
check('an army survives copy and paste', savedArmy.unread.length === 0 && engine.armyText(savedArmy.cards) === engine.armyText(roster));
const everyTroop = data.troops.map(troop => ({ troop, count: 3 }));
check('every troop name can be read back', engine.readArmyText(engine.armyText(everyTroop), data.troops).cards.length === data.troops.length);
const mixedRanks = engine.readArmyText('360 Azak Mauler\n347 Azak Mauler (Veteran), 3 veteran azak mauler', data.troops);
check('veterans stay a stack of their own', engine.armyText(mixedRanks.cards) === '360 Azak Mauler\n350 Azak Mauler (Veteran)' && mixedRanks.unread.length === 0, engine.armyText(mixedRanks.cards));
const typed = engine.readArmyText('44 x ezomyte soldier, Hedge Knight x14\r\n6 Ezomyte Soldier; 5x Azak Mauler\nFeral Kin: 20, 9 Dragons, hello', data.troops);
check('typed armies are read', engine.armyText(typed.cards) === '50 Ezomyte Soldier\n14 Hedge Knight\n5 Azak Mauler\n20 Feral Kin', engine.armyText(typed.cards));
const withCommas = engine.readArmyText('128,330 Spearfisher, 1,500 x Hedge Knight\nEzomyte Soldier 44,150 Azak Mauler', data.troops);
check('counts may have commas, as in the game', engine.armyText(withCommas.cards) === '128330 Spearfisher\n1500 Hedge Knight\n44 Ezomyte Soldier\n150 Azak Mauler' && withCommas.unread.length === 0, engine.armyText(withCommas.cards));
check('what can\'t be read is reported', typed.unread.join('|') === '9 Dragons|hello', typed.unread.join('|'));

// ---------- who affects whom ----------
function troopWith(trait, fits = () => true) {
  const found = data.troops.find(troop => troop.traits.includes(trait) && fits(troop));
  if (!found) {
    throw new Error('no troop with ' + trait);
  }
  return { troop: found, count: 10 };
}
function receiversOf(effects, name) {
  return effects.filter(effect => effect.name === name).map(effect => effect.to.side + effect.to.index).sort().join(' ');
}
const plainMelee = { troop: data.troops.find(troop => troop.traits.length === 0 && !engine.isRanged(troop)), count: 10 };
check('there is a melee troop without traits', !!plainMelee.troop);
const nobody = new Array(6).fill(null);
const lineOfThree = [plainMelee, plainMelee, plainMelee];
function effectsOfBacker(trait) {
  return engine.layoutEffects([...lineOfThree, troopWith(trait), null, null], nobody, 3).effects;
}
check('Inspiring reaches its row and column', receiversOf(effectsOfBacker('Inspiring'), 'Inspired') === 'mine0');
check('and the whole row from the front', receiversOf(
  engine.layoutEffects([troopWith('Inspiring'), plainMelee, plainMelee, null, null, null], nobody, 3).effects, 'Inspired') === 'mine1 mine2');
check('Invigorating reaches the card in front', receiversOf(effectsOfBacker('Invigorating'), 'Invigorated') === 'mine0');
check('Enduring reaches its neighbours', receiversOf(
  engine.layoutEffects([plainMelee, troopWith('Enduring'), plainMelee, null, null, plainMelee], nobody, 3).effects, 'Endurance') === 'mine0 mine2');
const siphoner = troopWith('Siphoning Shot');
check('Siphoning Shot weakens the enemy column only', receiversOf(
  engine.layoutEffects([...lineOfThree, null, null, null], [null, null, null, null, siphoner, null], 3).effects, 'Siphoned') === 'mine1');
const facing = engine.layoutEffects([...lineOfThree, null, null, null], [null, plainMelee, null, null, null, null], 3);
check('troops without traits affect nobody', facing.effects.length === 0);
check('everyone in front attacks the only enemy', facing.targets.filter(target => target.from.side === 'mine' && target.to.index === 1).length === 3);

// ---------- sieges ----------
check('a siege engine stands in the centre', JSON.stringify([2, 3, 4].map(engine.siegeColumns)) === '[[0,1],[1],[1,2]]');
for (const column of engine.siegeColumns(4)) {
  const siegeIndex = engine.slotIndex(engine.BACK_ROW, column, 4);
  const siegeCards = engine.cardsForPower(pool, engine.formationPower(largeEnemy), 4, siegeIndex);
  const siegeLayout = engine.bestLayout(siegeCards, largeEnemy, 4, siegeIndex);
  check('the engine\'s place ' + (column + 1) + ' stays empty', siegeLayout.slots[siegeIndex] === null);
  check('and at most 7 places are used', siegeLayout.slots.filter(slot => slot).length <= 7);
  for (let cardCount = 1; cardCount <= roster.length; cardCount += 1) {
    const fewCards = engine.bestLayout(roster.slice(0, cardCount), largeEnemy, 4, siegeIndex);
    check('the place in front of it is used with ' + cardCount + ' cards', fewCards.slots[siegeIndex - 4] !== null);
  }
}
// Against this enemy the army loses the least Power with the place before the engine empty and two cards left out,
// which is what the search gave before that place had to be used.
const siegeArmy = [
  card('skeleton-spriggan', 22), card('faridun-tormentor', 21), card('shaman-kin', 20), card('karui-warrior', 25),
  card('faridun-javelineer', 22),
];
const siegeEnemy = [card('wardrum-kin', 8), card('twilight-order-priest', 18), card('feral-kin', 69), card('serpent-clan', 15)];
for (const column of engine.siegeColumns(2)) {
  const siegeIndex = engine.slotIndex(engine.BACK_ROW, column, 2);
  const label = 'a siege with the engine in place ' + (column + 1) + ' of 2: ';
  const found = engine.bestLayout(siegeArmy, siegeEnemy, 2, siegeIndex);
  const exact = bestScoreByTryingAll(siegeArmy, siegeEnemy, 2, siegeIndex);
  check(label + 'the place in front of it is used', found.slots[siegeIndex - 2] !== null);
  check(label + 'the battle is still won', found.result.won);
  check(label + 'the search comes within 1% of trying every layout', found.result.score >= exact * 0.99,
    found.result.score + ' of ' + exact);
}
// ---------- every place filled ----------
// A strong army against a weak enemy: the search leaves weak cards out unless told to fill every place.
const strongArmy = [
  card('gargoyle-demon', 776), card('bewitching-serpent', 1286), card('faridun-corpse-strider', 2059), card('azak-shaman', 324),
  card('faridun-plaguebringer', 935), card('faridun-butcher', 100), card('shaman-kin', 100), card('iron-thaumaturgist', 100),
  card('gemling-sniper', 100), card('wardrum-kin', 100),
];
const weakEnemy = [
  card('skeleton-spriggan', 445), card('gargoyle-demon', 492), card('cultist-archer', 377), card('quadrilla', 295),
  card('skeleton-spriggan', 803), card('skeleton-spriggan', 721), card('cultist-witch', 815), card('cultist-witch', 750),
];
function cardCount(slots) {
  return slots.filter(slot => slot !== null).length;
}
check('places stay empty when that loses less Power', cardCount(engine.bestLayout(strongArmy, weakEnemy, 4, 5).slots) < 7);
const filledSiege = engine.bestLayout(strongArmy, weakEnemy, 4, 5, true);
check('filling all places uses all 7 in a siege', cardCount(filledSiege.slots) === 7 && filledSiege.slots[5] === null);
check('and no card twice', new Set(filledSiege.slots.filter(slot => slot !== null)).size === 7);
check('and still wins', filledSiege.result.won);
check('filling all places uses all 8 without a siege', cardCount(engine.bestLayout(strongArmy, weakEnemy, 4, null, true).slots) === 8);
check('with too few troops it places every one', cardCount(engine.bestLayout(strongArmy.slice(0, 3), weakEnemy, 4, 5, true).slots) === 3);
check('a siege without troops leaves the field empty', engine.bestLayout([], largeEnemy, 4, 5).slots.every(slot => slot === null));

// ---------- a limit on the army's Power ----------
const weakEnemyPower = engine.formationPower(weakEnemy);
const strongArmyById = new Map(strongArmy.map(owned => [owned.troop.id, owned.count]));
for (const mostPower of [5, 60, 1000, weakEnemyPower - 1]) {
  for (const fillAllPlaces of [false, true]) {
    const label = 'at most ' + mostPower + ' Power' + (fillAllPlaces ? ', all places filled' : '') + ': ';
    const limited = engine.bestLayout(strongArmy, weakEnemy, 4, 5, fillAllPlaces, mostPower);
    const placed = limited.slots.filter(slot => slot !== null);
    const power = engine.formationPower(limited.slots);
    check(label + 'the layout keeps to it', power > 0 && power <= mostPower, String(power));
    check(label + 'no card has more troops than there are', placed.every(slot => slot.count >= 1 && slot.count <= strongArmyById.get(slot.troop.id)));
    check(label + 'the result is that layout\'s', limited.result.mine.startPower === power);
    if (fillAllPlaces && mostPower >= 1000) {
      check(label + 'it uses all 7', placed.length === 7);
    }
  }
}
check('a limit above the army changes nothing', JSON.stringify(engine.bestLayout(strongArmy, weakEnemy, 4, 5, false, 1e9))
  === JSON.stringify(engine.bestLayout(strongArmy, weakEnemy, 4, 5)));
check('a limit no troop fits leaves the field empty', engine.bestLayout(strongArmy, weakEnemy, 4, 5, true, 0).slots.every(slot => slot === null));

if (failures > 0) {
  console.log(failures + ' failed');
  process.exit(1);
}
console.log('all passed');

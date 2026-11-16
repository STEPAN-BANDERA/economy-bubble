// The Field battles tab's engine (Path of Exile 2, Conquerors of Wraeclast): what each troop is good and
// bad against, an estimate of how a battle between two formations goes, and a search for the best
// layout. Pure functions over public/data/army-poe2.json; nothing here draws or fetches, so
// scripts/test_army.mjs runs it in Node.
//
// What is the game's and what is ours:
// - From the game data: every troop's tags, Power, life, damage, traits and weaknesses, and the sizes of
//   the named effects (Inspired 50% more damage, Invigorated 100% more damage, Endurance 50% more life,
//   Siphoned 50% less life). Adjacent means the four neighbouring places; Aligned the whole row and column.
// - From the game's own screens: a side is two rows of two to four cards, row I in front, and a side's
//   Power is the sum of count × the troop's Power (checked on Threatened Village, 234, and Bandit Caravan, 346).
// - Ours, because GGG doesn't publish it: who attacks whom and how fast. The model gives every troop the
//   same attack speed, sends it at the nearest enemy card it can reach, and lets a whole card fight at
//   once. The player isn't in it, nor catapults, which only
//   shoot the gate, nor the boss, who waits behind it. ESTIMATES below holds the sizes we had to guess.
// So the matchups are facts and the battle's outcome is an estimate, good for comparing layouts.

import { DAMAGE_TYPE_LABEL, ELEMENTS } from './definitions.js';

export const FRONT_ROW = 0;
export const BACK_ROW = 1;
export const ROW_COUNT = 2;
export const FEWEST_COLUMNS = 2;
export const MOST_COLUMNS = 4;

const ESTIMATES = {
  // A Daze "prevents from taking actions", but not for how long or on how many. Counted low on purpose: at most
  // this share of a card's attacks is lost, and only when there are as many troops dazing as dazed.
  mostAttacksLostToDaze: 0.4,
  // "Reborn once" without saying with how much life, so half a life more rather than a whole one.
  rebornLifeFactor: 1.5,
  // How much more life and damage the enemy gets in the outcome the tab shows (expectedBattle). A player who ran
  // several battles reports winning, but less overwhelmingly than the estimate said (December 2026). They gave no
  // counts, so the size is a rough guess: replace it once troops left after real battles are known.
  enemyToughness: 1.25,
  // What the player kills alone, as a share of the enemy's whole life. It only ranks whom to attack first:
  // the same damage is tried on each card, and a card with less life than this dies whole.
  playerDamageShare: 0.1,
};

// Sizes the game states in its glossary and trait texts.
const DOUBLE_DAMAGE = 2;
const RESISTED_ELEMENT = 0.5;
const BLOCKED_RANGED_DAMAGE = 0.25;
const STURDY_PHYSICAL = 0.5;
const INTANGIBLE_PHYSICAL = 0.1;
const INSPIRED_DAMAGE = 1.5;
const INVIGORATED_DAMAGE = 2;
const ENDURANCE_LIFE = 1.5;
const SIPHONED_LIFE = 0.5;
const VAMPIRIC_PER_PLACEMENT = 0.2;
const UNLEASHED_FACTOR = 2;

// 'Fire Damage': 'fire' and 'Melee Fire Empowerment': 'fire', for each element. The game has no Cold empowerment so far.
const ELEMENT_OF_TRAIT = Object.fromEntries(ELEMENTS.map(element => [DAMAGE_TYPE_LABEL[element] + ' Damage', element]));
const ELEMENT_OF_EMPOWERMENT = Object.fromEntries(ELEMENTS.map(element => ['Melee ' + DAMAGE_TYPE_LABEL[element] + ' Empowerment', element]));
const TAG_OF_TRAIT = {
  'Effective against Beasts': 'Beast',
  'Effective against Undead': 'Undead',
  'Effective against Humans': 'Human',
  'Effective against Lightweight': 'Lightweight',
  'Effective against Gargantuan': 'Gargantuan',
};
// Traits whose size the game doesn't give, so the estimate leaves them out; the tab says so by name.
export const TRAITS_NOT_COUNTED = ['Lifesteal', 'Rejuvenation', 'Summons from Corpses', 'Explodes Corpses', 'Consecrates Corpses'];

// A duel this lopsided (at equal Power) counts as good or bad; anything between is an even match.
const CLEAR_ADVANTAGE = 1.5;

// The battle runs in steps in which no card loses more than this share of its starting life.
const LARGEST_LOSS_PER_STEP = 0.08;
const MOST_STEPS = 600;
const NOTHING_LEFT = 1e-6;

// The sizes in words, so that what the tab says can't drift from what the battle counts: 1.5 is "50% more", 0.1 "90% less".
function percentMore(factor) {
  return Math.round((factor - 1) * 100) + '% more';
}

function percentLess(factor) {
  return Math.round((1 - factor) * 100) + '% less';
}

export const ENEMY_TOUGHNESS_TEXT = percentMore(ESTIMATES.enemyToughness);

// ---------- one troop ----------
export function hasTrait(troop, trait) {
  return troop.traits.includes(trait);
}

// The Ezomyte Longbowman carries the Melee tag in the game data although it fires arrows at the
// back line, so its trait decides rather than its tag.
export function isRanged(troop) {
  return troop.tags.includes('Ranged') || hasTrait(troop, 'Targets Back Line');
}

function elementOf(troop) {
  for (const [trait, element] of Object.entries(ELEMENT_OF_TRAIT)) {
    if (hasTrait(troop, trait)) {
      return element;
    }
  }
  return null;
}

function damagePerAttack(troop) {
  if (hasTrait(troop, 'Hits Twice')) {
    return troop.damage * 2;
  }
  return troop.damage;
}

export function formationPower(slots) {
  let power = 0;
  for (const card of slots) {
    if (card) {
      power += card.count * card.troop.power;
    }
  }
  return power;
}

// ---------- an army as text ----------
// One line per stack, "44 Ezomyte Soldier" or "12 Ezomyte Soldier (Veteran)": readable, so a player can keep it in a note, share it or type it.
export function armyText(cards) {
  const lines = [];
  for (const card of cards) {
    lines.push(card.count + ' ' + card.troop.name + (card.isVeteran ? ' (Veteran)' : ''));
  }
  return lines.join('\n');
}

const VETERAN_WORD = /\(?\bveterans?\b\)?/i;

// Reads such text back: { cards, unread }. Lines or commas separate troops, the count may stand before or after
// the name, with or without an "x", and a troop named twice is added up, but never
// veterans with regulars: the game keeps those as two stacks. unread holds the parts that name no
// troop or no count, as typed, so the player sees what was left out. A count may be written as the game does, "128,330".
export function readArmyText(text, troops) {
  const troopByName = new Map();
  for (const troop of troops) {
    troopByName.set(troop.name.toLowerCase(), troop);
  }
  const cardByStack = new Map();
  const unread = [];
  for (const rawPart of withoutThousandsCommas(text).split(/[\n,;]+/)) {
    const part = rawPart.trim().replace(/\s+/g, ' ');
    if (part === '') {
      continue;
    }
    const entry = readArmyPart(part);
    const isVeteran = !!entry && VETERAN_WORD.test(entry.name);
    const troop = entry ? troopByName.get(entry.name.replace(VETERAN_WORD, '').trim().toLowerCase()) : undefined;
    if (!troop || entry.count < 1) {
      unread.push(part);
      continue;
    }
    const stack = troop.id + (isVeteran ? ' veteran' : '');
    const card = cardByStack.get(stack) || { troop, count: 0, isVeteran };
    card.count += entry.count;
    cardByStack.set(stack, card);
  }
  return { cards: [...cardByStack.values()], unread };
}

// Only a number that starts a part: in "Ezomyte Soldier 44,150 Ezomyte Cleaver" the comma separates two troops.
function withoutThousandsCommas(text) {
  return text.replace(/(^|[\n,;])([^\S\n]*)(\d{1,3}(?:,\d{3})+)(?=[^\S\n]*[^\s\d,;])/g, (whole, before, space, number) => before + space + number.replaceAll(',', ''));
}

function readArmyPart(part) {
  const countFirst = part.match(/^(\d+) ?(?:[x×] )?(.+)$/i);
  if (countFirst) {
    return { count: Number(countFirst[1]), name: countFirst[2] };
  }
  const countLast = part.match(/^(.+?):? (?:[x×] ?)?(\d+)$/i);
  if (countLast) {
    return { count: Number(countLast[2]), name: countLast[1] };
  }
  return null;
}

// ---------- matchups: facts from the game data ----------
// How one troop's damage fares against another: { factor, reasons }. Each reason is a short
// phrase in which the attacker is the subject ("deals double damage to Beasts").
export function matchup(attacker, defender) {
  const reasons = [];
  let factor = 1;
  if (hasTrait(attacker, 'Unholy Magic') && hasTrait(defender, 'Immunity to Unholy Magic')) {
    return { factor: 0, reasons: ['does nothing to it (immune to Unholy Magic)'] };
  }
  for (const [trait, tag] of Object.entries(TAG_OF_TRAIT)) {
    if (hasTrait(attacker, trait) && defender.tags.includes(tag)) {
      factor *= DOUBLE_DAMAGE;
      reasons.push('deals double damage to ' + tag + ' troops');
    }
  }
  const element = elementOf(attacker);
  if (element && defender.weakTo.includes(element)) {
    factor *= DOUBLE_DAMAGE;
    reasons.push('deals double damage with ' + element + ', its weakness');
  }
  if (element && defender.resists.includes(element)) {
    factor *= RESISTED_ELEMENT;
    reasons.push('deals half damage, it resists ' + element);
  }
  if (isPhysical(attacker) && hasTrait(defender, 'Intangible')) {
    factor *= INTANGIBLE_PHYSICAL;
    reasons.push('loses 90% of its physical damage to Intangible');
  } else if (isPhysical(attacker) && hasTrait(defender, 'Sturdy')) {
    factor *= STURDY_PHYSICAL;
    reasons.push('loses half its physical damage to Sturdy');
  }
  if (isRanged(attacker) && hasTrait(defender, 'Blocks Ranged Attacks')) {
    factor *= BLOCKED_RANGED_DAMAGE;
    reasons.push('loses 75% of its ranged damage to shields');
  }
  return { factor, reasons };
}

// Damage with no element and no Unholy Magic is taken as physical; the game data doesn't label it.
function isPhysical(troop) {
  return elementOf(troop) === null && !hasTrait(troop, 'Unholy Magic');
}

// How a troop does against another for the same Power: above 1 it wins. Two melee troops are compared by
// life × damage for their Power. A ranged troop fights from behind others, so its low life
// says little, and with one involved only the damage rules are compared.
export function duelRatio(troop, opponent) {
  const dealt = matchup(troop, opponent).factor;
  const taken = matchup(opponent, troop).factor;
  if (dealt === 0 || taken === 0) {
    if (dealt === taken) {
      return 1;
    }
    return taken === 0 ? Infinity : 0;
  }
  if (isRanged(troop) || isRanged(opponent)) {
    return dealt / taken;
  }
  return (dealt * strengthForPower(troop)) / (taken * strengthForPower(opponent));
}

function strengthForPower(troop) {
  return (troop.life * damagePerAttack(troop)) / (troop.power * troop.power);
}

// 'good', 'weak' or 'even', with the reasons from both directions. A troop the game's rules favour clearly counts
// as good unless it loses the duel clearly: the rules are the game's, the duel's weighing of life and damage is ours.
export function compareTroops(troop, opponent) {
  const ratio = duelRatio(troop, opponent);
  const dealt = matchup(troop, opponent);
  const taken = matchup(opponent, troop);
  const hasRuleAdvantage = dealt.factor >= CLEAR_ADVANTAGE * taken.factor && dealt.factor > 0;
  let verdict = 'even';
  if (ratio <= 1 / CLEAR_ADVANTAGE) {
    verdict = 'weak';
  } else if (ratio >= CLEAR_ADVANTAGE || hasRuleAdvantage) {
    verdict = 'good';
  }
  return { verdict, ratio, dealt, taken, hasRuleAdvantage };
}

// The troops of a pool that answer one enemy troop best, for the same Power: melee for the front row by
// the duel, ranged for the back row by the damage they get through. Melee troops the game's rules favour come
// before ones that only have better figures.
export function bestCounters(enemyTroop, pool, limit) {
  const front = [];
  const back = [];
  for (const troop of pool) {
    const comparison = compareTroops(troop, enemyTroop);
    if (isRanged(troop)) {
      const damageForPower = (comparison.dealt.factor * damagePerAttack(troop)) / troop.power;
      back.push({ troop, comparison, worth: damageForPower });
    } else {
      front.push({ troop, comparison, worth: comparison.ratio });
    }
  }
  front.sort((first, second) => {
    const firstIsSpecialist = isSpecialist(first.comparison);
    if (firstIsSpecialist !== isSpecialist(second.comparison)) {
      return firstIsSpecialist ? -1 : 1;
    }
    return second.worth - first.worth;
  });
  back.sort((first, second) => second.worth - first.worth);
  return { front: front.slice(0, limit), back: back.slice(0, limit) };
}

function isSpecialist(comparison) {
  return comparison.hasRuleAdvantage && comparison.verdict === 'good';
}

// ---------- formations ----------
// A formation is an array of ROW_COUNT × columns places, each null or { troop, count }: first row I from
// left to right, then row II. Both sides number their columns the same way, so column 0 faces column 0.
export function slotIndex(row, column, columns) {
  return row * columns + column;
}

function areAdjacent(first, second) {
  const rowDistance = Math.abs(first.row - second.row);
  const columnDistance = Math.abs(first.column - second.column);
  return rowDistance + columnDistance === 1;
}

function areAligned(first, second) {
  return first !== second && (first.row === second.row || first.column === second.column);
}

// Every card of a side as a fighter, with the effects its place in the formation gives it. Life is set once
// at the start; damage effects last as long as the card giving them (see damageOf).
function buildFighters(slots, columns) {
  const fighters = [];
  for (let index = 0; index < slots.length; index += 1) {
    const card = slots[index];
    if (!card || card.count <= 0) {
      continue;
    }
    fighters.push({
      index,
      row: Math.floor(index / columns),
      column: index % columns,
      troop: card.troop,
      count: card.count,
      ranged: isRanged(card.troop),
      thrown: hasTrait(card.troop, 'Thrown Weapon'),
      seeksBackLine: hasTrait(card.troop, 'Targets Back Line'),
      damage: damagePerAttack(card.troop),
      inspirers: [], motivators: [], invigorators: [], empowerers: [], spiritGuides: [], neighbours: [],
      lifeEach: card.troop.life,
      vampiricFactor: 1,
      toughness: 1,
      factors: new Map(),
    });
  }
  return fighters;
}

function linkAllies(fighters) {
  let vampiricPlacements = 0;
  for (const fighter of fighters) {
    if (hasTrait(fighter.troop, 'Vampiric')) {
      vampiricPlacements += 1;
    }
  }
  for (const fighter of fighters) {
    let hasEndurance = false;
    let isReborn = false;
    for (const ally of fighters) {
      if (areAdjacent(fighter, ally)) {
        fighter.neighbours.push(ally);
        hasEndurance = hasEndurance || hasTrait(ally.troop, 'Enduring');
        isReborn = isReborn || hasTrait(ally.troop, 'Rebirth');
        linkEmpowerment(fighter, ally);
      }
      if (areAligned(fighter, ally)) {
        linkAlignedSupport(fighter, ally);
      }
      const isBehind = ally.column === fighter.column && ally.row > fighter.row;
      if (isBehind && hasTrait(ally.troop, 'Invigorating')) {
        fighter.invigorators.push(ally);
      }
      if (isBehind && hasTrait(ally.troop, 'Spirit Guide')) {
        fighter.spiritGuides.push(ally);
      }
    }
    if (hasEndurance) {
      fighter.lifeEach *= ENDURANCE_LIFE;
    }
    if (isReborn) {
      fighter.lifeEach *= ESTIMATES.rebornLifeFactor;
    }
    if (hasTrait(fighter.troop, 'Vampiric')) {
      fighter.vampiricFactor = 1 + VAMPIRIC_PER_PLACEMENT * (vampiricPlacements - 1);
      fighter.lifeEach *= fighter.vampiricFactor;
    }
    if (hasTrait(fighter.troop, 'Unleashed') && fighter.neighbours.length === 0) {
      fighter.lifeEach *= UNLEASHED_FACTOR;
    }
  }
}

function linkEmpowerment(fighter, ally) {
  if (fighter.ranged) {
    return;
  }
  for (const [trait, element] of Object.entries(ELEMENT_OF_EMPOWERMENT)) {
    if (hasTrait(ally.troop, trait)) {
      fighter.empowerers.push({ ally, element });
    }
  }
}

function linkAlignedSupport(fighter, ally) {
  if (hasTrait(ally.troop, 'Inspiring')) {
    fighter.inspirers.push(ally);
  }
  if (hasTrait(ally.troop, 'Motivating')) {
    fighter.motivators.push(ally);
  }
}

// Aligned enemies of a siphoning troop are the ones in its column, the line that runs through both armies.
function isSiphonedBy(fighter, enemy) {
  return enemy.column === fighter.column && hasTrait(enemy.troop, 'Siphoning Shot');
}

function applySiphoning(fighters, enemies) {
  for (const fighter of fighters) {
    for (const enemy of enemies) {
      if (isSiphonedBy(fighter, enemy)) {
        fighter.lifeEach *= SIPHONED_LIFE;
        break;
      }
    }
  }
}

function makeTougher(fighters, toughness) {
  for (const fighter of fighters) {
    fighter.toughness = toughness;
    fighter.lifeEach *= toughness;
  }
}

function setStartingLife(fighters) {
  for (const fighter of fighters) {
    fighter.startingLife = fighter.lifeEach * fighter.count;
    fighter.life = fighter.startingLife;
  }
}

// ---------- the battle ----------
function isAlive(fighter) {
  return fighter.life > 0;
}

function anyAlive(fighters) {
  for (const fighter of fighters) {
    if (isAlive(fighter)) {
      return true;
    }
  }
  return false;
}

function isShielded(fighter, side) {
  if (fighter.row === FRONT_ROW) {
    return false;
  }
  for (const ally of side) {
    if (ally.row === FRONT_ROW && ally.column === fighter.column && isAlive(ally)) {
      return true;
    }
  }
  return false;
}

// The card a fighter attacks: the nearest column first, row I before row II. A back card can only be reached
// once the card in front of it has fallen, except by troops that target the back line. Null when the
// fighter has to wait: a melee troop in row II behind a standing card of its own side.
function targetOf(fighter, allies, enemies) {
  if (!fighter.ranged && !fighter.thrown && isShielded(fighter, allies)) {
    return null;
  }
  let best = null;
  let bestDistance = Infinity;
  for (const enemy of enemies) {
    if (!isAlive(enemy)) {
      continue;
    }
    if (!fighter.seeksBackLine && isShielded(enemy, enemies)) {
      continue;
    }
    const isPreferredRow = fighter.seeksBackLine ? enemy.row === BACK_ROW : enemy.row === FRONT_ROW;
    let distance = Math.abs(enemy.column - fighter.column) * 2;
    if (!isPreferredRow) {
      // A back-line troop turns to the front only when no back card is left.
      distance += fighter.seeksBackLine ? 100 : 1;
    }
    if (distance < bestDistance) {
      best = enemy;
      bestDistance = distance;
    }
  }
  return best;
}

function someAlive(fighters) {
  return fighters.length > 0 && anyAlive(fighters);
}

function matchupFactor(attacker, defender) {
  let factor = attacker.factors.get(defender);
  if (factor === undefined) {
    factor = matchup(attacker.troop, defender.troop).factor;
    attacker.factors.set(defender, factor);
  }
  return factor;
}

// Damage a card deals in one round of attacks with the troops it has left, before any Daze.
function damageOf(attacker, defender, attackers) {
  let damageEach = attacker.damage;
  for (const motivator of attacker.motivators) {
    if (isAlive(motivator)) {
      damageEach += motivator.troop.damage;
    }
  }
  let factor = matchupFactor(attacker, defender) * attacker.vampiricFactor * attacker.toughness;
  if (someAlive(attacker.inspirers)) {
    factor *= INSPIRED_DAMAGE;
  }
  if (someAlive(attacker.invigorators)) {
    factor *= INVIGORATED_DAMAGE;
  }
  if (hasTrait(attacker.troop, 'Unleashed') && !anyAlive(attacker.neighbours)) {
    factor *= UNLEASHED_FACTOR;
  }
  if (isEmpoweredAgainst(attacker, defender)) {
    factor *= DOUBLE_DAMAGE;
  }
  const isGuided = someAlive(defender.spiritGuides) && !hasTrait(defender.troop, 'Intangible');
  if (isGuided && isPhysical(attacker.troop)) {
    factor *= INTANGIBLE_PHYSICAL;
  }
  if (attacker.ranged && hasTrait(defender.troop, 'Blocks Ranged Attacks') && shieldIsBroken(defender, attackers)) {
    factor /= BLOCKED_RANGED_DAMAGE;
  }
  return (attacker.life / attacker.lifeEach) * damageEach * factor;
}

// Empowerment adds an element to a melee troop: it counts when the target is weak to it and the troop's
// own element hasn't already earned the same bonus.
function isEmpoweredAgainst(attacker, defender) {
  const ownElement = elementOf(attacker.troop);
  if (ownElement && defender.troop.weakTo.includes(ownElement)) {
    return false;
  }
  for (const { ally, element } of attacker.empowerers) {
    if (isAlive(ally) && defender.troop.weakTo.includes(element)) {
      return true;
    }
  }
  return false;
}

// Breaks Shields works on adjacent enemies: the cards a living breaker is fighting.
function shieldIsBroken(defender, attackers) {
  for (const attacker of attackers) {
    if (isAlive(attacker) && attacker.target === defender && hasTrait(attacker.troop, 'Breaks Shields')) {
      return true;
    }
  }
  return false;
}

// Noxious Poisons daze the melee troops in contact with them; Stupefying Swarms daze the nearest ranged card.
function isDazedBy(fighter, enemy) {
  if (hasTrait(fighter.troop, 'Unstoppable')) {
    return false;
  }
  const inContact = enemy.target === fighter || fighter.target === enemy;
  const dazesMelee = hasTrait(enemy.troop, 'Noxious Poisons') && !fighter.ranged && inContact;
  const dazesRanged = hasTrait(enemy.troop, 'Stupefying Swarms') && enemy.dazeTarget === fighter;
  return dazesMelee || dazesRanged;
}

// The share of a card's attacks it still makes.
function shareOfAttacksLeft(fighter, enemies) {
  let dazers = 0;
  for (const enemy of enemies) {
    if (!isAlive(enemy)) {
      continue;
    }
    if (isDazedBy(fighter, enemy)) {
      dazers += enemy.life / enemy.lifeEach;
    }
  }
  const troopsLeft = fighter.life / fighter.lifeEach;
  const dazedShare = Math.min(1, dazers / troopsLeft);
  return 1 - ESTIMATES.mostAttacksLostToDaze * dazedShare;
}

function nearestRanged(fighter, enemies) {
  let nearest = null;
  for (const enemy of enemies) {
    if (!enemy.ranged || !isAlive(enemy)) {
      continue;
    }
    if (!nearest || Math.abs(enemy.column - fighter.column) < Math.abs(nearest.column - fighter.column)) {
      nearest = enemy;
    }
  }
  return nearest;
}

function chooseTargets(side, enemies) {
  for (const fighter of side) {
    fighter.incoming = 0;
    fighter.target = isAlive(fighter) ? targetOf(fighter, side, enemies) : null;
    fighter.dazeTarget = null;
    if (isAlive(fighter) && hasTrait(fighter.troop, 'Stupefying Swarms')) {
      fighter.dazeTarget = nearestRanged(fighter, enemies);
    }
  }
}

function addDamage(side, enemies) {
  for (const fighter of side) {
    if (fighter.target) {
      fighter.target.incoming += damageOf(fighter, fighter.target, side) * shareOfAttacksLeft(fighter, enemies);
    }
  }
}

// How long the step may be so that no card loses more than LARGEST_LOSS_PER_STEP of its starting life.
function stepLength(fighters) {
  let length = Infinity;
  for (const fighter of fighters) {
    if (fighter.incoming > 0) {
      length = Math.min(length, (fighter.startingLife * LARGEST_LOSS_PER_STEP) / fighter.incoming);
    }
  }
  return length;
}

function takeDamage(fighters, length) {
  for (const fighter of fighters) {
    if (fighter.incoming > 0) {
      fighter.life -= fighter.incoming * length;
      if (fighter.life < fighter.startingLife * NOTHING_LEFT) {
        fighter.life = 0;
      }
    }
  }
}

// Both sides as fighters ready for the first attack, with every effect of their places.
function startingSides(mySlots, enemySlots, columns, enemyToughness) {
  const mine = buildFighters(mySlots, columns);
  const theirs = buildFighters(enemySlots, columns);
  linkAllies(mine);
  linkAllies(theirs);
  applySiphoning(mine, theirs);
  applySiphoning(theirs, mine);
  makeTougher(theirs, enemyToughness);
  setStartingLife(mine);
  setStartingLife(theirs);
  return { mine, theirs };
}

// Plays a battle out. Returns { won, score, mine, theirs }: for each side its Power at the start, the Power
// left standing, the Power lost for good and, per place, the share of the card that survived. The score
// orders layouts: any win beats any loss, wins by the least Power lost, losses by the most enemy Power killed.
// attackedIndex is the enemy place the player attacks at the start, for playerTargets below; null leaves the
// player out. enemyToughness multiplies the enemy's life and damage; 1 fights by the game's figures alone.
export function simulateBattle(mySlots, enemySlots, columns, attackedIndex = null, enemyToughness = 1) {
  const { mine, theirs } = startingSides(mySlots, enemySlots, columns, enemyToughness);
  if (attackedIndex !== null) {
    applyPlayerDamage(theirs, attackedIndex);
  }
  const everyone = [...mine, ...theirs];
  for (let step = 0; step < MOST_STEPS && anyAlive(mine) && anyAlive(theirs); step += 1) {
    chooseTargets(mine, theirs);
    chooseTargets(theirs, mine);
    addDamage(mine, theirs);
    addDamage(theirs, mine);
    const length = stepLength(everyone);
    if (length === Infinity) {
      break; // neither side can hurt the other
    }
    takeDamage(everyone, length);
  }
  return battleResult(sideResult(mine, mySlots.length), sideResult(theirs, enemySlots.length));
}

// The outcome to show a player, with the enemy as tough as real battles suggest. The layout search compares layouts
// with the plain figures instead: the same player found its layouts good.
export function expectedBattle(mySlots, enemySlots, columns, attackedIndex = null) {
  return simulateBattle(mySlots, enemySlots, columns, attackedIndex, ESTIMATES.enemyToughness);
}

// ---------- who affects whom ----------
// The effects at work as the battle starts, for the tab to draw: { effects, targets }. An effect is
// { kind, name, text, from, to }: kind is 'buff' or 'debuff', from and to are { side, index } with side 'mine' or
// 'enemy', and from equals to for a troop's effect on itself. targets lists whom each card attacks first, as
// { from, to }. Cards fall and targets change later in the battle, so both describe its first moments only.
export function layoutEffects(mySlots, enemySlots, columns) {
  const { mine, theirs } = startingSides(mySlots, enemySlots, columns, 1);
  chooseTargets(mine, theirs);
  chooseTargets(theirs, mine);
  const effects = [];
  addAllyEffects(effects, mine, 'mine');
  addAllyEffects(effects, theirs, 'enemy');
  addEnemyEffects(effects, mine, 'mine', theirs, 'enemy');
  addEnemyEffects(effects, theirs, 'enemy', mine, 'mine');
  const targets = [...firstTargets(mine, 'mine', 'enemy'), ...firstTargets(theirs, 'enemy', 'mine')];
  return { effects, targets };
}

// What an adjacent troop with the trait gives. Rejuvenation has no published size, so the estimate leaves it out,
// but the game still gives it.
const NEIGHBOUR_BUFFS = {
  Enduring: { name: 'Endurance', text: percentMore(ENDURANCE_LIFE) + ' life' },
  Rebirth: { name: 'Rebirth', text: 'reborn once' },
  Rejuvenation: { name: 'Rejuvenation', text: 'regenerates life (not in the estimate)' },
};

function addAllyEffects(effects, fighters, side) {
  for (const fighter of fighters) {
    const addBuff = (giver, name, text) => {
      effects.push({ kind: 'buff', name, text, from: { side, index: giver.index }, to: { side, index: fighter.index } });
    };
    for (const inspirer of fighter.inspirers) {
      addBuff(inspirer, 'Inspired', percentMore(INSPIRED_DAMAGE) + ' damage');
    }
    for (const invigorator of fighter.invigorators) {
      addBuff(invigorator, 'Invigorated', percentMore(INVIGORATED_DAMAGE) + ' damage');
    }
    for (const motivator of fighter.motivators) {
      addBuff(motivator, 'Motivated', '+' + motivator.troop.damage + ' damage per troop');
    }
    for (const { ally, element } of fighter.empowerers) {
      addBuff(ally, 'Empowered with ' + element, percentMore(DOUBLE_DAMAGE) + ' damage to troops weak to ' + element);
    }
    if (!hasTrait(fighter.troop, 'Intangible')) {
      for (const guide of fighter.spiritGuides) {
        addBuff(guide, 'Intangible', percentLess(INTANGIBLE_PHYSICAL) + ' physical damage taken');
      }
    }
    for (const neighbour of fighter.neighbours) {
      for (const [trait, buff] of Object.entries(NEIGHBOUR_BUFFS)) {
        if (hasTrait(neighbour.troop, trait)) {
          addBuff(neighbour, buff.name, buff.text);
        }
      }
    }
    if (hasTrait(fighter.troop, 'Vampiric')) {
      for (const ally of fighters) {
        if (ally !== fighter && hasTrait(ally.troop, 'Vampiric')) {
          addBuff(ally, 'Vampiric', percentMore(1 + VAMPIRIC_PER_PLACEMENT) + ' damage and life for each');
        }
      }
    }
    if (hasTrait(fighter.troop, 'Unleashed') && fighter.neighbours.length === 0) {
      addBuff(fighter, 'Unleashed', percentMore(UNLEASHED_FACTOR) + ' damage and life, no ally beside it');
    }
  }
}

function addEnemyEffects(effects, fighters, side, enemies, enemySide) {
  for (const fighter of fighters) {
    for (const enemy of enemies) {
      const addDebuff = (name, text) => {
        effects.push({ kind: 'debuff', name, text, from: { side: enemySide, index: enemy.index }, to: { side, index: fighter.index } });
      };
      if (isSiphonedBy(fighter, enemy)) {
        addDebuff('Siphoned', percentLess(SIPHONED_LIFE) + ' life');
      }
      if (isDazedBy(fighter, enemy)) {
        addDebuff('Dazed', 'loses some of its attacks');
      }
      if (hasTrait(fighter.troop, 'Blocks Ranged Attacks') && shieldIsBroken(fighter, [enemy])) {
        addDebuff('Shields broken', 'no longer blocks ranged damage');
      }
    }
  }
}

function firstTargets(fighters, side, enemySide) {
  const targets = [];
  for (const fighter of fighters) {
    if (fighter.target) {
      targets.push({ from: { side, index: fighter.index }, to: { side: enemySide, index: fighter.target.index } });
    }
  }
  return targets;
}

function applyPlayerDamage(enemies, attackedIndex) {
  let enemyLife = 0;
  for (const enemy of enemies) {
    enemyLife += enemy.startingLife;
  }
  for (const enemy of enemies) {
    if (enemy.index === attackedIndex) {
      enemy.life = Math.max(0, enemy.life - enemyLife * ESTIMATES.playerDamageShare);
    }
  }
}

// Which enemy cards the player should attack first, best first: { index, card, gain, powerSaved, enemyPowerCut,
// turnsIntoWin }. Each card in turn takes the same damage from the player, and the battle that improves most
// names the best target. Archers and casters tend to win: little life, much damage, and out of the troops' reach.
export function playerTargets(mySlots, enemySlots, columns) {
  const without = expectedBattle(mySlots, enemySlots, columns);
  const targets = [];
  for (let index = 0; index < enemySlots.length; index += 1) {
    const card = enemySlots[index];
    if (!card || card.count <= 0) {
      continue;
    }
    const helped = expectedBattle(mySlots, enemySlots, columns, index);
    targets.push({
      index,
      card,
      gain: helped.score - without.score,
      powerSaved: without.mine.powerLost - helped.mine.powerLost,
      enemyPowerCut: without.theirs.powerLeft - helped.theirs.powerLeft,
      turnsIntoWin: helped.won && !without.won,
    });
  }
  targets.sort((first, second) => second.gain - first.gain);
  return targets;
}

// Healers and troops that raise the dead matter more than the estimate shows, because the game doesn't
// say how much they heal or raise.
export const UNCOUNTED_SUPPORT = { Rejuvenation: 'heals its neighbours', 'Summons from Corpses': 'raises minions from the dead' };

function sideResult(fighters, slotCount) {
  const survivingShares = new Array(slotCount).fill(null);
  let startPower = 0;
  let powerLeft = 0;
  let powerLost = 0;
  for (const fighter of fighters) {
    const share = fighter.life / fighter.startingLife;
    const cardPower = fighter.count * fighter.troop.power;
    survivingShares[fighter.index] = share;
    startPower += cardPower;
    powerLeft += cardPower * share;
    powerLost += cardPower * shareLostForGood(fighter.troop, share);
  }
  return { startPower, powerLeft, powerLost, survivingShares };
}

function shareLostForGood(troop, survivingShare) {
  if (hasTrait(troop, 'Martyr')) {
    return 1;
  }
  if (hasTrait(troop, 'Undying')) {
    return 0;
  }
  return 1 - survivingShare;
}

function battleResult(mine, theirs) {
  const won = theirs.powerLeft === 0 && mine.powerLeft > 0;
  let score;
  if (theirs.startPower === 0) {
    score = 0;
  } else if (won) {
    score = 1 + theirs.startPower / (theirs.startPower + mine.powerLost);
  } else {
    score = 1 - theirs.powerLeft / theirs.startPower;
  }
  return { won, score, mine, theirs };
}

// ---------- the search ----------
// The best layout found for a list of cards ({ troop, count }), each placed at most once: cards are added
// one at a time where they help most, then single moves (swap two places, trade a placed card for one left
// out, take one out) are tried until none helps. It's a climb, not a proof, so it starts twice: from an
// empty field and from every place filled with the strongest cards. siegeIndex is the place a siege engine
// takes, which stays empty; null when the battle has none. The front place before the engine is always used:
// a troop there covers nobody, so the score alone would sometimes leave it empty to save that troop's Power. Which
// troop stands there is decided by the battle like any other place, with nothing added for guarding the engine.
// With fillAllPlaces no place is left empty while there is a card for it, even where the estimate would rather
// keep a weak card out of the battle.
// mostPower is the most Power the layout may have. Cards that come to more are fielded in part (see fittedToPower), so
// the layout returned can hold fewer troops of a card than it was given, and fewer cards than places when even one troop
// on each is too much.
export function bestLayout(cards, enemySlots, columns, siegeIndex = null, fillAllPlaces = false, mostPower = Infinity) {
  const places = openPlaces(columns, siegeIndex);
  const limits = {
    usedPlace: siegeIndex === null ? null : siegeIndex - columns,
    fewestCards: fillAllPlaces ? Math.min(cards.length, places.length) : 0,
    mostPower,
  };
  const starts = [greedyStart(cards, enemySlots, columns, places, mostPower), strongestStart(cards, columns, places, mostPower)];
  let best = null;
  for (const start of starts) {
    const filledStart = withPlaceUsed(start, cards, enemySlots, columns, places, limits);
    const climbed = climb(filledStart, cards, enemySlots, columns, places, limits);
    if (!best || climbed.result.score > best.result.score) {
      best = climbed;
    }
  }
  return { slots: fittedToPower(best.slots, mostPower), result: best.result };
}

// The same layout with at most mostPower: unchanged when it has no more than that. Otherwise the Power is shared equally
// between the cards, and what a small card doesn't need goes to the larger ones. Every card keeps at least one troop;
// null when even that is too much.
function fittedToPower(slots, mostPower) {
  if (formationPower(slots) <= mostPower) {
    return slots;
  }
  const smallestFirst = [];
  let powerOfOneEach = 0;
  for (let index = 0; index < slots.length; index += 1) {
    if (slots[index]) {
      smallestFirst.push({ index, card: slots[index] });
      powerOfOneEach += slots[index].troop.power;
    }
  }
  if (powerOfOneEach > mostPower) {
    return null;
  }
  smallestFirst.sort((first, second) => first.card.count * first.card.troop.power - second.card.count * second.card.troop.power);
  const fitted = slots.slice();
  let powerLeft = mostPower;
  let cardsLeft = smallestFirst.length;
  let keptForOthers = powerOfOneEach; // one troop of every card still to come
  for (const { index, card } of smallestFirst) {
    keptForOthers -= card.troop.power;
    const share = Math.min(powerLeft / cardsLeft, powerLeft - keptForOthers);
    const count = Math.min(card.count, Math.max(1, Math.floor(share / card.troop.power)));
    fitted[index] = { ...card, count };
    powerLeft -= count * card.troop.power;
    cardsLeft -= 1;
  }
  return fitted;
}

// The battle of a layout the search is trying, with its cards cut to the Power allowed; null when they can't be.
function battleWithinPower(slots, enemySlots, columns, mostPower) {
  const fitted = fittedToPower(slots, mostPower);
  if (!fitted) {
    return null;
  }
  return simulateBattle(fitted, enemySlots, columns);
}

function emptySlots(columns) {
  return new Array(ROW_COUNT * columns).fill(null);
}

// The columns a siege engine can stand in: it takes a centre place of the back row (a player's report,
// December 2026; seen on four-wide fields, where that is the second or third place). The same player reports that
// it can't be destroyed and only shoots the enemy's gate, once the player nears it, never troops. So the battle
// leaves it out and guarding it is no goal of the search, although some guides say to protect it. The front place
// before it is still a place for troops (see bestLayout).
export function siegeColumns(columns) {
  const leftCentre = Math.floor((columns - 1) / 2);
  const rightCentre = Math.floor(columns / 2);
  if (leftCentre === rightCentre) {
    return [leftCentre];
  }
  return [leftCentre, rightCentre];
}

// The places troops can take, front row first.
function openPlaces(columns, siegeIndex) {
  const places = [];
  for (let index = 0; index < ROW_COUNT * columns; index += 1) {
    if (index !== siegeIndex) {
      places.push(index);
    }
  }
  return places;
}

function cardsLeftOut(cards, slots) {
  return cards.filter(card => !slots.includes(card));
}

// Every place is filled, even when the next card alone doesn't help: a front card may only pay off once
// there is an archer behind it. The climb takes out the cards that never do.
function greedyStart(cards, enemySlots, columns, places, mostPower) {
  let slots = emptySlots(columns);
  for (let placed = 0; placed < places.length; placed += 1) {
    let score = -Infinity;
    let bestSlots = null;
    for (const card of cardsLeftOut(cards, slots)) {
      for (const index of places) {
        if (slots[index]) {
          continue;
        }
        const candidate = slots.slice();
        candidate[index] = card;
        const battle = battleWithinPower(candidate, enemySlots, columns, mostPower);
        if (battle && battle.score > score) {
          score = battle.score;
          bestSlots = candidate;
        }
      }
    }
    if (!bestSlots) {
      break;
    }
    slots = bestSlots;
  }
  return slots;
}

function strongestStart(cards, columns, places, mostPower) {
  const slots = emptySlots(columns);
  const strongestFirst = cards.slice().sort((first, second) => second.count * second.troop.power - first.count * first.troop.power);
  const chosen = [];
  let powerOfOneEach = 0;
  for (const card of strongestFirst) {
    if (chosen.length < places.length && powerOfOneEach + card.troop.power <= mostPower) {
      chosen.push(card);
      powerOfOneEach += card.troop.power;
    }
  }
  const melee = chosen.filter(card => !isRanged(card.troop));
  const ranged = chosen.filter(card => isRanged(card.troop));
  const inOrder = [...melee, ...ranged];
  for (let index = 0; index < inOrder.length; index += 1) {
    slots[places[index]] = inOrder[index];
  }
  return slots;
}

// The layout with a card in limits.usedPlace: unchanged when it has one already (or usedPlace is null), otherwise
// the best single move that puts a card there, from the cards left out or from another place.
function withPlaceUsed(slots, cards, enemySlots, columns, places, limits) {
  if (limits.usedPlace === null || slots[limits.usedPlace]) {
    return slots;
  }
  let bestSlots = slots; // stays when there is no card at all
  let bestScore = -Infinity;
  for (const candidate of singleMoves(slots, cards, places, limits)) {
    const battle = battleWithinPower(candidate, enemySlots, columns, limits.mostPower);
    if (battle && battle.score > bestScore) {
      bestSlots = candidate;
      bestScore = battle.score;
    }
  }
  return bestSlots;
}

function climb(start, cards, enemySlots, columns, places, limits) {
  let slots = start;
  let result = battleWithinPower(slots, enemySlots, columns, limits.mostPower);
  for (;;) {
    let bestSlots = null;
    let bestResult = result;
    for (const candidate of singleMoves(slots, cards, places, limits)) {
      const candidateResult = battleWithinPower(candidate, enemySlots, columns, limits.mostPower);
      if (candidateResult && candidateResult.score > bestResult.score + NOTHING_LEFT) {
        bestSlots = candidate;
        bestResult = candidateResult;
      }
    }
    if (!bestSlots) {
      return { slots, result };
    }
    slots = bestSlots;
    result = bestResult;
  }
}

// Whether a layout keeps to the search's limits: { usedPlace, fewestCards, mostPower }, the place that must hold a card
// (null for none) and how many cards must be on the field. The Power is seen to by battleWithinPower. When it allows
// fewer cards than fewestCards, a move must not leave fewer than the layout before it (cardsBefore) had.
function keepsToLimits(slots, limits, cardsBefore) {
  if (limits.usedPlace !== null && slots[limits.usedPlace] === null) {
    return false;
  }
  return cardsOnField(slots) >= Math.min(limits.fewestCards, cardsBefore);
}

function cardsOnField(slots) {
  return slots.filter(card => card !== null).length;
}

// Every layout one move away that keeps to the limits.
function singleMoves(slots, cards, places, limits) {
  const moves = [];
  for (const first of places) {
    for (const second of places) {
      if (first < second && slots[first] !== slots[second]) {
        const swapped = slots.slice();
        swapped[first] = slots[second];
        swapped[second] = slots[first];
        moves.push(swapped);
      }
    }
  }
  const replacements = [...cardsLeftOut(cards, slots), null];
  for (const index of places) {
    for (const replacement of replacements) {
      if (slots[index] !== replacement) {
        const traded = slots.slice();
        traded[index] = replacement;
        moves.push(traded);
      }
    }
  }
  const cardsBefore = cardsOnField(slots);
  return moves.filter(move => keepsToLimits(move, limits, cardsBefore));
}

// For a player who wants to know what to recruit: one card of every troop in the pool, each worth an equal
// share of the Power to spend, so the search picks the kinds of troops and not just the biggest card.
export function cardsForPower(pool, totalPower, columns, siegeIndex = null) {
  const powerPerCard = totalPower / openPlaces(columns, siegeIndex).length;
  const cards = [];
  for (const troop of pool) {
    const count = Math.floor(powerPerCard / troop.power);
    if (count > 0) {
      cards.push({ troop, count });
    }
  }
  return cards;
}

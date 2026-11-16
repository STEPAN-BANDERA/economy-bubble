// Tests for the Field battles tab's screenshot reader (public/armyscreenshot.js), on windows drawn here from the same
// portraits and digits (public/data/army-portraits-poe2.json): real screenshots are the game's art, so none is in the
// repo. These show that cards are found, named, counted and placed, and that a doubtful one is marked; how well the
// reader copes with a real screen was checked by hand (docs/files.md).
//   npm run test:army
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const { prepareReader, readScreenshot } = await import(pathToFileURL(path.join(root, 'public', 'armyscreenshot.js')).href);

function loadData(name) {
  return JSON.parse(fs.readFileSync(path.join(root, 'public', 'data', name), 'utf8'));
}
const portraitData = loadData('army-portraits-poe2.json');
const troops = loadData('army-poe2.json').troops;
const reader = prepareReader(portraitData, troops);
const powerById = new Map(troops.map(troop => [troop.id, troop.power]));

let failures = 0;
function check(label, ok, detail = '') {
  if (ok) {
    console.log('ok   ' + label);
  } else {
    failures += 1;
    console.log('FAIL ' + label + (detail === '' ? '' : ': ' + detail));
  }
}

// ---------- drawing a window ----------
// A fixed sequence, so every run draws the same speckled ground.
let randomState = 7;
function random() {
  randomState = (randomState * 16807) % 2147483647;
  return randomState / 2147483647;
}

function blankScreen(width, height) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let index = 0; index < data.length; index += 4) {
    const shade = 14 + random() * 12;
    data.set([shade + 4, shade, shade - 4, 255], index);
  }
  return { width, height, data };
}

function paint(screen, x, y, colour) {
  if (x >= 0 && y >= 0 && x < screen.width && y < screen.height) {
    screen.data.set(colour, (y * screen.width + x) * 4);
  }
}

// A value between the cells of a small grid, so that it can be drawn larger.
function between(valueAt, columns, rows, x, y) {
  const column = Math.max(0, Math.min(columns - 1.001, x - 0.5));
  const row = Math.max(0, Math.min(rows - 1.001, y - 0.5));
  const left = Math.floor(column);
  const top = Math.floor(row);
  const shareX = column - left;
  const shareY = row - top;
  const right = Math.min(columns - 1, left + 1);
  const below = Math.min(rows - 1, top + 1);
  return (valueAt(left, top) * (1 - shareX) + valueAt(right, top) * shareX) * (1 - shareY)
    + (valueAt(left, below) * (1 - shareX) + valueAt(right, below) * shareX) * shareY;
}

function drawText(screen, text, centreX, centreY, textSize, colour) {
  const glyphs = portraitData.glyphs;
  const cell = textSize / glyphs.cellsPerEm;
  let totalColumns = 0;
  for (const character of text) {
    totalColumns += glyphs.characters[character].columns;
  }
  let left = centreX - (totalColumns * cell) / 2;
  const top = centreY - (glyphs.rows * cell) / 2;
  for (const character of text) {
    const { columns, pixels } = glyphs.characters[character];
    const bytes = Buffer.from(pixels, 'base64');
    for (let y = Math.floor(top); y < top + glyphs.rows * cell; y += 1) {
      for (let x = Math.floor(left); x < left + columns * cell; x += 1) {
        const glyphX = (x + 0.5 - left) / cell;
        const glyphY = (y + 0.5 - top) / cell;
        if (glyphX < 0 || glyphY < 0 || glyphX > columns || glyphY > glyphs.rows) {
          continue;
        }
        const strength = between((column, row) => bytes[row * columns + column], columns, glyphs.rows, glyphX, glyphY) / 255;
        if (strength > 0.1) {
          paint(screen, x, y, [...colour.map(value => value * strength + 12), 255]);
        }
      }
    }
    left += columns * cell;
  }
}

// The game shrinks a number too wide for its box.
function countTextSize(text, width) {
  let columns = 0;
  for (const character of text) {
    columns += portraitData.glyphs.characters[character].columns;
  }
  return Math.min(width * 0.87 * 0.2, (width * 0.405 * portraitData.glyphs.cellsPerEm) / columns);
}

function drawCard(screen, id, count, left, top, width) {
  const bytes = Buffer.from(portraitData.portraits[id], 'base64');
  const { columns, rows } = portraitData;
  const height = width * 0.87;
  for (let y = Math.round(top); y < top + height; y += 1) {
    for (let x = Math.round(left); x < left + width; x += 1) {
      const portraitX = ((x - left) / width) * columns * 0.93 + columns * 0.035;
      const portraitY = ((y - top) / height) * rows * 0.62 + rows * 0.13;
      const colour = [0, 1, 2].map(channel => between((column, row) => bytes[(row * columns + column) * 3 + channel], columns, rows, portraitX, portraitY));
      const isInBox = Math.abs(x - left - width / 2) < width * 0.2 && Math.abs(y - top - height * 0.835) < height * 0.1;
      paint(screen, x, y, isInBox ? [12, 12, 12, 255] : [...colour, 255]);
    }
  }
  const text = count > 9999 ? count.toLocaleString('en-US') : String(count);
  drawText(screen, text, left + width / 2, top + height * 0.835, countTextSize(text, width), [225, 225, 215]);
}

// A veteran's chevron, pale gold, in the card's top left corner.
function drawChevron(screen, left, top, width) {
  for (let x = Math.round(left + width * 0.035); x < left + width * 0.23; x += 1) {
    const across = (x - left - width * 0.035) / (width * 0.195);
    const armTop = top + width * (0.075 + 0.065 * (1 - Math.abs(2 * across - 1)));
    for (let y = Math.round(armTop); y < armTop + width * 0.065; y += 1) {
      paint(screen, x, y, [222, 200, 140, 255]);
    }
  }
}

// cards: rows from the top, each a list of [id, count, 'veteran' or nothing] or null. The title stands above, and after it the Power.
function drawWindow(screen, rows, left, top, width, printedPower, isEnemy) {
  rows.forEach((row, rowIndex) => {
    row.forEach((card, columnIndex) => {
      if (card) {
        drawCard(screen, card[0], card[1], left + columnIndex * width * 1.096, top + rowIndex * width * 0.94, width);
        if (card[2] === 'veteran') {
          drawChevron(screen, left + columnIndex * width * 1.096, top + rowIndex * width * 0.94, width);
        }
      }
    });
  });
  const height = width * 0.87;
  if (isEnemy) {
    for (let x = Math.round(left + width * 0.3); x < left + width * 1.4; x += 2) {
      for (let y = Math.round(top - height * 0.4); y < top - height * 0.25; y += 1) {
        paint(screen, x, y, [150, 80, 92, 255]);
      }
    }
  }
  if (printedPower) {
    drawText(screen, printedPower, left + width * 2.2, top - height * 0.33, height * 0.27, [235, 230, 215]);
  }
}

function powerOf(rows) {
  let power = 0;
  for (const card of rows.flat()) {
    power += card ? card[1] * powerById.get(card[0]) : 0;
  }
  return power;
}

function withComma(number) {
  return number.toLocaleString('en-US');
}

function readsAs(group, rows) {
  const wanted = [];
  rows.forEach((row, rowIndex) => row.forEach((card, column) => {
    if (card) {
      wanted.push(rowIndex + '/' + column + ' ' + card[1] + ' ' + card[0]);
    }
  }));
  const found = (group?.cards ?? []).map(card => card.row + '/' + card.column + ' ' + card.count + ' ' + card.id);
  return { ok: found.join() === wanted.join(), detail: found.join(', ') };
}

// ---------- the checks ----------
check('every troop has a portrait', troops.every(troop => portraitData.portraits[troop.id]));

// The back row stands on top in the mission window, with an empty place.
const ENEMY = [
  [['faridun-spearwoman', 14], ['faridun-javelineer', 9], null],
  [['faridun-javelineer', 19], ['faridun-heavy-infantry', 12], ['faridun-butcher', 4]],
];
const ARMY = [
  [['ezomyte-cleaver', 44], ['ezomyte-soldier', 150], ['ezomyte-sharpshooter', 43], ['hedge-knight', 14]],
  [['winged-horror', 238], ['cultist-archer', 12], ['twilight-order-priest', 7], ['karui-warrior', 66]],
];

for (const [screenWidth, screenHeight] of [[1200, 675], [1920, 1080]]) {
  const size = screenWidth + ' x ' + screenHeight;
  const cardWidth = screenHeight * 0.0859;

  const mission = blankScreen(screenWidth, screenHeight);
  drawWindow(mission, ENEMY, screenWidth * 0.41, screenHeight * 0.5, cardWidth, withComma(powerOf(ENEMY)), true);
  const enemyGroups = readScreenshot(mission, reader);
  const enemyRead = readsAs(enemyGroups[0], ENEMY);
  check(size + ': the enemy\'s cards, with an empty place', enemyGroups.length === 1 && enemyRead.ok, enemyRead.detail);
  check(size + ': known as the enemy\'s, three wide', enemyGroups[0]?.side === 'enemy' && enemyGroups[0]?.columnCount === 3);
  check(size + ': their Power agrees with the window', enemyGroups[0]?.isPowerConfirmed === true);

  const army = blankScreen(screenWidth, screenHeight);
  drawWindow(army, ARMY, screenWidth * 0.27, screenHeight * 0.35, cardWidth, withComma(powerOf(ARMY)), false);
  const armyGroups = readScreenshot(army, reader);
  const armyRead = readsAs(armyGroups[0], ARMY);
  check(size + ': the army\'s cards, three-digit counts too', armyGroups.length === 1 && armyRead.ok, armyRead.detail);
  check(size + ': known as the player\'s, Power agrees', armyGroups[0]?.side === 'mine' && armyGroups[0]?.isPowerConfirmed === true);
}

// The same troops as regulars and as veterans, on grounds of every colour.
const RANKS = [
  [['azak-mauler', 360], ['azak-mauler', 347, 'veteran'], ['ezomyte-soldier', 50, 'veteran'], ['ezomyte-soldier', 44]],
  [['skulking-ghoul', 100], ['skulking-ghoul', 90, 'veteran'], ['faridun-spearwoman', 14, 'veteran'], ['karui-warrior', 12, 'veteran']],
];
for (const cardWidth of [58, 124]) {
  const ranks = blankScreen(Math.round(cardWidth * 5), Math.round(cardWidth * 2.6));
  drawWindow(ranks, RANKS, cardWidth * 0.3, cardWidth * 0.4, cardWidth, null, false);
  const cards = readScreenshot(ranks, reader)[0]?.cards ?? [];
  const found = cards.map(card => card.count + (card.isVeteran ? ' veteran' : '')).join();
  check('veterans told from regulars, cards ' + cardWidth + ' wide', found === RANKS.flat().map(card => card[1] + (card[2] ? ' veteran' : '')).join(), found);
}

// Counts of five and six digits, as garrisons have them, beside short ones.
const GARRISON = [
  [['ngamahu-ravager', 46036], ['ngamahu-ravager', 31338], ['spearfisher', 93625], ['spearfisher', 128330]],
  [['tasalio-trawler', 119071], ['blackbark-demolisher', 55618], ['primal-spirit', 109294], ['karui-warrior', 740]],
];
for (const cardWidth of [98.5, 140]) {
  const garrison = blankScreen(Math.round(cardWidth * 5), Math.round(cardWidth * 2.8));
  drawWindow(garrison, GARRISON, cardWidth * 0.3, cardWidth * 0.6, cardWidth, withComma(powerOf(GARRISON)), true);
  const garrisonGroups = readScreenshot(garrison, reader);
  const garrisonRead = readsAs(garrisonGroups[0], GARRISON);
  check('counts up to six digits, cards ' + cardWidth + ' wide', garrisonGroups.length === 1 && garrisonRead.ok, garrisonRead.detail);
  check('and their Power agrees, cards ' + cardWidth + ' wide', garrisonGroups[0]?.isPowerConfirmed === true);
}

const wrongPower = blankScreen(1200, 675);
drawWindow(wrongPower, ENEMY, 490, 340, 58, '982', true);
check('a Power the cards can\'t add up to isn\'t confirmed', readScreenshot(wrongPower, reader)[0]?.isPowerConfirmed === false);

const cutOut = blankScreen(420, 220);
drawWindow(cutOut, ARMY, 20, 30, 84, null, false);
const cutOutRead = readsAs(readScreenshot(cutOut, reader)[0], ARMY);
check('a cut-out of the cards alone, at an unknown size', cutOutRead.ok, cutOutRead.detail);

check('a picture without cards gives none', readScreenshot(blankScreen(800, 450), reader).length === 0);

if (failures > 0) {
  console.log(failures + ' failed');
  process.exit(1);
}
console.log('all passed');

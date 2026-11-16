// Tests for the Expedition runes tab's screenshot reader (public/runescreenshot.js), on book pages drawn here from the
// same rune and letter shapes (public/data/expedition-rune-shapes-poe2.json): real screenshots are the game's art, so
// none is in the repo. Every combination the game has is drawn once and must be read back. How well the reader copes
// with a real screen was checked by hand (docs/files.md).
//   npm run test:runes
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { isMainThread, parentPort, Worker, workerData } from 'worker_threads';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const { prepareRuneReader, readRuneScreenshot, rewardText } = await import(pathToFileURL(path.join(root, 'public', 'runescreenshot.js')).href);

function loadData(name) {
  return JSON.parse(fs.readFileSync(path.join(root, 'public', 'data', name), 'utf8'));
}
const shapeData = loadData('expedition-rune-shapes-poe2.json');
const { recipes } = loadData('expedition-runes-poe2.json');
const reader = prepareRuneReader(shapeData, recipes);

let failures = 0;
function check(label, ok, detail = '') {
  if (ok) {
    console.log('ok   ' + label);
  } else {
    failures += 1;
    console.log('FAIL ' + label + (detail === '' ? '' : ': ' + detail));
  }
}

// ---------- drawing a page ----------
// Pixels at 1080p, measured on the game's window; everything scales with the screen's height.
const TILE = 33;
const STEP = 40.5;
const LINE_STEP = 81;
const FIRST_X = 73;
const FIRST_Y = 171;
const TEXT_RIGHT = 536;
const TEXT_EM = 18.85;
const LINES_PER_PAGE = 7;
const BOOK = { left: 45, top: 145, right: 550, bottom: 730 };
const PAPER = [222, 205, 172];
const BLACK_INK = [35, 25, 25];
const PURPLE_INK = [95, 35, 165];
const GOLD_INK = [235, 200, 45];
const FRAME = [130, 65, 45];

// A fixed sequence, so every run draws the same speckled ground.
let randomState = 7;
function random() {
  randomState = (randomState * 16807) % 2147483647;
  return randomState / 2147483647;
}

function blankScreen(width, height) {
  const scale = height / 1080;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const isBook = x >= BOOK.left * scale && x < BOOK.right * scale && y >= BOOK.top * scale && y < BOOK.bottom * scale;
      const shade = (isBook ? 150 : 30) + random() * 24;
      data.set([shade + 8, shade, shade - 12, 255], (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

function blend(screen, x, y, colour, strength) {
  if (x < 0 || y < 0 || x >= screen.width || y >= screen.height) {
    return;
  }
  const index = (y * screen.width + x) * 4;
  for (let channel = 0; channel < 3; channel += 1) {
    screen.data[index + channel] = screen.data[index + channel] * (1 - strength) + colour[channel] * strength;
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
  return (valueAt(left, top) * (1 - shareX) + valueAt(left + 1, top) * shareX) * (1 - shareY)
    + (valueAt(left, top + 1) * (1 - shareX) + valueAt(left + 1, top + 1) * shareX) * shareY;
}

function drawTile(screen, rune, centreX, centreY, size) {
  const bytes = Buffer.from(shapeData.shapes[rune], 'base64');
  const { cells } = shapeData;
  const ink = rune === 'Opulent' ? GOLD_INK : [BLACK_INK, PURPLE_INK][['Power', 'Bond', 'Time', 'Life', 'Death'].includes(rune) ? 1 : 0];
  const left = centreX - size / 2;
  const top = centreY - size / 2;
  for (let y = Math.floor(top); y < top + size; y += 1) {
    for (let x = Math.floor(left); x < left + size; x += 1) {
      const cellX = ((x + 0.5 - left) / size) * cells;
      const cellY = ((y + 0.5 - top) / size) * cells;
      const isFrame = Math.min(cellX, cellY, cells - cellX, cells - cellY) < 0.7;
      blend(screen, x, y, isFrame ? FRAME : PAPER, 0.9);
      if (!isFrame) {
        blend(screen, x, y, ink, between((column, row) => bytes[row * cells + column], cells, cells, cellX, cellY) / 255);
      }
    }
  }
}

function drawReward(screen, text, right, centreY, textSize) {
  const { characters, cellsPerEm, rows } = shapeData.glyphs;
  const cell = textSize / cellsPerEm;
  let left = right;
  for (const character of text) {
    left -= characters[character].advance * cell;
  }
  const top = centreY - (rows * cell) / 2;
  for (const character of text) {
    const { columns, pixels, advance } = characters[character];
    const bytes = Buffer.from(pixels, 'base64');
    for (let y = Math.floor(top); y < top + rows * cell; y += 1) {
      for (let x = Math.floor(left); x < left + columns * cell; x += 1) {
        const glyphX = (x + 0.5 - left) / cell;
        const glyphY = (y + 0.5 - top) / cell;
        if (glyphX > 0 && glyphY > 0 && glyphX < columns && glyphY < rows) {
          blend(screen, x, y, BLACK_INK, between((column, row) => bytes[row * columns + column], columns, rows, glyphX, glyphY) / 255);
        }
      }
    }
    left += advance * cell;
  }
}

// lines: [{ runes, text }]. A short line has its reward beside the runes, a long one below them, as in the game.
function drawPage(lines, width, height) {
  const screen = blankScreen(width, height);
  const scale = height / 1080;
  lines.forEach(({ runes, text }, lineIndex) => {
    const y = FIRST_Y + lineIndex * LINE_STEP;
    runes.forEach((rune, index) => drawTile(screen, rune, (FIRST_X + index * STEP) * scale, y * scale, TILE * scale));
    if (text) {
      drawReward(screen, text, TEXT_RIGHT * scale, (y + (runes.length > 5 ? 39 : 2)) * scale, TEXT_EM * scale);
    }
  });
  return screen;
}

function cutOut(screen, left, top, width, height) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const start = ((top + y) * screen.width + left) * 4;
    data.set(screen.data.subarray(start, start + width * 4), y * width * 4);
  }
  return { width, height, data };
}

function lineOf(recipe) {
  return { runes: recipe.runes, text: rewardText(recipe) };
}

function pageOf(recipesShown) {
  return recipesShown.map(lineOf);
}

// ---------- every combination, shared between threads ----------
const THREADS = 4;

// Rewards told apart by their words alone, as the levels of Thaumaturgic Flux.
function recipesWithSharedRunes() {
  const recipesByRunes = new Map();
  for (const recipe of recipes) {
    const key = recipe.runes.join();
    recipesByRunes.set(key, [...(recipesByRunes.get(key) ?? []), recipe]);
  }
  return [...recipesByRunes.values()].filter(group => group.length > 1).flat();
}

// Pages of { height, shown }. The words are the hard part, so those that decide are drawn at more sizes.
function allPages() {
  const pages = [];
  for (const [height, listed] of [[810, recipes], [720, recipesWithSharedRunes()], [1440, recipesWithSharedRunes()]]) {
    for (let start = 0; start < listed.length; start += LINES_PER_PAGE) {
      pages.push({ height, shown: listed.slice(start, start + LINES_PER_PAGE) });
    }
  }
  return pages;
}

function readPages(pages) {
  const wrong = [];
  const unsure = [];
  for (const { height, shown } of pages) {
    const read = readRuneScreenshot(drawPage(pageOf(shown), Math.round(height * 1.2), height), reader);
    shown.forEach((recipe, index) => {
      const label = rewardText(recipe) + ' at ' + height;
      if (read.length !== shown.length || read[index].recipe !== recipe) {
        wrong.push(label + ' read as ' + (read[index]?.recipe ? rewardText(read[index].recipe) : 'nothing'));
      } else if (!read[index].isSure) {
        unsure.push(label);
      }
    });
  }
  return { wrong, unsure };
}

function readInThread(thread) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { thread } });
    worker.once('message', resolve);
    worker.once('error', reject);
  });
}

async function testEveryCombination() {
  const answers = await Promise.all(Array.from({ length: THREADS }, (_, thread) => readInThread(thread)));
  const wrong = answers.flatMap(answer => answer.wrong);
  const unsure = answers.flatMap(answer => answer.unsure);
  check('all ' + recipes.length + ' combinations are read, in their order', wrong.length === 0, wrong.join('; '));
  check('and none is marked doubtful', unsure.length === 0, unsure.join('; '));
}

// ---------- the other tests ----------
function testSinglePages() {
  const recipeFor = reward => recipes.find(recipe => recipe.reward === reward);
  const samplePage = ['Mirror of Kalandra', 'Mind Rune', 'Thaumaturgic Flux (Level 14)', 'Krillson\'s Bay Key', 'Unique Boots'].map(recipeFor);
  for (const [width, height] of [[1280, 720], [2560, 1440], [3840, 2160]]) {
    const read = readRuneScreenshot(drawPage(pageOf(samplePage), width, height), reader);
    check('a page at ' + width + ' x ' + height, read.map(line => line.recipe?.id).join() === samplePage.map(recipe => recipe.id).join());
  }
  {
    const page = drawPage(pageOf(samplePage), 1920, 1080);
    const read = readRuneScreenshot(cutOut(page, 40, 140, 520, 440), reader);
    check('a cut-out of the book', read.map(line => line.recipe?.id).join() === samplePage.map(recipe => recipe.id).join());
  }
  {
    const read = readRuneScreenshot(drawPage([{ runes: recipeFor('Mind Rune').runes, text: null }, lineOf(recipeFor('Divine Orb'))], 1920, 1080), reader);
    check('runes with two rewards and no words to read: doubtful, with the other reward named',
      read.length === 2 && !read[0].isSure && [read[0].recipe, ...read[0].others].map(recipe => recipe.reward).sort().join() === 'Mind Rune,Ward Rune');
  }
  {
    const read = readRuneScreenshot(drawPage([{ runes: ['Fire', 'Wisdom', 'Moon', 'Moon'], text: null }, lineOf(recipeFor('Divine Orb'))], 1920, 1080), reader);
    check('runes that are no combination: reported, not named', read.length === 2 && read[0].recipe === null && read[1].recipe === recipeFor('Divine Orb'));
  }
  check('a picture without the book gives nothing', readRuneScreenshot(drawPage([], 1920, 1080), reader).length === 0);
}

if (isMainThread) {
  const everyCombination = testEveryCombination();
  testSinglePages();
  await everyCombination;
  if (failures > 0) {
    console.log(failures + ' failed');
    process.exit(1);
  }
} else {
  parentPort.postMessage(readPages(allPages().filter((page, index) => index % THREADS === workerData.thread)));
}

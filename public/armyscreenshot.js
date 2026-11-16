// Reads the troop cards off a screenshot of Path of Exile 2's army windows, for the Field battles tab. Pure functions
// over pixels: public/armyscreenshot-worker.js runs them off the page's thread, scripts/test_army_screenshot.mjs in Node.
//
// A card shows a portrait and a number, no name. So:
// 1. spotsAtWidth looks for anything that resembles a portrait, at every likely card size, on a coarse grid;
// 2. growGroup starts at the surest spot and walks to its neighbours, since cards stand on a regular grid;
// 3. the count is read by comparing every number with the box at the card's foot (the game's own typeface),
//    which holds up better on six-pixel digits than cutting them apart;
// 4. the Power the window prints above its cards is compared with count × Power summed over them. Where the likeliest
//    counts don't add up and the next likeliest do, those are taken.
// Nothing here decides for the player: each card carries how sure it is, and the tab shows them all before using them.

import { bytesFromText, correlation, rectangleSum, summedTable } from './imagematch.js';

// Proportions measured on the game's windows at several sizes, in card widths (frame excluded).
const CARD_HEIGHT = 0.87;
const COLUMN_STEP = 1.096;
const ROW_STEP = 0.945;
// The portrait's part above the count box, the only part compared.
const PORTRAIT_SHARE = 0.7;
const COUNT_CENTRE = 0.835; // in card heights, from the card's top
const COUNT_TEXT_SIZES = [0.18, 0.19, 0.2, 0.21, 0.22]; // the em, in card heights

// A card shows its own cut of the art for each troop: from another height, and often wider than the public portrait, whose
// edges then fall inside the card. What lies beyond them isn't compared. All in the portrait's pixels.
const PORTRAIT_PIXELS_WIDE = 197;
const PORTRAIT_PIXELS_HIGH = 256;
const SHOWN_WIDTHS = [162, 182, 200, 218, 236];
const SHOWN_CENTRES = [64, 76, 88, 100];
const SHOWN_TOPS = [4, 14, 24, 34, 44, 54, 64];

// Card widths as a share of the screen's height: the army and mission windows, and the bar at the screen's foot.
const USUAL_WIDTHS = [0.0859, 0.0642];
const SMALLEST_CARD = 26;
const SMALLEST_SHARE = 0.055; // of the image's height: no window shows its cards smaller, even on a full screen
const LARGEST_CARD = 420;
const SIZE_STEP = 1.1;
const CARDS_THAT_TELL_SIZE = 4;
const FULL_SCREEN_TOLERANCE = 0.03;
const NARROWEST_SCREEN = 1.3; // width by height; anything narrower is a cut-out

const ONE_CELL = { columns: 1, rows: 1 };
const COARSE = { columns: 8, rows: 5 };
// Where a card stands is found with the usual cut only: with every cut allowed, a card a little aside fits as well.
const PLACING_WIDTHS = [176, 188];
const PLACING_CENTRES = [98.5];
const PLACING_TOPS = [4, 12, 20, 28, 36, 44, 52, 60];
// Enough to notice a card; which troop it is comes later.
const COARSE_WIDTHS = [188];
const COARSE_CENTRES = [98];
const COARSE_TOPS = [12, 28, 44, 60];
const FINE = { columns: 16, rows: 10 };
const FLAT_CONTRAST = 9; // brightness steps; an emptier patch holds no portrait
const SPOT_SCORE = 0.62;
const MOST_SPOTS = 120;
const ANCHOR_SCORE = 0.8;
const CARD_SCORE = 0.6;
const ROUGH_SCORE = 0.5; // before the count has shown where the card stands exactly
const SURE_SCORE = 0.7;
const SURE_LEAD = 0.06; // over the next best troop
const COUNT_SCORE = 0.7;
// A weak portrait is a card only when its number is clear; beside known cards, a clear portrait makes up for a number
// that something half covers.
const WEAK_PORTRAIT = 0.72;
const CLEAR_COUNT_SCORE = 0.8;
const COVERED_COUNT_SCORE = 0.6;
const COVERED_COUNT_SUM = 1.45; // portrait and number scores together
const NO_NUMBER_SCORE = 0.5; // the coarse look finds nothing like a number: scenery, so the close look is skipped
const NO_LONG_NUMBER_SCORE = 0.3; // a shrunk number looks less like the short ones compared in that look, yet more than scenery
const SURE_COUNT_SCORE = 0.85;
const SURE_COUNT_LEAD = 0.02;
const COUNT_REACH_DOWN = 0.13; // in card heights
const COUNT_REACH_ACROSS = 0.09; // enough to find a long number's last three digits, which stand right of the middle
const LONG_COUNT_SCORE = 0.74;
const LONGER_MARGIN = 0.05;
const ENDINGS_TRIED = 6;
const CERTAIN_SHORT_SCORE = 0.92; // the end of a longer number never fits this well: its beginning is in the way
const KNOWN_PLACE_REACH = 0.5; // of the reach down, once the grid is known
const COUNT_CHOICES = 4;
const COUNT_WINDOW_DIGITS = 3.9; // the width compared, in zeros (the widest digit); the box is a little wider
const COUNT_SEPARATORS = [',', ' '];
// The game shrinks a number too wide for its box until it fits, so its width tells its size: every number of five or six
// digits, and the widest of four. All of four are tried, so that a narrow "1,000" is fitted as closely as a "7,000".
const LONG_COUNT_DIGITS = [4, 5, 6];
const FITTED_WIDTH = 0.405; // in card widths
const WIDTH_SHARE_REACH = 0.1; // the game's sizes go in steps, so the width varies a little
const WIDTH_SHARE_STEP = 0.04;
const CLIMB_HALVINGS = 3;
const FITTED_COUNT_SCORE = 0.8;
const PARTIALS_KEPT = 3;
const LEAST_START_SCORE = 0.5; // on the coarse grid; a number's place already fits better than this
const LONG_PLACES_KEPT = 5; // for each number of digits
const STRIP_SIZE_STEP = 1.04;
const CUT_OFF_MARGIN = 0.03; // "28,330" fits nearly as well as the "128,330" it is the end of
const GRID_REACH = 0.007; // in card widths: how exactly a number stands in its card's middle
const GRID_WIDTH_CHANGE = 0.03;
const CENTRED_REACH = 0.014; // in card widths: a number is centred, so one read with a digit too few or too many stands further aside
const CLEARLY_SHORTER_SCORE = 0.88; // part of a shrunk number never fits a shorter one this well: its digits are smaller
const POWER_SEPARATORS = [',', ' ', '\u00a0']; // the space's true width lies between the two, which a longer number shows
const POWER_LEAD = 0.03; // a 6 and an 8 differ less than this at small sizes
const POWER_SCORE = 0.8;
const LONG_POWER_SCORE = 0.7; // five digits or more: hardly one of the likely sums by chance
const POWER_TEXT_SIZES = [0.19, 0.21, 0.23, 0.25, 0.27, 0.29]; // the em, in card heights
// A size off by a twentieth already shifts a five-character number's ends by half a digit's stroke.
const POWER_CLOSE_SIZES = [0.18, 0.19, 0.2, 0.21, 0.22, 0.23, 0.24, 0.25, 0.26, 0.27, 0.28, 0.29, 0.3, 0.31];
const POWER_MARGIN_COLUMNS = 3;
const POWER_TEXTS_FIRST = 4;
const POWER_WINDOWS_KEPT = 60;
const MOST_COUNT_PENALTY = 0.08; // how much less likely, over all cards, the counts that give the printed Power may be
export const CATAPULT_ID = 'catapult';

// ---------- the data ----------
// public/data/army-portraits-poe2.json and army-poe2.json's troops, ready to compare.
export function prepareReader(data, troops) {
  const portraits = [];
  for (const [id, text] of Object.entries(data.portraits)) {
    portraits.push({ id, image: portraitPixels(bytesFromText(text), data.columns, data.rows) });
  }
  const glyphs = {};
  for (const [character, entry] of Object.entries(data.glyphs.characters)) {
    const pixels = bytesFromText(entry.pixels);
    let sum = 0;
    let squares = 0;
    for (const value of pixels) {
      sum += value;
      squares += value * value;
    }
    glyphs[character] = { order: Object.keys(glyphs).length, columns: entry.columns, pixels, sum, squares };
  }
  return {
    coarse: portraitPatterns(portraits, COARSE, COARSE_WIDTHS, COARSE_CENTRES, COARSE_TOPS),
    placing: portraitPatterns(portraits, FINE, PLACING_WIDTHS, PLACING_CENTRES, PLACING_TOPS),
    fine: portraitPatterns(portraits, FINE, SHOWN_WIDTHS, SHOWN_CENTRES, SHOWN_TOPS),
    glyphs,
    glyphCount: Object.keys(glyphs).length,
    glyphRows: data.glyphs.rows,
    cellsPerEm: data.glyphs.cellsPerEm,
    preparedTexts: new Map(),
    powerById: new Map(troops.map(troop => [troop.id, troop.power])),
  };
}

function portraitPixels(bytes, columns, rows) {
  const rgba = new Uint8ClampedArray(columns * rows * 4);
  for (let index = 0; index < columns * rows; index += 1) {
    for (let channel = 0; channel < 3; channel += 1) {
      rgba[index * 4 + channel] = bytes[index * 3 + channel];
    }
  }
  return imageSums({ width: columns, height: rows, data: rgba });
}

// Which cells of a card are compared: not those beyond the portrait, nor the corner where the battlefield's bar ticks.
function comparedCells(grid, shownWidth, shownLeft) {
  const cells = new Uint8Array(grid.columns * grid.rows);
  for (let row = 0; row < grid.rows; row += 1) {
    for (let column = 0; column < grid.columns; column += 1) {
      const left = shownLeft + (column / grid.columns) * shownWidth;
      const right = left + shownWidth / grid.columns;
      const isOnPortrait = left >= 0 && right <= PORTRAIT_PIXELS_WIDE;
      cells[row * grid.columns + column] = isOnPortrait && !isTickCell(row, column, grid) ? 1 : 0;
    }
  }
  return cells;
}

// Every way each portrait can be cut to a card, as normalised patches: { patterns: [{ id, mask, patch }], masks }.
function portraitPatterns(portraits, grid, shownWidths, shownCentres, shownTops) {
  const patterns = [];
  const masks = [];
  const maskByText = new Map();
  for (const width of shownWidths) {
    for (const centre of shownCentres) {
      const left = centre - width / 2;
      const cells = comparedCells(grid, width, left);
      if (!maskByText.has(cells.join(''))) {
        maskByText.set(cells.join(''), masks.length);
        masks.push(cells);
      }
      const mask = maskByText.get(cells.join(''));
      for (const portrait of portraits) {
        for (const top of shownTops) {
          const patch = portraitPatch(portrait.image, grid, cells, width, left, top);
          normalisePatch(patch, cells);
          patterns.push({ id: portrait.id, mask, patch });
        }
      }
    }
  }
  return { patterns, masks };
}

function portraitPatch(image, grid, cells, width, left, top) {
  const patch = new Float32Array(grid.columns * grid.rows * 3);
  const single = new Float32Array(3);
  const scaleX = image.width / PORTRAIT_PIXELS_WIDE;
  const scaleY = image.height / PORTRAIT_PIXELS_HIGH;
  const cellWidth = width / grid.columns;
  const cellHeight = (width * CARD_HEIGHT * PORTRAIT_SHARE) / grid.rows;
  for (let cell = 0; cell < cells.length; cell += 1) {
    if (cells[cell] === 1) {
      const x = left + (cell % grid.columns) * cellWidth;
      const y = top + Math.floor(cell / grid.columns) * cellHeight;
      samplePatch(image, x * scaleX, y * scaleY, cellWidth * scaleX, cellHeight * scaleY, ONE_CELL, single);
      patch.set(single, cell * 3);
    }
  }
  return patch;
}

// ---------- pixels ----------
// The picture's three colours as summed-area tables, for the average colour of any rectangle.
function imageSums(image) {
  const channels = [];
  for (let channel = 0; channel < 3; channel += 1) {
    channels.push(summedTable(image.data, image.width, image.height, 4, channel));
  }
  return { width: image.width, height: image.height, stride: image.width + 1, channels };
}

// A rectangle's average colours on a grid. False when it reaches outside the image.
function samplePatch(image, left, top, width, height, grid, patch) {
  if (left < 0 || top < 0 || left + width > image.width || top + height > image.height) {
    return false;
  }
  const cellWidth = width / grid.columns;
  const cellHeight = height / grid.rows;
  const area = cellWidth * cellHeight;
  for (let channel = 0; channel < 3; channel += 1) {
    const sums = image.channels[channel];
    for (let row = 0; row < grid.rows; row += 1) {
      const y = top + row * cellHeight;
      const yEnd = Math.min(image.height, y + cellHeight);
      for (let column = 0; column < grid.columns; column += 1) {
        const x = left + column * cellWidth;
        const xEnd = Math.min(image.width, x + cellWidth);
        patch[(row * grid.columns + column) * 3 + channel] = rectangleSum(sums, image.stride, x, y, xEnd, yEnd) / area;
      }
    }
  }
  return true;
}

// The battlefield's bar draws a tick over a card's top right corner, so that corner isn't compared.
function isTickCell(row, column, grid) {
  return row < grid.rows * 0.4 && column >= grid.columns * 0.68;
}

// Takes out each colour's average and scales to length 1, so a product of two patches is their correlation and a
// darker or brighter screen doesn't matter. Cells that aren't compared become 0. Returns the contrast it found.
function normalisePatch(patch, comparedCell) {
  let squares = 0;
  let count = 0;
  for (let channel = 0; channel < 3; channel += 1) {
    let sum = 0;
    count = 0;
    for (let cell = 0; cell < comparedCell.length; cell += 1) {
      if (comparedCell[cell] === 1) {
        sum += patch[cell * 3 + channel];
        count += 1;
      }
    }
    const average = sum / count;
    for (let cell = 0; cell < comparedCell.length; cell += 1) {
      const index = cell * 3 + channel;
      patch[index] = comparedCell[cell] === 1 ? patch[index] - average : 0;
      squares += patch[index] * patch[index];
    }
  }
  const length = Math.sqrt(squares) || 1;
  for (let index = 0; index < patch.length; index += 1) {
    patch[index] /= length;
  }
  return Math.sqrt(squares / (count * 3));
}

// ---------- finding cards ----------
function spotsAtWidth(image, reader, cardWidth, spots) {
  const step = cardWidth / COARSE.columns;
  const patch = new Float32Array(COARSE.columns * COARSE.rows * 3);
  const patchHeight = cardWidth * CARD_HEIGHT * PORTRAIT_SHARE;
  for (let y = 0; y + cardWidth * CARD_HEIGHT <= image.height + step; y += step) {
    for (let x = 0; x + cardWidth <= image.width; x += step) {
      if (!samplePatch(image, x, y, cardWidth, patchHeight, COARSE, patch) || normalisePatch(patch, reader.coarse.masks[0]) < FLAT_CONTRAST) {
        continue;
      }
      let best = 0;
      for (const pattern of reader.coarse.patterns) {
        best = Math.max(best, correlation(patch, pattern.patch));
      }
      if (best >= SPOT_SCORE) {
        spots.push({ x, y, width: cardWidth, score: best });
      }
    }
  }
}

// Whether two cards of any size cover a good part of the smaller one.
function overlaps(first, second) {
  const across = Math.min(first.x + first.width, second.x + second.width) - Math.max(first.x, second.x);
  const down = Math.min(first.y + first.width * CARD_HEIGHT, second.y + second.width * CARD_HEIGHT) - Math.max(first.y, second.y);
  const smaller = Math.min(first.width, second.width);
  return across > 0 && down > 0 && across * down > 0.3 * smaller * smaller * CARD_HEIGHT;
}

// The surest spots, one per place and card size.
function thinnedSpots(spots) {
  const kept = [];
  for (const spot of spots.sort((first, second) => second.score - first.score)) {
    if (!kept.some(other => other.width === spot.width && overlaps(other, spot))) {
      kept.push(spot);
      if (kept.length === MOST_SPOTS) {
        break;
      }
    }
  }
  return kept;
}

// The best troop for a card at exactly this place, with the best score of every troop.
function matchPortrait(image, place, { patterns, masks }) {
  const patch = new Float32Array(FINE.columns * FINE.rows * 3);
  const isInside = samplePatch(image, place.x, place.y, place.width, place.width * CARD_HEIGHT * PORTRAIT_SHARE, FINE, patch);
  if (!isInside) {
    return null;
  }
  const patchByMask = [];
  for (const mask of masks) {
    const masked = patch.slice();
    if (normalisePatch(masked, mask) < FLAT_CONTRAST) {
      return null;
    }
    patchByMask.push(masked);
  }
  const scores = new Map();
  for (const pattern of patterns) {
    const score = correlation(patchByMask[pattern.mask], pattern.patch);
    if (score > (scores.get(pattern.id) ?? -1)) {
      scores.set(pattern.id, score);
    }
  }
  const ranked = [...scores].sort((first, second) => second[1] - first[1]);
  return { id: ranked[0][0], score: ranked[0][1], ranked };
}

// Moves a place by ever smaller steps while that raises its score.
function settledPlace(image, reader, start) {
  let place = { x: start.x, y: start.y, width: start.width };
  const { patterns, masks } = reader.placing;
  let match = matchPortrait(image, place, { patterns, masks });
  if (!match) {
    return null;
  }
  const likely = new Set(match.ranked.slice(0, 12).map(entry => entry[0]));
  const likelyPatterns = { patterns: patterns.filter(pattern => likely.has(pattern.id)), masks };
  for (let step = start.width / 16; step >= 0.4; step /= 2) {
    let hasMoved = true;
    for (let round = 0; hasMoved && round < 8; round += 1) {
      hasMoved = false;
      for (const [moveX, moveY] of [[step, 0], [-step, 0], [0, step], [0, -step]]) {
        const moved = { x: place.x + moveX, y: place.y + moveY, width: place.width };
        const movedMatch = matchPortrait(image, moved, likelyPatterns);
        if (movedMatch && movedMatch.score > match.score + 0.0005) {
          place = moved;
          match = movedMatch;
          hasMoved = true;
        }
      }
    }
  }
  return place;
}

// ---------- groups of cards ----------
function groupPlace(group, column, row) {
  return {
    x: group.x + column * group.width * COLUMN_STEP,
    y: group.y + row * group.width * ROW_STEP,
    width: group.width,
  };
}

// Least squares: the grid (its corner and card width) that best fits the cards found so far.
function fitGroup(group) {
  let count = 0;
  let sumStep = 0;
  let sumStepSquares = 0;
  let sumX = 0;
  let sumY = 0;
  let sumStepX = 0;
  let sumStepY = 0;
  let sumAcross = 0;
  let sumDown = 0;
  for (const card of group.cards) {
    const across = card.column * COLUMN_STEP;
    const down = card.row * ROW_STEP;
    count += 1;
    sumAcross += across;
    sumDown += down;
    sumStepSquares += across * across + down * down;
    sumX += card.foundX;
    sumY += card.foundY;
    sumStepX += across * card.foundX;
    sumStepY += down * card.foundY;
  }
  sumStep = sumStepSquares - (sumAcross * sumAcross + sumDown * sumDown) / count;
  if (sumStep > 0) {
    group.width = (sumStepX + sumStepY - (sumAcross * sumX + sumDown * sumY) / count) / sumStep;
  }
  group.x = (sumX - sumAcross * group.width) / count;
  group.y = (sumY - sumDown * group.width) / count;
}

const NEIGHBOURS = [[1, 0], [-1, 0], [0, 1], [0, -1], [2, 0], [-2, 0], [1, 1], [-1, 1], [1, -1], [-1, -1]];

// The troop at a place known to a pixel or two: the likely ones are compared a little around it as well.
function closeMatch(image, reader, place) {
  let best = matchPortrait(image, place, reader.fine);
  if (!best) {
    return null;
  }
  const likely = new Set(best.ranked.slice(0, 8).map(entry => entry[0]));
  const likelyPatterns = { patterns: reader.fine.patterns.filter(pattern => likely.has(pattern.id)), masks: reader.fine.masks };
  const step = place.width * 0.02;
  for (const moveY of [-step, 0, step]) {
    for (const moveX of [-step, 0, step]) {
      const match = matchPortrait(image, { x: place.x + moveX, y: place.y + moveY, width: place.width }, likelyPatterns);
      if (match && match.score > best.score) {
        best = match;
      }
    }
  }
  return best;
}

function isCard(portraitScore, countScore, isNeighbour) {
  if (isNeighbour && countScore >= COVERED_COUNT_SCORE && portraitScore + countScore >= COVERED_COUNT_SUM) {
    return true;
  }
  return countScore >= (portraitScore < WEAK_PORTRAIT ? CLEAR_COUNT_SCORE : COUNT_SCORE);
}

// What stands at this place, or null when it is no card: the best troop, the count's choices, and the place corrected
// by where the count was found, which is exact where the portrait can slide a little.
function cardAt(source, image, reader, start, isNeighbour, isPlaceKnown) {
  const place = isPlaceKnown ? start : settledPlace(image, reader, start);
  const roughMatch = place && matchPortrait(image, place, isPlaceKnown ? reader.fine : reader.placing);
  if (!roughMatch || roughMatch.score < (isNeighbour ? ROUGH_SCORE : ANCHOR_SCORE)) {
    return null;
  }
  const count = readCount(source, reader, place, isPlaceKnown);
  if (count.choices.length === 0) {
    return null;
  }
  const corrected = {
    x: count.x - place.width / 2, y: count.y - place.width * CARD_HEIGHT * COUNT_CENTRE, width: place.width,
  };
  const match = closeMatch(image, reader, corrected);
  if (!match || match.score < CARD_SCORE || !isCard(match.score, count.choices[0].score, isNeighbour)) {
    return null;
  }
  return { foundX: corrected.x, foundY: corrected.y, width: place.width, match, choices: count.choices };
}

function addCard(group, column, row, card) {
  group.cards.push({ ...card, column, row });
  fitGroup(group);
}

// From one sure card to the whole grid. The first card's size is known only roughly, so its neighbours may stand
// further from where the grid puts them than later ones.
function growGroup(source, image, reader, anchor, taken, enoughCards) {
  const group = { x: anchor.foundX, y: anchor.foundY, width: anchor.width, cards: [] };
  addCard(group, 0, 0, anchor);
  // A place refused while the grid was still rough is looked at once more when it is complete.
  addNeighbours(source, image, reader, group, taken, enoughCards);
  if (group.cards.length > 2) {
    addNeighbours(source, image, reader, group, taken, enoughCards);
  }
  return group;
}

function addNeighbours(source, image, reader, group, taken, enoughCards) {
  const visited = new Set(group.cards.map(card => card.column + ',' + card.row));
  for (let next = 0; next < group.cards.length; next += 1) {
    for (const [acrossColumns, downRows] of NEIGHBOURS) {
      const column = group.cards[next].column + acrossColumns;
      const row = group.cards[next].row + downRows;
      if (group.cards.length >= enoughCards) {
        return;
      }
      if (visited.has(column + ',' + row)) {
        continue;
      }
      visited.add(column + ',' + row);
      const expected = groupPlace(group, column, row);
      if (taken.some(place => overlaps(place, expected))) {
        continue; // another group's
      }
      const card = cardAt(source, image, reader, expected, true, group.cards.length > 1);
      const reach = group.width * (group.cards.length === 1 ? 0.14 : 0.07);
      if (card && Math.abs(card.foundX - expected.x) < reach && Math.abs(card.foundY - expected.y) < reach) {
        addCard(group, column, row, card);
      }
    }
  }
}

// ---------- numbers ----------
const SHORT_NUMBERS = [];
for (let number = 1; number <= 999; number += 1) {
  SHORT_NUMBERS.push(String(number));
}
// What a four-digit number can end in, besides the numbers above.
const ENDINGS = [];
for (let number = 0; number <= 99; number += 1) {
  ENDINGS.push(String(number).padStart(3, '0'));
}

function lightOf(picture) {
  const light = new Float32Array(picture.width * picture.height);
  for (let index = 0; index < light.length; index += 1) {
    light[index] = picture.data[index * 4] * 0.3 + picture.data[index * 4 + 1] * 0.59 + picture.data[index * 4 + 2] * 0.11;
  }
  return light;
}

function brightnessOf(image, x, y) {
  if (x < 0 || y < 0 || x > image.width - 1 || y > image.height - 1) {
    return 0;
  }
  const column = Math.floor(x);
  const row = Math.floor(y);
  const right = column + 1 < image.width ? 1 : 0;
  const below = row + 1 < image.height ? image.width : 0;
  const shareX = x - column;
  const shareY = y - row;
  const index = row * image.width + column;
  const { light } = image;
  return (light[index] * (1 - shareX) + light[index + right] * shareX) * (1 - shareY)
    + (light[index + below] * (1 - shareX) + light[index + below + right] * shareX) * shareY;
}

// A window of the screenshot on the glyphs' own grid: brightness, its sum and its sum of squares.
function textWindow(image, centreX, centreY, textSize, columns, reader) {
  const cell = textSize / reader.cellsPerEm;
  const pixels = new Float32Array(columns * reader.glyphRows);
  let sum = 0;
  let squares = 0;
  for (let row = 0; row < reader.glyphRows; row += 1) {
    const y = centreY + (row + 0.5 - reader.glyphRows / 2) * cell - 0.5;
    for (let column = 0; column < columns; column += 1) {
      const value = brightnessOf(image, centreX + (column + 0.5 - columns / 2) * cell - 0.5, y);
      pixels[row * columns + column] = value;
      sum += value;
      squares += value * value;
    }
  }
  // Products with the glyphs, kept because the same digit in the same place is part of many numbers.
  const products = new Float64Array(columns * reader.glyphCount).fill(NaN);
  return { pixels, columns, rows: reader.glyphRows, sum, squares, products };
}

function glyphProduct(glyph, area, firstColumn) {
  const key = glyph.order * area.columns + firstColumn;
  const known = area.products[key];
  if (known === known) { // not NaN: worked out before
    return known;
  }
  let product = 0;
  for (let row = 0; row < area.rows; row += 1) {
    const areaRow = row * area.columns + firstColumn;
    const glyphRow = row * glyph.columns;
    for (let column = 0; column < glyph.columns; column += 1) {
      product += glyph.pixels[glyphRow + column] * area.pixels[areaRow + column];
    }
  }
  area.products[key] = product;
  return product;
}

// A text's glyphs, where each starts, and its sums: the same for every window, so worked out once.
function preparedText(reader, text) {
  const known = reader.preparedTexts.get(text);
  if (known) {
    return known;
  }
  const prepared = { glyphs: [], starts: [], columns: 0, sum: 0, squares: 0 };
  for (const character of text) {
    const glyph = reader.glyphs[character];
    if (glyph.sum > 0) { // a space has nothing to compare
      prepared.glyphs.push(glyph);
      prepared.starts.push(prepared.columns);
    }
    prepared.columns += glyph.columns;
    prepared.sum += glyph.sum;
    prepared.squares += glyph.squares;
  }
  reader.preparedTexts.set(text, prepared);
  return prepared;
}

function textColumns(reader, text) {
  return preparedText(reader, text).columns;
}

function textProduct(glyphs, starts, area, firstColumn) {
  let product = 0;
  for (let index = 0; index < glyphs.length; index += 1) {
    product += glyphProduct(glyphs[index], area, firstColumn + starts[index]);
  }
  return product;
}

// How well the window shows exactly this text, centred, on a plain background: a correlation, 1 for a perfect match.
function textScore(reader, area, text) {
  const { glyphs, starts, columns, sum, squares } = preparedText(reader, text);
  if (columns > area.columns) {
    return 0;
  }
  const firstColumn = Math.round((area.columns - columns) / 2);
  const cells = area.columns * area.rows;
  const areaSpread = area.squares - (area.sum * area.sum) / cells;
  if (areaSpread <= 0) {
    return 0;
  }
  const product = textProduct(glyphs, starts, area, firstColumn);
  const textSpread = squares - (sum * sum) / cells;
  return (product - (sum * area.sum) / cells) / Math.sqrt(textSpread * areaSpread);
}

function patternOf(text) {
  return text.replace(/\d/g, 'd');
}

function keepBest(bestByText, reader, area, texts, x, y) {
  let best = 0;
  for (const text of texts) {
    const score = textScore(reader, area, text);
    const known = bestByText.get(text);
    if (!known) {
      bestByText.set(text, { number: Number(text.replace(/\D/g, '')), score, x, y });
    } else if (score > known.score) {
      known.score = score;
      known.x = x;
      known.y = y;
    }
    if (score > best) {
      best = score;
    }
  }
  return best;
}

// "1 736" a little aside also reads as "736". A real 736 has nothing before it, so a four-digit number with the same ending
// that fits about as well is the right one.
function withLongerFirst(choices) {
  const first = choices[0];
  if (!first || first.number > 999) {
    return choices;
  }
  const longer = choices.find(choice => choice.number > 999 && choice.number < 10000
    && choice.number % 1000 === first.number && choice.score > first.score - LONGER_MARGIN);
  if (!longer) {
    return choices;
  }
  const others = choices.filter(choice => choice.number !== first.number && choice !== longer);
  return [longer, ...others];
}

// Four-digit numbers are built from their last three digits, wherever those were read best: the first digit and the gap
// then stand before them, which moves the middle of the text.
function tryLongerNumbers(source, reader, endings, height, columns, bestByText) {
  const shortEndings = [...bestByText.values()].filter(choice => choice.number >= 100 && choice.number <= 999);
  const allEndings = [...endings.values(), ...shortEndings.map(choice => ({ ...choice, text: String(choice.number) }))];
  const likeliest = allEndings.sort((first, second) => second.score - first.score).slice(0, ENDINGS_TRIED);
  for (const ending of likeliest) {
    for (const beginning of beginningsByWidth(reader)) {
      const texts = beginning.texts.map(text => text + ending.text);
      for (const size of COUNT_TEXT_SIZES) {
        const cell = (size * height) / reader.cellsPerEm;
        const middle = ending.x - (beginning.columns / 2) * cell;
        for (const moveY of [-cell, 0, cell]) {
          for (const moveX of [-2 * cell, -cell, 0, cell, 2 * cell]) {
            const area = textWindow(source, middle + moveX, ending.y + moveY, size * height, columns, reader);
            keepBest(bestByText, reader, area, texts, middle + moveX, ending.y + moveY);
          }
        }
      }
    }
  }
}

// What can stand before a four-digit number's last three digits ("1,", "2 "), in groups of equal width: texts of one width
// share their windows.
function beginningsByWidth(reader) {
  const groups = new Map();
  for (let digit = 1; digit <= 9; digit += 1) {
    for (const separator of COUNT_SEPARATORS) {
      const text = digit + separator;
      const columns = textColumns(reader, text);
      if (!groups.has(columns)) {
        groups.set(columns, { columns, texts: [] });
      }
      groups.get(columns).texts.push(text);
    }
  }
  return [...groups.values()];
}

// ---------- counts shrunk to fit their box ----------
// Too many to compare one by one. But once the size and the total width are fixed, how far a window is from a text is a
// sum over the text's characters, so the closest text is built up character by character, keeping only the best few
// beginnings of each width.

// The typical brightness of the glyphs, to judge how bright a window's writing and ground are.
function glyphAverages(reader) {
  let cells = 0;
  let sum = 0;
  let squares = 0;
  for (let digit = 0; digit <= 9; digit += 1) {
    const glyph = reader.glyphs[digit];
    cells += glyph.columns * reader.glyphRows;
    sum += glyph.sum;
    squares += glyph.squares;
  }
  const mean = sum / cells;
  return { mean, spread: Math.sqrt(squares / cells - mean * mean) };
}

// What may stand at each place of a number: "dd,ddd" gives digits, a separator, digits.
function longCountPlaces(digitCount, separator) {
  const places = [];
  for (let index = 0; index < digitCount; index += 1) {
    if (index === digitCount - 3) {
      places.push([separator]);
    }
    places.push(index === 0 ? ['1', '2', '3', '4', '5', '6', '7', '8', '9'] : ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9']);
  }
  return places;
}

function narrowestAndWidest(reader, places) {
  let narrowest = 0;
  let widest = 0;
  for (const characters of places) {
    const widths = characters.map(character => reader.glyphs[character].columns);
    narrowest += Math.min(...widths);
    widest += Math.max(...widths);
  }
  return { narrowest, widest };
}

// The texts of this pattern that start at firstColumn and look most like the window, for each column they can end at: a map
// from that column to texts, closest first.
function closestTexts(reader, area, places, averages, partialsKept, firstColumn) {
  const cells = area.columns * area.rows;
  const areaMean = area.sum / cells;
  const contrast = Math.sqrt(Math.max(0, area.squares / cells - areaMean * areaMean)) / averages.spread;
  const ground = areaMean - contrast * averages.mean;
  area.distances ??= new Float64Array(area.columns * reader.glyphCount).fill(NaN);
  let partialsByColumn = new Map([[firstColumn, [{ text: '', distance: 0 }]]]);
  for (const characters of places) {
    const grown = new Map();
    for (const [column, partials] of partialsByColumn) {
      for (const character of characters) {
        const glyph = reader.glyphs[character];
        const end = column + glyph.columns;
        if (end > area.columns) {
          continue;
        }
        const key = glyph.order * area.columns + column;
        if (area.distances[key] !== area.distances[key]) { // NaN: not worked out yet
          // The squared difference from contrast × glyph + ground, without the part that is the same for every text.
          const product = glyph.sum > 0 ? glyphProduct(glyph, area, column) : 0;
          area.distances[key] = contrast * contrast * glyph.squares + 2 * contrast * ground * glyph.sum - 2 * contrast * product;
        }
        const distance = area.distances[key];
        const known = grown.get(end);
        if (!known) {
          grown.set(end, partials.map(partial => ({ text: partial.text + character, distance: partial.distance + distance })));
        } else if (partialsKept > 1) {
          for (const partial of partials) {
            known.push({ text: partial.text + character, distance: partial.distance + distance });
          }
        } else if (partials[0].distance + distance < known[0].distance) {
          known[0].text = partials[0].text + character;
          known[0].distance = partials[0].distance + distance;
        }
      }
    }
    for (const partials of partialsKept > 1 ? grown.values() : []) {
      partials.sort((first, second) => first.distance - second.distance);
      partials.length = Math.min(partials.length, partialsKept);
    }
    partialsByColumn = grown;
  }
  const textsByEnd = new Map();
  for (const [column, partials] of partialsByColumn) {
    textsByEnd.set(column, partials.map(partial => partial.text));
  }
  return textsByEnd;
}

// The count's line at every size a long number may have, a little wider than its box: numbers are tried all along a strip,
// which is sampled only once.
function numberStrips(source, reader, centreX, reach, rows, fittedWidth, usualCell) {
  const strips = [];
  const widestText = fittedWidth * (1 + WIDTH_SHARE_REACH);
  const { widest } = narrowestAndWidest(reader, longCountPlaces(Math.max(...LONG_COUNT_DIGITS), COUNT_SEPARATORS[0]));
  for (let cell = fittedWidth / widest; cell < usualCell * STRIP_SIZE_STEP; cell *= STRIP_SIZE_STEP) {
    const reachColumns = Math.ceil(reach / cell);
    const columns = Math.ceil(widestText / cell) + 2 * reachColumns;
    for (const y of rows) {
      const area = textWindow(source, centreX, y, cell * reader.cellsPerEm, columns, reader);
      strips.push({ area, cell, centreX, y, reachColumns, ...sumsBeforeColumns(area) });
    }
  }
  return strips;
}

// Running sums of a window's brightness and its squares, column by column, so any part's sums are one subtraction.
function sumsBeforeColumns(area) {
  const sums = new Float64Array(area.columns + 1);
  const squares = new Float64Array(area.columns + 1);
  for (let column = 0; column < area.columns; column += 1) {
    let sum = 0;
    let square = 0;
    for (let row = 0; row < area.rows; row += 1) {
      const value = area.pixels[row * area.columns + column];
      sum += value;
      square += value * value;
    }
    sums[column + 1] = sums[column] + sum;
    squares[column + 1] = squares[column] + square;
  }
  return { sums, squares };
}

// As textScore, for the part of a strip that the text fills from firstColumn on.
function stripScore(reader, strip, text, firstColumn) {
  const prepared = preparedText(reader, text);
  const end = firstColumn + prepared.columns;
  const cells = prepared.columns * strip.area.rows;
  const sum = strip.sums[end] - strip.sums[firstColumn];
  const spread = strip.squares[end] - strip.squares[firstColumn] - (sum * sum) / cells;
  if (spread <= 0) {
    return 0;
  }
  const product = textProduct(prepared.glyphs, prepared.starts, strip.area, firstColumn);
  const textSpread = prepared.squares - (prepared.sum * prepared.sum) / cells;
  return (product - (prepared.sum * sum) / cells) / Math.sqrt(textSpread * spread);
}

// The best number of this pattern at each place along a strip and of each width, added to fits.
function addStripFits(fits, reader, strip, places, averages, cellFor) {
  const { area, cell, reachColumns } = strip;
  const middle = area.columns / 2;
  const { narrowest } = narrowestAndWidest(reader, places);
  for (let firstColumn = 0; firstColumn + narrowest / 2 <= middle + reachColumns; firstColumn += 1) {
    for (const [end, texts] of closestTexts(reader, area, places, averages, 1, firstColumn)) {
      const columns = end - firstColumn;
      const aside = (firstColumn + end) / 2 - middle;
      const widthShare = cell / cellFor(columns, 1);
      if (Math.abs(aside) > reachColumns || Math.abs(widthShare - 1) > WIDTH_SHARE_REACH) {
        continue;
      }
      fits.push({ x: strip.centreX + aside * cell, y: strip.y, columns, widthShare, score: stripScore(reader, strip, texts[0], firstColumn) });
    }
  }
}

// The best fits that aren't next to a better one, in place and width.
function separateFits(fits, distance) {
  const separate = [];
  for (const fit of fits) {
    const isNextToBetter = separate.some(other => Math.abs(other.columns - fit.columns) <= 2
      && Math.abs(other.x - fit.x) <= 1.01 * distance && Math.abs(other.y - fit.y) <= 1.01 * distance);
    if (!isNextToBetter) {
      separate.push(fit);
      if (separate.length === LONG_PLACES_KEPT) {
        break;
      }
    }
  }
  return separate;
}

// One start for every width a number can have, so that a wrong number's width can't crowd out the right one's. fits: best first.
function bestOfEachWidth(fits) {
  const bestByWidth = new Map();
  for (const fit of fits) {
    if (!bestByWidth.has(fit.columns)) {
      bestByWidth.set(fit.columns, fit);
    }
  }
  return [...bestByWidth.values()];
}

// Moves a fit by ever smaller steps, in place, width and size, while that raises its score. tryFit keeps what it finds.
function climbToFit(start, firstStep, tryFit) {
  let best = start;
  let step = firstStep;
  let shareStep = WIDTH_SHARE_STEP;
  for (let halving = 0; halving < CLIMB_HALVINGS; halving += 1) {
    let hasMoved = true;
    for (let round = 0; hasMoved && round < 6; round += 1) {
      hasMoved = false;
      const moves = [[step, 0, 0, 0], [-step, 0, 0, 0], [0, step, 0, 0], [0, -step, 0, 0], [0, 0, 1, 0], [0, 0, -1, 0], [0, 0, 0, shareStep], [0, 0, 0, -shareStep]];
      for (const [moveX, moveY, moreColumns, moreShare] of moves) {
        const widthShare = best.widthShare + moreShare;
        if (Math.abs(widthShare - 1) > WIDTH_SHARE_REACH) {
          continue;
        }
        const fit = tryFit(best.x + moveX, best.y + moveY, best.columns + moreColumns, widthShare);
        if (fit.score > best.score) {
          best = fit;
          hasMoved = true;
        }
      }
    }
    step /= 2;
    shareStep /= 2;
  }
}

// The long numbers that fit the card's count box, added to bestByText. Looked for around the box's usual centre on a
// coarse grid, then closely where they fitted best. rows: the heights where shorter numbers fitted best, since any digits
// fit only on the line where digits stand.
function tryFittedNumbers(source, reader, centreX, reach, rows, place, isPlaceExact, bestByText) {
  const fittedWidth = FITTED_WIDTH * place.width;
  const usualCell = (COUNT_TEXT_SIZES[Math.floor(COUNT_TEXT_SIZES.length / 2)] * place.width * CARD_HEIGHT) / reader.cellsPerEm;
  const averages = glyphAverages(reader);
  const cellFor = (columns, widthShare) => Math.min(usualCell, fittedWidth / columns) * widthShare;
  const fitAt = (x, y, columns, widthShare, places) => {
    const area = textWindow(source, x, y, cellFor(columns, widthShare) * reader.cellsPerEm, columns, reader);
    const texts = closestTexts(reader, area, places, averages, PARTIALS_KEPT, 0).get(columns) ?? [];
    return { x, y, columns, widthShare, score: keepBest(bestByText, reader, area, texts, x, y) };
  };
  const strips = numberStrips(source, reader, centreX, reach, rows, fittedWidth, usualCell);
  for (const digitCount of LONG_COUNT_DIGITS) {
    const patterns = COUNT_SEPARATORS.map(separator => longCountPlaces(digitCount, separator));
    const coarse = [];
    for (const strip of strips) {
      addStripFits(coarse, reader, strip, patterns[0], averages, cellFor); // a space is as wide as a comma
    }
    coarse.sort((first, second) => second.score - first.score);
    const likely = isPlaceExact ? coarse : coarse.filter(fit => fit.score >= LEAST_START_SCORE);
    for (const start of isPlaceExact ? bestOfEachWidth(likely) : separateFits(likely, usualCell)) {
      const fits = patterns.map(places => ({ places, fit: fitAt(start.x, start.y, start.columns, start.widthShare, places) }));
      const { places, fit } = fits.reduce((first, second) => (second.fit.score > first.fit.score ? second : first));
      climbToFit(fit, usualCell / 2, (x, y, columns, widthShare) => fitAt(x, y, columns, widthShare, places));
    }
  }
}

// "1,417" and "1 417" are one number; the better fit comes first.
function onePerNumber(choices) {
  const seen = new Set();
  const single = [];
  for (const choice of choices) {
    if (!seen.has(choice.number)) {
      seen.add(choice.number);
      single.push(choice);
    }
  }
  return single;
}

// The best places that aren't next to a better one.
function separatePlaces(places, distance) {
  const separate = [];
  for (const place of places) {
    if (!separate.some(other => Math.abs(other.x - place.x) < distance && Math.abs(other.y - place.y) < distance)) {
      separate.push(place);
    }
  }
  return separate;
}

// Puts a number before the one that is its end ("128,330" before "28,330" before "8,330"), when both fit about as well.
function withWholeFirst(choices) {
  let ordered = choices;
  let whole = ordered[0];
  while (whole) {
    const end = ordered[0];
    const size = 10 ** String(end.number).length;
    whole = end.number > 999 && ordered.find(choice => choice.number > size && choice.number % size === end.number && choice.score > end.score - CUT_OFF_MARGIN);
    if (whole) {
      ordered = [whole, ...ordered.filter(choice => choice !== whole && choice !== end)];
    }
  }
  return ordered;
}

function leastCountScore(number) {
  if (number < 1000) {
    return 0;
  }
  return number < 10000 ? LONG_COUNT_SCORE : FITTED_COUNT_SCORE;
}

// The numbers a card may show, { choices, x, y }: choices best first, each { number, score }; x and y the first one's centre.
// The number is looked for around its usual place: first on a coarse grid at one size, then closely at every size where
// it fitted best.
// isPlaceExact: the whole grid is known, so only centred numbers count.
function readCount(source, reader, place, isPlaceKnown, isPlaceExact = false) {
  const height = place.width * CARD_HEIGHT;
  const centreX = place.x + place.width / 2;
  const centreY = place.y + height * COUNT_CENTRE;
  const columns = Math.round(COUNT_WINDOW_DIGITS * reader.glyphs[0].columns);
  const usualSize = COUNT_TEXT_SIZES[Math.floor(COUNT_TEXT_SIZES.length / 2)] * height;
  const bestByText = new Map();
  const endings = new Map();
  const tryAt = (x, y, size) => {
    const area = textWindow(source, x, y, size, columns, reader);
    let score = keepBest(bestByText, reader, area, SHORT_NUMBERS, x, y);
    for (const text of ENDINGS) {
      const endingScore = textScore(reader, area, text);
      if (endingScore > (endings.get(text)?.score ?? 0)) {
        endings.set(text, { text, score: endingScore, x, y });
      }
      score = Math.max(score, endingScore);
    }
    return { x, y, score };
  };

  const coarseStep = usualSize / 12;
  const reachDown = COUNT_REACH_DOWN * height * (isPlaceKnown ? KNOWN_PLACE_REACH : 1);
  const coarse = [];
  for (let moveY = -reachDown; moveY <= reachDown; moveY += coarseStep) {
    for (let moveX = -COUNT_REACH_ACROSS * height; moveX <= COUNT_REACH_ACROSS * height; moveX += coarseStep) {
      coarse.push(tryAt(centreX + moveX, centreY + moveY, usualSize));
    }
  }
  coarse.sort((first, second) => second.score - first.score);
  if (coarse[0].score < NO_LONG_NUMBER_SCORE) {
    return { choices: [], x: centreX, y: centreY };
  }
  const likelyStarts = separatePlaces(coarse, 1.5 * coarseStep).slice(0, 3);
  const mayBeShort = coarse[0].score >= NO_NUMBER_SCORE;
  if (!mayBeShort) {
    bestByText.clear();
  }
  for (const start of mayBeShort ? likelyStarts : []) {
    for (const size of COUNT_TEXT_SIZES) {
      for (const moveY of [-coarseStep / 2, 0, coarseStep / 2]) {
        for (const moveX of [-coarseStep / 2, 0, coarseStep / 2]) {
          tryAt(start.x + moveX, start.y + moveY, size * height);
        }
      }
    }
  }
  const bestShort = Math.max(0, ...[...bestByText.values()].map(choice => choice.score));
  if (mayBeShort && bestShort < CERTAIN_SHORT_SCORE) {
    tryLongerNumbers(source, reader, endings, height, columns, bestByText);
  }
  const bestSoFar = Math.max(0, ...[...bestByText.values()].map(choice => choice.score));
  if (isPlaceExact || bestSoFar < CLEARLY_SHORTER_SCORE) {
    const rows = new Set(likelyStarts.map(start => start.y));
    if (isPlaceKnown) {
      rows.add(centreY - coarseStep).add(centreY).add(centreY + coarseStep);
    }
    const reach = isPlaceExact ? usualSize / reader.cellsPerEm : COUNT_REACH_ACROSS * height;
    tryFittedNumbers(source, reader, centreX, reach, rows, place, isPlaceExact, bestByText);
  }
  // A box's frame beside a short number can pass for more digits, but never clearly.
  let likely = [...bestByText.values()].filter(choice => choice.score >= leastCountScore(choice.number));
  if (isPlaceExact) {
    likely = likely.filter(choice => Math.abs(choice.x - centreX) <= CENTRED_REACH * place.width);
  }
  likely.sort((first, second) => second.score - first.score);
  const single = onePerNumber(likely);
  const choices = (isPlaceExact ? single : withWholeFirst(withLongerFirst(single))).slice(0, COUNT_CHOICES);
  return { choices, x: choices[0]?.x ?? centreX, y: choices[0]?.y ?? centreY };
}

// ---------- veterans ----------
// A veteran's card wears a pale gold chevron in its top left corner. Measured in card widths.
const CHEVRON = { left: 0.035, top: 0.075, width: 0.195, height: 0.13 };
const CHEVRON_GRID = { columns: 18, rows: 12 };
const CHEVRON_ARM = 0.5; // how much of the chevron's height its arms are thick
const CHEVRON_SCORE = 0.6;

function isOnChevron(column, row) {
  const across = (column + 0.5) / CHEVRON_GRID.columns;
  const down = (row + 0.5) / CHEVRON_GRID.rows;
  const armTop = (1 - CHEVRON_ARM) * (1 - Math.abs(2 * across - 1));
  return down >= armTop && down <= armTop + CHEVRON_ARM;
}

// How much lighter the chevron's shape is than the art around it, as a correlation, in one colour.
function chevronCorrelation(patch, channel) {
  const cells = CHEVRON_GRID.columns * CHEVRON_GRID.rows;
  let sum = 0;
  let squares = 0;
  let onShape = 0;
  let sumOnShape = 0;
  for (let cell = 0; cell < cells; cell += 1) {
    const value = patch[cell * 3 + channel];
    sum += value;
    squares += value * value;
    if (isOnChevron(cell % CHEVRON_GRID.columns, Math.floor(cell / CHEVRON_GRID.columns))) {
      onShape += 1;
      sumOnShape += value;
    }
  }
  const spread = (squares - (sum * sum) / cells) * (onShape - (onShape * onShape) / cells);
  return spread > 0 ? (sumOnShape - (onShape * sum) / cells) / Math.sqrt(spread) : 0;
}

// The best of the three colours counts, since the ground behind is blue, orange, green, red or grey.
function chevronScore(image, place) {
  const patch = new Float32Array(CHEVRON_GRID.columns * CHEVRON_GRID.rows * 3);
  const step = place.width * 0.01;
  let best = 0;
  for (let moveY = -2; moveY <= 2; moveY += 1) {
    for (let moveX = -2; moveX <= 2; moveX += 1) {
      const left = place.x + CHEVRON.left * place.width + moveX * step;
      const top = place.y + CHEVRON.top * place.width + moveY * step;
      if (samplePatch(image, left, top, CHEVRON.width * place.width, CHEVRON.height * place.width, CHEVRON_GRID, patch)) {
        for (let channel = 0; channel < 3; channel += 1) {
          best = Math.max(best, chevronCorrelation(patch, channel));
        }
      }
    }
  }
  return best;
}

function finishedCard(image, group, card) {
  const { match, choices } = card;
  const isTroopSure = match.score >= SURE_SCORE && match.score - match.ranked[1][1] >= SURE_LEAD;
  const isCountSure = choices.length > 1 && choices[0].score >= SURE_COUNT_SCORE && choices[0].score - choices[1].score >= SURE_COUNT_LEAD;
  return {
    id: match.id, score: match.score, others: match.ranked.slice(1, 4).map(entry => entry[0]),
    count: choices[0]?.number ?? 1, choices, isTroopSure, isCountSure,
    isVeteran: chevronScore(image, groupPlace(group, card.column, card.row)) >= CHEVRON_SCORE,
    column: card.column, row: card.row, ...groupPlace(group, card.column, card.row),
  };
}

// ---------- the Power the window prints ----------
// A number as the game may write it: thousands set apart by a comma or a space, as on the player's system.
function writtenForms(number) {
  const digits = String(number);
  if (digits.length < 4) {
    return [digits];
  }
  return POWER_SEPARATORS.map(separator => digits.replace(/\B(?=(\d{3})+$)/g, separator));
}

// Every choice of counts likely enough to be taken, with the Power it adds up to, likeliest first.
function countCombinations(cards, powerById) {
  let combinations = [{ power: 0, penalty: 0, counts: [] }];
  for (const card of cards) {
    const grown = [];
    for (const combination of combinations) {
      for (const choice of card.choices) {
        grown.push({
          power: combination.power + choice.number * powerById.get(card.id),
          penalty: combination.penalty + Math.max(0, card.choices[0].score - choice.score),
          counts: [...combination.counts, choice.number],
        });
      }
    }
    grown.sort((first, second) => first.penalty - second.penalty);
    combinations = grown.filter(combination => combination.penalty <= MOST_COUNT_PENALTY).slice(0, 300);
  }
  return combinations;
}

// Windows of the band above a group's cards, each just wide enough for a text of this many columns: the fist beside the
// number would spoil a wider one.
function windowsAbove(source, reader, group, columnCount, textColumnCount) {
  const areas = [];
  const height = group.width * CARD_HEIGHT;
  const right = group.x + columnCount * group.width * COLUMN_STEP;
  const columns = textColumnCount + POWER_MARGIN_COLUMNS;
  for (const size of POWER_TEXT_SIZES) {
    const textSize = size * height;
    const step = textSize / 12;
    for (let y = group.y - 0.5 * height; y <= group.y - 0.12 * height; y += step) {
      for (let x = group.x + group.width * 0.6; x <= right; x += step) {
        areas.push({ ...textWindow(source, x, y, textSize, columns, reader), x, y, textSize });
      }
    }
  }
  return areas;
}

// The windows that look most like one of the likeliest sums. Sums of one length share most of their shape, so the right
// one's place is among them even when it isn't one of these few.
function likelyPowerWindows(source, reader, group, columnCount, texts) {
  const ranked = [];
  for (const area of windowsAbove(source, reader, group, columnCount, textColumns(reader, texts[0]))) {
    let score = 0;
    for (const text of texts.slice(0, POWER_TEXTS_FIRST)) {
      score = Math.max(score, textScore(reader, area, text));
    }
    ranked.push({ area, score });
  }
  ranked.sort((first, second) => second.score - first.score);
  return ranked.slice(0, POWER_WINDOWS_KEPT).map(entry => entry.area);
}

// How well a place shows a text when the text is free to move and grow a little: digits differ in width, so each number
// must be lined up by itself before two are compared.
function alignedScore(source, reader, spot, sizes, text, areasByKey) {
  const columns = textColumns(reader, text) + POWER_MARGIN_COLUMNS;
  let best = { score: 0, size: sizes[0] };
  for (const size of sizes) {
    const key = columns + '/' + size;
    if (!areasByKey.has(key)) {
      const step = size / 24;
      const areas = [];
      for (let moveY = -2; moveY <= 2; moveY += 1) {
        for (let moveX = -3; moveX <= 3; moveX += 1) {
          areas.push(textWindow(source, spot.x + moveX * step, spot.y + moveY * step, size, columns, reader));
        }
      }
      areasByKey.set(key, areas);
    }
    for (const area of areasByKey.get(key)) {
      const score = textScore(reader, area, text);
      if (score > best.score) {
        best = { score, size };
      }
    }
  }
  return best;
}

// The number printed at a place, whatever it is: starting from a likely sum, its digits are changed one at a time for as
// long as that fits better. So a sum that merely looks similar isn't taken for the printed number.
function printedNumberAt(source, reader, spot, startText, cardHeight) {
  const areasByKey = new Map();
  const start = alignedScore(source, reader, spot, POWER_CLOSE_SIZES.map(size => size * cardHeight), startText, areasByKey);
  const sizes = [start.size - 0.01 * cardHeight, start.size, start.size + 0.01 * cardHeight];
  let best = { text: startText, score: start.score };
  let hasChanged = true;
  while (hasChanged) {
    hasChanged = false;
    const { text } = best;
    for (let position = 0; position < text.length; position += 1) {
      if (!/\d/.test(text[position])) {
        continue;
      }
      for (let digit = position === 0 ? 1 : 0; digit <= 9; digit += 1) {
        const changed = text.slice(0, position) + digit + text.slice(position + 1);
        const { score } = alignedScore(source, reader, spot, sizes, changed, areasByKey);
        if (score > best.score) {
          best = { text: changed, score };
          hasChanged = true;
        }
      }
    }
  }
  return best;
}

// Compares the cards' sum with the Power the window prints. The likely counts' sums only show where it is printed. It
// counts as confirmed when the number read there is exactly the sum of the likeliest counts, or of counts nearly as
// likely, which are then taken.
function checkPower(source, reader, group, cards, columnCount) {
  const troops = cards.filter(card => card.id !== CATAPULT_ID);
  if (troops.length === 0) {
    return false;
  }
  const combinationByText = new Map();
  for (const combination of countCombinations(troops, reader.powerById)) {
    for (const text of writtenForms(combination.power)) {
      if (!combinationByText.has(text)) {
        combinationByText.set(text, combination); // likelier counts with the same sum came first
      }
    }
  }
  const cardHeight = group.width * CARD_HEIGHT;
  let printed = null;
  for (const pattern of new Set([...combinationByText.keys()].map(patternOf))) {
    const texts = [...combinationByText.keys()].filter(text => patternOf(text) === pattern);
    let best = null;
    for (const area of likelyPowerWindows(source, reader, group, columnCount, texts)) {
      for (const text of texts) {
        const score = textScore(reader, area, text);
        if (!best || score > best.score) {
          best = { score, area, text };
        }
      }
    }
    const read = best && printedNumberAt(source, reader, best.area, best.text, cardHeight);
    if (read && (!printed || read.score > printed.score)) {
      printed = { ...read, area: best.area };
    }
  }
  if (!printed) {
    return false;
  }
  // The likeliest counts stand unless the print clearly says otherwise: one misread digit of it may fit other counts.
  const likeliest = [...combinationByText.values()][0];
  const sizes = POWER_CLOSE_SIZES.map(size => size * cardHeight);
  const areasByKey = new Map();
  for (const text of writtenForms(likeliest.power)) {
    const { score } = alignedScore(source, reader, printed.area, sizes, text, areasByKey);
    if (patternOf(text) === patternOf(printed.text) && combinationByText.has(printed.text) && score > printed.score - POWER_LEAD) {
      printed = { ...printed, text, score };
    }
  }
  const combination = combinationByText.get(printed.text);
  const leastScore = printed.text.replace(/\D/g, '').length >= 5 ? LONG_POWER_SCORE : POWER_SCORE;
  if (printed.score < leastScore || !combination) {
    return false;
  }
  troops.forEach((card, index) => {
    card.count = combination.counts[index];
    card.isCountSure = true;
  });
  return true;
}

// ---------- whose cards ----------
// The mission window titles its cards "Enemy Power" in a dull red; the player's windows have no such writing. The brown
// ground around the battlefield's bar has less blue, and the army window's red ornaments are lines, lower than writing.
function isTitleRed(red, green, blue) {
  return red > 90 && red > 1.35 * green && blue > 0.8 * green && blue < 1.35 * green;
}

function hasRedTitle(source, group, columnCount) {
  const height = group.width * CARD_HEIGHT;
  const top = Math.max(0, Math.round(group.y - 0.55 * height));
  const bottom = Math.max(0, Math.round(group.y - 0.1 * height));
  const left = Math.max(0, Math.round(group.x));
  const right = Math.min(source.width, Math.round(group.x + columnCount * group.width * COLUMN_STEP));
  let redRows = 0;
  for (let y = top; y < bottom; y += 1) {
    let redPixels = 0;
    for (let x = left; x < right; x += 1) {
      const index = (y * source.width + x) * 4;
      if (isTitleRed(source.data[index], source.data[index + 1], source.data[index + 2])) {
        redPixels += 1;
      }
    }
    if (redPixels > height * 0.05) {
      redRows += 1;
    }
  }
  return redRows > height * 0.08;
}

// The choice of each card that stands in its card's middle, if the grid's first middle and its step across are these.
function centredChoices(group, firstMiddle, step) {
  const centred = [];
  for (const card of group.cards) {
    const middle = firstMiddle + card.column * step;
    const choice = card.choices.find(candidate => Math.abs(candidate.x - middle) <= GRID_REACH * group.width);
    if (choice) {
      centred.push({ card, choice });
    }
  }
  return centred;
}

// A number read with a digit too few or too many stands aside of its card's middle and pulls the grid with it. The right
// one is nearly always among the card's choices, so the grid is taken on which the most cards have a centred choice.
function settleGrid(group) {
  let best = [];
  let bestScore = 0;
  const usualStep = group.width * COLUMN_STEP;
  for (const first of group.cards) {
    for (const second of group.cards.filter(card => card.column > first.column)) {
      for (const firstChoice of first.choices) {
        for (const secondChoice of second.choices) {
          const step = (secondChoice.x - firstChoice.x) / (second.column - first.column);
          if (Math.abs(step / usualStep - 1) > GRID_WIDTH_CHANGE) {
            continue;
          }
          const centred = centredChoices(group, firstChoice.x - first.column * step, step);
          const score = centred.reduce((sum, entry) => sum + entry.choice.score, 0);
          if (score > bestScore) {
            best = centred;
            bestScore = score;
          }
        }
      }
    }
  }
  if (best.length < 3) {
    return;
  }
  const grid = { width: group.width, cards: [] };
  for (const { card, choice } of best) {
    grid.cards.push({
      column: card.column, row: card.row, foundX: choice.x - group.width / 2, foundY: choice.y - group.width * CARD_HEIGHT * COUNT_CENTRE,
    });
  }
  fitGroup(grid);
  // The cards' places were worked out from their middles with the old width.
  group.x = grid.x + (group.width - grid.width) / 2;
  group.y = grid.y + ((group.width - grid.width) * CARD_HEIGHT * COUNT_CENTRE);
  group.width = grid.width;
}

// Reads the cards that may show a long number, or the end of one, once more, now that the grid tells where each number's middle is.
function rereadLongCounts(source, reader, group) {
  if (group.cards.length < 3) {
    return;
  }
  for (const card of group.cards) {
    if (card.choices.some(choice => choice.number > 999)) {
      const count = readCount(source, reader, groupPlace(group, card.column, card.row), true, true);
      const middle = groupPlace(group, card.column, card.row).x + group.width / 2;
      const centred = card.choices.filter(choice => Math.abs(choice.x - middle) <= CENTRED_REACH * group.width);
      const choices = [...count.choices, ...centred].sort((first, second) => second.score - first.score);
      if (choices.length > 0) {
        card.choices = onePerNumber(choices).slice(0, COUNT_CHOICES);
      }
    }
  }
}

function finishedGroup(source, image, reader, group) {
  settleGrid(group);
  rereadLongCounts(source, reader, group);
  const firstColumn = Math.min(...group.cards.map(card => card.column));
  const firstRow = Math.min(...group.cards.map(card => card.row));
  const corner = groupPlace(group, firstColumn, firstRow);
  group.x = corner.x;
  group.y = corner.y;
  for (const card of group.cards) {
    card.column -= firstColumn;
    card.row -= firstRow;
  }
  const columnCount = Math.max(...group.cards.map(card => card.column)) + 1;
  const rowCount = Math.max(...group.cards.map(card => card.row)) + 1;
  const cards = group.cards.map(card => finishedCard(image, group, card));
  cards.sort((first, second) => first.row - second.row || first.column - second.column);
  const isPowerConfirmed = checkPower(source, reader, group, cards, columnCount);
  return { side: hasRedTitle(source, group, columnCount) ? 'enemy' : 'mine', columnCount, rowCount, cardWidth: group.width, cards, isPowerConfirmed };
}

// ---------- the whole screenshot ----------
function cardWidths(source) {
  const widths = [];
  const smallest = Math.max(SMALLEST_CARD, SMALLEST_SHARE * source.height);
  for (let width = smallest; width <= Math.min(LARGEST_CARD, source.width, source.height / CARD_HEIGHT); width *= SIZE_STEP) {
    widths.push(width);
  }
  return widths;
}

// The groups of cards at these card sizes, beside those found before. It stops early at a grid of this many cards.
function groupsAtWidths(source, image, reader, widths, enoughCards = Infinity, groupsBefore = []) {
  const spots = [];
  for (const width of widths) {
    spotsAtWidth(image, reader, width, spots);
  }
  const groups = [];
  const taken = groupsBefore.flatMap(group => group.cards.map(card => groupPlace(group, card.column, card.row)));
  for (const spot of thinnedSpots(spots)) {
    if (taken.some(place => overlaps(place, spot))) {
      continue;
    }
    const anchor = cardAt(source, image, reader, spot, false, false);
    if (!anchor) {
      continue;
    }
    const group = growGroup(source, image, reader, anchor, taken, enoughCards);
    // A card alone is hardly a window, so it must be clear.
    if (group.cards.length === 1 && anchor.choices[0].score < CLEAR_COUNT_SCORE) {
      continue;
    }
    taken.push(...group.cards.map(card => groupPlace(group, card.column, card.row)));
    groups.push(group);
    if (group.cards.length >= enoughCards) {
      break;
    }
  }
  return groups;
}

// A cut-out's cards have no known size. A first search at every size only measures it, by the distance between cards; a
// second then finds them all. All windows on a screen are drawn at one scale, so the others' cards are as large, or stand
// to them as the army window's to the bar's.
function groupsInCutOut(source, image, reader) {
  const rough = groupsAtWidths(source, image, reader, cardWidths(source), CARDS_THAT_TELL_SIZE);
  rough.sort((first, second) => second.cards.length - first.cards.length);
  if (rough.length === 0 || rough[0].cards.length === 1) {
    return rough;
  }
  const width = rough[0].width;
  const barShare = USUAL_WIDTHS[1] / USUAL_WIDTHS[0];
  // The measured size goes first: at another size, part of one of its cards can pass for a card of its own.
  const groups = groupsAtWidths(source, image, reader, [width]);
  return [...groups, ...groupsAtWidths(source, image, reader, [width * barShare, width / barShare], Infinity, groups)];
}

// Whether the cards found at a full screen's sizes really have such a size, measured by the distance between them: a
// cut-out's height can suggest one that is only nearly right.
function isFullScreen(groups, usualWidths) {
  const largest = groups.slice().sort((first, second) => second.cards.length - first.cards.length)[0];
  if (!largest || largest.cards.length === 1) {
    return false;
  }
  return usualWidths.some(width => Math.abs(largest.width / width - 1) < FULL_SCREEN_TOLERANCE);
}

// picture: { width, height, data } as from a canvas. Returns the groups of cards found, largest cards first, each
// { side, columnCount, rowCount, isPowerConfirmed, cards }. A full screen's cards have known sizes; a cut-out's don't.
export function readScreenshot(picture, reader) {
  const source = { width: picture.width, height: picture.height, data: picture.data, light: lightOf(picture) };
  const image = imageSums(source);
  const usualWidths = USUAL_WIDTHS.map(share => share * source.height).filter(width => width >= SMALLEST_CARD);
  const isScreenShaped = source.width / source.height >= NARROWEST_SCREEN;
  let groups = isScreenShaped ? groupsAtWidths(source, image, reader, usualWidths) : [];
  if (!isFullScreen(groups, usualWidths)) {
    const cutOutGroups = groupsInCutOut(source, image, reader);
    groups = cutOutGroups.length > 0 ? cutOutGroups : groups;
  }
  const finished = [];
  for (const group of groups) {
    finished.push(finishedGroup(source, image, reader, group));
  }
  return finished.sort((first, second) => second.cardWidth - first.cardWidth);
}

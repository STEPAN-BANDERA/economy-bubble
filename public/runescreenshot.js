// Reads a screenshot of Path of Exile 2's "Runeshape Combinations" book (Expedition), for the Expedition runes tab. Pure
// functions over pixels: public/runescreenshot-worker.js runs them off the page's thread, scripts/test_rune_screenshot.mjs
// in Node.
//
// The book lists what a remnant's runes can become: a line of rune tiles each, and the reward in words. So:
// 1. spotsAtSize looks for anything that resembles a rune, at every likely tile size, on a coarse grid;
// 2. the size where most runes are found is measured exactly, and so is where the tiles' grid stands;
// 3. each line is walked tile by tile, and every tile is compared with every rune;
// 4. the whole line is compared with the game's list of combinations. A line names its reward even when one tile is
//    unclear, since few combinations are alike;
// 5. the reward's words are compared with what the combination should say. That confirms the line, and tells apart the
//    few rewards that share their runes.
// A line that stays doubtful says so (isSure), with every reward it may be.

import { bytesFromText, correlation, rectangleSum, sumBefore, summedTable } from './imagematch.js';

// Proportions measured on the game's window at 1080p, in tile sizes (the square a rune's drawing fills, 33 pixels there).
const TILE_STEP = 1.227;
const USUAL_TILE_SHARE = 0.0306; // a tile's size as a share of the screen's height
const TEXT_SIZE = 0.571; // the em
const TEXT_RIGHT_EDGE = 14.03; // where rewards end, from the middle of the line's first tile
const TEXT_LINES_BELOW = [0.06, 1.18]; // the words' middle under the tiles' middle: beside them, or on a line of their own

const SMALLEST_TILE = 16;
const LARGEST_TILE = 110;
const SIZE_STEP = 1.08;
const NARROWEST_SCREEN = 1.3; // width by height; anything narrower is a cut-out
const USUAL_SIZE_SPREAD = [0.96, 1, 1.04];

const COARSE_CELLS = 8;
const FEWEST_INK_CONTRAST = 14; // brightness steps; an emptier patch holds no rune
const DARKEST_PAPER = 90; // the average light of a tile is above this; the world around the book is darker
const SPOT_SCORE = 0.7;
const RUNE_SCORE = 0.8; // on the full grid: surely a rune
const TILE_SCORE = 0.5; // on the full grid, where a tile is expected
const FIRST_TILE_SCORE = 0.65; // where a line begins, though its height isn't known yet
const FEWEST_RUNES = 2; // the shortest combination
const MOST_RUNES = 10;
const SPOTS_TRIED = 12;
const SPOTS_MEASURED = 60;
const SAME_LINE = 0.5; // in tile sizes
const LINE_SCORE = 0.62;
const LINE_LEAD = 0.04; // over the next best combination of other runes
const TEXT_SCORE = 0.55;
const TEXT_SIZE_STEP = 0.02;
const TEXT_LEAD = 0.05; // how much better a reward must fit than another, where the two differ
const DIFFERENT_INK = 60; // of 255: columns where two rewards differ by less count as the same

// ---------- the data ----------
// Which cells are compared: not the outer edge, where a tile's frame shows, nor its corners, where some frames have
// ornaments.
function comparedCells(cells) {
  const compared = [];
  const edge = cells / 16;
  const corner = cells * 0.3;
  for (let row = 0; row < cells; row += 1) {
    for (let column = 0; column < cells; column += 1) {
      const fromTop = Math.min(row, cells - 1 - row);
      const fromSide = Math.min(column, cells - 1 - column);
      if (fromTop >= edge && fromSide >= edge && fromTop + fromSide >= corner) {
        compared.push(row * cells + column);
      }
    }
  }
  return compared;
}

function pickedCells(patch, compared) {
  const picked = new Float32Array(compared.length);
  for (let index = 0; index < compared.length; index += 1) {
    picked[index] = patch[compared[index]];
  }
  return picked;
}

// Averages a square grid down to fewer cells.
function shrunkGrid(values, cells, fewerCells) {
  const block = cells / fewerCells;
  const shrunk = new Float32Array(fewerCells * fewerCells);
  for (let row = 0; row < cells; row += 1) {
    for (let column = 0; column < cells; column += 1) {
      const target = Math.floor(row / block) * fewerCells + Math.floor(column / block);
      shrunk[target] += values[row * cells + column] / (block * block);
    }
  }
  return shrunk;
}

// Takes out the average and scales to length 1, so that the product of two patches is their correlation. Returns the
// contrast it found.
function normalise(patch) {
  let sum = 0;
  for (const value of patch) {
    sum += value;
  }
  const average = sum / patch.length;
  let squares = 0;
  for (let index = 0; index < patch.length; index += 1) {
    patch[index] -= average;
    squares += patch[index] * patch[index];
  }
  const length = Math.sqrt(squares) || 1;
  for (let index = 0; index < patch.length; index += 1) {
    patch[index] /= length;
  }
  return Math.sqrt(squares / patch.length);
}

// public/data/expedition-rune-shapes-poe2.json and expedition-runes-poe2.json's recipes, ready to compare.
export function prepareRuneReader(shapeData, recipes) {
  const fineCells = comparedCells(shapeData.cells);
  const coarseCells = comparedCells(COARSE_CELLS);
  const shapes = [];
  const shapeByText = new Map();
  const shapeOfRune = new Map();
  for (const [runeId, text] of Object.entries(shapeData.shapes)) {
    if (!shapeByText.has(text)) { // Bait and Power look the same: one shape
      const bytes = bytesFromText(text);
      const fine = pickedCells(bytes, fineCells);
      const coarse = pickedCells(shrunkGrid(bytes, shapeData.cells, COARSE_CELLS), coarseCells);
      normalise(fine);
      normalise(coarse);
      shapeByText.set(text, shapes.length);
      shapes.push({ fine, coarse });
    }
    shapeOfRune.set(runeId, shapeByText.get(text));
  }
  const glyphs = new Map();
  for (const [character, entry] of Object.entries(shapeData.glyphs.characters)) {
    glyphs.set(character, { columns: entry.columns, advance: entry.advance, pixels: bytesFromText(entry.pixels) });
  }
  return {
    cells: shapeData.cells, fineCells, coarseCells, shapes, glyphs, glyphRows: shapeData.glyphs.rows, cellsPerEm: shapeData.glyphs.cellsPerEm,
    recipes: recipes.map(recipe => ({ recipe, shapes: recipe.runes.map(rune => shapeOfRune.get(rune)) })),
  };
}

// ---------- pixels ----------
// The runes are drawn in black, purple and gold on light paper. The darkest of a pixel's three colours is low in all
// three inks and high on the paper, so its opposite is "ink".
function inkOf(picture) {
  const { width, height, data } = picture;
  const ink = new Uint8Array(width * height);
  for (let index = 0; index < ink.length; index += 1) {
    ink[index] = 255 - Math.min(data[index * 4], data[index * 4 + 1], data[index * 4 + 2]);
  }
  return { width, height, stride: width + 1, ink, sums: summedTable(ink, width, height) };
}

function inkBefore(image, x, y) {
  return sumBefore(image.sums, image.stride, x, y);
}

function averageInk(image, left, top, size) {
  return rectangleSum(image.sums, image.stride, left, top, left + size, top + size) / (size * size);
}

function isInside(image, left, top, size) {
  return left >= 0 && top >= 0 && left + size <= image.width && top + size <= image.height;
}

// A square's ink on a grid of cells.
function samplePatch(image, left, top, size, cells) {
  const patch = new Float32Array(cells * cells);
  const cell = size / cells;
  // Each corner of the grid is shared by four cells, so the corners are worked out once.
  let above = new Float64Array(cells + 1);
  let below = new Float64Array(cells + 1);
  for (let column = 0; column <= cells; column += 1) {
    above[column] = inkBefore(image, Math.min(image.width, left + column * cell), top);
  }
  for (let row = 0; row < cells; row += 1) {
    const y = Math.min(image.height, top + (row + 1) * cell);
    for (let column = 0; column <= cells; column += 1) {
      below[column] = inkBefore(image, Math.min(image.width, left + column * cell), y);
    }
    for (let column = 0; column < cells; column += 1) {
      patch[row * cells + column] = (below[column + 1] - below[column] - above[column + 1] + above[column]) / (cell * cell);
    }
    [above, below] = [below, above];
  }
  return patch;
}

// ---------- finding runes ----------
function spotsAtSize(image, reader, size) {
  const spots = [];
  const step = size / COARSE_CELLS;
  for (let y = 0; y + size <= image.height; y += step) {
    for (let x = 0; x + size <= image.width; x += step) {
      if (255 - averageInk(image, x, y, size) < DARKEST_PAPER) {
        continue;
      }
      const patch = pickedCells(samplePatch(image, x, y, size, COARSE_CELLS), reader.coarseCells);
      if (normalise(patch) < FEWEST_INK_CONTRAST) {
        continue;
      }
      let best = 0;
      for (const shape of reader.shapes) {
        best = Math.max(best, correlation(patch, shape.coarse));
      }
      if (best >= SPOT_SCORE) {
        spots.push({ x: x + size / 2, y: y + size / 2, size, score: best });
      }
    }
  }
  return thinnedSpots(spots);
}

// The best spot of every heap of spots around one rune. x and y are middles from here on.
function thinnedSpots(spots) {
  const kept = [];
  for (const spot of spots.sort((first, second) => second.score - first.score)) {
    const isTaken = kept.some(other => Math.abs(other.x - spot.x) < spot.size * 0.6 && Math.abs(other.y - spot.y) < spot.size * 0.6);
    if (!isTaken) {
      kept.push(spot);
    }
  }
  return kept;
}

// How well each shape fits a tile, and the best of them.
function shapeScores(image, reader, x, y, size) {
  const left = x - size / 2;
  const top = y - size / 2;
  if (!isInside(image, left, top, size)) {
    return null;
  }
  const patch = pickedCells(samplePatch(image, left, top, size, reader.cells), reader.fineCells);
  normalise(patch);
  const scores = new Float32Array(reader.shapes.length);
  let best = 0;
  for (let index = 0; index < reader.shapes.length; index += 1) {
    scores[index] = correlation(patch, reader.shapes[index].fine);
    best = Math.max(best, scores[index]);
  }
  return { scores, best };
}

// Climbs from a rough place and size to where a rune fits best.
function measuredSpot(image, reader, spot) {
  let current = { x: spot.x, y: spot.y, size: spot.size, score: shapeScores(image, reader, spot.x, spot.y, spot.size)?.best ?? 0 };
  for (let step = spot.size / 16; step >= spot.size / 130; step /= 2) {
    let isBetter = true;
    while (isBetter) {
      isBetter = false;
      for (const [moveX, moveY, grow] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
        const next = { x: current.x + moveX * step, y: current.y + moveY * step, size: current.size + grow * step };
        next.score = shapeScores(image, reader, next.x, next.y, next.size)?.best ?? 0;
        if (next.score > current.score + 0.0005) {
          current = next;
          isBetter = true;
        }
      }
    }
  }
  return current;
}

function confirmedRunes(image, reader, spots) {
  const measured = spots.map(spot => measuredSpot(image, reader, spot));
  return thinnedSpots(measured.filter(spot => spot.score >= RUNE_SCORE));
}

// The coarse look finds rune-like scenery too, more of it the smaller the size. So each size is judged by how its best
// few spots do on the full grid, then the rest are measured for the best size only.
function runesAtSizes(image, reader, sizes) {
  let best = [];
  let bestTotal = 0;
  for (const size of sizes) {
    const spots = spotsAtSize(image, reader, size);
    let total = 0;
    for (const rune of confirmedRunes(image, reader, spots.slice(0, SPOTS_TRIED))) {
      total += rune.score;
    }
    if (total > bestTotal) {
      bestTotal = total;
      best = spots;
    }
  }
  return confirmedRunes(image, reader, best.slice(0, SPOTS_MEASURED));
}

function sizesBetween(smallest, largest) {
  const sizes = [];
  for (let size = smallest; size <= largest; size *= SIZE_STEP) {
    sizes.push(size);
  }
  return sizes;
}

// A full screen's tiles have a known size; a cut-out's don't.
function findRunes(image, reader) {
  if (image.width / image.height >= NARROWEST_SCREEN) {
    const usual = image.height * USUAL_TILE_SHARE;
    const runes = runesAtSizes(image, reader, USUAL_SIZE_SPREAD.map(share => usual * share));
    if (runes.length >= FEWEST_RUNES) {
      return runes;
    }
  }
  return runesAtSizes(image, reader, sizesBetween(SMALLEST_TILE, Math.min(LARGEST_TILE, image.height)));
}

// ---------- the lines ----------
function median(values) {
  const sorted = [...values].sort((first, second) => first - second);
  return sorted[Math.floor(sorted.length / 2)];
}

// The runes found, grouped by the line they stand on, from the top.
function linesOf(runes, size) {
  const groups = [];
  for (const rune of [...runes].sort((first, second) => first.y - second.y)) {
    const last = groups[groups.length - 1];
    if (last && rune.y - last[last.length - 1].y < size * SAME_LINE) {
      last.push(rune);
    } else {
      groups.push([rune]);
    }
  }
  return groups;
}

// The distance between tiles, from neighbours on the same line.
function measuredStep(lines, size) {
  const steps = [];
  for (const line of lines) {
    const sorted = [...line].sort((first, second) => first.x - second.x);
    for (let index = 1; index < sorted.length; index += 1) {
      const distance = sorted[index].x - sorted[index - 1].x;
      const tiles = Math.round(distance / (size * TILE_STEP));
      if (tiles >= 1 && Math.abs(distance / tiles - size * TILE_STEP) < size * 0.1) {
        steps.push(distance / tiles);
      }
    }
  }
  return steps.length > 0 ? median(steps) : size * TILE_STEP;
}

// A tile stands where the grid says, give or take a pixel or so.
function tileAt(image, reader, x, y, size) {
  const reach = size / 24;
  let best = null;
  for (const moveY of [0, -reach, reach]) {
    for (const moveX of [0, -reach, reach]) {
      const tile = shapeScores(image, reader, x + moveX, y + moveY, size);
      if (tile && (!best || tile.best > best.best)) {
        best = tile;
      }
    }
  }
  return best;
}

// How far left the lines begin: where walking left from the runes found ends, for most of them.
function firstColumn(image, reader, lines, size, step) {
  const starts = [];
  for (const line of lines) {
    const anchor = line.reduce((best, rune) => (rune.score > best.score ? rune : best));
    let x = anchor.x;
    let tile = tileAt(image, reader, x - step, anchor.y, size);
    while (tile && tile.best >= TILE_SCORE) {
      x -= step;
      tile = tileAt(image, reader, x - step, anchor.y, size);
    }
    starts.push(x);
  }
  return median(starts);
}

// Every line has a tile in the first column, so looking down that column finds them all, also those whose runes the
// coarse look missed.
function lineHeights(image, reader, firstX, size) {
  const spots = [];
  for (let y = size / 2; y + size / 2 <= image.height; y += size / 24) {
    const tile = shapeScores(image, reader, firstX, y, size);
    if (tile && tile.best >= FIRST_TILE_SCORE) {
      spots.push({ x: firstX, y, size, score: tile.best });
    }
  }
  return thinnedSpots(spots).map(spot => spot.y).sort((first, second) => first - second);
}

// The line's exact height: the coarse steps down the column leave it a pixel or so off.
function settledHeight(image, reader, firstX, y, size) {
  let bestY = y;
  let bestScore = 0;
  for (let move = -size / 24; move <= size / 24; move += size / 96) {
    const score = shapeScores(image, reader, firstX, y + move, size)?.best ?? 0;
    if (score > bestScore) {
      bestScore = score;
      bestY = y + move;
    }
  }
  return bestY;
}

// The line's tiles from the left. One blurred tile doesn't end the line when another follows it.
function walkLine(image, reader, firstX, y, size, step) {
  const tiles = [];
  let runeCount = 0; // up to the last clear tile
  while (tiles.length < MOST_RUNES) {
    const tile = tileAt(image, reader, firstX + tiles.length * step, y, size);
    if (!tile) {
      break;
    }
    tiles.push(tile);
    if (tile.best >= TILE_SCORE) {
      runeCount = tiles.length;
    } else if (tiles.length - runeCount > 1) {
      break;
    }
  }
  return { firstX, y, tiles, runeCount };
}

// The combinations as long as the line, best first: { recipe, runeKey, score }, the score averaged over the tiles.
function likelyRecipes(reader, tiles, runeCount) {
  const likely = [];
  for (const { recipe, shapes } of reader.recipes) {
    if (shapes.length !== runeCount) {
      continue;
    }
    let total = 0;
    for (let index = 0; index < shapes.length; index += 1) {
      total += tiles[index].scores[shapes[index]];
    }
    likely.push({ recipe, runeKey: shapes.join(), score: total / shapes.length });
  }
  return likely.sort((first, second) => second.score - first.score);
}

// The last tile may be the blurred one, so where the clear tiles make no combination, one more is allowed.
function recipesForLine(reader, line) {
  const likely = likelyRecipes(reader, line.tiles, line.runeCount);
  if ((likely.length > 0 && likely[0].score >= LINE_SCORE) || line.tiles.length === line.runeCount) {
    return likely;
  }
  return likelyRecipes(reader, line.tiles, line.runeCount + 1);
}

// ---------- the reward's words ----------
export function rewardText(recipe) {
  return recipe.count + 'x ' + recipe.reward;
}

// The text's ink as it would be drawn, one value per pixel. Each letter starts at a fraction of a pixel, and shiftX and
// shiftY move the whole text by one.
function drawnText(reader, text, textSize, shiftX = 0, shiftY = 0) {
  const drawn = textInk(reader, text, textSize, shiftX, shiftY);
  normalise(drawn.pixels);
  return drawn;
}

function textInk(reader, text, textSize, shiftX, shiftY) {
  const cell = textSize / reader.cellsPerEm;
  let advance = 0;
  for (const character of text) {
    advance += reader.glyphs.get(character).advance;
  }
  const width = Math.ceil(advance * cell) + 1;
  const height = Math.ceil(reader.glyphRows * cell) + 1;
  const pixels = new Float32Array(width * height);
  let start = (width - 1 + shiftX) / cell - advance; // rewards are aligned to the right
  for (const character of text) {
    const glyph = reader.glyphs.get(character);
    for (let x = Math.max(0, Math.floor(start * cell)); x < Math.min(width, (start + glyph.columns) * cell); x += 1) {
      for (let y = 0; y < height; y += 1) {
        pixels[y * width + x] += glyphInk(glyph, reader.glyphRows, (x + 0.5) / cell - start, (y + 0.5 - shiftY) / cell);
      }
    }
    start += glyph.advance;
  }
  return { width, height, pixels };
}

// A glyph's ink between the middles of its cells; none beyond its edges.
function glyphInk(glyph, rows, x, y) {
  const column = Math.floor(x - 0.5);
  const row = Math.floor(y - 0.5);
  const shareX = x - 0.5 - column;
  const shareY = y - 0.5 - row;
  const at = (atColumn, atRow) => {
    if (atColumn < 0 || atRow < 0 || atColumn >= glyph.columns || atRow >= rows) {
      return 0;
    }
    return glyph.pixels[atRow * glyph.columns + atColumn];
  };
  return (at(column, row) * (1 - shareX) + at(column + 1, row) * shareX) * (1 - shareY)
    + (at(column, row + 1) * (1 - shareX) + at(column + 1, row + 1) * shareX) * shareY;
}

function drawnTextScore(image, drawn, left, top) {
  if (left < 0 || top < 0 || left + drawn.width > image.width || top + drawn.height > image.height) {
    return 0;
  }
  let product = 0;
  let sum = 0;
  let squares = 0;
  for (let y = 0; y < drawn.height; y += 1) {
    for (let x = 0; x < drawn.width; x += 1) {
      const value = image.ink[(top + y) * image.width + left + x];
      product += value * drawn.pixels[y * drawn.width + x];
      sum += value;
      squares += value * value;
    }
  }
  const spread = squares - (sum * sum) / drawn.pixels.length;
  return spread > 0 ? product / Math.sqrt(spread) : 0;
}

// How well the picture shows this reward beside or under the line's tiles, and where: { score, right, top, x, y,
// textSize }, the score 1 for a perfect match. First in whole pixels.
function textMatch(image, reader, line, size, text) {
  let best = { score: 0 };
  const reach = Math.ceil(size * 0.09);
  const textSize = size * TEXT_SIZE;
  const drawn = drawnText(reader, text, textSize);
  for (const below of TEXT_LINES_BELOW) {
    const left = Math.round(line.firstX + size * TEXT_RIGHT_EDGE - drawn.width);
    const top = Math.round(line.y + size * below - drawn.height / 2);
    for (let moveY = -reach; moveY <= reach; moveY += 1) {
      for (let moveX = -reach; moveX <= reach; moveX += 1) {
        const score = drawnTextScore(image, drawn, left + moveX, top + moveY);
        if (score > best.score) {
          best = { score, right: left + moveX + drawn.width, top: top + moveY, textSize };
        }
      }
    }
  }
  return best.score > 0 ? settledTextMatch(image, reader, text, best) : best;
}

// Then in fractions of a pixel, and of the size.
function settledTextMatch(image, reader, text, start) {
  let current = { x: 0, y: 0, textSize: start.textSize, score: start.score };
  const scoreAt = place => {
    const wholeX = Math.floor(place.x);
    const wholeY = Math.floor(place.y);
    const drawn = drawnText(reader, text, place.textSize, place.x - wholeX, place.y - wholeY);
    return drawnTextScore(image, drawn, start.right - drawn.width + wholeX, start.top + wholeY);
  };
  for (const step of [0.5, 0.25, 0.125]) {
    let isBetter = true;
    while (isBetter) {
      isBetter = false;
      for (const [moveX, moveY, grow] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
        const next = {
          x: current.x + moveX * step, y: current.y + moveY * step,
          textSize: current.textSize + grow * step * start.textSize * TEXT_SIZE_STEP,
        };
        next.score = scoreAt(next);
        if (next.score > current.score + 0.0002) {
          current = next;
          isBetter = true;
        }
      }
    }
  }
  return { ...current, right: start.right, top: start.top };
}

// A candidate's reward drawn where it fits the picture best: { left, top, width, height, pixels }.
function placedText(reader, candidate) {
  const { right, top, x, y, textSize } = candidate.match;
  const wholeX = Math.floor(x);
  const wholeY = Math.floor(y);
  const drawn = textInk(reader, rewardText(candidate.recipe), textSize, x - wholeX, y - wholeY);
  return { ...drawn, left: right + wholeX - drawn.width, top: top + wholeY };
}

function placedInk(placed, x, y) {
  const column = x - placed.left;
  const row = y - placed.top;
  if (column < 0 || row < 0 || column >= placed.width || row >= placed.height) {
    return 0;
  }
  return placed.pixels[row * placed.width + column];
}

// How much better the first reward fits than the second, looking only at the columns where the two differ: over the
// whole text, one digit of thirty letters would drown in the paper's stains. Each stands where it fits best itself:
// digits differ in width, so in the other's place all its letters would be a little off.
function textLeadOver(image, first, second) {
  const left = Math.min(first.left, second.left);
  const right = Math.max(first.left + first.width, second.left + second.width);
  const top = Math.min(first.top, second.top);
  const bottom = Math.max(first.top + first.height, second.top + second.height);
  const pictureInk = [];
  const firstInk = [];
  const secondInk = [];
  for (let x = left; x < right; x += 1) {
    let difference = 0;
    for (let y = top; y < bottom; y += 1) {
      difference = Math.max(difference, Math.abs(placedInk(first, x, y) - placedInk(second, x, y)));
    }
    if (difference < DIFFERENT_INK) {
      continue;
    }
    for (let y = top; y < bottom; y += 1) {
      const isInside = x >= 0 && x < image.width && y >= 0 && y < image.height;
      pictureInk.push(isInside ? image.ink[y * image.width + x] : 0);
      firstInk.push(placedInk(first, x, y));
      secondInk.push(placedInk(second, x, y));
    }
  }
  if (pictureInk.length === 0) {
    return 0;
  }
  const [picture, firstShape, secondShape] = [pictureInk, firstInk, secondInk].map(values => {
    const shape = Float32Array.from(values);
    normalise(shape);
    return shape;
  });
  return correlation(picture, firstShape) - correlation(picture, secondShape);
}

// Puts the candidate whose reward the picture shows first, and says by how much it leads the next best.
function decideByText(image, reader, candidates) {
  const leadOver = (first, second) => {
    if (rewardText(first.recipe) === rewardText(second.recipe)) {
      return Infinity; // the same reward, so there is nothing to confuse
    }
    return textLeadOver(image, first.placed, second.placed);
  };
  for (const candidate of candidates) {
    candidate.placed = placedText(reader, candidate);
  }
  let winner = candidates[0];
  for (const candidate of candidates.slice(1)) {
    if (leadOver(winner, candidate) < 0) {
      winner = candidate;
    }
  }
  const others = candidates.filter(candidate => candidate !== winner);
  const lead = Math.min(...others.map(other => leadOver(winner, other)));
  return { ordered: [winner, ...others], lead };
}

// ---------- the answer ----------
function readLine(image, reader, line, size) {
  const place = { x: line.firstX - size / 2, y: line.y - size / 2, tileSize: size, runeCount: line.runeCount };
  const likely = recipesForLine(reader, line);
  if (likely.length === 0 || likely[0].score < LINE_SCORE) {
    return { recipe: null, isSure: false, others: [], ...place };
  }
  const nextOther = likely.find(entry => entry.runeKey !== likely[0].runeKey);
  const isRunesSure = !nextOther || likely[0].score - nextOther.score >= LINE_LEAD;
  // Rewards with the same runes; when the runes are unclear, those with nearly the same.
  let candidates = likely.filter(entry => entry.runeKey === likely[0].runeKey || likely[0].score - entry.score < LINE_LEAD);
  for (const candidate of candidates) {
    candidate.match = textMatch(image, reader, line, size, rewardText(candidate.recipe));
  }
  candidates.sort((first, second) => second.match.score - first.match.score || second.score - first.score);
  const isTextFound = candidates[0].match.score >= TEXT_SCORE;
  let textLead = candidates.length === 1 ? Infinity : 0; // over the next best reward
  if (!isTextFound) {
    candidates.sort((first, second) => second.score - first.score);
  } else if (candidates.length > 1) {
    const decision = decideByText(image, reader, candidates.filter(candidate => candidate.match.score > 0));
    candidates = decision.ordered;
    textLead = decision.lead;
  }
  const isTextSure = isTextFound && textLead >= TEXT_LEAD;
  return {
    recipe: candidates[0].recipe,
    isSure: isTextSure || (candidates.length === 1 && isRunesSure),
    isTextFound,
    others: candidates.slice(1).map(candidate => candidate.recipe),
    score: candidates[0].score,
    textScore: candidates[0].match.score,
    textLead,
    ...place,
    runeCount: candidates[0].recipe.runes.length,
  };
}

// picture: { width, height, data } as from a canvas. Returns the book's lines from the top, each { recipe, isSure, others
// (rewards it may be instead), x, y, tileSize, runeCount }. recipe is null for a line of runes that is no known
// combination, so that nothing is dropped in silence. A line cut off by the window's edge isn't seen.
export function readRuneScreenshot(picture, reader) {
  const image = inkOf(picture);
  const runes = findRunes(image, reader);
  if (runes.length < FEWEST_RUNES) {
    return [];
  }
  const roughSize = median(runes.map(rune => rune.size));
  const lines = linesOf(runes, roughSize);
  // The distance between tiles is measured over many pixels, so it gives the size more exactly than any one rune.
  const step = measuredStep(lines, roughSize);
  const size = step / TILE_STEP;
  const firstX = firstColumn(image, reader, lines, size, step);
  const read = [];
  for (const roughY of lineHeights(image, reader, firstX, size)) {
    const y = settledHeight(image, reader, firstX, roughY, size);
    const line = walkLine(image, reader, firstX, y, size, step);
    if (line.runeCount >= FEWEST_RUNES) {
      read.push(readLine(image, reader, line, size));
    }
  }
  return read;
}

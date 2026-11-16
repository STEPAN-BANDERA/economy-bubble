// What the screenshot readers have in common (armyscreenshot.js, runescreenshot.js): unpacking the stored grids, average
// values of a picture's rectangles, and comparing two patches. Pure functions. How a reader finds its cards or runes, and
// how it reads their text, is its own: they look for different things.

// The data files store grids of bytes as base64 text.
export function bytesFromText(text) {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

// ---------- rectangles ----------
// A summed-area table, so the sum over any rectangle costs four look-ups however large it is. A 4K picture's sum (8.3
// million pixels of at most 255) still fits 32 bits. A pixel's value is values[pixel * step + offset]: canvas data has
// four values to a pixel, a single layer one.
export function summedTable(values, width, height, step = 1, offset = 0) {
  const stride = width + 1;
  const sums = new Uint32Array(stride * (height + 1));
  for (let y = 0; y < height; y += 1) {
    let rowSum = 0;
    for (let x = 0; x < width; x += 1) {
      rowSum += values[(y * width + x) * step + offset];
      sums[(y + 1) * stride + x + 1] = sums[y * stride + x + 1] + rowSum;
    }
  }
  return sums;
}

// The sum over everything left of x and above y, at fractions of a pixel too. stride: the picture's width + 1.
export function sumBefore(sums, stride, x, y) {
  const column = Math.floor(x);
  const row = Math.floor(y);
  const shareX = x - column;
  const shareY = y - row;
  const index = row * stride + column;
  const right = shareX > 0 ? 1 : 0;
  const below = shareY > 0 ? stride : 0;
  const top = sums[index] * (1 - shareX) + sums[index + right] * shareX;
  const bottom = sums[index + below] * (1 - shareX) + sums[index + below + right] * shareX;
  return top * (1 - shareY) + bottom * shareY;
}

export function rectangleSum(sums, stride, left, top, right, bottom) {
  return sumBefore(sums, stride, right, bottom) - sumBefore(sums, stride, left, bottom)
    - sumBefore(sums, stride, right, top) + sumBefore(sums, stride, left, top);
}

// ---------- comparing ----------
// Of two patches with their average taken out and scaled to length 1: 1 when alike, 0 when unrelated.
export function correlation(first, second) {
  let product = 0;
  for (let index = 0; index < first.length; index += 1) {
    product += first[index] * second[index];
  }
  return product;
}

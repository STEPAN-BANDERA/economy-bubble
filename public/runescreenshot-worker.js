// Reads a screenshot's rune combinations off the page's thread (Expedition runes tab). It finds lines (see readRuneScreenshot).
import { prepareRuneReader, readRuneScreenshot } from './runescreenshot.js';
import { answerScreenshots, loadJson } from './screenshotworker.js';

async function loadReader() {
  const [shapes, runes] = await Promise.all([
    loadJson('data/expedition-rune-shapes-poe2.json'), loadJson('data/expedition-runes-poe2.json'),
  ]);
  return prepareRuneReader(shapes, runes.recipes);
}

answerScreenshots(loadReader, readRuneScreenshot);

// Reads a screenshot's troop cards off the page's thread (Field battles tab). It finds groups of cards (see readScreenshot).
import { prepareReader, readScreenshot } from './armyscreenshot.js';
import { answerScreenshots, loadJson } from './screenshotworker.js';

async function loadReader() {
  const [portraits, army] = await Promise.all([loadJson('data/army-portraits-poe2.json'), loadJson('data/army-poe2.json')]);
  return prepareReader(portraits, army.troops);
}

answerScreenshots(loadReader, readScreenshot);

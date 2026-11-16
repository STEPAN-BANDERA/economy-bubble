// Reads a screenshot's troop cards off the page's thread (Field battles tab). Message in: {id, image}, image as
// {width, height, data} from a canvas. Message out: {id, groups} (see readScreenshot) or {id, error}.
import { prepareReader, readScreenshot } from './armyscreenshot.js';

let readerPromise = null;

async function loadJson(address) {
  const response = await fetch(address);
  if (!response.ok) {
    throw new Error(address + ': HTTP ' + response.status);
  }
  return response.json();
}

async function loadReader() {
  const [portraits, army] = await Promise.all([loadJson('data/army-portraits-poe2.json'), loadJson('data/army-poe2.json')]);
  return prepareReader(portraits, army.troops);
}

self.onmessage = async event => {
  const { id, image } = event.data;
  try {
    readerPromise ??= loadReader();
    const reader = await readerPromise;
    self.postMessage({ id, groups: readScreenshot(image, reader) });
  } catch (error) {
    readerPromise = null; // so that a failed download is tried again with the next screenshot
    self.postMessage({ id, error: String(error?.message ?? error) });
  }
};

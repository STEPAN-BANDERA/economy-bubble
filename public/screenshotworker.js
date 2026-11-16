// What the screenshot workers have in common (armyscreenshot-worker.js, runescreenshot-worker.js): they read pictures off
// the page's thread. Message in: {id, image}, image as {width, height, data} from a canvas. Message out: {id, found},
// what the reader found, or {id, error}. The page's side is screenshotinput.js.

export async function loadJson(address) {
  const response = await fetch(address);
  if (!response.ok) {
    throw new Error(address + ': HTTP ' + response.status);
  }
  return response.json();
}

// loadReader: fetches the reader's data, once. read(image, reader): what it finds.
export function answerScreenshots(loadReader, read) {
  let readerPromise = null;
  self.onmessage = async event => {
    const { id, image } = event.data;
    try {
      readerPromise ??= loadReader();
      const reader = await readerPromise;
      self.postMessage({ id, found: read(image, reader) });
    } catch (error) {
      readerPromise = null; // so that a failed download is tried again with the next screenshot
      self.postMessage({ id, error: String(error?.message ?? error) });
    }
  };
}

// The box that takes a screenshot, for the tabs that read one (Field battles, Expedition runes): paste (Ctrl+V or
// the button), drop or pick a picture, have the tab's worker read it, and say how that goes. What was found is the tab's to keep and show. A picture
// never leaves the browser. The worker's side is screenshotworker.js.

const TALLEST_PICTURE = 2160; // a 4K screen; anything larger is shrunk to this, to spare memory

// { canvas, image }: the picture drawn, and its pixels as { width, height, data }.
async function pixelsOf(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, TALLEST_PICTURE / bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const { width, height, data } = context.getImageData(0, 0, canvas.width, canvas.height);
  return { canvas, image: { width, height, data } };
}

// The picture in a paste's or a drop's data, or null.
function pictureIn(transfer) {
  return [...(transfer?.files ?? [])].find(file => file.type.startsWith('image/')) ?? null;
}

// Reading the clipboard on a click needs a browser that allows it, and a secure page (https or localhost).
function canReadClipboard() {
  return typeof navigator.clipboard?.read === 'function';
}

// The picture on the clipboard, or null. The browser may ask the visitor first, and throws when they refuse.
async function pictureOnClipboard() {
  for (const item of await navigator.clipboard.read()) {
    const pictureType = item.types.find(type => type.startsWith('image/'));
    if (pictureType) {
      return item.getType(pictureType);
    }
  }
  return null;
}

// One connection to a worker, started with the first picture. Answers what the reader found.
function pictureReader(workerAddress) {
  let worker = null;
  return (id, image) => new Promise((resolve, reject) => {
    worker ??= new Worker(workerAddress, { type: 'module' });
    worker.onmessage = event => {
      if (event.data.id !== id) {
        return; // an older screenshot
      }
      if (event.data.error) {
        reject(new Error(event.data.error));
      } else {
        resolve(event.data.found);
      }
    };
    worker.onerror = () => {
      worker.terminate();
      worker = null;
      reject(new Error('the reader stopped'));
    };
    worker.postMessage({ id, image }, [image.data.buffer]);
  });
}

// Made once per tab. What it needs:
//   workerAddress, pickerId (the file picker's element id)
//   pictureOf: what to take a picture of, in words; readingText: shown while it is read
//   onStart(): a new picture is being read (optional)
//   onFound(found, canvas): keeps what was read; returns null, or what to tell the visitor when nothing was
// Returns box(helpers, extra), to draw it: helpers are the tab's (el, isShown, rerender), extra is shown inside the box.
export function screenshotInput({ workerAddress, pickerId, pictureOf, readingText, onStart = () => {}, onFound }) {
  const readInWorker = pictureReader(workerAddress);
  let X = null;
  let isReading = false;
  let failure = null;
  let lastRequest = 0;

  function redraw() {
    if (X.isShown()) {
      X.rerender();
    }
  }

  async function readPicture(file) {
    lastRequest += 1;
    const request = lastRequest;
    isReading = true;
    failure = null;
    onStart();
    redraw();
    let problem = null;
    try {
      const { canvas, image } = await pixelsOf(file);
      const found = await readInWorker(request, image);
      if (request !== lastRequest) {
        return;
      }
      problem = onFound(found, canvas);
    } catch (error) {
      if (request !== lastRequest) {
        return;
      }
      problem = 'Couldn\'t read that picture: ' + error.message.replace(/\.$/, '') + '.'; // some browsers end theirs with a full stop
    }
    isReading = false;
    failure = problem;
    redraw();
  }

  // Pasting works anywhere on the tab. Pasted text is left to whatever else takes it.
  function listenForPaste() {
    document.addEventListener('paste', event => {
      const picture = pictureIn(event.clipboardData);
      if (picture && X.isShown()) {
        event.preventDefault();
        readPicture(picture);
      }
    });
  }

  function showFailure(message) {
    failure = message;
    redraw();
  }

  async function pasteFromClipboard() {
    let picture = null;
    try {
      picture = await pictureOnClipboard();
    } catch (error) {
      console.error('Couldn\'t read the clipboard:', error);
      showFailure('The browser didn\'t let this page read the clipboard. Allow it in the browser\'s settings for this site, or press Ctrl+V instead.');
      return;
    }
    if (picture === null) {
      showFailure('There is no picture on the clipboard. Copy a screenshot of the game\'s window first (Alt+PrtScn on Windows), or choose a saved one.');
      return;
    }
    readPicture(picture);
  }

  function pasteButton() {
    if (!canReadClipboard()) {
      return null;
    }
    return X.el('button', { type: 'button', class: 'ghost screenshot-paste', onclick: pasteFromClipboard }, 'Paste from clipboard');
  }

  function readDropped(event) {
    event.preventDefault();
    const picture = pictureIn(event.dataTransfer);
    if (picture) {
      readPicture(picture);
    }
  }

  function readPicked(event) {
    if (event.target.files[0]) {
      readPicture(event.target.files[0]);
    }
  }

  return function box(helpers, extra = []) {
    if (X === null) {
      listenForPaste();
    }
    X = helpers;
    const picker = X.el('input', { type: 'file', accept: 'image/*', id: pickerId, class: 'battle-file', onchange: readPicked });
    const parts = [X.el('p', {}, pasteButton(), X.el('b', {}, 'Paste a screenshot'), ` (Ctrl+V) of ${pictureOf}, drop it here, or `,
      X.el('label', { class: 'battle-pick' }, 'choose a file', picker), '. It is read in your browser and sent nowhere.'), ...extra];
    if (isReading) {
      parts.push(X.el('p', { class: 'muted', role: 'status' }, readingText));
    } else if (failure !== null) {
      parts.push(X.el('p', { class: 'status err', role: 'status' }, failure));
    }
    return X.el('section', { class: 'battle-screenshot', ondragover: event => event.preventDefault(), ondrop: readDropped }, parts);
  };
}

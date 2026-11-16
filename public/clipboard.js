// Reading the clipboard on a click, for every tab with a paste button (the screenshot readers, the Unique collection,
// Crafting). The browser may ask the visitor first. Both readers throw when it, or the visitor, refuses, and on a plain
// http page, which has no clipboard.
export const CLIPBOARD_REFUSED = 'The browser didn\'t let this page read the clipboard. Allow it in the browser\'s settings for this site, or press Ctrl+V instead.';

export async function textOnClipboard() {
  return navigator.clipboard.readText();
}

// Reading a picture needs a browser that allows it, and a secure page (https or localhost).
export function canReadPictures() {
  return typeof navigator.clipboard?.read === 'function';
}

// The picture on the clipboard, or null.
export async function pictureOnClipboard() {
  for (const item of await navigator.clipboard.read()) {
    const pictureType = item.types.find(type => type.startsWith('image/'));
    if (pictureType) {
      return item.getType(pictureType);
    }
  }
  return null;
}

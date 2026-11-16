// Runs the Build maker (PoE 2)'s planning off the main thread; the page (public/build2maker.js) starts several.
// Message in: {id, task}, task one of
//   {type: 'quick', pair: {skill, weaponClass}, limits, options}: the pair's score under each ascendancy
//   {type: 'full', entry: {skill, weaponClass, ascendancy}, limits, options}: a finished build, or null
// Message out: {id, result} or {id, error}.
import { prepareMechanics2 } from './build2gen.js';
import { quickScores, plannedCard } from './build2search.js';
import { fetchBuildFile } from './builddata.js';
import { loadCraftGear2 } from './craftdata.js';

let indexPromise = null;

function loadIndex() {
  if (indexPromise === null) {
    indexPromise = Promise.all([fetchBuildFile('mechanics-poe2.json'), fetchBuildFile('tree-poe2.json'), loadCraftGear2()])
      .then(([mechanics, tree, gear]) => prepareMechanics2(mechanics, tree, gear));
  }
  return indexPromise;
}

self.onmessage = async event => {
  const { id, task } = event.data;
  try {
    const index = await loadIndex();
    if (task.type === 'quick') {
      self.postMessage({ id, result: quickScores(index, task.pair, task.limits, task.options) });
      return;
    }
    self.postMessage({ id, result: plannedCard(index, task.entry, task.limits, task.options) });
  } catch (error) {
    self.postMessage({ id, error: String(error?.message ?? error) });
  }
};

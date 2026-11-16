// Runs the PoE 2 crafting planner (craft2plan.js) off the main thread. Message in:
// { id, kind: 'plan' or 'bases', baseId, item (a base item with its own affix limits, or null), ilvl,
//   targets: [{ id, minTier }], prices: { name: Exalted }, start (see planCraft), items (kind 'bases': the base items to compare) }
// Messages out: { id, progress } while working, { id, plan } for each plan as soon as it is made, then { id, result }
// or { id, error }.
import { prepareBase } from './craft.js';
import { baseItemOf, withEssences } from './craft2.js';
import { compareBases, planCraft } from './craft2plan.js';

let index = null;
const bases = new Map();

async function loadBase(baseId) {
  index ??= await fetch('data/craft/poe2/index.json').then(response => response.json());
  if (!bases.has(baseId)) {
    const raw = await fetch(`data/craft/poe2/base-${baseId}.json`).then(response => response.json());
    bases.set(baseId, withEssences(prepareBase(raw, index), raw));
  }
  return bases.get(baseId);
}

self.onmessage = async event => {
  const { id, kind, baseId, item, ilvl, targets, prices, start, items } = event.data;
  try {
    const plainBase = await loadBase(baseId);
    const B = baseItemOf(plainBase, item, index);
    const price = name => (name in prices ? prices[name] : NaN);
    const onProgress = progress => self.postMessage({ id, progress });
    const spec = { ilvl, start: start ?? null, targets: targets.map(target => ({ m: B.byId.get(target.id), minTier: target.minTier })) };
    if (kind === 'bases') {
      const variants = [plainBase, ...items.map(name => baseItemOf(plainBase, name, index))];
      self.postMessage({ id, result: compareBases(variants, spec, price, onProgress) });
      return;
    }
    const result = planCraft(B, spec, price, onProgress, plan => self.postMessage({ id, plan }));
    self.postMessage({ id, result });
  } catch (error) {
    self.postMessage({ id, error: String(error?.message ?? error) });
  }
};

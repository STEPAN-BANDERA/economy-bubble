// What a pasted item's lines mean to the PoE 2 engine. The page doesn't read English: scripts/mechanics_poe2.py reads every wording the game
// has when the data is built, and public/data/builds/lines-poe2.json holds the answers as templates (scripts/line_templates_poe2.py describes
// them). Here a line's numbers are taken out, its template looked up and the numbers put into the template's values.
//
//   readLines(lines, data, side) -> { e, local, u }: the effects, those that change the item itself, and the lines with no template
//
// side is 'weapon' or 'armour' for such an item, else null.

// Keep in step with NUMBER_IN_LINE in scripts/line_templates_poe2.py.
const NUMBER_IN_LINE = /[+-]?\d+(?:\.\d+)?/g;

function holdsFor(entry, numbers) {
  for (const [place, number] of Object.entries(entry.at || {})) {
    if (numbers[place] !== number) {
      return false;
    }
  }
  return true;
}

function valueOf(value, numbers) {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  let sum = 0;
  for (const [factor, ...places] of value.v) {
    sum += places.reduce((product, place) => product * numbers[place], factor);
  }
  return Math.round(sum * 1e6) / 1e6;
}

function filled(effect, numbers) {
  return 'value' in effect ? { ...effect, value: valueOf(effect.value, numbers) } : effect;
}

// The template's entry for this line with its values filled in: { e, local, u }, or null.
export function readLine(text, data) {
  const line = text.replace(/\+-/g, '-'); // "+(-10-10) to ..." rolled low
  const numbers = (line.match(NUMBER_IN_LINE) || []).map(Number);
  const entries = data.templates[line.replace(NUMBER_IN_LINE, '#').toLowerCase()] || [];
  const entry = entries.find(candidate => holdsFor(candidate, numbers));
  if (!entry) {
    return null;
  }
  return { e: (entry.e || []).map(effect => filled(effect, numbers)), local: entry.local || null, u: entry.u || [] };
}

export function readLines(lines, data, side = null) {
  const result = { e: [], local: [], u: [] };
  for (const line of withLegacies(lines, data.legacies)) {
    const found = readLine(line, data);
    if (found === null) {
      result.u.push(line);
      continue;
    }
    const isLocal = side !== null && found.local === side;
    result[isLocal ? 'local' : 'e'].push(...found.e);
    result.u.push(...found.u);
  }
  return result;
}

// Mageblood: its lines name legacies ("Legacy of Granite"); what each gives stands for it. A repeated one counts once and makes the effect of
// all of them stronger by the line that says so.
const LEGACY_LINE = /^Legacy of (\w+)$/;
const LEGACY_EFFECT = /^All Mage's Legacies have ([\d.]+)% increased effect per duplicate Mage's Legacy you have$/;

export function withLegacies(lines, legacies) {
  const names = [];
  const others = [];
  let perDuplicate = 0;
  for (const line of lines) {
    const name = line.match(LEGACY_LINE)?.[1];
    if (legacies[name]) {
      names.push(name);
    } else {
      others.push(line);
    }
  }
  if (names.length === 0) {
    return lines;
  }
  const kept = others.filter(line => {
    const effect = line.match(LEGACY_EFFECT);
    perDuplicate += effect ? Number(effect[1]) : 0;
    return !effect;
  });
  const different = new Set(names);
  const factor = 1 + (names.length - different.size) * perDuplicate / 100;
  for (const name of different) {
    kept.push(...legacies[name].map(text => text.replace(/\d+/g, number => String(Math.trunc(Number(number) * factor)))));
  }
  return kept;
}

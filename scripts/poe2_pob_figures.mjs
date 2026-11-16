// The figures our Path of Exile 2 engine and Path of Building both give for a build, and how near they are. Shared by
// check_poe2_plans_with_pob.mjs (our plans, calculated by PoB) and check_poe2_codes.mjs (players' builds, calculated by us).
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ENGINE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'build2gen.js');
const { largestHits } = await import(pathToFileURL(ENGINE).href);

export const TOLERANCE = 0.1;
// A defence this small does nothing (a character's own few points of evasion): no difference worth reading.
const SMALLEST_DEFENCE = 50;
const DEFENCES = new Set(['armour', 'evasion', 'energy shield']);

// One hit on the boss with crits averaged in, as PoB's Average Hit is.
function averageHitOf({ damage }) {
  const landed = damage.hitsPerSecond;
  return landed > 0 ? damage.hitDps / landed : 0;
}

// PoB gives one minion's figures apart from the character's; of a minion build ours are divided by the minions that attack.
function ofMainSkill(output, name) {
  return output['Minion:' + name] ?? output['MainHand:' + name] ?? output[name];
}

function perMinion(figures, amount) {
  return amount / (figures.damage.minions?.attacking || 1);
}

// A skill that waits for charges: PoB shows it while it is used, with every charge it can hold; so do we here.
function whileUsed(figures, amount) {
  const { burst, dps } = figures.damage;
  return burst && dps > 0 ? burst.damage * amount / dps / burst.seconds : perMinion(figures, amount);
}

// Each figure: ours from the plan's figures, PoB's from its calculated output (the main hand's for an attack).
const FIGURES = [
  { label: 'life', ours: figures => figures.pools.maximumLife, pob: output => output.Life },
  { label: 'energy shield', ours: figures => figures.pools.energyShield, pob: output => output.EnergyShield },
  { label: 'mana', ours: figures => figures.pools.mana, pob: output => output.Mana },
  { label: 'armour', ours: figures => figures.pools.armour, pob: output => output.Armour },
  { label: 'evasion', ours: figures => figures.pools.evasion, pob: output => output.Evasion },
  { label: 'strength', ours: figures => figures.attributes.str, pob: output => output.Str },
  { label: 'dexterity', ours: figures => figures.attributes.dex, pob: output => output.Dex },
  { label: 'intelligence', ours: figures => figures.attributes.int, pob: output => output.Int },
  { label: 'fire resistance', ours: figures => figures.resistances.fire.total, pob: output => output.FireResistTotal },
  { label: 'cold resistance', ours: figures => figures.resistances.cold.total, pob: output => output.ColdResistTotal },
  { label: 'lightning resistance', ours: figures => figures.resistances.lightning.total, pob: output => output.LightningResistTotal },
  { label: 'chaos resistance', ours: figures => figures.resistances.chaos.total, pob: output => output.ChaosResistTotal },
  { label: 'largest physical hit', ours: figures => figures.largestHits.physical, pob: output => output.PhysicalMaximumHitTaken },
  { label: 'largest fire hit', ours: figures => figures.largestHits.fire, pob: output => output.FireMaximumHitTaken },
  { label: 'largest cold hit', ours: figures => figures.largestHits.cold, pob: output => output.ColdMaximumHitTaken },
  { label: 'largest lightning hit', ours: figures => figures.largestHits.lightning, pob: output => output.LightningMaximumHitTaken },
  { label: 'largest chaos hit', ours: figures => figures.largestHits.chaos, pob: output => output.ChaosMaximumHitTaken },
  { label: 'recharge a second', ours: figures => figures.recovery.recharge, pob: output => output.EnergyShieldRecharge },
  { label: 'spirit', ours: figures => figures.spirit, pob: output => output.Spirit },
  { label: 'uses a second', ours: figures => figures.damage.uses, pob: output => output['Minion:Speed'] ?? output.Speed },
  { label: 'crit chance', ours: figures => figures.damage.crit.chance, pob: output => ofMainSkill(output, 'CritChance') },
  { label: 'crit multiplier', ours: figures => 1 + figures.damage.crit.bonus / 100, pob: output => ofMainSkill(output, 'CritMultiplier') },
  { label: 'hit chance', ours: figures => figures.damage.hitChance, pob: output => ofMainSkill(output, 'HitChance') },
  { label: 'average hit', ours: averageHitOf, pob: output => ofMainSkill(output, 'AverageHit') },
  { label: 'hit damage a second', ours: figures => whileUsed(figures, figures.damage.hitDps), pob: output => output['Minion:TotalDPS'] ?? output.TotalDPS },
  { label: 'all damage a second', ours: figures => whileUsed(figures, figures.damage.dps), pob: output => output['Minion:CombinedDPS'] ?? output.CombinedDPS },
];

export function compare(evaluated, output) {
  const figures = { ...evaluated, largestHits: largestHits(evaluated) };
  const rows = [];
  for (const figure of FIGURES) {
    const ours = figure.ours(figures);
    const pob = figure.pob(output);
    if (ours === undefined && pob === undefined) {
      continue;
    }
    const isBoth = Number.isFinite(ours) && Number.isFinite(pob);
    const isNear = isBoth && Math.abs(ours - pob) <= Math.max(DEFENCES.has(figure.label) ? SMALLEST_DEFENCE : 1, TOLERANCE * Math.abs(pob));
    rows.push({ label: figure.label, ours, pob, ratio: isBoth && pob !== 0 ? ours / pob : null, isNear });
  }
  return rows;
}

export function shown(value) {
  return Number.isFinite(value) ? (Math.abs(value) >= 1000 ? Math.round(value).toLocaleString('en-US') : String(Math.round(value * 100) / 100)) : '-';
}

// The rows that differ (every row with showsAll), one a line.
export function printRows(rows, showsAll) {
  for (const row of rows) {
    if (!row.isNear || showsAll) {
      console.log('  ' + row.label.padEnd(22) + shown(row.ours).padStart(12) + shown(row.pob).padStart(12) + '  x' + shown(row.ratio));
    }
  }
}

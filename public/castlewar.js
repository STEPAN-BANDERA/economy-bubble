// The Castle war tab's reading of the war: how fast each castle's garrison is draining, which enemy
// castles a faction can take most cheaply, which of its own are about to fall, and which faction is
// easiest to grow with. Pure functions over the castles castles.js reads from GGG's API; nothing here
// draws or fetches.
//
// What the numbers rest on, measured on GGG's data (December 2026) and the league guides:
// - relative_strength is how much of its garrison a castle has left (0 to 1). A fresh capture starts
//   near 1, and a castle with no enemy neighbour stays near 1 (Softcore: 0.98 on average). Each enemy
//   neighbour lowers it (1 enemy 0.76, 2: 0.57, 3: 0.39, 5: 0.19): castles of rival factions side by
//   side wear each other down, as the guides say. Time since capture alone tells almost nothing
//   (correlation -0.03), so the drain is about the border, not the castle's age.
// - The guides agree that a faction holding more castles finds capturing harder, so the faction with
//   the fewest castles has the easiest sieges. GGG gives no formula, so this is a ranking, not a number.
// - The drain is exact and linear. Two Softcore copies ten minutes apart (2026-12-17) showed every castle
//   that wasn't at 0 or full losing 0.5% an hour with 1 enemy neighbour, 1.5% with 2, 2.5% with 3, 3.5%
//   with 4, 4.5% with 5: 1% an hour for each enemy neighbour, less 0.5% an hour the garrison recovers
//   by itself (a castle with no enemy neighbour that wasn't full gained about that much). Those are the
//   defaults below; once the tab has measured enough castles itself it fits the two numbers again, so
//   a patch that changes them shows up without an update here.
// - A Bloodmoon (Mark of Silas, right-clicked on a castle) drains a garrison too; the API marks it in
//   a castle's flags. Its rate isn't known, so only a castle's own measurement includes it.

// A castle's measured drain needs two readings this far apart: GGG updates every five minutes, and
// two copies of the same update would read as no drain at all.
const MIN_MEASURE_MINUTES = 4;
// Readings older than this aren't used for a castle's rate: over many hours a castle can be retaken
// and drained again, which a straight line between two points hides.
const MAX_MEASURE_HOURS = 6;
// A garrison below this share is a soft target: most of it is already gone.
export const SOFT_STRENGTH = 0.25;
// A projection further out than this is shown as "not soon": the border will have moved by then.
export const LONGEST_PROJECTION_HOURS = 72;
const HOUR_MILLISECONDS = 3600 * 1000;
// The measured rule (see the top of this file), as shares of the garrison per hour.
const DEFAULT_DRAIN_PER_ENEMY = 0.01;
const DEFAULT_RECOVERY = 0.005;
// Fitting the rule again needs this many measured castles, with at least two different numbers of
// enemy neighbours among them (a line needs two points).
export const MIN_CASTLES_TO_FIT = 8;

// ---------- readings over time ----------
// One reading per castle per GGG update: { at (GGG's update time, ms), strength, faction, account }.
// A castle that changed hands starts a new series: its old garrison says nothing about the new one.
export function addReadings(seriesByIndex, castles, updatedAt) {
  for (const castle of castles) {
    if (castle.strength === null) {
      continue;
    }
    const reading = { at: updatedAt, strength: castle.strength, faction: castle.faction, account: castle.account };
    const series = seriesByIndex.get(castle.index);
    if (!series) {
      seriesByIndex.set(castle.index, [reading]);
      continue;
    }
    const last = series[series.length - 1];
    if (last.faction !== castle.faction || last.account !== castle.account) {
      seriesByIndex.set(castle.index, [reading]);
      continue;
    }
    if (last.at === updatedAt) {
      continue;
    }
    series.push(reading);
    trimOldReadings(series, updatedAt);
  }
}

function trimOldReadings(series, newestAt) {
  while (series.length > 2 && newestAt - series[0].at > MAX_MEASURE_HOURS * HOUR_MILLISECONDS) {
    series.shift();
  }
}

// Strength lost per hour (positive = draining, negative = recovering), from the oldest and newest
// readings of the castle's current holder; null without two readings far enough apart.
export function measuredDrainPerHour(series) {
  if (!series || series.length < 2) {
    return null;
  }
  const oldest = series[0];
  const newest = series[series.length - 1];
  const hours = (newest.at - oldest.at) / HOUR_MILLISECONDS;
  if (hours * 60 < MIN_MEASURE_MINUTES) {
    return null;
  }
  // A castle that hit zero stops draining; between the readings it may have hit it early, so its
  // drain is at least this and the projection doesn't matter (it's already empty).
  return (oldest.strength - newest.strength) / hours;
}

// ---------- the border ----------
export function castleLookup(castles) {
  const lookup = new Map();
  for (const castle of castles) {
    lookup.set(castle.index, castle);
  }
  return lookup;
}

export function neighboursOf(castle, lookup) {
  const neighbours = [];
  for (const neighbourIndex of castle.neighbourIndices) {
    const neighbour = lookup.get(neighbourIndex);
    if (neighbour) {
      neighbours.push(neighbour);
    }
  }
  return neighbours;
}

export function enemyNeighbourCount(castle, lookup) {
  let count = 0;
  for (const neighbour of neighboursOf(castle, lookup)) {
    if (neighbour.faction !== castle.faction) {
      count += 1;
    }
  }
  return count;
}

function neighboursHeldBy(castle, lookup, faction) {
  let count = 0;
  for (const neighbour of neighboursOf(castle, lookup)) {
    if (neighbour.faction === faction) {
      count += 1;
    }
  }
  return count;
}

// The league's drain rule: { perEnemy, recovery, castlesMeasured, fitted }, where a castle's drain
// per hour is perEnemy × its enemy neighbours − recovery. It is fitted (least squares) to every castle
// measured with its garrison strictly between empty and full at both readings, because a castle
// sitting at 0 or at full can't move and would read as no drain. Until enough are measured, the
// rule measured when this was written stands.
export function drainRule(castles, lookup, seriesByIndex) {
  const points = [];
  for (const castle of castles) {
    const series = seriesByIndex.get(castle.index);
    const drain = measuredDrainPerHour(series);
    if (drain === null || !movedFreely(series)) {
      continue;
    }
    points.push({ enemies: enemyNeighbourCount(castle, lookup), drain });
  }
  const fitted = fitLine(points);
  if (!fitted) {
    return { perEnemy: DEFAULT_DRAIN_PER_ENEMY, recovery: DEFAULT_RECOVERY, castlesMeasured: points.length, fitted: false };
  }
  return { perEnemy: fitted.slope, recovery: -fitted.intercept, castlesMeasured: points.length, fitted: true };
}

function movedFreely(series) {
  const oldest = series[0];
  const newest = series[series.length - 1];
  return oldest.strength > 0 && oldest.strength < 1 && newest.strength > 0 && newest.strength < 1;
}

function fitLine(points) {
  if (points.length < MIN_CASTLES_TO_FIT) {
    return null;
  }
  let sumX = 0;
  let sumY = 0;
  for (const point of points) {
    sumX += point.enemies;
    sumY += point.drain;
  }
  const meanX = sumX / points.length;
  const meanY = sumY / points.length;
  let covariance = 0;
  let varianceX = 0;
  for (const point of points) {
    covariance += (point.enemies - meanX) * (point.drain - meanY);
    varianceX += (point.enemies - meanX) * (point.enemies - meanX);
  }
  if (varianceX === 0) {
    return null;
  }
  const slope = covariance / varianceX;
  return { slope, intercept: meanY - slope * meanX };
}

// The drain the rule predicts for a castle. A full garrison can't recover further and an empty one
// can't drain further, so those read as steady.
export function predictedDrainPerHour(castle, lookup, rule) {
  const drain = rule.perEnemy * enemyNeighbourCount(castle, lookup) - rule.recovery;
  if (drain < 0 && castle.strength !== null && castle.strength >= 1) {
    return 0;
  }
  if (drain > 0 && castle.strength !== null && castle.strength <= 0) {
    return 0;
  }
  return drain;
}

// How a castle's garrison is moving: { drainPerHour, source: 'measured' | 'estimated', hoursToEmpty }.
// A castle's own measurement wins (it includes a Bloodmoon); otherwise the league's rule predicts it.
export function garrisonOutlook(castle, lookup, seriesByIndex, rule) {
  const measured = measuredDrainPerHour(seriesByIndex.get(castle.index));
  let drainPerHour;
  let source;
  if (measured !== null) {
    drainPerHour = measured;
    source = 'measured';
  } else {
    drainPerHour = predictedDrainPerHour(castle, lookup, rule);
    source = 'estimated';
  }
  let hoursToEmpty = null;
  if (castle.strength !== null && castle.strength <= 0) {
    hoursToEmpty = 0;
  } else if (drainPerHour !== null && drainPerHour > 0 && castle.strength !== null) {
    hoursToEmpty = castle.strength / drainPerHour;
  }
  return { drainPerHour, source, hoursToEmpty };
}

// ---------- what a faction should do ----------
// Enemy castles touching the faction's own: the ones its border is draining and its players reach.
// Softest first: least garrison left, then the soonest empty, then the most of the faction's
// castles around it (more of them drain it faster and keep it once taken).
export function targetsFor(faction, castles, lookup, seriesByIndex, rule) {
  const targets = [];
  for (const castle of castles) {
    if (castle.faction === faction) {
      continue;
    }
    const ourNeighbours = neighboursHeldBy(castle, lookup, faction);
    if (ourNeighbours === 0) {
      continue;
    }
    targets.push({
      castle,
      ourNeighbours,
      enemyNeighbours: enemyNeighbourCount(castle, lookup),
      outlook: garrisonOutlook(castle, lookup, seriesByIndex, rule),
    });
  }
  targets.sort(compareTargets);
  return targets;
}

function compareTargets(first, second) {
  const strengthDifference = (first.castle.strength ?? 1) - (second.castle.strength ?? 1);
  if (Math.abs(strengthDifference) > 0.02) {
    return strengthDifference;
  }
  const firstHours = first.outlook.hoursToEmpty ?? Infinity;
  const secondHours = second.outlook.hoursToEmpty ?? Infinity;
  if (firstHours !== secondHours) {
    return firstHours - secondHours;
  }
  return second.ourNeighbours - first.ourNeighbours;
}

// The faction's own castles on the border, the ones closest to empty first. Holding them keeps the
// owner's rarity bonus and the faction's Hunting Grounds, which reset when a castle changes hands.
export function atRiskFor(faction, castles, lookup, seriesByIndex, rule) {
  const rows = [];
  for (const castle of castles) {
    if (castle.faction !== faction) {
      continue;
    }
    const enemies = enemyNeighbourCount(castle, lookup);
    if (enemies === 0) {
      continue;
    }
    rows.push({ castle, enemyNeighbours: enemies, outlook: garrisonOutlook(castle, lookup, seriesByIndex, rule) });
  }
  rows.sort((first, second) => (first.castle.strength ?? 1) - (second.castle.strength ?? 1));
  return rows;
}

// One row per faction for "which side to play": fewer castles means easier sieges (the guides'
// catch-up rule), and soft targets on its border are castles it can take soon.
export function factionOptions(castles, lookup, seriesByIndex, rule, now) {
  const factions = [];
  for (const castle of castles) {
    if (!factions.includes(castle.faction)) {
      factions.push(castle.faction);
    }
  }
  const options = [];
  for (const faction of factions) {
    const targets = targetsFor(faction, castles, lookup, seriesByIndex, rule);
    const atRisk = atRiskFor(faction, castles, lookup, seriesByIndex, rule);
    options.push({
      faction,
      castleCount: countHeldBy(castles, faction),
      softTargets: countSoft(targets),
      borderTargets: targets.length,
      softAtRisk: countSoft(atRisk),
      capturedLastDay: countCapturedSince(castles, faction, now - 24 * HOUR_MILLISECONDS),
    });
  }
  // The rank the tab suggests: fewest castles first (easiest sieges), then the most soft targets.
  options.sort((first, second) => {
    if (first.castleCount !== second.castleCount) {
      return first.castleCount - second.castleCount;
    }
    return second.softTargets - first.softTargets;
  });
  return options;
}

function countHeldBy(castles, faction) {
  let count = 0;
  for (const castle of castles) {
    if (castle.faction === faction) {
      count += 1;
    }
  }
  return count;
}

function countSoft(rows) {
  let count = 0;
  for (const row of rows) {
    if (row.castle.strength !== null && row.castle.strength < SOFT_STRENGTH) {
      count += 1;
    }
  }
  return count;
}

function countCapturedSince(castles, faction, sinceMilliseconds) {
  let count = 0;
  for (const castle of castles) {
    if (castle.faction === faction && castle.captured && castle.captured.getTime() >= sinceMilliseconds) {
      count += 1;
    }
  }
  return count;
}

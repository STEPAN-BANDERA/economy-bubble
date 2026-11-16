// What a Path of Exile 2 build gains and spends in a fight: Endurance, Frenzy and Power Charges, elemental Infusions and Rage.
// Pure arithmetic on rates per second; public/build2gen.js reads the rates off a build and uses the answers.
//
// Charges and Infusions follow one rule: something gives them (a mark, a hit, an orb), there is a most that can be held, and
// a skill spends all of them, or one, each time it is used. Everything here is the average of a long fight, not its best second:
// a build that gains one charge a second and spends three a use has a charged use every three seconds.
// Rules: poe2wiki.net/wiki/Charge, /wiki/Elemental_Infusion and /wiki/Rage.

const LEAST_RATE = 1e-9;

// How many a second arrive and how many come at once. gains: [{perSecond, amount}]; extraChance: percent to gain another
// with each gain. What goes over the maximum in one gain is lost.
export function supplyOf(gains, most, extraChance = 0) {
  let perSecond = 0;
  let weighted = 0;
  for (const gain of gains) {
    const amount = Math.min(most, gain.amount * (1 + extraChance / 100));
    perSecond += gain.perSecond * amount;
    weighted += gain.perSecond * amount * amount;
  }
  return { perSecond, atOnce: perSecond > LEAST_RATE ? weighted / perSecond : 0 };
}

// A skill that spends all it finds: {spent: how many a charged use has, perSecond: charged uses, others: uses without}.
// timeOf(spent) is how long a use takes and freeTime the share of each second the skill has. keep: the chance, a share, that
// spending doesn't remove them.
export function spendAll(supply, { most, keep = 0, needs = false, freeTime = 1, timeOf }) {
  const empty = { spent: 0, perSecond: 0, others: needs ? 0 : freeTime / timeOf(0) };
  if (supply.perSecond <= LEAST_RATE || most <= 0) {
    return empty;
  }
  const gained = supply.perSecond / Math.max(0.05, 1 - keep);
  let spent = Math.min(most, Math.max(1, supply.atOnce));
  if (gained / spent * timeOf(spent) > freeTime) {
    spent = most; // more come than small uses could spend: they pile up to the most a use can have
  }
  const perSecond = Math.min(gained / spent, freeTime / timeOf(spent));
  const left = Math.max(0, freeTime - perSecond * timeOf(spent));
  return { spent, perSecond, others: needs ? 0 : left / timeOf(0) };
}

// The share of uses that find one to spend, for what spends a single one each use.
export function shareWithOneToSpend(supply, usesPerSecond, keep = 0) {
  if (usesPerSecond <= LEAST_RATE) {
    return 0;
  }
  return Math.min(1, supply.perSecond / Math.max(0.05, 1 - keep) / usesPerSecond);
}

// Rage over a fight that starts without any. None is lost while some is gained at least every 4 seconds. gained and spendWanted are points a second.
// {average, spentShare: how much of the spending wanted could be paid, atMost: the share of the fight at the maximum}.
export function rageOf({ most, gained, spendWanted = 0, seconds }) {
  if (gained <= LEAST_RATE || most <= 0) {
    return { average: 0, spentShare: 0, atMost: 0 };
  }
  const spentShare = spendWanted > 0 ? Math.min(1, gained / spendWanted) : 0;
  const growth = gained - spendWanted * spentShare;
  if (growth <= LEAST_RATE) {
    return { average: 0, spentShare, atMost: 0 }; // each point is spent as soon as it comes
  }
  const filling = most / growth;
  if (filling >= seconds) {
    return { average: growth * seconds / 2, spentShare, atMost: 0 };
  }
  const atMost = 1 - filling / seconds;
  return { average: most * (atMost + filling / seconds / 2), spentShare, atMost };
}

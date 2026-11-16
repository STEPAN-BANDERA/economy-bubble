// Same-origin proxy for GGG's Conquerors of Wraeclast API (Path of Exile 2): the state of every
// endgame castle in one league, which faction and account holds it, its strength, its commanders,
// its neighbours and its flags. web.poecdn.com sends no CORS headers, so the browser can't call it
// directly.
//
//   /api/castles/<league>    for example /api/castles/HC%20SSF%20Conquerors%20of%20Wraeclast
//
// GGG caches the answer for five minutes (Cache-Control: max-age=300), so this does too: however
// many people open the tab, GGG sees about one request per league every five minutes from each
// Cloudflare data centre with visitors. A copy is also kept for a day and served when GGG is slow or
// down, marked with an X-Castles-Stale header so the page can say the map may be out of date.
const UPSTREAM = 'https://web.poecdn.com/api/endgame-castles/';
const CACHE_SECONDS = 300;
const STALE_CACHE_SECONDS = 86400;
const UPSTREAM_TIMEOUT_MILLISECONDS = 20000;
// League names are words, spaces and a few punctuation marks ("HC SSF Conquerors of Wraeclast").
// Anything else is refused rather than passed on to GGG.
const LEAGUE_NAME = /^[A-Za-z0-9 '\-]{1,80}$/;
// A private league's name is whatever its owner typed, then its number: "Chiba league (PL87141)".
const PRIVATE_LEAGUE_NAME = /^[^/\\\u0000-\u001f]{1,80} \(PL\d{1,10}\)$/;

export async function onRequestGet({ params, request, waitUntil }) {
  const league = leagueFromPath(params.path);
  if (league === null) {
    return jsonError('Expected /api/castles/<league name>', 400, 3600);
  }

  const origin = new URL(request.url).origin;
  const freshKey = new Request(origin + '/api/castles/' + encodeURIComponent(league));
  const staleKey = new Request(origin + '/api/castles-stale/' + encodeURIComponent(league));
  const cache = caches.default;

  const freshHit = await cache.match(freshKey);
  if (freshHit) {
    return freshHit;
  }

  let upstream;
  let body;
  try {
    upstream = await fetch(UPSTREAM + encodeURIComponent(league), {
      headers: { 'User-Agent': 'faustus-ledger (castle war viewer)' },
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MILLISECONDS),
    });
    body = await upstream.text();
  } catch {
    return staleOrError(cache, staleKey, 'GGG\'s castle API is slow, try again', 504);
  }

  // GGG answers 401 for every private league (checked on eight of them, December 2026). They are still asked
  // for, so their castles show if GGG opens them.
  if (upstream.status === 401) {
    return jsonError('GGG doesn\'t publish the castles of private leagues (it answers "Unauthorized" for ' + league + ')', 401, CACHE_SECONDS);
  }
  if (upstream.status === 404) {
    return jsonError('GGG has no castle data for ' + league, 404, 60);
  }
  if (upstream.status !== 200 || !looksComplete(body)) {
    return staleOrError(cache, staleKey, 'GGG\'s castle API answered ' + upstream.status + ', try again', 502);
  }

  const fresh = jsonResponse(body, CACHE_SECONDS, false);
  const stale = jsonResponse(body, STALE_CACHE_SECONDS, false);
  waitUntil(cache.put(freshKey, fresh.clone()));
  waitUntil(cache.put(staleKey, stale));
  return fresh;
}

function leagueFromPath(pathParts) {
  const joined = (pathParts || []).join('/');
  let league;
  try {
    league = decodeURIComponent(joined);
  } catch {
    league = joined; // already decoded, with a "%" in the private league's name
  }
  if (!LEAGUE_NAME.test(league) && !PRIVATE_LEAGUE_NAME.test(league)) {
    return null;
  }
  return league;
}

// A complete answer is a JSON object with a "data" list. A cut-off one would otherwise be cached.
function looksComplete(body) {
  try {
    const parsed = JSON.parse(body);
    return Array.isArray(parsed.data);
  } catch {
    return false;
  }
}

async function staleOrError(cache, staleKey, message, status) {
  const staleHit = await cache.match(staleKey);
  if (staleHit) {
    const staleBody = await staleHit.text();
    return jsonResponse(staleBody, 0, true);
  }
  return jsonError(message, status, 0);
}

function jsonResponse(body, maxAgeSeconds, isStale) {
  const headers = {
    'Content-Type': 'application/json',
    'Cache-Control': 'public, max-age=' + maxAgeSeconds,
  };
  if (isStale) {
    headers['X-Castles-Stale'] = '1';
  }
  return new Response(body, { status: 200, headers });
}

function jsonError(message, status, maxAgeSeconds) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=' + maxAgeSeconds },
  });
}

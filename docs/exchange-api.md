# The Currency Exchange API and what its data shows

*Part of the [project docs](README.md); the [main README](../README.md) covers building, running and maintaining the project.*

## What the API actually is (tested 2026-10-09)

`GET https://web.poecdn.com/api/currency-exchange[/<realm>][/<hour>]`. It is public, with no OAuth.

- **No CORS header** (`Access-Control-Allow-Origin` is missing for every origin), so a browser can't call it
  directly. Hence the proxy. A GitHub Actions cron that commits JSON hourly would also work; that is what
  `timeolord/poe-arbitrage` does.
- One digest per hour, covering all leagues of the realm, private leagues included (`"... (PL12345)"`).
  The id is the unix hour start. The hour becomes available once it ends; until then you get a 404 whose
  body has `next_change_id == id`. Akamai doesn't cache those 404s.
- Without an id you get the first hour ever (2024-07-26, Settlers). You can jump straight to any hour.
  Any id that isn't on the hour returns 404.
- Size: PoE1 PC is about 1 MB per hour (64 KB gzipped), with about 1,250 markets per hour. PoE2 is about
  2.3 MB, with about 2,800 markets. Responses are `Cache-Control: max-age≈1y`.
- Per market `[A, B]` (verified on 708/708 active markets in one hour):
  - `volume_traded[A] : volume_traded[B]` is the total of each side that changed hands, so `vB/vA` is the hour's average price.
  - `lowest_ratio` / `highest_ratio` are the min and max of A:B over the hour's trades. The average always falls inside.
    They are integer pairs, e.g. `{chaos: 336, divine: 1}`.
  - `lowest_stock` / `highest_stock` are the min and max quantity offered on each side during the hour.
  - Markets can appear with 0 volume (stock only).
  - GGG's reference doesn't define the stock or ratio fields, so these readings come from the data. It calls the digests
    "purely historical": there are no open orders, no order book, and nothing from the current hour. Stock is the nearest
    thing to pending orders, with no prices attached, and the lowest stock is what stayed on offer all hour.

## Gold fee

The fee comes from the game file `CurrencyExchange.GoldPurchaseFee`: a fixed gold amount per unit **received**.

| Item | PoE1 | PoE2 |
|---|---|---|
| Chaos Orb | 15 | 160 |
| Exalted Orb | 20 | 120 |
| Divine Orb | 250 | 800 |
| Mirror of Kalandra | 25,000 | 25,000 |
| Rogue's Marker, Dead Man's Sulphur | 1 per 1,000 | – |
| Lifeforce | 1 per 8 | – |

The unnamed column 6 of that table flips the fee to "1 gold per N". That matches poedb's `1/1000`.
Gold is the only friction on flips. It is what makes a doubled price on Orbs of Alteration not quite free money.

## What the data shows (Allflame, 24 h to 2026-10-09 22:00 UTC)

- **The Chaos/Divine gap is real and persistent.** Many items are systematically dearer in their Divine
  market than in their Chaos market, and the gap holds in 23–24 of 24 hours. Orb of Alteration trades at
  about 10 per Chaos but about 1,780 per Divine (0.10c vs 0.20c, +87%, 32k/h on the thinner side).
  Valdo's Puzzle Box (+24%), Simulacrum (+37%), Fracturing Orb (+16%) and Horned Scarab of Bloodlines (+15%)
  show the same pattern. Cause: people who hold Divines and want bulk pay a premium for convenience. The
  flip is to buy with Chaos, sell for Divine, and convert back. The cost is gold, roughly 60–300 gold per
  Chaos of profit.
- **In-pair spreads.** Liquid markets often trade over a range of about 5–50% within the same hour
  (Valdo's Box vs Divine: 0.5–1.0). Posting at both ends is the market-maker play the Maxroll flipping guide describes.
- **Transfers through dead markets.** In four hours, about 3,100 Divines (around 1.1M Chaos) were paid for
  35 Blighted Delirium Orbs worth about 11c each. 40,000 Stacked Decks went for 600 Orbs of Chance. Stock
  was zero or near zero on both sides, so the orders matched the instant they were placed. This is how
  wealth is moved between accounts (RMT delivery, mules) without a trade window. The Odd trades tab flags
  these as "Instant".
- **Fat-finger and bait fills.** In a thin market someone will sell 14 cards worth 28c each for 1 Chaos.
  The integer-ratio UI makes "1 : 14" and "14 : 1" one misclick apart.
- Single-trade extremes are noise. The day's lowest and highest Divine ratios were 40 and 900 Exalted on
  PoE2. That's why the site uses the **median of hourly averages** everywhere and shows hourly-average ranges.

## Caveats

- This is history, not a live order book. Everything is at least an hour old.
- "Profit / h" assumes you take all the volume of the thinner market. Treat it as a ceiling.
- Spreads use per-hour min and max ratios, which can come from tiny trades.

## Other tools seen

- [timeolord/poe-arbitrage](https://github.com/timeolord/poe-arbitrage): Rust cycle scanner over the same
  API, with an hourly GitHub Actions run and a static page. It models gold fees from poedb.
- [Misyuk-T/poe2-currency-flip-tracker](https://github.com/Misyuk-T/poe2-currency-flip-tracker):
  Vercel cron plus Supabase, hourly ingestion, entry and exit ranges.
- [metaseonso/wraeclast-index#85](https://github.com/metaseonso/wraeclast-index/issues/85): an archive of
  full PoE2 history (15.8k hours, 1.1 GB gzipped).
- poe.ninja: its PoE2 currency pages are built on this exchange data. Its economy endpoints are documented at
  https://poe.ninja/docs/api (public but with no stability promise), and past leagues are published as data dumps. The same
  page calls the builds endpoints internal and not available for third-party use, and `scripts/fetch_ninja_targets.py` uses them.
- [Maxroll: Flipping with the Currency Exchange](https://maxroll.gg/poe2/resources/flipping-with-the-currency-exchange):
  in-pair and Exalted to Divine flipping, as players actually do it.
- [PoE Ladder](https://poeladder.com/uniques): a checklist of uniques per league, the idea behind the Unique collection tab.
  Our categories and items come from the game files instead.
- Desktop overlays that read PoE 2's rune combinations off the screen, looked at for comparison; no code or data taken:
  [PoeAncientsPriceHelper](https://github.com/pedro-quiterio/PoeAncientsPriceHelper),
  [RuneshapePriceChecker](https://github.com/Barragek0/RuneshapePriceChecker) and
  [Exiled Exchange 2's Expedition fork](https://github.com/Endre-Tonnessen/Exiled-Exchange-2-Expedition-Checker). They use
  Windows' or Tesseract's text recognition; ours matches the rune drawings first, then the reward's words.

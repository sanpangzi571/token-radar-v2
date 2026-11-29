# Launch Radar

[![token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/c/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/sanpangzi571/token-radar-v2/rank.svg)](https://make.fun/c/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/sanpangzi571/token-radar-v2/reward.svg)](https://make.fun/c/token-radar-01)

An entry for make.fun's [token launch radar](https://make.fun/c/token-radar-01) bounty. The program
reads the competition's sealed DefiLlama snapshot (758 protocols, frozen 2026-11-14) and ranks all
342 protocols that record no token by the expected value of the community distribution if they
launched — then prices, in dollars and minutes, the eight-week farm plan for each one.

## The model

`expected value = TVL × peer multiple × momentum × duration × launch probability × 10% allocation`

- **Peer multiple** — the category's median market-cap/TVL among tokenised peers, blended with the
  global median (0.214×) in log space under a twelve-peer prior and capped at 8× the global median.
  Ratios in this snapshot span six orders of magnitude; one peer trades at 400× its TVL, and an
  uncapped category median would let that tail name the board.
- **Momentum** — one plus the seven-day TVL change, clamped to ±25%.
- **Duration** — up to +35% accruing over ~540 days tracked with no token.
- **Launch probability** — the tokenised share among comparable protocols (same category, widened
  to the TVL band when a category is small), shrunk toward the snapshot-wide 55%.
- **Structural discount ×0.01** — bridges, liquid staking, CEX and wrapped/staked/versioned
  products of a token that already trades, flagged on every row they touch.
- **Per farmer** — the pool split by an assumed one farmer per $25K of TVL (500 floor, 250,000 cap);
  the net verdict on each protocol's page is that figure over its plan's total cost.

Every farm plan is generated from the protocol's category and home-chain tier: one gas table prices
every step on every row (Ethereum $6.40/swap, busy L1s $0.85, rollups $0.12), each step states its
own cost and minutes, and the totals are the sums of the steps.

## Calibration

The model is marked against the snapshot itself. Each of the 128 tokenised protocols with a
recorded market cap had its token hidden and its value predicted from TVL alone:

- leave-one-out: median predicted/actual **1.15×**, **27%** within 2× of actual, rank correlation 0.43
- held out (multiples fitted on one half of the peers, tested on the other, both ways): median
  **0.92×**, **22%** within 2× — against 20% for a naive global-median model held out the same way

A TVL-only model is a triage instrument, not a pricing oracle; the dashboard's method view shows
these figures rather than hiding them.

## Run it

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input <path-to>/snapshot.json
```

Node 22, standard library only. Writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and
`dossier.json` to the output directory; two runs write the same bytes. Open `out/dashboard/` over
any static file server (the page loads `../data.js`) — it renders with no network.

## Layout

- `main.ts` — entrypoint: snapshot in, entry out.
- `lib/model.ts` — the value model, the costed farm plans, the calibration backtest, board checks.
- `dashboard/` — the static page (board, watchlist, already-tokenised view, method & calibration).
- `screenshots/` — four renders of the built page.
- `vendor/makefun-board.ts` — the competition kit's dossier library, byte for byte.

## License

MIT — see `LICENSE`.

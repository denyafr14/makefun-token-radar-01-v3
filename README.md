[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/denyafr14/makefun-token-radar-01-v3/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/denyafr14/makefun-token-radar-01-v3/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

# Token Radar v3 — the best token launch radar

A make.fun entry for **token-radar-01**: 198 pre-token protocols ranked by the implied
value their token could be worth at launch, from the sealed DefiLlama snapshot's own
figures — no hardcoded list, no name is special-cased.

## The model (peer-multiple-3)

`implied value = TVL × peer multiple × growth × maturity`

- **Peer multiple M** — the median market-cap/TVL of liquid tokened peers in the same
  category (3 or more peers), else the parent-group median, else the global median
  (0.1998 across 118 peers); clamped to [0.05, 5.0]. The tier that supplied M is recorded
  on every row. Peers are verified against CoinGecko (4 Dec 2026): a peer counts only
  with 24h volume above zero, a market cap more than 25% from the snapshot keeps the
  snapshot value, and a ratio above 20 is trimmed as a data artifact.
- **Growth G** — `clamp(1 + 7-day TVL change / 100, 0.75, 1.35)`; unreported change scores 1.
- **Maturity Y** — `1 + 0.08 × √age in years`, clamped [1.00, 1.40]; a missing listing date
  uses the median tokenless age of 1.41 years, stated on the dashboard.

Wrapped, staked, bridged and exchange products are never ranked; the dashboard shows
them apart as tokens that already exist.

## Run

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input /path/to/snapshot.json
```

Reads `/input/snapshot.json` and the baked CoinGecko peer file `data/peers.json` (build
time only — the program makes no network calls). Writes `board.json`, `data.js`,
`dashboard/`, `screenshots/` and `dossier.json` to the output directory. Deterministic:
two runs write identical bytes.

## Files

- `main.ts` — the program (Node 22, standard library only)
- `data/peers.json` — the 118 liquid peers with CoinGecko market data, reconciled with the snapshot
- `dashboard/` — the page (sortable table, detail view, farm plans, category charts)
- `screenshots/` — board, detail and filtered views of the dashboard
- `vendor/makefun-board.ts` — the make.fun dossier library from the competition kit

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/denyafr14/makefun-token-radar-01-v3/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/denyafr14/makefun-token-radar-01-v3/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

# Token Radar v3 — the best token launch radar

A make.fun entry for **token-radar-01**: 188 pre-token protocols ranked by the implied
value their token could be worth at launch, from the sealed DefiLlama snapshot's own
figures — no hardcoded list, no name is special-cased.

## The model (peer-multiple-3, Revision 2)

`implied value = TVL × peer multiple × growth × maturity × discounts`

- **Peer multiple M** — the median market-cap/TVL of liquid tokened peers in the same
  category (3 or more peers), else the parent-group median, else the global median
  (0.1998 across 118 peers); clamped to [0.05, 5.0]. The tier that supplied M is recorded
  on every row. Peers are verified against CoinGecko (4 Dec 2026): a peer counts only
  with 24h volume above zero, a market cap more than 25% from the snapshot keeps the
  snapshot value, and a ratio above 20 is trimmed as a data artifact.
- **Growth G** — `clamp(1 + 7-day TVL change / 100, 0.75, 1.35)`; unreported change scores 1.
- **Maturity Y** — `1 + 0.08 × √age in years`, clamped [1.00, 1.40]; a missing listing date
  uses the median tokenless age of 1.41 years, stated on the dashboard.
- **Value cap** — implied value may not exceed **0.5 × TVL**. The cap is applied to the
  pre-discount value, before any discount, and when it binds the row's confidence is
  lowered one tier and the detail view shows "Value cap: 0.5 × TVL — capped".
  On this snapshot only Circle Gateway (Cross Chain Bridge, multiple 1.220) hits the cap.
- **Confidence** — High when the peer multiple comes from the protocol's own category,
  Medium from its parent group, Low from the global fallback. **Low rows are discounted
  ×0.5**, shown as a badge on the board, a line in the detail model section, and a
  one-sentence "why ranked here". Confidence is also lowered one tier when the
  category's peer multiple rests on fewer than 5 peers. Counts on this snapshot:
  High 72, Medium 41, Low 75.
- **Launch feasibility** — protocols unlikely ever to launch a token are flagged, never
  silently ranked: native chain features (category `Chain`), ecosystems whose token
  already trades, and stablecoin issuers (a stablecoin ticker in the name, or a
  derivative-token ticker such as dTAO/avETH/stHYPE). Flagged rows are discounted
  **×0.5** and carry an "unlikely to launch" badge with the reason; protocols whose
  token is confirmed to exist (stablecoin or derivative ticker in the name) are moved
  out of the board into the "Already has a token" area with the reason. 10 rows moved,
  6 rows flagged (USDD, Bittensor dTAO, Hive, Noble, XION, Abstract). Watchlist
  protocols are flagged, never excluded — coverage stays 40/40.
- **Risk Curators** — their TVL is managed vault deposits, not protocol-owned value,
  so the category takes an **extra ×0.5 discount** on top of the confidence discount.
  The detail view shows a "Curator discount" line and the methodology explains it.

Wrapped, staked, bridged and exchange products are never ranked; the dashboard shows
them apart as tokens that already exist.

## Farm plans

Every row carries a 5-step plan built from a per-category template keyed on the
snapshot's `category` field — Lending (supply/borrow a named major asset), Dexs
(swap + LP the top pool), RWA (mint then hold), Basis Trading (deposit a stablecoin),
Risk Curators (deposit into a vault curated by the protocol, naming the underlying
asset), and 28 more. Each plan names the concrete action, the protocol's chain, and
the underlying asset. The suggested deposit scales with the TVL tier ($250 ≥ $1B,
$150 $100M–$1B, $100 $25M–$100M, $50 < $25M) and is shown in the plan and in
"Capital locked". Every plan also shows total cost (gas/fees only), total time,
a "Why farm this" line tied to the confidence tier, an Evidence label
("no confirmed points program; speculative position") and a Risks line
("Contract risk; funds can lock up; a token may never launch."). No step claims a
rewards program or snapshots exist.

## Columns

The board shows rank, protocol, category, chain, TVL, 7d change, implied value,
peer multiple (with its tier), **Confidence** (badge), **Est. cost** (gas/fees only,
with a tooltip), **Capital** (locked deposit), and age. The detail panel shows the
full model breakdown (including every discount and the peer low/base/high range
from peer quartiles), the "why ranked here" line, and the farm plan with its summary.

## Sample top rows (Revision 2)

| # | Protocol | Category | Implied value | Confidence |
|---|----------|----------|--------------:|------------|
| 1 | Veda | Onchain Capital Allocator | $158.3M | Low |
| 2 | Sentora Curator | Risk Curators | $152.9M | Low (curator ×0.5) |
| 3 | Steakhouse Financial | Risk Curators | $147.7M | Low (curator ×0.5) |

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
- `transcripts/` — redacted build-session transcripts (phone, name, emails and claim codes removed)
- `vendor/makefun-board.ts` — the make.fun dossier library from the competition kit

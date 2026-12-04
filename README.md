[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/denyafr14/makefun-token-radar-01-v3/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/denyafr14/makefun-token-radar-01-v3/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

# Token Radar v3 — the best token launch radar

A make.fun entry for **token-radar-01**: 192 pre-token protocols ranked by the implied
value their token could be worth at launch, from the sealed DefiLlama snapshot's own
figures — no hardcoded list, no protocol is hardcoded; rules are pattern-based on
category and name tickers.

## The model (peer-multiple-3, Revision 3)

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
  High 73, Medium 41, Low 78. The board can be filtered by confidence
  (all / High / Medium / Low, `?conf=` in the URL) together with every other filter.
- **Launch feasibility** — one consistent rule, judged against the baked peer file
  (`data/peers.json`), never on the shape of a name alone:
  - **Confirmed** — the name's ticker is backed by the peer file: the ticker itself
    is a liquid peer (its gecko_id or slug is in the peer file), or the ticker is a
    dollar ticker and the peer file holds liquid USD-ticker tokens of its own
    (USD0, USDV, USD AI). A confirmed row leaves the board for the "Already has a
    token" area with the reason — unless it is on the watchlist, in which case it
    stays ranked, flagged, with the reason saying it is kept only because of the
    watchlist.
  - **Likely** — the name carries a token ticker (a dollar ticker or a derivative
    ticker such as dTAO/avETH/stHYPE) but no peer in the peer file matches it, so the
    token is unconfirmed. A likely row stays ranked, flagged "unlikely to launch"
    with the reason shown in the detail view, and its implied value is discounted
    **×0.5**.
  - **Chain / same family** — a protocol that is itself a chain (category `Chain`),
    or the same product family as a token that already trades (a name stem shared
    with a tokened protocol), is flagged the same way, discounted **×0.5**.
  - On this snapshot the first confirmed route fires on no row and the second on the
    seven dollar tickers; the five derivative tickers are all likely. **6 rows moved,
    10 rows flagged.** Watchlist protocols are flagged, never excluded — coverage
    stays 40/40.

### Moved rows (6) — confirmed token, already has a token

| Protocol | Category | Reason |
|----------|----------|--------|
| Theo Network thUSD | RWA | confirmed token thUSD: a dollar token that already trades — the peer file holds 3 liquid USD-ticker peers |
| Avant avUSD | Onchain Capital Allocator | confirmed token avUSD: a dollar token that already trades — the peer file holds 3 liquid USD-ticker peers |
| USDCx | Stablecoin Wrapper | confirmed token USDCx: a dollar token that already trades — the peer file holds 3 liquid USD-ticker peers |
| Aegis YUSD | Basis Trading | confirmed token YUSD: a dollar token that already trades — the peer file holds 3 liquid USD-ticker peers |
| Sygnum FIUSD Liquidity Fund | RWA | confirmed token FIUSD: a dollar token that already trades — the peer file holds 3 liquid USD-ticker peers |
| Flying Tulip ftUSD | Yield Aggregator | confirmed token ftUSD: a dollar token that already trades — the peer file holds 3 liquid USD-ticker peers |

### Flagged rows (10) — unlikely to launch, value halved ×0.5

| Protocol | Category | Reason |
|----------|----------|--------|
| USDD | CDP | confirmed token USDD: a dollar token that already trades — kept ranked because it is on the watchlist |
| Bittensor dTAO | Dexs | likely token dTAO: the name carries a token ticker, but no peer in the peer file matches it, so the token is unconfirmed |
| Bitlayer YBTC Family | Anchor BTC | likely token YBTC: the name carries a token ticker, but no peer in the peer file matches it, so the token is unconfirmed |
| Avant avETH | Onchain Capital Allocator | likely token avETH: the name carries a token ticker, but no peer in the peer file matches it, so the token is unconfirmed |
| Aftermath afLP | Yield | likely token afLP: the name carries a token ticker, but no peer in the peer file matches it, so the token is unconfirmed |
| Valantis stHYPE Restaking | Restaking | likely token stHYPE: the name carries a token ticker, but no peer in the peer file matches it, so the token is unconfirmed |
| Hive Protocol | Chain | chain itself: any token would be the chain's native asset, not a protocol launch |
| Noble | Chain | chain itself: any token would be the chain's native asset, not a protocol launch |
| XION Finance | Chain | chain itself: any token would be the chain's native asset, not a protocol launch |
| Abstract | Chain | chain itself: any token would be the chain's native asset, not a protocol launch |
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
with a tooltip), **Capital** (locked deposit), and age. Click any column header to
sort by it — Confidence and Capital included — or use the Sort control. The
**Confidence filter** (all / High / Medium / Low) sits next to Category and Min TVL
and composes with every other filter and with sort; a small legend under the
controls explains the badges. The top-3 hero cards carry their Confidence badge
(and the "unlikely" badge when flagged). The detail panel shows the
full model breakdown (including every discount and the peer low/base/high range
from peer quartiles), the "why ranked here" line, and the farm plan with its summary.
The table is sized to the detail panel's height (whole rows only, no mid-row cuts,
no dead space) and stays usable at 390px wide: the table scrolls inside its own
container, the page itself never scrolls sideways.

## Sample top rows (Revision 3)

| # | Protocol | Category | Implied value | Confidence | Flags |
|---|----------|----------|--------------:|------------|-------|
| 1 | Veda | Onchain Capital Allocator | $158.3M | Low | — |
| 2 | Sentora Curator | Risk Curators | $152.9M | Low | curator ×0.5 |
| 3 | Steakhouse Financial | Risk Curators | $147.7M | Low | curator ×0.5 |
| 4 | Polymarket International | Prediction Market | $121.9M | Medium | — |
| 5 | OnRe | RWA | $114.5M | High | — |
| 6 | USDD | CDP | $95.5M | Medium | unlikely to launch — confirmed token, kept because watchlist |

## Limitations

- **78 Low-confidence rows rest on the global median**: their multiple comes from no peer in their own corner of the market,
  so the value is halved (×0.5) rather than trusted whole — but the halving is a
  haircut, not a measurement of the real uncertainty.
- **No backtest against realized launch values**: the model is calibrated on the
  multiples of tokens that already trade, never checked against what a pre-token
  protocol's token actually launched at.
- **Curator TVL is managed vault deposits** (hence the extra ×0.5): a Risk Curators
  row's TVL is money users parked in vaults the protocol curates, not protocol-owned
  value, so the implied value overstates what a token could capture.
- **Ticker-based token detection can misfire**: a name can carry a ticker shape for
  a token that does not exist, and a real token can hide behind a name with no
  ticker at all. The confirmed/likely split is only as good as the peer file.
- **Farm plans are category templates, not verified per-protocol program facts**:
  each plan is built from the row's category, chain, TVL and age, and no step claims
  a rewards program exists — the Evidence label says so on every row.
- **Implied value is an estimate, not a price**: it is what the model thinks a
  token could be worth at launch from the snapshot's own figures, not a prediction
  of any market.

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
- `transcripts/` — redacted build-session transcripts (phone, name, emails, claim codes and an expired API key removed)
- `vendor/makefun-board.ts` — the make.fun dossier library from the competition kit

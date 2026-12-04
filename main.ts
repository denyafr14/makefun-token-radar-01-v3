// Token Radar v3 — a make.fun token-radar-01 entry (Node 22, standard library only).
//
// The program reads the sealed DefiLlama snapshot at /input/snapshot.json and the baked
// CoinGecko peer file data/peers.json, values every pre-token protocol the board may rank,
// and writes the ranked board to /output/board.json. It copies this repository's
// dashboard/ and screenshots/ to /output, writes the dashboard's data file (data.js) into
// /output, and writes /output/dossier.json with the vendored make.fun library.
//
// The value model (peer-multiple-3, revision 3). A pre-token protocol is worth what its own
// category's liquid tokened protocols say a dollar of TVL is worth, adjusted for its momentum
// and for how long it has run with no token:
//
//   M       the median market-cap/TVL multiple of the category's liquid peers (CoinGecko
//           24h volume above zero, market cap from the snapshot; a peer whose ratio is
//           above 20 is trimmed as a data artifact), when the category holds at least 3
//           such peers; else the median of its parent group (Bridges, Staking, Trading,
//           Lending, Yield, Infra); else the global median of all 118 peers. Clamped to
//           [0.05, 5.0]. The tier that supplied M is recorded on every row.
//   G       clamp(1 + change_7d / 100, 0.75, 1.35); an unreported change_7d scores G = 1
//   Y       clamp(1 + 0.08 x sqrt(years), 1.00, 1.40), years being the time since listed_at
//           against the snapshot's as_of, in 365.25-day years; an unlisted date scores the
//           median tokenless age, 1.41 years (Y about 1.095), stated openly on the page
//   cap     the pre-discount value never exceeds half the protocol's TVL: when
//           TVL x M x G x Y is above 0.5 x TVL it is capped there, and the row's confidence
//           is lowered one tier. The cap is shown in the detail model section.
//   confidence  High when M came from the protocol's own category, Medium from its parent
//           group, Low from the global median. A category multiple from fewer than 5 peers
//           is lowered one tier (a median of 3-4 values is thin evidence), and a row the
//           value cap binds on is lowered one more tier. A Low row's implied value is
//           halved (x0.5): the multiple rests on no peer from its own corner of the
//           market, so the value carries a visible uncertainty haircut instead of a
//           silent one. The low/base/high range from the peer quartiles is shown in the
//           detail view alongside the discounted value.
//   curator     a Risk Curators row's TVL is managed vault deposits, not protocol-owned
//           TVL, so its value is halved again (x0.5) on top of the other discounts.
//   feasibility  a protocol that is itself a chain, or the same product family as a token
//           that already trades (a name stem shared with a tokened protocol, as a prefix
//           token sequence), is flagged unlikely to launch a token; its implied value is
//           halved again (x0.5) so it ranks below peers of similar size. A name that
//           carries a token ticker is judged against the peer file, not the shape alone:
//           confirmed when the ticker itself is a liquid peer, or when a dollar ticker
//           is backed by the peer file's own liquid USD-ticker tokens — then it leaves
//           the board for the "already has a token" area, unless it is on the watchlist,
//           in which case it is flagged and stays ranked. A ticker with no peer behind
//           it is likely, not confirmed: it stays ranked, flagged unlikely to launch,
//           its value halved, with the reason shown in the detail view. Flagged rows
//           stay on the board — a flagged watchlist slug is never excluded — and are
//           listed with reasons in the ranked-out area.
//   implied max(1, round(min(TVL x M x G x Y, 0.5 x TVL) x confidence_discount
//           x feasibility_discount x curator_discount))
//
// The board is every pre-token protocol that passes the watchlist's own exclusion rule:
// no wrapped, staked or bridged product of a token that already trades, no exchange, no
// versioned name. The excluded classes are never ranked rows: the dashboard shows them
// apart, as tokens that already exist. Protocols whose token already trades are never
// board rows either: they are the peer basis the multiples come from, and the dashboard's
// live view shows the market's own values for them. No protocol is hardcoded;
// rules are pattern-based on category and name tickers: one function scores every
// row, the farm plan of a row is generated from its own category, chains, TVL and
// age, and a feasibility flag follows only from the snapshot's category field, from
// a name stem shared with a tokened protocol, or from a name ticker judged against
// the peer file. The run
// is deterministic: no clocks, no randomness, every sort carries an explicit tiebreak,
// so two runs write identical bytes.
//
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** The scorer's own caps, as the starter states them: the text cap shapes the dossier's bytes. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** The model's version label, named in the dashboard's data and its methodology line. */
const MODEL_VERSION = 'peer-multiple-3';

/** --name <value> out of the arguments, or the fallback. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** One liquid peer from the baked CoinGecko file: the snapshot's ratio, verified at build time. */
interface PeerRecord {
  gecko_id: string;
  slug: string;
  category: string | null;
  ratio: number;
  volume24h: number | null;
  mcap_gecko: number | null;
  mcap_snapshot: number;
  fdv: number | null;
  chg7d: number | null;
  chg30d: number | null;
  diverged: boolean;
}

/** The baked peer file: the peers, what was gated out, and the global median. */
interface PeersFile {
  as_of: string;
  source: string;
  peers: PeerRecord[];
  gated_out: { gecko_id: string; reason: string }[];
  global_median: number;
}

/** Why the snapshot is not one this model can score. */
class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const YEAR_DAYS = 365.25;
/** The median tokenless age in years, used when listed_at is null (stated on the dashboard). */
const MEDIAN_AGE_YEARS = 1.41;
/** A peer whose market-cap/TVL ratio is above this is trimmed as a data artifact. */
const RATIO_TRIM_HIGH = 20;
/** A category needs this many liquid peers to supply its own median. */
const MIN_CATEGORY_PEERS = 3;
/** A category multiple from fewer than this many peers is thin evidence: one confidence tier down. */
const FULL_CONFIDENCE_MIN_PEERS = 5;
/** The ceiling on a row's pre-discount implied value as a share of its TVL. */
const VALUE_CAP = 0.5;
/** The category whose TVL is managed vault deposits, not protocol-owned TVL. */
const CURATOR_CATEGORY = 'Risk Curators';
/** The extra discount a Risk Curators row takes for its curated-deposit TVL. */
const CURATOR_DISCOUNT = 0.5;

/** The parent groups the fallback chain merges thin categories into (stated on the dashboard). */
const GROUPS: Record<string, string[]> = {
  Bridges: ['Bridge', 'Canonical Bridge', 'Cross Chain Bridge'],
  Staking: ['Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'Staking Pool'],
  Trading: ['Dexs', 'Derivatives', 'Options', 'Basis Trading', 'DOR', 'Prediction Market', 'Leveraged Farming'],
  Lending: ['Lending', 'CDP', 'Collateral Management'],
  Yield: ['Yield', 'Yield Aggregator', 'Liquidity Manager'],
  Infra: ['Chain', 'Oracle', 'Interoperability'],
};

/** The categories the watchlist's exclusion rule keeps off the board. */
const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
/** The exchange names the watchlist's exclusion rule keeps off the board. */
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** The median of a non-empty list of numbers. */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** The lower and upper quartiles of a non-empty list (Tukey: medians of the halves). */
function quartiles(values: number[]): { q1: number; q3: number } {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const lower = sorted.slice(0, mid);
  const upper = sorted.length % 2 === 1 ? sorted.slice(mid + 1) : sorted.slice(mid);
  return { q1: median(lower), q3: median(upper) };
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The three multipliers and the implied value one protocol gets. */
function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  multiple: number,
): { implied: number; growthPct: number; growthMult: number; maturityMult: number; age: number | null; ageYears: number } {
  const age = ageDays(asOf, protocol.listed_at);
  const ageYears = age === null ? MEDIAN_AGE_YEARS : age / YEAR_DAYS;
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = Math.min(120, Math.max(-60, rawGrowth));
  const growthMult = Math.min(1.35, Math.max(0.75, 1 + rawGrowth / 100));
  const maturityMult = Math.min(1.4, Math.max(1.0, 1 + 0.08 * Math.sqrt(Math.max(0, ageYears))));
  const implied = Math.max(1, Math.round(protocol.tvl_usd * multiple * growthMult * maturityMult));
  return { implied, growthPct, growthMult, maturityMult, age, ageYears };
}

/** Whether a protocol records no token at all. */
function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Why a pre-token protocol is not a launch candidate, or null when it is one. */
function exclusionReason(p: SnapshotProtocol): string | null {
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return `category ${p.category}`;
  if (WRAPPED_WORD.test(p.name)) return 'wrapped, staked or staking product';
  if (EXCHANGE_PREFIXES.some((e) => p.name.startsWith(e))) return 'exchange product';
  if (VERSIONED.test(p.name)) return 'versioned name';
  return null;
}

/** Whether a protocol is one the board may rank: pre-token and a launch candidate. */
function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && exclusionReason(p) === null;
}

/** The parent group a category belongs to, or null. */
function groupOf(category: string | null): string | null {
  if (category === null) return null;
  for (const [group, members] of Object.entries(GROUPS)) {
    if (members.includes(category)) return group;
  }
  return null;
}

/** The peer multiple for a category, with the tier that supplied it, how many peers it used,
 *  and the quartiles of those peers (for the low/base/high range in the detail view). */
function multipleFor(
  category: string | null,
  byCategory: Map<string, number[]>,
  byGroup: Map<string, number[]>,
  globalMedian: number,
  allPeers: number[],
): { multiple: number; source: string; peerCount: number; q1: number; q3: number } {
  const own = category === null ? [] : byCategory.get(category) ?? [];
  if (own.length >= MIN_CATEGORY_PEERS) {
    const { q1, q3 } = quartiles(own);
    return { multiple: clampMultiple(median(own)), source: 'category', peerCount: own.length, q1: clampMultiple(q1), q3: clampMultiple(q3) };
  }
  const group = groupOf(category);
  if (group !== null) {
    const grouped = byGroup.get(group) ?? [];
    if (grouped.length >= MIN_CATEGORY_PEERS) {
      const { q1, q3 } = quartiles(grouped);
      return { multiple: clampMultiple(median(grouped)), source: `group:${group}`, peerCount: grouped.length, q1: clampMultiple(q1), q3: clampMultiple(q3) };
    }
  }
  const { q1, q3 } = quartiles(allPeers);
  return { multiple: clampMultiple(globalMedian), source: 'global', peerCount: allPeers.length, q1: clampMultiple(q1), q3: clampMultiple(q3) };
}

function clampMultiple(m: number): number {
  return Math.min(5.0, Math.max(0.05, m));
}

/** How much the model trusts a row's multiple: High when it came from the protocol's own
 *  category, Medium from its parent group, Low from the global median. */
type Confidence = 'High' | 'Medium' | 'Low';

function confidenceFor(source: string): Confidence {
  if (source === 'category') return 'High';
  if (source.startsWith('group:')) return 'Medium';
  return 'Low';
}

/** One confidence tier down, floored at Low. */
function downgrade(c: Confidence): Confidence {
  return c === 'High' ? 'Medium' : 'Low';
}

/** The sort key of a confidence tier: High outranks Medium outranks Low. */
const CONFIDENCE_RANK: Record<Confidence, number> = { High: 3, Medium: 2, Low: 1 };
/** The visible discount a Low row's implied value takes: the multiple rests on no peer
 *  from its own corner of the market, so the value is halved rather than trusted whole. */
const CONFIDENCE_DISCOUNT: Record<Confidence, number> = { High: 1, Medium: 1, Low: 0.5 };
/** The visible discount a protocol flagged unlikely to launch takes, on top of confidence. */
const FEASIBILITY_DISCOUNT = 0.5;

/** A normalized name stem: lowercase, version markers and punctuation stripped. */
function nameStem(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(v\d+(\.\d+)?|\d+\.\d+)\b/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** Why a pre-token protocol is unlikely ever to launch a token, or null. Snapshot fields
 *  only: a chain is a chain-native feature (any token would be the chain's own asset),
 *  and a protocol whose name stem shares a tokened protocol's stem as a prefix token
 *  sequence is the same product family that already trades. On this snapshot the stem
 *  rule fires on no board row, and the chain rule flags four. A flagged row stays on the
 *  board: a flagged watchlist slug is never excluded. */
function feasibilityReason(p: SnapshotProtocol, tokenedStems: Set<string>): string | null {
  if (p.category === 'Chain') return "chain itself: any token would be the chain's native asset, not a protocol launch";
  const stem = nameStem(p.name);
  if (stem.length === 0) return null;
  const words = stem.split(' ');
  for (const ts of tokenedStems) {
    const twords = ts.split(' ');
    const prefix = twords.length <= words.length && twords.every((w, i) => w === words[i]);
    const contained = words.length <= twords.length && words.every((w, i) => w === twords[i]);
    if (prefix || contained) return 'same product family already trades under this name';
  }
  return null;
}

/** A word in a name that names a derivative token: a lowercase prefix on a capitals
 *  ticker (dTAO, avETH, stHYPE, afLP), or a Y- yield variant (YUSD, YBTC). */
const DERIV_TICKER = /\b(?:[a-z]{1,3}[A-Z]{2,6}|Y[A-Z]{2,5})\b/;
/** A word in a name that names a dollar token: an optional short prefix on USD,
 *  any case (USDD, thUSD, YUSD, avUSD, USDCx, FIUSD, ftUSD). */
const STABLE_TICKER = /\b[A-Za-z]{0,3}USD[A-Za-z]{0,2}\b/;

/** The ticker a name carries, if any, and whether it is a dollar (stable) ticker.
 *  No protocol name is listed here: the test is the shape of the name. */
function nameTicker(name: string): { ticker: string; stable: boolean } | null {
  const stable = name.match(STABLE_TICKER);
  if (stable !== null) return { ticker: stable[0], stable: true };
  const deriv = name.match(DERIV_TICKER);
  if (deriv !== null) return { ticker: deriv[0], stable: false };
  return null;
}

/** The token verdict for a pre-token protocol: confirmed when the name's ticker is
 *  backed by the peer file, likely when the name only carries a ticker shape.
 *  Confirmed has two peer-backed routes: the ticker itself is a peer (its gecko_id
 *  or slug is in data/peers.json), or the ticker is a dollar ticker and the peer
 *  file holds liquid USD-ticker tokens of its own (USD0, USDV, USD AI), so a dollar
 *  ticker names a dollar token that already trades. A derivative ticker with no
 *  peer behind it is likely, not confirmed: the shape says a token exists, but no
 *  peer backs it. On this snapshot the first route fires on no row and the second
 *  on the seven dollar tickers; the five derivative tickers are all likely. */
function tokenVerdict(
  p: SnapshotProtocol,
  peers: PeersFile,
): { ticker: string; status: 'confirmed' | 'likely'; reason: string } | null {
  const t = nameTicker(p.name);
  if (t === null) return null;
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const want = norm(t.ticker);
  if (peers.peers.some((x) => norm(x.gecko_id) === want || norm(x.slug) === want)) {
    return { ticker: t.ticker, status: 'confirmed', reason: `confirmed token ${t.ticker}: the ticker itself is a liquid peer in the peer file` };
  }
  if (t.stable) {
    const usdPeers = peers.peers.filter((x) => /usd/i.test(x.slug)).map((x) => x.slug);
    if (usdPeers.length > 0) {
      return {
        ticker: t.ticker,
        status: 'confirmed',
        reason: `confirmed token ${t.ticker}: a dollar token that already trades — the peer file holds ${usdPeers.length} liquid USD-ticker peers (${usdPeers.join(', ')})`,
      };
    }
  }
  return { ticker: t.ticker, status: 'likely', reason: `likely token ${t.ticker}: the name carries a token ticker, but no peer in the peer file matches it, so the token is unconfirmed` };
}

/** A short money string for the one-sentence ranking reason. */
function moneyShort(n: number): string {
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${Math.round(n)}`;
}

/** One sentence saying why a row ranks where it does, from its own fields. */
function whySentence(
  rank: number,
  p: SnapshotProtocol,
  multiple: number,
  source: string,
  peerCount: number,
  confidence: Confidence,
  confidenceDiscount: number,
  unlikely: string | null,
  valueCapped: boolean,
  curatorDiscount: number,
): string {
  const sourceText =
    source === 'category'
      ? `${peerCount} ${p.category ?? 'category'} peers`
      : source.startsWith('group:')
        ? `the ${source.slice(6)} parent group (${peerCount} peers)`
        : `the global median (${peerCount} peers)`;
  return (
    `Ranked #${rank} on ${moneyShort(p.tvl_usd)} TVL with a ${multiple.toFixed(3)} multiple from ${sourceText}; ` +
    `${confidence} confidence${confidenceDiscount < 1 ? ', so the implied value is halved' : ', no discount applied'}` +
    `${valueCapped ? '; the value is capped at half of TVL' : ''}` +
    `${curatorDiscount < 1 ? '; curated-deposit TVL, so the value is halved again' : ''}` +
    `${unlikely === null ? '' : '; flagged unlikely to launch a token, so the value is halved again'}.`
  );
}

/** A farm step: the action, what it costs, and how long it takes. A step marked complete
 *  already carries its cost and time inside its own text, so nothing is appended. */
interface FarmStep {
  text: string;
  cost: string;
  time: string;
  complete?: boolean;
}

/** One row of board.json: the ranked board's row. */
interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  model: {
    multiple: number;
    multiple_source: string;
    peer_count: number;
    peer_q1: number;
    peer_q3: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    age_days: number | null;
    confidence: Confidence;
    confidence_discount: number;
    feasibility_discount: number;
    curator_discount: number;
    value_cap: number | null;
    range_low_usd: number;
    range_high_usd: number;
  };
  confidence: Confidence;
  confidence_rank: number;
  unlikely_reason: string | null;
  value_capped: boolean;
  why: string;
  farm_steps: string[];
  farm: FarmSummary;
}

/** The dashboard's compact view of one row. */
interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  implied_value_usd: number;
  multiple: number;
  multiple_source: string;
  peer_count: number;
  peer_q1: number;
  peer_q3: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  age_days: number | null;
  confidence: Confidence;
  confidence_rank: number;
  confidence_discount: number;
  feasibility_discount: number;
  curator_discount: number;
  value_capped: boolean;
  range_low_usd: number;
  range_high_usd: number;
  unlikely_reason: string | null;
  why: string;
  farm_steps: string[];
  farm: FarmSummary;
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  volume24h: number | null;
  fdv: number | null;
  chg7d: number | null;
  chg30d: number | null;
  diverged: boolean;
}

/** A ranked-out protocol, shown apart as a token that already exists in another form. */
interface ExcludedRow {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  reason: string;
}

/** A ranked protocol flagged unlikely to launch a token, shown apart with its reason
 *  while staying on the board (a flagged watchlist slug is never excluded). */
interface FlaggedRow {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  reason: string;
  rank: number;
  implied_value_usd: number;
  confidence: Confidence;
}

/** Everything the dashboard renders, from the snapshot and the baked peer file. */
interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  methodology: string;
  methodology_short: string;
  groups: Record<string, string[]>;
  global_median: number;
  peer_count: number;
  gated_out: number;
  diverged: number;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  excluded_size: number;
  flagged_size: number;
  rows: RadarRow[];
  live: LiveRow[];
  excluded: ExcludedRow[];
  flagged: FlaggedRow[];
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** The baked peer file out of its text, refused unless it is the shape the model reads. */
function parsePeers(text: string): PeersFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('peers.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('peers.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (!Array.isArray(o.peers)) throw new SnapshotError('peers.json has no peers array');
  const peers = o.peers.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`peers.json's peer ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.gecko_id !== 'string' || typeof p.slug !== 'string' || typeof p.ratio !== 'number' || !Number.isFinite(p.ratio)) {
      throw new SnapshotError(`peers.json's peer ${i} lacks a gecko id, a slug or a ratio`);
    }
    return {
      gecko_id: p.gecko_id,
      slug: p.slug,
      category: typeof p.category === 'string' ? p.category : null,
      ratio: p.ratio,
      volume24h: typeof p.volume24h === 'number' ? p.volume24h : null,
      mcap_gecko: typeof p.mcap_gecko === 'number' ? p.mcap_gecko : null,
      mcap_snapshot: typeof p.mcap_snapshot === 'number' ? p.mcap_snapshot : 0,
      fdv: typeof p.fdv === 'number' ? p.fdv : null,
      chg7d: typeof p.chg7d === 'number' ? p.chg7d : null,
      chg30d: typeof p.chg30d === 'number' ? p.chg30d : null,
      diverged: p.diverged === true,
    };
  });
  return {
    as_of: typeof o.as_of === 'string' ? o.as_of : '',
    source: typeof o.source === 'string' ? o.source : '',
    peers,
    gated_out: Array.isArray(o.gated_out)
      ? o.gated_out.filter((g): g is { gecko_id: string; reason: string } => typeof g === 'object' && g !== null && typeof (g as { gecko_id?: unknown }).gecko_id === 'string')
      : [],
    global_median: typeof o.global_median === 'number' ? o.global_median : 0,
  };
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** Fill a farm-step template's placeholders; the replacement is literal, never a $-pattern. */
function fill(template: string, values: Record<string, string>): string {
  let out = template;
  for (const [key, value] of Object.entries(values)) {
    out = out.replaceAll(`{${key}}`, () => value);
  }
  return out;
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters.
 *  A complete step already carries its cost and time, so it is returned as written. */
function stepText(step: FarmStep): string {
  let s = step.complete === true ? step.text : `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 1_000_000_000) return 250;
  if (p.tvl_usd >= 100_000_000) return 150;
  if (p.tvl_usd >= 25_000_000) return 100;
  return 50;
}

/** The major asset of a chain, for naming what a farm step actually moves. Chains the
 *  table does not name farm a USD stablecoin: that is the honest default, never a guess
 *  at a chain's native token. */
const MAJOR_ASSET: Record<string, string> = {
  Ethereum: 'ETH',
  Bitcoin: 'BTC',
  BSquared: 'BTC',
  Solana: 'SOL',
  Binance: 'BNB',
  Base: 'ETH',
  Arbitrum: 'ETH',
  'Hyperliquid L1': 'HYPE',
  Stellar: 'XLM',
  Sui: 'SUI',
  Ripple: 'XRP',
  Tron: 'TRX',
  Flare: 'FLR',
  Polygon: 'POL',
  Starknet: 'STRK',
  Chiliz: 'CHZ',
  Bittensor: 'TAO',
  Provenance: 'HASH',
  Monad: 'MON',
  Ink: 'ETH',
  Unichain: 'ETH',
  Optimism: 'ETH',
  Berachain: 'BERA',
  Sonic: 'S',
  Mantle: 'MNT',
  Scroll: 'ETH',
  'Plume Mainnet': 'PLUME',
  Katana: 'KAT',
  Corn: 'BTC',
  Morph: 'ETH',
};

/** The asset a lending plan borrows against the supply: the other side of the position —
 *  a USD stablecoin when the supply is the chain's major asset, the chain's native asset
 *  when the supply itself is a stablecoin (borrowing the same asset back proves nothing). */
const USD_STABLECOIN = 'a USD stablecoin';

function borrowAssetFor(p: SnapshotProtocol): string {
  return assetFor(p) === USD_STABLECOIN ? `the native asset of ${chainOf(p)}` : USD_STABLECOIN;
}

/** The major asset of a protocol's first chain. */
function assetFor(p: SnapshotProtocol): string {
  return MAJOR_ASSET[chainOf(p)] ?? USD_STABLECOIN;
}

/** A rough gas price in dollars for one on-chain action on a chain. */
const CHAIN_GAS: Record<string, number> = {
  Ethereum: 10,
  Bitcoin: 5,
  Solana: 1,
  Binance: 1,
  Base: 2,
  Arbitrum: 2,
  'Hyperliquid L1': 1,
};

/** The gas price of a protocol's first chain, defaulting to $3. */
function gasFor(p: SnapshotProtocol): number {
  return CHAIN_GAS[chainOf(p)] ?? 3;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/**
 * A farm plan's two category actions. Each template is one step: the action, with
 * {name}, {chain}, {asset} and {capital} filled in per protocol, and its cost and time
 * already inside its text. No protocol name is special-cased: the template is keyed on
 * the snapshot's category field, and the generic fallback covers every category the
 * table does not name. No step assumes a rewards program or snapshots exist: the plan
 * is a speculative position, and the evidence label says so.
 */
interface FarmTemplate {
  main: string;
  second: string;
}

const FARM_TEMPLATES: Record<string, FarmTemplate> = {
  'Risk Curators': {
    main: "Deposit {capital} in {asset} into {article} {name} vault on {chain} curated by {name} after reading the curator's published mandate and fee terms, then confirm the vault share mint in your wallet. Cost: ${capital} deposited. Time: 20 min.",
    second: "Check the vault's published holdings to confirm the underlying is {asset}, read the fee schedule, and record the vault address. Cost: gas only. Time: 10 min.",
  },
  'Onchain Capital Allocator': {
    main: "Allocate {capital} in {asset} through {whereOn} by selecting one published strategy, confirming the allocation transaction, and saving the strategy ID. Cost: ${capital} deposited. Time: 25 min.",
    second: "Read the strategy's published risk limits and withdrawal terms, then confirm the allocation shows in the protocol's own interface. Cost: gas only. Time: 10 min.",
  },
  Dexs: {
    main: "Swap {capital} in {asset} for the other side of the pair on {where}, then add both sides as liquidity to its main pool and confirm the LP receipt. Cost: ${capital} deposited. Time: 20 min.",
    second: "Check the pool's published fee tier and confirm the LP token balance in your wallet, then record the pool address before adding more. Cost: gas only. Time: 10 min.",
  },
  RWA: {
    main: "Mint {capital} in {article} {name} tokenized asset on {chain} after reading its published eligibility and redemption terms, then confirm the token appears in your wallet. Cost: ${capital} deposited. Time: 30 min.",
    second: "Read the published redemption window and any lock-up, then hold the token without trading it. Cost: $0. Time: 10 min.",
  },
  Lending: {
    main: "Supply {capital} in {asset} to {whereOn}, confirm the receipt token, and record the market address. Cost: ${capital} deposited. Time: 15 min.",
    second: "Borrow a small amount of {borrowAsset} against the supply to test the borrow path, then repay it and confirm the supply is intact. Cost: gas only. Time: 15 min.",
  },
  Yield: {
    main: "Deposit {capital} in {asset} into {article} {name} vault on {chain} after checking its published strategy and withdrawal terms, then confirm the vault token mint. Cost: ${capital} deposited. Time: 20 min.",
    second: "Read the vault's published yield source and withdrawal window, then confirm the position in the protocol's own interface. Cost: gas only. Time: 10 min.",
  },
  'Yield Aggregator': {
    main: "Deposit {capital} in {asset} into {article} {name} vault on {chain} after checking its published strategy and withdrawal terms, then confirm the vault token mint. Cost: ${capital} deposited. Time: 20 min.",
    second: "Read the vault's published yield source and withdrawal window, then confirm the position in the protocol's own interface. Cost: gas only. Time: 10 min.",
  },
  Derivatives: {
    main: "Open a {capital} collateral position on {where} only after reading its published margin and liquidation rules, then confirm the position in the protocol UI. Cost: ${capital} deposited. Time: 25 min.",
    second: "Keep the position small enough that a normal price move cannot liquidate it, and record the liquidation price shown. Cost: $0. Time: 10 min.",
  },
  CDP: {
    main: "Lock {capital} in {asset} as collateral in {whereOn}, mint the minimum test amount of its stable asset, and record the collateral ratio shown. Cost: ${capital} deposited. Time: 25 min.",
    second: "Check the published liquidation ratio and stability fee, then keep the ratio well above the liquidation line. Cost: $0. Time: 10 min.",
  },
  'Basis Trading': {
    main: "Deposit {capital} in a USD stablecoin into {article} {name} basis strategy on {chain} after reading its published hedge and fee terms, then confirm both legs. Cost: ${capital} deposited. Time: 30 min.",
    second: "Check the strategy's published funding-rate exposure and withdrawal terms, then confirm the position in the protocol's own interface. Cost: gas only. Time: 10 min.",
  },
  Chain: {
    main: "Move {capital} in {asset} onto {name} through its published bridge, confirm the arrival transaction, and save the destination address. Cost: ${capital} deposited. Time: 25 min.",
    second: "Try one published native feature of the chain with a small amount and record the receipt. Cost: gas only. Time: 10 min.",
  },
  'Liquidity Manager': {
    main: "Deposit {capital} in {asset} into {article} {name} managed position on {chain} after reading its published range and fee terms, then confirm the position token. Cost: ${capital} deposited. Time: 20 min.",
    second: "Check the published rebalance rules and withdrawal terms, then confirm the position in the protocol's own interface. Cost: gas only. Time: 10 min.",
  },
  'Staking Pool': {
    main: "Stake {capital} in {asset} through {whereOn}, confirm the receipt token, and record any published unbonding period. Cost: ${capital} deposited. Time: 20 min.",
    second: "Check the published validator set and unbonding period before adding more, and confirm the stake shows in the protocol's own interface. Cost: gas only. Time: 10 min.",
  },
  'Prediction Market': {
    main: "Buy {capital} in {article} {name} outcome share on {chain} at a published price, confirm the position, and record the market resolution date. Cost: ${capital} deposited. Time: 15 min.",
    second: "Read the market's published resolution rules and expiry, then confirm the share balance in your wallet. Cost: $0. Time: 10 min.",
  },
  'Stablecoin Wrapper': {
    main: "Wrap {capital} of the underlying stablecoin through {whereOn} after checking its published wrapper and redemption terms, then confirm the wrapped balance. Cost: ${capital} deposited. Time: 10 min.",
    second: "Test a small unwrap back to the underlying to confirm the redemption path works, then re-wrap. Cost: gas only. Time: 10 min.",
  },
  Restaking: {
    main: "Restake {capital} in {asset} through {whereOn}, confirm the receipt token, and record any published unbonding period. Cost: ${capital} deposited. Time: 20 min.",
    second: "Check the published slashing and withdrawal terms, then confirm the restaked position in the protocol's own interface. Cost: gas only. Time: 10 min.",
  },
  CeDeFi: {
    main: "Deposit {capital} in {asset} into {whereOn} after reading its published custody and withdrawal terms, then confirm the balance in both the app and your wallet. Cost: ${capital} deposited. Time: 25 min.",
    second: "Check the published withdrawal window and any minimums, then test a small withdrawal before adding more. Cost: gas only. Time: 10 min.",
  },
  Farm: {
    main: "Deposit {capital} in {asset} into {article} {name} farm on {chain} after checking its published emission and lock terms, then confirm the staked LP position. Cost: ${capital} deposited. Time: 20 min.",
    second: "Read the published lock-up and emission schedule, then confirm the staked balance in the protocol's own interface. Cost: $0. Time: 10 min.",
  },
  'Leveraged Farming': {
    main: "Open a {capital} leveraged farm position on {where} only after reading its published leverage, fee, and liquidation terms, then confirm the debt and LP legs. Cost: ${capital} deposited. Time: 30 min.",
    second: "Keep the leverage at the lowest published setting and record the liquidation price shown. Cost: $0. Time: 10 min.",
  },
  'Anchor BTC': {
    main: "Mint or deposit {capital} in BTC into {article} {whereOn} anchor position after reading its published custody and redemption terms, then confirm the receipt token. Cost: ${capital} deposited. Time: 25 min.",
    second: "Check the published redemption window and backing, then confirm the receipt in your wallet. Cost: gas only. Time: 10 min.",
  },
  'Dual-Token Stablecoin': {
    main: "Mint or swap {capital} into {name}'s stable token on {chain} after reading its published peg and redemption terms, then confirm both token balances. Cost: ${capital} deposited. Time: 20 min.",
    second: "Test a small redemption back to the underlying to confirm the peg path works, then re-mint. Cost: gas only. Time: 10 min.",
  },
  'Decentralized BTC': {
    main: "Mint or acquire {capital} in {article} {name} decentralized BTC representation on {chain} after reading its published collateral and redemption terms, then confirm the token. Cost: ${capital} deposited. Time: 25 min.",
    second: "Check the published collateral backing and redemption window, then confirm the token in your wallet. Cost: gas only. Time: 10 min.",
  },
  'Cross Chain Bridge': {
    main: "Bridge {capital} in {asset} through {name} from {chain} to one published destination chain, confirm the arrival transaction, and save the bridge receipt. Cost: ${capital} deposited. Time: 20 min.",
    second: "Check the published bridge fee and arrival time, then confirm the funds on the destination chain. Cost: gas only. Time: 10 min.",
  },
  'Collateral Markets': {
    main: "Supply {capital} in {asset} as collateral to {whereOn} after checking its published haircut and liquidation terms, then confirm the receipt position. Cost: ${capital} deposited. Time: 20 min.",
    second: "Check the published liquidation threshold and keep the position well above it, then record the market address. Cost: $0. Time: 10 min.",
  },
  'CDP Manager': {
    main: "Create or adjust {article} {name} CDP on {chain} with {capital} in {asset} as collateral, mint the minimum test amount, and record the published stability fee and ratio. Cost: ${capital} deposited. Time: 25 min.",
    second: "Check the published liquidation ratio and keep the collateral ratio well above it. Cost: $0. Time: 10 min.",
  },
  Payments: {
    main: "Send {capital} in {asset} through {whereOn} after checking its published fee and settlement terms, then save the receipt. Cost: ${capital} deposited. Time: 10 min.",
    second: "Test with a small payment first to confirm settlement, then send the full amount. Cost: gas only. Time: 5 min.",
  },
  'OTC Marketplace': {
    main: "Post or fill an OTC order of {capital} in {asset} on {name} for {chain} assets after reading its published escrow and settlement terms, then save the trade ID. Cost: ${capital} deposited. Time: 20 min.",
    second: "Confirm the escrow release in the trade receipt before closing the order. Cost: $0. Time: 10 min.",
  },
  'Governance Incentives': {
    main: "Lock or delegate {capital} in {asset} through {whereOn} after reading its published incentive and unlock terms, then confirm the governance position. Cost: ${capital} deposited. Time: 20 min.",
    second: "Check the published unlock schedule and keep the lock short enough to exit if terms change. Cost: $0. Time: 10 min.",
  },
  Insurance: {
    main: "Buy {capital} in coverage from {whereOn} after reading its published terms and exclusions, then save the policy ID and expiry. Cost: ${capital} deposited. Time: 20 min.",
    second: "Read the published claim process and exclusions, then confirm the policy in the protocol's own interface. Cost: $0. Time: 10 min.",
  },
  'Crypto Card Issuer': {
    main: "Load {capital} in {asset} into {article} {name} card account on {chain} after reading its published fees and limits, then confirm the spendable balance. Cost: ${capital} deposited. Time: 20 min.",
    second: "Check the published spending limits and top-up terms, then test one small payment. Cost: gas only. Time: 10 min.",
  },
  'Uncollateralized Lending': {
    main: "Supply {capital} in {asset} to {article} {name} credit pool on {chain} only after reading its published underwriting and loss terms, then confirm the pool position. Cost: ${capital} deposited. Time: 20 min.",
    second: "Check the published borrower set and loss-sharing rules, then keep the supply small relative to the pool. Cost: $0. Time: 10 min.",
  },
  Indexes: {
    main: "Mint or buy {capital} in {article} {name} index token on {chain} after reading its published composition and rebalance rules, then confirm the token in your wallet. Cost: ${capital} deposited. Time: 15 min.",
    second: "Check the published holdings and rebalance schedule, then confirm the token balance. Cost: $0. Time: 10 min.",
  },
  'Interest Rate Derivatives': {
    main: "Open a {capital} position in {article} {name} rate product on {chain} after reading its published payout and margin rules, then confirm the contract position. Cost: ${capital} deposited. Time: 25 min.",
    second: "Check the published expiry and settlement terms, then record the position ID. Cost: $0. Time: 10 min.",
  },
  __generic: {
    main: "Open a {capital} position in {asset} through {whereOn} only after reading its published terms, then confirm the transaction and save the position ID. Cost: ${capital} deposited. Time: 20 min.",
    second: "Check the published withdrawal terms and exit path, then confirm the position in the protocol's own interface. Cost: gas only. Time: 10 min.",
  },
};

/** A farm plan's summary: what the position locks, costs and takes, and how honest it is.
 *  `before_start` is the one safety note every plan carries — use a fresh wallet and
 *  keep its seed phrase offline — kept out of the numbered steps so the steps are
 *  the protocol-specific actions only. */
interface FarmSummary {
  capital_usd: number;
  cost_usd: number;
  time: string;
  evidence: string;
  risks: string;
  why_farm: string;
  before_start: string;
}

/** The evidence label every plan carries: the snapshot has no field for a points program,
 *  so no plan may claim one exists. */
const FARM_EVIDENCE = 'no confirmed points program; speculative position';
/** The risks line every plan carries. */
const FARM_RISKS = 'Contract risk; funds can lock up; a token may never launch.';

/**
 * A protocol's farm plan: four protocol-specific steps and a summary, plus the one
 * safety note every plan carries ("Before you start"). The plan is derived from the
 * protocol's own record (category, chains, TVL, age), never from a hand-written list of
 * names: the two actions follow the category, the deposit follows the TVL tier, the
 * holding window follows the age, and the cost follows the chain's gas price.
 */
function farmPlan(p: SnapshotProtocol, age: number | null, confidence: Confidence, peerCount: number): { steps: FarmStep[]; summary: FarmSummary } {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  // {where} and {whereOn} are the protocol's name with its chain, without repeating the
  // chain when the name already contains it ("Bittensor dTAO" on "Bittensor").
  const nameHasChain = p.chains.length > 0 && p.name.toLowerCase().includes(chain.toLowerCase());
  const where = p.chains.length === 0 || nameHasChain ? p.name : `${p.name} ${chain}`;
  const whereOn = p.chains.length === 0 || nameHasChain ? p.name : `${p.name} on ${chain}`;
  const article = /^[aeiou]/i.test(p.name.trim()) ? 'an' : 'a';
  const values = { name: p.name, chain, asset: assetFor(p), capital: String(capital), holdDays: String(hold), where, whereOn, article, borrowAsset: borrowAssetFor(p) };
  const template = FARM_TEMPLATES[p.category ?? ''] ?? FARM_TEMPLATES.__generic!;
  const steps: FarmStep[] = [
    { text: fill(template.main, values), cost: '', time: '', complete: true },
    { text: fill(template.second, values), cost: '', time: '', complete: true },
    { text: fill('Hold the position for at least {holdDays} days so the position is a real, lasting one rather than a same-day entry and exit.', values), cost: `the $${capital} stays in the position`, time: `${hold} days` },
    { text: "Check the position in the protocol's own interface, confirm the balances and the exit path, and write the wallet, the dates and every transaction in a farm log. Do not add funds on the promise of a reward: there is no confirmed program.", cost: '$0', time: '15 minutes' },
  ];
  const whyFarm =
    confidence === 'High'
      ? `Worth farming: the value rests on ${peerCount} peers in its own category — the strongest evidence on this board.`
      : confidence === 'Medium'
        ? `Worth farming with care: the value rests on ${peerCount} peers from its parent group, not its own category.`
        : 'A speculative position: the value rests on the global median, not on peers from its own category — the weakest evidence on this board.';
  const summary: FarmSummary = {
    capital_usd: capital,
    cost_usd: gasFor(p) * 3 + 1,
    time: `${hold} days + about 1 hour`,
    evidence: FARM_EVIDENCE,
    risks: FARM_RISKS,
    why_farm: whyFarm,
    before_start: stepText({ text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.', cost: 'under $3 of gas for the first transaction', time: '5 minutes' }),
  };
  return { steps, summary };
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
function buildBoard(snapshot: Snapshot, peers: PeersFile): { board: BoardRow[]; excluded: ExcludedRow[]; flagged: FlaggedRow[]; globalMedian: number } {
  const byCategory = new Map<string, number[]>();
  const byGroup = new Map<string, number[]>();
  for (const peer of peers.peers) {
    if (peer.category !== null) {
      const list = byCategory.get(peer.category) ?? [];
      list.push(peer.ratio);
      byCategory.set(peer.category, list);
    }
    const group = groupOf(peer.category);
    if (group !== null) {
      const list = byGroup.get(group) ?? [];
      list.push(peer.ratio);
      byGroup.set(group, list);
    }
  }
  const allRatios = peers.peers.map((p) => p.ratio);
  const globalMedian = median(allRatios);
  const tokenedStems = new Set(
    snapshot.protocols
      .filter((p) => !isPreToken(p))
      .map((p) => nameStem(p.name))
      .filter((s) => s.length > 0),
  );

  const excluded: ExcludedRow[] = [];
  const chosen: SnapshotProtocol[] = [];
  // How many rows each rule flags, for the build log: the category rule, the name rule,
  // and the confirmed-token rule are counted separately.
  const ruleCounts = { category: 0, name: 0, token: 0, unlikely: 0 };
  for (const p of snapshot.protocols) {
    if (!isPreToken(p)) continue;
    const reason = exclusionReason(p);
    if (reason !== null) {
      excluded.push({ slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, reason });
      if (reason.startsWith('category')) ruleCounts.category++;
      else ruleCounts.name++;
      continue;
    }
    // A name whose token is confirmed to already trade leaves the board for the
    // ranked-out area — unless it is on the watchlist, which is never excluded.
    // A likely token stays ranked and is flagged below. The verdict and the branch
    // it took are logged per row, so the rule is auditable.
    const verdict = tokenVerdict(p, peers);
    if (verdict !== null) {
      const branch =
        verdict.status === 'confirmed' && !snapshot.watchlist.includes(p.slug)
          ? 'moved to already-has-a-token'
          : snapshot.watchlist.includes(p.slug)
            ? 'kept on the board: watchlist'
            : 'kept on the board: likely only';
      console.log(`token radar: token rule — ${p.slug}: ${verdict.ticker} -> ${verdict.status} (${verdict.reason}); ${branch}`);
    }
    if (verdict !== null && verdict.status === 'confirmed' && !snapshot.watchlist.includes(p.slug)) {
      excluded.push({ slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, reason: verdict.reason });
      ruleCounts.token++;
      continue;
    }
    chosen.push(p);
  }

  const scored = chosen.map((p) => {
    const { multiple, source, peerCount, q1, q3 } = multipleFor(p.category, byCategory, byGroup, globalMedian, allRatios);
    const { implied: rawImplied, growthPct, growthMult, maturityMult, age } = impliedValue(p, snapshot.as_of, multiple);
    // The value cap binds first, on the pre-discount value: a protocol cannot be worth
    // more than half its own TVL, whatever its peers say. The cap is applied before any
    // discount, and it lowers confidence one tier.
    const valueCapped = rawImplied > VALUE_CAP * p.tvl_usd;
    const cappedBase = Math.min(rawImplied, VALUE_CAP * p.tvl_usd);
    let confidence = confidenceFor(source);
    // A category multiple from fewer than 5 peers is thin evidence: one tier down.
    if (source === 'category' && peerCount < FULL_CONFIDENCE_MIN_PEERS) confidence = downgrade(confidence);
    if (valueCapped) confidence = downgrade(confidence);
    const confidenceDiscount = CONFIDENCE_DISCOUNT[confidence];
    // A confirmed-tokened watchlist row is flagged, never excluded: its name says the
    // token already trades, so it is unlikely to launch one — and the reason says it
    // is kept only because the watchlist keeps it ranked. A likely token is flagged
    // the same way, with the reason saying the token is unconfirmed.
    const verdict = tokenVerdict(p, peers);
    const unlikely =
      verdict === null
        ? feasibilityReason(p, tokenedStems)
        : verdict.status === 'confirmed'
          ? `${verdict.reason}; kept ranked because it is on the watchlist`
          : verdict.reason;
    if (unlikely !== null) ruleCounts.unlikely++;
    const feasibilityDiscount = unlikely === null ? 1 : FEASIBILITY_DISCOUNT;
    const curatorDiscount = p.category === CURATOR_CATEGORY ? CURATOR_DISCOUNT : 1;
    const implied = Math.max(1, Math.round(cappedBase * confidenceDiscount * feasibilityDiscount * curatorDiscount));
    // The peer quartile range, discounted the same way as the value, for the detail view.
    const rangeLow = Math.max(1, Math.round(Math.min(p.tvl_usd * q1 * growthMult * maturityMult, VALUE_CAP * p.tvl_usd) * confidenceDiscount * feasibilityDiscount * curatorDiscount));
    const rangeHigh = Math.max(1, Math.round(Math.min(p.tvl_usd * q3 * growthMult * maturityMult, VALUE_CAP * p.tvl_usd) * confidenceDiscount * feasibilityDiscount * curatorDiscount));
    return { p, implied, growthPct, growthMult, maturityMult, age, multiple, source, peerCount, q1, q3, confidence, confidenceDiscount, feasibilityDiscount, curatorDiscount, valueCapped, rangeLow, rangeHigh, unlikely };
  });
  console.log(
    `token radar: rules flagged — category ${ruleCounts.category} rows, name ${ruleCounts.name} rows, ` +
    `confirmed token ${ruleCounts.token} rows moved to already-has-a-token, unlikely ${ruleCounts.unlikely} rows`,
  );
  // Watchlist integrity: every watchlist slug must still be ranked. The token rule
  // never moves a watchlist slug out, and the exclusion rule is checked here too —
  // the gate below refuses a board that misses one, so this line is the audit trail.
  const rankedWatchlist = scored.filter((s) => snapshot.watchlist.includes(s.p.slug)).length;
  const movedWatchlist = snapshot.watchlist.filter((s) => !scored.some((x) => x.p.slug === s));
  console.log(`token radar: watchlist ranked = ${rankedWatchlist}/${snapshot.watchlist.length}; watchlist moved out: ${movedWatchlist.length === 0 ? 'none' : movedWatchlist.join(', ')}`);
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  const board: BoardRow[] = scored.map((s, i) => {
    const plan = farmPlan(s.p, s.age, s.confidence, s.peerCount);
    return {
      rank: i + 1,
      slug: s.p.slug,
      name: s.p.name,
      category: s.p.category,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      mcap_usd: s.p.mcap_usd,
      listed_at: s.p.listed_at,
      gecko_id: s.p.gecko_id,
      symbol: s.p.symbol,
      token_status: 'pre-token',
      age_days: s.age,
      implied_value_usd: s.implied,
      model: {
        multiple: round4(s.multiple),
        multiple_source: s.source,
        peer_count: s.peerCount,
        peer_q1: round4(s.q1),
        peer_q3: round4(s.q3),
        growth_pct: round4(s.growthPct),
        growth_multiplier: round4(s.growthMult),
        maturity_multiplier: round4(s.maturityMult),
        age_days: s.age,
        confidence: s.confidence,
        confidence_discount: s.confidenceDiscount,
        feasibility_discount: s.feasibilityDiscount,
        curator_discount: s.curatorDiscount,
        value_cap: s.valueCapped ? VALUE_CAP : null,
        range_low_usd: s.rangeLow,
        range_high_usd: s.rangeHigh,
      },
      confidence: s.confidence,
      confidence_rank: CONFIDENCE_RANK[s.confidence],
      unlikely_reason: s.unlikely,
      value_capped: s.valueCapped,
      why: whySentence(i + 1, s.p, s.multiple, s.source, s.peerCount, s.confidence, s.confidenceDiscount, s.unlikely, s.valueCapped, s.curatorDiscount),
      farm_steps: plan.steps.map(stepText),
      farm: plan.summary,
    };
  });
  excluded.sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  const flagged: FlaggedRow[] = board
    .filter((r) => r.unlikely_reason !== null)
    .map((r) => ({
      slug: r.slug,
      name: r.name,
      category: r.category,
      tvl_usd: r.tvl_usd,
      reason: r.unlikely_reason!,
      rank: r.rank,
      implied_value_usd: r.implied_value_usd,
      confidence: r.confidence,
    }));
  return { board, excluded, flagged, globalMedian };
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
function liveRows(snapshot: Snapshot, peersBySlug: Map<string, PeerRecord>): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, 24)
    .map((p) => {
      const peer = peersBySlug.get(p.slug);
      return {
        slug: p.slug,
        name: p.name,
        category: p.category,
        chains: p.chains,
        tvl_usd: p.tvl_usd,
        mcap_usd: p.mcap_usd,
        volume24h: peer?.volume24h ?? null,
        fdv: peer?.fdv ?? null,
        chg7d: peer?.chg7d ?? null,
        chg30d: peer?.chg30d ?? null,
        diverged: peer?.diverged ?? false,
      };
    });
}

/** A board row's compact form for data.js. */
function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    implied_value_usd: row.implied_value_usd,
    multiple: row.model.multiple,
    multiple_source: row.model.multiple_source,
    peer_count: row.model.peer_count,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    age_days: row.age_days,
    confidence: row.confidence,
    confidence_rank: row.confidence_rank,
    confidence_discount: row.model.confidence_discount,
    feasibility_discount: row.model.feasibility_discount,
    curator_discount: row.model.curator_discount,
    value_capped: row.value_capped,
    range_low_usd: row.model.range_low_usd,
    range_high_usd: row.model.range_high_usd,
    unlikely_reason: row.unlikely_reason,
    why: row.why,
    farm_steps: row.farm_steps,
    farm: row.farm,
  };
}

/** Everything the dashboard renders, from the snapshot and the baked peer file. */
function buildRadar(snapshot: Snapshot, peers: PeersFile): { board: BoardRow[]; radar: RadarData } {
  const { board, excluded, flagged, globalMedian } = buildBoard(snapshot, peers);
  const peersBySlug = new Map(peers.peers.map((p) => [p.slug, p]));
  const live = liveRows(snapshot, peersBySlug);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const diverged = peers.peers.filter((p) => p.diverged).length;
  const methodology =
    'Implied value = TVL x peer multiple x growth x maturity, capped at half of TVL, then discounted. ' +
    'Peer multiple = median market-cap/TVL of liquid tokened peers in the same category (3 or more peers), ' +
    'else the parent-group median, else the global median; clamped [0.05, 5.0]. ' +
    'Growth = clamp(1 + 7-day TVL change / 100, 0.75, 1.35). ' +
    'Maturity = 1 + 0.08 x sqrt(age in years), clamped [1.00, 1.40]; no listing date uses the median tokenless age of 1.41 years. ' +
    'Value cap: the pre-discount value never exceeds 0.5 x TVL; when the cap binds it is shown in the detail model section and confidence drops one tier. ' +
    'Confidence follows the multiple: a category multiple is High, a parent-group multiple Medium, a global multiple Low — and a Low row’s implied value is halved (x0.5) to show the weak evidence. ' +
    'A category multiple from fewer than 5 peers is thin evidence, so confidence drops one tier. ' +
    'Risk Curators’ TVL is managed vault deposits, not protocol-owned TVL, so a curator row’s value is halved again (x0.5). ' +
    'A protocol that is itself a chain, or the same product family as a token that already trades, is flagged unlikely to launch a token and its value is halved again (x0.5); flagged rows stay ranked and are listed apart with reasons. ' +
    'A name that carries a token ticker is judged against the peer file: confirmed when the ticker itself is a liquid peer, or when a dollar ticker is backed by the peer file’s own liquid USD-ticker tokens — then it leaves the board for the already-has-a-token area, unless it is on the watchlist, in which case it is flagged and stays ranked. A ticker with no peer behind it is likely, not confirmed: it stays ranked, flagged unlikely to launch, its value halved, with the reason shown in the detail view. ' +
    'Wrapped, staked, bridged and exchange products are never ranked; they are shown apart as tokens that already exist. ' +
    'Farm plans are per-category actions with a deposit scaled by TVL tier, a cost and time estimate, and an honest evidence label: no confirmed points program, a speculative position. ' +
    'CoinGecko (4 Dec 2026) verified peer market caps and 24h volume: a peer counts only with 24h volume above zero, ' +
    'a market cap more than 25% from the snapshot keeps the snapshot value, and a ratio above 20 is trimmed. ' +
    'A protocol records no token means its DefiLlama record carries none, never that it has none.';
  const methodology_short =
    'Implied value = TVL x peer multiple x growth x maturity, capped at 0.5 x TVL; Low-confidence rows are halved, curators and unlikely launches halved again.';
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    methodology,
    methodology_short,
    groups: GROUPS,
    global_median: round4(globalMedian),
    peer_count: peers.peers.length,
    gated_out: peers.gated_out.length,
    diverged,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    excluded_size: excluded.length,
    flagged_size: flagged.length,
    rows: board.map(radarRow),
    live,
    excluded,
    flagged,
  };
  return { board, radar };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const peersFile = join(here, 'data', 'peers.json');
if (!existsSync(peersFile)) {
  process.stderr.write(`token radar: no baked peer file at ${peersFile}\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const peers = parsePeers(readFileSync(peersFile, 'utf8'));
const { board, radar } = buildRadar(snapshot, peers);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

const dashboardFiles = copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} image${shots.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view\n`);
  process.exit(1);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
    process.exit(1);
  }
}

// The dossier is written last: the scorer rebuilds it from this /output and compares bytes.
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } }));

process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored (${radar.early_size} early, ${radar.live_size} live set aside, ${radar.excluded_size} excluded)\n` +
    `token radar: ${peers.peers.length} liquid peers, global median ${radar.global_median}, ${radar.gated_out} gated out, ${radar.diverged} diverged\n` +
    `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')} (${dashboardFiles.length} files), ${join(out, 'screenshots')} (${shots.length} images) and ${join(out, 'dossier.json')}\n`,
);


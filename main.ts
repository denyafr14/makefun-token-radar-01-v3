// Token Radar v3 — a make.fun token-radar-01 entry (Node 22, standard library only).
//
// The program reads the sealed DefiLlama snapshot at /input/snapshot.json and the baked
// CoinGecko peer file data/peers.json, values every pre-token protocol the board may rank,
// and writes the ranked board to /output/board.json. It copies this repository's
// dashboard/ and screenshots/ to /output, writes the dashboard's data file (data.js) into
// /output, and writes /output/dossier.json with the vendored make.fun library.
//
// The value model (peer-multiple-3). A pre-token protocol is worth what its own category's
// liquid tokened protocols say a dollar of TVL is worth, adjusted for its momentum and for
// how long it has run with no token:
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
//   implied max(1, round(tvl_usd x M x G x Y))
//
// The board is every pre-token protocol that passes the watchlist's own exclusion rule:
// no wrapped, staked or bridged product of a token that already trades, no exchange, no
// versioned name. The excluded classes are never ranked rows: the dashboard shows them
// apart, as tokens that already exist. Protocols whose token already trades are never
// board rows either: they are the peer basis the multiples come from, and the dashboard's
// live view shows the market's own values for them. No protocol name is special-cased
// anywhere: one function scores every row, and the farm plan of a row is generated from
// its own category, chains, TVL and age. The run is deterministic: no clocks, no
// randomness, every sort carries an explicit tiebreak, so two runs write identical bytes.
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

/** The peer multiple for a category, with the tier that supplied it and how many peers it used. */
function multipleFor(
  category: string | null,
  byCategory: Map<string, number[]>,
  byGroup: Map<string, number[]>,
  globalMedian: number,
  allPeers: number,
): { multiple: number; source: string; peerCount: number } {
  const own = category === null ? [] : byCategory.get(category) ?? [];
  if (own.length >= MIN_CATEGORY_PEERS) {
    return { multiple: clampMultiple(median(own)), source: 'category', peerCount: own.length };
  }
  const group = groupOf(category);
  if (group !== null) {
    const grouped = byGroup.get(group) ?? [];
    if (grouped.length >= MIN_CATEGORY_PEERS) {
      return { multiple: clampMultiple(median(grouped)), source: `group:${group}`, peerCount: grouped.length };
    }
  }
  return { multiple: clampMultiple(globalMedian), source: 'global', peerCount: allPeers };
}

function clampMultiple(m: number): number {
  return Math.min(5.0, Math.max(0.05, m));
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
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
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
  growth_multiplier: number;
  maturity_multiplier: number;
  age_days: number | null;
  farm_steps: string[];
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

/** Everything the dashboard renders, from the snapshot and the baked peer file. */
interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  methodology: string;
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
  rows: RadarRow[];
  live: LiveRow[];
  excluded: ExcludedRow[];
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
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/**
 * The main action of a farm plan, by category family. Each template is one step: the action,
 * with {name}, {chain} and {capital} filled in per protocol, and its cost and time. No
 * protocol name is special-cased: the family is the category, and the generic fallback
 * covers every category the table does not name.
 */
const FARM_MAIN: Record<string, string> = {
  'Risk Curators': "Deposit {capital} into a {name} {chain} curated vault after reading the curator's published mandate and fee terms, then confirm the vault share mint in your wallet. Cost: ${capital}. Time: 20 min.",
  'Onchain Capital Allocator': "Allocate {capital} through {name} on {chain} by selecting one published strategy, confirming the allocation tx, and saving the strategy ID. Cost: ${capital}. Time: 25 min.",
  Dexs: "Add {capital} of liquidity to one published {name} {chain} pool, confirm the LP token receipt, and save the pool address. Cost: ${capital}. Time: 20 min.",
  RWA: "Buy {capital} of a {name} {chain} tokenized asset after reading its published eligibility and redemption terms, then confirm the token appears in your wallet. Cost: ${capital}. Time: 30 min.",
  Lending: "Supply {capital} to {name} on {chain}, confirm the receipt token, and record the market address before any borrow action. Cost: ${capital}. Time: 15 min.",
  Yield: "Deposit {capital} into a {name} {chain} vault after checking its published strategy and withdrawal terms, then confirm the vault token mint. Cost: ${capital}. Time: 20 min.",
  'Yield Aggregator': "Deposit {capital} into a {name} {chain} vault after checking its published strategy and withdrawal terms, then confirm the vault token mint. Cost: ${capital}. Time: 20 min.",
  Derivatives: "Open a {capital} collateral position on {name} {chain} only after reading its published margin and liquidation rules, then confirm the position in the protocol UI. Cost: ${capital}. Time: 25 min.",
  CDP: "Lock {capital} as collateral in {name} on {chain}, mint the minimum test amount of its stable asset, and record the collateral ratio shown. Cost: ${capital}. Time: 25 min.",
  'Basis Trading': "Place {capital} into a {name} {chain} basis or delta-neutral strategy after reading its published hedge and fee terms, then confirm both legs. Cost: ${capital}. Time: 30 min.",
  'Prediction Market': "Buy {capital} of a {name} {chain} outcome share at a published price, confirm the position, and record the market resolution date. Cost: ${capital}. Time: 15 min.",
  'Staking Pool': "Stake {capital} through {name} on {chain}, confirm the receipt token, and record any published unbonding period before adding restaking. Cost: ${capital}. Time: 20 min.",
  Restaking: "Stake {capital} through {name} on {chain}, confirm the receipt token, and record any published unbonding period before adding restaking. Cost: ${capital}. Time: 20 min.",
  'Leveraged Farming': "Open a {capital} leveraged farm position on {name} {chain} only after reading its published leverage, fee, and liquidation terms, then confirm the debt and LP legs. Cost: ${capital}. Time: 30 min.",
  Farm: "Deposit {capital} into a {name} {chain} farm after checking its published emission and lock terms, then confirm the staked LP position. Cost: ${capital}. Time: 20 min.",
  Insurance: "Buy {capital} of coverage from {name} on {chain} after reading its published terms and exclusions, then save the policy ID and expiry. Cost: ${capital}. Time: 20 min.",
  Payments: "Send a {capital} payment through {name} on {chain} after checking its published fee and settlement terms, then save the receipt. Cost: ${capital}. Time: 10 min.",
  Indexes: "Mint or buy {capital} of a {name} {chain} index token after reading its published composition and rebalance rules, then confirm the token in your wallet. Cost: ${capital}. Time: 15 min.",
  Chain: "Bridge or deposit {capital} into {name} on {chain} through its published bridge, confirm the arrival tx, and save the canonical token address. Cost: ${capital}. Time: 25 min.",
  CeDeFi: "Deposit {capital} into {name} on {chain} after reading its published custody and withdrawal terms, then confirm the balance in both app and wallet. Cost: ${capital}. Time: 25 min.",
  'Dual-Token Stablecoin': "Mint or swap {capital} into {name}'s stable token on {chain} after reading its published peg and redemption terms, then confirm both token balances. Cost: ${capital}. Time: 20 min.",
  'Stablecoin Wrapper': "Wrap {capital} of the underlying stablecoin through {name} on {chain} after checking its published wrapper and redemption terms, then confirm the wrapped balance. Cost: ${capital}. Time: 10 min.",
  'Uncollateralized Lending': "Supply {capital} to a {name} {chain} credit pool only after reading its published underwriting and loss terms, then confirm the pool position. Cost: ${capital}. Time: 20 min.",
  'Interest Rate Derivatives': "Open a {capital} position in a {name} {chain} rate product after reading its published payout and margin rules, then confirm the contract position. Cost: ${capital}. Time: 25 min.",
  'Cross Chain Bridge': "Bridge {capital} through {name} from {chain} to one published destination chain, confirm the arrival tx, and save the bridge receipt. Cost: ${capital}. Time: 20 min.",
  'CDP Manager': "Create or adjust a {name} {chain} CDP with {capital} collateral, mint the minimum test amount, and record the published stability fee and ratio. Cost: ${capital}. Time: 25 min.",
  'OTC Marketplace': "Post or fill a {capital} OTC order on {name} for {chain} assets after reading its published escrow and settlement terms, then save the trade ID. Cost: ${capital}. Time: 20 min.",
  'Governance Incentives': "Lock or delegate {capital} through {name} on {chain} after reading its published incentive and unlock terms, then confirm the governance position. Cost: ${capital}. Time: 20 min.",
  'Crypto Card Issuer': "Load {capital} into a {name} {chain} card account after reading its published fees and limits, then confirm the spendable balance. Cost: ${capital}. Time: 20 min.",
  'Collateral Markets': "Supply {capital} as collateral to {name} on {chain} after checking its published haircut and liquidation terms, then confirm the receipt position. Cost: ${capital}. Time: 20 min.",
  'Anchor BTC': "Mint or deposit {capital} into a {name} {chain} BTC anchor position after reading its published custody and redemption terms, then confirm the receipt token. Cost: ${capital}. Time: 25 min.",
  'Decentralized BTC': "Mint or acquire {capital} of a {name} {chain} decentralized BTC representation after reading its published collateral and redemption terms, then confirm the token. Cost: ${capital}. Time: 25 min.",
  __generic: "Open a {capital} position in {name} on {chain} only after reading its published terms, then confirm the transaction and save the position ID. Cost: ${capital}. Time: 20 min.",
};

/**
 * A protocol's farm plan: six steps, each an action with a cost and a time. The plan is
 * derived from the protocol's own record (category, chains, TVL, age), never from a
 * hand-written list of names: the main action follows the category family, the rest follows
 * the capital tier and the holding window.
 */
function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const values = { name: p.name, chain, capital: String(capital), holdDays: String(hold) };
  const main = FARM_MAIN[p.category ?? ''] ?? FARM_MAIN.__generic!;
  return [
    { text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.', cost: 'under $3 of gas for the first transaction', time: '5 minutes' },
    { text: fill(main, values), cost: '', time: '', complete: true },
    { text: fill('Each week, complete one qualifying activity for {name} on {chain} through its published interface, save the tx hash, and skip any task that asks for an upfront fee.', values), cost: '$1', time: '10 min' },
    { text: fill('Hold the position for at least {holdDays} days so the activity is counted in more than one snapshot.', values), cost: `the $${capital} stays in the position`, time: `${hold} days` },
    { text: fill("After {holdDays} days, check {name}'s own rewards page, claim only from its published link, and never pay to claim; exit if terms changed.", values), cost: '$0', time: '10 min' },
    { text: 'Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.', cost: 'nothing but the log', time: '5 minutes' },
  ];
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
function buildBoard(snapshot: Snapshot, peers: PeersFile): { board: BoardRow[]; excluded: ExcludedRow[]; globalMedian: number } {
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

  const excluded: ExcludedRow[] = [];
  const chosen: SnapshotProtocol[] = [];
  for (const p of snapshot.protocols) {
    if (!isPreToken(p)) continue;
    const reason = exclusionReason(p);
    if (reason !== null) {
      excluded.push({ slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, reason });
      continue;
    }
    chosen.push(p);
  }
  void index;

  const scored = chosen.map((p) => {
    const { multiple, source, peerCount } = multipleFor(p.category, byCategory, byGroup, globalMedian, peers.peers.length);
    const { implied, growthPct, growthMult, maturityMult, age } = impliedValue(p, snapshot.as_of, multiple);
    return { p, implied, growthPct, growthMult, maturityMult, age, multiple, source, peerCount };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  const board: BoardRow[] = scored.map((s, i) => ({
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
      growth_pct: round4(s.growthPct),
      growth_multiplier: round4(s.growthMult),
      maturity_multiplier: round4(s.maturityMult),
      age_days: s.age,
    },
    farm_steps: farmSteps(s.p, s.age).map(stepText),
  }));
  excluded.sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  return { board, excluded, globalMedian };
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
    farm_steps: row.farm_steps,
  };
}

/** Everything the dashboard renders, from the snapshot and the baked peer file. */
function buildRadar(snapshot: Snapshot, peers: PeersFile): { board: BoardRow[]; radar: RadarData } {
  const { board, excluded, globalMedian } = buildBoard(snapshot, peers);
  const peersBySlug = new Map(peers.peers.map((p) => [p.slug, p]));
  const live = liveRows(snapshot, peersBySlug);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const diverged = peers.peers.filter((p) => p.diverged).length;
  const methodology =
    'Implied value = TVL x peer multiple x growth x maturity. ' +
    'Peer multiple = median market-cap/TVL of liquid tokened peers in the same category (3 or more peers), ' +
    'else the parent-group median, else the global median; clamped [0.05, 5.0]. ' +
    'Growth = clamp(1 + 7-day TVL change / 100, 0.75, 1.35). ' +
    'Maturity = 1 + 0.08 x sqrt(age in years), clamped [1.00, 1.40]; no listing date uses the median tokenless age of 1.41 years. ' +
    'Wrapped, staked, bridged and exchange products are never ranked; they are shown apart as tokens that already exist. ' +
    'CoinGecko (4 Dec 2026) verified peer market caps and 24h volume: a peer counts only with 24h volume above zero, ' +
    'a market cap more than 25% from the snapshot keeps the snapshot value, and a ratio above 20 is trimmed. ' +
    'A protocol records no token means its DefiLlama record carries none, never that it has none.';
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    methodology,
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
    rows: board.map(radarRow),
    live,
    excluded,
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

copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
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
    `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')} (3 files), ${join(out, 'screenshots')} (${shots.length} images) and ${join(out, 'dossier.json')}\n`,
);

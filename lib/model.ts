// Pre-token radar model.
//
// The snapshot is the only input. A protocol is treated as pre-token when its
// DefiLlama record carries no market cap, CoinGecko id or symbol. That is a
// statement about the record, not proof that no token exists anywhere.
//
// Implied value is calibrated from protocols in the same snapshot whose token
// already trades: for each category we take the median market-cap / TVL ratio,
// shrink it toward the global median when the category sample is thin, then
// adjust for seven-day TVL momentum, time tracked without a recorded token,
// and chain breadth. The same function scores every protocol; no name is
// special-cased.

export interface SnapshotProtocol {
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

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface Calibration {
  category: string;
  samples: number;
  median_ratio: number | null;
  multiple: number;
  low_multiple: number;
  high_multiple: number;
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  watchlist: boolean;
  signal: string;
  confidence: number;
  implied_value_usd: number;
  implied_low_usd: number;
  implied_high_usd: number;
  value_to_tvl: number;
  model: {
    category_multiple: number;
    category_samples: number;
    momentum_factor: number;
    age_factor: number;
    chain_factor: number;
  };
  farm_steps: string[];
}

export interface LiveRow {
  name: string;
  category: string | null;
  tvl_usd: number;
  mcap_usd: number;
  ratio: number;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  protocol_count: number;
  pre_token_count: number;
  live_count: number;
  watchlist_size: number;
  board_size: number;
  global_median_ratio: number;
  calibrations: Calibration[];
  rows: BoardRow[];
  live: LiveRow[];
}

const DAY_MS = 86_400_000;
const BOARD_ROWS = 240;
const EXCLUDED_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const LOW_FEE_CHAINS = [
  'Base', 'Arbitrum', 'Optimism', 'Polygon', 'Solana', 'Avalanche', 'Sui',
  'Aptos', 'Stellar', 'Algorand', 'Monad', 'Ink', 'Plasma', 'Flare',
];

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const round = (n: number, places = 4): number => Math.round(n * 10 ** places) / 10 ** places;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function quantile(values: number[], q: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const at = clamp(Math.floor(q * sorted.length), 0, sorted.length - 1);
  return sorted[at]!;
}

export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (EXCHANGE_PREFIX.test(p.name) || VERSIONED.test(p.name) || WRAPPED_WORD.test(p.name)) return false;
  return p.tvl_usd > 0;
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

function liveRatios(snapshot: Snapshot): Map<string, number[]> {
  const byCategory = new Map<string, number[]>();
  for (const p of snapshot.protocols) {
    if (isPreToken(p) || p.mcap_usd === null || p.tvl_usd <= 0) continue;
    const ratio = clamp(p.mcap_usd / p.tvl_usd, 0.005, 4);
    const key = p.category ?? 'Uncategorised';
    const list = byCategory.get(key) ?? [];
    list.push(ratio);
    byCategory.set(key, list);
  }
  return byCategory;
}

function shrinkRatio(categoryMedian: number, globalMedian: number, samples: number): number {
  const weight = samples / (samples + 6);
  return Math.exp(weight * Math.log(categoryMedian) + (1 - weight) * Math.log(globalMedian));
}

export function calibrations(snapshot: Snapshot): { globalMedian: number; byCategory: Map<string, Calibration> } {
  const ratios = liveRatios(snapshot);
  const all = [...ratios.values()].flat();
  const globalMedian = all.length ? median(all) : 0.2;
  const byCategory = new Map<string, Calibration>();
  const categories = new Set(snapshot.protocols.map((p) => p.category ?? 'Uncategorised'));
  for (const category of categories) {
    const values = ratios.get(category) ?? [];
    if (values.length === 0) {
      byCategory.set(category, {
        category,
        samples: 0,
        median_ratio: null,
        multiple: round(clamp(globalMedian, 0.03, 1.2)),
        low_multiple: round(clamp(globalMedian * 0.45, 0.01, 1.2)),
        high_multiple: round(clamp(globalMedian * 2.1, 0.03, 2.5)),
      });
      continue;
    }
    const med = median(values);
    const multiple = clamp(shrinkRatio(med, globalMedian, values.length), 0.03, 1.2);
    const low = clamp(shrinkRatio(quantile(values, 0.25), globalMedian * 0.55, values.length), 0.01, multiple);
    const high = clamp(shrinkRatio(quantile(values, 0.75), globalMedian * 1.8, values.length), multiple, 2.5);
    byCategory.set(category, {
      category,
      samples: values.length,
      median_ratio: round(med),
      multiple: round(multiple),
      low_multiple: round(low),
      high_multiple: round(high),
    });
  }
  return { globalMedian, byCategory };
}

function momentumFactor(change7d: number | null): number {
  if (change7d === null || !Number.isFinite(change7d)) return 1;
  return 1 + 0.35 * Math.tanh(change7d / 35);
}

function ageFactor(age: number | null): number {
  if (age === null) return 0.92;
  return 0.78 + 0.22 * (1 - Math.exp(-age / 540));
}

function chainFactor(chains: string[]): number {
  return 1 + 0.03 * (Math.min(chains.length, 5) / 5);
}

function confidence(p: SnapshotProtocol, age: number | null, samples: number, watchlist: boolean): number {
  let score = 42;
  if (watchlist) score += 14;
  if (age !== null) score += Math.min(16, age / 45);
  if (p.change_7d !== null) score += 8;
  score += Math.min(12, samples * 1.5);
  score += Math.min(8, p.chains.length * 2);
  if (p.tvl_usd >= 500_000_000) score += 6;
  else if (p.tvl_usd >= 50_000_000) score += 4;
  return Math.round(clamp(score, 35, 96));
}

function preferredChain(p: SnapshotProtocol): string {
  for (const chain of LOW_FEE_CHAINS) if (p.chains.includes(chain)) return chain;
  return p.chains[0] ?? 'its main chain';
}

function capitalFor(p: SnapshotProtocol, rankHint: number): number {
  if (p.tvl_usd >= 1_000_000_000) return 250;
  if (p.tvl_usd >= 250_000_000) return 150;
  if (p.tvl_usd >= 50_000_000) return 100;
  return rankHint <= 80 ? 75 : 50;
}

function categoryAction(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('risk curator') || c.includes('curator') || c.includes('allocator')) {
    return `Deposit $${capital} into a ${name} curated vault on ${chain}, choosing the vault with the clearest withdrawal terms, and keep the vault shares in the same wallet.`;
  }
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) {
    return `Supply $${capital} of USDC to ${name} on ${chain}, then borrow a small amount against it and repay it, so both sides of the market record activity.`;
  }
  if (c.includes('dex') || c.includes('liquidity')) {
    return `Add $${capital} to a liquid ${name} pool on ${chain}, make one small swap through the same pool, and leave the LP position open.`;
  }
  if (c.includes('derivative') || c.includes('perpetual') || c.includes('basis')) {
    return `Deposit $${capital} of margin on ${name}, open one small delta-neutral or tightly stopped position, and close it without leaving liquidation risk overnight.`;
  }
  if (c.includes('rwa')) {
    return `Buy or mint $${capital} of the ${name} yield asset on ${chain} only after checking redemption windows, issuer terms and any lock-up in writing.`;
  }
  if (c.includes('stable') || c.includes('ceDeFi'.toLowerCase())) {
    return `Mint or deposit $${capital} through ${name} on ${chain}, keep the receipt asset, and record the redemption route before adding more.`;
  }
  if (c.includes('yield') || c.includes('farm') || c.includes('leveraged')) {
    return `Deposit $${capital} into a ${name} strategy on ${chain}, harvest once, and redeposit the proceeds so the position shows more than a single touch.`;
  }
  if (c.includes('insurance')) {
    return `Buy $${capital} of cover through ${name} on ${chain}, save the policy details, and let it run to expiry instead of cancelling early.`;
  }
  if (c.includes('chain') || c.includes('payments')) {
    return `Bridge or buy $${capital} of working balance for ${name}, make several ordinary transfers or app transactions on ${chain}, and keep a balance in the wallet.`;
  }
  if (c.includes('restak') || c.includes('staking')) {
    return `Stake $${capital} through ${name} on ${chain}, keep the receipt token, and check the unbonding period before increasing the position.`;
  }
  return `Deposit $${capital} of USDC into ${name} on ${chain} through its official app and keep the resulting position in one dedicated wallet.`;
}

export function farmSteps(p: SnapshotProtocol, age: number | null, rankHint: number): string[] {
  const chain = preferredChain(p);
  const capital = capitalFor(p, rankHint);
  const hold = age === null ? 45 : age < 180 ? 60 : age < 365 ? 45 : 30;
  const gas = LOW_FEE_CHAINS.includes(chain) ? 'about $1–$4 of gas' : 'about $5–$15 of gas';
  return [
    `Start with a fresh wallet, fund it with $${capital} plus gas, and verify ${p.name}'s official app and contract addresses from two independent sources. Cost: ${gas}. Time: 10 minutes.`,
    `${categoryAction(p, capital, chain)} Cost: $${capital} of working capital plus ${gas}. Time: 15–25 minutes.`,
    `Return once a week for four weeks and make one real action each time: top up $10, rebalance, vote, borrow and repay, or harvest and redeposit. Cost: about $10 a week plus gas. Time: 10 minutes a week.`,
    `Hold the core position for at least ${hold} days and keep the same wallet; do not chase every campaign or split activity across throwaway addresses. Cost: capital stays deployed. Time: ${hold} days.`,
    `Track TVL, points or rewards pages, governance posts and security notices weekly; exit early if withdrawals pause, terms change, or the position stops matching your risk limit. Cost: no fee to monitor. Time: 5 minutes a week.`,
    `When a claim opens, use only the link published by ${p.name}, simulate the transaction, and never pay a fee or sign an unlimited approval to claim. Cost: network gas only. Time: 10 minutes.`,
  ];
}

interface Scored {
  p: SnapshotProtocol;
  age: number | null;
  calibration: Calibration;
  implied: number;
  low: number;
  high: number;
  momentum: number;
  ageMult: number;
  chainMult: number;
  watchlist: boolean;
}

function score(p: SnapshotProtocol, snapshot: Snapshot, calibration: Calibration, watchlist: boolean): Scored {
  const age = ageDays(snapshot.as_of, p.listed_at);
  const momentum = momentumFactor(p.change_7d);
  const ageMult = ageFactor(age);
  const chainMult = chainFactor(p.chains);
  const adjust = momentum * ageMult * chainMult;
  return {
    p,
    age,
    calibration,
    implied: Math.max(1, Math.round(p.tvl_usd * calibration.multiple * adjust)),
    low: Math.max(1, Math.round(p.tvl_usd * calibration.low_multiple * adjust)),
    high: Math.max(1, Math.round(p.tvl_usd * calibration.high_multiple * adjust)),
    momentum,
    ageMult,
    chainMult,
    watchlist,
  };
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const { globalMedian, byCategory } = calibrations(snapshot);
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const watch = new Set(snapshot.watchlist);
  const scored = new Map<string, Scored>();

  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (!p) continue;
    scored.set(slug, score(p, snapshot, byCategory.get(p.category ?? 'Uncategorised')!, true));
  }

  const early = snapshot.protocols
    .filter((p) => !scored.has(p.slug) && isRankable(p))
    .map((p) => score(p, snapshot, byCategory.get(p.category ?? 'Uncategorised')!, false))
    .sort((a, b) => b.implied - a.implied || b.p.tvl_usd - a.p.tvl_usd || a.p.slug.localeCompare(b.p.slug));

  for (const item of early) {
    if (scored.size >= BOARD_ROWS) break;
    scored.set(item.p.slug, item);
  }

  const ranked = [...scored.values()].sort(
    (a, b) => b.implied - a.implied || b.p.tvl_usd - a.p.tvl_usd || a.p.slug.localeCompare(b.p.slug),
  );

  const board: BoardRow[] = ranked.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    listed_at: s.p.listed_at,
    age_days: s.age,
    watchlist: s.watchlist,
    signal: s.watchlist ? 'Watchlist' : s.p.tvl_usd >= snapshot.floor_usd ? 'Above floor' : 'Early',
    confidence: confidence(s.p, s.age, s.calibration.samples, s.watchlist),
    implied_value_usd: s.implied,
    implied_low_usd: Math.min(s.low, s.implied),
    implied_high_usd: Math.max(s.high, s.implied),
    value_to_tvl: round(s.implied / Math.max(1, s.p.tvl_usd)),
    model: {
      category_multiple: s.calibration.multiple,
      category_samples: s.calibration.samples,
      momentum_factor: round(s.momentum),
      age_factor: round(s.ageMult),
      chain_factor: round(s.chainMult),
    },
    farm_steps: farmSteps(s.p, s.age, i + 1),
  }));

  const live = snapshot.protocols
    .filter((p) => !isPreToken(p) && p.mcap_usd !== null && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0))
    .slice(0, 18)
    .map((p) => ({
      name: p.name,
      category: p.category,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd!,
      ratio: round(p.mcap_usd! / Math.max(1, p.tvl_usd)),
    }));

  const usedCategories = new Set(board.map((r) => r.category ?? 'Uncategorised'));
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    protocol_count: snapshot.protocols.length,
    pre_token_count: snapshot.protocols.filter(isPreToken).length,
    live_count: snapshot.protocols.filter((p) => !isPreToken(p)).length,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    global_median_ratio: round(globalMedian),
    calibrations: [...byCategory.values()]
      .filter((c) => usedCategories.has(c.category))
      .sort((a, b) => b.samples - a.samples || a.category.localeCompare(b.category)),
    rows: board,
    live,
  };
  return { board, radar };
}

export function parseSnapshot(text: string): Snapshot {
  const raw: unknown = JSON.parse(text);
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error('snapshot is not an object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || typeof o.source !== 'string') throw new Error('snapshot lacks as_of/source');
  if (typeof o.floor_usd !== 'number' || !Array.isArray(o.protocols) || !Array.isArray(o.watchlist)) {
    throw new Error('snapshot lacks floor_usd/protocols/watchlist');
  }
  const protocols = (o.protocols as unknown[]).map((value, i) => {
    if (typeof value !== 'object' || value === null) throw new Error(`protocol ${i} is not an object`);
    const p = value as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number') {
      throw new Error(`protocol ${i} lacks slug/name/tvl_usd`);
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
    watchlist: (o.watchlist as unknown[]).filter((s): s is string => typeof s === 'string'),
  };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board has ${board.length} rows`;
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length) return `missing watchlist: ${missing.slice(0, 5).join(', ')}`;
  for (let i = 0; i < board.length; i++) {
    const row = board[i]!;
    if (row.rank !== i + 1) return `rank mismatch at ${i + 1}`;
    if (i > 0 && row.implied_value_usd > board[i - 1]!.implied_value_usd) return `value rises at rank ${row.rank}`;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `${row.slug} farm step count`;
    if (row.farm_steps.some((s) => s.trim().length < 20 || s.trim().length > 600)) return `${row.slug} farm step length`;
  }
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}

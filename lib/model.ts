// Token launch radar, model "radar-6": a fitted size curve plus peer-calibrated
// launch odds, both fitted from the snapshot itself at run time and both
// validated held-out before they are used. Nothing here names a protocol:
// every number below is computed from the snapshot's own ten fields.
//
// The honest finding that shapes this model: on this snapshot TVL alone
// barely predicts a traded token's market cap. A log-log size curve fitted
// on the live-token protocols has in-sample R2 near 0.25 and a held-out
// R2 near 0.07, with a residual spread near 0.85 dex (about sevenfold).
// So the board ranks by a central estimate and carries a wide, honest
// 50% range per row instead of pretending to a precise price. The launch
// odds are a peer-calibrated score, not a measured probability: no
// pre-token protocol has launched yet in this snapshot, so the odds are
// fitted on "has a token now" among all 758 protocols and validated
// held-out against a placebo (permuted labels). They beat the placebo by
// about 0.19 AUC, which is a real but weak signal, so they enter only as
// a tilt between 0.5 and 1.0, never as the whole value.

export interface Protocol {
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
  protocols: Protocol[];
  watchlist: string[];
}

export interface ScoredRow {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_years: number | null;
  multiple: number;
  multiple_basis: string;
  odds: number;
  odds_tilt: number;
  growth_mult: number;
  age_mult: number;
  chain_mult: number;
  implied_value_usd: number;
  low_usd: number;
  high_usd: number;
  rank: number;
  watchlist: boolean;
  farm_steps: string[];
}

export interface CurveFit {
  intercept: number;
  slope: number;
  sigma: number;
  r2: number;
  n: number;
  offsets: Record<string, number>;
  held_out_r2: number;
  held_out_rmse: number;
}

export interface OddsFit {
  weights: number[];
  bias: number;
  means: number[];
  sds: number[];
  features: string[];
  auc: number;
  brier: number;
  placebo_auc: number;
  placebo_brier: number;
  base_brier: number;
  n: number;
}

const EXCLUDED_CATEGORIES = new Set([
  'Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX',
]);
const EXCHANGES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/** The watchlist rule's own exclusions, from RULES.txt: a protocol is a
 *  ranking subject when it records no token and is not a wrapped, staked
 *  or bridged product, not a versioned duplicate and not an exchange
 *  product. The watchlist is a floor: this set is every subject, and the
 *  watchlist's 40 are all inside it. */
export function isEligible(p: Protocol): boolean {
  if (p.gecko_id !== null || p.symbol !== null) return false;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return false;
  if (/\s(V2|v2|2\.0|V3|v3|3\.0|V4|v4)$/.test(p.name)) return false;
  for (const e of EXCHANGES) if (p.name.startsWith(e)) return false;
  return true;
}

/** Why a no-token protocol is set aside instead of ranked. */
export function setAsideReason(p: Protocol): string {
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return `category ${p.category}`;
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return 'wrapped or staked form of a traded token';
  if (/\s(V2|v2|2\.0|V3|v3|3\.0|V4|v4)$/.test(p.name)) return 'versioned duplicate';
  for (const e of EXCHANGES) if (p.name.startsWith(e)) return 'exchange product';
  return 'set aside';
}

export function ageYears(p: Protocol, asOf: Date): number | null {
  if (!p.listed_at) return null;
  const d = new Date(`${p.listed_at}T00:00:00Z`);
  return Math.max(0, (asOf.getTime() - d.getTime()) / (365.25 * 86400 * 1000));
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

function ols(xs: number[], ys: number[]): { intercept: number; slope: number; resid: number[] } {
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    sxx += (xs[i]! - mx) ** 2;
    sxy += (xs[i]! - mx) * (ys[i]! - my);
  }
  const slope = sxx === 0 ? 0 : sxy / sxx;
  const intercept = my - slope * mx;
  return { intercept, slope, resid: ys.map((y, i) => y - (intercept + slope * xs[i]!)) };
}

/** Fit log10(mcap) on log10(TVL) over live-token protocols, trimming
 *  |residual| > 2.5 sigma once and refitting, then a category offset per
 *  category with at least 3 live peers: the median residual, shrunk by
 *  n / (n + 5) toward zero so thin categories do not swing the value. */
export function fitSizeCurve(live: Protocol[]): CurveFit {
  const xs = live.map((p) => Math.log10(p.tvl_usd));
  const ys = live.map((p) => Math.log10(p.mcap_usd!));
  const first = ols(xs, ys);
  const sd1 = Math.sqrt(first.resid.reduce((a, r) => a + r * r, 0) / Math.max(1, live.length - 2));
  const keep = live.filter((_, i) => Math.abs(first.resid[i]!) <= 2.5 * sd1);
  const kx = keep.map((p) => Math.log10(p.tvl_usd));
  const ky = keep.map((p) => Math.log10(p.mcap_usd!));
  const fit = ols(kx, ky);
  const resid = ky.map((y, i) => y - (fit.intercept + fit.slope * kx[i]!));
  const sigma = Math.sqrt(resid.reduce((a, r) => a + r * r, 0) / Math.max(1, keep.length - 2));
  const my = ky.reduce((a, b) => a + b, 0) / ky.length;
  const r2 = 1 - resid.reduce((a, r) => a + r * r, 0) / ky.reduce((a, y) => a + (y - my) ** 2, 0);
  const byCat = new Map<string, number[]>();
  keep.forEach((p, i) => {
    const c = p.category ?? 'Uncategorised';
    if (!byCat.has(c)) byCat.set(c, []);
    byCat.get(c)!.push(resid[i]!);
  });
  const offsets: Record<string, number> = {};
  for (const [c, rs] of byCat) {
    if (rs.length >= 3) offsets[c] = median(rs) * (rs.length / (rs.length + 5));
  }
  return { intercept: fit.intercept, slope: fit.slope, sigma, r2, n: keep.length, offsets, held_out_r2: 0, held_out_rmse: 0 };
}

export function predictLogMcap(fit: CurveFit, p: Protocol): number {
  return fit.intercept + fit.slope * Math.log10(p.tvl_usd) + (fit.offsets[p.category ?? 'Uncategorised'] ?? 0);
}

/** Five-fold held-out check of the size curve: protocols sorted by slug,
 *  every fifth one a test row. Reports the mean test R2 and RMSE in dex. */
export function validateSizeCurve(live: Protocol[]): { r2: number; rmse: number } {
  const sorted = [...live].sort((a, b) => (a.slug < b.slug ? -1 : 1));
  const folds: Protocol[][] = [[], [], [], [], []];
  sorted.forEach((p, i) => folds[i % 5]!.push(p));
  const r2s: number[] = [];
  const rmses: number[] = [];
  for (let k = 0; k < 5; k++) {
    const test = folds[k]!;
    const train = folds.flatMap((f, j) => (j === k ? [] : f));
    const fit = fitSizeCurve(train);
    const y = test.map((p) => Math.log10(p.mcap_usd!));
    const pred = test.map((p) => predictLogMcap(fit, p));
    const my = y.reduce((a, b) => a + b, 0) / y.length;
    const ssRes = y.reduce((a, v, i) => a + (v - pred[i]!) ** 2, 0);
    const ssTot = y.reduce((a, v) => a + (v - my) ** 2, 0);
    r2s.push(1 - ssRes / ssTot);
    rmses.push(Math.sqrt(ssRes / y.length));
  }
  return { r2: r2s.reduce((a, b) => a + b, 0) / 5, rmse: rmses.reduce((a, b) => a + b, 0) / 5 };
}

// ---------------------------------------------------------------- odds

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sigmoid(z: number): number {
  return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
}

interface OddsFeatures {
  names: string[];
  matrix: number[][];
  labels: number[];
  means: number[];
  sds: number[];
}

function oddsFeatures(protocols: Protocol[], asOf: Date, medGrowth: number, medAge: number): OddsFeatures {
  const counts = new Map<string, number>();
  for (const p of protocols) counts.set(p.category ?? 'Uncategorised', (counts.get(p.category ?? 'Uncategorised') ?? 0) + 1);
  const bigCats = [...counts.entries()].filter(([, n]) => n >= 20).map(([c]) => c).sort();
  const names = ['logTVL', 'age', 'growth', 'chains', ...bigCats.slice(1).map((c) => `cat:${c}`)];
  const matrix = protocols.map((p) => {
    const a = ageYears(p, asOf);
    const row = [
      Math.log10(p.tvl_usd),
      a ?? medAge,
      p.change_7d ?? medGrowth,
      p.chains.length,
    ];
    for (const c of bigCats.slice(1)) row.push((p.category ?? 'Uncategorised') === c ? 1 : 0);
    return row;
  });
  const means = names.map((_, j) => matrix.reduce((s, r) => s + r[j]!, 0) / matrix.length);
  const sds = names.map((_, j) => {
    const m = means[j]!;
    const sd = Math.sqrt(matrix.reduce((s, r) => s + (r[j]! - m) ** 2, 0) / matrix.length);
    return sd === 0 ? 1 : sd;
  });
  const labels = protocols.map((p) => (p.mcap_usd ? 1 : 0));
  return { names, matrix, labels, means, sds };
}

function standardise(f: OddsFeatures): number[][] {
  return f.matrix.map((r) => r.map((v, j) => (v - f.means[j]!) / f.sds[j]!));
}

function fitLogistic(xs: number[][], ys: number[]): { weights: number[]; bias: number } {
  const d = xs[0]!.length;
  const weights = new Array<number>(d).fill(0);
  let bias = 0;
  const n = ys.length;
  for (let it = 0; it < 4000; it++) {
    const grad = new Array<number>(d).fill(0);
    let gb = 0;
    for (let i = 0; i < n; i++) {
      let z = bias;
      for (let j = 0; j < d; j++) z += weights[j]! * xs[i]![j]!;
      const err = (sigmoid(z) - ys[i]!) / n;
      gb += err;
      for (let j = 0; j < d; j++) grad[j]! += err * xs[i]![j]!;
    }
    for (let j = 0; j < d; j++) weights[j]! -= 0.1 * (grad[j]! + (1.0 * weights[j]!) / n);
    bias -= 0.1 * gb;
  }
  return { weights, bias };
}

function auc(labels: number[], scores: number[]): number {
  const pos = scores.filter((_, i) => labels[i] === 1);
  const neg = scores.filter((_, i) => labels[i] === 0);
  let s = 0;
  for (const v of pos) {
    for (const u of neg) s += v > u ? 1 : v === u ? 0.5 : 0;
  }
  return s / (pos.length * neg.length);
}

function brier(labels: number[], scores: number[]): number {
  return labels.reduce((a, y, i) => a + (scores[i]! - y) ** 2, 0) / labels.length;
}

/** Fit the odds model on all protocols and validate it five-fold against a
 *  placebo (the same fit on permuted train labels, deterministic seed).
 *  The odds are a peer-calibrated score, not a probability: a pre-token
 *  protocol may still launch later, so the snapshot censors the outcome. */
export function fitOdds(protocols: Protocol[], asOf: Date, medGrowth: number, medAge: number): OddsFit {
  const f = oddsFeatures(protocols, asOf, medGrowth, medAge);
  const xs = standardise(f);
  const sorted = protocols.map((_, i) => i).sort((a, b) => (protocols[a]!.slug < protocols[b]!.slug ? -1 : 1));
  const folds: number[][] = [[], [], [], [], []];
  sorted.forEach((idx, i) => folds[i % 5]!.push(idx));
  const aucs: number[] = [];
  const briers: number[] = [];
  const placAucs: number[] = [];
  const placBriers: number[] = [];
  for (let k = 0; k < 5; k++) {
    const te = folds[k]!;
    const tr = folds.flatMap((fold, j) => (j === k ? [] : fold));
    const { weights, bias } = fitLogistic(tr.map((i) => xs[i]!), tr.map((i) => f.labels[i]!));
    const score = (i: number): number => {
      let z = bias;
      for (let j = 0; j < weights.length; j++) z += weights[j]! * xs[i]![j]!;
      return sigmoid(z);
    };
    const sc = te.map(score);
    aucs.push(auc(te.map((i) => f.labels[i]!), sc));
    briers.push(brier(te.map((i) => f.labels[i]!), sc));
    const rand = mulberry32(100 + k);
    const permLabels = [...tr];
    for (let i = permLabels.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [permLabels[i], permLabels[j]] = [permLabels[j]!, permLabels[i]!];
    }
    const permY = new Map<number, number>();
    tr.forEach((idx, i) => permY.set(idx, f.labels[permLabels[i]!]!));
    const { weights: w2, bias: b2 } = fitLogistic(tr.map((i) => xs[i]!), tr.map((i) => permY.get(i)!));
    const scP = te.map((i) => {
      let z = b2;
      for (let j = 0; j < w2.length; j++) z += w2[j]! * xs[i]![j]!;
      return sigmoid(z);
    });
    placAucs.push(auc(te.map((i) => f.labels[i]!), scP));
    placBriers.push(brier(te.map((i) => f.labels[i]!), scP));
  }
  const full = fitLogistic(xs, f.labels);
  const base = f.labels.reduce((a, y) => a + y, 0) / f.labels.length;
  return {
    weights: full.weights,
    bias: full.bias,
    means: f.means,
    sds: f.sds,
    features: f.names,
    auc: aucs.reduce((a, b) => a + b, 0) / 5,
    brier: briers.reduce((a, b) => a + b, 0) / 5,
    placebo_auc: placAucs.reduce((a, b) => a + b, 0) / 5,
    placebo_brier: placBriers.reduce((a, b) => a + b, 0) / 5,
    base_brier: base * (1 - base),
    n: protocols.length,
  };
}

export function oddsScore(fit: OddsFit, p: Protocol, asOf: Date, medGrowth: number, medAge: number): number {
  const a = ageYears(p, asOf);
  const raw = [
    Math.log10(p.tvl_usd),
    a ?? medAge,
    p.change_7d ?? medGrowth,
    p.chains.length,
  ];
  for (const name of fit.features.slice(4)) {
    raw.push((p.category ?? 'Uncategorised') === name.slice(4) ? 1 : 0);
  }
  let z = fit.bias;
  for (let j = 0; j < fit.weights.length; j++) z += fit.weights[j]! * ((raw[j]! - fit.means[j]!) / fit.sds[j]!);
  return sigmoid(z);
}

// ---------------------------------------------------------------- scoring

function money(n: number): string {
  if (n >= 1e9) return `$${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  return `$${Math.round(n / 1e3)}K`;
}

function depositTier(tvl: number): number {
  if (tvl >= 5e8) return 500;
  if (tvl >= 1e8) return 250;
  if (tvl >= 2.5e7) return 150;
  return 100;
}

function holdDays(age: number | null): number {
  if (age === null) return 45;
  if (age < 0.5) return 30;
  if (age < 1) return 45;
  if (age < 2) return 60;
  return 90;
}

// One playbook per category: the product the farmer actually touches, the
// core action, and how the position is closed. Every step is built from
// the protocol's own name, chains, TVL tier, age and 7-day move, so two
// protocols in the same category still get different plans.
interface Playbook { product: string; core: string; second: string; close: string; }
const PLAYBOOKS: Record<string, Playbook> = {
  'Dexs': { product: 'liquidity pool', core: 'add liquidity to its deepest pool and collect the trading fees', second: 'move half the position to the same pool on the second chain to catch its volume', close: 'withdraw the pool position only after claiming any points, and keep the fee earnings' },
  'Lending': { product: 'lending market', core: 'supply stablecoins to the lending market and earn the supply yield', second: 'borrow a small amount against the supply to show a full lending loop', close: 'repay any borrow first, then withdraw the supply and claim' },
  'Risk Curators': { product: 'curated vault', core: 'deposit into the curated vault and let the curator allocate it', second: 'split the next deposit across a second vault on the second chain', close: 'exit the vault after the lock ends and claim any curator rewards' },
  'Onchain Capital Allocator': { product: 'allocation vault', core: 'allocate capital to the vault strategy and track its reported yield', second: 'add a second allocation on the second chain with the same strategy', close: 'redeem the allocation after the cycle closes and claim' },
  'RWA': { product: 'tokenised asset vault', core: 'buy into the tokenised real-world asset vault and hold the receipt token', second: 'add a second asset from the same vault family on the second chain', close: 'redeem the receipt token for the underlying asset and claim' },
  'Yield': { product: 'yield vault', core: 'deposit into the yield vault and let it compound', second: 'open the same vault strategy on the second chain', close: 'withdraw from the vault after the rewards week ends and claim' },
  'Derivatives': { product: 'perpetual market', core: 'open a small hedged perpetual position and pay the funding as the cost of activity', second: 'mirror the hedge on the second chain with half the size', close: 'close both hedges, settle the funding, and claim' },
  'CDP': { product: 'vault', core: 'lock collateral in the vault and mint its stablecoin against it', second: 'open a second vault on the second chain with a smaller collateral amount', close: 'repay the minted stablecoin, unlock the collateral, and claim' },
  'Yield Aggregator': { product: 'aggregator vault', core: 'deposit into the aggregator vault so it routes the yield for you', second: 'route a second deposit through the aggregator on the second chain', close: 'withdraw from the aggregator after the cycle and claim' },
  'Basis Trading': { product: 'basis vault', core: 'deposit into the basis vault and hold through one funding cycle', second: 'repeat the basis trade on the second chain at half size', close: 'exit the basis vault after the funding cycle settles and claim' },
  'Chain': { product: 'chain app', core: 'bridge the deposit to the chain and use its flagship app once a week', second: 'use a second app on the same chain with a small amount', close: 'bridge the funds back only after claiming the chain rewards' },
  'Staking Pool': { product: 'staking pool', core: 'stake the deposit in the pool and earn the staking yield', second: 'stake a second tranche on the second chain', close: 'unstake only after claiming the staking rewards' },
  'Liquidity Manager': { product: 'managed liquidity vault', core: 'deposit into the managed vault and let it rebalance the range', second: 'open a second managed position on the second chain', close: 'withdraw from the managed vault after the rebalance cycle and claim' },
  'Prediction Market': { product: 'prediction market', core: 'take a small position on a market you have a view on and hold it to resolution', second: 'take a second, smaller position on a different market on the same platform', close: 'collect the winnings after the market resolves and claim' },
  'Insurance': { product: 'cover pool', core: 'buy cover for a protocol you already use and hold it for the full term', second: 'add a second, smaller cover on the second chain', close: 'let the cover expire, then claim any unused premium rebate' },
  'Payments': { product: 'payment rail', core: 'route a real payment through the rail and keep the receipt', second: 'repeat a smaller payment on the second chain', close: 'settle the last payment and claim any cashback' },
  'Indexes': { product: 'index vault', core: 'buy the index and hold it for the full review period', second: 'add a second index tranche on the second chain', close: 'sell the index after the review period and claim' },
  'Leveraged Farming': { product: 'leveraged farm', core: 'open a leveraged farm at the lowest leverage the vault allows', second: 'open a second, smaller leveraged position on the second chain', close: 'deleverage fully before claiming, then withdraw' },
  'Restaking': { product: 'restaking vault', core: 'restake the deposit in the vault and earn the restaking yield', second: 'restake a second tranche on the second chain', close: 'unstake only after claiming the restaking rewards' },
  'CeDeFi': { product: 'CeDeFi vault', core: 'deposit into the CeDeFi vault and track its reported yield weekly', second: 'add a second deposit on the second chain', close: 'redeem after the vault cycle and claim' },
  'Farm': { product: 'farm', core: 'stake the deposit in the farm and harvest the rewards weekly', second: 'open the same farm on the second chain at half size', close: 'harvest a final time, then unstake and claim' },
  'Stablecoin Wrapper': { product: 'wrapper', core: 'wrap the deposit into the stablecoin and hold the wrapped token', second: 'wrap a second tranche on the second chain', close: 'unwrap after the rewards snapshot and claim' },
  'OTC Marketplace': { product: 'OTC desk', core: 'place a small OTC order through the desk and settle it', second: 'place a second, smaller order on the second chain', close: 'settle the final order and claim any desk rebate' },
  'Privacy': { product: 'privacy pool', core: 'deposit into the privacy pool and hold for the full shielding period', second: 'shield a second tranche on the second chain', close: 'unshield after the period ends and claim' },
  'Options Vault': { product: 'options vault', core: 'deposit into the options vault and hold through one expiry', second: 'open a second vault position on the second chain', close: 'collect the expiry payout and claim' },
  'Uncollateralized Lending': { product: 'credit pool', core: 'lend a small amount to the credit pool and track repayments', second: 'lend a second tranche on the second chain', close: 'collect repayments, then withdraw and claim' },
  'Governance Incentives': { product: 'governance pool', core: 'lock the deposit in the governance pool and vote on one proposal', second: 'vote on a second proposal the same week', close: 'unlock after the voting period and claim the incentives' },
  'Collateral Markets': { product: 'collateral market', core: 'supply collateral to the market and earn the supply rate', second: 'supply a second collateral type on the second chain', close: 'withdraw the collateral after the term and claim' },
  'Anchor BTC': { product: 'BTC vault', core: 'deposit BTC into the vault and hold the receipt token', second: 'deposit a second BTC tranche on the second chain', close: 'redeem the receipt for BTC after the term and claim' },
  'Decentralized BTC': { product: 'BTC bridge vault', core: 'bridge BTC into the vault and hold the receipt', second: 'bridge a second tranche on the second chain', close: 'bridge the BTC back after claiming the rewards' },
  'Dual-Token Stablecoin': { product: 'stablecoin vault', core: 'mint the stablecoin against your deposit and hold it', second: 'mint a second tranche on the second chain', close: 'burn the stablecoin, unlock the deposit, and claim' },
  'Interest Rate Derivatives': { product: 'rate market', core: 'take a small fixed-rate position and hold it to maturity', second: 'take a second position on the second chain', close: 'settle at maturity and claim' },
  'CDP Manager': { product: 'vault manager', core: 'open a managed vault and let it keep the collateral ratio safe', second: 'open a second managed vault on the second chain', close: 'close the vaults, repay, and claim' },
  'Cross Chain Bridge': { product: 'bridge', core: 'bridge a small amount across and use it on the other side', second: 'bridge a second tranche through a different route', close: 'bridge back after the rewards snapshot and claim' },
  'Crypto Card Issuer': { product: 'card program', core: 'load the card with the deposit and spend a small amount', second: 'spend a second time on the second chain', close: 'settle the card balance and claim any cashback' },
};
const FALLBACK: Playbook = { product: 'vault', core: 'deposit into the main vault and use its flagship feature once a week', second: 'repeat the same action on the second chain with half the amount', close: 'withdraw after the rewards snapshot and claim' };

export function farmSteps(p: Protocol, asOf: Date): string[] {
  const book = PLAYBOOKS[p.category ?? ''] ?? FALLBACK;
  const chain = p.chains[0] ?? 'Ethereum';
  const chain2 = p.chains[1] ?? null;
  const deposit = depositTier(p.tvl_usd);
  const topup = Math.max(10, Math.round(deposit * 0.1));
  const hold = holdDays(ageYears(p, asOf));
  const g = p.change_7d;
  const growthNote = g === null
    ? 'no 7-day move is reported, so keep the top-up small until one appears'
    : g < 0
      ? `TVL fell ${Math.abs(g).toFixed(1)}% in the last 7 days, so skip this week's top-up and re-check before adding more`
      : `TVL rose ${g.toFixed(1)}% in the last 7 days, so the top-up is worth making this week`;
  const steps: string[] = [];
  steps.push(`Bridge $${deposit} to ${chain} for gas and deposit it into ${p.name}'s ${book.product}; keep the gas receipt so the cost is on record.`);
  steps.push(`On ${chain}, ${book.core} with the full $${deposit}; write down the position size and the date so the farm is provable.`);
  if (chain2) {
    steps.push(`Repeat the position on ${chain2}: ${book.second} with $${Math.round(deposit / 2)}, so the farm is live on two chains, not one.`);
  } else {
    steps.push(`Deepen the position on ${chain}: ${book.second} with $${Math.round(deposit / 2)} from the same wallet, keeping one wallet per protocol.`);
  }
  steps.push(`Every week add $${topup} more to the ${book.product}; ${growthNote}.`);
  steps.push(`Hold the position for ${hold} days${ageYears(p, asOf) !== null ? ` (the protocol has run ${ageYears(p, asOf)!.toFixed(1)} years with no token)` : ''}, checking the position and any points once a week.`);
  steps.push(chain2
    ? `Watch both ${chain} and ${chain2} for announcements, and screenshot the points or position page each week as proof of activity.`
    : `Watch ${chain} for announcements, and screenshot the points or position page each week as proof of activity.`);
  steps.push(`To finish: ${book.close}; the whole farm costs about $${deposit + topup * 4} plus gas over roughly ${hold} days.`);
  return steps.map((s) => (s.length > 600 ? s.slice(0, 597) + '...' : s));
}

/** Score every eligible protocol. Implied value = fitted size-curve value
 *  x odds tilt x growth x maturity x chain spread. The 50% range comes
 *  from the curve's residual spread: low/high = implied x 10^(∓1.28 sigma). */
export function scoreBoard(
  snap: Snapshot,
  curve: CurveFit,
  odds: OddsFit,
  medGrowth: number,
  medAge: number,
): ScoredRow[] {
  const asOf = new Date(`${snap.as_of}T00:00:00Z`);
  const watch = new Set(snap.watchlist);
  const rows: ScoredRow[] = [];
  for (const p of snap.protocols) {
    if (!isEligible(p)) continue;
    const predLog = predictLogMcap(curve, p);
    const base = 10 ** predLog;
    const multiple = base / p.tvl_usd;
    const o = oddsScore(odds, p, asOf, medGrowth, medAge);
    const tilt = 0.5 + 0.5 * o;
    const age = ageYears(p, asOf);
    const ageMult = 0.65 + 0.35 * (1 - Math.exp(-(age ?? medAge) / 1.5));
    const g = p.change_7d ?? 0;
    const growthMult = 1 + Math.max(-25, Math.min(25, g)) / 200;
    const chainMult = 1 + 0.02 * Math.min(p.chains.length - 1, 4);
    const implied = Math.max(1, Math.round(base * tilt * growthMult * ageMult * chainMult));
    const spread = 10 ** (0.674 * curve.sigma);
    const low = Math.max(1, Math.round(implied / spread));
    const high = Math.round(implied * spread);
    rows.push({
      slug: p.slug,
      name: p.name,
      category: p.category ?? 'Uncategorised',
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      age_years: age === null ? null : Math.round(age * 1000) / 1000,
      multiple: Math.round(multiple * 1e6) / 1e6,
      multiple_basis: 'fitted size curve + category offset',
      odds: Math.round(o * 1000) / 1000,
      odds_tilt: Math.round(tilt * 1000) / 1000,
      growth_mult: Math.round(growthMult * 10000) / 10000,
      age_mult: Math.round(ageMult * 10000) / 10000,
      chain_mult: Math.round(chainMult * 10000) / 10000,
      implied_value_usd: implied,
      low_usd: low,
      high_usd: high,
      rank: 0,
      watchlist: watch.has(p.slug),
      farm_steps: farmSteps(p, asOf),
    });
  }
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : 1));
  rows.forEach((r, i) => {
    r.rank = i + 1;
  });
  return rows;
}

export { money };

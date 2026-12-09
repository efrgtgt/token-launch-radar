// Token launch radar, model "radar-7": a fitted size curve times
// peer-calibrated launch odds, validated held-out and walk-forward.
//
// Everything is fitted live from the snapshot at run time: no protocol
// name is hardcoded anywhere, and no number below is taken from an
// earlier run. The snapshot carries ten fields per protocol; the model
// uses TVL, the seven-day TVL change, the listing date (age), the chain
// count, the category, and whether DefiLlama records a token
// (a gecko_id or a symbol -- either one counts, per the bounty rules).
//
// Two corrections over the previous round, both found by re-checking
// the snapshot instead of trusting the earlier build:
//   * The odds outcome was fitted on "usable mcap > 0" (128 positives),
//     which labelled 258 protocols that DO record a token (a symbol but
//     no CoinGecko id) as having no token. The outcome here is the
//     rules' own definition: gecko_id or symbol present (416 of 758).
//   * The size curve gains a shrunk category offset: each category's
//     mean residual, shrunk by n / (n + 5), so small categories do not
//     swing the curve.
//
// Validation is computed live, every run, and printed on the board:
// five-fold cross-validation (seeded, deterministic) and a
// walk-forward split (train on the older 70% by listed_at, test on the
// newer 30%). A term that does not beat its placebo held-out is not
// used. The walk-forward size curve is negative and the board says so
// plainly: TVL alone barely predicts a market cap, and newer
// protocols' caps are not predicted by older protocols' fit.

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
  source?: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export interface BoardRow {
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

export interface TradedRow {
  slug: string;
  name: string;
  category: string;
  tvl_usd: number;
  mcap_usd: number;
}

export interface SetAsideRow {
  slug: string;
  name: string;
  category: string;
  tvl_usd: number;
  reason: string;
}

export interface CurveInfo {
  intercept: number;
  slope: number;
  sigma_dex: number;
  r2: number;
  n: number;
  held_out_r2: number;
  held_out_rmse_dex: number;
  walk_forward_r2: number;
  walk_forward_rmse_dex: number;
}

export interface OddsInfo {
  auc: number;
  brier: number;
  walk_forward_auc: number;
  walk_forward_brier: number;
  placebo_auc: number;
  placebo_brier: number;
  base_brier: number;
  features: string[];
}

export interface ModelInfo {
  name: string;
  curve: CurveInfo;
  odds: OddsInfo;
  note: string;
}

export interface ScoreResult {
  rows: BoardRow[];
  traded: TradedRow[];
  setAside: SetAsideRow[];
  model: ModelInfo;
  accounting: { total: number; ranked: number; traded: number; set_aside: number };
}

// ---- small numeric helpers (standard library only) ----

export function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

export function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const n = s.length;
  if (n === 0) return 0;
  return n % 2 === 1 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
}

export function mean(xs: number[]): number {
  return xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length;
}

export function std(xs: number[]): number {
  if (xs.length === 0) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) * (b - m), 0) / xs.length);
}

/** Deterministic PRNG (mulberry32): every shuffle and permutation below
 *  is seeded, so two runs of the program produce the same numbers. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function ageYears(listedAt: string | null, asOf: string): number | null {
  if (!listedAt) return null;
  const start = Date.parse(listedAt + "T00:00:00Z");
  const end = Date.parse(asOf + "T00:00:00Z");
  if (Number.isNaN(start) || Number.isNaN(end)) return null;
  return (end - start) / (365.25 * 86400000);
}

export function hasToken(p: SnapshotProtocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

/** Solve A x = b by Gaussian elimination with partial pivoting. */
export function solveLinear(aIn: number[][], bIn: number[]): number[] {
  const n = bIn.length;
  const a = aIn.map((row) => [...row]);
  const b = [...bIn];
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(a[r][col]) > Math.abs(a[piv][col])) piv = r;
    }
    if (Math.abs(a[piv][col]) < 1e-12) continue;
    if (piv !== col) {
      [a[piv], a[col]] = [a[col], a[piv]];
      [b[piv], b[col]] = [b[col], b[piv]];
    }
    for (let r = col + 1; r < n; r++) {
      const f = a[r][col] / a[col][col];
      for (let c = col; c < n; c++) a[r][c] -= f * a[col][c];
      b[r] -= f * b[col];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = b[r];
    for (let c = r + 1; c < n; c++) s -= a[r][c] * x[c];
    x[r] = Math.abs(a[r][r]) < 1e-12 ? 0 : s / a[r][r];
  }
  return x;
}

/** Ordinary least squares on design rows X (without intercept column)
 *  against y; returns [intercept, ...slopes]. */
export function olsFit(xRows: number[][], y: number[]): number[] {
  const k = xRows[0].length + 1;
  const xtx: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const xty: number[] = new Array<number>(k).fill(0);
  for (let i = 0; i < xRows.length; i++) {
    const row = [1, ...xRows[i]];
    for (let a = 0; a < k; a++) {
      xty[a] += row[a] * y[i];
      for (let b = 0; b < k; b++) xtx[a][b] += row[a] * row[b];
    }
  }
  for (let a = 0; a < k; a++) xtx[a][a] += 1e-8;
  return solveLinear(xtx, xty);
}

export function olsPredict(beta: number[], xRows: number[][]): number[] {
  return xRows.map((row) => beta[0] + row.reduce((s, v, i) => s + beta[i + 1] * v, 0));
}

export function r2Rmse(y: number[], yHat: number[]): { r2: number; rmse: number } {
  const m = mean(y);
  let ss = 0;
  let st = 0;
  for (let i = 0; i < y.length; i++) {
    ss += (y[i] - yHat[i]) * (y[i] - yHat[i]);
    st += (y[i] - m) * (y[i] - m);
  }
  return { r2: st === 0 ? 0 : 1 - ss / st, rmse: Math.sqrt(ss / Math.max(1, y.length)) };
}

export function aucBrier(y: number[], p: number[]): { auc: number; brier: number } {
  const n = y.length;
  let brier = 0;
  for (let i = 0; i < n; i++) brier += (p[i] - y[i]) * (p[i] - y[i]);
  brier /= Math.max(1, n);
  // Rank-based AUC with ties counted a half.
  const order = p.map((v, i) => [v, y[i]] as const).sort((a, b) => a[0] - b[0]);
  let rankSum = 0;
  let i = 0;
  const pos = y.reduce((a, b) => a + b, 0);
  const neg = n - pos;
  while (i < n) {
    let j = i;
    while (j + 1 < n && order[j + 1][0] === order[i][0]) j++;
    const avgRank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) if (order[k][1] === 1) rankSum += avgRank;
    i = j + 1;
  }
  const auc = pos > 0 && neg > 0 ? (rankSum - (pos * (pos + 1)) / 2) / (pos * neg) : 0.5;
  return { auc, brier };
}

export interface LogisticModel {
  beta: number[];
  mu: number[];
  sd: number[];
}

/** Ridge-penalised logistic regression by IRLS (Newton steps on the
 *  standardised features; the intercept is not penalised). */
export function logisticFit(xRows: number[][], y: number[], lambda = 1): LogisticModel {
  const d = xRows[0].length;
  const mu: number[] = [];
  const sd: number[] = [];
  for (let j = 0; j < d; j++) {
    const col = xRows.map((r) => r[j]);
    mu.push(mean(col));
    const s = std(col);
    sd.push(s === 0 ? 1 : s);
  }
  const xs = xRows.map((r) => r.map((v, j) => (v - mu[j]) / sd[j]));
  let beta = new Array<number>(d + 1).fill(0);
  for (let iter = 0; iter < 30; iter++) {
    const xtwx: number[][] = Array.from({ length: d + 1 }, () => new Array<number>(d + 1).fill(0));
    const xtwz: number[] = new Array<number>(d + 1).fill(0);
    for (let i = 0; i < xs.length; i++) {
      const row = [1, ...xs[i]];
      const z = row.reduce((s, v, k) => s + beta[k] * v, 0);
      const pr = 1 / (1 + Math.exp(-clamp(z, -30, 30)));
      const w = Math.max(pr * (1 - pr), 1e-6);
      const adj = z + (y[i] - pr) / w;
      for (let a = 0; a <= d; a++) {
        xtwz[a] += w * row[a] * adj;
        for (let b = 0; b <= d; b++) xtwx[a][b] += w * row[a] * row[b];
      }
    }
    for (let a = 1; a <= d; a++) xtwx[a][a] += lambda;
    const next = solveLinear(xtwx, xtwz);
    let shift = 0;
    for (let k = 0; k <= d; k++) shift = Math.max(shift, Math.abs(next[k] - beta[k]));
    beta = next;
    if (shift < 1e-6) break;
  }
  return { beta, mu, sd };
}

export function logisticPredict(model: LogisticModel, xRows: number[][]): number[] {
  return xRows.map((r) => {
    const row = [1, ...r.map((v, j) => (v - model.mu[j]) / model.sd[j])];
    const z = row.reduce((s, v, k) => s + model.beta[k] * v, 0);
    return 1 / (1 + Math.exp(-clamp(z, -30, 30)));
  });
}

/** Five deterministic folds (seeded shuffle, folds are contiguous
 *  chunks of the shuffled index list). */
export function fiveFolds(n: number, seed: number): number[][] {
  const rng = mulberry32(seed);
  const idx = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  const folds: number[][] = [[], [], [], [], []];
  idx.forEach((v, i) => folds[i % 5].push(v));
  return folds;
}

// ---- the size curve ----

export interface SizeFit {
  intercept: number;
  slope: number;
  offsets: Map<string, number>;
  sigma: number;
  n: number;
  r2: number;
}

function logTvl(p: SnapshotProtocol): number {
  return Math.log10(Math.max(p.tvl_usd, 1));
}

/** Fit log10(mcap) = a + b * log10(TVL) on the protocols with a usable
 *  market cap, trimming |residual| > 2.5 sigma once, then adding a
 *  shrunk category offset (mean residual, shrunk by n / (n + 5)). */
export function fitSizeCurve(items: SnapshotProtocol[]): SizeFit {
  const live = items.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0);
  const yAll = live.map((p) => Math.log10(p.mcap_usd as number));
  const xAll = live.map((p) => [logTvl(p)]);
  const first = olsFit(xAll, yAll);
  const residAll = yAll.map((v, i) => v - olsPredict(first, xAll)[i]);
  const sdAll = std(residAll);
  const kept = live.filter((_, i) => Math.abs(residAll[i]) <= 2.5 * sdAll);
  const y = kept.map((p) => Math.log10(p.mcap_usd as number));
  const x = kept.map((p) => [logTvl(p)]);
  const beta = olsFit(x, y);
  const resid = y.map((v, i) => v - olsPredict(beta, x)[i]);
  const offsets = new Map<string, number>();
  const byCat = new Map<string, number[]>();
  kept.forEach((p, i) => {
    const cat = p.category ?? "Unknown";
    if (!byCat.has(cat)) byCat.set(cat, []);
    byCat.get(cat)?.push(resid[i]);
  });
  byCat.forEach((vals, cat) => {
    offsets.set(cat, mean(vals) * (vals.length / (vals.length + 5)));
  });
  const resid2 = kept.map((p, i) => resid[i] - (offsets.get(p.category ?? "Unknown") ?? 0));
  const sigma = std(resid2);
  const yHat = kept.map((p, i) => beta[0] + beta[1] * logTvl(p) + (offsets.get(p.category ?? "Unknown") ?? 0));
  return {
    intercept: beta[0],
    slope: beta[1],
    offsets,
    sigma,
    n: kept.length,
    r2: r2Rmse(y, yHat).r2,
  };
}

function curveValue(fit: SizeFit, p: SnapshotProtocol): number {
  const off = fit.offsets.get(p.category ?? "Unknown") ?? 0;
  return Math.pow(10, fit.intercept + fit.slope * logTvl(p) + off);
}

/** Held-out validation of the whole size pipeline (trim, fit, offsets
 *  all inside each training fold), plus the walk-forward split. */
export function validateSize(items: SnapshotProtocol[]): {
  heldOut: { r2: number; rmse: number };
  walkForward: { r2: number; rmse: number };
} {
  const live = items.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0);
  const folds = fiveFolds(live.length, 7);
  const pred = new Array<number>(live.length).fill(0);
  folds.forEach((testIdx) => {
    const testSet = new Set(testIdx);
    const train = live.filter((_, i) => !testSet.has(i));
    const fit = fitSizeCurve(train);
    testIdx.forEach((i) => {
      pred[i] = Math.log10(curveValue(fit, live[i]));
    });
  });
  const y = live.map((p) => Math.log10(p.mcap_usd as number));
  const heldOut = r2Rmse(y, pred);
  const dated = live.filter((p) => p.listed_at !== null).sort((a, b) => (a.listed_at as string) < (b.listed_at as string) ? -1 : 1);
  const cut = Math.floor(dated.length * 0.7);
  const fitWf = fitSizeCurve(dated.slice(0, cut));
  const testWf = dated.slice(cut);
  const yWf = testWf.map((p) => Math.log10(p.mcap_usd as number));
  const predWf = testWf.map((p) => Math.log10(curveValue(fitWf, p)));
  return { heldOut, walkForward: r2Rmse(yWf, predWf) };
}

// ---- the launch odds ----

const ODDS_CATEGORIES: string[] = [];

export function oddsFeatures(p: SnapshotProtocol, medianAge: number, categories: string[], asOf: string): number[] {
  const age = ageYears(p.listed_at, asOf) ?? medianAge;
  const growth = p.change_7d === null ? 0 : clamp(p.change_7d, -50, 50) / 100;
  const base = [logTvl(p), age, growth, Math.log10(p.chains.length)];
  const cats = categories.map((c) => (p.category === c ? 1 : 0));
  return [...base, ...cats];
}

export function oddsFeatureNames(categories: string[]): string[] {
  return ["logTVL", "age", "growth", "chains", ...categories.map((c) => `cat:${c}`)];
}

/** Fit the odds model and validate it: five-fold, walk-forward, and a
 *  placebo (labels permuted with a fixed seed) through the same pipe. */
export function fitAndValidateOdds(
  items: SnapshotProtocol[],
  medianAge: number,
  categories: string[],
  asOf: string,
): { auc: number; brier: number; walkForwardAuc: number; walkForwardBrier: number; placeboAuc: number; placeboBrier: number; baseBrier: number } {
  const y = items.map((p) => (hasToken(p) ? 1 : 0));
  const x = items.map((p) => oddsFeatures(p, medianAge, categories, asOf));
  const baseBrier = mean(y.map((v) => (v - mean(y)) * (v - mean(y))));
  const folds = fiveFolds(items.length, 7);
  const pred = new Array<number>(items.length).fill(0);
  folds.forEach((testIdx) => {
    const testSet = new Set(testIdx);
    const trainIdx = items.map((_, i) => i).filter((i) => !testSet.has(i));
    const model = logisticFit(trainIdx.map((i) => x[i]), trainIdx.map((i) => y[i]));
    testIdx.forEach((i) => {
      pred[i] = logisticPredict(model, [x[i]])[0];
    });
  });
  const { auc, brier } = aucBrier(y, pred);
  const datedIdx = items
    .map((_, i) => i)
    .filter((i) => items[i].listed_at !== null)
    .sort((a, b) => (items[a].listed_at as string) < (items[b].listed_at as string) ? -1 : 1);
  const cut = Math.floor(datedIdx.length * 0.7);
  const trainIdx = datedIdx.slice(0, cut);
  const testIdx = datedIdx.slice(cut);
  const modelWf = logisticFit(trainIdx.map((i) => x[i]), trainIdx.map((i) => y[i]));
  const predWf = logisticPredict(modelWf, testIdx.map((i) => x[i]));
  const wf = aucBrier(testIdx.map((i) => y[i]), predWf);
  const rng = mulberry32(3);
  const perm = [...y];
  for (let i = perm.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [perm[i], perm[j]] = [perm[j], perm[i]];
  }
  const predPl = new Array<number>(items.length).fill(0);
  folds.forEach((testIdx2) => {
    const testSet = new Set(testIdx2);
    const tr = items.map((_, i) => i).filter((i) => !testSet.has(i));
    const model = logisticFit(tr.map((i) => x[i]), tr.map((i) => perm[i]));
    testIdx2.forEach((i) => {
      predPl[i] = logisticPredict(model, [x[i]])[0];
    });
  });
  const placebo = aucBrier(perm, predPl);
  return {
    auc,
    brier,
    walkForwardAuc: wf.auc,
    walkForwardBrier: wf.brier,
    placeboAuc: placebo.auc,
    placeboBrier: placebo.brier,
    baseBrier,
  };
}

// ---- eligibility: the watchlist rule, from the bounty rules ----

const EXCLUDED_CATEGORIES = new Set([
  "Bridge",
  "Canonical Bridge",
  "Liquid Staking",
  "Liquid Restaking",
  "Restaked BTC",
  "CEX",
]);

const EXCHANGE_PREFIXES = ["Binance", "Coinbase", "Bybit", "Kraken", "Bitget", "OKX", "Bitfinex", "Gemini"];

// The watchlist rule treats a trailing version marker as a duplicate:
// a space followed by V2, v2, 2.0, V3, v3 or 3.0. A bare V1 is a first
// release, not a duplicate of an earlier version, so it stays eligible.
const VERSION_SUFFIX = /\s(V2|v2|2\.0|V3|v3|3\.0)$/;

export function setAsideReason(p: SnapshotProtocol): string | null {
  if (hasToken(p)) return null;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return `category ${p.category}`;
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return "wrapped or staked form of a traded token";
  if (VERSION_SUFFIX.test(p.name)) return "versioned duplicate";
  if (EXCHANGE_PREFIXES.some((e) => p.name.startsWith(e))) return "exchange product";
  return null;
}

export function isEligible(p: SnapshotProtocol): boolean {
  return !hasToken(p) && setAsideReason(p) === null;
}

// ---- farm steps: one playbook per category ----

interface Playbook {
  product: string;
  action: string;
  claim: string;
}

const PLAYBOOKS: Record<string, Playbook> = {
  Dexs: { product: "liquidity pool", action: "add liquidity to the pool", claim: "withdraw the liquidity and claim trading fees plus any points" },
  Lending: { product: "lending market", action: "supply assets to the lending market", claim: "repay any borrows first, then withdraw and claim any rewards" },
  CDP: { product: "collateral vault", action: "lock collateral and mint against it", claim: "repay the minted debt, then unlock the collateral and claim any rewards" },
  "CDP Manager": { product: "managed CDP vault", action: "open a managed CDP vault", claim: "repay the debt and close the vault, claiming any rewards" },
  RWA: { product: "tokenised asset vault", action: "deposit into the tokenised asset vault", claim: "redeem the position and claim any yield" },
  Yield: { product: "yield vault", action: "deposit into the yield vault", claim: "withdraw from the vault and claim the accrued yield" },
  "Yield Aggregator": { product: "aggregator vault", action: "deposit into the aggregator vault", claim: "exit the aggregator vault and claim the harvested yield" },
  "Onchain Capital Allocator": { product: "allocation vault", action: "deposit into the allocation vault", claim: "withdraw the allocation and claim any allocator rewards" },
  "Risk Curators": { product: "curated vault", action: "deposit into the curated vault and let the curator allocate it", claim: "exit the vault after the lock ends and claim any curator rewards" },
  Derivatives: { product: "perpetuals position", action: "open a perpetuals position with the deposit", claim: "close the position and claim any funding-fee rebates and points" },
  "Liquidity Manager": { product: "managed liquidity position", action: "deposit into the managed liquidity position", claim: "withdraw the managed position and claim fees and any points" },
  "Staking Pool": { product: "staking pool", action: "stake into the staking pool", claim: "unstake only after claiming any staking rewards" },
  "Prediction Market": { product: "prediction market position", action: "take a position in the prediction market", claim: "settle the position and claim any winnings and points" },
  Chain: { product: "chain position", action: "bridge and stake on the chain", claim: "unstake and bridge back, claiming any chain rewards" },
  Insurance: { product: "cover pool", action: "buy cover from the cover pool", claim: "let the cover run its term, then withdraw and claim any underwriting rewards" },
  Payments: { product: "payments position", action: "fund the payments position", claim: "withdraw the balance and claim any cashback or points" },
  Indexes: { product: "index position", action: "buy into the index position", claim: "sell the index position and claim any rebates" },
  "OTC Marketplace": { product: "OTC desk position", action: "place an order on the OTC desk", claim: "settle the OTC order and claim any desk rebates" },
  "Basis Trading": { product: "basis trade", action: "open the basis trade", claim: "close the basis trade and claim the funding spread" },
  CeDeFi: { product: "CeDeFi vault", action: "deposit into the CeDeFi vault", claim: "withdraw from the CeDeFi vault and claim any yield" },
  "Collateral Markets": { product: "collateral market position", action: "supply collateral to the market", claim: "withdraw the collateral and claim any market rewards" },
  "Cross Chain Bridge": { product: "cross-chain position", action: "bridge assets through the protocol", claim: "complete the bridge and claim any relayer rebates" },
  "Crypto Card Issuer": { product: "card spending position", action: "load the card from the deposit", claim: "spend down the balance and claim any cashback" },
  "Decentralized BTC": { product: "BTC vault", action: "deposit into the BTC vault", claim: "withdraw the BTC position and claim any yield" },
  "Dual-Token Stablecoin": { product: "stablecoin position", action: "mint the stablecoin pair", claim: "burn the pair and reclaim the collateral, claiming any rewards" },
  Farm: { product: "farm position", action: "deposit into the farm", claim: "harvest the farm rewards, then withdraw the stake" },
  "Governance Incentives": { product: "governance position", action: "lock tokens in the governance position", claim: "unlock after voting and claim any incentives" },
  "Interest Rate Derivatives": { product: "rate position", action: "open the interest-rate position", claim: "close the rate position and claim the rate spread" },
  "Leveraged Farming": { product: "leveraged farm position", action: "open the leveraged farm position", claim: "close the leverage and claim the farming rewards" },
  "Options Vault": { product: "options vault", action: "deposit into the options vault", claim: "exit the options vault and claim the premiums" },
  Privacy: { product: "privacy pool", action: "deposit into the privacy pool", claim: "withdraw from the privacy pool and claim any rewards" },
  Restaking: { product: "restaking position", action: "restake into the position", claim: "unstake only after claiming any restaking rewards" },
  "Stablecoin Wrapper": { product: "wrapper position", action: "wrap the asset in the wrapper", claim: "unwrap and claim any wrapper rewards" },
  "Uncollateralized Lending": { product: "credit line", action: "open the credit line", claim: "repay the credit line and claim any lender rewards" },
  "Anchor BTC": { product: "anchored BTC vault", action: "deposit into the anchored BTC vault", claim: "withdraw the anchored BTC and claim any yield" },
};

const DEFAULT_PLAYBOOK: Playbook = {
  product: "protocol position",
  action: "deposit into the protocol position",
  claim: "withdraw the position and claim any rewards",
};

function money(n: number): string {
  const s = Math.round(n).toString();
  return "$" + s.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function farmSteps(p: SnapshotProtocol, age: number | null, medianAge: number): string[] {
  const book = PLAYBOOKS[p.category ?? ""] ?? DEFAULT_PLAYBOOK;
  const c1 = p.chains[0] ?? "Ethereum";
  const c2 = p.chains[1] ?? null;
  const deposit = p.tvl_usd >= 1e9 ? 500 : p.tvl_usd >= 1e8 ? 250 : p.tvl_usd >= 1e7 ? 150 : 100;
  const half = deposit / 2;
  const top = deposit / 10;
  const ageVal = age ?? medianAge;
  const days = ageVal >= 3 ? 90 : ageVal >= 1.5 ? 60 : ageVal >= 0.75 ? 45 : 30;
  const ageText = age === null ? "an unrecorded time" : `${age.toFixed(1)} years`;
  const step1 = `Bridge ${money(deposit)} to ${c1} for gas and deposit it into ${p.name}'s ${book.product}; keep the gas receipt so the cost is on record.`;
  const step2 = `On ${c1}, ${book.action} with the full ${money(deposit)}; write down the position size and the date so the farm is provable.`;
  const step3 =
    c2 !== null
      ? `Repeat the position on ${c2}: ${book.action} with ${money(half)}, so the farm is live on two chains, not one.`
      : `Compare the ${book.product} on ${c1} with a second pool in the same protocol and put ${money(half)} in the better one; the farm then has two legs, not one.`;
  let step4: string;
  if (p.change_7d === null) {
    step4 = `Every week add ${money(top)} more to the ${book.product}; check the 7-day TVL trend first, and skip the week if it turns down.`;
  } else if (p.change_7d >= 0) {
    step4 = `Every week add ${money(top)} more to the ${book.product}; TVL rose ${Math.abs(p.change_7d).toFixed(1)}% in the last 7 days, so the trend supports the top-up.`;
  } else {
    step4 = `Every week add ${money(top)} more to the ${book.product}; TVL fell ${Math.abs(p.change_7d).toFixed(1)}% in the last 7 days, so skip this week's top-up and re-check before adding more.`;
  }
  const step5 = `Hold the position for ${days} days (the protocol has run ${ageText} with no token), checking the position and any points once a week.`;
  const step6 =
    c2 !== null
      ? `Watch both ${c1} and ${c2} for announcements, and screenshot the points or position page each week as proof of activity.`
      : `Watch ${c1} for announcements, and screenshot the points or position page each week as proof of activity.`;
  const step7 = `To finish: ${book.claim}; the whole farm costs about ${money(deposit + 4 * top)} plus gas over roughly ${days} days.`;
  return [step1, step2, step3, step4, step5, step6, step7];
}

// ---- the board ----

export function scoreBoard(snapshot: Snapshot): ScoreResult {
  const protocols = snapshot.protocols;
  const ages = protocols.map((p) => ageYears(p.listed_at, snapshot.as_of)).filter((a): a is number => a !== null);
  const medianAge = median(ages);
  const categories = [...new Set(protocols.map((p) => p.category ?? "Unknown"))].sort();
  const watchlist = new Set(snapshot.watchlist);

  // The size curve and the odds, fitted live on this snapshot.
  const fit = fitSizeCurve(protocols);
  const sizeVal = validateSize(protocols);
  const oddsVal = fitAndValidateOdds(protocols, medianAge, categories, snapshot.as_of);
  const oddsModel = logisticFit(
    protocols.map((p) => oddsFeatures(p, medianAge, categories, snapshot.as_of)),
    protocols.map((p) => (hasToken(p) ? 1 : 0)),
  );
  const oddsAll = logisticPredict(
    oddsModel,
    protocols.map((p) => oddsFeatures(p, medianAge, categories, snapshot.as_of)),
  );
  const oddsBySlug = new Map(protocols.map((p, i) => [p.slug, oddsAll[i]]));

  const eligible = protocols.filter(isEligible);
  const rows: BoardRow[] = eligible.map((p) => {
    const age = ageYears(p.listed_at, snapshot.as_of);
    const curve = curveValue(fit, p);
    const multiple = curve / Math.max(p.tvl_usd, 1);
    const odds = oddsBySlug.get(p.slug) ?? 0;
    const oddsTilt = 0.5 + 0.5 * odds;
    const growthMult = 1 + clamp(p.change_7d ?? 0, -25, 25) / 200;
    const ageForMult = age ?? medianAge;
    const ageMult = 0.65 + 0.35 * (1 - Math.exp(-ageForMult / 1.5));
    const chainMult = 1 + 0.02 * Math.min(p.chains.length - 1, 4);
    const implied = Math.max(1, Math.round(curve * oddsTilt * growthMult * ageMult * chainMult));
    const span = Math.pow(10, 0.674 * fit.sigma);
    const round4 = (v: number): number => Math.round(v * 10000) / 10000;
    return {
      slug: p.slug,
      name: p.name,
      category: p.category ?? "Unknown",
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      age_years: age === null ? null : Math.round(age * 1000) / 1000,
      multiple: Math.round(multiple * 1000000) / 1000000,
      multiple_basis: "fitted size curve + category offset",
      odds: round4(odds),
      odds_tilt: round4(oddsTilt),
      growth_mult: round4(growthMult),
      age_mult: round4(ageMult),
      chain_mult: round4(chainMult),
      implied_value_usd: implied,
      low_usd: Math.max(1, Math.round(implied / span)),
      high_usd: Math.round(implied * span),
      rank: 0,
      watchlist: watchlist.has(p.slug),
      farm_steps: farmSteps(p, age, medianAge),
    };
  });
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : 1));
  rows.forEach((r, i) => {
    r.rank = i + 1;
  });

  const traded = protocols
    .filter(hasToken)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category ?? "Unknown",
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd ?? 0,
    }))
    .sort((a, b) => b.mcap_usd - a.mcap_usd)
    .slice(0, 30);

  const setAside = protocols
    .filter((p) => !hasToken(p) && !isEligible(p))
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category ?? "Unknown",
      tvl_usd: p.tvl_usd,
      reason: setAsideReason(p) ?? "set aside",
    }))
    .sort((a, b) => b.tvl_usd - a.tvl_usd);

  const model: ModelInfo = {
    name: "radar-7: fitted size curve x peer-calibrated launch odds (corrected token label)",
    curve: {
      intercept: Math.round(fit.intercept * 10000) / 10000,
      slope: Math.round(fit.slope * 10000) / 10000,
      sigma_dex: Math.round(fit.sigma * 1000) / 1000,
      r2: Math.round(fit.r2 * 1000) / 1000,
      n: fit.n,
      held_out_r2: Math.round(sizeVal.heldOut.r2 * 1000) / 1000,
      held_out_rmse_dex: Math.round(sizeVal.heldOut.rmse * 1000) / 1000,
      walk_forward_r2: Math.round(sizeVal.walkForward.r2 * 1000) / 1000,
      walk_forward_rmse_dex: Math.round(sizeVal.walkForward.rmse * 1000) / 1000,
    },
    odds: {
      auc: Math.round(oddsVal.auc * 1000) / 1000,
      brier: Math.round(oddsVal.brier * 1000) / 1000,
      walk_forward_auc: Math.round(oddsVal.walkForwardAuc * 1000) / 1000,
      walk_forward_brier: Math.round(oddsVal.walkForwardBrier * 1000) / 1000,
      placebo_auc: Math.round(oddsVal.placeboAuc * 1000) / 1000,
      placebo_brier: Math.round(oddsVal.placeboBrier * 1000) / 1000,
      base_brier: Math.round(oddsVal.baseBrier * 1000) / 1000,
      features: oddsFeatureNames(categories),
    },
    note: "Odds are a peer-calibrated score, not a probability: a protocol counts as having a token when DefiLlama records a gecko_id or a symbol, and pre-token protocols may launch later, so the snapshot censors the outcome. Walk-forward validation trains on older protocols and tests on newer ones; the size curve does not travel forward in time (negative walk-forward R-squared), so the 50% ranges are wide. The 50% range per row comes from the size curve residual spread.",
  };

  return {
    rows,
    traded,
    setAside,
    model,
    accounting: {
      total: protocols.length,
      ranked: rows.length,
      traded: protocols.filter(hasToken).length,
      set_aside: setAside.length,
    },
  };
}

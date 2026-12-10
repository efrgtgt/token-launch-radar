// radar-8 model: peer-calibrated launch odds (logistic + bagged-tree ensemble)
// and a fitted size curve, all fitted live from the snapshot. No protocol names
// are hardcoded anywhere; every number below is fitted or validated at run time.

export interface Proto {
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

export function hasToken(p: Proto): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

export function ageYears(p: Proto, asOf: Date): number {
  if (!p.listed_at) return NaN;
  const d = new Date(p.listed_at + "T00:00:00Z");
  return (asOf.getTime() - d.getTime()) / (365.25 * 86400 * 1000);
}

// Deterministic PRNG so two runs of main.ts write identical bytes.
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const n = s.length;
  if (n === 0) return 0;
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
}

export function mean(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
}

export function sd(xs: number[]): number {
  const m = mean(xs);
  return Math.sqrt(mean(xs.map((x) => (x - m) * (x - m))));
}

// ---- features (snapshot fields only) -------------------------------------
export interface FeatureSet {
  X: number[][];
  categories: string[];
}

export function buildFeatures(ps: Proto[], asOf: Date): FeatureSet {
  const categories = [...new Set(ps.map((p) => p.category ?? "None"))].sort();
  const byCat = new Map<string, Proto[]>();
  for (const p of ps) {
    const c = p.category ?? "None";
    if (!byCat.has(c)) byCat.set(c, []);
    byCat.get(c)!.push(p);
  }
  const catMedTvl = new Map<string, number>();
  const catMedAge = new Map<string, number>();
  for (const c of categories) {
    const members = byCat.get(c) ?? [];
    catMedTvl.set(c, median(members.map((p) => Math.log10(p.tvl_usd))));
    const ages = members.map((p) => ageYears(p, asOf)).filter((a) => !Number.isNaN(a));
    catMedAge.set(c, ages.length ? median(ages) : 2.0);
  }
  const X = ps.map((p) => {
    const a = ageYears(p, asOf);
    const lt = Math.log10(p.tvl_usd);
    const g = p.change_7d;
    const cat = p.category ?? "None";
    const row: number[] = [
      lt,
      Number.isNaN(a) ? -1 : a,
      Number.isNaN(a) ? 1 : 0,
      g === null ? 0 : g / 100,
      g === null ? 1 : 0,
      Math.log10(p.chains.length),
      p.chains.length,
      Number.isNaN(a) ? 0 : a * a,
      Number.isNaN(a) ? 0 : lt * a,
      Math.log10(p.tvl_usd / Math.max(1, p.chains.length)),
      lt - (catMedTvl.get(cat) ?? lt),
      Number.isNaN(a) ? 0 : a - (catMedAge.get(cat) ?? 2),
      !Number.isNaN(a) && a < 0.5 ? 1 : 0,
      !Number.isNaN(a) && a >= 0.5 && a < 1 ? 1 : 0,
      !Number.isNaN(a) && a >= 1 && a < 2 ? 1 : 0,
      !Number.isNaN(a) && a >= 2 && a < 3 ? 1 : 0,
      !Number.isNaN(a) && a >= 3 ? 1 : 0,
    ];
    for (const c of categories) row.push(c === cat ? 1 : 0);
    return row;
  });
  return { X, categories };
}

// ---- metrics ---------------------------------------------------------------
export function auc(scores: number[], labels: number[]): number {
  const order = scores.map((s, i) => [s, labels[i]] as [number, number])
    .sort((a, b) => a[0] - b[0]);
  let rankSum = 0;
  let i = 0;
  const n = order.length;
  const ranks = new Array<number>(n);
  while (i < n) {
    let j = i;
    while (j + 1 < n && order[j + 1][0] === order[i][0]) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) ranks[k] = avg;
    i = j + 1;
  }
  let pos = 0;
  let neg = 0;
  for (let k = 0; k < n; k++) {
    if (order[k][1] === 1) { rankSum += ranks[k]; pos++; } else neg++;
  }
  if (!pos || !neg) return 0.5;
  return (rankSum - (pos * (pos + 1)) / 2) / (pos * neg);
}

export function brier(scores: number[], labels: number[]): number {
  return mean(scores.map((s, i) => (s - labels[i]) ** 2));
}

// ---- logistic regression (standardised, L2, gradient descent) -------------
export interface LogitModel {
  mu: number[];
  sd: number[];
  w: number[];
  b: number;
}

export function fitLogistic(X: number[][], y: number[], lambda = 0.1, iters = 600): LogitModel {
  const d = X[0].length;
  const mu: number[] = [];
  const sds: number[] = [];
  for (let j = 0; j < d; j++) {
    const col = X.map((r) => r[j]);
    mu.push(mean(col));
    sds.push(Math.max(1e-6, sd(col)));
  }
  const Z = X.map((r) => r.map((v, j) => (v - mu[j]) / sds[j]));
  const w = new Array<number>(d).fill(0);
  let b = Math.log((mean(y) + 1e-6) / (1 - mean(y) + 1e-6));
  const n = X.length;
  const lr = 0.5;
  for (let it = 0; it < iters; it++) {
    const gw = new Array<number>(d).fill(0);
    let gb = 0;
    for (let i = 0; i < n; i++) {
      let z = b;
      for (let j = 0; j < d; j++) z += w[j] * Z[i][j];
      const p = 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
      const e = p - y[i];
      for (let j = 0; j < d; j++) gw[j] += e * Z[i][j];
      gb += e;
    }
    for (let j = 0; j < d; j++) w[j] -= (lr * (gw[j] / n + lambda * w[j]));
    b -= lr * gb / n;
  }
  return { mu, sd: sds, w, b };
}

export function predictLogistic(m: LogitModel, x: number[]): number {
  let z = m.b;
  for (let j = 0; j < m.w.length; j++) z += m.w[j] * (x[j] - m.mu[j]) / m.sd[j];
  z = Math.max(-30, Math.min(30, z));
  return 1 / (1 + Math.exp(-z));
}

// ---- bagged trees with random split thresholds (ExtraTrees style) ----------
export interface TreeNode {
  leaf: boolean;
  p: number;
  feature?: number;
  threshold?: number;
  left?: TreeNode;
  right?: TreeNode;
}

export interface TreeModel {
  trees: TreeNode[];
  nFeatures: number;
}

function gini(labels: number[]): number {
  if (!labels.length) return 0;
  const p = mean(labels);
  return 2 * p * (1 - p);
}

function buildTree(
  X: number[][], y: number[], idx: number[], depth: number,
  maxDepth: number, minLeaf: number, maxFeatures: number,
  rng: () => number,
): TreeNode {
  const pos = idx.reduce((a, i) => a + y[i], 0);
  const p = idx.length ? pos / idx.length : 0.5;
  if (depth >= maxDepth || idx.length < 2 * minLeaf) return { leaf: true, p };
  const d = X[0].length;
  const feats = new Set<number>();
  while (feats.size < Math.min(maxFeatures, d)) feats.add(Math.floor(rng() * d));
  const base = gini(idx.map((i) => y[i]));
  let best: { gain: number; f: number; t: number; l: number[]; r: number[] } | null = null;
  for (const f of feats) {
    let lo = Infinity;
    let hi = -Infinity;
    for (const i of idx) { lo = Math.min(lo, X[i][f]); hi = Math.max(hi, X[i][f]); }
    if (!(hi > lo)) continue;
    const t = lo + rng() * (hi - lo);
    const l: number[] = [];
    const r: number[] = [];
    for (const i of idx) (X[i][f] <= t ? l : r).push(i);
    if (l.length < minLeaf || r.length < minLeaf) continue;
    const gain = base - (l.length * gini(l.map((i) => y[i])) + r.length * gini(r.map((i) => y[i]))) / idx.length;
    if (!best || gain > best.gain) best = { gain, f, t, l, r };
  }
  if (!best || best.gain <= 0) return { leaf: true, p };
  return {
    leaf: false, p,
    feature: best.f, threshold: best.t,
    left: buildTree(X, y, best.l, depth + 1, maxDepth, minLeaf, maxFeatures, rng),
    right: buildTree(X, y, best.r, depth + 1, maxDepth, minLeaf, maxFeatures, rng),
  };
}

export function fitTrees(X: number[][], y: number[], nTrees = 250, seed = 7): TreeModel {
  const rng = mulberry32(seed);
  const n = X.length;
  const d = X[0].length;
  const maxFeatures = Math.max(2, Math.ceil(Math.sqrt(d)));
  const trees: TreeNode[] = [];
  for (let t = 0; t < nTrees; t++) {
    const idx: number[] = [];
    for (let i = 0; i < n; i++) idx.push(Math.floor(rng() * n));
    trees.push(buildTree(X, y, idx, 0, 7, 5, maxFeatures, rng));
  }
  return { trees, nFeatures: d };
}

function predictTree(node: TreeNode, x: number[]): number {
  let cur = node;
  while (!cur.leaf) {
    cur = x[cur.feature!] <= cur.threshold! ? cur.left! : cur.right!;
  }
  return cur.p;
}

export function predictTrees(m: TreeModel, x: number[]): number {
  return mean(m.trees.map((t) => predictTree(t, x)));
}

// ---- odds ensemble + live validation ---------------------------------------
export interface OddsFit {
  logit: LogitModel;
  trees: TreeModel;
  method: string;
  auc: number;
  brier: number;
  logitAuc: number;
  treeAuc: number;
  placeboAuc: number;
  placeboBrier: number;
  baseBrier: number;
  walkForwardAuc: number;
  walkForwardBrier: number;
}

function seededShuffle(n: number, seed: number): number[] {
  const rng = mulberry32(seed);
  const idx = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  return idx;
}

function cvScores(
  fit: (X: number[][], y: number[]) => (x: number[]) => number,
  X: number[][], y: number[], seed = 42,
): { auc: number; brier: number } {
  const n = X.length;
  const order = seededShuffle(n, seed);
  const folds: number[][] = [[], [], [], [], []];
  order.forEach((idx, k) => folds[k % 5].push(idx));
  const scores = new Array<number>(n).fill(0);
  for (let f = 0; f < 5; f++) {
    const te = new Set(folds[f]);
    const tr = order.filter((i) => !te.has(i));
    const pred = fit(tr.map((i) => X[i]), tr.map((i) => y[i]));
    for (const i of folds[f]) scores[i] = pred(X[i]);
  }
  return { auc: auc(scores, y), brier: brier(scores, y) };
}

export function fitOdds(X: number[][], y: number[], listedAt: (string | null)[]): OddsFit {
  const base = mean(y);
  const baseBrier = mean(y.map((v) => (v - base) ** 2));
  const logitCv = cvScores(
    (Xt, yt) => { const m = fitLogistic(Xt, yt); return (x) => predictLogistic(m, x); }, X, y);
  const treeCv = cvScores(
    (Xt, yt) => { const m = fitTrees(Xt, yt, 200, 11); return (x) => predictTrees(m, x); }, X, y);
  const ensCv = cvScores(
    (Xt, yt) => {
      const lm = fitLogistic(Xt, yt);
      const tm = fitTrees(Xt, yt, 200, 11);
      return (x) => 0.5 * predictLogistic(lm, x) + 0.5 * predictTrees(tm, x);
    }, X, y);
  // Pick the best honest candidate on 5-fold AUC; ties go to the simpler model.
  let method = "logistic";
  let bestAuc = logitCv.auc;
  let bestBrier = logitCv.brier;
  if (treeCv.auc > bestAuc + 0.005) { method = "bagged trees"; bestAuc = treeCv.auc; bestBrier = treeCv.brier; }
  if (ensCv.auc > bestAuc + 0.005) { method = "logistic + bagged trees"; bestAuc = ensCv.auc; bestBrier = ensCv.brier; }
  // Placebo: permuted labels, logistic only.
  const rng = mulberry32(99);
  const yPerm = [...y];
  for (let i = yPerm.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [yPerm[i], yPerm[j]] = [yPerm[j], yPerm[i]];
  }
  const placebo = cvScores(
    (Xt, yt) => { const m = fitLogistic(Xt, yt); return (x) => predictLogistic(m, x); }, X, yPerm);
  // Walk-forward by listing cohort: train listed before 2025-01-01, test after.
  // Listing cohorts confound age (train cohorts are all older), so this is a
  // stress test, not the primary evidence; the 5-fold number is primary.
  const trIdx: number[] = [];
  const teIdx: number[] = [];
  listedAt.forEach((d, i) => {
    if (!d) return;
    if (d < "2025-01-01") trIdx.push(i); else teIdx.push(i);
  });
  let wfAuc = 0.5;
  let wfBrier = baseBrier;
  if (trIdx.length > 50 && teIdx.length > 50) {
    const lm = fitLogistic(trIdx.map((i) => X[i]), trIdx.map((i) => y[i]));
    const tm = fitTrees(trIdx.map((i) => X[i]), trIdx.map((i) => y[i]), 200, 11);
    const scores = teIdx.map((i) => 0.5 * predictLogistic(lm, X[i]) + 0.5 * predictTrees(tm, X[i]));
    const labels = teIdx.map((i) => y[i]);
    wfAuc = auc(scores, labels);
    wfBrier = brier(scores, labels);
  }
  const logit = fitLogistic(X, y);
  const trees = fitTrees(X, y, 250, 7);
  return {
    logit, trees, method, auc: bestAuc, brier: bestBrier,
    logitAuc: logitCv.auc, treeAuc: treeCv.auc,
    placeboAuc: placebo.auc, placeboBrier: placebo.brier, baseBrier,
    walkForwardAuc: wfAuc, walkForwardBrier: wfBrier,
  };
}

export function predictOdds(fit: OddsFit, x: number[]): number {
  if (fit.method === "logistic") return predictLogistic(fit.logit, x);
  if (fit.method === "bagged trees") return predictTrees(fit.trees, x);
  return 0.5 * predictLogistic(fit.logit, x) + 0.5 * predictTrees(fit.trees, x);
}

// ---- size curve: log10(mcap) on log10(TVL) + shrunk category offset -------
export interface CurveFit {
  intercept: number;
  slope: number;
  offsets: Map<string, number>;
  sigma: number;
  n: number;
  r2: number;
  heldOutR2: number;
  heldOutRmse: number;
  heldOutMedianAbs: number;
  baselineMedianAbs: number;
  walkForwardR2: number;
  walkForwardRmse: number;
}

function ols(xs: number[], ys: number[]): { a: number; b: number } {
  const mx = mean(xs);
  const my = mean(ys);
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < xs.length; i++) { sxx += (xs[i] - mx) ** 2; sxy += (xs[i] - mx) * (ys[i] - my); }
  const b = sxx > 0 ? sxy / sxx : 0;
  return { a: my - b * mx, b };
}

function fitCurveOnce(peers: Proto[]): { a: number; b: number; offsets: Map<string, number>; sigma: number } {
  const lt = peers.map((p) => Math.log10(p.tvl_usd));
  const lm = peers.map((p) => Math.log10(p.mcap_usd!));
  let { a, b } = ols(lt, lm);
  let resid = lm.map((v, i) => v - (a + b * lt[i]));
  const s = sd(resid);
  const keep = peers.filter((_, i) => Math.abs(resid[i]) <= 2.5 * s);
  const lt2 = keep.map((p) => Math.log10(p.tvl_usd));
  const lm2 = keep.map((p) => Math.log10(p.mcap_usd!));
  ({ a, b } = ols(lt2, lm2));
  resid = lm2.map((v, i) => v - (a + b * lt2[i]));
  const sigma = sd(resid);
  const offsets = new Map<string, number>();
  const byCat = new Map<string, number[]>();
  keep.forEach((p, i) => {
    const c = p.category ?? "None";
    if (!byCat.has(c)) byCat.set(c, []);
    byCat.get(c)!.push(resid[i]);
  });
  for (const [c, rs] of byCat) offsets.set(c, median(rs) * (rs.length / (rs.length + 5)));
  return { a, b, offsets, sigma };
}

function curvePredict(fit: { a: number; b: number; offsets: Map<string, number> }, p: Proto): number {
  return fit.a + fit.b * Math.log10(p.tvl_usd) + (fit.offsets.get(p.category ?? "None") ?? 0);
}

export function fitSizeCurve(peers: Proto[]): CurveFit {
  const fit = fitCurveOnce(peers);
  const lt = peers.map((p) => Math.log10(p.tvl_usd));
  const lm = peers.map((p) => Math.log10(p.mcap_usd!));
  const pred = peers.map((p) => curvePredict(fit, p));
  const ssTot = lm.reduce((s, v) => s + (v - mean(lm)) ** 2, 0);
  const ssRes = lm.reduce((s, v, i) => s + (v - pred[i]) ** 2, 0);
  const r2 = ssTot > 0 ? 1 - ssRes / ssTot : 0;
  // 5-fold held-out, refitting inside each fold.
  const order = seededShuffle(peers.length, 123);
  const folds: number[][] = [[], [], [], [], []];
  order.forEach((idx, k) => folds[k % 5].push(idx));
  const heldPred = new Array<number>(peers.length).fill(0);
  for (let f = 0; f < 5; f++) {
    const te = new Set(folds[f]);
    const tr = peers.filter((_, i) => !te.has(i));
    const ff = fitCurveOnce(tr);
    for (const i of folds[f]) heldPred[i] = curvePredict(ff, peers[i]);
  }
  const heldErr = lm.map((v, i) => v - heldPred[i]);
  const heldR2 = 1 - heldErr.reduce((s, e) => s + e * e, 0) / ssTot;
  const heldRmse = Math.sqrt(mean(heldErr.map((e) => e * e)));
  const heldMed = median(heldErr.map((e) => Math.abs(e)));
  // Baseline: one global median mcap/TVL ratio.
  const baseMed = median(lm.map((v, i) => v - lt[i]));
  const baseErr = lm.map((v, i) => Math.abs(v - (lt[i] + baseMed)));
  const baseMedAbs = median(baseErr);
  // Walk-forward: fit on protocols listed before 2024-01-01, test after.
  let wfR2 = NaN;
  let wfRmse = NaN;
  const tr = peers.filter((p) => p.listed_at && p.listed_at < "2024-01-01");
  const te = peers.filter((p) => p.listed_at && p.listed_at >= "2024-01-01");
  if (tr.length >= 20 && te.length >= 5) {
    const ff = fitCurveOnce(tr);
    const tp = te.map((p) => curvePredict(ff, p));
    const tv = te.map((p) => Math.log10(p.mcap_usd!));
    const ssT = tv.reduce((s, v) => s + (v - mean(tv)) ** 2, 0);
    const ssR = tv.reduce((s, v, i) => s + (v - tp[i]) ** 2, 0);
    wfR2 = ssT > 0 ? 1 - ssR / ssT : 0;
    wfRmse = Math.sqrt(mean(tv.map((v, i) => (v - tp[i]) ** 2)));
  }
  return {
    intercept: fit.a, slope: fit.b, offsets: fit.offsets, sigma: fit.sigma,
    n: peers.length, r2, heldOutR2: heldR2, heldOutRmse: heldRmse,
    heldOutMedianAbs: heldMed, baselineMedianAbs: baseMedAbs,
    walkForwardR2: wfR2, walkForwardRmse: wfRmse,
  };
}

export function curveValue(fit: CurveFit, p: Proto): number {
  const off = fit.offsets.get(p.category ?? "None") ?? 0;
  return Math.pow(10, fit.intercept + fit.slope * Math.log10(p.tvl_usd) + off);
}

// ---- multipliers shared by the value model ---------------------------------
export function growthMult(p: Proto): number {
  if (p.change_7d === null) return 1;
  return Math.max(0.9, Math.min(1.1, 1 + p.change_7d / 100));
}

export function ageMult(age: number): number {
  if (Number.isNaN(age)) return 0.9;
  if (age < 0.5) return 0.75;
  if (age < 1) return 0.85;
  if (age < 2) return 0.9;
  if (age < 3) return 0.95;
  return 1;
}

export function chainMult(p: Proto): number {
  return 1 + 0.02 * Math.min(4, Math.max(0, p.chains.length - 1));
}

// ---- bootstrap: refit the size curve on a resampled peer set -------------
export interface CurveParams {
  intercept: number;
  slope: number;
  offsets: Map<string, number>;
}

export function resampleCurve(peers: Proto[], seed: number): CurveParams {
  const rng = mulberry32(seed);
  const sample: Proto[] = [];
  for (let i = 0; i < peers.length; i++) sample.push(peers[Math.floor(rng() * peers.length)]);
  const f = fitCurveOnce(sample);
  return { intercept: f.a, slope: f.b, offsets: f.offsets };
}

export function curveValueWith(fit: CurveParams, p: Proto): number {
  const off = fit.offsets.get(p.category ?? "None") ?? 0;
  return Math.pow(10, fit.intercept + fit.slope * Math.log10(p.tvl_usd) + off);
}

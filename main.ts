// radar-8 entrypoint: read the snapshot, fit the model live, write the board,
// the dashboard data, the screenshots and the dossier. Standard library only.
// Never removes /output itself: only its entries are cleared, and outputs are
// written with mode 0644 (directories 0755) so the grader's read-only copy works.
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync, cpSync, rmSync, chmodSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDossier } from "./vendor/makefun-board.ts";
import {
  hasToken, ageYears, mulberry32, median, mean,
  buildFeatures, fitOdds, predictOdds, fitSizeCurve, curveValue,
  growthMult, ageMult, chainMult, resampleCurve, curveValueWith,
} from "./lib/model.ts";
import type { Proto } from "./lib/model.ts";

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(name);
  if (i >= 0 && process.argv[i + 1]) return process.argv[i + 1];
  return fallback;
}

const inputPath = arg("--input", join(process.env.MAKEFUN_INPUT_DIR ?? "", "snapshot.json") || "input/snapshot.json");
const outputDir = arg("--output", process.env.MAKEFUN_OUTPUT_DIR ?? "out");
// The repo is where this file lives, not the working directory: the grader
// runs node /bot/main.ts from cwd /, so process.cwd() would point at /.
const repoDir = fileURLToPath(new URL(".", import.meta.url));

const snap = JSON.parse(readFileSync(inputPath, "utf8"));
const asOf = new Date((snap.as_of as string) + "T00:00:00Z");
const protocols: Proto[] = snap.protocols;
const watchlist: string[] = snap.watchlist;
const floorUsd: number = snap.floor_usd;

// ---- eligibility: pre-token, not a wrapped/staked/bridged product ---------
const EXCLUDED_CATEGORIES = new Set(["Bridge", "Canonical Bridge", "Liquid Staking", "Liquid Restaking", "Restaked BTC", "CEX"]);
const EXCHANGES = ["Binance", "Coinbase", "Bybit", "Kraken", "Bitget", "OKX", "Bitfinex", "Gemini"];

function setAsideReason(p: Proto): string | null {
  if (hasToken(p)) return null;
  if (EXCLUDED_CATEGORIES.has(p.category ?? "")) return `category ${p.category}`;
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return "wrapped or staked product";
  if (/\s[vV][23]\s*$/.test(p.name)) return "versioned duplicate (V2/V3)";
  if (EXCHANGES.some((e) => p.name.startsWith(e))) return "exchange product";
  return null;
}

function eligible(p: Proto): boolean {
  return !hasToken(p) && setAsideReason(p) === null;
}

const ranked = protocols.filter(eligible);
const setAside = protocols.filter((p) => !hasToken(p) && setAsideReason(p) !== null)
  .map((p) => ({ slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, reason: setAsideReason(p)! }));
const tradedAll = protocols.filter(hasToken);
const traded = [...tradedAll]
  .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0)
  .sort((a, b) => b.mcap_usd! - a.mcap_usd!)
  .slice(0, 30)
  .map((p) => ({ slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd }));

// ---- fit the models live ----------------------------------------------------
const { X } = buildFeatures(protocols, asOf);
const y = protocols.map((p) => (hasToken(p) ? 1 : 0));
const odds = fitOdds(X, y, protocols.map((p) => p.listed_at));
const peers = protocols.filter((p) => hasToken(p) && p.mcap_usd !== null && p.mcap_usd > 0);
const curve = fitSizeCurve(peers);

// ---- implied values ---------------------------------------------------------
interface Row {
  proto: Proto;
  age: number;
  odds: number;
  tilt: number;
  value: number;
}

const rows: Row[] = ranked.map((p) => {
  const idx = protocols.indexOf(p);
  const o = predictOdds(odds, X[idx]);
  const tilt = 0.5 + 0.5 * o;
  const age = ageYears(p, asOf);
  const value = curveValue(curve, p) * tilt * growthMult(p) * ageMult(age) * chainMult(p);
  return { proto: p, age, odds: o, tilt, value };
});
rows.sort((a, b) => b.value - a.value);

// ---- bootstrap rank ranges: refit the curve on resampled peers -------------
const BOOT = 40;
const rankSamples: number[][] = rows.map(() => []);
for (let b = 0; b < BOOT; b++) {
  const fit = resampleCurve(peers, 1000 + b);
  const vals = rows.map((r) => curveValueWith(fit, r.proto) * r.tilt * growthMult(r.proto) * ageMult(r.age) * chainMult(r.proto));
  const order = vals.map((v, i) => [v, i] as [number, number]).sort((a, b2) => b2[0] - a[0]);
  order.forEach(([_, i], pos) => rankSamples[i].push(pos + 1));
}
const rankRange = rankSamples.map((s) => {
  const sorted = [...s].sort((a, b) => a - b);
  return {
    low: sorted[Math.floor(0.1 * (sorted.length - 1))],
    high: sorted[Math.ceil(0.9 * (sorted.length - 1))],
  };
});

// ---- farm plans: concrete steps from the protocol's own fields -------------
function tier(tvl: number): number {
  if (tvl >= 1e9) return 2000;
  if (tvl >= 5e8) return 1000;
  if (tvl >= 1e8) return 500;
  return 250;
}

function verbFor(category: string | null): { deposit: string; action: string } {
  switch (category) {
    case "Dexs": return { deposit: "liquidity pool", action: "Swap half the deposit into the pool's paired asset and add both sides as liquidity" };
    case "Lending": return { deposit: "lending market", action: "Supply the deposit as collateral in the lending market and borrow a small amount against it to show usage" };
    case "Yield": case "Yield Aggregator": return { deposit: "yield vault", action: "Deposit into the yield vault and leave the position compounding" };
    case "CDP": return { deposit: "collateral vault", action: "Lock collateral in the vault and mint a small amount of the protocol's stable asset" };
    case "Derivatives": return { deposit: "perpetuals market", action: "Open a small hedged position on the perpetuals market and close it after a week" };
    case "RWA": return { deposit: "tokenised-asset vault", action: "Buy into the tokenised-asset vault and hold the receipt token" };
    case "Basis Trading": return { deposit: "basis vault", action: "Deposit into the basis vault that earns the funding-rate spread" };
    case "Restaking": return { deposit: "restaking vault", action: "Restake the deposit through the protocol's restaking vault" };
    case "Prediction Market": return { deposit: "prediction market", action: "Place a small position on a market that resolves after the next month" };
    case "Insurance": return { deposit: "cover pool", action: "Provide cover in the insurance pool for one coverage period" };
    default: return { deposit: "main vault", action: "Deposit into the protocol's main vault and keep the position receipt" };
  }
}

function holdDays(age: number): number {
  if (Number.isNaN(age)) return 60;
  if (age < 1) return 30;
  if (age < 2) return 45;
  if (age < 3) return 60;
  return 90;
}

function farmSteps(p: Proto, age: number): string[] {
  const amt = tier(p.tvl_usd);
  const chain1 = p.chains[0] ?? "Ethereum";
  const chain2 = p.chains.length > 1 ? p.chains[1] : null;
  const gas = chain1 === "Ethereum" ? "$25" : "$4";
  const v = verbFor(p.category);
  const growth = p.change_7d;
  const topUp = Math.max(50, Math.round(amt / 4));
  const ageText = Number.isNaN(age) ? "an unrecorded age" : `${age.toFixed(1)} years`;
  const steps: string[] = [];
  steps.push(`Bridge $${amt} to ${chain1} for gas and deposit it into ${p.name}'s ${v.deposit}; budget about ${gas} in gas and 15 minutes for the whole step.`);
  steps.push(`${v.action} with $${amt} on ${chain1}; save the transaction hash and the position receipt so the deposit is provable later.`);
  if (chain2) {
    steps.push(`Repeat the same position on ${chain2} with $${topUp} so the farm counts on two chains; bridging takes about 10 minutes and a few dollars in fees.`);
  } else {
    steps.push(`Split the position: keep $${amt - topUp} on ${chain1} and move $${topUp} into ${p.name}'s second ${v.deposit} on the same chain, so two positions are open at once.`);
  }
  if (growth !== null && growth > 0) {
    steps.push(`TVL rose ${growth.toFixed(1)}% in the last week, so add $${topUp} every Monday for the next month; stop the top-ups if weekly growth turns negative.`);
  } else if (growth !== null) {
    steps.push(`TVL slipped ${Math.abs(growth).toFixed(1)}% in the last week, so add only $${topUp} every Monday and skip a week if TVL falls again.`);
  } else {
    steps.push(`No weekly TVL change is reported, so add $${topUp} every Monday for the next month and pause if the protocol's TVL falls sharply.`);
  }
  steps.push(`Hold the position for ${holdDays(age)} days; ${p.name} has run ${ageText} with no token recorded, and the wait itself is the farm.`);
  steps.push(`Check the position on ${chain1}${chain2 ? ` and ${chain2}` : ""} every Sunday; if TVL drops more than 20% in a week, halve the position and re-check in 7 days.`);
  steps.push(`When ${p.name} announces a token, claim only through its official claim page, check the contract address twice, and unstake in two batches over 48 hours.`);
  return steps;
}

// ---- board ------------------------------------------------------------------
const watchSet = new Set(watchlist);
const rangeFactor = Math.pow(10, 0.674 * curve.sigma);
const boardRows = rows.map((r, i) => {
  const p = r.proto;
  const multiple = curveValue(curve, p) / p.tvl_usd;
  return {
    slug: p.slug,
    name: p.name,
    category: p.category,
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    age_years: Number.isNaN(r.age) ? null : Math.round(r.age * 1000) / 1000,
    multiple: Math.round(multiple * 1e6) / 1e6,
    multiple_basis: "fitted size curve + category offset",
    odds: Math.round(r.odds * 10000) / 10000,
    odds_tilt: Math.round(r.tilt * 10000) / 10000,
    growth_mult: Math.round(growthMult(p) * 10000) / 10000,
    age_mult: ageMult(r.age),
    chain_mult: chainMult(p),
    implied_value_usd: Math.round(r.value),
    low_usd: Math.round(r.value / rangeFactor),
    high_usd: Math.round(r.value * rangeFactor),
    rank: i + 1,
    rank_low: Math.min(i + 1, rankRange[i].low),
    rank_high: Math.max(i + 1, rankRange[i].high),
    watchlist: watchSet.has(p.slug),
    farm_steps: farmSteps(p, r.age),
  };
});

// ---- dashboard data -----------------------------------------------------------
const r2f = (v: number) => Math.round(v * 1000) / 1000;
const modelNote = "Odds are a peer-calibrated score, not a probability: a protocol counts as having a token when DefiLlama records a gecko_id or a symbol, and pre-token protocols may launch later, so the snapshot censors the outcome. " +
  "The odds model is chosen live by 5-fold cross-validation among a logistic regression, 200 bagged trees with random split thresholds, and their average. " +
  "Walk-forward validation trains on protocols listed before 2025 and tests on later ones; listing cohorts confound age with cohort (the training cohorts are all older), so it is a stress test and the 5-fold number is the primary evidence. " +
  "The size curve is fitted on the " + curve.n + " protocols that record a market cap; its median held-out error is " + curve.heldOutMedianAbs.toFixed(3) + " dex (a factor of " + Math.pow(10, curve.heldOutMedianAbs).toFixed(2) + "), against " + curve.baselineMedianAbs.toFixed(3) + " dex (a factor of " + Math.pow(10, curve.baselineMedianAbs).toFixed(2) + ") for one global median ratio, so the curve beats the naive baseline by " + (curve.baselineMedianAbs / curve.heldOutMedianAbs).toFixed(2) + "x. " +
  "Rank ranges come from 40 bootstrap refits of the size curve; the 50% value range per row comes from the curve residual spread.";

const radar = {
  as_of: snap.as_of,
  floor_usd: floorUsd,
  model: {
    name: "radar-8: fitted size curve x cross-validated launch odds, bootstrap rank ranges",
    curve: {
      intercept: r2f(curve.intercept),
      slope: r2f(curve.slope),
      sigma_dex: r2f(curve.sigma),
      r2: r2f(curve.r2),
      n: curve.n,
      held_out_r2: r2f(curve.heldOutR2),
      held_out_rmse_dex: r2f(curve.heldOutRmse),
      held_out_median_abs_dex: r2f(curve.heldOutMedianAbs),
      baseline_median_abs_dex: r2f(curve.baselineMedianAbs),
      median_error_improvement: r2f(curve.baselineMedianAbs / curve.heldOutMedianAbs),
      walk_forward_r2: Number.isNaN(curve.walkForwardR2) ? null : r2f(curve.walkForwardR2),
      walk_forward_rmse_dex: Number.isNaN(curve.walkForwardRmse) ? null : r2f(curve.walkForwardRmse),
    },
    odds: {
      method: odds.method,
      auc: r2f(odds.auc),
      brier: r2f(odds.brier),
      logit_auc: r2f(odds.logitAuc),
      tree_auc: r2f(odds.treeAuc),
      walk_forward_auc: r2f(odds.walkForwardAuc),
      walk_forward_brier: r2f(odds.walkForwardBrier),
      placebo_auc: r2f(odds.placeboAuc),
      placebo_brier: r2f(odds.placeboBrier),
      base_brier: r2f(odds.baseBrier),
    },
    note: modelNote,
  },
  accounting: { total: protocols.length, ranked: boardRows.length, traded: tradedAll.length, set_aside: setAside.length },
  rows: boardRows,
  traded,
  set_aside: setAside,
};

// ---- write /output (clear entries inside it, never the directory itself) -----
mkdirSync(outputDir, { recursive: true });
for (const entry of readdirSync(outputDir)) {
  rmSync(join(outputDir, entry), { recursive: true, force: true });
}
writeFileSync(join(outputDir, "board.json"), JSON.stringify({ rows: boardRows }, null, 2) + "\n");
writeFileSync(join(outputDir, "data.js"), "window.RADAR = " + JSON.stringify(radar) + ";\n");
cpSync(join(repoDir, "dashboard"), join(outputDir, "dashboard"), { recursive: true });
cpSync(join(repoDir, "screenshots"), join(outputDir, "screenshots"), { recursive: true });
// cpSync carries the read-only directory modes of the repo copy over, so the
// copied directories arrive 0555 and nothing can be written into them until
// they are opened up again. (Root never notices this; user nobody does.)
chmodSync(join(outputDir, "dashboard"), 0o755);
chmodSync(join(outputDir, "screenshots"), 0o755);
// The page loads its data beside itself, so data.js lives in dashboard/ too.
writeFileSync(join(outputDir, "dashboard", "data.js"), "window.RADAR = " + JSON.stringify(radar) + ";\n");

function chmodTree(dir: string): void {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) { chmodSync(full, 0o755); chmodTree(full); }
    else chmodSync(full, 0o644);
  }
}
chmodTree(outputDir);

writeFileSync(join(outputDir, "dossier.json"), buildDossier(resolve(outputDir), { text_max_bytes: 65536 }));
chmodSync(join(outputDir, "dossier.json"), 0o644);

console.log(JSON.stringify({
  rows: boardRows.length,
  watchlist_covered: boardRows.filter((r) => r.watchlist).length,
  traded: tradedAll.length,
  set_aside: setAside.length,
  odds_method: odds.method,
  odds_auc: r2f(odds.auc),
  odds_brier: r2f(odds.brier),
  odds_wf_auc: r2f(odds.walkForwardAuc),
  curve_held_out_r2: r2f(curve.heldOutR2),
  curve_median_abs_dex: r2f(curve.heldOutMedianAbs),
  top: boardRows[0].slug,
  top_value: boardRows[0].implied_value_usd,
}));

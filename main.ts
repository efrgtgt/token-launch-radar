// Token launch radar: read the sealed snapshot, fit the model from it,
// score it, write the board, the dashboard data, the dashboard itself
// and the dossier. Standard library only, Node 22. Runs the same way
// twice, byte for byte: nothing here reads the clock or the network, and
// every fit is deterministic (fixed fold order, fixed placebo seeds).
//
// Usage, from the repository root:
//   MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
// In the grader the input is /input/snapshot.json and the output is
// /output, which are the defaults when no flag or variable is given.
//
// The output directory is a mount point in the grader: this program never
// removes, renames or chmods it, only the entries inside it.

import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { buildDossier } from './vendor/makefun-board.ts';
import {
  ageYears,
  fitOdds,
  fitSizeCurve,
  isEligible,
  scoreBoard,
  setAsideReason,
  validateSizeCurve,
  type Snapshot,
} from './lib/model.ts';

function clearInside(dir: string): void {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir)) {
    rmSync(join(dir, entry), { recursive: true, force: true });
  }
}

function fixModes(dir: string): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) {
      chmodSync(p, 0o755);
      fixModes(p);
    } else if (entry.isFile()) {
      chmodSync(p, 0o644);
    }
  }
}

function main(): void {
  const args = process.argv.slice(2);
  const inputFlag = args.indexOf('--input');
  let inputPath = '/input/snapshot.json';
  if (inputFlag >= 0) inputPath = args[inputFlag + 1]!;
  else if (process.env.MAKEFUN_INPUT) inputPath = process.env.MAKEFUN_INPUT;
  else if (process.env.MAKEFUN_INPUT_DIR) inputPath = join(process.env.MAKEFUN_INPUT_DIR, 'snapshot.json');
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const root = new URL('.', import.meta.url).pathname;

  const snap = JSON.parse(readFileSync(inputPath, 'utf8')) as Snapshot;
  const asOf = new Date(`${snap.as_of}T00:00:00Z`);

  const growths = snap.protocols.map((p) => p.change_7d).filter((v): v is number => v !== null);
  growths.sort((a, b) => a - b);
  const medGrowth = growths[Math.floor(growths.length / 2)]!;
  const ages = snap.protocols.map((p) => ageYears(p, asOf)).filter((v): v is number => v !== null);
  ages.sort((a, b) => a - b);
  const medAge = ages[Math.floor(ages.length / 2)]!;

  const live = snap.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const curve = fitSizeCurve(live);
  const curveValidation = validateSizeCurve(live);
  curve.held_out_r2 = Math.round(curveValidation.r2 * 1000) / 1000;
  curve.held_out_rmse = Math.round(curveValidation.rmse * 1000) / 1000;
  const odds = fitOdds(snap.protocols, asOf, medGrowth, medAge);

  const rows = scoreBoard(snap, curve, odds, medGrowth, medAge);

  const traded = snap.protocols
    .filter((p) => p.gecko_id !== null || p.symbol !== null)
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0))
    .slice(0, 30)
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category ?? 'Uncategorised', tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd }));
  const setAside = snap.protocols
    .filter((p) => (p.gecko_id === null && p.symbol === null) && !isEligible(p))
    .sort((a, b) => b.tvl_usd - a.tvl_usd)
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category ?? 'Uncategorised', tvl_usd: p.tvl_usd, reason: setAsideReason(p) }));
  const accounting = {
    total: snap.protocols.length,
    ranked: rows.length,
    traded: snap.protocols.filter((p) => p.gecko_id !== null || p.symbol !== null).length,
    set_aside: setAside.length,
  };

  clearInside(outputDir);
  mkdirSync(join(outputDir, 'dashboard'), { recursive: true });
  mkdirSync(join(outputDir, 'screenshots'), { recursive: true });

  writeFileSync(join(outputDir, 'board.json'), JSON.stringify({ rows }, null, 2), 'utf8');
  const pageData = {
    as_of: snap.as_of,
    floor_usd: snap.floor_usd,
    model: {
      name: 'radar-6: fitted size curve x peer-calibrated launch odds',
      curve: {
        intercept: Math.round(curve.intercept * 10000) / 10000,
        slope: Math.round(curve.slope * 10000) / 10000,
        sigma_dex: Math.round(curve.sigma * 1000) / 1000,
        r2: Math.round(curve.r2 * 1000) / 1000,
        n: curve.n,
        held_out_r2: curve.held_out_r2,
        held_out_rmse_dex: curve.held_out_rmse,
      },
      odds: {
        auc: Math.round(odds.auc * 1000) / 1000,
        brier: Math.round(odds.brier * 1000) / 1000,
        placebo_auc: Math.round(odds.placebo_auc * 1000) / 1000,
        placebo_brier: Math.round(odds.placebo_brier * 1000) / 1000,
        base_brier: Math.round(odds.base_brier * 1000) / 1000,
        features: odds.features,
      },
      note: 'Odds are a peer-calibrated score, not a probability: pre-token protocols may launch later, so the snapshot censors the outcome. The 50% range per row comes from the size curve residual spread.',
    },
    accounting,
    rows,
    traded,
    set_aside: setAside,
  };
  writeFileSync(join(outputDir, 'data.js'), `window.RADAR = ${JSON.stringify(pageData)};\n`, 'utf8');

  const dashSrc = join(root, 'dashboard');
  for (const name of readdirSync(dashSrc)) {
    cpSync(join(dashSrc, name), join(outputDir, 'dashboard', name));
  }
  const shotsSrc = join(root, 'screenshots');
  for (const name of readdirSync(shotsSrc)) {
    cpSync(join(shotsSrc, name), join(outputDir, 'screenshots', name));
  }

  fixModes(outputDir);
  const dossier = buildDossier(outputDir, { text_max_bytes: 65536 });
  writeFileSync(join(outputDir, 'dossier.json'), dossier, 'utf8');
  chmodSync(join(outputDir, 'dossier.json'), 0o644);
}

main();

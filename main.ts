// Token launch radar: read the sealed snapshot, score it, write the
// board, the dashboard data, the dashboard itself and the dossier.
// Standard library only, Node 22. Runs the same way twice, byte for
// byte, because nothing here reads the clock or the network: the only
// date in the output is the snapshot's own as_of.
//
// Usage, from the repository root:
//   MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
// In the grader the input is /input/snapshot.json and the output is
// /output, which are the defaults when no flag or variable is given.
//
// The output directory is a mount point in the grader: this program
// never removes, renames or chmods the output directory itself. It
// clears only the entries inside it, then writes fresh files, and it
// chmods every file it leaves to 0644 and every directory to 0755, so
// the grader can read them as another user.

import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { scoreBoard, type Snapshot } from "./lib/model.ts";
import { buildDossier } from "./vendor/makefun-board.ts";

function flagValue(argv: string[], flag: string): string | null {
  const i = argv.indexOf(flag);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : null;
}

function clearInside(dir: string): void {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir)) {
    rmSync(join(dir, entry), { recursive: true, force: true });
  }
}

function fixModes(dir: string): void {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      chmodSync(path, 0o755);
      fixModes(path);
    } else {
      chmodSync(path, 0o644);
    }
  }
}

const inputPath =
  flagValue(process.argv.slice(2), "--input") ??
  join(process.env.MAKEFUN_INPUT_DIR ?? "/input", "snapshot.json");
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
const repoDir = new URL(".", import.meta.url).pathname;

const snapshot = JSON.parse(
  readFileSync(inputPath, "utf8"),
) as Snapshot;
const { rows, stats } = scoreBoard(snapshot);
const rankedRows = rows.map((row, position) => ({ ...row, rank: position + 1 }));

clearInside(outputDir);
mkdirSync(outputDir, { recursive: true });
mkdirSync(join(outputDir, "dashboard"), { recursive: true });
mkdirSync(join(outputDir, "screenshots"), { recursive: true });

const board = { as_of: stats.as_of, rows: rankedRows };
const boardText = JSON.stringify(board, null, 2) + "\n";
writeFileSync(join(outputDir, "board.json"), boardText, "utf8");

const pageRows = rankedRows.map((r) => ({
  slug: r.slug,
  name: r.name,
  category: r.category,
  chains: r.chains,
  tvl: r.tvl_usd,
  change7d: r.change_7d,
  ageYears: r.age_years,
  multiple: r.multiple,
  multipleBasis: r.multiple_basis,
  growth: r.growth_mult,
  ageMult: r.age_mult,
  chainMult: r.chain_mult,
  implied: r.implied_value_usd,
  watchlist: r.watchlist,
  steps: r.farm_steps,
  rank: r.rank,
}));
const dataText =
  "window.RADAR = " +
  JSON.stringify(
    {
      asOf: stats.as_of,
      floor: stats.floor_usd,
      watchlistTotal: stats.watchlist_total,
      watchlistCovered: stats.watchlist_covered,
      rows: pageRows.length,
      belowFloor: stats.below_floor,
      aboveFloor: stats.above_floor_non_watchlist,
      setAside: stats.live_token_set_aside,
      rowsData: pageRows,
    },
    null,
    2,
  ) +
  ";\n";
writeFileSync(join(outputDir, "data.js"), dataText, "utf8");

for (const name of readdirSync(join(repoDir, "dashboard"))) {
  cpSync(join(repoDir, "dashboard", name), join(outputDir, "dashboard", name));
}
for (const name of readdirSync(join(repoDir, "screenshots"))) {
  cpSync(
    join(repoDir, "screenshots", name),
    join(outputDir, "screenshots", name),
  );
}

fixModes(outputDir);
const dossier = buildDossier(outputDir, { text_max_bytes: 65536 });
writeFileSync(join(outputDir, "dossier.json"), dossier);
chmodSync(join(outputDir, "dossier.json"), 0o644);

console.log(
  `Token Radar: ${rows.length} rows, watchlist ${stats.watchlist_covered}/${stats.watchlist_total}, ` +
    `top ${rows[0].name} $${rows[0].implied_value_usd.toLocaleString("en-US")}`,
);

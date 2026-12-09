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
// The output directory itself is never removed, renamed or chmodded:
// in the grader it is a mount point the program does not own, so this
// program clears only the entries inside it. Everything it leaves
// there is readable by any user (files 0644, directories 0755).

import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { scoreBoard, type Snapshot } from "./lib/model.ts";
import { buildDossier } from "./vendor/makefun-board.ts";

function argValue(flag: string): string | null {
  const index = process.argv.indexOf(flag);
  return index >= 0 && index + 1 < process.argv.length
    ? process.argv[index + 1]
    : null;
}

function inputPath(): string {
  const fromFlag = argValue("--input");
  if (fromFlag !== null) return fromFlag;
  if (process.env.MAKEFUN_INPUT) return process.env.MAKEFUN_INPUT;
  if (process.env.MAKEFUN_INPUT_DIR) {
    return join(process.env.MAKEFUN_INPUT_DIR, "snapshot.json");
  }
  return "/input/snapshot.json";
}

function outputDir(): string {
  return process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
}

// Clear only the entries inside a directory, never the directory
// itself: removing /output in the grader fails, because it is a mount
// point owned by root.
function clearInside(dir: string): void {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir)) {
    rmSync(join(dir, entry), { recursive: true, force: true });
  }
}

// Every file the grader reads must be readable by any user, and every
// directory enterable by any user, from the moment it is made: files
// copied out of the read-only repository arrive mode 0444.
function fixModes(dir: string): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      chmodSync(path, 0o755);
      fixModes(path);
    } else {
      chmodSync(path, 0o644);
    }
  }
}

function main(): void {
  const snapshot = JSON.parse(
    readFileSync(inputPath(), "utf8"),
  ) as Snapshot;
  const board = scoreBoard(snapshot);

  const rankedRows = board.rows.map((row, index) => ({
    ...row,
    rank: index + 1,
  }));

  const out = outputDir();
  clearInside(out);
  mkdirSync(out, { recursive: true });
  mkdirSync(join(out, "dashboard"), { recursive: true });
  mkdirSync(join(out, "screenshots"), { recursive: true });

  writeFileSync(
    join(out, "board.json"),
    JSON.stringify({ rows: rankedRows }, null, 2) + "\n",
    "utf8",
  );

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
    rank: r.rank,
    steps: r.farm_steps,
  }));
  const radar = {
    asOf: board.asOf,
    floor: board.floor,
    watchlistTotal: board.watchlistTotal,
    watchlistCovered: board.watchlistCovered,
    rows: rankedRows.length,
    belowFloor: board.belowFloor,
    aboveFloor: board.aboveFloor,
    setAside: board.setAside,
    rowsData: pageRows,
  };
  writeFileSync(
    join(out, "data.js"),
    "window.RADAR = " + JSON.stringify(radar, null, 2) + ";\n",
    "utf8",
  );

  const here = new URL(".", import.meta.url).pathname;
  for (const name of readdirSync(join(here, "dashboard"))) {
    cpSync(join(here, "dashboard", name), join(out, "dashboard", name));
  }
  for (const name of readdirSync(join(here, "screenshots"))) {
    cpSync(join(here, "screenshots", name), join(out, "screenshots", name));
  }
  fixModes(out);

  const dossier = buildDossier(out, { text_max_bytes: 65536 });
  writeFileSync(join(out, "dossier.json"), dossier, "utf8");
  chmodSync(join(out, "dossier.json"), 0o644);
}

main();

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
import { buildDossier } from "./vendor/makefun-board.ts";
import { describeAge, describeMoney, scoreBoard } from "./lib/model.ts";
import type { SnapshotFile } from "./lib/model.ts";

function flagValue(argv: string[], name: string): string | null {
  const at = argv.indexOf(name);
  if (at >= 0 && at + 1 < argv.length) return argv[at + 1];
  const prefixed = argv.find((a) => a.startsWith(name + "="));
  if (prefixed) return prefixed.slice(name.length + 1);
  return null;
}

function main(): void {
  const argv = process.argv.slice(2);
  const inputPath =
    flagValue(argv, "--input") ??
    process.env.MAKEFUN_INPUT ??
    "/input/snapshot.json";
  const outputDir =
    process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
  const repoRoot = new URL(".", import.meta.url).pathname;

  const snapshot = JSON.parse(
    readFileSync(inputPath, "utf8"),
  ) as SnapshotFile;
  const rows = scoreBoard(snapshot);
  const watchCount = rows.filter((r) => r.watchlist).length;
  const belowFloor = rows.filter(
    (r) => !r.watchlist && r.tvl_usd < snapshot.floor_usd,
  ).length;
  const liveSetAside = snapshot.protocols.filter(
    (p) => p.gecko_id !== null || p.symbol !== null,
  ).length;

  // The board file: one row per ranked protocol, rank 1 first, with
  // the farm plan and the model breakdown beside each implied value,
  // so the page can show its working without recomputing anything.
  const board = {
    as_of: snapshot.as_of,
    model: "radar-3",
    rows: rows.map((r, index) => ({
      slug: r.slug,
      name: r.name,
      rank: index + 1,
      implied_value_usd: r.implied_value_usd,
      farm_steps: r.farm_steps,
      category: r.category,
      chains: r.chains,
      tvl_usd: r.tvl_usd,
      change_7d: r.change_7d,
      age_days: r.age_days,
      age_label: describeAge(r.age_days),
      watchlist: r.watchlist,
      multiple: Number(r.multiple.toFixed(4)),
      multiple_basis: r.multiple_basis,
      growth_factor: Number(r.growth_factor.toFixed(4)),
      age_factor: Number(r.age_factor.toFixed(4)),
      chain_factor: Number(r.chain_factor.toFixed(4)),
    })),
  };
  const boardText = JSON.stringify(board);

  // The dashboard data file, beside the page: the same rows, plus the
  // header figures the page prints, so the page never hardcodes them.
  const data = {
    asOf: snapshot.as_of,
    model: "radar-3",
    watchlistCovered: watchCount,
    watchlistTotal: snapshot.watchlist.length,
    rowCount: rows.length,
    belowFloor,
    liveSetAside,
    rows: board.rows,
  };
  const dataText = `window.RADAR = ${JSON.stringify(data)};\n`;

  // Wipe the output directory clean first, so a stale file from an
  // earlier run can never survive into the graded output.
  // The grader's /output is a mount point the program must never remove,
  // rename or chmod itself: clear only the entries inside it instead.
  if (existsSync(outputDir)) {
    for (const name of readdirSync(outputDir)) {
      rmSync(join(outputDir, name), { recursive: true, force: true });
    }
  }
  mkdirSync(outputDir, { recursive: true });
  mkdirSync(join(outputDir, "dashboard"), { recursive: true });
  mkdirSync(join(outputDir, "screenshots"), { recursive: true });

  writeFileSync(join(outputDir, "board.json"), boardText, "utf8");
  writeFileSync(join(outputDir, "data.js"), dataText, "utf8");

  const dashSrc = join(repoRoot, "dashboard");
  for (const name of readdirSync(dashSrc)) {
    cpSync(join(dashSrc, name), join(outputDir, "dashboard", name));
  }
  const shotsSrc = join(repoRoot, "screenshots");
  for (const name of readdirSync(shotsSrc)) {
    cpSync(join(shotsSrc, name), join(outputDir, "screenshots", name));
  }

  // Files copied out of the read-only repo keep mode 0444; the grader
  // reads /output as another user, so make every entry inside it
  // readable: files 0644, directories 0755. Never chmod /output itself.
  const fixModes = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, entry.name);
      if (entry.isDirectory()) {
        chmodSync(p, 0o755);
        fixModes(p);
      } else {
        chmodSync(p, 0o644);
      }
    }
  };
  fixModes(outputDir);
  const dossier = buildDossier(outputDir, { text_max_bytes: 65536 });
  writeFileSync(join(outputDir, "dossier.json"), dossier, "utf8");
  chmodSync(join(outputDir, "dossier.json"), 0o644);

  // A short, deterministic summary on stdout, for the run log.
  const top = rows[0];
  console.log(
    `radar-3: ${rows.length} rows, watchlist ${watchCount}/${snapshot.watchlist.length}, ` +
      `top ${top ? top.name : "none"} ${top ? describeMoney(top.implied_value_usd) : ""}, ` +
      `as of ${snapshot.as_of}`,
  );
}

main();

// Token launch radar: read the sealed snapshot, score it, write the
// board, the dashboard data, the dashboard itself and the dossier.
// Standard library only, Node 22. Runs the same way twice, byte for
// byte, because nothing here reads the clock or the network: the only
// date in the output is the snapshot's own as_of, and every shuffle
// and permutation in the validation is seeded.
//
// Usage, from the repository root:
//   MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
// In the grader the input is /input/snapshot.json and the output is
// /output, which are the defaults when no flag or variable is given.
//
// The output directory is a mount point in the grader: this program
// never removes, renames or chmods the output directory itself. It
// clears only the entries inside it, then writes fresh files, and
// chmods every file it leaves to 0644 and every directory it makes
// to 0755, so the grader can read them as another user.

import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { scoreBoard } from "./lib/model.ts";
import { buildDossier } from "./vendor/makefun-board.ts";

function clearEntriesInside(dir: string): void {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir)) {
    rmSync(join(dir, entry), { recursive: true, force: true });
  }
}

function fixModes(dir: string): void {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    const st = statSync(path);
    if (st.isDirectory()) {
      chmodSync(path, 0o755);
      fixModes(path);
    } else {
      chmodSync(path, 0o644);
    }
  }
}

function main(): void {
  const args = process.argv.slice(2);
  let inputPath =
    process.env.MAKEFUN_INPUT ??
    (process.env.MAKEFUN_INPUT_DIR ? join(process.env.MAKEFUN_INPUT_DIR, "snapshot.json") : "/input/snapshot.json");
  const flagAt = args.indexOf("--input");
  if (flagAt >= 0 && args[flagAt + 1]) inputPath = args[flagAt + 1];
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";
  const repoRoot = dirname(fileURLToPath(import.meta.url));

  const snapshot = JSON.parse(readFileSync(inputPath, "utf8"));
  const result = scoreBoard(snapshot);

  clearEntriesInside(outputDir);
  mkdirSync(outputDir, { recursive: true });
  mkdirSync(join(outputDir, "dashboard"), { recursive: true });
  mkdirSync(join(outputDir, "screenshots"), { recursive: true });

  const board = { rows: result.rows };
  writeFileSync(join(outputDir, "board.json"), JSON.stringify(board, null, 2) + "\n", "utf8");

  const data = {
    as_of: snapshot.as_of,
    floor_usd: snapshot.floor_usd,
    model: result.model,
    accounting: result.accounting,
    rows: result.rows,
    traded: result.traded,
    set_aside: result.setAside,
  };
  writeFileSync(join(outputDir, "data.js"), `window.RADAR = ${JSON.stringify(data)};\n`, "utf8");

  for (const name of readdirSync(join(repoRoot, "dashboard"))) {
    cpSync(join(repoRoot, "dashboard", name), join(outputDir, "dashboard", name));
  }
  for (const name of readdirSync(join(repoRoot, "screenshots"))) {
    cpSync(join(repoRoot, "screenshots", name), join(outputDir, "screenshots", name));
  }

  const dossier = buildDossier(outputDir, { text_max_bytes: 65536 });
  writeFileSync(join(outputDir, "dossier.json"), dossier);

  fixModes(outputDir);
}

main();

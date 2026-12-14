// Freeze a clean, judge-checkable copy of the recorded evidence into
// data/snapshot/ (the live data/*.jsonl stay git-ignored). Public token
// verdicts only: the freeze refuses to write if any local secret value or
// secret-shaped pattern appears in a copied text file, and writes a
// manifest with counts and SHA-256 per file. Nothing is published here —
// this only prepares the local copy; publishing is the owner's decision.
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadSettings } from "./settings.js";
import { buildStaged } from "./staged.js";

const TEXT = ["verdicts.jsonl", "sweeps.jsonl", "alerts.jsonl", "second-looks.jsonl",
  "staged-runs.jsonl", "staged-checks.jsonl", "staged-regrades.jsonl", "scoreboard.json",
  "guard-state.json", "settings.json", "token-icons.json"];
const DIRS = ["token-icons", "token-detail"];

export function freezeSnapshot(root: string) {
  const data = join(root, "data"), out = join(data, "snapshot");
  const secrets = ["COINGECKO_API_KEY", "TELEGRAM_BOT_TOKEN"]
    .map((k) => process.env[k]).filter((v): v is string => Boolean(v && v.length >= 8));
  const scan = (label: string, text: string) => {
    if (secrets.some((v) => text.includes(v)))
      throw new Error(`refusing to freeze: a local secret value appears in ${label}`);
    if (/x-cg-[a-z-]*api-key|COINGECKO_API_KEY|TELEGRAM_BOT_TOKEN|CG-[A-Za-z0-9]{16,}/.test(text))
      throw new Error(`refusing to freeze: secret-shaped pattern in ${label}`);
  };
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const files: { path: string; bytes: number; sha256: string }[] = [];
  const record = (rel: string) => {
    const bytes = readFileSync(join(out, rel));
    files.push({ path: rel, bytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex") });
  };
  for (const name of TEXT) {
    if (!existsSync(join(data, name))) continue;
    scan(name, readFileSync(join(data, name), "utf8"));
    cpSync(join(data, name), join(out, name)); record(name);
  }
  for (const dir of DIRS) {
    if (!existsSync(join(data, dir))) continue;
    cpSync(join(data, dir), join(out, dir), { recursive: true });
    for (const name of readdirSync(join(out, dir)).sort()) {
      if (!statSync(join(out, dir, name)).isFile()) continue;
      if (name.endsWith(".json")) scan(`${dir}/${name}`, readFileSync(join(out, dir, name), "utf8"));
      record(`${dir}/${name}`);
    }
  }
  // The static one-file snapshot reads the staged lane from exactly this
  // embedded payload — the same object GET /api/staged returns, built by
  // the same function from the same append-only records, never a second
  // hand-shaped copy. "<" is escaped so token names cannot close a script.
  const stagedScript = "window.__STATIC_STAGED__=" +
    JSON.stringify(buildStaged(root, loadSettings(root))).replace(/</g, "\\u003c") + ";\n";
  scan("static-staged.js", stagedScript);
  writeFileSync(join(out, "static-staged.js"), stagedScript);
  record("static-staged.js");
  const lines = (name: string) => existsSync(join(out, name))
    ? readFileSync(join(out, name), "utf8").split("\n").filter(Boolean).length : 0;
  const board = existsSync(join(out, "scoreboard.json"))
    ? JSON.parse(readFileSync(join(out, "scoreboard.json"), "utf8")) : null;
  const manifest = {
    frozenAt: new Date().toISOString(),
    note: "Recorded CoinGecko evidence, copied byte-for-byte from data/. No API key, no bot token, no personal data. Restore for a read-only demo: copy these files back into data/ and run DEMO_READ_ONLY=1 npm run serve.",
    counts: { verdicts: lines("verdicts.jsonl"), sweeps: lines("sweeps.jsonl"),
      guardAlerts: lines("alerts.jsonl"), secondLooks: lines("second-looks.jsonl"),
      stagedChecks: lines("staged-checks.jsonl"), stagedRegrades: lines("staged-regrades.jsonl"),
      scoreboard: board ? { gradedAt: board.gradedAt, verdictsGraded: board.verdictsGraded,
        correct: board.correct, wrong: board.wrong, unresolved: board.unresolved,
        accuracyPct: board.accuracyPct } : null },
    files, attribution: "On-chain data powered by GeckoTerminal (CoinGecko API)",
  };
  writeFileSync(join(out, "MANIFEST.json"), JSON.stringify(manifest, null, 2) + "\n");
  return manifest;
}

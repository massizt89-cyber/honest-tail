// Verdict ledger — the honesty scoreboard's foundation (build order 3 -> 2 -> 1).
// Every verdict is appended, timestamped, with the settings that produced it,
// so stage 2 can re-score each call against what actually happened later.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Evaluation } from "./gates.js";

export interface LedgerEntry {
  ts: string;                 // ISO timestamp of the verdict
  tokenAddress: string; symbol: string; name: string;
  poolAddress: string; dex: string; poolCreatedAt: string;
  verdict: Evaluation["verdict"];
  gates: Evaluation["gates"];
  metrics: Evaluation["metrics"];
  confidence?: Evaluation["confidence"]; // absent on Night 1-2 entries; UI recomputes from gates
  // 11 Dec 2026 adoption fields. Absent on every earlier verdict on
  // purpose: old verdicts are never rewritten, so the UI must print
  // "unknown" for entries without them.
  activity?: Evaluation["activity"];
  stage?: Evaluation["stage"];
  riskLabel?: string;
  presetName: string;
  sources: string[];          // CoinGecko endpoint URLs (no key)
  recheck: null;              // filled by the honesty scoreboard in stage 2
}

export function appendLedger(root: string, entries: LedgerEntry[]): string {
  const dir = join(root, "data");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, "verdicts.jsonl");
  appendFileSync(file, entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
  return file;
}

export function readLedger(root: string): LedgerEntry[] {
  const file = join(root, "data", "verdicts.jsonl");
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split("\n").filter(Boolean)
    .map((l) => JSON.parse(l) as LedgerEntry);
}

// Mature second look (12 Dec 2026, from the trenching-user research).
//
// A verdict is stamped about a minute after launch, when holders, locked
// liquidity and the honeypot flag are mostly not reported yet. Youth blocks
// SAFE as unknown — correctly — but until now nothing ever asked the same
// gates again once the token had lived a while. This does, exactly once per
// pool, at least 15 minutes after the verdict:
//
//   * the original verdict in data/verdicts.jsonl is NEVER rewritten;
//   * the second look is its own timestamped record in
//     data/second-looks.jsonl, judged by the user's current saved gates
//     (the thresholds used are stored in the record) — no line is loosened
//     to manufacture a SAFE, and unknown still blocks SAFE;
//   * the actual check time is printed. Pools judged days ago and checked
//     today say so; nothing is dressed up as an exact 15-minute snapshot;
//   * a pool CoinGecko no longer returns is recorded as poolFound=false
//     with no result, not guessed and not dropped.
//
// Credit fence: the run asks CoinGecko /key first when the plan supports it
// and refuses to start if the remaining monthly credits cannot cover the
// eligible pools. Pool state comes from the multi endpoint (50 pools per
// call, and it carries locked liquidity + launchpad details); token info is
// one call per token, in small batches.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { CoinGecko, Pool, TokenInfo } from "./coingecko.js";
import { evaluate, type Evaluation } from "./gates.js";
import { readLedger, type LedgerEntry } from "./ledger.js";
import type { RadarSettings } from "./settings.js";

export const SECOND_LOOK_MIN_MINUTES = 15;

export interface SecondLook {
  checkedAt: string;
  tokenAddress: string; symbol: string; name: string;
  poolAddress: string; dex: string; poolCreatedAt: string;
  /** The ledger verdict this look belongs to — unchanged by it. */
  verdictTs: string;
  originalVerdict: LedgerEntry["verdict"];
  minutesSinceVerdict: number;
  poolAgeMinutes: number;
  poolFound: boolean;
  /** Same gates, mature data. null only when the pool is gone. */
  result: Evaluation["verdict"] | null;
  gates: Evaluation["gates"];
  metrics: Evaluation["metrics"];
  confidence: Evaluation["confidence"] | null;
  activity: Evaluation["activity"] | null;
  stage: Evaluation["stage"] | null;
  riskLabel: string | null;
  /** Social links as reported at the second look (unverified unless
   *  gtVerified). Counts and flags only; the detail view has the links. */
  socials: { count: number; website: boolean; twitter: boolean;
    telegram: boolean; discord: boolean; gtVerified: boolean } | null;
  gatesUsed: RadarSettings["gates"];
  presetName: string;
  sources: string[];
}

export function readSecondLooks(root: string): SecondLook[] {
  const p = join(root, "data", "second-looks.jsonl");
  if (!existsSync(p)) return [];
  return readFileSync(p, "utf8").split("\n").filter(Boolean)
    .map((l) => JSON.parse(l) as SecondLook);
}

/** Latest second look per pool (the runner writes one per pool, but a
 *  hand-restored file could carry more; latest wins, nothing is hidden). */
export function secondLookByPool(root: string): Map<string, SecondLook> {
  const map = new Map<string, SecondLook>();
  for (const r of readSecondLooks(root)) map.set(r.poolAddress, r);
  return map;
}

export interface SecondLookRun {
  checkedAt: string;
  eligible: number;
  checked: number;
  alreadyChecked: number;
  tooYoung: number;
  poolsTotal: number;
  apiCalls: number;
  creditsBefore: number | null;
  creditsAfter: number | null;
  records: SecondLook[];
}

async function remainingCredits(cg: CoinGecko): Promise<number | null> {
  try {
    const k = await cg.get<{ current_remaining_monthly_calls?: number }>("/key");
    return typeof k.current_remaining_monthly_calls === "number"
      ? k.current_remaining_monthly_calls : null;
  } catch { return null; } // /key is paid-plan only; unknown, not zero
}

export async function runSecondLooks(
  root: string, cg: CoinGecko, s: RadarSettings,
): Promise<SecondLookRun> {
  const startedAt = new Date();
  // Latest verdict per pool is the call a user actually saw; earlier
  // duplicate verdicts for the same pool are not re-fetched separately.
  const latest = new Map<string, LedgerEntry>();
  for (const e of readLedger(root)) latest.set(e.poolAddress, e);
  const done = secondLookByPool(root);
  const minMs = SECOND_LOOK_MIN_MINUTES * 60_000;
  const eligible: LedgerEntry[] = [];
  let alreadyChecked = 0, tooYoung = 0;
  for (const e of latest.values()) {
    if (done.has(e.poolAddress)) { alreadyChecked++; continue; }
    if (startedAt.getTime() - Date.parse(e.ts) >= minMs &&
        startedAt.getTime() - Date.parse(e.poolCreatedAt) >= minMs) eligible.push(e);
    else tooYoung++;
  }
  const base = { eligible: eligible.length, alreadyChecked, tooYoung,
    poolsTotal: latest.size };
  if (!eligible.length)
    return { ...base, checkedAt: startedAt.toISOString(), checked: 0,
      apiCalls: 0, creditsBefore: null, creditsAfter: null, records: [] };

  const needed = eligible.length + Math.ceil(eligible.length / 50) + 2;
  const creditsBefore = await remainingCredits(cg);
  if (creditsBefore !== null && creditsBefore < needed)
    throw new Error(`second look refused: ${creditsBefore} CoinGecko credits ` +
      `remaining, ${needed} needed for ${eligible.length} pools`);
  let apiCalls = creditsBefore === null ? 0 : 1;

  const pools = new Map<string, Pool>();
  for (let i = 0; i < eligible.length; i += 50) {
    const batch = eligible.slice(i, i + 50);
    const { data } = await cg.poolsByAddresses(batch.map((e) => e.poolAddress));
    apiCalls++;
    for (const p of data) pools.set(p.attributes.address, p);
  }
  const infos = new Map<string, TokenInfo | null>();
  for (let i = 0; i < eligible.length; i += 5) {
    await Promise.all(eligible.slice(i, i + 5).map(async (e) => {
      try { infos.set(e.tokenAddress, (await cg.tokenInfo(e.tokenAddress)).data); }
      catch { infos.set(e.tokenAddress, null); } // unknown fields, never invented
      apiCalls++;
    }));
  }

  const checkedAt = new Date();
  const records: SecondLook[] = eligible.map((e) => {
    const pool = pools.get(e.poolAddress) ?? null;
    const info = infos.get(e.tokenAddress) ?? null;
    const ev = pool ? evaluate(pool, info, s, checkedAt) : null;
    const t = info?.attributes;
    const website = Boolean(t?.websites?.some(Boolean));
    const socials = t ? {
      website, twitter: Boolean(t.twitter_handle),
      telegram: Boolean(t.telegram_handle), discord: Boolean(t.discord_url),
      gtVerified: Boolean(t.gt_verified),
      count: [website, t.twitter_handle, t.telegram_handle, t.discord_url]
        .filter(Boolean).length,
    } : null;
    return {
      checkedAt: checkedAt.toISOString(),
      tokenAddress: e.tokenAddress, symbol: e.symbol, name: e.name,
      poolAddress: e.poolAddress, dex: e.dex, poolCreatedAt: e.poolCreatedAt,
      verdictTs: e.ts, originalVerdict: e.verdict,
      minutesSinceVerdict: Math.round((checkedAt.getTime() - Date.parse(e.ts)) / 60_000),
      poolAgeMinutes: Math.round((checkedAt.getTime() - Date.parse(e.poolCreatedAt)) / 60_000),
      poolFound: pool !== null,
      result: ev?.verdict ?? null,
      gates: ev?.gates ?? [], metrics: ev?.metrics ?? {},
      confidence: ev?.confidence ?? null, activity: ev?.activity ?? null,
      stage: ev?.stage ?? null, riskLabel: ev?.riskLabel ?? null,
      socials, gatesUsed: s.gates, presetName: s.presetName,
      sources: [
        cg.sourceUrl(`/onchain/networks/solana/pools/multi/${e.poolAddress}`),
        cg.sourceUrl(`/onchain/networks/solana/tokens/${e.tokenAddress}/info`),
      ],
    };
  });
  mkdirSync(join(root, "data"), { recursive: true });
  appendFileSync(join(root, "data", "second-looks.jsonl"),
    records.map((r) => JSON.stringify(r)).join("\n") + "\n");
  const creditsAfter = creditsBefore === null ? null : await remainingCredits(cg);
  if (creditsAfter !== null) apiCalls++;
  return { ...base, checkedAt: checkedAt.toISOString(), checked: records.length,
    apiCalls, creditsBefore, creditsAfter, records };
}

/** Measured summary for the website/README: what changed, and exactly what
 *  still blocks SAFE. Recomputed from the records, never hand-typed. */
export function secondLookSummary(root: string) {
  const rows = [...secondLookByPool(root).values()];
  const byResult: Record<string, number> = {};
  const transitions: Record<string, number> = {};
  const unknownGates: Record<string, number> = {};
  const failedGates: Record<string, number> = {};
  for (const r of rows) {
    const key = r.result ?? "POOL_GONE";
    byResult[key] = (byResult[key] ?? 0) + 1;
    const tr = `${r.originalVerdict} -> ${key}`;
    transitions[tr] = (transitions[tr] ?? 0) + 1;
    for (const g of r.gates) {
      if (g.result === "unknown") unknownGates[g.gate] = (unknownGates[g.gate] ?? 0) + 1;
      if (g.result === "fail") failedGates[g.gate] = (failedGates[g.gate] ?? 0) + 1;
    }
  }
  const known = (k: string) => rows.filter((r) => r.metrics[k] !== null &&
    r.metrics[k] !== undefined).length;
  return {
    checked: rows.length,
    lastCheckedAt: rows.length
      ? rows.map((r) => r.checkedAt).sort()[rows.length - 1] : null,
    minMinutesSinceVerdict: rows.length
      ? Math.min(...rows.map((r) => r.minutesSinceVerdict)) : null,
    maxMinutesSinceVerdict: rows.length
      ? Math.max(...rows.map((r) => r.minutesSinceVerdict)) : null,
    byResult, transitions, unknownGates, failedGates,
    changed: rows.filter((r) => r.result !== null && r.result !== r.originalVerdict).length,
    poolGone: rows.filter((r) => !r.poolFound).length,
    holdersKnown: known("holderCount"),
    top10Known: known("top10HolderPct"),
    lockedKnown: known("lockedLiquidityPct"),
    honeypotUnknown: rows.filter((r) => r.poolFound &&
      (r.metrics.isHoneypot === "unknown" || r.metrics.isHoneypot == null)).length,
    rule: `one second look per pool, at least ${SECOND_LOOK_MIN_MINUTES} minutes ` +
      "after the verdict, same saved gates, original verdict never rewritten; " +
      "unknown still blocks SAFE",
  };
}

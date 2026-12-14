// The 15-minute staged screen (12 Dec 2026, owner order).
//
// Why it exists, measured from our own book: 108 verdicts were all stamped
// 0.1-2.9 minutes after launch, when holders, top-10 and locked liquidity
// were reported 0/108 and the honeypot flag was "unknown" 108/108. Youth
// correctly blocks SAFE, but a single minute-one verdict also cannot say
// which pools ever came alive. This lane follows the SAME new pools at five
// timed checks (0-1, 1-3, 3-5, 5-10, 10-15 minutes) and lets the evidence
// arrive in the order it actually arrives:
//
//   * minute 0-1 rejects only proven hard danger (a reported honeypot or
//     live mint/freeze authority, a developer holding >=20%, a gone pool).
//     Missing data is never danger;
//   * an EARLY_CANDIDATE is possible from the 3-5 minute check. It is a
//     risky early lane, explicitly NOT SAFE and not a buy recommendation.
//     The SAFE gates in gates.ts are not loosened and this engine never
//     issues SAFE; its top label is PASSED_EARLY;
//   * missing data lowers the 0-100 evidence confidence and is printed as
//     unknown. It does not by itself eliminate a token, and it keeps
//     blocking SAFE in the verdict ledger;
//   * thresholds were fixed BEFORE the first live run, from the 108-verdict
//     book, the 100-pool mature second look and the 12 Dec trenching-user
//     research (build notes, 12 Dec 2026). They are not lowered after a run
//     to manufacture a pass. Zero passes is a valid result;
//   * bundle/sniper/insider claims are NOT made: CoinGecko trades carry a
//     second timestamp, a wallet and a volume, not a slot or a funder, so a
//     shared second does not prove one owner. What is scored is measured
//     single-wallet dependence of buy volume, with its denominator printed;
//   * outside-pool holder distribution is scored ONLY when our exact pool
//     address appears in CoinGecko's Beta top-holder list. Measured on 52
//     cached tokens it appeared 29 times, while other lists carried an
//     unlabelled 84% holder or separate "Pool Authority" rows — so when the
//     pool account cannot be identified for certain, the distribution is
//     unknown, never guessed. A public Solana RPC test on 12 Dec read one
//     mint's authorities correctly and then hit HTTP 429; that provider was
//     stopped, not chased through another endpoint, and no half-tested RPC
//     lane is shipped here.
//
// Records are append-only and timestamped (data/staged-runs.jsonl,
// data/staged-checks.jsonl, data/staged-regrades.jsonl), one check per
// runId+pool+stage, so a run can be resumed idempotently. The 108-verdict
// ledger and the honesty scoreboard are never touched.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { addrOf, type CoinGecko, type Pool, type TokenInfo } from "./coingecko.js";
import { evaluate } from "./gates.js";
import { classifyOutcome } from "./scoreboard.js";
import type { RadarSettings } from "./settings.js";

export type StageId = "s0" | "s1" | "s3" | "s5" | "s10";
export type StagedState = "WATCHING" | "EARLY_CANDIDATE" | "ELIMINATED"
  | "PASSED_EARLY" | "INSUFFICIENT_EVIDENCE";

export const STAGED_STAGES: { id: StageId; targetMinutes: number;
  windowMinutes: [number, number] }[] = [
  { id: "s0", targetMinutes: 0, windowMinutes: [0, 1] },
  { id: "s1", targetMinutes: 2, windowMinutes: [1, 3] },
  { id: "s3", targetMinutes: 4, windowMinutes: [3, 5] },
  { id: "s5", targetMinutes: 7.5, windowMinutes: [5, 10] },
  { id: "s10", targetMinutes: 12.5, windowMinutes: [10, 15] },
];

export const STAGED_DISCLAIMER =
  "A risky early lane, not SAFE and not a buy recommendation. The same new " +
  "pools are checked at 0-1, 1-3, 3-5, 5-10 and 10-15 minutes; confidence " +
  "0-100 is how much evidence existed and how much of it was positive, " +
  "never a chance of profit. Unknown data is printed unknown and still " +
  "blocks SAFE in the verdict ledger. Thresholds were fixed before the " +
  "first live run and are not lowered after a result. On-chain data " +
  "powered by GeckoTerminal (CoinGecko API).";

/** The rules exactly as coded below, for the website. User thresholds are
 *  read from the saved settings at run time; the numbers named here are the
 *  staged lines fixed on 12 Dec 2026 plus the shipped preset's user lines. */
export function stagedRules(s: RadarSettings) {
  const dev = s.gates.maxDeveloperHoldingPct.threshold;
  const liq = s.gates.minLiquidityUsd.threshold;
  return [
    { id: "s0" as StageId, label: "Hard danger only", window: "0–1 min",
      description: "Rejects only proven danger: a reported honeypot or NSFW flag, " +
        "live mint/freeze authority, a developer holding at least 20%, or a pool " +
        "CoinGecko no longer returns. Missing minute-one data is unknown, not a fail." },
    { id: "s1" as StageId, label: "Is the market alive?", window: "1–3 min",
      description: "A pool with known 1h volume under $50 or zero known buys is dead " +
        "noise. Everything else keeps watching; one-sided early trading alone does not eliminate." },
    { id: "s3" as StageId, label: "Crowd and control", window: "3–5 min",
      description: `First early-candidate check: authorities off, developer at most ${dev}%, ` +
        "two-sided market, at least 8 unique traders, $1,200 1h volume, $4,000 FDV, " +
        "$1,000 liquidity, and no single wallet over 50% of returned buy volume. " +
        "Outside-pool holders count only when the exact pool account is identified; " +
        "bundles are not claimed from second-level trade data." },
    { id: "s5" as StageId, label: "Does it endure?", window: "5–10 min",
      description: "The candidate bar again, plus recent life ($100 volume and a buy in " +
        "the last 5 minutes). Zero known recent trades, liquidity under $100, or a " +
        "70% liquidity collapse from the earlier peak eliminates." },
    { id: "s10" as StageId, label: "Passed, out, or unknown", window: "10–15 min",
      description: `PASSED_EARLY needs the full candidate bar and the user's own ` +
        `$${liq.toLocaleString("en-US")} liquidity line. Missing core data ends as ` +
        "not enough evidence; known data below the bar is eliminated, with the reason " +
        "printed. Passed early is still not SAFE." },
  ];
}

// Staged lines fixed 12 Dec 2026 before the first live run. Sources: the
// 108-verdict book (median liquidity $1,979, 35/108 at $1,200 1h volume,
// 47/108 at $4,000 FDV, 4/108 developer over 20%), the 100-pool mature look
// (2/100 at $5,000 liquidity; the $1,200-volume group produced both), the
// trenching settings research ($50 fresh noise floor, $1,200 fresh volume,
// 8-12 fresh holders/traders, developer 3-6%) and the scoreboard's
// pre-declared 70% "collapsed" line.
export const STAGED_LINES = {
  hardDeveloperPct: 20, deadVolumeH1Usd: 50, candidateVolumeH1Usd: 1200,
  candidateFdvUsd: 4000, candidateLiquidityUsd: 1000, candidateUniqueTraders: 8,
  candidateMaxSingleBuyerPct: 50, extremeSingleBuyerPct: 80,
  extremeOutsideHolderPct: 20, recentVolumeM5Usd: 100,
  collapseDropPct: 70, deadLiquidityUsd: 100,
} as const;

const QUOTE_ONLY = new Set([
  "So11111111111111111111111111111111111111112",
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
]);

export interface CohortToken {
  tokenAddress: string; symbol: string; name: string;
  poolAddress: string; dex: string; poolCreatedAt: string;
  enteredAt: string; entryAgeMinutes: number;
}
export interface StagedRunRecord {
  type: "started" | "entered" | "finished";
  id: string; ts: string;
  startedAt?: string; finishedAt?: string; status?: string;
  token?: CohortToken; apiCalls?: number;
  creditsBefore?: number | null; creditsAfter?: number | null;
  presetName?: string; gatesUsed?: RadarSettings["gates"]; note?: string;
}
export interface StagedCheck {
  runId: string; tokenAddress: string; symbol: string; name: string;
  poolAddress: string; dex: string; poolCreatedAt: string;
  stage: StageId; checkedAt: string; ageMinutes: number;
  state: StagedState; confidence: number;
  reasons: string[]; unknowns: string[];
  metrics: Record<string, number | string | boolean | null>;
  apiCallsCumulative: number; sources: string[];
}
export interface StagedRegrade {
  runId: string; poolAddress: string; tokenAddress: string; symbol: string;
  window: "60m" | "24h"; checkedAt: string; poolAgeMinutes: number;
  stateAt15Minutes: string; candidateSince: string | null;
  outcome: string; poolFound: boolean;
  metrics: Record<string, number | string | boolean | null>;
  note: string;
}

const fileOf = (root: string, name: string) => join(root, "data", name);
function readJsonl<T>(root: string, name: string): T[] {
  const p = fileOf(root, name);
  if (!existsSync(p)) return [];
  return readFileSync(p, "utf8").split("\n").filter(Boolean)
    .map((l) => JSON.parse(l) as T);
}
function appendJsonl(root: string, name: string, rows: unknown[]): void {
  if (!rows.length) return;
  mkdirSync(join(root, "data"), { recursive: true });
  appendFileSync(fileOf(root, name),
    rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
}
export const readStagedRuns = (root: string) =>
  readJsonl<StagedRunRecord>(root, "staged-runs.jsonl");
export const readStagedChecks = (root: string) =>
  readJsonl<StagedCheck>(root, "staged-checks.jsonl");
export const readStagedRegrades = (root: string) =>
  readJsonl<StagedRegrade>(root, "staged-regrades.jsonl");

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v); return Number.isFinite(n) ? n : null;
};
const usd = (n: number | null) => n === null ? "unknown"
  : "$" + n.toLocaleString("en-US", { maximumFractionDigits: 0 });
const pct = (n: number | null) => n === null ? "unknown" : n.toFixed(1) + "%";
const round2 = (n: number) => Math.round(n * 100) / 100;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

class RateLimitStop extends Error {}
const is429 = (err: unknown) => /HTTP 429/.test((err as Error).message ?? "");

/** One CoinGecko call with the run's counter and the 429 hard stop. */
class Calls {
  n = 0;
  constructor(private cg: CoinGecko) {}
  async run<T>(fn: (cg: CoinGecko) => Promise<T>): Promise<T> {
    this.n++;
    try { return await fn(this.cg); }
    catch (err) {
      if (is429(err)) throw new RateLimitStop(
        "CoinGecko HTTP 429 — provider stopped for this run, no retry");
      throw err;
    }
  }
  /** A failed optional section is unknown data, never an invented zero.
   *  A 429 still stops the whole run. */
  async optional<T>(fn: (cg: CoinGecko) => Promise<T>): Promise<T | null> {
    try { return await this.run(fn); }
    catch (err) { if (err instanceof RateLimitStop) throw err; return null; }
  }
}

async function remainingCredits(calls: Calls): Promise<number | null> {
  const k = await calls.optional((cg) =>
    cg.get<{ current_remaining_monthly_calls?: number }>("/key"));
  return typeof k?.current_remaining_monthly_calls === "number"
    ? k.current_remaining_monthly_calls : null;
}

type Metrics = StagedCheck["metrics"];
const mNum = (m: Metrics, k: string) =>
  typeof m[k] === "number" ? m[k] as number : null;

/** A staged re-grade may only call a pool "healthy" while it is still
 *  trading two-sided in the last hour. The scoreboard's 24h test is right
 *  for verdicts graded a day later, but at 60 minutes a young pool's 24h
 *  window still contains its launch trades: measured 12 Dec 2026, all 10
 *  pools first labelled healthy had 0 buys in the last hour (9 with $0
 *  volume). Flat liquidity with no market is "quiet", never healthy. */
export function stagedOutcome(outcome: string, m: Metrics): string {
  if (outcome !== "healthy") return outcome;
  return (mNum(m, "buysH1") ?? 0) > 0 && (mNum(m, "sellsH1") ?? 0) > 0
    ? "healthy" : "quiet";
}

/** Evidence confidence, 0-100: 60 points of data completeness plus 40 of
 *  measured positive evidence. Never a probability of profit. */
export function stagedConfidence(m: Metrics, s: RadarSettings): number {
  const dev = mNum(m, "developerHoldingPct");
  const liq = mNum(m, "liquidityUsd"), vol = mNum(m, "volumeH1Usd");
  let score = 0;
  if (m.mintAuthority === "yes" || m.mintAuthority === "no") score += 4;
  if (m.freezeAuthority === "yes" || m.freezeAuthority === "no") score += 4;
  if (dev !== null) score += 8;
  for (const k of ["liquidityUsd", "fdvUsd", "volumeH1Usd", "uniqueTradersH1"])
    if (mNum(m, k) !== null) score += 3;
  if (mNum(m, "largestBuyerSharePct") !== null) score += 8;
  if (mNum(m, "holderCount") !== null) score += 6;
  if (m.poolAccountIdentified === true) score += 6;
  if (m.isHoneypot === "yes" || m.isHoneypot === "no") score += 5;
  if (mNum(m, "lockedLiquidityPct") !== null) score += 4;
  if (mNum(m, "socialCount") !== null) score += 3;
  if (m.mintAuthority === "no" && m.freezeAuthority === "no") score += 6;
  if (dev !== null && dev <= s.gates.maxDeveloperHoldingPct.threshold) score += 6;
  if ((mNum(m, "buysH1") ?? 0) > 0 && (mNum(m, "sellsH1") ?? 0) > 0) score += 5;
  if (vol !== null) score += vol >= STAGED_LINES.candidateVolumeH1Usd ? 6
    : vol >= STAGED_LINES.deadVolumeH1Usd ? 3 : 0;
  if ((mNum(m, "uniqueTradersH1") ?? 0) >= STAGED_LINES.candidateUniqueTraders) score += 5;
  if ((mNum(m, "fdvUsd") ?? 0) >= STAGED_LINES.candidateFdvUsd) score += 4;
  if (liq !== null) score += liq >= s.gates.minLiquidityUsd.threshold ? 4
    : liq >= STAGED_LINES.candidateLiquidityUsd ? 2 : 0;
  if ((mNum(m, "volumeM5Usd") ?? 0) >= STAGED_LINES.recentVolumeM5Usd) score += 4;
  return Math.max(0, Math.min(100, Math.round(score)));
}

function unknownsOf(m: Metrics, stage: StageId): string[] {
  const out: string[] = [];
  if (m.poolFound === false) return ["pool no longer returned by CoinGecko"];
  if (m.mintAuthority !== "yes" && m.mintAuthority !== "no") out.push("mint authority unknown");
  if (m.freezeAuthority !== "yes" && m.freezeAuthority !== "no") out.push("freeze authority unknown");
  if (m.isHoneypot !== "yes" && m.isHoneypot !== "no")
    out.push("honeypot unknown (CoinGecko reported unknown, not clean)");
  out.push("top-10 holder share not scored (bonding-curve semantics unverified)");
  if (mNum(m, "developerHoldingPct") === null) out.push("developer holding unknown");
  if (mNum(m, "holderCount") === null) out.push("holder count unknown");
  if (mNum(m, "lockedLiquidityPct") === null) out.push("locked liquidity unknown");
  if (mNum(m, "uniqueTradersH1") === null) out.push("unique traders unknown");
  if (stage === "s3" || stage === "s5" || stage === "s10") {
    if (mNum(m, "largestBuyerSharePct") === null)
      out.push("single-wallet buy dependence unknown (no returned buy volume)");
    out.push("bundle/sniper unknown (second-level trades cannot prove one owner)");
  }
  if ((stage === "s3" || stage === "s10") && m.poolAccountIdentified !== true)
    out.push("outside-pool holder distribution unknown (exact pool account not in the Beta holder list)");
  if (mNum(m, "socialCount") === null) out.push("socials unknown");
  return out;
}

/** The candidate bar, split into missing core data and known misses so the
 *  final stage can tell "not enough evidence" from "below the bar". */
function candidateBar(m: Metrics, s: RadarSettings, recent: boolean) {
  const L = STAGED_LINES, missing: string[] = [], failed: string[] = [];
  const need = (known: boolean, ok: boolean, miss: string, fail: string) =>
    { if (!known) missing.push(miss); else if (!ok) failed.push(fail); };
  if (s.gates.mintAuthorityOff.enabled)
    need(m.mintAuthority === "yes" || m.mintAuthority === "no",
      m.mintAuthority === "no", "mint authority", "mint authority live");
  if (s.gates.freezeAuthorityOff.enabled)
    need(m.freezeAuthority === "yes" || m.freezeAuthority === "no",
      m.freezeAuthority === "no", "freeze authority", "freeze authority live");
  const dev = mNum(m, "developerHoldingPct");
  need(dev !== null, dev !== null && dev <= s.gates.maxDeveloperHoldingPct.threshold,
    "developer holding",
    `developer holds ${pct(dev)} vs max ${s.gates.maxDeveloperHoldingPct.threshold}%`);
  const buys = mNum(m, "buysH1"), sells = mNum(m, "sellsH1");
  need(buys !== null && sells !== null, (buys ?? 0) > 0 && (sells ?? 0) > 0,
    "1h buys/sells", `one-sided 1h market (${buys ?? "?"} buys, ${sells ?? "?"} sells)`);
  const traders = mNum(m, "uniqueTradersH1");
  need(traders !== null, (traders ?? 0) >= L.candidateUniqueTraders, "unique traders",
    `${traders} unique traders vs min ${L.candidateUniqueTraders}`);
  const vol = mNum(m, "volumeH1Usd");
  need(vol !== null, (vol ?? 0) >= L.candidateVolumeH1Usd, "1h volume",
    `1h volume ${usd(vol)} vs min ${usd(L.candidateVolumeH1Usd)}`);
  const fdv = mNum(m, "fdvUsd");
  need(fdv !== null, (fdv ?? 0) >= L.candidateFdvUsd, "FDV",
    `FDV ${usd(fdv)} vs min ${usd(L.candidateFdvUsd)}`);
  const liq = mNum(m, "liquidityUsd");
  need(liq !== null, (liq ?? 0) >= L.candidateLiquidityUsd, "liquidity",
    `liquidity ${usd(liq)} vs early floor ${usd(L.candidateLiquidityUsd)}`);
  const share = mNum(m, "largestBuyerSharePct");
  need(share !== null, share !== null && share <= L.candidateMaxSingleBuyerPct,
    "single-wallet buy dependence",
    `one wallet is ${pct(share)} of returned buy volume vs max ${L.candidateMaxSingleBuyerPct}%`);
  const locked = mNum(m, "lockedLiquidityPct");
  if (s.gates.minLockedLiquidityPct.enabled && locked !== null &&
      locked < s.gates.minLockedLiquidityPct.threshold)
    failed.push(`locked liquidity ${pct(locked)} vs min ${s.gates.minLockedLiquidityPct.threshold}%`);
  if (recent) {
    const m5 = mNum(m, "volumeM5Usd"), buysM5 = mNum(m, "buysM5");
    need(m5 !== null && buysM5 !== null,
      (m5 ?? 0) >= L.recentVolumeM5Usd && (buysM5 ?? 0) >= 1, "last-5-minute activity",
      `last 5 minutes: ${usd(m5)} volume, ${buysM5 ?? "?"} buys (needs ${usd(L.recentVolumeM5Usd)} and a buy)`);
  }
  return { missing, failed, met: !missing.length && !failed.length };
}

/** Judge one timed check. Pure arithmetic on reported fields; exported so
 *  the rules can be exercised without spending API calls. */
export function judgeStage(stage: StageId, m: Metrics, s: RadarSettings,
  prior: StagedCheck[]): { state: StagedState; reasons: string[] } {
  const L = STAGED_LINES, g = s.gates, reasons: string[] = [];
  const dev = mNum(m, "developerHoldingPct"), liq = mNum(m, "liquidityUsd");
  const vol = mNum(m, "volumeH1Usd");
  const out = (reason: string) => ({ state: "ELIMINATED" as StagedState,
    reasons: [...reasons, reason] });

  // Proven hard danger, every stage; the only s0 elimination.
  if (m.poolFound === false) return out("pool no longer returned by CoinGecko");
  if (m.isHoneypot === "yes") return out("honeypot flagged by CoinGecko");
  if (g.securityFlags.enabled && m.isNsfw === true) return out("NSFW flag reported");
  if (g.mintAuthorityOff.enabled && m.mintAuthority === "yes")
    return out("mint authority live");
  if (g.freezeAuthorityOff.enabled && m.freezeAuthority === "yes")
    return out("freeze authority live");
  if (dev !== null && dev >= L.hardDeveloperPct)
    return out(`developer holds ${pct(dev)} (hard line ${L.hardDeveloperPct}%)`);

  const alive = `liquidity ${usd(liq)}, FDV ${usd(mNum(m, "fdvUsd"))}, ` +
    `1h volume ${usd(vol)}, ${mNum(m, "uniqueTradersH1") ?? "unknown"} unique traders`;
  if (stage === "s0")
    return { state: "WATCHING", reasons: [`no proven hard danger yet; ${alive}`] };

  if ((vol !== null && vol < L.deadVolumeH1Usd) || mNum(m, "buysH1") === 0)
    return out(`market not alive: 1h volume ${usd(vol)}, ${mNum(m, "buysH1") ?? "unknown"} buys`);
  if (stage === "s1")
    return { state: "WATCHING", reasons: [`market alive; ${alive}`] };

  if (dev !== null && g.maxDeveloperHoldingPct.enabled &&
      dev > g.maxDeveloperHoldingPct.threshold)
    return out(`developer holds ${pct(dev)} vs max ${g.maxDeveloperHoldingPct.threshold}%`);
  const share = mNum(m, "largestBuyerSharePct");
  if (share !== null && share >= L.extremeSingleBuyerPct &&
      (mNum(m, "tradesReturned") ?? 0) >= 5)
    return out(`one wallet is ${pct(share)} of returned buy volume ` +
      `(${mNum(m, "tradesReturned")} trades returned)`);
  const outside = mNum(m, "largestOutsidePoolHolderPct");
  if (m.poolAccountIdentified === true && outside !== null &&
      outside >= L.extremeOutsideHolderPct)
    return out(`largest holder outside the identified pool account holds ${pct(outside)}`);

  if (stage === "s5" || stage === "s10") {
    const buysM5 = mNum(m, "buysM5"), sellsM5 = mNum(m, "sellsM5");
    if (buysM5 !== null && sellsM5 !== null && buysM5 + sellsM5 === 0)
      return out("no trades in the last 5 minutes");
    if (liq !== null && liq < L.deadLiquidityUsd)
      return out(`liquidity ${usd(liq)} under ${usd(L.deadLiquidityUsd)}`);
    const peak = Math.max(0, ...prior.map((c) => mNum(c.metrics, "liquidityUsd") ?? 0));
    if (liq !== null && peak > 0 && liq < peak * (1 - L.collapseDropPct / 100))
      return out(`liquidity collapsed ${usd(peak)} -> ${usd(liq)} ` +
        `(over ${L.collapseDropPct}% from the earlier peak)`);
  }

  const bar = candidateBar(m, s, stage !== "s3");
  const wasCandidate = prior.some((c) => c.state === "EARLY_CANDIDATE");
  if (stage !== "s10") {
    if (bar.met) return { state: "EARLY_CANDIDATE", reasons: [
      `early candidate, risky and not SAFE: ${alive}; developer ${pct(dev)}; ` +
      `largest returned buyer ${pct(share)} of buy volume`] };
    return { state: "WATCHING", reasons: [
      (wasCandidate ? "dropped from early candidate: " : "still watching: ") +
      [...bar.failed, ...bar.missing.map((x) => x + " unknown")].join("; ")] };
  }

  // Final check: the user's own liquidity line, in full.
  const userLiq = g.minLiquidityUsd.threshold;
  if (bar.met && liq !== null && (!g.minLiquidityUsd.enabled || liq >= userLiq))
    return { state: "PASSED_EARLY", reasons: [
      `passed the 15-minute early screen, still not SAFE: ${alive}; ` +
      `developer ${pct(dev)}; largest returned buyer ${pct(share)} of buy volume`] };
  if (bar.missing.length && !bar.failed.length)
    return { state: "INSUFFICIENT_EVIDENCE", reasons: [
      `core data missing at 10-15 minutes: ${bar.missing.join(", ")}; ${alive}`] };
  const misses = [...bar.failed];
  if (g.minLiquidityUsd.enabled && liq !== null && liq < userLiq)
    misses.push(`liquidity ${usd(liq)} vs the user's ${usd(userLiq)} line`);
  if (bar.missing.length)
    misses.push("also unknown: " + bar.missing.join(", "));
  return { state: "ELIMINATED", reasons: [
    (wasCandidate ? "was an early candidate, did not pass at 10-15 minutes: "
      : "did not pass at 10-15 minutes: ") + misses.join("; ")] };
}

/** Reported fields for one check: gates.ts metrics plus the staged extras.
 *  A field the API did not report stays null. */
function metricsOf(pool: Pool | null, info: TokenInfo | null, s: RadarSettings,
  now: Date, extra: Metrics): Metrics {
  if (!pool) return { poolFound: false, ...extra };
  const ev = evaluate(pool, info, s, now);
  const t = info?.attributes;
  return {
    ...ev.metrics, poolFound: true,
    stageKind: ev.stage.kind, graduationPct: ev.stage.graduationPct,
    activityLabel: ev.activity.label,
    socialCount: t ? [t.websites?.some(Boolean), t.twitter_handle,
      t.telegram_handle, t.discord_url].filter(Boolean).length : null,
    gtVerified: t ? Boolean(t.gt_verified) : null,
    ...extra,
  };
}

async function tradeMetrics(calls: Calls, token: CohortToken,
  developer: string | null): Promise<Metrics> {
  const blank: Metrics = { tradesReturned: null, tradeWallets: null,
    largestBuyerSharePct: null, anomalousTrades: null,
    developerBuysReturned: null, developerSellsReturned: null };
  const r = await calls.optional((cg) => cg.poolTrades(token.poolAddress));
  if (!r) return blank;
  const all = (r.data ?? []).map((t) => t.attributes);
  const buyByWallet = new Map<string, number>();
  let buyVolume = 0;
  for (const t of all) {
    if (t.kind !== "buy") continue;
    const v = num(t.volume_in_usd) ?? 0;
    buyVolume += v;
    buyByWallet.set(t.tx_from_address, (buyByWallet.get(t.tx_from_address) ?? 0) + v);
  }
  const dev = developer ? all.filter((t) => t.tx_from_address === developer) : null;
  return {
    tradesReturned: all.length,
    tradeWallets: new Set(all.map((t) => t.tx_from_address)).size,
    // Share of the buy volume in the trades CoinGecko returned (its last
    // 300 of 24h) — the denominator is printed, and no bundle or shared
    // owner is inferred from it.
    largestBuyerSharePct: buyVolume > 0
      ? round2(Math.max(...buyByWallet.values()) / buyVolume * 100) : null,
    anomalousTrades: all.filter((t) => t.is_anomalous).length,
    developerBuysReturned: dev ? dev.filter((t) => t.kind === "buy").length : null,
    developerSellsReturned: dev ? dev.filter((t) => t.kind === "sell").length : null,
  };
}

async function holderMetrics(calls: Calls, token: CohortToken): Promise<Metrics> {
  const blank: Metrics = { holderBetaReturned: null, poolAccountIdentified: null,
    largestOutsidePoolHolderPct: null, outsidePoolReturnedPct: null,
    holderBetaUpdatedAt: null };
  const r = await calls.optional((cg) => cg.topHolders(token.tokenAddress));
  if (!r) return blank;
  const list = r.data.attributes.holders ?? [];
  // Certain identification only: our exact pool address in the list. A big
  // unlabelled holder or a "Pool Authority" label is not proof enough to
  // subtract anyone, so the outside-pool numbers stay null then.
  const identified = list.some((h) => h.address === token.poolAddress);
  const outside = identified
    ? list.filter((h) => h.address !== token.poolAddress)
        .map((h) => num(h.percentage)).filter((v): v is number => v !== null)
    : [];
  return {
    holderBetaReturned: list.length,
    poolAccountIdentified: identified,
    largestOutsidePoolHolderPct: identified && outside.length
      ? round2(Math.max(...outside)) : null,
    // Sum of the returned rows only (the API returns at most 10 here), not
    // a true outside-pool top-10.
    outsidePoolReturnedPct: identified
      ? round2(outside.reduce((a, b) => a + b, 0)) : null,
    holderBetaUpdatedAt: r.data.attributes.last_updated_at ?? null,
  };
}

export interface StagedRunOptions {
  maxTokens?: number; minTokens?: number; collectSeconds?: number;
  resume?: string | true; log?: (line: string) => void;
}

export async function runStaged(root: string, cg: CoinGecko, s: RadarSettings,
  options: StagedRunOptions = {}) {
  const log = options.log ?? ((l: string) => console.log(l));
  const calls = new Calls(cg);
  const checks = readStagedChecks(root);
  const doneKey = (runId: string, pool: string, stage: string) =>
    `${runId}|${pool}|${stage}`;
  const done = new Set(checks.map((c) => doneKey(c.runId, c.poolAddress, c.stage)));
  let runId: string, startedAt: string, cohort: CohortToken[] = [];
  let creditsBefore: number | null = null;

  const checkBatch = async (stage: StageId, tokens: CohortToken[]) => {
    const todo = tokens.filter((t) => !done.has(doneKey(runId, t.poolAddress, stage)));
    if (!todo.length) return;
    const fetchedAt = new Date();
    const pools = new Map<string, Pool>();
    for (let i = 0; i < todo.length; i += 50) {
      const batch = todo.slice(i, i + 50);
      // A failed multi call is not proof every pool vanished: it throws,
      // the stage stays undone, and a resume asks again.
      const r = await calls.run((c) =>
        c.poolsByAddresses(batch.map((t) => t.poolAddress)));
      for (const p of r.data) pools.set(p.attributes.address, p);
    }
    const rows: StagedCheck[] = [];
    for (let i = 0; i < todo.length; i += 5) {
      rows.push(...await Promise.all(todo.slice(i, i + 5).map(async (t) => {
        let pool = pools.get(t.poolAddress) ?? null;
        const extra: Metrics = {};
        // Graduation moves the liquidity: the bonding pool then reports a
        // $0 reserve forever (measured live 12 Dec 2026 — a 267-trader
        // pool read as dead). The token is what is being followed, so from
        // graduation on the metrics, trades and holder check read the
        // migrated destination pool CoinGecko itself names, labelled as
        // such. The cohort pool address stays the record key, and the
        // destination's volume counts only since migration.
        const dest = pool?.attributes.launchpad_details?.completed
          ? pool.attributes.launchpad_details.migrated_destination_pool_address : null;
        let active = t;
        if (pool && dest && dest !== t.poolAddress) {
          const moved = (await calls.optional((c) => c.poolByAddress(dest)))?.data ?? null;
          if (moved) {
            extra.graduated = true;
            extra.migratedToPoolAddress = dest;
            extra.activeDex = moved.relationships.dex.data.id;
            extra.bondingReserveUsd = num(pool.attributes.reserve_in_usd);
            pool = moved;
            active = { ...t, poolAddress: dest, dex: moved.relationships.dex.data.id };
          }
        }
        const info = pool ? (await calls.optional((c) => c.tokenInfo(t.tokenAddress)))?.data ?? null : null;
        if (pool && (stage === "s3" || stage === "s5" || stage === "s10"))
          Object.assign(extra, await tradeMetrics(calls, active,
            info?.attributes.developer_address ?? null));
        if (pool && (stage === "s3" || stage === "s10"))
          Object.assign(extra, await holderMetrics(calls, active));
        const m = metricsOf(pool, info, s, fetchedAt, extra);
        const prior = checks.filter((c) => c.runId === runId && c.poolAddress === t.poolAddress);
        const judged = judgeStage(stage, m, s, prior);
        const age = round2((fetchedAt.getTime() - Date.parse(t.poolCreatedAt)) / 60_000);
        const win = STAGED_STAGES.find((x) => x.id === stage)!.windowMinutes;
        if (m.graduated === true) {
          m.poolAgeMinutes = age; // the token's age, not the destination pool's
          judged.reasons.push("graduated from the bonding curve; metrics read the " +
            "migrated destination pool (the bonding reserve is $0 after migration, " +
            "and destination volume counts only since migration)");
        }
        const reasons = age < win[0] || age > win[1]
          ? [...judged.reasons, `checked at ${age} minutes, outside the ${win[0]}-${win[1]} minute window (actual time kept)`]
          : judged.reasons;
        return {
          runId, tokenAddress: t.tokenAddress,
          symbol: info?.attributes.symbol ?? t.symbol,
          name: info?.attributes.name ?? t.name,
          poolAddress: t.poolAddress, dex: t.dex, poolCreatedAt: t.poolCreatedAt,
          stage, checkedAt: fetchedAt.toISOString(), ageMinutes: age,
          state: judged.state, confidence: stagedConfidence(m, s),
          reasons, unknowns: unknownsOf(m, stage), metrics: m,
          apiCallsCumulative: calls.n,
          sources: [
            cg.sourceUrl(`/onchain/networks/solana/pools/multi/${t.poolAddress}`),
            cg.sourceUrl(`/onchain/networks/solana/tokens/${t.tokenAddress}/info`),
            ...(stage === "s3" || stage === "s5" || stage === "s10"
              ? [cg.sourceUrl(`/onchain/networks/solana/pools/${t.poolAddress}/trades?include_anomalous=true`)] : []),
            ...(stage === "s3" || stage === "s10"
              ? [cg.sourceUrl(`/onchain/networks/solana/tokens/${t.tokenAddress}/top_holders?holders=max`)] : []),
          ],
        } satisfies StagedCheck;
      })));
    }
    appendJsonl(root, "staged-checks.jsonl", rows);
    for (const r of rows) { checks.push(r); done.add(doneKey(runId, r.poolAddress, stage)); }
    log(`[staged ${stage}] ${rows.length} checked at ${fetchedAt.toISOString()}: ` +
      rows.map((r) => `${r.symbol} ${r.ageMinutes}m ${r.state} c${r.confidence}`).join(" · "));
  };

  try {
    if (options.resume) {
      const runs = readStagedRuns(root);
      const started = runs.filter((r) => r.type === "started");
      const pick = typeof options.resume === "string"
        ? started.find((r) => r.id === options.resume) : started[started.length - 1];
      if (!pick) throw new Error("no staged run to resume");
      runId = pick.id; startedAt = pick.startedAt ?? pick.ts;
      cohort = runs.filter((r) => r.type === "entered" && r.id === runId && r.token)
        .map((r) => r.token!);
      calls.n = Math.max(0, ...checks.filter((c) => c.runId === runId)
        .map((c) => c.apiCallsCumulative));
      log(`[staged] resuming ${runId} with ${cohort.length} pools`);
    } else {
      creditsBefore = await remainingCredits(calls);
      const maxTokens = options.maxTokens ?? 20;
      const needed = maxTokens * 12 + 30;
      if (creditsBefore !== null && creditsBefore < needed)
        throw new Error(`staged run refused: ${creditsBefore} CoinGecko credits ` +
          `remaining, about ${needed} needed`);
      startedAt = new Date().toISOString();
      runId = "staged-" + startedAt.replace(/[:.]/g, "-");
      appendJsonl(root, "staged-runs.jsonl", [{
        type: "started", id: runId, ts: startedAt, startedAt, status: "running",
        creditsBefore, presetName: s.presetName, gatesUsed: s.gates,
        note: "cohort: new Solana pools at most 1 minute old, taken as listed " +
          "(quote-only skipped, no liquidity cherry-picking), checked at five timed stages",
      } satisfies StagedRunRecord]);
      log(`[staged] run ${runId} started, credits ${creditsBefore ?? "unknown"}`);

      // Collect pools at most one minute old, as listed, and run their s0
      // check immediately so collecting more never ages the first batch.
      const minTokens = options.minTokens ?? 12;
      const deadline = Date.now() + (options.collectSeconds ?? 120) * 1000;
      const seen = new Set<string>();
      for (;;) {
        const now = new Date();
        const fresh: CohortToken[] = [];
        for (let page = 1; page <= 2 && cohort.length + fresh.length < maxTokens; page++) {
          const r = await calls.run((c) => c.newSolanaPools(page));
          for (const p of r.data) {
            const a = p.attributes;
            const tokenAddress = addrOf(p.relationships.base_token.data.id);
            const age = (now.getTime() - Date.parse(a.pool_created_at)) / 60_000;
            if (QUOTE_ONLY.has(tokenAddress) || seen.has(a.address) ||
                !Number.isFinite(age) || age < 0 || age > 1) continue;
            seen.add(a.address);
            fresh.push({
              tokenAddress, symbol: a.name.split(" / ")[0], name: a.name,
              poolAddress: a.address, dex: p.relationships.dex.data.id,
              poolCreatedAt: a.pool_created_at, enteredAt: now.toISOString(),
              entryAgeMinutes: round2(age),
            });
            if (cohort.length + fresh.length >= maxTokens) break;
          }
          if (page === 1 && cohort.length + fresh.length >= minTokens) break;
        }
        if (fresh.length) {
          appendJsonl(root, "staged-runs.jsonl", fresh.map((token) => ({
            type: "entered", id: runId, ts: token.enteredAt, token,
          } satisfies StagedRunRecord)));
          cohort.push(...fresh);
          await checkBatch("s0", fresh);
        }
        if (cohort.length >= minTokens || Date.now() >= deadline) break;
        await sleep(20_000);
      }
      log(`[staged] cohort ${cohort.length} pools, entry ages ` +
        cohort.map((t) => t.entryAgeMinutes).join(", ") + " minutes");
      if (!cohort.length) throw new Error("no pool at most 1 minute old was listed");
    }

    // Timed loop: each surviving pool is checked when its own age reaches
    // the stage target. Eliminated pools are not re-fetched.
    const stateOf = (pool: string) => checks
      .filter((c) => c.runId === runId && c.poolAddress === pool)
      .sort((a, b) => a.checkedAt.localeCompare(b.checkedAt)).at(-1);
    const hardDeadline = Date.now() + 40 * 60_000;
    for (;;) {
      let pending = 0, progressed = false;
      for (const stage of STAGED_STAGES.slice(1)) {
        const due = cohort.filter((t) => {
          if (done.has(doneKey(runId, t.poolAddress, stage.id))) return false;
          const last = stateOf(t.poolAddress);
          if (!last || last.state === "ELIMINATED") return false;
          const prev = STAGED_STAGES[STAGED_STAGES.indexOf(stage) - 1];
          if (!done.has(doneKey(runId, t.poolAddress, prev.id))) return false;
          pending++;
          return (Date.now() - Date.parse(t.poolCreatedAt)) / 60_000 >= stage.targetMinutes;
        });
        if (due.length) { await checkBatch(stage.id, due); progressed = true; }
      }
      const unfinished = cohort.some((t) => {
        const last = stateOf(t.poolAddress);
        return last && last.state !== "ELIMINATED" &&
          !done.has(doneKey(runId, t.poolAddress, "s10"));
      });
      if (!unfinished) break;
      if (Date.now() > hardDeadline)
        throw new Error("staged run exceeded its 40-minute safety deadline; resume it");
      if (!progressed) await sleep(5_000);
      void pending;
    }
    const creditsAfter = creditsBefore === null ? null : await remainingCredits(calls);
    const finishedAt = new Date().toISOString();
    appendJsonl(root, "staged-runs.jsonl", [{
      type: "finished", id: runId, ts: finishedAt, startedAt, finishedAt,
      status: "complete", apiCalls: calls.n, creditsBefore, creditsAfter,
    } satisfies StagedRunRecord]);
    return { runId, startedAt, finishedAt, cohort, apiCalls: calls.n,
      creditsBefore, creditsAfter, status: "complete" };
  } catch (err) {
    if (err instanceof RateLimitStop && typeof runId! === "string") {
      const ts = new Date().toISOString();
      appendJsonl(root, "staged-runs.jsonl", [{
        type: "finished", id: runId!, ts, startedAt: startedAt!, finishedAt: ts,
        status: "stopped_rate_limit", apiCalls: calls.n, creditsBefore,
        note: err.message,
      } satisfies StagedRunRecord]);
    }
    throw err;
  }
}

/** Re-grade staged tokens at 60 minutes and 24 hours, only once the pool
 *  is really that old. Outcomes use the honesty scoreboard's own language
 *  against the token's last staged check; nothing is graded early and no
 *  accuracy is claimed from an ungraded window. */
export async function runStagedRegrades(root: string, cg: CoinGecko,
  s: RadarSettings, windows: ("60m" | "24h")[] = ["60m", "24h"]) {
  const calls = new Calls(cg);
  const checks = readStagedChecks(root);
  const done = new Set(readStagedRegrades(root)
    .map((r) => `${r.runId}|${r.poolAddress}|${r.window}`));
  const byToken = new Map<string, StagedCheck[]>();
  for (const c of checks) {
    const k = `${c.runId}|${c.poolAddress}`;
    byToken.set(k, [...(byToken.get(k) ?? []), c]);
  }
  const now = new Date();
  const due: { window: "60m" | "24h"; rows: StagedCheck[] }[] = [];
  let notYet = 0;
  for (const rows of byToken.values()) {
    const age = (now.getTime() - Date.parse(rows[0].poolCreatedAt)) / 60_000;
    for (const w of windows) {
      if (done.has(`${rows[0].runId}|${rows[0].poolAddress}|${w}`)) continue;
      if (age >= (w === "60m" ? 60 : 1440)) due.push({ window: w, rows });
      else notYet++;
    }
  }
  const records: StagedRegrade[] = [];
  if (due.length) {
    const pools = new Map<string, Pool>();
    const addrs = [...new Set(due.map((d) => d.rows[0].poolAddress))];
    for (let i = 0; i < addrs.length; i += 50) {
      const r = await calls.run((c) => c.poolsByAddresses(addrs.slice(i, i + 50)));
      for (const p of r.data) pools.set(p.attributes.address, p);
    }
    for (const d of due) {
      const rows = [...d.rows].sort((a, b) => a.checkedAt.localeCompare(b.checkedAt));
      const last = rows[rows.length - 1];
      const pool = pools.get(last.poolAddress) ?? null;
      const info = pool
        ? (await calls.optional((c) => c.tokenInfo(last.tokenAddress)))?.data ?? null : null;
      const m = metricsOf(pool, info, s, now, {});
      const priceThen = mNum(last.metrics, "priceUsd"), priceNow = mNum(m, "priceUsd");
      const outcome = stagedOutcome(classifyOutcome(
        mNum(last.metrics, "liquidityUsd"), mNum(m, "liquidityUsd"),
        priceThen && priceNow !== null ? (priceNow - priceThen) / priceThen * 100 : null,
        pool !== null, mNum(m, "buysH24"), mNum(m, "sellsH24")), m);
      records.push({
        runId: last.runId, poolAddress: last.poolAddress,
        tokenAddress: last.tokenAddress, symbol: last.symbol, window: d.window,
        checkedAt: now.toISOString(),
        poolAgeMinutes: round2((now.getTime() - Date.parse(last.poolCreatedAt)) / 60_000),
        stateAt15Minutes: last.state,
        candidateSince: rows.find((c) => c.state === "EARLY_CANDIDATE")?.checkedAt ?? null,
        outcome, poolFound: pool !== null, metrics: m,
        note: "scoreboard outcome language against the last staged check, " +
          "except healthy also requires two-sided trading in the last hour " +
          "(flat liquidity with no market is quiet); " +
          "the staged checks themselves are unchanged",
      });
    }
    appendJsonl(root, "staged-regrades.jsonl", records);
  }
  return { checkedAt: now.toISOString(), regraded: records.length,
    notYetDue: notYet, apiCalls: calls.n, records };
}

/** GET /api/staged payload, recomputed from the append-only records. The
 *  same object is embedded in the static snapshot. */
export function buildStaged(root: string, s: RadarSettings) {
  const runs = readStagedRuns(root), checks = readStagedChecks(root);
  const started = runs.filter((r) => r.type === "started");
  const latest = started[started.length - 1] ?? null;
  const regrades = readStagedRegrades(root);
  const keyOf = (x: { runId: string; poolAddress: string }) => x.runId + "\n" + x.poolAddress;
  const poolsIn = (state: string) => new Set(checks.filter((c) => c.state === state).map(keyOf)).size;
  const passedChecks = checks.filter((c) => c.state === "PASSED_EARLY");
  const passed24 = regrades.filter((x) => x.window === "24h" && x.stateAt15Minutes === "PASSED_EARLY");
  // Aggregate evidence across every recorded run, recomputed from the
  // append-only records. "Healthy and active" keeps the corrected rule:
  // the recorded outcome must be healthy AND buys and sells must both be
  // present in the last hour; flat liquidity alone never qualifies.
  const aggregate = {
    runsFinished: runs.filter((r) => r.type === "finished").length,
    pools: new Set(checks.map(keyOf)).size,
    checks: checks.length,
    earlyCandidates: poolsIn("EARLY_CANDIDATE"),
    passedEarly: poolsIn("PASSED_EARLY"),
    passedWithUnknowns: new Set(passedChecks.filter((c) => c.unknowns.length).map(keyOf)).size,
    insufficient: poolsIn("INSUFFICIENT_EVIDENCE"),
    regrades: regrades.length,
    regrades60m: regrades.filter((x) => x.window === "60m").length,
    regrades24h: regrades.filter((x) => x.window === "24h").length,
    passed24Graded: passed24.length,
    passed24HealthyActive: passed24.filter((x) => x.outcome === "healthy" &&
      (mNum(x.metrics, "buysH1") ?? 0) > 0 && (mNum(x.metrics, "sellsH1") ?? 0) > 0).length,
  };
  const base = { disclaimer: STAGED_DISCLAIMER, rules: stagedRules(s), regrades, aggregate };
  if (!latest) return { generatedAt: null, ...base, latestRun: null, tokens: [] };
  const runChecks = checks.filter((c) => c.runId === latest.id);
  const finished = runs.filter((r) => r.type === "finished" && r.id === latest.id).at(-1);
  const entered = runs.filter((r) => r.type === "entered" && r.id === latest.id && r.token)
    .map((r) => r.token!);
  const byPool = new Map<string, StagedCheck[]>();
  for (const c of runChecks) byPool.set(c.poolAddress, [...(byPool.get(c.poolAddress) ?? []), c]);
  const stageOrder = STAGED_STAGES.map((x) => x.id);
  const tokens = entered.map((t) => {
    const rows = (byPool.get(t.poolAddress) ?? [])
      .sort((a, b) => stageOrder.indexOf(a.stage) - stageOrder.indexOf(b.stage));
    const last = rows[rows.length - 1] ?? null;
    return {
      runId: latest.id, tokenAddress: t.tokenAddress,
      symbol: last?.symbol ?? t.symbol, name: last?.name ?? t.name,
      poolAddress: t.poolAddress, dex: t.dex, poolCreatedAt: t.poolCreatedAt,
      state: last?.state ?? "WATCHING", currentStage: last?.stage ?? "s0",
      confidence: last?.confidence ?? 0,
      candidateSince: rows.find((c) => c.state === "EARLY_CANDIDATE")?.checkedAt ?? null,
      final: last && (last.stage === "s10" || last.state === "ELIMINATED")
        ? last.state : null,
      reasons: last?.reasons ?? [], unknowns: last?.unknowns ?? [],
      checks: rows.map((c) => ({ stage: c.stage, checkedAt: c.checkedAt,
        ageMinutes: c.ageMinutes, state: c.state, confidence: c.confidence,
        reasons: c.reasons, unknowns: c.unknowns, metrics: c.metrics })),
    };
  });
  const rank: Record<string, number> = { PASSED_EARLY: 0, EARLY_CANDIDATE: 1,
    WATCHING: 2, INSUFFICIENT_EVIDENCE: 3, ELIMINATED: 4 };
  tokens.sort((a, b) => (rank[a.state] ?? 9) - (rank[b.state] ?? 9) ||
    b.confidence - a.confidence);
  const checkedByStage: Record<string, number> = {};
  for (const st of STAGED_STAGES)
    checkedByStage[st.id] = runChecks.filter((c) => c.stage === st.id).length;
  const generatedAt = [finished?.ts, ...runChecks.map((c) => c.checkedAt),
    latest.ts].filter(Boolean).sort().at(-1) ?? null;
  return {
    generatedAt, ...base,
    latestRun: {
      id: latest.id, startedAt: latest.startedAt ?? latest.ts,
      finishedAt: finished?.finishedAt ?? null,
      status: finished?.status ?? "running", gatesUsed: latest.gatesUsed ?? s.gates,
      summary: {
        entered: entered.length, checkedByStage,
        eliminated: tokens.filter((t) => t.state === "ELIMINATED").length,
        // Ever a candidate during the run; candidateSince stays on the token
        // even when the final check eliminates it.
        earlyCandidates: tokens.filter((t) => t.candidateSince !== null).length,
        passed: tokens.filter((t) => t.state === "PASSED_EARLY").length,
        insufficient: tokens.filter((t) => t.state === "INSUFFICIENT_EVIDENCE").length,
        apiCalls: finished?.apiCalls ??
          Math.max(0, ...runChecks.map((c) => c.apiCallsCumulative)),
      },
    },
    tokens,
  };
}

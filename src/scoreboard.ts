// Honesty scoreboard (build step 2): re-grade every timestamped verdict in
// data/verdicts.jsonl against what actually happened, using live CoinGecko
// pool + token-info data. Results are saved to data/scoreboard.json so the
// website renders measured data, never hand-typed numbers. Missing current
// data is graded "unresolved" with the field written as unknown — never
// invented, never quietly dropped.
//
// Grading rules (also shown on the website, so anyone can audit them):
//   outcome "dead"      pool gone, or liquidity now < max($100, 5% of then)
//   outcome "collapsed" liquidity or price down >= 70% since the verdict
//   outcome "healthy"   liquidity down < 20%, price down < 30%, liquidity >= $1,000,
  //                       AND real two-sided trading in the last 24h (rules v2,
  //                       2026-12-11: Night 2 proved small quiet pools can sit
  //                       flat on a bonding curve with no market at all)
  //   outcome "quiet"     would be healthy, but no two-sided 24h trades recorded
//   outcome "weakened"  anything else with known data
//   outcome "unknown"   no current pool data could be fetched
//   AVOID   correct if dead/collapsed, wrong if healthy, else unresolved
//   CAUTION correct if weakened/collapsed/dead (the flagged risk was real),
//           wrong if healthy, unresolved if unknown
//   SAFE    correct if healthy, wrong if weakened/collapsed/dead,
//           unresolved if unknown
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CoinGecko } from "./coingecko.js";
import { readLedger, type LedgerEntry } from "./ledger.js";

export type Outcome = "dead" | "collapsed" | "weakened" | "quiet" | "healthy" | "unknown";
export type Grade = "correct" | "wrong" | "unresolved";

export interface ScoreboardRow {
  verdictTs: string;
  tokenAddress: string;
  symbol: string;
  name: string;
  poolAddress: string;
  verdict: LedgerEntry["verdict"];
  liquidityThenUsd: number | null;
  priceThenUsd: number | null;
  mintAuthorityThen: string | null;
  freezeAuthorityThen: string | null;
  isHoneypotThen: string | null;
  liquidityNowUsd: number | null;
  priceNowUsd: number | null;
  liquidityChangePct: number | null;
  priceChangePct: number | null;
  mintAuthorityNow: string | null;
  freezeAuthorityNow: string | null;
  isHoneypotNow: string | null;
  top10HolderPctNow: number | null;
  buysH24Now: number | null; sellsH24Now: number | null; volumeH24UsdNow: number | null;
  outcome: Outcome;
  grade: Grade;
  note: string;
  sources: string[];
}

export interface Scoreboard {
  gradedAt: string;
  verdictsGraded: number;
  correct: number;
  wrong: number;
  unresolved: number;
  /** correct / (correct + wrong); null when nothing is decided yet. */
  accuracyPct: number | null;
  byVerdict: Record<string, { total: number; correct: number; wrong: number; unresolved: number }>;
  rules: string;
  rulesVersion: string;
  /** Verdicts younger than 24h are not graded yet — grading minutes-old calls is theatre. */
  tooYoungToGrade: number;
  /** Previous grading summaries, kept verbatim. Old accuracy is never deleted. */
  history: { gradedAt: string; verdictsGraded: number; correct: number; wrong: number;
    unresolved: number; accuracyPct: number | null; rulesVersion?: string }[];
  rows: ScoreboardRow[];
  attribution: "On-chain data powered by GeckoTerminal (CoinGecko API)";
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const pctChange = (then: number | null, now: number | null): number | null =>
  then === null || now === null || then === 0 ? null : ((now - then) / then) * 100;
const round1 = (n: number | null): number | null =>
  n === null ? null : Math.round(n * 10) / 10;

export function classifyOutcome(
  liqThen: number | null, liqNow: number | null, priceChangePct: number | null,
  poolFound: boolean, buysH24: number | null = null, sellsH24: number | null = null,
): Outcome {
  if (!poolFound) return "dead";
  if (liqNow === null) return "unknown";
  if (liqThen !== null && liqNow < Math.max(100, liqThen * 0.05)) return "dead";
  const liqChange = pctChange(liqThen, liqNow);
  if ((liqChange !== null && liqChange <= -70) ||
      (priceChangePct !== null && priceChangePct <= -70)) return "collapsed";
  if (liqNow >= 1000 &&
      (liqChange === null || liqChange >= -20) &&
      (priceChangePct === null || priceChangePct >= -30))
    return (buysH24 ?? 0) > 0 && (sellsH24 ?? 0) > 0 ? "healthy" : "quiet";
  return "weakened";
}

export function gradeVerdict(verdict: LedgerEntry["verdict"], outcome: Outcome): Grade {
  if (outcome === "unknown") return "unresolved";
  if (verdict === "AVOID")
    return outcome === "dead" || outcome === "collapsed" ? "correct"
      : outcome === "healthy" ? "wrong" : "unresolved";
  if (outcome === "quiet") return verdict === "SAFE" ? "wrong" : "unresolved";
  if (verdict === "CAUTION")
    return outcome === "healthy" ? "wrong" : "correct";
  return outcome === "healthy" ? "correct" : "wrong"; // SAFE
}

export async function buildScoreboard(root: string, cg: CoinGecko): Promise<Scoreboard> {
  const all = readLedger(root);
  const cutoff = Date.now() - 24 * 3600_000;
  const ledger = all.filter((e) => Date.parse(e.ts) <= cutoff);
  const tooYoungToGrade = all.length - ledger.length;
  // Fetch current state once per unique pool / token, grade every verdict.
  const poolCache = new Map<string, { found: boolean; liq: number | null; price: number | null;
    buysH24: number | null; sellsH24: number | null; volumeH24: number | null }>();
  const infoCache = new Map<string, {
    mint: string | null; freeze: string | null; honeypot: string | null; top10: number | null;
  }>();

  for (const e of ledger) {
    if (!poolCache.has(e.poolAddress)) {
      try {
        const { data } = await cg.poolByAddress(e.poolAddress);
        poolCache.set(e.poolAddress, {
          found: true,
          liq: num(data.attributes.reserve_in_usd),
          price: num(data.attributes.base_token_price_usd),
          buysH24: data.attributes.transactions?.h24?.buys ?? null,
          sellsH24: data.attributes.transactions?.h24?.sells ?? null,
          volumeH24: num(data.attributes.volume_usd?.h24),
        });
      } catch (err) {
        const msg = (err as Error).message;
        // A 404 means the pool no longer exists: that is data, not an error.
        poolCache.set(e.poolAddress, { found: !msg.includes("HTTP 404"), liq: null, price: null,
          buysH24: null, sellsH24: null, volumeH24: null });
      }
    }
    if (!infoCache.has(e.tokenAddress)) {
      try {
        const { data } = await cg.tokenInfo(e.tokenAddress);
        const t = data.attributes;
        infoCache.set(e.tokenAddress, {
          mint: t.mint_authority ?? null,
          freeze: t.freeze_authority ?? null,
          honeypot: t.is_honeypot ?? null,
          top10: num(t.holders?.distribution_percentage?.top_10),
        });
      } catch {
        infoCache.set(e.tokenAddress, { mint: null, freeze: null, honeypot: null, top10: null });
      }
    }
  }

  const rows: ScoreboardRow[] = ledger.map((e) => {
    const pool = poolCache.get(e.poolAddress)!;
    const info = infoCache.get(e.tokenAddress)!;
    const liqThen = num(e.metrics.liquidityUsd);
    const priceThen = num(e.metrics.priceUsd);
    const liqChange = round1(pctChange(liqThen, pool.liq));
    const priceChange = round1(pctChange(priceThen, pool.price));
    const outcome = classifyOutcome(liqThen, pool.liq, priceChange, pool.found, pool.buysH24, pool.sellsH24);
    const grade = gradeVerdict(e.verdict, outcome);
    const note = !pool.found
      ? "Pool no longer found on CoinGecko."
      : pool.liq === null
        ? "Current liquidity unknown — graded unresolved, not guessed."
        : `Liquidity ${liqChange === null ? "unknown" : liqChange + "%"}, ` +
          `price ${priceChange === null ? "unknown" : priceChange + "%"} since verdict.`;
    return {
      verdictTs: e.ts, tokenAddress: e.tokenAddress, symbol: e.symbol, name: e.name,
      poolAddress: e.poolAddress, verdict: e.verdict,
      liquidityThenUsd: liqThen, priceThenUsd: priceThen,
      mintAuthorityThen: (e.metrics.mintAuthority as string) ?? null,
      freezeAuthorityThen: (e.metrics.freezeAuthority as string) ?? null,
      isHoneypotThen: (e.metrics.isHoneypot as string) ?? null,
      liquidityNowUsd: pool.liq, priceNowUsd: pool.price,
      liquidityChangePct: liqChange, priceChangePct: priceChange,
      mintAuthorityNow: info.mint, freezeAuthorityNow: info.freeze,
      isHoneypotNow: info.honeypot, top10HolderPctNow: info.top10,
      buysH24Now: pool.buysH24, sellsH24Now: pool.sellsH24, volumeH24UsdNow: pool.volumeH24,
      outcome, grade, note,
      sources: [
        cg.sourceUrl(`/onchain/networks/solana/pools/${e.poolAddress}`),
        cg.sourceUrl(`/onchain/networks/solana/tokens/${e.tokenAddress}/info`),
      ],
    };
  });

  const byVerdict: Scoreboard["byVerdict"] = {};
  for (const r of rows) {
    byVerdict[r.verdict] ??= { total: 0, correct: 0, wrong: 0, unresolved: 0 };
    byVerdict[r.verdict].total++;
    byVerdict[r.verdict][r.grade]++;
  }
  const correct = rows.filter((r) => r.grade === "correct").length;
  const wrong = rows.filter((r) => r.grade === "wrong").length;
  const previous = readScoreboard(root);
  const history = [...(previous?.history ?? [])];
  if (previous && !history.some((h) => h.gradedAt === previous.gradedAt))
    history.push({ gradedAt: previous.gradedAt, verdictsGraded: previous.verdictsGraded,
      correct: previous.correct, wrong: previous.wrong, unresolved: previous.unresolved,
      accuracyPct: previous.accuracyPct, rulesVersion: previous.rulesVersion ?? "v1 (2026-12-09)" });
  const board: Scoreboard = {
    gradedAt: new Date().toISOString(),
    verdictsGraded: rows.length,
    correct, wrong,
    unresolved: rows.length - correct - wrong,
    accuracyPct: correct + wrong === 0 ? null : round1((correct / (correct + wrong)) * 100),
    byVerdict,
    rules:
      "dead = pool gone or liquidity < max($100, 5% of verdict-time); " +
      "collapsed = liquidity or price down >=70%; healthy = liquidity down <20%, " +
      "price down <30%, liquidity >= $1,000 AND real two-sided trades in the last 24h; " +
      "quiet = flat but no two-sided 24h market (unresolved, not a win for anyone); " +
      "weakened = anything else known; unknown = no current data (unresolved, never guessed). " +
      "Only verdicts at least 24h old are graded. " +
      "AVOID correct on dead/collapsed, wrong on healthy, unresolved otherwise. " +
      "CAUTION correct on dead/collapsed/weakened, wrong on healthy, unresolved on quiet/unknown. " +
      "SAFE correct only on healthy, wrong on dead/collapsed/weakened/quiet, unresolved on unknown.",
    rulesVersion: "v2 (2026-12-11)",
    tooYoungToGrade, history,
    rows,
    attribution: "On-chain data powered by GeckoTerminal (CoinGecko API)",
  };
  const dir = join(root, "data");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "scoreboard.json"), JSON.stringify(board, null, 2) + "\n");
  return board;
}

export function readScoreboard(root: string): Scoreboard | null {
  const p = join(root, "data", "scoreboard.json");
  if (!existsSync(p)) return null;
  try { return JSON.parse(readFileSync(p, "utf8")) as Scoreboard; } catch { return null; }
}

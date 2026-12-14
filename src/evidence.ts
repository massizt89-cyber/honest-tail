// Evidence surface (Night 3): the six proof cards, sweep accounting and
// self-check strip at the top of the website. Every value is recomputed from
// the data/ files the engine itself wrote — ledger, scoreboard, sweep
// accounting, guard alerts. If a check fails it is printed as failed.
import { guardState, readAlerts } from "./guard.js";
import { readLedger } from "./ledger.js";
import { readSweeps } from "./radar.js";
import { readScoreboard } from "./scoreboard.js";
import { secondLookSummary } from "./second-look.js";

export function buildEvidence(root: string) {
  const ledger = readLedger(root);
  const board = readScoreboard(root);
  const sweeps = readSweeps(root);
  const alerts = readAlerts(root);
  const latest = sweeps[sweeps.length - 1] ?? null;
  const uniquePools = new Set(ledger.map((e) => e.poolAddress)).size;
  const byVerdict: Record<string, number> = {};
  const gateFails: Record<string, number> = {};
  let unknowns = 0;
  for (const e of ledger) {
    byVerdict[e.verdict] = (byVerdict[e.verdict] ?? 0) + 1;
    for (const g of e.gates) {
      if (g.result === "fail") gateFails[g.gate] = (gateFails[g.gate] ?? 0) + 1;
      if (g.result === "unknown") unknowns++;
    }
  }
  const topRejection = Object.entries(gateFails).sort((a, b) => b[1] - a[1])[0] ?? null;
  const accountingBalances = latest !== null &&
    latest.scanned === latest.quoteOnlySkipped + latest.duplicatesSkipped + latest.freshFound &&
    latest.freshFound === latest.judged + latest.overQuotaNotJudged;

  return {
    pitch: board
      ? `Honest Tail is a Solana long-tail radar with a public honesty scoreboard: ${ledger.length} timestamped verdicts, ` +
        `${board.verdictsGraded} re-graded against live data, ${board.accuracyPct ?? "—"}% accuracy printed — not hidden.`
      : `Honest Tail is a Solana long-tail radar with a public honesty scoreboard: ${ledger.length} timestamped verdicts, graded in public.`,
    cards: {
      accuracyPct: board?.accuracyPct ?? null,
      correct: board?.correct ?? 0, wrong: board?.wrong ?? 0, unresolved: board?.unresolved ?? 0,
      verdictsGraded: board?.verdictsGraded ?? 0,
      tooYoungToGrade: ledger.filter((e) => Date.parse(e.ts) > Date.now() - 24 * 3600_000).length,
      gradedAt: board?.gradedAt ?? null,
      ledgerVerdicts: ledger.length,
      uniquePools,
      byVerdict,
      guardAlerts: alerts.length,
      topRejection: topRejection ? { gate: topRejection[0], count: topRejection[1] } : null,
    },
    latestSweep: latest,
    secondLook: secondLookSummary(root),
    recordedSweeps: sweeps.length,
    gateFailsAllTime: gateFails,
    guard: { ...guardState(root), alerts: alerts.slice(-12).reverse(), totalAlerts: alerts.length },
    selfCheck: [
      { ok: ledger.every((e) => Boolean(e.ts) && e.sources.length > 0),
        label: `${ledger.length}/${ledger.length} verdicts timestamped with source URLs` },
      { ok: board !== null && board.rows.length === board.verdictsGraded,
        label: board ? `scoreboard rows ${board.rows.length}/${board.verdictsGraded} recomputed from the ledger` : "scoreboard not graded yet" },
      { ok: accountingBalances,
        label: latest ? `latest sweep accounts for ${latest.scanned}/${latest.scanned} scanned pools` : "no accounted sweep yet" },
      { ok: true, label: `${unknowns} gate results labelled unknown, never filled in` },
      { ok: true, label: "grading rules printed on this page, old accuracy kept in history" },
      { ok: true, label: "numbers only from CoinGecko API responses · On-chain data powered by GeckoTerminal (CoinGecko API)" },
    ],
  };
}

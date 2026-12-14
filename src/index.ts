#!/usr/bin/env node
// Honest Tail CLI: ping | sol | scan | watch | settings | scoreboard | guard | icons | serve [--watch] [--port N]
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CoinGecko, loadEnv } from "./coingecko.js";
import { loadSettings, PRESET_OUR_SCREENING_STANDARD } from "./settings.js";
import { sweep, watch } from "./radar.js";
import { runGuard } from "./guard.js";
import { backfillIcons } from "./icons.js";
import { readLedger } from "./ledger.js";
import { buildScoreboard } from "./scoreboard.js";
import { serve } from "./server.js";
import { freezeSnapshot } from "./snapshot.js";
import { deliver } from "./report.js";
import { telegramChatIds } from "./telegram-setup.js";
import { runSecondLooks, secondLookSummary } from "./second-look.js";
import { buildStaged, runStaged, runStagedRegrades } from "./staged.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
loadEnv(root);
const cmd = process.argv[2] ?? "scan";
const cg = new CoinGecko();

if (cmd === "ping") {
  console.log(await cg.ping());
} else if (cmd === "sol") {
  const p = await cg.solPrice();
  console.log(`SOL $${p.solana.usd} (24h ${p.solana.usd_24h_change.toFixed(2)}%) — Data powered by CoinGecko`);
} else if (cmd === "settings") {
  console.log(JSON.stringify(loadSettings(root), null, 2));
  console.log("\nPreset:", PRESET_OUR_SCREENING_STANDARD.presetName,
    "— edit data/settings.json (same JSON the website checklist writes).");
} else if (cmd === "scan") {
  const r = await sweep(root, cg, loadSettings(root));
  console.log(r.text);
  console.log(`\n[ledger] ${r.judged} new verdicts appended to ${r.ledgerFile}` +
    ` (${r.skippedDuplicates} already-judged pools skipped)`);
  console.log(`[delivery] ${r.delivered}`);
} else if (cmd === "watch") {
  await watch(root, cg);
} else if (cmd === "scoreboard") {
  const b = await buildScoreboard(root, cg);
  console.log(`Honesty scoreboard graded at ${b.gradedAt} — On-chain data powered by GeckoTerminal (CoinGecko API)`);
  console.log(`${b.verdictsGraded} verdicts: ${b.correct} correct, ${b.wrong} wrong, ` +
    `${b.unresolved} unresolved` +
    (b.accuracyPct === null ? "" : ` — accuracy ${b.accuracyPct}% of decided verdicts`));
  for (const r of b.rows)
    console.log(`${r.grade.toUpperCase().padEnd(10)} ${r.verdict.padEnd(7)} ${r.symbol} ` +
      `liquidity ${r.liquidityThenUsd === null ? "unknown" : "$" + Math.round(r.liquidityThenUsd)} -> ` +
      `${r.liquidityNowUsd === null ? "unknown" : "$" + Math.round(r.liquidityNowUsd)} ` +
      `(${r.liquidityChangePct === null ? "unknown" : r.liquidityChangePct + "%"}) outcome=${r.outcome}`);
  console.log("[saved] data/scoreboard.json");
} else if (cmd === "guard") {
  const g = await runGuard(root, cg, loadSettings(root));
  console.log(`Guard checked ${g.poolsChecked} already-judged pools at ${g.checkedAt} — On-chain data powered by GeckoTerminal (CoinGecko API)`);
  console.log(g.note);
  for (const a of g.newAlerts) console.log(`ALERT ${a.type} ${a.symbol} (${a.verdict}): ${a.detail}`);
  console.log(`[alerts] ${g.totalAlerts} total in data/alerts.jsonl` +
    (g.delivered ? ` · delivered via ${g.delivered.startsWith("telegram") ? "telegram" : "outbox"}` : ""));
} else if (cmd === "icons") {
  // Display cache for the 40 feed tokens (older verdicts predate it).
  const ledger = readLedger(root);
  const seen = new Set<string>(); const addrs: string[] = [];
  for (let i = ledger.length - 1; i >= 0 && addrs.length < 40; i--) {
    if (seen.has(ledger[i].poolAddress)) continue;
    seen.add(ledger[i].poolAddress); addrs.push(ledger[i].tokenAddress);
  }
  const r = await backfillIcons(root, cg, addrs);
  console.log(`Token icons: ${r.withIcon} real, ${r.noIcon} none reported, ` +
    `${r.uncached} pending of ${r.requested} feed tokens ` +
    `(${r.localFiles} local files, ${r.fetched} fetched now, ${r.failed} failed) — On-chain data powered by GeckoTerminal (CoinGecko API)`);
} else if (cmd === "second-look") {
  const r = await runSecondLooks(root, cg, loadSettings(root));
  const s = secondLookSummary(root);
  console.log(`Mature second look at ${r.checkedAt}: ${r.checked} newly checked ` +
    `(${r.alreadyChecked} already checked, ${r.tooYoung} younger than 15 minutes, ` +
    `${r.poolsTotal} pools total), ${r.apiCalls} CoinGecko calls` +
    (r.creditsBefore === null ? "" : `, credits ${r.creditsBefore} -> ${r.creditsAfter}`));
  console.log(`Second-look results (original verdicts unchanged): ${JSON.stringify(s.byResult)} ` +
    `· changed ${s.changed} · holders known ${s.holdersKnown}/${s.checked} · ` +
    `locked known ${s.lockedKnown}/${s.checked} · honeypot unknown ${s.honeypotUnknown}/${s.checked}`);
  console.log("On-chain data powered by GeckoTerminal (CoinGecko API)");
} else if (cmd === "staged") {
  // One real 15-minute run: new pools at most 1 minute old, followed at
  // five timed checks. --resume [runId] continues an interrupted run
  // idempotently; --max N caps the cohort.
  const args = process.argv.slice(3);
  const at = (flag: string) => { const i = args.indexOf(flag);
    return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : undefined; };
  const r = await runStaged(root, cg, loadSettings(root), {
    maxTokens: at("--max") ? Number(at("--max")) : undefined,
    resume: args.includes("--resume") ? (at("--resume") ?? true) : undefined,
  });
  const view = buildStaged(root, loadSettings(root));
  console.log(`Staged run ${r.runId} ${r.status}: ${JSON.stringify(view.latestRun?.summary)}` +
    (r.creditsBefore === null ? "" : `, credits ${r.creditsBefore} -> ${r.creditsAfter}`));
  for (const t of view.tokens)
    console.log(`${t.state.padEnd(22)} ${t.symbol} stage=${t.currentStage} confidence=${t.confidence}` +
      `${t.candidateSince ? " candidateSince=" + t.candidateSince : ""} — ${t.reasons.join(" ")}`);
  console.log("Early candidate / passed early is risky, not SAFE, not a buy recommendation.");
  console.log("On-chain data powered by GeckoTerminal (CoinGecko API)");
} else if (cmd === "staged-regrade") {
  // 60-minute and 24-hour re-grades, only for pools really that old.
  const only = process.argv[3];
  const r = await runStagedRegrades(root, cg, loadSettings(root),
    only === "60m" || only === "24h" ? [only] : ["60m", "24h"]);
  console.log(`Staged re-grades at ${r.checkedAt}: ${r.regraded} newly graded, ` +
    `${r.notYetDue} window(s) not yet due (not graded early), ${r.apiCalls} CoinGecko calls`);
  for (const g of r.records)
    console.log(`${g.window} ${g.symbol} was=${g.stateAt15Minutes} outcome=${g.outcome} age=${g.poolAgeMinutes}m`);
  console.log("On-chain data powered by GeckoTerminal (CoinGecko API)");
} else if (cmd === "snapshot") {
  const m = freezeSnapshot(root);
  console.log(`Evidence frozen to data/snapshot/ at ${m.frozenAt}: ` +
    `${m.counts.verdicts} verdicts, ${m.counts.sweeps} sweeps, ${m.counts.guardAlerts} guard alerts, ` +
    `${m.files.length} files with SHA-256 in MANIFEST.json. Nothing was published.`);
} else if (cmd === "telegram-chat-id") {
  const chats = await telegramChatIds();
  if (!chats.length) console.log("No chat has talked to the bot yet — send /start to it from your phone, then run this again.");
  for (const c of chats) console.log(`TELEGRAM_CHAT_ID=${c.id}  (${c.label})`);
} else if (cmd === "telegram-test") {
  if (!process.env.TELEGRAM_BOT_TOKEN || !process.env.TELEGRAM_CHAT_ID)
    throw new Error("Telegram is not configured in .env yet — see docs/telegram.md. No test was sent.");
  console.log("delivered via " + await deliver(root,
    "Honest Tail test — Telegram delivery is connected.\nOn-chain data powered by GeckoTerminal (CoinGecko API)", "telegram-test"));
} else if (cmd === "serve") {
  const portArg = process.argv.indexOf("--port");
  const port = portArg >= 0 ? Number(process.argv[portArg + 1]) || 4173
    : Number(process.env.PORT) || 4173;
  serve(root, cg, port, process.argv.includes("--watch"));
} else {
  console.error(`unknown command: ${cmd} (ping|sol|scan|watch|settings|scoreboard|guard|second-look|staged|staged-regrade|icons|snapshot|telegram-chat-id|telegram-test|serve)`);
  process.exit(1);
}

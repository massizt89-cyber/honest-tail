// English memo/report formatting + Telegram delivery.
// If no bot token is configured, reports land in data/outbox/ so the exact
// message a user would receive is still produced from real data.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { LedgerEntry } from "./ledger.js";

const ICON = { SAFE: "🟢", CAUTION: "🟡", AVOID: "🔴" } as const;
const MARK = { pass: "✓", fail: "✗", unknown: "?", off: "–" } as const;

export function formatReport(entries: LedgerEntry[], sweptAt: string, scanned: number): string {
  const lines = [
    `📡 Honest Tail — sweep ${sweptAt}`,
    `Scanned ${scanned} fresh Solana pools. Shown ${entries.length} by your report setting:`,
    "",
  ];
  for (const e of entries) {
    lines.push(`${ICON[e.verdict]} ${e.verdict} — ${e.symbol} (${e.name})`);
    lines.push(`   token: ${e.tokenAddress}`);
    for (const g of e.gates.filter((x) => x.result !== "off"))
      lines.push(`   ${MARK[g.result]} ${g.detail}`);
    lines.push(`   source: ${e.sources[e.sources.length - 1]}`);
    lines.push("");
  }
  lines.push("Your trenching style. Your gates. Your radar.");
  lines.push("On-chain data powered by GeckoTerminal (CoinGecko API)");
  return lines.join("\n");
}

/** Telegram rejects messages over 4096 characters, and real reports here
 *  have measured 5,683 and 7,446 bytes (11 Dec 2026). Split on line
 *  boundaries, hard-splitting only a single over-long line. */
export function chunkTelegram(text: string, limit = 4000): string[] {
  const chunks: string[] = []; let cur = "";
  for (const line of text.split("\n")) {
    const pieces = line.length <= limit ? [line]
      : Array.from({ length: Math.ceil(line.length / limit) }, (_, i) => line.slice(i * limit, (i + 1) * limit));
    for (const piece of pieces) {
      if (cur && cur.length + 1 + piece.length > limit) { chunks.push(cur); cur = piece; }
      else cur = cur ? cur + "\n" + piece : piece;
    }
  }
  if (cur) chunks.push(cur);
  return chunks.length ? chunks : [""];
}

export async function deliver(root: string, text: string, prefix = "report"): Promise<string> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (token && chatId) {
    for (const part of chunkTelegram(text)) {
      const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: chatId, text: part, disable_web_page_preview: true }),
      });
      if (!res.ok) throw new Error(`Telegram sendMessage -> HTTP ${res.status}`);
    }
    return "telegram";
  }
  const dir = join(root, "data", "outbox");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${prefix}-${new Date().toISOString().replace(/[:.]/g, "-")}.md`);
  writeFileSync(file, text + "\n");
  return `outbox:${file} (TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID not set)`;
}

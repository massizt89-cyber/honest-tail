// Guard (build step 1, Night 3): keep watching tokens the radar already
// judged and warn when something material changes — liquidity pulled, price
// collapsed, pool gone, mint/freeze authority changed, honeypot flag raised,
// or holder count surging. Every alert carries then -> now numbers from live
// CoinGecko data. One alert per pool per change type (deduped forever in
// data/alerts.jsonl); observations live in data/guard-state.json so a holder
// surge can be measured even when the verdict-time count was unknown.
// Delivery reuses report.ts: Telegram when a bot token is configured, an
// honest outbox file when it is not. Nothing is faked either way.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CoinGecko } from "./coingecko.js";
import { readLedger, type LedgerEntry } from "./ledger.js";
import { deliver } from "./report.js";
import type { RadarSettings } from "./settings.js";

export type AlertType =
  | "pool_gone" | "liquidity_pulled" | "price_collapsed"
  | "mint_authority_changed" | "freeze_authority_changed"
  | "honeypot_flagged" | "holder_surge";

export interface GuardAlert {
  ts: string;
  type: AlertType;
  symbol: string; name: string;
  tokenAddress: string; poolAddress: string;
  verdict: LedgerEntry["verdict"];
  verdictTs: string;
  detail: string; // then -> now, sourced numbers only
  sources: string[];
}

interface Observation {
  ts: string;
  liquidityUsd: number | null; priceUsd: number | null;
  holderCount: number | null;
  mintAuthority: string | null; freezeAuthority: string | null;
  isHoneypot: string | null;
}

export interface GuardResult {
  checkedAt: string;
  poolsChecked: number;
  newAlerts: GuardAlert[];
  totalAlerts: number;
  delivered: string | null;
  note: string;
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined) return null;
  const n = Number(v); return Number.isFinite(n) ? n : null;
};
const usd = (n: number | null) => n === null ? "unknown" : "$" + Math.round(n).toLocaleString("en-US");
const pct = (then: number | null, now: number | null) =>
  then === null || now === null || then === 0 ? null : ((now - then) / then) * 100;

export function readAlerts(root: string): GuardAlert[] {
  const p = join(root, "data", "alerts.jsonl");
  if (!existsSync(p)) return [];
  return readFileSync(p, "utf8").split("\n").filter(Boolean)
    .map((l) => JSON.parse(l) as GuardAlert);
}

export function guardState(root: string): { lastCheckedAt: string | null; poolsObserved: number } {
  const p = join(root, "data", "guard-state.json");
  if (!existsSync(p)) return { lastCheckedAt: null, poolsObserved: 0 };
  try {
    const s = JSON.parse(readFileSync(p, "utf8")) as { lastCheckedAt: string; observations: object };
    return { lastCheckedAt: s.lastCheckedAt ?? null, poolsObserved: Object.keys(s.observations ?? {}).length };
  } catch { return { lastCheckedAt: null, poolsObserved: 0 }; }
}

export async function runGuard(root: string, cg: CoinGecko, s: RadarSettings): Promise<GuardResult> {
  const checkedAt = new Date().toISOString();
  if (!s.guard.enabled)
    return { checkedAt, poolsChecked: 0, newAlerts: [], totalAlerts: readAlerts(root).length,
      delivered: null, note: "Guard is switched off in your settings." };

  // Latest verdict per pool is the baseline a user actually saw.
  const latest = new Map<string, LedgerEntry>();
  for (const e of readLedger(root)) latest.set(e.poolAddress, e);
  const priorAlerts = readAlerts(root);
  const seen = new Set(priorAlerts.map((a) => `${a.poolAddress}:${a.type}`));
  const statePath = join(root, "data", "guard-state.json");
  const observations: Record<string, Observation> = existsSync(statePath)
    ? (JSON.parse(readFileSync(statePath, "utf8")).observations ?? {}) : {};

  const fresh: GuardAlert[] = [];
  const entries = [...latest.values()];
  // Small batches: live data without hammering the API.
  for (let i = 0; i < entries.length; i += 5) {
    await Promise.all(entries.slice(i, i + 5).map(async (e) => {
      const sources = [
        cg.sourceUrl(`/onchain/networks/solana/pools/${e.poolAddress}`),
        cg.sourceUrl(`/onchain/networks/solana/tokens/${e.tokenAddress}/info`),
      ];
      const push = (type: AlertType, detail: string) => {
        if (seen.has(`${e.poolAddress}:${type}`)) return;
        seen.add(`${e.poolAddress}:${type}`);
        fresh.push({ ts: checkedAt, type, symbol: e.symbol, name: e.name,
          tokenAddress: e.tokenAddress, poolAddress: e.poolAddress,
          verdict: e.verdict, verdictTs: e.ts, detail, sources });
      };
      let pool: { liq: number | null; price: number | null } | null = null;
      let gone = false;
      try {
        const { data } = await cg.poolByAddress(e.poolAddress);
        pool = { liq: num(data.attributes.reserve_in_usd), price: num(data.attributes.base_token_price_usd) };
      } catch (err) { gone = (err as Error).message.includes("HTTP 404"); }
      let info: Observation | null = null;
      try {
        const { data } = await cg.tokenInfo(e.tokenAddress);
        const t = data.attributes;
        info = { ts: checkedAt, liquidityUsd: pool?.liq ?? null, priceUsd: pool?.price ?? null,
          holderCount: t.holders?.count ?? null, mintAuthority: t.mint_authority ?? null,
          freezeAuthority: t.freeze_authority ?? null, isHoneypot: t.is_honeypot ?? null };
      } catch { /* token info unavailable: pool alerts below still stand */ }

      const liqThen = num(e.metrics.liquidityUsd), priceThen = num(e.metrics.priceUsd);
      if (gone) push("pool_gone", `pool no longer found on CoinGecko (liquidity at verdict ${usd(liqThen)})`);
      if (pool) {
        const dl = pct(liqThen, pool.liq), dp = pct(priceThen, pool.price);
        if (dl !== null && dl <= -s.guard.liquidityDropPct)
          push("liquidity_pulled",
            `liquidity ${usd(liqThen)} -> ${usd(pool.liq)} (${dl.toFixed(1)}%, your alert line -${s.guard.liquidityDropPct}%)`);
        if (dp !== null && dp <= -s.guard.priceDropPct)
          push("price_collapsed",
            `price ${priceThen} -> ${pool.price} USD (${dp.toFixed(1)}%, your alert line -${s.guard.priceDropPct}%)`);
      }
      if (info) {
        const before = observations[e.poolAddress];
        const authority = (label: "mint" | "freeze", then: unknown, now: string | null) => {
          if ((then === "yes" || then === "no") && (now === "yes" || now === "no") && then !== now)
            push(`${label}_authority_changed` as AlertType, `${label} authority ${then} -> ${now}`);
        };
        authority("mint", e.metrics.mintAuthority, info.mintAuthority);
        authority("freeze", e.metrics.freezeAuthority, info.freezeAuthority);
        if (info.isHoneypot === "yes" && e.metrics.isHoneypot !== "yes")
          push("honeypot_flagged", `honeypot flag ${e.metrics.isHoneypot ?? "unknown"} -> yes`);
        const holderThen = num(e.metrics.holderCount) ?? before?.holderCount ?? null;
        const surge = pct(holderThen, info.holderCount);
        if (surge !== null && surge >= s.guard.holderSurgePct &&
            holderThen !== null && info.holderCount !== null && info.holderCount - holderThen >= 10)
          push("holder_surge",
            `holders ${holderThen} -> ${info.holderCount} (+${surge.toFixed(1)}%, your alert line +${s.guard.holderSurgePct}%)`);
        observations[e.poolAddress] = info;
      }
    }));
  }

  mkdirSync(join(root, "data"), { recursive: true });
  writeFileSync(statePath, JSON.stringify({ lastCheckedAt: checkedAt, observations }, null, 2) + "\n");
  fresh.sort((a, b) => a.symbol.localeCompare(b.symbol) || a.type.localeCompare(b.type));
  let delivered: string | null = null;
  if (fresh.length) {
    appendFileSync(join(root, "data", "alerts.jsonl"),
      fresh.map((a) => JSON.stringify(a)).join("\n") + "\n");
    const text = [
      `🛡️ Honest Tail guard — ${fresh.length} change alert(s), ${checkedAt}`,
      `Re-checked ${entries.length} already-judged pools against live data.`, "",
      ...fresh.flatMap((a) => [
        `⚠️ ${a.type.replaceAll("_", " ")} — ${a.symbol} (${a.name}), judged ${a.verdict} at ${a.verdictTs}`,
        `   ${a.detail}`, `   token: ${a.tokenAddress}`, `   source: ${a.sources[0]}`, "",
      ]),
      "Your trenching style. Your gates. Your radar.", "On-chain data powered by GeckoTerminal (CoinGecko API)",
    ].join("\n");
    delivered = await deliver(root, text, "guard-alerts");
  }
  return { checkedAt, poolsChecked: entries.length, newAlerts: fresh,
    totalAlerts: priorAlerts.length + fresh.length, delivered,
    note: fresh.length ? `${fresh.length} new change alert(s).`
      : `No judged token crossed your guard thresholds in this check (${entries.length} pools re-checked).` };
}

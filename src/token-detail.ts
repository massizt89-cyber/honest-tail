// Token detail (owner order 11 Dec 2026): the live evidence behind one
// judged token — socials and pool fee, a real OHLCV chart, the pool's
// latest trades, and Beta top holders per wallet. Fetched only when a
// detail row is opened (5 CoinGecko calls), cached on disk for 5 minutes
// under data/token-detail/ (git-ignored), and only ever for a pool that
// is already in the verdict ledger, so this is not an open API proxy.
// Nothing here reads or writes a verdict: the ledger stays exactly as
// issued, and Beta holder data never moves a gate. Empty data stays
// "unknown", never zero; a failed call is reported per section so one
// dead endpoint never breaks the whole detail.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CoinGecko } from "./coingecko.js";
import type { LedgerEntry } from "./ledger.js";

export const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const CACHE_MS = 5 * 60_000;
const TRADES_SHOWN = 20;
const HOLDERS_SHOWN = 10;

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** External URLs from token metadata are untrusted claims: HTTPS only,
 *  no credentials, a real dotted hostname. Anything else is dropped. */
export function safeHttpsUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "https:" || u.username || u.password) return null;
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(u.hostname)) return null;
    return u.toString();
  } catch { return null; }
}
/** X handle as CoinGecko reports it (sometimes "user/status/123", seen
 *  live 11 Dec 2026) -> an x.com URL we build ourselves, or null. */
const xUrl = (h: unknown) =>
  typeof h === "string" && /^[A-Za-z0-9_]+(\/[A-Za-z0-9_]+)*$/.test(h.trim())
    ? `https://x.com/${h.trim()}` : null;
const telegramUrl = (h: unknown) =>
  typeof h === "string" && /^[A-Za-z0-9_]{3,64}$/.test(h.trim().replace(/^@/, ""))
    ? `https://t.me/${h.trim().replace(/^@/, "")}` : null;

type Section<T> = { status: "ok"; data: T } | { status: "error"; error: string };
async function section<T>(fn: () => Promise<T>): Promise<Section<T>> {
  try { return { status: "ok", data: await fn() }; }
  catch (err) {
    // CoinGecko errors carry the path and HTTP status, never the key.
    return { status: "error", error: (err as Error).message.slice(0, 200) };
  }
}

export interface TokenDetail {
  poolAddress: string; tokenAddress: string;
  fetchedAt: string; apiCalls: number; cacheMinutes: number;
  profile: Section<{
    developerAddress: string | null; gtVerified: boolean | null;
    websites: string[]; xUrl: string | null; telegramUrl: string | null;
    discordUrl: string | null; poolFeePct: number | null;
    poolFeeStatus: "ok" | "error";
  }>;
  chart: Section<{
    intervalLabel: string; intervalSeconds: number;
    /** [epochSeconds, open, high, low, close, volumeUsd], oldest first,
     *  traded intervals only (include_empty_intervals=false). */
    candles: number[][];
    gapCount: number; largestGapSeconds: number;
  }>;
  trades: Section<{
    returned: number; anomalous: number;
    developer: { buys: number; sells: number } | null;
    latest: { ts: string; kind: string; volumeUsd: number | null;
      wallet: string; txHash: string; isAnomalous: boolean; isDeveloper: boolean }[];
  }>;
  holders: Section<{
    lastUpdatedAt: string | null; returned: number;
    top: { rank: number; address: string; label: string | null;
      amount: number | null; percentage: number | null; valueUsd: number | null;
      buyCount: number | null; sellCount: number | null;
      unrealizedPnlUsd: number | null; realizedPnlUsd: number | null;
      isDeveloper: boolean; isPool: boolean }[];
  }>;
}

/** Candle interval by pool age: a token judged minutes after launch
 *  usually traded for minutes, so 15-second candles are the only ones
 *  with anything to show (measured 11 Dec 2026: 1-minute candles gave
 *  2 and 5 candles on the first two feed tokens). Older pools step up
 *  so the last 240 traded intervals still cover a readable window. */
function intervalFor(poolCreatedAt: string) {
  const ageMs = Date.now() - Date.parse(poolCreatedAt);
  if (!Number.isFinite(ageMs) || ageMs <= 48 * 3600_000)
    return { timeframe: "second" as const, aggregate: 15, seconds: 15, label: "15-second" };
  if (ageMs <= 7 * 86400_000)
    return { timeframe: "minute" as const, aggregate: 1, seconds: 60, label: "1-minute" };
  return { timeframe: "minute" as const, aggregate: 15, seconds: 900, label: "15-minute" };
}

const inflight = new Map<string, Promise<TokenDetail>>();

/** Recorded detail of any age, for the read-only demo: no API call, and
 *  the UI prints fetchedAt so it is never dressed up as live. */
export function cachedTokenDetail(root: string, entry: LedgerEntry): TokenDetail | null {
  const file = join(root, "data", "token-detail", `${entry.poolAddress}.json`);
  if (!BASE58.test(entry.poolAddress) || !existsSync(file)) return null;
  try { return JSON.parse(readFileSync(file, "utf8")) as TokenDetail; } catch { return null; }
}

export function tokenDetail(root: string, cg: CoinGecko, entry: LedgerEntry): Promise<TokenDetail> {
  const dir = join(root, "data", "token-detail");
  const file = join(dir, `${entry.poolAddress}.json`);
  if (BASE58.test(entry.poolAddress) && existsSync(file)) {
    try {
      const cached = JSON.parse(readFileSync(file, "utf8")) as TokenDetail;
      if (Date.now() - Date.parse(cached.fetchedAt) < CACHE_MS) return Promise.resolve(cached);
    } catch { /* unreadable cache = fetch fresh */ }
  }
  const running = inflight.get(entry.poolAddress);
  if (running) return running;
  const job = fetchDetail(cg, entry).then((detail) => {
    if (BASE58.test(entry.poolAddress)) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(file, JSON.stringify(detail));
    }
    return detail;
  }).finally(() => inflight.delete(entry.poolAddress));
  inflight.set(entry.poolAddress, job);
  return job;
}

async function fetchDetail(cg: CoinGecko, entry: LedgerEntry): Promise<TokenDetail> {
  const iv = intervalFor(entry.poolCreatedAt);
  // Profile needs two calls (token info + pool fee); the developer address
  // from token info is what marks developer trades and holdings, so the
  // other sections wait for it but still run if it fails.
  const [info, pool] = await Promise.all([
    section(() => cg.tokenInfo(entry.tokenAddress)),
    section(() => cg.poolByAddress(entry.poolAddress)),
  ]);
  const a = info.status === "ok" ? info.data.data.attributes : null;
  const developerAddress =
    a && typeof a.developer_address === "string" && BASE58.test(a.developer_address)
      ? a.developer_address : null;

  const [chart, trades, holders] = await Promise.all([
    section(async () => {
      const r = await cg.poolOhlcv(entry.poolAddress, iv.timeframe, iv.aggregate);
      const candles = (r.data.attributes.ohlcv_list || [])
        .filter((c) => Array.isArray(c) && c.length >= 6 && c.every((v) => Number.isFinite(Number(v))))
        .map((c) => c.slice(0, 6).map(Number))
        .sort((x, y) => x[0] - y[0]);
      let gapCount = 0, largestGapSeconds = 0;
      for (let i = 1; i < candles.length; i++) {
        const gap = candles[i][0] - candles[i - 1][0] - iv.seconds;
        if (gap > 0) { gapCount++; largestGapSeconds = Math.max(largestGapSeconds, gap); }
      }
      return { intervalLabel: iv.label, intervalSeconds: iv.seconds, candles, gapCount, largestGapSeconds };
    }),
    section(async () => {
      const r = await cg.poolTrades(entry.poolAddress);
      const all = (r.data || []).map((t) => t.attributes)
        .sort((x, y) => Date.parse(y.block_timestamp) - Date.parse(x.block_timestamp));
      const dev = developerAddress ? all.filter((t) => t.tx_from_address === developerAddress) : null;
      return {
        returned: all.length,
        anomalous: all.filter((t) => t.is_anomalous).length,
        // Counted over every trade the API returned, not just the shown
        // page — and only that: no bundle, wash-trading or intent claim.
        developer: dev ? { buys: dev.filter((t) => t.kind === "buy").length,
          sells: dev.filter((t) => t.kind === "sell").length } : null,
        latest: all.slice(0, TRADES_SHOWN).map((t) => ({
          ts: t.block_timestamp, kind: t.kind, volumeUsd: num(t.volume_in_usd),
          wallet: t.tx_from_address, txHash: t.tx_hash,
          isAnomalous: Boolean(t.is_anomalous),
          isDeveloper: Boolean(developerAddress && t.tx_from_address === developerAddress),
        })),
      };
    }),
    section(async () => {
      const r = await cg.topHolders(entry.tokenAddress);
      const list = r.data.attributes.holders || [];
      return {
        lastUpdatedAt: r.data.attributes.last_updated_at ?? null,
        returned: list.length,
        top: list.slice(0, HOLDERS_SHOWN).map((h) => ({
          rank: h.rank, address: h.address,
          label: typeof h.label === "string" && h.label ? h.label.slice(0, 60) : null,
          amount: num(h.amount), percentage: num(h.percentage), valueUsd: num(h.value),
          buyCount: num(h.total_buy_count), sellCount: num(h.total_sell_count),
          unrealizedPnlUsd: num(h.unrealized_pnl_usd), realizedPnlUsd: num(h.realized_pnl_usd),
          isDeveloper: Boolean(developerAddress && h.address === developerAddress),
          // The one identity we actually know: our own judged pool. A
          // bonding curve or another pool can also sit here unlabelled —
          // the UI says so instead of guessing who a big holder is.
          isPool: h.address === entry.poolAddress,
        })),
      };
    }),
  ]);

  return {
    poolAddress: entry.poolAddress, tokenAddress: entry.tokenAddress,
    fetchedAt: new Date().toISOString(), apiCalls: 5, cacheMinutes: CACHE_MS / 60000,
    profile: info.status === "error" ? info : { status: "ok", data: {
      developerAddress,
      gtVerified: typeof a!.gt_verified === "boolean" ? a!.gt_verified : null,
      websites: (a!.websites || []).map(safeHttpsUrl).filter((u): u is string => Boolean(u)).slice(0, 3),
      xUrl: xUrl(a!.twitter_handle), telegramUrl: telegramUrl(a!.telegram_handle),
      discordUrl: safeHttpsUrl(a!.discord_url),
      poolFeePct: pool.status === "ok" ? num(pool.data.data.attributes.pool_fee_percentage) : null,
      poolFeeStatus: pool.status,
    } },
    chart, trades, holders,
  };
}

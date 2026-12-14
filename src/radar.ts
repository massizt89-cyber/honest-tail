// The radar engine (build step 3): sweep fresh Solana pools, research each
// candidate, judge it against the user's gates, record every verdict, report.
// Night 2 hardening: pools already in the verdict ledger are never judged or
// reported twice (dedupe by pool address), the sweep pages deeper to fill its
// candidate quota with fresh pools, and watch mode re-reads data/settings.json
// before every sweep so website checklist changes take effect without a restart.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CoinGecko, addrOf } from "./coingecko.js";
import { evaluate } from "./gates.js";
import { recordIcons } from "./icons.js";
import { appendLedger, readLedger, type LedgerEntry } from "./ledger.js";
import { formatReport, deliver } from "./report.js";
import { intervalMs, loadSettings, type RadarSettings } from "./settings.js";

const QUOTE_ONLY = new Set([
  "So11111111111111111111111111111111111111112", // wrapped SOL
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // USDT
]);

/** Full accounting of one sweep: every scanned pool lands in exactly one
 *  bucket, so scanned = quoteOnly + duplicates + fresh and
 *  fresh = judged + overQuota. Nothing disappears silently. */
export interface SweepAccounting {
  sweptAt: string;
  scanned: number;
  quoteOnlySkipped: number;
  duplicatesSkipped: number;
  freshFound: number;
  judged: number;
  overQuotaNotJudged: number;
  byVerdict: Record<string, number>;
  gateFails: Record<string, number>;
  gateUnknowns: Record<string, number>;
  presetName: string;
}

export function readSweeps(root: string): SweepAccounting[] {
  const p = join(root, "data", "sweeps.jsonl");
  if (!existsSync(p)) return [];
  return readFileSync(p, "utf8").split("\n").filter(Boolean)
    .map((l) => JSON.parse(l) as SweepAccounting);
}

export interface SweepResult {
  accounting: SweepAccounting;
  scanned: number;
  judged: number;
  skippedDuplicates: number;
  shown: LedgerEntry[];
  entries: LedgerEntry[];
  ledgerFile: string;
  delivered: string;
  text: string;
  sweptAt: string;
}

export async function sweep(root: string, cg: CoinGecko, s: RadarSettings): Promise<SweepResult> {
  const now = new Date();
  const knownPools = new Set(readLedger(root).map((e) => e.poolAddress));

  // Page through fresh pools until we have 12 candidates never judged before.
  const fresh: Awaited<ReturnType<CoinGecko["newSolanaPools"]>>["data"] = [];
  let scanned = 0;
  let skippedDuplicates = 0;
  let quoteOnlySkipped = 0;
  for (let page = 1; page <= 3 && fresh.length < 12; page++) {
    const { data: pools } = await cg.newSolanaPools(page);
    scanned += pools.length;
    for (const p of pools) {
      if (QUOTE_ONLY.has(addrOf(p.relationships.base_token.data.id))) { quoteOnlySkipped++; continue; }
      if (knownPools.has(p.attributes.address)) { skippedDuplicates++; continue; }
      knownPools.add(p.attributes.address); // a pool repeated across pages is a duplicate too
      fresh.push(p);
    }
    if (pools.length === 0) break;
  }
  const candidates = fresh
    .sort((x, y) => Number(y.attributes.reserve_in_usd) - Number(x.attributes.reserve_in_usd))
    .slice(0, 12);

  // One multi-pool call enriches every candidate with the fields the
  // new_pools list does not carry (locked liquidity, launchpad details,
  // market cap). If it fails, the sweep still judges the list data and
  // those fields stay honestly unknown — never guessed.
  let enriched = new Map<string, (typeof candidates)[number]>();
  let multiSource: string | null = null;
  if (candidates.length) {
    try {
      const addrs = candidates.map((c) => c.attributes.address);
      const { data } = await cg.poolsByAddresses(addrs);
      enriched = new Map(data.map((d) => [d.attributes.address, d]));
      multiSource = cg.sourceUrl(`/onchain/networks/solana/pools/multi/${addrs.join(",")}`);
    } catch { /* locked/stage unknown this sweep */ }
  }

  const entries: LedgerEntry[] = [];
  const seenInfo = new Map<string, Awaited<ReturnType<CoinGecko["tokenInfo"]>>["data"] | null>();
  for (const listed of candidates) {
    const pool = enriched.get(listed.attributes.address) ?? listed;
    const tokenAddress = addrOf(pool.relationships.base_token.data.id);
    let info = null;
    try { info = (await cg.tokenInfo(tokenAddress)).data; } catch { /* unknown gates */ }
    seenInfo.set(tokenAddress, info);
    const ev = evaluate(pool, info, s, now);
    entries.push({
      ts: now.toISOString(), tokenAddress,
      symbol: info?.attributes.symbol ?? pool.attributes.name.split(" / ")[0],
      name: info?.attributes.name ?? pool.attributes.name,
      poolAddress: pool.attributes.address,
      dex: pool.relationships.dex.data.id,
      poolCreatedAt: pool.attributes.pool_created_at,
      verdict: ev.verdict, gates: ev.gates, metrics: ev.metrics, confidence: ev.confidence,
      activity: ev.activity, stage: ev.stage, riskLabel: ev.riskLabel,
      presetName: s.presetName,
      sources: [
        cg.sourceUrl("/onchain/networks/solana/new_pools?page=1"),
        ...(multiSource && enriched.has(listed.attributes.address) ? [multiSource] : []),
        cg.sourceUrl(`/onchain/networks/solana/tokens/${tokenAddress}/info`),
      ],
      recheck: null,
    });
    (entries[entries.length - 1] as LedgerEntry & { _strength?: number })._strength = ev.strength;
  }

  // Display cache only: real token icons from the responses this sweep
  // already fetched. Never written into the verdict ledger.
  await recordIcons(root, seenInfo);

  const ranked = [...entries].sort(
    (x, y) => ((y as never as { _strength: number })._strength ?? 0) -
              ((x as never as { _strength: number })._strength ?? 0));
  for (const e of entries) delete (e as never as { _strength?: number })._strength;

  const ledgerFile = entries.length ? appendLedger(root, entries) : `${root}/data/verdicts.jsonl`;
  const shown = s.display.mode === "top_n"
    ? ranked.slice(0, s.display.topN)
    : ranked.filter((e) => e.verdict !== "AVOID");
  const tally = (pick: (e: LedgerEntry) => string[]) => {
    const out: Record<string, number> = {};
    for (const e of entries) for (const k of pick(e)) out[k] = (out[k] ?? 0) + 1;
    return out;
  };
  const accounting: SweepAccounting = {
    sweptAt: now.toISOString(), scanned, quoteOnlySkipped,
    duplicatesSkipped: skippedDuplicates, freshFound: fresh.length,
    judged: entries.length, overQuotaNotJudged: fresh.length - entries.length,
    byVerdict: tally((e) => [e.verdict]),
    gateFails: tally((e) => e.gates.filter((g) => g.result === "fail").map((g) => g.gate)),
    gateUnknowns: tally((e) => e.gates.filter((g) => g.result === "unknown").map((g) => g.gate)),
    presetName: s.presetName,
  };
  mkdirSync(join(root, "data"), { recursive: true });
  appendFileSync(join(root, "data", "sweeps.jsonl"), JSON.stringify(accounting) + "\n");
  const text = formatReport(shown, now.toISOString(), scanned);
  const delivered = await deliver(root, text);
  return {
    accounting,
    scanned, judged: entries.length, skippedDuplicates, shown, entries,
    ledgerFile, delivered, text, sweptAt: now.toISOString(),
  };
}

/** Watch loop: sweep, then sleep for the user's configured frequency.
 *  Settings are re-read from data/settings.json before every sweep and
 *  before every sleep, so a website checklist change is honoured live. */
export async function watch(root: string, cg: CoinGecko) {
  for (;;) {
    const s = loadSettings(root);
    try {
      const r = await sweep(root, cg, s);
      console.log(`[${r.sweptAt}] scanned=${r.scanned} judged=${r.judged} ` +
        `duplicatesSkipped=${r.skippedDuplicates} delivered=${r.delivered}`);
    } catch (err) {
      console.error(`[${new Date().toISOString()}] sweep failed: ${(err as Error).message}`);
    }
    const wait = intervalMs(loadSettings(root));
    console.log(`next sweep in ${Math.round(wait / 1000)}s (frequency from data/settings.json)`);
    await new Promise((res) => setTimeout(res, wait));
  }
}

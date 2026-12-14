// CoinGecko API client (Analyst/Pro key from .env — never logged, never committed).
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

export function loadEnv(root: string): void {
  const p = join(root, ".env");
  if (!existsSync(p)) return;
  for (const line of readFileSync(p, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
  }
}

export class CoinGecko {
  private base: string;
  private header: string;
  private key: string;
  constructor() {
    this.key = process.env.COINGECKO_API_KEY ?? "";
    this.base = (process.env.COINGECKO_BASE_URL ?? "https://pro-api.coingecko.com/api/v3").replace(/\/$/, "");
    this.header = process.env.COINGECKO_API_HEADER ?? "x-cg-pro-api-key";
    // A key is required for API calls, not for serving the read-only demo
    // from already-recorded evidence (audit 12 Dec 2026).
  }
  /** Source URL for a path, safe to publish (contains no key). */
  sourceUrl(path: string): string { return this.base + path; }

  get hasKey(): boolean { return Boolean(this.key); }
  async get<T>(path: string): Promise<T> {
    if (!this.key) throw new Error("COINGECKO_API_KEY missing — copy .env.example to .env and fill it in.");
    const res = await fetch(this.base + path, {
      headers: { [this.header]: this.key, accept: "application/json" },
    });
    if (!res.ok) throw new Error(`CoinGecko ${path} -> HTTP ${res.status}`);
    return (await res.json()) as T;
  }
  ping() { return this.get<{ gecko_says: string }>("/ping"); }
  solPrice() {
    return this.get<{ solana: { usd: number; usd_24h_change: number } }>(
      "/simple/price?ids=solana&vs_currencies=usd&include_24hr_change=true");
  }
  newSolanaPools(page = 1) {
    return this.get<{ data: Pool[] }>(`/onchain/networks/solana/new_pools?page=${page}`);
  }
  tokenInfo(address: string) {
    return this.get<{ data: TokenInfo }>(`/onchain/networks/solana/tokens/${address}/info`);
  }
  /** Current state of one known pool — the scoreboard's re-check source. */
  poolByAddress(poolAddress: string) {
    return this.get<{ data: Pool }>(`/onchain/networks/solana/pools/${poolAddress}`);
  }
  /** Many pools in ONE call (up to 50 addresses). Measured 2026-12-11: the
   *  new_pools list carries neither locked_liquidity_percentage nor
   *  launchpad_details — only the specific/multi pool endpoints do — so a
   *  sweep enriches its whole candidate set with a single multi call. */
  poolsByAddresses(poolAddresses: string[]) {
    return this.get<{ data: Pool[] }>(
      `/onchain/networks/solana/pools/multi/${poolAddresses.slice(0, 50).join(",")}`);
  }
  /** Token-detail calls (11 Dec 2026), made only when a judged token's
   *  detail is opened and then cached — never for every pool in a sweep.
   *  Field shapes below were verified against live responses that day.
   *  include_empty_intervals=false on purpose: an interval with no swap
   *  is absent, never drawn as a flat candle pretending the price moved. */
  poolOhlcv(poolAddress: string, timeframe: "second" | "minute", aggregate: number) {
    return this.get<{ data: { attributes: { ohlcv_list: number[][] } } }>(
      `/onchain/networks/solana/pools/${poolAddress}/ohlcv/${timeframe}` +
      `?aggregate=${aggregate}&limit=240&currency=usd&token=base&include_empty_intervals=false`);
  }
  /** Default window, verified live: the last 300 trades of the past 24h.
   *  include_anomalous=true so flagged trades are shown and labelled
   *  as CoinGecko flagged them, not silently dropped. */
  poolTrades(poolAddress: string) {
    return this.get<{ data: PoolTrade[]; meta?: { next_cursor: string | null } }>(
      `/onchain/networks/solana/pools/${poolAddress}/trades?include_anomalous=true`);
  }
  /** Beta at CoinGecko. Solana max 40 holders; PnL fields may be null and
   *  a brand-new token may return an empty list (measured 11 Dec 2026). */
  topHolders(tokenAddress: string) {
    return this.get<{ data: { attributes: { last_updated_at: string | null; holders: TopHolder[] } } }>(
      `/onchain/networks/solana/tokens/${tokenAddress}/top_holders?holders=max&include_pnl_details=true`);
  }
}

export interface PoolTrade {
  attributes: {
    block_timestamp: string; tx_hash: string; tx_from_address: string;
    kind: string; volume_in_usd: string; is_anomalous: boolean;
  };
}
export interface TopHolder {
  rank: number; address: string; label: string | null;
  amount: string | null; percentage: string | null; value: string | null;
  total_buy_count: number | null; total_sell_count: number | null;
  unrealized_pnl_usd: string | null; realized_pnl_usd: string | null;
}

/** Launchpad (bonding-curve) details, present only on launchpad pools. */
export interface LaunchpadDetails {
  graduation_percentage: number | null;
  completed: boolean;
  completed_at: string | null;
  migrated_destination_pool_address: string | null;
}

export interface Pool {
  id: string;
  attributes: {
    address: string; name: string; pool_created_at: string;
    base_token_price_usd: string; fdv_usd: string | null;
    /** null whenever CoinGecko has not verified a market cap — never filled
     *  in from FDV. Measured 2026-12-11: null on all 20 new pools sampled. */
    market_cap_usd?: string | null;
    reserve_in_usd: string | null; // null seen live 2026-12-11 on a minutes-old pool
    /** Specific/multi pool endpoints only; null = not reported (unknown,
     *  never 0 and never safe). CoinGecko updates it daily, so brand-new
     *  pools are often null — measured 2026-12-11, see build notes. */
    locked_liquidity_percentage?: string | null;
    /** Pool trading fee, NOT a token tax. Null on every pump-fun/pumpswap
     *  pool sampled live 11 Dec 2026 — unknown, never printed as 0%. */
    pool_fee_percentage?: string | number | null;
    launchpad_details?: LaunchpadDetails | null;
    // Real windows measured 2026-12-11: m5, m15, m30, h1, h6, h24.
    volume_usd: Record<string, string>;
    price_change_percentage: Record<string, string>;
    transactions: Record<string, { buys: number; sells: number; buyers: number; sellers: number; unique_traders?: number }>;
  };
  relationships: {
    base_token: { data: { id: string } };
    quote_token: { data: { id: string } };
    dex: { data: { id: string } };
  };
}

export interface TokenInfo {
  attributes: {
    address: string; name: string; symbol: string;
    /** Real token icon, verified live 2026-12-11: image_url plus
     *  image {thumb 30px, small 50px, large}; null when none is reported.
     *  Display only — see src/icons.ts. */
    image_url?: string | null;
    image?: { thumb?: string | null; small?: string | null; large?: string | null } | null;
    gt_score: number | null; gt_verified: boolean;
    holders: {
      count: number | null;
      distribution_percentage: { top_10?: string; "11_20"?: string; rest?: string } | null;
    };
    mint_authority: string; freeze_authority: string;
    is_honeypot: string; is_nsfw: boolean;
    developer_holding_percentage: string | null;
    websites: string[]; twitter_handle: string | null; telegram_handle: string | null;
    /** Verified live 11 Dec 2026. developer_address is CoinGecko's own
     *  label (not "creator"); socials are unverified unless gt_verified. */
    developer_address?: string | null; discord_url?: string | null;
  };
}

/** "solana_<address>" relationship id -> bare address. */
export const addrOf = (id: string) => id.replace(/^solana_/, "");

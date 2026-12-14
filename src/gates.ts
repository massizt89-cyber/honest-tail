// Screening gates + verdict. Every number in a verdict comes from a
// CoinGecko response field; missing data is "unknown", never invented.
// No data != scam: unknown gates push toward CAUTION, not AVOID.
import type { Pool, TokenInfo } from "./coingecko.js";
import type { RadarSettings } from "./settings.js";

export type GateResult = "pass" | "fail" | "unknown" | "off";
export type Verdict = "SAFE" | "CAUTION" | "AVOID";

export interface GateOutcome {
  gate: string; result: GateResult; critical: boolean;
  detail: string; // human-readable, carries the sourced number
}

export interface Evaluation {
  verdict: Verdict;
  gates: GateOutcome[];
  /** Strength score for top-N ranking: passes first, then liquidity. */
  strength: number;
  /** Confidence is only data completeness: known active gates / active gates. */
  confidence: { label: "high" | "medium" | "low"; known: number; active: number };
  metrics: Record<string, number | string | boolean | null>;
  activity: ActivitySignal;
  stage: PoolStage;
  /** One-line risk label shown next to the verdict (English, for judges). */
  riskLabel: string;
}

/** Open activity signal — arithmetic on reported 1h fields, printed with
 *  its numbers. It is a displayed signal, NOT a gate, and it never claims
 *  wash trading: summary counts cannot prove two wallets share an owner.
 *  Rule (documented, deliberately simple): "active" = at least 20 unique
 *  traders in 1h AND a two-sided market (buys > 0 and sells > 0);
 *  "thin" = data present but that line not met; "unknown" = the 1h
 *  transaction block or unique_traders was not reported. */
export interface ActivitySignal {
  label: "active" | "thin" | "unknown";
  window: "h1";
  uniqueTraders: number | null;
  buyers: number | null; sellers: number | null;
  buys: number | null; sells: number | null;
  /** (buys + sells) / uniqueTraders; null when either side is missing. */
  txPerTrader: number | null;
  /** 1h volume / pool liquidity; null when either side is missing/zero. */
  volumeToLiquidity: number | null;
  twoSided: boolean | null;
}
export const ACTIVITY_RULE =
  "active = >=20 unique traders in 1h and a two-sided market (buys and sells both > 0); thin = data present below that line; unknown = 1h traders not reported. A displayed signal, not a gate, and not a wash-trading claim.";

/** Life stage from CoinGecko launchpad_details. Absent details are printed
 *  as a regular pool — that means no launchpad details were reported, not
 *  proof the token never touched a launchpad. */
export interface PoolStage {
  kind: "bonding" | "graduated" | "regular";
  graduationPct: number | null;
  completed: boolean | null;
  completedAt: string | null;
  destinationPoolAddress: string | null;
}

const num = (v: string | number | null | undefined): number | null => {
  if (v === null || v === undefined) return null;
  const n = Number(v); return Number.isFinite(n) ? n : null;
};
const usd = (n: number) => "$" + n.toLocaleString("en-US", { maximumFractionDigits: 0 });

export function evaluate(pool: Pool, info: TokenInfo | null, s: RadarSettings, now = new Date()): Evaluation {
  const a = pool.attributes;
  const t = info?.attributes;
  const liquidity = num(a.reserve_in_usd);
  const ageMin = (now.getTime() - Date.parse(a.pool_created_at)) / 60_000;
  const top10 = num(t?.holders?.distribution_percentage?.top_10);
  const devPct = num(t?.developer_holding_percentage);
  const lockedPct = num(a.locked_liquidity_percentage);
  const lp = a.launchpad_details ?? null;
  const stage: PoolStage = lp
    ? { kind: lp.completed ? "graduated" : "bonding",
        graduationPct: num(lp.graduation_percentage), completed: lp.completed,
        completedAt: lp.completed_at ?? null,
        destinationPoolAddress: lp.migrated_destination_pool_address ?? null }
    : { kind: "regular", graduationPct: null, completed: null,
        completedAt: null, destinationPoolAddress: null };
  const tx = a.transactions?.h1;
  const unique = tx?.unique_traders ?? null;
  const twoSided = tx ? tx.buys > 0 && tx.sells > 0 : null;
  const volH1 = num(a.volume_usd?.h1);
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const activity: ActivitySignal = {
    label: !tx || unique === null ? "unknown"
      : unique >= 20 && twoSided ? "active" : "thin",
    window: "h1", uniqueTraders: unique,
    buyers: tx?.buyers ?? null, sellers: tx?.sellers ?? null,
    buys: tx?.buys ?? null, sells: tx?.sells ?? null,
    txPerTrader: tx && unique ? round2((tx.buys + tx.sells) / unique) : null,
    volumeToLiquidity: volH1 !== null && liquidity ? round2(volH1 / liquidity) : null,
    twoSided,
  };
  const g = s.gates;
  const out: GateOutcome[] = [];
  const add = (gate: string, enabled: boolean, critical: boolean,
               result: GateResult, detail: string) =>
    out.push({ gate, result: enabled ? result : "off", critical, detail });

  add("minLiquidityUsd", g.minLiquidityUsd.enabled, false,
    liquidity === null ? "unknown" : liquidity >= g.minLiquidityUsd.threshold ? "pass" : "fail",
    `liquidity ${liquidity === null ? "unknown" : usd(liquidity)} vs min ${usd(g.minLiquidityUsd.threshold)}`);
  // Night 3, from measured data: on 2026-12-09 every re-checked bonding-curve
  // token reported top-10 at 97.8-100.0%, so the field evidently includes the
  // curve/pool account. Until its semantics are verified it is never
  // pass/fail scored; while the user leaves it on, its unknown blocks SAFE
  // (audit 12 Dec 2026: the old wording said "not scored" and hid that).
  add("maxTop10HolderPct", g.maxTop10HolderPct.enabled, false, "unknown",
    `top-10 holders ${top10 === null ? "unknown yet" : top10.toFixed(1) + "%"} vs max ${g.maxTop10HolderPct.threshold}% (bonding-curve semantics unverified; not pass/fail scored, unknown blocks SAFE)`);
  add("mintAuthorityOff", g.mintAuthorityOff.enabled, true,
    t?.mint_authority === "no" ? "pass" : t?.mint_authority === "yes" ? "fail" : "unknown",
    `mint authority: ${t?.mint_authority ?? "unknown"}`);
  add("freezeAuthorityOff", g.freezeAuthorityOff.enabled, true,
    t?.freeze_authority === "no" ? "pass" : t?.freeze_authority === "yes" ? "fail" : "unknown",
    `freeze authority: ${t?.freeze_authority ?? "unknown"}`);
  // Night 3, from measured data: every Night 1-2 pool was 0.4-2.9 minutes old,
  // so "too young" failed 60/60 and turned small quiet pools AVOID on age plus
  // one more non-critical miss. Youth is missing evidence, not evidence of a
  // scam: it blocks SAFE as unknown, and the guard re-checks the token later.
  add("minTokenAgeMinutes", g.minTokenAgeMinutes.enabled, false,
    ageMin >= g.minTokenAgeMinutes.threshold ? "pass" : "unknown",
    `pool age ${ageMin.toFixed(1)} min vs min ${g.minTokenAgeMinutes.threshold} min${ageMin >= g.minTokenAgeMinutes.threshold ? "" : " (too young to judge yet)"}`);
  add("securityFlags", g.securityFlags.enabled, true,
    !t ? "unknown" : (t.is_honeypot === "yes" || t.is_nsfw) ? "fail"
      : t.is_honeypot === "unknown" ? "unknown" : "pass",
    `honeypot: ${t?.is_honeypot ?? "unknown"}, nsfw: ${t?.is_nsfw ?? "unknown"}`);
  add("maxDeveloperHoldingPct", g.maxDeveloperHoldingPct.enabled, false,
    devPct === null ? "unknown" : devPct <= g.maxDeveloperHoldingPct.threshold ? "pass" : "fail",
    `developer holding ${devPct === null ? "unknown" : devPct.toFixed(2) + "%"} vs max ${g.maxDeveloperHoldingPct.threshold}%`);

  // Locked liquidity (11 Dec 2026). The gate judges only the reported
  // percentage against the user's line; the life stage is recorded
  // separately. Null = unknown (CoinGecko updates this field daily, so
  // most brand-new pools are null). Non-critical on measured evidence:
  // established Orca pools report 0.0% because concentrated-liquidity
  // positions are simply not locked — 0% is a risk to weigh, not proof
  // of a scam. A bonding curve at 100% is governed by the curve, which
  // the detail says out loud instead of calling it safe.
  add("minLockedLiquidityPct", g.minLockedLiquidityPct.enabled, false,
    lockedPct === null ? "unknown"
      : lockedPct >= g.minLockedLiquidityPct.threshold ? "pass" : "fail",
    `locked liquidity ${lockedPct === null ? "unknown (not reported)" : lockedPct.toFixed(1) + "%"} vs min ${g.minLockedLiquidityPct.threshold}%` +
    (stage.kind === "bonding" && lockedPct !== null
      ? " (bonding curve — liquidity governed by the curve, not a safety guarantee)" : ""));

  const active = out.filter((x) => x.result !== "off");
  const fails = active.filter((x) => x.result === "fail");
  const criticalFail = fails.some((x) => x.critical);
  const unknowns = active.filter((x) => x.result === "unknown").length;
  const passes = active.filter((x) => x.result === "pass").length;

  const verdict: Verdict =
    criticalFail || fails.length >= 2 ? "AVOID"
    : fails.length === 1 || unknowns > 0 ? "CAUTION"
    : "SAFE";

  // One-line risk label, fixed priority: hard flags first, then failed
  // gates with their numbers, then a one-sided market, then what is simply
  // not known. Only reported fields can produce a label.
  const failed = (gate: string) => fails.some((x) => x.gate === gate);
  const riskLabel =
    t?.is_honeypot === "yes" ? "Honeypot flagged"
    : t?.mint_authority === "yes" ? "Mint authority live"
    : t?.freeze_authority === "yes" ? "Freeze authority live"
    : failed("minLockedLiquidityPct") && lockedPct !== null
      ? `Liquidity only ${lockedPct.toFixed(1)}% locked`
    : failed("maxDeveloperHoldingPct") && devPct !== null
      ? `Developer holds ${devPct.toFixed(1)}%`
    : failed("minLiquidityUsd") && liquidity !== null
      ? `Thin liquidity ${usd(liquidity)}`
    : tx && tx.buys + tx.sells > 0 && !twoSided ? "One-sided market (1h)"
    : lockedPct === null ? "Locked liquidity unknown"
    : activity.label === "thin" ? "Thin activity (1h)"
    : unknowns > 0 ? "Some checks unknown"
    : "No gate risk flagged";

  return {
    verdict, gates: out, activity, stage, riskLabel,
    confidence: {
      known: active.length - unknowns, active: active.length,
      label: unknowns === 0 ? "high" : active.length && (active.length - unknowns) / active.length >= 0.75 ? "medium" : "low",
    },
    strength: passes * 1e12 + (liquidity ?? 0),
    metrics: {
      liquidityUsd: liquidity, fdvUsd: num(a.fdv_usd),
      marketCapUsd: num(a.market_cap_usd), lockedLiquidityPct: lockedPct,
      priceUsd: num(a.base_token_price_usd), poolAgeMinutes: Math.round(ageMin * 10) / 10,
      volumeH1Usd: num(a.volume_usd?.h1), priceChangeH1Pct: num(a.price_change_percentage?.h1),
      buyersH1: a.transactions?.h1?.buyers ?? null, sellersH1: a.transactions?.h1?.sellers ?? null,
      buysH1: a.transactions?.h1?.buys ?? null, sellsH1: a.transactions?.h1?.sells ?? null,
      volumeH24Usd: num(a.volume_usd?.h24),
      buysH24: a.transactions?.h24?.buys ?? null, sellsH24: a.transactions?.h24?.sells ?? null,
      // Extra real windows for the Radar table (m5/m15/m30/h1/h6/h24 exist
      // in the response; the table windows are stored flat, null if absent).
      volumeM5Usd: num(a.volume_usd?.m5), volumeH6Usd: num(a.volume_usd?.h6),
      priceChangeM5Pct: num(a.price_change_percentage?.m5),
      priceChangeH24Pct: num(a.price_change_percentage?.h24),
      buysM5: a.transactions?.m5?.buys ?? null, sellsM5: a.transactions?.m5?.sells ?? null,
      buyersM5: a.transactions?.m5?.buyers ?? null, sellersM5: a.transactions?.m5?.sellers ?? null,
      uniqueTradersM5: a.transactions?.m5?.unique_traders ?? null,
      uniqueTradersH1: unique,
      buyersH24: a.transactions?.h24?.buyers ?? null, sellersH24: a.transactions?.h24?.sellers ?? null,
      uniqueTradersH24: a.transactions?.h24?.unique_traders ?? null,
      holderCount: t?.holders?.count ?? null, top10HolderPct: top10,
      mintAuthority: t?.mint_authority ?? null, freezeAuthority: t?.freeze_authority ?? null,
      isHoneypot: t?.is_honeypot ?? null, isNsfw: t?.is_nsfw ?? null,
      developerHoldingPct: devPct,
      gtScore: t?.gt_score ?? null,
    },
  };
}

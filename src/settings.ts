// User settings — stored as plain JSON so the website (stage 2) and the
// Telegram bot read/write the exact same structure. Nothing here is
// Telegram-specific; the checklist below is what the website renders.
import { mkdirSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface GateSetting {
  enabled: boolean;
  /** Threshold the user controls; meaning depends on the gate. */
  threshold: number;
}

export interface RadarSettings {
  version: 1;
  presetName: string;
  /** How often the radar sweeps. Either every N minutes, or N times a day. */
  frequency: { mode: "every_minutes" | "times_per_day"; value: number };
  /** Show every token that passes, or only the strongest top N. */
  display: { mode: "all_passing" | "top_n"; topN: number };
  /** Screening checklist — every gate can be toggled and re-thresholded. */
  gates: {
    minLiquidityUsd: GateSetting;      // pool reserve >= threshold (USD)
    maxTop10HolderPct: GateSetting;    // top-10 holder share <= threshold (%)
    mintAuthorityOff: GateSetting;     // threshold unused (0)
    freezeAuthorityOff: GateSetting;   // threshold unused (0)
    minTokenAgeMinutes: GateSetting;   // pool age >= threshold (minutes)
    securityFlags: GateSetting;        // not honeypot / not NSFW (threshold unused)
    maxDeveloperHoldingPct: GateSetting; // dev wallet share <= threshold (%)
    minLockedLiquidityPct: GateSetting;  // locked liquidity >= threshold (%); null = unknown
  };
  /** Guard thresholds (Night 3): change alerts for already-judged tokens.
   *  User-controlled in the same website checklist, never hard-coded. */
  guard: {
    enabled: boolean;
    liquidityDropPct: number; // alert when pool liquidity falls at least this %
    priceDropPct: number;     // alert when price falls at least this %
    holderSurgePct: number;   // alert when holder count rises at least this %
  };
}

/** "Our screening standard" — the owner's daily airdrop-screening gates,
 *  shipped as an editable starting point, never hard-coded behaviour. */
export const PRESET_OUR_SCREENING_STANDARD: RadarSettings = {
  version: 1,
  presetName: "our-screening-standard",
  frequency: { mode: "every_minutes", value: 15 },
  display: { mode: "top_n", topN: 5 },
  gates: {
    minLiquidityUsd: { enabled: true, threshold: 5000 },
    maxTop10HolderPct: { enabled: true, threshold: 35 },
    mintAuthorityOff: { enabled: true, threshold: 0 },
    freezeAuthorityOff: { enabled: true, threshold: 0 },
    minTokenAgeMinutes: { enabled: true, threshold: 10 },
    securityFlags: { enabled: true, threshold: 0 },
    maxDeveloperHoldingPct: { enabled: true, threshold: 5 },
    // 80% starting line, user-movable. Measured 2026-12-11 across 40 real
    // pools: every reported value was 100.0 or effectively 0, so any line
    // between those reads the same today; 80 leaves room for partially
    // locked pools instead of demanding a perfect 100. Null is unknown.
    minLockedLiquidityPct: { enabled: true, threshold: 80 },
  },
  // 70% mirrors the scoreboard's pre-declared "collapsed" line, so the guard
  // and the grader speak the same language; the user can move all three.
  guard: { enabled: true, liquidityDropPct: 70, priceDropPct: 70, holderSurgePct: 100 },
};

export function settingsPath(root: string): string {
  return join(root, "data", "settings.json");
}

export function loadSettings(root: string): RadarSettings {
  const p = settingsPath(root);
  if (!existsSync(p)) return structuredClone(PRESET_OUR_SCREENING_STANDARD);
  const raw = JSON.parse(readFileSync(p, "utf8")) as Partial<RadarSettings>;
  // Merge over the preset so older/partial files (e.g. from the website)
  // never crash the engine.
  const base = structuredClone(PRESET_OUR_SCREENING_STANDARD);
  return {
    ...base, ...raw,
    frequency: { ...base.frequency, ...(raw.frequency ?? {}) },
    display: { ...base.display, ...(raw.display ?? {}) },
    gates: { ...base.gates, ...(raw.gates ?? {}) },
    guard: { ...base.guard, ...(raw.guard ?? {}) },
  };
}

export function intervalMs(s: RadarSettings): number {
  return s.frequency.mode === "every_minutes"
    ? Math.max(1, s.frequency.value) * 60_000
    : Math.round(86_400_000 / Math.max(1, s.frequency.value));
}

/** Validate + persist settings written by the website checklist. The file
 *  written here is the exact data/settings.json the radar engine reads. */
export function saveSettings(root: string, input: unknown): RadarSettings {
  const raw = (input ?? {}) as Partial<RadarSettings>;
  const base = structuredClone(PRESET_OUR_SCREENING_STANDARD);
  const merged: RadarSettings = {
    ...base, ...raw, version: 1,
    presetName: typeof raw.presetName === "string" && raw.presetName ? raw.presetName : "custom",
    frequency: { ...base.frequency, ...(raw.frequency ?? {}) },
    display: { ...base.display, ...(raw.display ?? {}) },
    gates: { ...base.gates, ...(raw.gates ?? {}) },
    guard: { ...base.guard, ...(raw.guard ?? {}) },
  };
  if (!["every_minutes", "times_per_day"].includes(merged.frequency.mode))
    throw new Error("frequency.mode must be every_minutes or times_per_day");
  merged.frequency.value = Math.min(1440, Math.max(1, Math.round(Number(merged.frequency.value) || 15)));
  if (!["all_passing", "top_n"].includes(merged.display.mode))
    throw new Error("display.mode must be all_passing or top_n");
  merged.display.topN = Math.min(50, Math.max(1, Math.round(Number(merged.display.topN) || 5)));
  for (const key of Object.keys(base.gates) as (keyof RadarSettings["gates"])[]) {
    const g = merged.gates[key];
    merged.gates[key] = {
      enabled: Boolean(g?.enabled),
      threshold: Math.max(0, Number(g?.threshold) || 0),
    };
  }
  merged.gates.minLockedLiquidityPct.threshold =
    Math.min(100, merged.gates.minLockedLiquidityPct.threshold);
  merged.guard = {
    enabled: Boolean(merged.guard.enabled),
    liquidityDropPct: Math.min(100, Math.max(1, Number(merged.guard.liquidityDropPct) || 70)),
    priceDropPct: Math.min(100, Math.max(1, Number(merged.guard.priceDropPct) || 70)),
    holderSurgePct: Math.min(1000, Math.max(1, Number(merged.guard.holderSurgePct) || 100)),
  };
  const dir = join(root, "data");
  mkdirSync(dir, { recursive: true });
  writeFileSync(settingsPath(root), JSON.stringify(merged, null, 2) + "\n");
  return merged;
}

/** Metadata the website needs to render the locked-liquidity control
 *  without hard-coding its meaning in the UI. Exposed via /api/state. */
export const GATE_META = {
  minLockedLiquidityPct: {
    label: "Minimum locked liquidity",
    unit: "%",
    min: 0, max: 100, step: 5,
    direction: "at_least",
    source: "CoinGecko locked_liquidity_percentage (multi-pool endpoint)",
    help: "Share of pool liquidity CoinGecko reports as locked. Not reported = unknown, never a pass and never a fail. A bonding curve reporting 100% is governed by the curve — that alone is not a safety guarantee.",
  },
} as const;

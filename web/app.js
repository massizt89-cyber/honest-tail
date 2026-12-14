// Honest Tail dashboard. All numbers come from /api/state, which reads the
// same data/ files the radar engine writes. Motion: GSAP, transform/opacity
// only, ambient loops pause when the tab is hidden and stop entirely under
// prefers-reduced-motion. No invented metrics anywhere on this page.
"use strict";

const $ = (id) => document.getElementById(id);
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const hasGsap = typeof window.gsap !== "undefined";

const GATES = [
  { key: "minLiquidityUsd", name: "Minimum liquidity", unit: "$", min: 0, max: 50000, step: 500,
    desc: "Tokens below this pool liquidity are rejected.", fmt: (v) => "$" + Number(v).toLocaleString("en-US") },
  { key: "maxTop10HolderPct", name: "Top-10 holder concentration", unit: "%", min: 5, max: 100, step: 1,
    desc: "Not pass/fail scored: bonding-curve tokens report about 98–100% here (the field evidently includes the curve), so it is not trusted as a hard gate. While this is on, its unknown still blocks SAFE.", fmt: (v) => v + "%" },
  { key: "mintAuthorityOff", name: "Mint authority must be off", toggleOnly: true,
    desc: "Rejected while the creator can still mint new supply." },
  { key: "freezeAuthorityOff", name: "Freeze authority must be off", toggleOnly: true,
    desc: "Rejected while the creator can freeze holder wallets." },
  { key: "minTokenAgeMinutes", name: "Minimum pool age", unit: "min", min: 0, max: 120, step: 1,
    desc: "Younger pools are unknown, not guilty: youth blocks SAFE. The radar judges pools about a minute after launch, so SAFE at detection is not expected with this line on; the mature second look asks the same gates again at least 15 minutes later, without rewriting the original verdict.", fmt: (v) => v + " min" },
  { key: "securityFlags", name: "Security flags clean", toggleOnly: true,
    desc: "Rejected when flagged as a honeypot or NSFW. Measured here, CoinGecko has reported honeypot unknown for every judged Solana token, so this check usually blocks SAFE as unknown rather than passing." },
  { key: "maxDeveloperHoldingPct", name: "Developer holding cap", unit: "%", min: 0, max: 50, step: 0.5,
    desc: "Rejected when the developer wallet holds more than this share.", fmt: (v) => v + "%" },
  { key: "minLockedLiquidityPct", name: "Minimum locked liquidity", unit: "%", min: 0, max: 100, step: 5,
    desc: "Share of pool liquidity CoinGecko reports as locked. CoinGecko updates this field daily, so brand-new pools are often unknown — unknown is never a pass and never a fail. A bonding curve at 100% is governed by the curve, not a safety guarantee.",
    fmt: (v) => v + "%" },
];
const PRESET = {
  version: 1, presetName: "our-screening-standard",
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
    minLockedLiquidityPct: { enabled: true, threshold: 80 },
  },
  guard: { enabled: true, liquidityDropPct: 70, priceDropPct: 70, holderSurgePct: 100 },
};
const FREQ_OPTIONS = [
  { label: "Every 5 min", mode: "every_minutes", value: 5 },
  { label: "Every 15 min", mode: "every_minutes", value: 15 },
  { label: "Every 30 min", mode: "every_minutes", value: 30 },
  { label: "Every 60 min", mode: "every_minutes", value: 60 },
  { label: "4× a day", mode: "times_per_day", value: 4 },
  { label: "1× a day", mode: "times_per_day", value: 1 },
];
const DISPLAY_OPTIONS = [
  { label: "Top 3", mode: "top_n", topN: 3 },
  { label: "Top 5", mode: "top_n", topN: 5 },
  { label: "Top 10", mode: "top_n", topN: 10 },
  { label: "All not AVOID", mode: "all_passing", topN: 5 },
];

let state = null;          // last /api/state payload
let draft = null;          // settings being edited (preview before save)
let feedFilter = "all";
let stageFilter = "all";
let sortKey = null;        // null = newest judged first, as the ledger returns it
let sortDir = 1;
const expandedPools = new Set();
let knownPools = new Set();
let selectedPool = null, blipRows = [], currentView = "radar", selectedFunnelKey = null;
/* Watchlist + hidden tokens (11 Dec 2026): this browser only, no account.
   Keyed by POOL address, not token address — a row and its verdict are
   about one pool, and the same token launching a new pool later should
   be seen and judged again instead of staying hidden. */
const loadPools = (key, legacyKey) => { try {
    return new Set(JSON.parse(localStorage.getItem(key) ?? localStorage.getItem(legacyKey) ?? "[]"));
  } catch { return new Set(); } };
const watchlist = loadPools("honest-tail-watchlist-v1", "long-tail-watchlist-v1");
const hiddenPools = loadPools("honest-tail-hidden-v1", "long-tail-hidden-v1");
let watchlistOnly = false;
let showHidden = false;
function savePools() {
  try {
    localStorage.setItem("honest-tail-watchlist-v1", JSON.stringify([...watchlist]));
    localStorage.setItem("honest-tail-hidden-v1", JSON.stringify([...hiddenPools]));
  } catch { /* private mode: lists live for this visit only */ }
}
let scoreCounted = false;

const esc = (s) => String(s ?? "").replace(/[&<>"']/g,
  (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const usd = (n) => n === null || n === undefined ? "unknown"
  : "$" + Math.round(Number(n)).toLocaleString("en-US");
const pct = (n) => n === null || n === undefined ? "unknown"
  : (Number(n) > 0 ? "+" : "") +
    Number(n).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + "%";
const price = (n) => {
  if (n === null || n === undefined) return "unknown";
  const v = Number(n);
  if (v >= 0.01) return "$" + v.toFixed(4);
  if (v === 0) return "$0";
  // Plain decimals, never $3.19e-8 in front of a judge.
  return "$" + v.toFixed(Math.min(12, Math.max(6, -Math.floor(Math.log10(v)) + 2))).replace(/0+$/, "").replace(/\.$/, "");
};
const isNum = (n) => n !== null && n !== undefined && Number.isFinite(Number(n));
const compactUsd = (n) => !isNum(n) ? "—"
  : "$" + Intl.NumberFormat("en-US", { notation: Math.abs(Number(n)) >= 10000 ? "compact" : "standard",
      maximumFractionDigits: Math.abs(Number(n)) >= 10000 ? 1 : Math.abs(Number(n)) < 10 ? 2 : 0 }).format(Number(n));
const dash = (n) => isNum(n) ? Number(n).toLocaleString("en-US") : "—";
function ageShort(iso) {
  if (!iso) return "—";
  const m = Math.max(0, (Date.now() - Date.parse(iso)) / 60000);
  if (m < 60) return Math.floor(m) + "m";
  if (m < 1440) return Math.floor(m / 60) + "h " + Math.floor(m % 60) + "m";
  return Math.floor(m / 1440) + "d " + Math.floor((m % 1440) / 60) + "h";
}
function ago(iso) {
  if (!iso) return "—";
  const s = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
  if (s < 60) return s + "s ago";
  if (s < 3600) return Math.floor(s / 60) + "m " + (s % 60) + "s ago";
  if (s < 86400) return Math.floor(s / 3600) + "h " + Math.floor((s % 3600) / 60) + "m ago";
  return Math.floor(s / 86400) + "d ago";
}
function until(iso) {
  if (!iso) return "—";
  const s = Math.floor((Date.parse(iso) - Date.now()) / 1000);
  if (s <= 0) return "due now";
  const m = Math.floor(s / 60);
  return "in " + String(m).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
}
function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.add("is-shown");
  clearTimeout(t._h);
  t._h = setTimeout(() => t.classList.remove("is-shown"), 4200);
}

/* Draft-gate preview: mirrors src/gates.ts against the metrics already in
   the feed, so moving a slider shows its real consequence before saving. */
function previewChecks(entry, s) {
  const m = entry.metrics, g = s.gates;
  const checks = [];
  const add = (enabled, critical, result) => checks.push({ enabled, critical, result });
  add(g.minLiquidityUsd.enabled, false,
    m.liquidityUsd === null ? "unknown" : m.liquidityUsd >= g.minLiquidityUsd.threshold ? "pass" : "fail");
  add(g.maxTop10HolderPct.enabled, false, "unknown"); // bonding-curve semantics unverified; shown, not scored
  add(g.mintAuthorityOff.enabled, true,
    m.mintAuthority === "no" ? "pass" : m.mintAuthority === "yes" ? "fail" : "unknown");
  add(g.freezeAuthorityOff.enabled, true,
    m.freezeAuthority === "no" ? "pass" : m.freezeAuthority === "yes" ? "fail" : "unknown");
  // Verdict-time metrics only (audit 12 Dec 2026): the old preview used
  // today's age against launch-day liquidity, and dropped the NSFW flag,
  // so the same gates printed different verdicts for no stated reason.
  const ageMin = isNum(m.poolAgeMinutes) ? Number(m.poolAgeMinutes)
    : (Date.parse(entry.ts) - Date.parse(entry.poolCreatedAt)) / 60000;
  add(g.minTokenAgeMinutes.enabled, false, ageMin >= g.minTokenAgeMinutes.threshold ? "pass" : "unknown");
  const oldSecurity = (entry.gates || []).find((x) => x.gate === "securityFlags");
  const nsfw = typeof m.isNsfw === "boolean" ? m.isNsfw
    : Boolean(oldSecurity && /nsfw: true/.test(oldSecurity.detail));
  add(g.securityFlags.enabled, true,
    m.isHoneypot === "yes" || nsfw ? "fail"
      : m.isHoneypot === "unknown" || m.isHoneypot === null || m.isHoneypot === undefined ? "unknown" : "pass");
  add(g.maxDeveloperHoldingPct.enabled, false,
    !isNum(m.developerHoldingPct) ? "unknown"
      : m.developerHoldingPct <= g.maxDeveloperHoldingPct.threshold ? "pass" : "fail");
  const locked = g.minLockedLiquidityPct || { enabled: true, threshold: 80 };
  add(locked.enabled, false, // non-critical, mirrors src/gates.ts; absent on older verdicts = unknown
    !isNum(m.lockedLiquidityPct) ? "unknown"
      : m.lockedLiquidityPct >= locked.threshold ? "pass" : "fail");
  return checks;
}
function previewVerdict(entry, s) {
  const active = previewChecks(entry, s).filter((c) => c.enabled);
  const fails = active.filter((c) => c.result === "fail");
  if (fails.some((c) => c.critical) || fails.length >= 2) return "AVOID";
  if (fails.length === 1 || active.some((c) => c.result === "unknown")) return "CAUTION";
  return "SAFE";
}
function confidenceObj(e) {
  return e.confidence || (() => {
    const active = e.gates.filter((g) => g.result !== "off");
    const known = active.filter((g) => g.result !== "unknown").length;
    return { known, active: active.length,
      label: known === active.length ? "high" : active.length && known / active.length >= 0.75 ? "medium" : "low" };
  })();
}
function confidenceOf(e) {
  const c = confidenceObj(e);
  return `confidence ${c.label} · ${c.known}/${c.active} gates known`;
}
const strength = (e) =>
  e.gates.filter((g) => g.result === "pass").length * 1e12 + (e.metrics.liquidityUsd || 0);

const STAGE_LABELS = { bonding: "Bonding", graduated: "Graduated", regular: "Regular", unknown: "Stage unknown" };
const stageOf = (e) => (e.stage && e.stage.kind) || "unknown";
const VERDICT_RANK = { SAFE: 0, CAUTION: 1, AVOID: 2 };
/* Sortable Radar columns. value() returns null for anything not reported;
   nulls always sink to the bottom, in both directions — never sorted as 0. */
const COLUMNS = [
  { key: "token", label: "Token", sub: "stage · DEX", dir: 1,
    value: (e) => String(e.symbol || "").toLowerCase() },
  { key: "age", label: "Age", sub: "since launch", dir: 1,
    value: (e) => e.poolCreatedAt ? (Date.now() - Date.parse(e.poolCreatedAt)) / 60000 : null },
  { key: "liquidity", label: "Liquidity", sub: "% locked", dir: -1,
    value: (e) => isNum(e.metrics.liquidityUsd) ? Number(e.metrics.liquidityUsd) : null },
  { key: "fdv", label: "FDV", sub: "market cap", dir: -1,
    value: (e) => isNum(e.metrics.fdvUsd) ? Number(e.metrics.fdvUsd) : null },
  { key: "volume", label: "Volume 1h", sub: "price 1h", dir: -1,
    value: (e) => isNum(e.metrics.volumeH1Usd) ? Number(e.metrics.volumeH1Usd) : null },
  { key: "traders", label: "Traders 1h", sub: "unique · activity", dir: -1,
    value: (e) => isNum(e.metrics.uniqueTradersH1) ? Number(e.metrics.uniqueTradersH1) : null },
  { key: "verdict", label: "Verdict", sub: "top risk", dir: 1,
    value: (e) => VERDICT_RANK[e.verdict] ?? null },
];

/* Trenching VIEW filters (12 Dec 2026, from publicly shown trenching
   workflows — not a representative trader survey, and the page never
   claims one). Display only, deliberately separate from the gates:
   stage (the Stage filter above), age at verdict, FDV range, 1h volume,
   liquidity, developer share and a two-sided 1h market, all on
   verdict-time fields already in the ledger. FDV is labelled FDV, never
   market cap. Not reported is unknown, never zero: an unknown row stays
   visible and is counted, unless the user ticks "Hide unknown". No
   bundle, sniper, smart-wallet or real-time claim — CoinGecko summaries
   cannot carry those honestly. */
const trench = { preset: "none", ageMax: null, fdvMin: null, fdvMax: null,
  volMin: null, liqMin: null, devMax: null, twoSided: false, hideUnknown: false };
const TRENCH_PRESETS = {
  fresh: { ageMax: 30, fdvMin: 4000, fdvMax: null, volMin: 50, liqMin: null, devMax: null, twoSided: false },
  active: { ageMax: null, fdvMin: 4000, fdvMax: null, volMin: 1200, liqMin: null, devMax: 5, twoSided: false },
  none: { ageMax: null, fdvMin: null, fdvMax: null, volMin: null, liqMin: null, devMax: null, twoSided: false },
};
function trenchChecks(e) {
  const m = e.metrics, out = [];
  const num = (key, value, ok) => { if (trench[key] !== null)
    out.push({ key, result: !isNum(value) ? "unknown" : ok(Number(value)) ? "pass" : "fail" }); };
  const age = isNum(m.poolAgeMinutes) ? Number(m.poolAgeMinutes)
    : e.ts && e.poolCreatedAt ? (Date.parse(e.ts) - Date.parse(e.poolCreatedAt)) / 60000 : null;
  num("ageMax", age, (v) => v <= trench.ageMax);
  num("fdvMin", m.fdvUsd, (v) => v >= trench.fdvMin);
  num("fdvMax", m.fdvUsd, (v) => v <= trench.fdvMax);
  num("volMin", m.volumeH1Usd, (v) => v >= trench.volMin);
  num("liqMin", m.liquidityUsd, (v) => v >= trench.liqMin);
  num("devMax", m.developerHoldingPct, (v) => v <= trench.devMax);
  if (trench.twoSided) out.push({ key: "twoSided",
    result: !isNum(m.buysH1) || !isNum(m.sellsH1) ? "unknown"
      : Number(m.buysH1) > 0 && Number(m.sellsH1) > 0 ? "pass" : "fail" });
  return out;
}
const trenchPass = (e) => { const c = trenchChecks(e);
  return !c.some((x) => x.result === "fail") &&
    (!trench.hideUnknown || !c.some((x) => x.result === "unknown")); };
function renderTrench(rows) {
  const el = $("trenchCount");
  if (!el || !state) return;
  const active = state.feed.length ? trenchChecks(state.feed[0]).length : 0;
  // Unknowns that matter here: rows failing nothing, held only by a
  // not-reported field (a row that already failed FDV is not "shown").
  const unknownRows = state.feed.filter((e) => { const c = trenchChecks(e);
    return !c.some((x) => x.result === "fail") && c.some((x) => x.result === "unknown"); }).length;
  el.textContent = active
    ? `${rows.length} shown · ${unknownRows} unknown ${trench.hideUnknown ? "hidden" : "kept"}`
    : `${rows.length} tokens`;
  document.querySelectorAll("[data-trench-preset]").forEach((b) => {
    const on = b.dataset.trenchPreset === trench.preset;
    b.classList.toggle("is-active", on); b.setAttribute("aria-pressed", String(on));
  });
}

function visibleFeed() {
  if (!state) return [];
  let rows = state.feed;
  if (!showHidden) rows = rows.filter((e) => !hiddenPools.has(e.poolAddress));
  if (watchlistOnly) rows = rows.filter((e) => watchlist.has(e.poolAddress));
  if (feedFilter === "passing") rows = rows.filter((e) => e.verdict !== "AVOID");
  if (stageFilter !== "all") rows = rows.filter((e) => stageOf(e) === stageFilter);
  rows = rows.filter(trenchPass); // display only; verdicts never move
  if (feedFilter === "strongest") {
    const n = state.settings.display.mode === "top_n" ? state.settings.display.topN : 5;
    rows = [...rows].sort((a, b) => strength(b) - strength(a)).slice(0, n);
  }
  const col = COLUMNS.find((c) => c.key === sortKey);
  if (col) {
    rows = [...rows].sort((a, b) => {
      const va = col.value(a), vb = col.value(b);
      if (va === null || va === undefined) return vb === null || vb === undefined ? 0 : 1;
      if (vb === null || vb === undefined) return -1;
      return (typeof va === "string" ? va.localeCompare(vb) : va - vb) * sortDir;
    });
  }
  return rows;
}

function renderStageFilters() {
  const box = $("stageFilters");
  if (!box || !state) return;
  const counts = { all: state.feed.length, bonding: 0, graduated: 0, regular: 0, unknown: 0 };
  state.feed.forEach((e) => counts[stageOf(e)]++);
  box.innerHTML = [["all", "All"], ["bonding", "Bonding"], ["graduated", "Graduated"],
    ["regular", "Regular"], ["unknown", "Unknown"]].map(([k, label]) =>
    `<button type="button" class="stage-pill${stageFilter === k ? " is-active" : ""}"
      data-stage="${k}" aria-pressed="${stageFilter === k}"><span>${label}</span><span class="mono">${counts[k]}</span></button>`).join("");
  box.querySelectorAll("[data-stage]").forEach((b) => b.addEventListener("click", () => {
    stageFilter = b.dataset.stage;
    renderFeed(false);
  }));
}

function renderListFilters() {
  const box = $("listFilters"), watch = $("watchFilter");
  if (!box || !watch || !state) return;
  const watched = state.feed.filter((e) => watchlist.has(e.poolAddress)).length;
  const hidden = state.feed.filter((e) => hiddenPools.has(e.poolAddress)).length;
  watch.innerHTML =
    `<button type="button" class="stage-pill${watchlistOnly ? " is-active" : ""}" data-list="watch"
       aria-pressed="${watchlistOnly}"><span>★ Watchlist</span><span class="mono">${watched}</span></button>`;
  box.innerHTML = hidden
    ? `<button type="button" class="stage-pill${showHidden ? " is-active" : ""}" data-list="hidden"
       aria-pressed="${showHidden}"><span>${showHidden ? "Hide hidden again" : "Show hidden"}</span><span class="mono">${hidden}</span></button>
      <button type="button" class="stage-pill" data-list="unhide-all"><span>Unhide all</span></button>`
    : `<span class="list-note">Nothing hidden</span>`;
  [watch, box].forEach((el) => el.querySelectorAll("[data-list]").forEach((b) => b.addEventListener("click", () => {
    if (b.dataset.list === "watch") watchlistOnly = !watchlistOnly;
    if (b.dataset.list === "hidden") showHidden = !showHidden;
    if (b.dataset.list === "unhide-all") { hiddenPools.clear(); showHidden = false; savePools(); }
    renderFeed(false);
  })));
  /* The folded phone panel still says what is on, so a filter is never
     silently active behind a closed toggle. */
  const summary = $("filterSummary");
  if (summary) {
    const view = { all: "All detections", passing: "Not AVOID", strongest: "Strongest" }[feedFilter];
    const stage = { all: "All stages", bonding: "Bonding", graduated: "Graduated",
      regular: "Regular", unknown: "Stage unknown" }[stageFilter];
    summary.textContent = [view, stage,
      { fresh: "Fresh noise cut", active: "Active", custom: "Custom view", none: "" }[trench.preset],
      watchlistOnly ? "Watchlist" : "",
      hidden ? hidden + " hidden" : ""].filter(Boolean).join(" · ");
  }
}

function stageChip(e) {
  const kind = stageOf(e);
  if (kind === "unknown") return `<span class="stage-chip stage-unknown">stage unknown</span>`;
  const grad = e.stage && isNum(e.stage.graduationPct)
    ? ` ${Number(e.stage.graduationPct).toFixed(1)}%` : "";
  return `<span class="stage-chip stage-${kind}" title="${STAGE_LABELS[kind]}${grad ? " —" + grad + " to graduation" : ""}">${STAGE_LABELS[kind]}${grad}</span>`;
}
function activityChip(e) {
  if (!e.activity) return `<span class="cell-sub">not recorded</span>`;
  return `<span class="activity-chip activity-${esc(e.activity.label)}">${esc(e.activity.label)}</span>`;
}
/* Mature second look: its own timestamped record under the original
   verdict. Same saved gates, at least 15 minutes later, actual time
   printed — a pool checked days later says days, never "15-minute". */
function minutesWords(n) {
  if (!isNum(n)) return "unknown";
  const m = Number(n);
  return m < 90 ? m + " minutes" : m < 2880 ? (m / 60).toFixed(1) + " hours"
    : (m / 1440).toFixed(1) + " days";
}
function secondLookHtml(e) {
  const r = e.secondLook;
  if (!r) return `<div class="second-look" data-second-look="none">
    <h4 class="detail-h">Mature second look</h4>
    <p class="detail-line muted">Not checked yet. One second look per pool runs at least
      15 minutes after the verdict, with the same saved gates; the original verdict above is never rewritten.</p></div>`;
  if (!r.poolFound) return `<div class="second-look" data-second-look="gone">
    <h4 class="detail-h">Mature second look — pool no longer returned</h4>
    <p class="detail-line">Checked ${esc(r.checkedAt)}, ${minutesWords(r.minutesSinceVerdict)} after the
      ${esc(r.originalVerdict)} verdict. CoinGecko no longer returns this pool, so no second-look
      result is guessed. The original verdict is unchanged.</p></div>`;
  const a = e.metrics, b = r.metrics || {};
  const cmp = (label, x, y, fmt) => `<span><span class="num-label">${label}</span>
    <span class="num-value">${fmt(x)} → ${fmt(y)}</span></span>`;
  const money = (v) => isNum(v) ? compactUsd(v) : "unknown";
  const count = (v) => isNum(v) ? dash(v) : "unknown";
  const pc = (v) => isNum(v) ? Number(v).toFixed(1) + "%" : "unknown";
  const fails = (r.gates || []).filter((g) => g.result === "fail").map((g) => g.detail);
  const unknowns = (r.gates || []).filter((g) => g.result === "unknown").map((g) => g.detail);
  return `<div class="second-look" data-second-look="${esc(r.result)}">
    <h4 class="detail-h">Mature second look — same gates, original verdict unchanged</h4>
    <p class="detail-line"><span class="stamp stamp-${esc(String(r.originalVerdict).toLowerCase())}">${esc(r.originalVerdict)}</span>
      at detection (${esc(r.verdictTs)}) →
      <span class="stamp stamp-${esc(String(r.result).toLowerCase())}">${esc(r.result)}</span>
      second look ${esc(r.checkedAt)}, ${minutesWords(r.minutesSinceVerdict)} later
      (pool age ${minutesWords(r.poolAgeMinutes)}). Unknown still blocks SAFE; no line was loosened.</p>
    <div class="token-numbers detail-numbers">
      ${cmp("Liquidity", a.liquidityUsd, b.liquidityUsd, money)}
      ${cmp("FDV", a.fdvUsd, b.fdvUsd, money)}
      ${cmp("Volume 1h", a.volumeH1Usd, b.volumeH1Usd, money)}
      ${cmp("Holders", a.holderCount, b.holderCount, count)}
      ${cmp("Developer", a.developerHoldingPct, b.developerHoldingPct, pc)}
      ${cmp("Locked", a.lockedLiquidityPct, b.lockedLiquidityPct, pc)}
      ${cmp("Top-10", a.top10HolderPct, b.top10HolderPct, pc)}
      <span><span class="num-label">Stage / socials</span><span class="num-value">${esc(r.stage ? STAGE_LABELS[r.stage.kind] || r.stage.kind : "unknown")}</span>
        <span class="cell-sub">${r.socials ? r.socials.count + " social link(s)" + (r.socials.gtVerified ? ", GT verified" : ", unverified") : "socials unknown"}</span></span>
    </div>
    <p class="gate-detail">${fails.length ? "Failed then: " + esc(fails.join(" · ")) : "No gate failed at the second look."}
      ${unknowns.length ? " Still unknown: " + esc(unknowns.join(" · ")) : ""}</p>
  </div>`;
}
function detailHtml(e, preview) {
  const m = e.metrics, a = e.activity;
  const segs = e.gates.map((g) =>
    `<span class="gate-seg ${g.result}" title="${esc(g.gate)}: ${esc(g.detail)}"></span>`).join("");
  const fails = e.gates.filter((g) => g.result === "fail").map((g) => g.detail);
  const unknowns = e.gates.filter((g) => g.result === "unknown").map((g) => g.detail);
  const win = (label, vol, change) =>
    `<span><span class="num-label">${label}</span><span class="num-value">${compactUsd(vol)}</span>
     <span class="cell-sub">${isNum(change) ? pct(change) : "—"}</span></span>`;
  const activity = a
    ? `<strong>Activity (1h): ${esc(a.label)}</strong> · ${dash(a.uniqueTraders)} unique traders
       (${dash(a.buyers)} buyers / ${dash(a.sellers)} sellers) · ${dash(a.buys)} buys / ${dash(a.sells)} sells ·
       ${isNum(a.txPerTrader) ? Number(a.txPerTrader).toFixed(2) : "—"} transactions per trader ·
       volume/liquidity ${isNum(a.volumeToLiquidity) ? Number(a.volumeToLiquidity).toFixed(2) : "—"} ·
       ${a.twoSided === null || a.twoSided === undefined ? "two-sided unknown" : a.twoSided ? "two-sided market" : "one-sided market"}`
    : `<strong>Activity: unknown</strong> · this older verdict was issued before the activity signal existed; it is not recomputed after the fact.`;
  const stageLine = e.stage
    ? `Stage: ${STAGE_LABELS[stageOf(e)]}${isNum(e.stage.graduationPct) ? `, ${Number(e.stage.graduationPct).toFixed(1)}% to graduation` : ""}` +
      `${e.stage.completedAt ? `, completed ${esc(e.stage.completedAt)}` : ""}` +
      `${e.stage.destinationPoolAddress ? `, destination pool ${esc(e.stage.destinationPoolAddress)}` : ""}` +
      `${stageOf(e) === "regular" ? " (no launchpad details reported)" : ""}`
    : "Stage: unknown (older verdict, not recorded)";
  return `<div class="row-detail">
    <div class="token-numbers detail-numbers">
      <span><span class="num-label">Liquidity (exact)</span><span class="num-value">${usd(m.liquidityUsd)}</span>
        <span class="cell-sub">locked ${isNum(m.lockedLiquidityPct) ? Number(m.lockedLiquidityPct).toFixed(1) + "%" : "unknown"}</span></span>
      <span><span class="num-label">FDV (exact)</span><span class="num-value">${usd(m.fdvUsd)}</span>
        <span class="cell-sub">market cap ${isNum(m.marketCapUsd) ? usd(m.marketCapUsd) : "— (not verified)"}</span></span>
      <span><span class="num-label">Price</span><span class="num-value">${price(m.priceUsd)}</span></span>
      ${win("Volume 5m", m.volumeM5Usd, m.priceChangeM5Pct)}
      ${win("Volume 1h", m.volumeH1Usd, m.priceChangeH1Pct)}
      ${win("Volume 6h", m.volumeH6Usd, null)}
      ${win("Volume 24h", m.volumeH24Usd, m.priceChangeH24Pct)}
      <span><span class="num-label">Holders</span><span class="num-value">${dash(m.holderCount)}</span>
        <span class="cell-sub">top-10 ${isNum(m.top10HolderPct) ? Number(m.top10HolderPct).toFixed(1) + "%" : "unknown"}</span></span>
    </div>
    <p class="detail-line">${activity}</p>
    <p class="detail-line muted">Open rule: ${esc((state && state.activityRule) || "active = at least 20 unique traders in 1h and a two-sided market; thin = data present below that line; unknown = 1h traders not reported.")}</p>
    <p class="detail-line">${esc(stageLine)} · judged ${ago(e.ts)} (${esc(e.ts)}) · ${confidenceOf(e)}
      ${preview !== e.verdict ? ` · <span class="preview-chip">today’s rules on verdict-time data: ${preview} (ledger unchanged)</span>` : ""}</p>
    <div class="gate-bar" role="img" aria-label="Gate results: ${esc(e.gates.map((g) => g.gate + " " + g.result).join(", "))}">${segs}</div>
    <p class="gate-detail">${fails.length ? "Failed: " + esc(fails.join(" · ")) : "No gate failed."}
      ${unknowns.length ? " Unknown yet: " + esc(unknowns.join(" · ")) : ""}</p>
    <p class="token-addr mono">Token address: ${esc(e.tokenAddress)}<br>
      Pool address: ${esc(e.poolAddress)}
      · <a href="${esc(e.sources[1] || e.sources[0])}" target="_blank" rel="noopener">verdict source</a></p>
    <div class="detail-actions">
      <button type="button" class="btn btn-ghost detail-btn" data-copy="${esc(e.tokenAddress)}" data-copy-label="Token address">Copy token address</button>
      <button type="button" class="btn btn-ghost detail-btn" data-copy="${esc(e.poolAddress)}" data-copy-label="Pool address">Copy pool address</button>
      ${solscanAccount(e.tokenAddress) ? `<a class="btn btn-ghost detail-btn" href="${solscanAccount(e.tokenAddress)}" target="_blank" rel="noopener noreferrer">Token on Solscan</a>` : ""}
      ${solscanAccount(e.poolAddress) ? `<a class="btn btn-ghost detail-btn" href="${solscanAccount(e.poolAddress)}" target="_blank" rel="noopener noreferrer">Pool on Solscan</a>` : ""}
      <button type="button" class="btn btn-ghost detail-btn" data-star="${esc(e.poolAddress)}" aria-pressed="${watchlist.has(e.poolAddress)}">${watchlist.has(e.poolAddress) ? "★ On watchlist" : "☆ Watch"}</button>
      <button type="button" class="btn btn-ghost detail-btn" data-hide="${esc(e.poolAddress)}">${hiddenPools.has(e.poolAddress) ? "Unhide token" : "Hide token"}</button>
    </div>
    ${secondLookHtml(e)}
    ${liveDetailHtml(e)}
  </div>`;
}


/* Real token icon + short unique address (owner order 11 Dec 2026):
   thousands of small tokens share near-identical names and pictures, so
   the icon is never the only differentiator — 6+6 address characters
   ride under every name, full address in the row detail. Icon URLs are
   re-checked here too: CoinGecko asset hosts over HTTPS, or the embedded
   raster copy in a static snapshot. No icon = a neutral "?" marker,
   never an invented logo, same fixed size so rows never jump. */
const shortAddr = (a) => a && a.length > 13 ? a.slice(0, 6) + "…" + a.slice(-6) : (a || "—");
const ICON_OK = /^(\/token-icons\/[1-9A-HJ-NP-Za-km-z]{32,44}\.(png|jpg|webp|gif)|https:\/\/(assets\.geckoterminal\.com|coin-images\.coingecko\.com)\/[^\s"'<>?#]+|data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+)$/;
const iconFallback = (title) =>
  `<span class="token-icon token-icon-none" role="img" aria-label="${esc(title)}" title="${esc(title)}">?</span>`;
function tokenIconHtml(e) {
  const url = typeof e.tokenIconUrl === "string" && ICON_OK.test(e.tokenIconUrl) ? e.tokenIconUrl : null;
  if (!url) return iconFallback("No icon reported by CoinGecko");
  return `<img class="token-icon" data-token-icon src="${esc(url)}" width="34" height="34"
    loading="lazy" decoding="async" referrerpolicy="no-referrer"
    alt="${esc(e.symbol)} token icon">`;
}


/* Token detail evidence (11 Dec 2026): socials + pool fee, a real OHLCV
   chart, the pool's latest trades and Beta top holders, fetched by the
   server only when a row is opened (5 CoinGecko calls, cached 5 minutes
   there; the key never reaches the browser). In a static snapshot the
   same data is embedded as window.__STATIC_TOKEN_DETAILS__ and labelled
   with the time it was fetched — never dressed up as live. The verdict
   above the detail is the ledger record and is never changed by this. */
const detailCache = new Map(); // pool -> {status: loading|ok|error, detail?, error?}
const SOL_ADDR = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const SOL_TX = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;
const solscanAccount = (a) => SOL_ADDR.test(a || "") ? `https://solscan.io/account/${a}` : null;
const solscanTx = (h) => SOL_TX.test(h || "") ? `https://solscan.io/tx/${h}` : null;
const tsUtc = (v) => {
  const d = typeof v === "number" ? new Date(v * 1000) : new Date(v);
  return Number.isNaN(d.getTime()) ? "unknown time"
    : d.toISOString().slice(0, 19).replace("T", " ") + " UTC";
};
const durShort = (s) => s < 60 ? Math.round(s) + "s"
  : s < 3600 ? Math.floor(s / 60) + "m " + Math.round(s % 60) + "s"
  : s < 86400 ? Math.floor(s / 3600) + "h " + Math.floor((s % 3600) / 60) + "m"
  : Math.floor(s / 86400) + "d " + Math.floor((s % 86400) / 3600) + "h";
const money = (n) => !isNum(n) ? "—"
  : Number(n) !== 0 && Math.abs(Number(n)) < 0.01 ? (Number(n) < 0 ? "−" : "") + "<$0.01"
  : (Number(n) < 0 ? "−" : "") + compactUsd(Math.abs(Number(n)));
const extLink = (url, label) => url
  ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>` : "";

function chartHtml(sec) {
  if (sec.status === "error")
    return `<p class="detail-note">Price chart unknown — CoinGecko OHLCV could not be read
      (${esc(sec.error)}). The rest of this detail is unaffected.</p>`;
  const d = sec.data, cs = d.candles;
  if (!cs.length)
    return `<p class="detail-note"><strong>No traded ${esc(d.intervalLabel)} interval reported</strong>
      for this pool, so there is no honest chart to draw. That is missing data, not a price of zero.</p>`;
  const W = 760, H = 242, padL = 6, padR = 92, top = 12, priceH = 148, volTop = 182, volH = 38;
  const plotW = W - padL - padR;
  let lo = Math.min(...cs.map((c) => c[3])), hi = Math.max(...cs.map((c) => c[2]));
  if (!(hi > lo)) { const p = Math.abs(hi) * 0.05 || 1e-12; lo -= p; hi += p; }
  const y = (v) => top + (hi - v) / (hi - lo) * priceH;
  const step = plotW / cs.length;
  const bodyW = Math.max(2, Math.min(16, step * 0.62));
  const maxVol = Math.max(...cs.map((c) => c[5]), 0);
  const grid = [hi, (hi + lo) / 2, lo].map((v) =>
    `<line x1="${padL}" x2="${padL + plotW}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" class="chart-grid"/>
     <text x="${padL + plotW + 7}" y="${(y(v) + 4).toFixed(1)}" class="chart-label">${esc(price(v))}</text>`).join("");
  const gaps = cs.map((c, i) => i && c[0] - cs[i - 1][0] > d.intervalSeconds
    ? `<line data-gap x1="${(padL + i * step).toFixed(1)}" x2="${(padL + i * step).toFixed(1)}"
         y1="${top}" y2="${volTop + volH}" class="chart-gap"/>` : "").join("");
  const candles = cs.map((c, i) => {
    const cx = padL + (i + 0.5) * step, up = c[4] >= c[1];
    const y1 = y(Math.max(c[1], c[4])), y2 = y(Math.min(c[1], c[4]));
    const vh = maxVol > 0 ? c[5] / maxVol * volH : 0;
    return `<g data-candle class="${up ? "candle-up" : "candle-down"}">
      <title>${tsUtc(c[0])} · open ${esc(price(c[1]))} · high ${esc(price(c[2]))} · low ${esc(price(c[3]))} · close ${esc(price(c[4]))} · volume ${esc(money(c[5]))}</title>
      <line x1="${cx.toFixed(1)}" x2="${cx.toFixed(1)}" y1="${y(c[2]).toFixed(1)}" y2="${y(c[3]).toFixed(1)}"/>
      <rect x="${(cx - bodyW / 2).toFixed(1)}" y="${y1.toFixed(1)}" width="${bodyW.toFixed(1)}"
        height="${Math.max(1.6, y2 - y1).toFixed(1)}"/>
      <rect class="chart-vol" x="${(cx - bodyW / 2).toFixed(1)}" y="${(volTop + volH - vh).toFixed(1)}"
        width="${bodyW.toFixed(1)}" height="${Math.max(vh ? 1 : 0, vh).toFixed(1)}"/></g>`;
  }).join("");
  const last = cs[cs.length - 1];
  return `<div class="chart-box">
    <svg class="price-chart" viewBox="0 0 ${W} ${H}" role="img"
      aria-label="${esc(d.intervalLabel)} price chart, ${cs.length} traded candles from ${tsUtc(cs[0][0])} to ${tsUtc(last[0])}, low ${esc(price(lo))}, high ${esc(price(hi))}, last close ${esc(price(last[4]))}">
      ${grid}${gaps}${candles}
      <text x="${padL}" y="${H - 4}" class="chart-label">${tsUtc(cs[0][0])}</text>
      <text x="${padL + plotW}" y="${H - 4}" text-anchor="end" class="chart-label">${tsUtc(last[0])}</text>
    </svg></div>
    <p class="detail-note"><strong>${esc(d.intervalLabel)} candles · ${cs.length} traded interval${cs.length === 1 ? "" : "s"}</strong>
      (last 240 at most) · low ${esc(price(lo))} · high ${esc(price(hi))} · last close ${esc(price(last[4]))} ·
      bars below are interval volume in dollars (largest ${esc(money(maxVol))}).
      ${d.gapCount ? `${d.gapCount} gap${d.gapCount === 1 ? "" : "s"} with no swap (largest ${durShort(d.largestGapSeconds)}), marked with dashed lines — ` : "No gaps between these intervals — "}
      empty intervals are never drawn as flat candles, and candles are spaced evenly per traded
      interval, so the horizontal axis is not a clock.
      ${cs.length < 3 ? "<strong>Too few traded intervals to read a trend.</strong>" : ""}</p>`;
}

function profileHtml(sec) {
  if (sec.status === "error")
    return `<p class="detail-note">Socials and pool fee unknown — CoinGecko token info could not be
      read (${esc(sec.error)}).</p>`;
  const d = sec.data;
  const links = [
    ...d.websites.map((u) => { try { return extLink(u, "Website · " + new URL(u).hostname); } catch { return ""; } }),
    extLink(d.xUrl, "X"), extLink(d.telegramUrl, "Telegram"), extLink(d.discordUrl, "Discord"),
  ].filter(Boolean);
  const dev = d.developerAddress
    ? `Developer wallet (CoinGecko's label) <span class="mono">${esc(shortAddr(d.developerAddress))}</span>
       ${extLink(solscanAccount(d.developerAddress), "explorer")}`
    : "Developer wallet not reported";
  return `<p class="detail-note"><strong>${d.gtVerified ? "GeckoTerminal verified"
      : d.gtVerified === false ? "Not GeckoTerminal verified" : "Verification unknown"}</strong> ·
    ${links.length ? links.join(" · ") +
      (d.gtVerified ? "" : " <span class=\"unverified\">— unverified links, claims by the token, not checked by us</span>")
      : "no website or social links reported"} ·
    pool fee ${d.poolFeeStatus === "error" ? "unknown (pool call failed)"
      : isNum(d.poolFeePct) ? Number(d.poolFeePct) + "%" : "not reported (unknown, not 0%)"}
    <span class="muted">(pool trading fee, not a token tax)</span><br>${dev}</p>`;
}

function tradesHtml(sec) {
  if (sec.status === "error")
    return `<p class="detail-note">Latest trades unknown — CoinGecko trades could not be read
      (${esc(sec.error)}).</p>`;
  const d = sec.data;
  const scope = `CoinGecko returned ${d.returned} trade${d.returned === 1 ? "" : "s"} — its window is the
    last 300 trades of the past 24 hours, anomalous-flagged ones included${d.anomalous ? ` (${d.anomalous} flagged)` : ""}.`;
  if (!d.returned)
    return `<p class="detail-note"><strong>No trades in that window.</strong> ${scope}
      An older or quiet pool can be empty here without that proving anything either way.</p>`;
  const dev = d.developer === null
    ? "Developer wallet not reported, so developer trades cannot be marked."
    : d.developer.buys + d.developer.sells === 0
      ? `The developer wallet made none of the ${d.returned} returned trades.`
      : `<strong>The developer wallet made ${d.developer.buys + d.developer.sells} of the ${d.returned}
         returned trades (${d.developer.buys} buys, ${d.developer.sells} sells)</strong> — a fact about
         those trades, not a claim about intent.`;
  const rows = d.latest.map((t) => `<tr data-trade${t.isDeveloper ? ' class="is-developer"' : ""}>
      <td class="mono">${tsUtc(t.ts)}</td>
      <td><span class="trade-kind trade-${t.kind === "buy" ? "buy" : t.kind === "sell" ? "sell" : "other"}">${esc(t.kind)}</span>
        ${t.isDeveloper ? '<span class="dev-badge">developer</span>' : ""}
        ${t.isAnomalous ? '<span class="anom-badge" title="Flagged anomalous by CoinGecko">anomalous</span>' : ""}</td>
      <td class="num">${esc(money(t.volumeUsd))}</td>
      <td class="mono">${extLink(solscanAccount(t.wallet), shortAddr(t.wallet)) || esc(shortAddr(t.wallet))}</td>
      <td class="mono">${extLink(solscanTx(t.txHash), t.txHash.slice(0, 8) + "… proof") || esc(t.txHash.slice(0, 12))}</td>
    </tr>`).join("");
  return `<p class="detail-note">Showing the latest ${d.latest.length}. ${scope} ${dev}
      Sender only — this does not prove bundles, wash trading or who is behind a wallet.</p>
    <div class="mini-scroll" tabindex="0" aria-label="Latest pool trades, swipe sideways on a phone">
    <table class="mini-table trades-table"><thead><tr><th>Time</th><th>Side</th><th>Value</th>
      <th>Wallet</th><th>Transaction</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function holdersHtml(sec) {
  if (sec.status === "error")
    return `<p class="detail-note">Top holders unknown — CoinGecko's Beta holder list could not be
      read (${esc(sec.error)}).</p>`;
  const d = sec.data;
  const caveat = `Beta data from CoinGecko, per wallet with <strong>no clustering of connected
    wallets</strong> — connected wallets can be one party. A bonding curve or pool can also appear
    as a giant holder; only the pool we judged is labelled “pool”, and no other holder's identity
    is guessed. This never changes the verdict or any gate.`;
  if (!d.returned)
    return `<p class="detail-note"><strong>No holders returned yet</strong>
      ${d.lastUpdatedAt ? `(list updated ${tsUtc(d.lastUpdatedAt)})` : ""} — unknown, not zero holders.
      ${caveat}</p>`;
  const rows = d.top.map((h) => `<tr data-holder>
      <td class="num">${h.rank}</td>
      <td class="mono">${extLink(solscanAccount(h.address), shortAddr(h.address)) || esc(shortAddr(h.address))}
        ${h.isPool ? '<span class="pool-badge">pool</span>' : ""}
        ${h.isDeveloper ? '<span class="dev-badge">developer</span>' : ""}
        ${h.label ? `<span class="cell-sub">CoinGecko label: ${esc(h.label)}</span>` : ""}</td>
      <td class="num">${isNum(h.percentage) ? Number(h.percentage).toFixed(2) + "%" : "—"}</td>
      <td class="num">${isNum(h.amount) ? Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 }).format(Number(h.amount)) : "—"}</td>
      <td class="num">${esc(money(h.valueUsd))}</td>
      <td class="num">${dash(h.buyCount)} / ${dash(h.sellCount)}</td>
      <td class="num">${esc(money(h.unrealizedPnlUsd))} / ${esc(money(h.realizedPnlUsd))}</td>
    </tr>`).join("");
  return `<p class="detail-note">Showing ${d.top.length} of ${d.returned} holders returned
      ${d.lastUpdatedAt ? `(updated ${tsUtc(d.lastUpdatedAt)})` : ""}. ${caveat}</p>
    <div class="mini-scroll" tabindex="0" aria-label="Top holders per wallet, swipe sideways on a phone">
    <table class="mini-table holders-table"><thead><tr><th>#</th><th>Wallet</th><th>Share</th>
      <th>Tokens</th><th>Value</th><th>Buys / sells</th><th>PnL unreal. / real.</th></tr></thead>
      <tbody>${rows}</tbody></table></div>`;
}

function liveDetailHtml(e) {
  const c = detailCache.get(e.poolAddress);
  if (!c || c.status === "loading")
    return `<div class="live-detail" data-live-detail="${esc(e.poolAddress)}">
      <p class="detail-note">Loading chart, latest trades and top holders from CoinGecko…</p></div>`;
  if (c.status === "error")
    return `<div class="live-detail" data-live-detail="${esc(e.poolAddress)}">
      <p class="detail-note"><strong>Live detail unknown.</strong> ${esc(c.error)}
      The verdict above is the ledger record and still stands.</p>
      <button type="button" class="btn btn-ghost detail-btn" data-detail-retry="${esc(e.poolAddress)}">Try again</button></div>`;
  const d = c.detail, statik = typeof window.__STATIC_TOKEN_DETAILS__ !== "undefined";
  return `<div class="live-detail" data-live-detail="${esc(e.poolAddress)}">
    <h4 class="detail-h">Links, fee and developer</h4>${profileHtml(d.profile)}
    <h4 class="detail-h">Price chart — real CoinGecko candles</h4>${chartHtml(d.chart)}
    <h4 class="detail-h">Latest pool trades</h4>${tradesHtml(d.trades)}
    <h4 class="detail-h">Top holders per wallet <span class="beta-badge">Beta</span></h4>${holdersHtml(d.holders)}
    <p class="detail-note muted">${statik ? "Detail data embedded in this static snapshot, fetched"
      : "Detail data fetched when this row was opened (cached " + d.cacheMinutes + " minutes on the server), at"}
      ${tsUtc(d.fetchedAt)} · On-chain data powered by GeckoTerminal (CoinGecko API) · the verdict above was not changed by any of it.</p>
  </div>`;
}

async function loadTokenDetail(pool) {
  const c = detailCache.get(pool);
  if (c && c.status !== "error") return;
  if (typeof window.__STATIC_TOKEN_DETAILS__ !== "undefined") {
    const d = window.__STATIC_TOKEN_DETAILS__[pool];
    detailCache.set(pool, d ? { status: "ok", detail: d }
      : { status: "error", error: "This token's detail was not embedded in the static snapshot, and the radar server is not included here." });
    if (expandedPools.has(pool)) renderFeed(false);
    return;
  }
  detailCache.set(pool, { status: "loading" });
  try {
    const res = await fetch("/api/token-detail?pool=" + encodeURIComponent(pool));
    const out = await res.json();
    if (!res.ok || !out.ok) throw new Error(out.error || "detail HTTP " + res.status);
    detailCache.set(pool, { status: "ok", detail: out.detail });
  } catch (err) {
    detailCache.set(pool, { status: "error", error: "The radar server could not read it: " + err.message });
  }
  if (expandedPools.has(pool)) renderFeed(false);
}

async function copyText(text, label, btn) {
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; }
  catch {
    const ta = document.createElement("textarea");
    ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select();
    try { ok = document.execCommand("copy"); } catch { ok = false; }
    ta.remove();
  }
  if (btn && ok) { const old = btn.textContent; btn.textContent = "Copied ✓";
    btn.dataset.copied = text; setTimeout(() => { btn.textContent = old; }, 1800); }
  toast(ok ? label + " copied: " + text : "Copy failed — the full address is printed in the detail.");
}

function renderFeed(animateNew) {
  const list = $("feedList");
  const oldScroll = list.querySelector(".radar-scroll")?.scrollLeft || 0;
  renderStageFilters();
  renderListFilters();
  const rows = visibleFeed();
  if (!rows.length) {
    list.innerHTML = `<div class="empty-state">
      <p><strong>No token in the feed matches this view.</strong></p>
      <p>${watchlistOnly ? "Your watchlist has no token in this view yet — star a token in the table, or switch the watchlist filter off. " : ""}That can be honest emptiness — for example, no graduated pool has been judged yet.
      Pick another stage or view${state && state.status && state.status.readOnly ? "" : ", or sweep now"}.
      <span class="mono" data-next-sweep></span></p></div>`;
  } else {
    const head = COLUMNS.map((c) => {
      const on = sortKey === c.key;
      return `<th aria-sort="${on ? (sortDir === 1 ? "ascending" : "descending") : "none"}">
        <button type="button" class="sort-btn${on ? " is-active" : ""}" data-sort="${c.key}"
          title="Sort by ${esc(c.label)} (${esc(c.sub)}) — not reported always stays at the bottom">
          <span>${c.label} <span class="sort-arrow" aria-hidden="true">${on ? (sortDir === 1 ? "▲" : "▼") : "↕"}</span></span></button></th>`;
    }).join("");
    const maxOf = (k) => Math.max(0, ...rows.map((e) => isNum(e.metrics[k]) ? Number(e.metrics[k]) : 0));
    const maxLiq = maxOf("liquidityUsd"), maxVol = maxOf("volumeH1Usd");
    /* Real-value bars only: log scale against the largest in this view,
       printed in the title. No price line, no invented motion. */
    const bar = (v, max, cls) => isNum(v) && Number(v) > 0 && max > 1
      ? `<span class="mini-bar ${cls}" title="Bar: log scale, this recorded value against the largest in this view"><i style="width:${Math.max(3, Math.log10(1 + Number(v)) / Math.log10(1 + max) * 100).toFixed(1)}%"></i></span>` : "";
    const body = rows.map((e) => {
      const m = e.metrics;
      const preview = draft ? previewVerdict(e, draft) : e.verdict;
      const dimmed = preview === "AVOID" && e.verdict !== "AVOID";
      const open = expandedPools.has(e.poolAddress);
      const c = confidenceObj(e);
      const change = m.priceChangeH1Pct;
      return `<tr class="radar-row${dimmed ? " is-dimmed" : ""}${open ? " is-open" : ""}" data-pool="${esc(e.poolAddress)}">
        <td class="cell-token"><div class="token-cell">
          <button type="button" class="expand-btn" data-expand="${esc(e.poolAddress)}"
            aria-expanded="${open}" aria-label="${open ? "Hide" : "Show"} gate detail for ${esc(e.symbol)}">${open ? "▾" : "▸"}</button>
          <button type="button" class="star-btn${watchlist.has(e.poolAddress) ? " is-on" : ""}"
            data-star="${esc(e.poolAddress)}" aria-pressed="${watchlist.has(e.poolAddress)}"
            aria-label="${watchlist.has(e.poolAddress) ? "Remove" : "Add"} ${esc(e.symbol)} ${watchlist.has(e.poolAddress) ? "from" : "to"} watchlist"
            title="Watchlist (this browser only)">${watchlist.has(e.poolAddress) ? "★" : "☆"}</button>
          ${tokenIconHtml(e)}
          <span class="token-text">
            <span class="token-line"><span class="token-symbol">${esc(e.symbol)}</span><span class="token-name">${esc(e.name)}</span></span>
            <span class="cell-sub">${stageChip(e)}${hiddenPools.has(e.poolAddress) ? ' <span class="hidden-chip">hidden</span>' : ""}</span>
          </span>
        </div></td>
        <td class="num cell-age" title="Judged ${ageShort(e.ts)} ago"><span data-age="${esc(e.poolCreatedAt)}">${ageShort(e.poolCreatedAt)}</span></td>
        <td class="num cell-liquidity"><strong>${compactUsd(m.liquidityUsd)}</strong>${bar(m.liquidityUsd, maxLiq, "bar-liq")}
          <span class="cell-sub">${isNum(m.lockedLiquidityPct)
            ? Number(m.lockedLiquidityPct).toFixed(1) + "% locked" : "locked unknown"}</span></td>
        <td class="num cell-fdv"><strong>${compactUsd(m.fdvUsd)}</strong>
          <span class="cell-sub">MC ${compactUsd(m.marketCapUsd)}</span></td>
        <td class="num cell-volume"><strong>${compactUsd(m.volumeH1Usd)}</strong>${bar(m.volumeH1Usd, maxVol, "bar-vol")}
          <span class="cell-sub price-change ${change > 0 ? "change-up" : change < 0 ? "change-down" : ""}">${isNum(change) ? pct(change) : "—"}</span></td>
        <td class="num cell-traders"><strong>${dash(m.uniqueTradersH1)}</strong> ${activityChip(e)}
          <span class="cell-sub">${dash(m.buyersH1)} buy / ${dash(m.sellersH1)} sell</span></td>
        <td class="cell-verdict"><span class="stamp stamp-${e.verdict.toLowerCase()}">${e.verdict}</span>${e.secondLook ? `<span class="second-look-tag mono" data-row-second-look title="Mature second look, same gates at least 15 minutes later">2nd ${esc(e.secondLook.result || "pool gone")}</span>` : ""}
          <span class="risk-label" title="${esc(e.riskLabel || "risk label not recorded")}">${esc(e.riskLabel || "risk label not recorded")}</span>
          ${preview !== e.verdict ? `<span class="preview-chip">preview, today’s rules: ${preview}</span>` : ""}</td>
      </tr>${open ? `<tr class="detail-row" data-detail="${esc(e.poolAddress)}"><td colspan="${COLUMNS.length}">${detailHtml(e, preview)}</td></tr>` : ""}`;
    }).join("");
    list.innerHTML = `<div class="table-scroll radar-scroll" tabindex="0"
        aria-label="Radar table. Click a column heading to sort; click a row for gate detail.">
      <table class="radar-table"><colgroup>${[30,7,11,9,11,11,21].map((w) => `<col style="width:${w}%">`).join("")}</colgroup><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>
`;
    list.querySelectorAll("[data-sort]").forEach((b) => b.addEventListener("click", () => {
      const col = COLUMNS.find((x) => x.key === b.dataset.sort);
      if (sortKey === col.key) sortDir = -sortDir;
      else { sortKey = col.key; sortDir = col.dir; }
      renderFeed(false);
    }));
    const toggle = (pool) => {
      expandedPools.has(pool) ? expandedPools.delete(pool) : expandedPools.add(pool);
      renderFeed(false);
    };
    list.querySelectorAll(".radar-row").forEach((tr) => tr.addEventListener("click", (ev) => {
      selectedPool = tr.dataset.pool;
      if (ev.target.closest("a, [data-star]")) return;
      toggle(tr.dataset.pool);
    }));
    list.querySelectorAll("[data-star]").forEach((b) => b.addEventListener("click", () => {
      const pool = b.dataset.star;
      watchlist.has(pool) ? watchlist.delete(pool) : watchlist.add(pool);
      savePools(); renderFeed(false);
    }));
    list.querySelectorAll("[data-hide]").forEach((b) => b.addEventListener("click", () => {
      const pool = b.dataset.hide;
      if (hiddenPools.has(pool)) hiddenPools.delete(pool);
      else { hiddenPools.add(pool); expandedPools.delete(pool);
        toast("Token hidden in this browser. Use “Show hidden” above the table to bring it back."); }
      savePools(); renderFeed(false);
    }));
    list.querySelectorAll("[data-copy]").forEach((b) => b.addEventListener("click", () =>
      copyText(b.dataset.copy, b.dataset.copyLabel, b)));
    list.querySelectorAll("[data-detail-retry]").forEach((b) => b.addEventListener("click", () => {
      detailCache.delete(b.dataset.detailRetry); renderFeed(false);
    }));
    // Open rows fetch their live evidence once; the client cache then
    // survives the 20-second state refresh without another API call.
    expandedPools.forEach((pool) => { if (!detailCache.has(pool)) loadTokenDetail(pool); });
    // One broken icon never breaks the table: swap in the neutral marker.
    list.querySelectorAll("img[data-token-icon]").forEach((img) =>
      img.addEventListener("error", () => {
        const span = document.createElement("span");
        span.className = "token-icon token-icon-none";
        span.setAttribute("role", "img");
        span.setAttribute("aria-label", "Token icon failed to load");
        span.title = "Token icon failed to load";
        span.textContent = "?";
        img.replaceWith(span);
      }, { once: true }));
  }
  const newScroll = list.querySelector(".radar-scroll");
  if (newScroll && oldScroll) newScroll.scrollLeft = oldScroll; // 20s refresh must not yank a phone reader back
  $("feedFoot").textContent = state
    ? `${state.verdictCount} verdicts in the ledger · showing ${rows.length} · On-chain data powered by GeckoTerminal (CoinGecko API)`
    : "";
  renderTrench(rows);
  renderBlips(rows);
  if (animateNew && hasGsap && !reducedMotion) {
    const fresh = [...list.querySelectorAll(".radar-row")]
      .filter((el) => !knownPools.has(el.dataset.pool));
    if (fresh.length) gsap.from(fresh, { opacity: 0, duration: 0.3, ease: "expo.out", stagger: 0.04 });
  }
  rows.forEach((e) => knownPools.add(e.poolAddress));
  if (typeof renderGatePreview === "function") renderGatePreview();
}

function selectToken(pool, scrollRow = false) {
  selectedPool = pool;
  document.querySelectorAll(".radar-row").forEach((tr) =>
    tr.classList.toggle("is-selected", tr.dataset.pool === pool));
  document.querySelectorAll(".blip").forEach((b) =>
    b.classList.toggle("is-selected", b.dataset.blip === pool));
  renderSelectedCard();
  if (scrollRow) {
    const tr = document.querySelector(`.radar-row[data-pool="${CSS.escape(pool)}"]`);
    if (tr) tr.scrollIntoView({ block: "center", behavior: reducedMotion ? "auto" : "smooth" });
  }
}
function renderSelectedCard() {
  const el = $("selectedCard");
  if (!el) return;
  const e = blipRows.find((x) => x.poolAddress === selectedPool) || blipRows[0];
  if (!e) { el.innerHTML = ""; return; }
  selectedPool = e.poolAddress;
  const m = e.metrics, c = confidenceObj(e), change = m.priceChangeH1Pct;
  const cell = (k, v) => `<span class="sel-cell"><small>${k}</small><strong class="mono">${v}</strong></span>`;
  el.innerHTML = `
    <div class="sel-head">${tokenIconHtml(e)}
      <span class="token-text"><span class="token-line"><span class="token-symbol">${esc(e.symbol)}</span></span>
      <span class="cell-sub">${esc(e.name)} · ${esc(e.dex)}</span></span>
      <span class="stamp stamp-${e.verdict.toLowerCase()}">${e.verdict}</span></div>
    <p class="sel-risk">${esc(e.riskLabel || "risk label not recorded")}</p>
    <div class="sel-grid">
      ${cell("Liquidity", compactUsd(m.liquidityUsd))}${cell("FDV", compactUsd(m.fdvUsd))}
      ${cell("Volume 1h", compactUsd(m.volumeH1Usd))}
      ${cell("Price 1h", `<span class="${change > 0 ? "change-up" : change < 0 ? "change-down" : ""}">${isNum(change) ? pct(change) : "—"}</span>`)}
      ${cell("Traders 1h", dash(m.uniqueTradersH1))}${cell("Holders", dash(m.holderCount))}
      ${cell("Buys / sells 1h", dash(m.buysH1) + " / " + dash(m.sellsH1))}
      ${cell("Gates known", c.known + "/" + c.active)}
    </div>
    ${e.secondLook ? `<p class="cell-sub">Mature second look: ${esc(e.secondLook.result || "pool gone")} · evidence ${esc(c.label)}</p>` : ""}
    <button type="button" class="btn btn-ghost btn-small sel-open" data-sel-open="${esc(e.poolAddress)}">Open gate detail</button>`;
  el.querySelector("[data-sel-open]").addEventListener("click", () => {
    if (currentView !== "radar") showView("radar");
    if (!expandedPools.has(e.poolAddress)) { expandedPools.add(e.poolAddress); renderFeed(false); }
    selectToken(e.poolAddress, true);
  });
}
function blipPosition(address) {
  let h = 0;
  for (const c of String(address || "")) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const angle = (h % 360) * Math.PI / 180, radius = 14 + (h >> 9) % 32;
  return { x: 50 + radius * Math.cos(angle), y: 50 + radius * Math.sin(angle) };
}
function renderBlips(rows) {
  blipRows = rows;
  if (currentView === "funnel" && staged) { renderFunnelRail(); return; }
  const rt = $("railTitle"), rn = $("railNote");
  if (rt) rt.textContent = currentView === "radar" ? "Radar ledger scope" : "Radar ledger scope · not this menu's data";
  if (rn) rn.textContent = "Historical Radar ledger tokens. Blip position is a stable address hash — distance means nothing. Colour is the recorded verdict. Click a blip or a row.";
  const box = $("radarBlips");
  const counts = { SAFE: 0, CAUTION: 0, AVOID: 0 };
  rows.forEach((e) => { if (counts[e.verdict] !== undefined) counts[e.verdict]++; });
  const rc = $("railCounts");
  if (rc) rc.innerHTML = `<span class="dot dot-safe"></span> SAFE ${counts.SAFE}` +
    ` <span class="dot dot-caution"></span> CAUTION ${counts.CAUTION}` +
    ` <span class="dot dot-avoid"></span> AVOID ${counts.AVOID} <span class="rail-inview">in this view</span>`;
  box.innerHTML = rows.map((e) => {
    // Stable placement from the token address hash — same token, same blip.
    // Position means nothing: not risk, not price. Colour is the verdict.
    const { x, y } = blipPosition(e.tokenAddress);
    return `<button type="button" class="blip blip-${e.verdict.toLowerCase()}${e.poolAddress === selectedPool ? " is-selected" : ""}"
      data-blip="${esc(e.poolAddress)}" style="left:${x.toFixed(1)}%;top:${y.toFixed(1)}%"
      aria-label="${esc(e.symbol)} — ${e.verdict}"
      title="${esc(e.symbol)} — ${e.verdict}, liquidity ${usd(e.metrics.liquidityUsd)}"></button>`;
  }).join("");
  box.querySelectorAll(".blip").forEach((b) =>
    b.addEventListener("click", () => selectToken(b.dataset.blip, currentView === "radar")));
  if (!rows.some((e) => e.poolAddress === selectedPool)) selectedPool = rows[0] && rows[0].poolAddress;
  document.querySelectorAll(".radar-row").forEach((tr) => {
    tr.classList.toggle("is-selected", tr.dataset.pool === selectedPool);
    tr.addEventListener("mouseenter", () => selectToken(tr.dataset.pool));
  });
  document.querySelectorAll(".blip").forEach((b) =>
    b.classList.toggle("is-selected", b.dataset.blip === selectedPool));
  renderSelectedCard();
}

const GATE_NAMES = { minLiquidityUsd: "liquidity below your line", maxTop10HolderPct: "top-10 holders",
  mintAuthorityOff: "mint authority live", freezeAuthorityOff: "freeze authority live",
  minTokenAgeMinutes: "pool too young", securityFlags: "security flags",
  maxDeveloperHoldingPct: "developer holding", minLockedLiquidityPct: "locked liquidity below your line" };
const GATE_LABELS = { minLiquidityUsd: "liquidity", maxTop10HolderPct: "top-10 holders",
  mintAuthorityOff: "mint authority", freezeAuthorityOff: "freeze authority",
  minTokenAgeMinutes: "pool too young", securityFlags: "security flags",
  maxDeveloperHoldingPct: "developer holding", minLockedLiquidityPct: "locked liquidity" };
function renderEvidence() {
  const ev = state && state.evidence;
  if (!ev) return;
  const c = ev.cards, decided = c.correct + c.wrong;
  $("evidencePitch").textContent = ev.pitch +
    (decided ? ` Read it honestly: only ${decided} of ${c.verdictsGraded} verdicts are decided; ${c.unresolved} are unresolved, mostly quiet pools with no two-sided market.` : "");
  const cards = [
    { hero: true, value: c.accuracyPct === null ? "—" : c.accuracyPct + "%",
      label: "honesty accuracy", note: `${c.correct} correct · ${c.wrong} wrong · ${c.unresolved} unresolved` },
    { value: c.verdictsGraded, label: "verdicts re-graded", note: c.tooYoungToGrade + " too young (<24h), not graded" },
    { value: c.ledgerVerdicts, label: "timestamped verdicts", note: c.uniquePools + " unique pools" },
    { value: (c.byVerdict.AVOID || 0) + " / " + (c.byVerdict.CAUTION || 0) + " / " + (c.byVerdict.SAFE || 0),
      label: "AVOID / CAUTION / SAFE", note: "no SAFE is printed without full evidence" },
    { value: c.guardAlerts, label: "guard change alerts", note: ev.guard.lastCheckedAt ? "last check " + ago(ev.guard.lastCheckedAt) : "not checked yet" },
    { value: c.topRejection ? c.topRejection.count : "—", label: "top rejection, all time",
      note: c.topRejection ? GATE_NAMES[c.topRejection.gate] || c.topRejection.gate : "none yet" },
  ];
  $("proofGrid").innerHTML = cards.map((x) => `<div class="proof-card${x.hero ? " proof-hero" : ""}">
    <p class="proof-value mono">${esc(x.value)}</p><p class="proof-label">${esc(x.label)}</p>
    <p class="proof-note">${esc(x.note)}</p></div>`).join("");
  const a = ev.latestSweep;
  $("sweepAccounting").innerHTML = a ? `
    <p class="accounting-line mono"><strong>Every pool accounted for</strong> · latest sweep ${esc(a.sweptAt)}:
    ${a.scanned} scanned = ${a.judged} judged (${Object.entries(a.byVerdict).map(([k,v]) => v + " " + k).join(", ") || "none"})
    + ${a.overQuotaNotJudged} fresh over quota + ${a.duplicatesSkipped} already judged + ${a.quoteOnlySkipped} quote-only</p>
    <div class="stack-bar" aria-hidden="true">${[["judged",a.judged],["quota",a.overQuotaNotJudged],["dup",a.duplicatesSkipped],["quote",a.quoteOnlySkipped]]
      .filter(([,v]) => v > 0).map(([k,v]) => `<span class="stack-${k}" style="width:${v / Math.max(1,a.scanned) * 100}%"></span>`).join("")}</div>
    <p class="accounting-detail mono">gate failures this sweep: ${Object.entries(a.gateFails).map(([k,v]) => esc(GATE_NAMES[k] || k) + " " + v).join(" · ") || "none"}
    · unknown: ${Object.entries(a.gateUnknowns).map(([k,v]) => esc(GATE_LABELS[k] || k) + " " + v).join(" · ") || "none"}</p>`
    : `<p class="accounting-line mono">Sweep accounting starts with the next sweep — press “Sweep now”.</p>`;
  $("selfCheck").innerHTML = ev.selfCheck.map((x) =>
    `<li class="${x.ok ? "check-ok" : "check-fail"}">${x.ok ? "✓" : "✗"} ${esc(x.label)}</li>`).join("");
  const sl = ev.secondLook;
  $("secondLookSummary").innerHTML = sl && sl.checked ? `
    <p class="accounting-line mono"><strong>${sl.checked} pools checked again</strong> · last ${esc(sl.lastCheckedAt)}
    · ${minutesWords(sl.minMinutesSinceVerdict)} to ${minutesWords(sl.maxMinutesSinceVerdict)} after their verdicts
    (actual times, not an exact 15-minute snapshot)</p>
    <p class="accounting-detail mono">second-look results: ${Object.entries(sl.byResult).map(([k,v]) => v + " " + esc(k)).join(" · ")}
    · changed from the original verdict: ${sl.changed} · pool gone: ${sl.poolGone}
    · transitions: ${Object.entries(sl.transitions).map(([k,v]) => esc(k) + " " + v).join(" · ")}</p>
    <p class="accounting-detail mono">what maturity filled in: holders known ${sl.holdersKnown}/${sl.checked}
    · top-10 reported ${sl.top10Known}/${sl.checked} · locked liquidity known ${sl.lockedKnown}/${sl.checked}
    · honeypot still unknown ${sl.honeypotUnknown}/${sl.checked}</p>
    <p class="accounting-detail mono">still blocking SAFE — unknown: ${Object.entries(sl.unknownGates).map(([k,v]) => esc(GATE_LABELS[k] || k) + " " + v).join(" · ") || "none"}
    · failed: ${Object.entries(sl.failedGates).map(([k,v]) => esc(GATE_LABELS[k] || k) + " " + v).join(" · ") || "none"}.
    Same saved gates, original verdicts never rewritten. Open any Radar row to compare.</p>`
    : `<p class="muted">No pool has had its mature second look yet. It runs at least 15 minutes after a verdict, same gates, original verdict unchanged.</p>`;
  $("guardAlerts").innerHTML = ev.guard.alerts.length
    ? ev.guard.alerts.map((x) => `<div class="alert-row"><span class="alert-type mono">${esc(x.type.replaceAll("_", " "))}</span>
        <strong>${esc(x.symbol)}</strong> <span class="muted">judged ${esc(x.verdict)}</span>
        <span class="alert-detail">${esc(x.detail)}</span>
        <span class="muted mono">${ago(x.ts)}</span></div>`).join("") +
      `<p class="feed-foot mono">${ev.guard.totalAlerts} alerts total · one per pool per change type · On-chain data powered by GeckoTerminal (CoinGecko API)</p>`
    : `<p class="muted">No judged token has crossed your guard thresholds yet.</p>`;
}

function renderSettings() {
  if (!draft) return;
  draft.gates.minLockedLiquidityPct = draft.gates.minLockedLiquidityPct || { enabled: true, threshold: 80 };
  $("presetName").textContent = draft.presetName;
  $("freqPills").innerHTML = FREQ_OPTIONS.map((o, i) =>
    `<button type="button" class="pill${draft.frequency.mode === o.mode && draft.frequency.value === o.value ? " is-active" : ""}"
      data-freq="${i}">${o.label}</button>`).join("");
  $("displayPills").innerHTML = DISPLAY_OPTIONS.map((o, i) =>
    `<button type="button" class="pill${draft.display.mode === o.mode &&
      (o.mode === "all_passing" || draft.display.topN === o.topN) ? " is-active" : ""}"
      data-display="${i}">${o.label}</button>`).join("");
  $("gateList").innerHTML = GATES.map((g) => {
    const s = draft.gates[g.key];
    return `<div class="gate-row${s.enabled ? "" : " is-off"}" data-gate-row="${g.key}">
      <label class="switch" aria-label="Enable gate: ${esc(g.name)}">
        <input type="checkbox" data-gate-toggle="${g.key}" ${s.enabled ? "checked" : ""}>
        <span class="switch-track"></span>
      </label>
      <span class="gate-name">${esc(g.name)}</span>
      ${g.toggleOnly
        ? `<span class="gate-threshold"><span class="gate-value">${s.enabled ? "required" : "off"}</span></span>`
        : `<span class="gate-threshold">
             <input type="range" min="${g.min}" max="${g.max}" step="${g.step}" value="${s.threshold}"
               data-gate-slider="${g.key}" aria-label="${esc(g.name)} threshold" ${s.enabled ? "" : "disabled"}>
             <span class="gate-value" data-gate-value="${g.key}">${g.fmt(s.threshold)}</span>
           </span>`}
      <span class="gate-desc">${esc(g.desc)}</span>
    </div>`;
  }).join("");

  draft.guard = draft.guard || { ...PRESET.guard };
  $("guardSettings").innerHTML =
    `<div class="gate-row${draft.guard.enabled ? "" : " is-off"}">
      <label class="switch" aria-label="Enable guard alerts">
        <input type="checkbox" data-guard-toggle ${draft.guard.enabled ? "checked" : ""}>
        <span class="switch-track"></span></label>
      <span class="gate-name">Guard alerts</span>
      <span class="gate-threshold"><span class="gate-value">${draft.guard.enabled ? "on" : "off"}</span></span>
    </div>` + [
    ["liquidityDropPct", "Liquidity pulled", "−", "%"], ["priceDropPct", "Price collapsed", "−", "%"],
    ["holderSurgePct", "Holder surge", "+", "%"],
  ].map(([key, name, sign, unit]) => `<div class="gate-row">
      <span class="gate-name">${name}</span>
      <span class="gate-threshold"><input type="range" min="10" max="${key === "holderSurgePct" ? 500 : 100}" step="5"
        value="${draft.guard[key]}" data-guard-slider="${key}" aria-label="${name} alert line">
      <span class="gate-value" data-guard-value="${key}">${sign}${draft.guard[key]}${unit}</span></span>
    </div>`).join("") +
    `<p class="settings-note">While the guard is on, pool gone, authority changes and honeypot flags always alert.</p>`;
  document.querySelector("[data-guard-toggle]").addEventListener("change", (e) => {
    draft.guard.enabled = e.target.checked; draft.presetName = "custom"; renderSettings();
  });
  document.querySelectorAll("[data-guard-slider]").forEach((input) =>
    input.addEventListener("input", () => {
      draft.guard[input.dataset.guardSlider] = Number(input.value);
      draft.presetName = "custom"; $("presetName").textContent = "custom";
      document.querySelector(`[data-guard-value="${input.dataset.guardSlider}"]`).textContent =
        (input.dataset.guardSlider === "holderSurgePct" ? "+" : "−") + input.value + "%";
    }));
  document.querySelectorAll("[data-freq]").forEach((b) => b.addEventListener("click", () => {
    const o = FREQ_OPTIONS[Number(b.dataset.freq)];
    draft.frequency = { mode: o.mode, value: o.value };
    draft.presetName = "custom";
    renderSettings();
  }));
  document.querySelectorAll("[data-display]").forEach((b) => b.addEventListener("click", () => {
    const o = DISPLAY_OPTIONS[Number(b.dataset.display)];
    draft.display = { mode: o.mode, topN: o.topN };
    draft.presetName = "custom";
    renderSettings();
  }));
  document.querySelectorAll("[data-gate-toggle]").forEach((input) =>
    input.addEventListener("change", () => {
      draft.gates[input.dataset.gateToggle].enabled = input.checked;
      draft.presetName = "custom";
      renderSettings();
      renderFeed(false); // preview consequence immediately
    }));
  document.querySelectorAll("[data-gate-slider]").forEach((input) =>
    input.addEventListener("input", () => {
      const key = input.dataset.gateSlider;
      draft.gates[key].threshold = Number(input.value);
      draft.presetName = "custom";
      $("presetName").textContent = "custom";
      const gate = GATES.find((g) => g.key === key);
      document.querySelector(`[data-gate-value="${key}"]`).textContent = gate.fmt(Number(input.value));
      renderFeed(false); // rows that stop passing dim live
    }));
}

function renderScoreboard() {
  const b = state && state.scoreboard;
  if (!b) {
    $("scoreCaption").textContent = "No grading run yet — press “Re-grade now”.";
    $("scoreBody").innerHTML = `<tr><td colspan="6" class="muted">
      The scoreboard has not been graded yet. Nothing is shown until real verdicts
      are re-checked against live data.</td></tr>`;
    return;
  }
  const target = b.accuracyPct;
  const numEl = $("scoreNumber");
  if (target === null) {
    numEl.textContent = "—";
    $("scoreCaption").textContent = "No verdict is decided yet — all are still unresolved.";
  } else if (hasGsap && !reducedMotion && !scoreCounted) {
    scoreCounted = true;
    const obj = { v: 0 };
    gsap.to(obj, {
      v: target, duration: 0.9, ease: "expo.out",
      onUpdate: () => { numEl.textContent = obj.v.toFixed(1).replace(/\.0$/, "") + "%"; },
      onComplete: () => { numEl.textContent = target + "%"; },
    });
  } else {
    numEl.textContent = target + "%";
  }
  if (target !== null) $("scoreCaption").textContent =
    `of decided verdicts proved correct — ${b.correct} correct, ${b.wrong} wrong, ` +
    `${b.unresolved} unresolved, out of ${b.verdictsGraded} graded`;
  if (hasGsap && !reducedMotion) {
    gsap.to("#accuracyFill", { scaleX: (target || 0) / 100, duration: 0.6, ease: "expo.out" });
  } else {
    $("accuracyFill").style.transform = `scaleX(${(target || 0) / 100})`;
  }
  $("scoreBreakdown").innerHTML = ["SAFE", "CAUTION", "AVOID"]
    .filter((v) => b.byVerdict[v])
    .map((v) => {
      const s = b.byVerdict[v];
      return `<div class="break-card">
        <span class="break-verdict stamp-${v.toLowerCase()}" style="border:none;background:none;padding:0">${v}</span>
        <p class="break-line"><strong>${s.correct}</strong> correct ·
          <strong>${s.wrong}</strong> wrong · <strong>${s.unresolved}</strong> unresolved
          of ${s.total}</p></div>`;
    }).join("");
  $("scoreRules").textContent = "Grading rules: " + b.rules;
  const maxLiq = Math.max(1, ...b.rows.map((r) => r.liquidityThenUsd || 0));
  $("scoreBody").innerHTML = b.rows.map((r) => `
    <tr>
      <td><strong>${esc(r.symbol)}</strong><br><span class="muted">${esc(r.name)}</span></td>
      <td><span class="stamp stamp-${r.verdict.toLowerCase()}">${r.verdict}</span>
        <span class="score-sub mono">${esc(r.verdictTs.slice(0, 10))} · ${ago(r.verdictTs)}</span></td>
      <td class="num">${usd(r.liquidityThenUsd)} → ${usd(r.liquidityNowUsd)}
        <span class="${(r.liquidityChangePct ?? 0) < 0 ? "change-down" : "change-up"}">(${pct(r.liquidityChangePct)})</span>
        <span class="liq-bars" aria-hidden="true">
          <span class="liq-bar" style="width:${Math.max(2, (r.liquidityThenUsd || 0) / maxLiq * 100)}%"></span>
          <span class="liq-bar now${r.outcome === "dead" ? " dead" : ""}"
            style="width:${Math.max(1, (r.liquidityNowUsd || 0) / maxLiq * 100)}%"></span>
        </span></td>
      <td class="num ${r.priceChangePct === null ? "" : r.priceChangePct < 0 ? "change-down" : "change-up"}">${pct(r.priceChangePct)}</td>
      <td class="num">mint ${esc(r.mintAuthorityNow ?? "unknown")}<br>freeze ${esc(r.freezeAuthorityNow ?? "unknown")}
        <br><span class="muted">honeypot ${esc(r.isHoneypotNow ?? "unknown")}</span></td>
      <td>${esc(r.outcome)}<span class="score-sub"><span class="grade grade-${r.grade}">${r.grade.toUpperCase()}</span></span></td>
    </tr>`).join("");
  $("scoreFoot").textContent =
    `Graded ${b.gradedAt} (${b.rulesVersion || "v1"}) against live pool + token data` +
    ((b.history || []).length ? ` · history kept: ${b.history.map((h) => h.accuracyPct + "% on " + h.verdictsGraded + " (" + (h.rulesVersion || "v1") + ")").join(", ")}` : "") +
    ` · On-chain data powered by GeckoTerminal (CoinGecko API)`;
}


/* Scale strip (14 Dec 2026): the pile is real and its size is printed,
   with the funnel lane and the historical ledger labelled apart. Every
   number comes from the loaded records; nothing is hand-typed. */
function renderScale() {
  const el = $("scaleStrip");
  if (!el || !state) return;
  const c = (state.evidence && state.evidence.cards) || {};
  const a = (staged && staged.aggregate) || {};
  const n = (v) => isNum(v) ? Number(v).toLocaleString("en-US") : "—";
  const stat = (v, label, cls) => `<span class="scale-stat${cls ? " " + cls : ""}"><strong class="mono">${n(v)}</strong> ${label}</span>`;
  el.innerHTML =
    `<span class="scale-row"><span class="scale-book">15-min funnel</span>` +
    stat(a.pools, "pools") + stat(a.runsFinished, "runs") +
    stat(a.checks, "checks") + stat(a.passedEarly, "early passes") + `</span>` +
    `<span class="scale-row"><span class="scale-book">Ledger</span>` +
    stat(c.ledgerVerdicts ?? state.verdictCount, "verdicts") +
    stat((c.byVerdict && c.byVerdict.SAFE) || 0, "SAFE", "scale-safe") +
    `<span class="scale-note">open gates · risk beside every call</span></span>`;
}

function renderStatus() {
  if (!state) return;
  const s = state.status;
  $("liveStatusText").textContent = s.readOnly
    ? "Recorded evidence"
    : s.sweeping
    ? "Sweeping fresh Solana pools now…"
    : s.watchMode
      ? "Radar watch is on — sweeping on your schedule"
      : "Radar ready — watch mode off, sweep on demand";
  /* Two books, named apart: this sweep belongs to the historical Radar
     ledger; the 15-minute funnel run in the strip is the newer lane. */
  const funnelRun = staged && staged.aggregate && staged.aggregate.runsFinished;
  $("sweepMeta").innerHTML =
    `Ledger sweep <strong>${ago(s.lastSweepAt)}</strong> · ${state.verdictCount} verdicts` +
    (funnelRun ? ` · Funnel run ${funnelRun}` : "") +
    (s.readOnly ? "" : s.nextSweepAt ? ` · next <strong>${until(s.nextSweepAt)}</strong>` : " · watch mode off");
  renderScale();
  if (s.readOnly) ["sweepBtn", "guardBtn", "saveSettingsBtn", "refreshScoreBtn", "secondLookBtn"].forEach((id) => {
    const el = $(id); el.disabled = true;
    el.title = "Read-only demo: recorded evidence only";
  });
  const note = $("settingsNote");
  if (note) note.textContent = s.readOnly
    ? "Read-only demo: move the gates to preview recorded tokens; saving and sweeping need the owner's server."
    : (s.watchMode ? "The radar sweeps on this schedule by itself in watch mode. "
        : "Watch mode is off, so this schedule does not sweep by itself yet; Sweep now runs one sweep. ") +
      "Telegram bot @honest_tail_radar_bot is live in the competition deployment (one shared gate set, two owner chats).";
  $("footerStatus").textContent =
    `On-chain data powered by GeckoTerminal (CoinGecko API) · ${state.verdictCount} timestamped verdicts · ` +
    "@honest_tail_radar_bot live · one shared gate set, two owner chats";
  document.querySelectorAll("[data-next-sweep]").forEach((el) => {
    el.textContent = s.nextSweepAt ? "Next sweep " + until(s.nextSweepAt) + "." : ""; });
}

/* 15-minute funnel (12 Dec 2026): a separate, riskier early lane read
   from GET /api/staged. In a static snapshot the same payload is embedded
   as window.__STATIC_STAGED__, following the __STATIC_STATE__ /
   __STATIC_TOKEN_DETAILS__ pattern, and labelled as embedded — never
   dressed up as live. Early candidate / passed early is NOT SAFE and not
   a buy recommendation; confidence 0-100 is how much evidence existed,
   never a chance of profit. Nothing here rewrites a Radar verdict, and
   unknown data is printed unknown, never filled in. */
const FUNNEL_STAGES = [
  { id: "s0", window: "0–1 min" }, { id: "s1", window: "1–3 min" },
  { id: "s3", window: "3–5 min" }, { id: "s5", window: "5–10 min" },
  { id: "s10", window: "10–15 min" },
];
const FUNNEL_STATES = {
  WATCHING: { label: "Watching", cls: "watching" },
  EARLY_CANDIDATE: { label: "Early candidate — risky", cls: "early" },
  PASSED_EARLY: { label: "Passed early checks — not SAFE", cls: "passed" },
  ELIMINATED: { label: "Eliminated", cls: "eliminated" },
  INSUFFICIENT_EVIDENCE: { label: "Not enough evidence", cls: "insufficient" },
};
let staged = null, stagedStatus = "idle", stagedError = "", stagedStatic = false;
let funnelIconsReady = false;
const expandedFunnel = new Set();
const funnelRule = (id) => {
  const base = FUNNEL_STAGES.find((s) => s.id === id) || { id, window: "" };
  const rule = ((staged && staged.rules) || []).find((r) => r && r.id === id) || {};
  return { ...base, ...rule, window: rule.window || base.window };
};
const funnelStateChip = (s) => {
  const known = FUNNEL_STATES[s];
  return `<span class="funnel-chip funnel-${known ? known.cls : "other"}">${esc(known ? known.label : s || "state unknown")}</span>`;
};
/* Reasons and unknowns arrive as plain lines today; accept an object with
   a message-like field too, and print anything else as-is, escaped. */
function funnelText(v) {
  if (v === null || v === undefined) return "unknown";
  if (typeof v !== "object") return String(v);
  const picked = ["message", "detail", "reason", "label", "name", "code"]
    .map((k) => v[k]).find((x) => typeof x === "string" && x);
  return picked || JSON.stringify(v);
}
const funnelLines = (arr) => (Array.isArray(arr) ? arr : []).map(funnelText).filter(Boolean);
function funnelConfidence(v) {
  if (!isNum(v)) return `<span class="funnel-conf"><span class="funnel-conf-num">confidence unknown</span></span>`;
  const n = Math.max(0, Math.min(100, Number(v)));
  return `<span class="funnel-conf" title="Evidence score 0-100: up to 60 for data known plus up to 40 for measured positive signs. Not a chance of profit.">
    <span class="funnel-conf-num mono">${Math.round(n)}/100 evidence</span>
    <span class="funnel-conf-bar" aria-hidden="true"><i style="width:${n}%"></i></span></span>`;
}
/* Metrics are printed from whatever the check actually recorded: known
   keys get their usual label and unit, any other key is humanised and
   shown with its raw value. Missing is unknown, never zero. */
const FUNNEL_METRIC_LABELS = {
  liquidityUsd: "Liquidity", fdvUsd: "FDV", marketCapUsd: "Market cap",
  priceUsd: "Price", volumeM5Usd: "Volume 5m", volumeH1Usd: "Volume 1h",
  volumeH6Usd: "Volume 6h", volumeH24Usd: "Volume 24h", holderCount: "Holders",
  uniqueTradersH1: "Traders 1h", buyersH1: "Buyers 1h", sellersH1: "Sellers 1h",
  buysH1: "Buys 1h", sellsH1: "Sells 1h", buysM5: "Buys 5m", sellsM5: "Sells 5m",
  developerHoldingPct: "Developer", lockedLiquidityPct: "Locked liquidity",
  top10HolderPct: "Top-10 holders", poolAgeMinutes: "Pool age",
  mintAuthority: "Mint authority", freezeAuthority: "Freeze authority",
  isHoneypot: "Honeypot", priceChangeM5Pct: "Price 5m", priceChangeH1Pct: "Price 1h",
  priceChangeH24Pct: "Price 24h", isNsfw: "NSFW flag", stageKind: "Life stage",
  graduationPct: "Bonding progress", graduated: "Graduated",
  migratedToPoolAddress: "Migrated to pool", activeDex: "Pool read (DEX)",
  bondingReserveUsd: "Bonding reserve", activityLabel: "Activity",
  buyersM5: "Buyers 5m", sellersM5: "Sellers 5m", uniqueTradersM5: "Traders 5m",
  buysH24: "Buys 24h", sellsH24: "Sells 24h", buyersH24: "Buyers 24h",
  sellersH24: "Sellers 24h", uniqueTradersH24: "Traders 24h",
  tradesReturned: "Trades returned", tradeWallets: "Trade wallets",
  anomalousTrades: "Anomalous trades", largestBuyerSharePct: "Largest buyer share",
  developerBuysReturned: "Developer buys (returned)",
  developerSellsReturned: "Developer sells (returned)",
  holderBetaReturned: "Beta holders returned", holderBetaUpdatedAt: "Beta holders updated",
  poolAccountIdentified: "Pool account identified",
  largestOutsidePoolHolderPct: "Largest holder outside pool",
  outsidePoolReturnedPct: "Outside-pool share (returned rows)",
  gtScore: "GT score", gtVerified: "GT verified", socialCount: "Social links",
  poolFound: "Pool still returned",
};
const FUNNEL_METRIC_ORDER = Object.keys(FUNNEL_METRIC_LABELS);
function funnelMetricValue(key, v) {
  if (v === null || v === undefined || v === "") return "unknown";
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (typeof v === "number" && Number.isFinite(v)) {
    if (key === "priceUsd") return price(v);
    if (/Usd$/.test(key)) return money(v);
    if (/Pct$|Percent|_pct$/i.test(key))
      return v.toLocaleString("en-US", { maximumFractionDigits: 2 }) + "%";
    if (/Minutes$/.test(key))
      return v.toLocaleString("en-US", { maximumFractionDigits: 1 }) + " min";
    return v.toLocaleString("en-US", { maximumFractionDigits: 6 });
  }
  return funnelText(v).slice(0, 180);
}
function funnelMetricsHtml(metrics) {
  const m = metrics && typeof metrics === "object" ? metrics : {};
  const keys = Object.keys(m).sort((a, b) => {
    const ia = FUNNEL_METRIC_ORDER.indexOf(a), ib = FUNNEL_METRIC_ORDER.indexOf(b);
    return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib) || a.localeCompare(b);
  });
  if (!keys.length) return `<p class="detail-note">No metrics were recorded for this check.</p>`;
  return `<div class="token-numbers detail-numbers funnel-metrics">${keys.map((k) => {
    const label = FUNNEL_METRIC_LABELS[k] || k.replace(/_/g, " ")
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase());
    return `<span><span class="num-label">${esc(label)}</span>
      <span class="num-value">${esc(funnelMetricValue(k, m[k]))}</span></span>`;
  }).join("")}</div>`;
}
const funnelListHtml = (title, lines, empty) => `<div class="funnel-lines">
  <p class="filter-h">${title}</p>${lines.length
    ? `<ul>${lines.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`
    : `<p class="detail-note">${empty}</p>`}</div>`;
function funnelCheckHtml(c) {
  const rule = funnelRule(c.stage);
  return `<li class="funnel-check">
    <div class="funnel-check-head">
      <strong>${esc(rule.label || c.stage || "Check")}</strong>
      <span class="mono funnel-window">${esc(rule.window)}</span>
      ${funnelStateChip(c.state)} ${funnelConfidence(c.confidence)}
    </div>
    <p class="detail-note">Checked ${c.checkedAt ? tsUtc(c.checkedAt) : "at an unrecorded time"}
      · pool age ${isNum(c.ageMinutes)
        ? Number(c.ageMinutes).toLocaleString("en-US", { maximumFractionDigits: 1 }) + " minutes"
        : "unknown"}</p>
    ${funnelListHtml("Why", funnelLines(c.reasons), "No reason recorded for this check.")}
    ${funnelListHtml("Still unknown", funnelLines(c.unknowns), "Nothing recorded as unknown.")}
    ${funnelMetricsHtml(c.metrics)}
  </li>`;
}
/* Risk score 0-100 beside the colour (owner order 14 Dec 2026). Colour
   is decided by the gates first, exactly as the Telegram cards: RED =
   proven hard danger or dead market on the last check, GREEN = every
   active gate known and passed, YELLOW = everything else still alive.
   The score only measures weight inside the colour: 15 base (brand-new
   token) + 8 per failed active gate + 4 per unknown active gate +
   (100 - evidence score) x 0.15 + 35 for proven hard danger, rounded
   and fenced per colour (green 0-29, yellow 30-69, red 70-100) so the
   number never argues with the gates. An open rule index, never a
   probability of rug or profit. Separate from the historical
   SAFE/CAUTION/AVOID book. */
const FUNNEL_RED_PATTERNS = [/pool no longer returned/, /honeypot flagged/,
  /NSFW flag reported/, /mint authority live/, /freeze authority live/,
  /\(hard line /, /market not alive:/, /one wallet is .*\(.*trades returned\)/,
  /largest holder outside/, /no trades in the last 5 minutes/,
  /liquidity \$[0-9,.]+ under \$100/, /liquidity collapsed/];
function funnelGateStatuses(last, gates) {
  const m = (last && last.metrics) || {}, g = gates || {}, out = [];
  const line = (n, d) => (g[n] && g[n].threshold !== undefined ? g[n].threshold : d);
  const on = (n) => !g[n] || g[n].enabled !== false;
  const cmp = (v, ok) => (v === null || v === undefined ? "unknown" : ok ? "pass" : "fail");
  const num = (k) => (isNum(m[k]) ? Number(m[k]) : null);
  if (on("minLiquidityUsd")) { const v = num("liquidityUsd"); out.push(cmp(v, (v || 0) >= line("minLiquidityUsd", 5000))); }
  if (on("maxTop10HolderPct")) { const v = num("top10HolderPct"); out.push(cmp(v, (v === null ? 999 : v) <= line("maxTop10HolderPct", 35))); }
  if (on("mintAuthorityOff")) out.push(m.mintAuthority === "no" ? "pass" : m.mintAuthority === "yes" ? "fail" : "unknown");
  if (on("freezeAuthorityOff")) out.push(m.freezeAuthority === "no" ? "pass" : m.freezeAuthority === "yes" ? "fail" : "unknown");
  if (on("minTokenAgeMinutes")) { const v = isNum(last.ageMinutes) ? Number(last.ageMinutes) : null; out.push(cmp(v, (v || 0) >= line("minTokenAgeMinutes", 10))); }
  if (on("securityFlags")) { const v = m.isHoneypot;
    out.push((v === "no" || v === false) && !m.isNsfw ? "pass" : v === "yes" || v === true || m.isNsfw ? "fail" : "unknown"); }
  if (on("maxDeveloperHoldingPct")) { const v = num("developerHoldingPct"); out.push(cmp(v, (v === null ? 999 : v) <= line("maxDeveloperHoldingPct", 5))); }
  if (on("minLockedLiquidityPct")) { const v = num("lockedLiquidityPct"); out.push(cmp(v, (v || 0) >= line("minLockedLiquidityPct", 80))); }
  return out;
}
function funnelColourRisk(t) {
  const checks = (Array.isArray(t.checks) ? [...t.checks] : [])
    .sort((a, b) => String(a.checkedAt || "").localeCompare(String(b.checkedAt || "")));
  const last = checks[checks.length - 1];
  if (!last) return null;
  const gates = (staged && staged.latestRun && staged.latestRun.gatesUsed) ||
    (state && state.settings && state.settings.gates) || {};
  const statuses = funnelGateStatuses(last, gates);
  const raw = funnelLines(last.reasons || t.reasons).join(" ");
  const colour = FUNNEL_RED_PATTERNS.some((p) => p.test(raw)) ? "RED"
    : statuses.length && statuses.every((s) => s === "pass") ? "GREEN" : "YELLOW";
  let score = 15 + 8 * statuses.filter((s) => s === "fail").length +
    4 * statuses.filter((s) => s === "unknown").length;
  if (isNum(last.confidence)) score += (100 - Number(last.confidence)) * 0.15;
  if (colour === "RED") score += 35;
  const fence = { GREEN: [0, 29], YELLOW: [30, 69], RED: [70, 100] }[colour];
  return { colour, risk: Math.max(fence[0], Math.min(fence[1], Math.round(score))) };
}
function funnelColourRiskHtml(t) {
  const r = funnelColourRisk(t);
  if (!r) return "";
  return `<span class="funnel-colour-risk funnel-colour-${r.colour.toLowerCase()}"
    title="Open risk index, higher is riskier: green 0-29, yellow 30-69, red 70-100. Colour comes from the gates first; not a probability of rug or profit."><span class="funnel-risk-num mono">RISK ${r.risk}/100</span><span class="funnel-colour-chip">${r.colour}</span></span>`;
}
function funnelTokenHtml(t) {
  const key = [t.runId, t.poolAddress || t.tokenAddress].join("|");
  const open = expandedFunnel.has(key);
  const reasons = funnelLines(t.reasons), unknowns = funnelLines(t.unknowns);
  const checks = (Array.isArray(t.checks) ? [...t.checks] : []).sort((a, b) =>
    FUNNEL_STAGES.findIndex((s) => s.id === a.stage) - FUNNEL_STAGES.findIndex((s) => s.id === b.stage)
    || String(a.checkedAt || "").localeCompare(String(b.checkedAt || "")));
  const rule = t.currentStage ? funnelRule(t.currentStage) : null;
  /* Same icon map as the Radar: only an icon CoinGecko already reported
     for this exact token address, otherwise the neutral "?" marker. */
  const feedEntry = state && (state.feed || []).find((e) => e.tokenAddress === t.tokenAddress);
  const icon = tokenIconHtml({ symbol: t.symbol, tokenIconUrl: feedEntry && feedEntry.tokenIconUrl });
  return `<article class="funnel-token${open ? " is-open" : ""}${key === selectedFunnelKey ? " is-selected" : ""}" data-funnel-key="${esc(key)}">
    <div class="funnel-token-head">
      <button type="button" class="expand-btn" data-funnel-expand="${esc(key)}"
        aria-expanded="${open}" aria-label="${open ? "Hide" : "Show"} check timeline for ${esc(t.symbol || "token")}">${open ? "▾" : "▸"}</button>
      ${icon}
      <span class="token-text">
        <span class="token-symbol">${esc(t.symbol || "symbol unknown")}</span>
        <span class="token-name">${esc(t.name || "")}</span>
        <span class="token-addr-short mono" title="Token address ${esc(t.tokenAddress)}">${esc(shortAddr(t.tokenAddress))}</span>
        <span class="cell-sub">${esc(t.dex || "DEX unknown")} · launched ${t.poolCreatedAt
          ? ageShort(t.poolCreatedAt) + " ago (" + tsUtc(t.poolCreatedAt) + ")" : "at an unknown time"}
          ${rule ? " · now at " + esc(rule.label || rule.id) + " (" + esc(rule.window) + ")" : ""}
          ${t.final ? " · final" : ""}</span>
      </span>
      <span class="funnel-token-side">${funnelColourRiskHtml(t)}${funnelStateChip(t.state)}${funnelConfidence(t.confidence)}</span>
    </div>
    ${reasons.length ? `<p class="funnel-why">${esc(reasons.slice(0, 2).join(" · "))}${reasons.length > 2 ? " · …" : ""}</p>` : ""}
    ${unknowns.length ? `<p class="funnel-unknown-count">${unknowns.length} thing${unknowns.length === 1 ? "" : "s"} still unknown — open the timeline to see ${unknowns.length === 1 ? "it" : "them"}.</p>` : ""}
    ${open ? `<div class="funnel-detail">
      <p class="token-addr mono">Token address: ${esc(t.tokenAddress || "unknown")}<br>
        Pool address: ${esc(t.poolAddress || "unknown")}
        ${t.candidateSince ? `<br>Early candidate since ${tsUtc(t.candidateSince)}` : ""}</p>
      ${funnelListHtml("Why it stands here", reasons, "No reason recorded yet.")}
      ${funnelListHtml("Still unknown", unknowns, "Nothing recorded as unknown.")}
      <h4 class="detail-h">Check timeline</h4>
      ${checks.length ? `<ol class="funnel-timeline">${checks.map(funnelCheckHtml).join("")}</ol>`
        : `<p class="detail-note">No timed check has been recorded for this token yet.</p>`}
    </div>` : ""}
  </article>`;
}

function funnelKey(t) { return [t.runId, t.poolAddress || t.tokenAddress].join("|"); }
function selectFunnelToken(key, scroll = false) {
  selectedFunnelKey = key;
  document.querySelectorAll(".funnel-token").forEach((el) =>
    el.classList.toggle("is-selected", el.dataset.funnelKey === key));
  document.querySelectorAll(".blip").forEach((b) =>
    b.classList.toggle("is-selected", b.dataset.blip === key));
  renderFunnelSelectedCard();
  if (scroll) {
    const el = document.querySelector(`.funnel-token[data-funnel-key="${CSS.escape(key)}"]`);
    if (el) el.scrollIntoView({ block: "center", behavior: reducedMotion ? "auto" : "smooth" });
  }
}
function renderFunnelSelectedCard() {
  const el = $("selectedCard"), tokens = (staged && staged.tokens) || [];
  if (!el || !tokens.length) return;
  const t = tokens.find((x) => funnelKey(x) === selectedFunnelKey) || tokens[0];
  selectedFunnelKey = funnelKey(t);
  const checks = (Array.isArray(t.checks) ? [...t.checks] : [])
    .sort((a, b) => String(a.checkedAt || "").localeCompare(String(b.checkedAt || "")));
  const last = checks[checks.length - 1] || {}, m = last.metrics || {};
  const feedEntry = state && (state.feed || []).find((e) => e.tokenAddress === t.tokenAddress);
  const cell = (k, v) => `<span class="sel-cell"><small>${k}</small><strong class="mono">${v}</strong></span>`;
  el.innerHTML = `
    <div class="sel-head">${tokenIconHtml({ symbol: t.symbol, tokenIconUrl: feedEntry && feedEntry.tokenIconUrl })}
      <span class="token-text"><span class="token-line"><span class="token-symbol">${esc(t.symbol || "unknown")}</span></span>
      <span class="cell-sub">${esc(t.name || "")} · ${esc(t.dex || "DEX unknown")}</span></span></div>
    <p class="sel-risk">${funnelColourRiskHtml(t)}</p>
    <p class="sel-why">${esc(funnelLines(t.reasons).slice(0, 2).join(" · ") || "No reason recorded yet.")}</p>
    <div class="sel-grid">
      ${cell("Liquidity", compactUsd(m.liquidityUsd))}${cell("FDV", compactUsd(m.fdvUsd))}
      ${cell("Volume 1h", compactUsd(m.volumeH1Usd))}${cell("Evidence", isNum(t.confidence) ? t.confidence + "/100" : "—")}
      ${cell("Stage", esc(t.currentStage || "—"))}${cell("State", esc(t.state || "—"))}
      ${cell("Checks", checks.length)}${cell("Token", esc(shortAddr(t.tokenAddress)))}
    </div>`;
}
function renderFunnelRail() {
  const tokens = (staged && staged.tokens) || [], box = $("radarBlips");
  if (!box || !tokens.length) return;
  if (!tokens.some((t) => funnelKey(t) === selectedFunnelKey)) selectedFunnelKey = funnelKey(tokens[0]);
  const counts = { GREEN: 0, YELLOW: 0, RED: 0 };
  const risks = tokens.map((t) => funnelColourRisk(t));
  risks.forEach((r) => { if (r) counts[r.colour]++; });
  $("railTitle").textContent = `15-minute funnel scope · run ${(staged.aggregate || {}).runsFinished ?? "—"}`;
  $("railCounts").innerHTML = `<span class="dot dot-safe"></span> GREEN ${counts.GREEN}` +
    ` <span class="dot dot-caution"></span> YELLOW ${counts.YELLOW}` +
    ` <span class="dot dot-avoid"></span> RED ${counts.RED} <span class="rail-inview">latest run</span>`;
  $("railNote").textContent = "The latest funnel run's real tokens. Colour and risk use the same open rule as each card; blip position is a stable address hash and distance means nothing.";
  box.innerHTML = tokens.map((t, i) => {
    const r = risks[i] || { colour: "YELLOW", risk: "—" }, { x, y } = blipPosition(t.tokenAddress), key = funnelKey(t);
    return `<button type="button" class="blip blip-${r.colour.toLowerCase()}${key === selectedFunnelKey ? " is-selected" : ""}"
      data-blip="${esc(key)}" style="left:${x.toFixed(1)}%;top:${y.toFixed(1)}%"
      aria-label="${esc(t.symbol || "token")} — ${r.colour}, risk ${r.risk} of 100"
      title="${esc(t.symbol || "token")} — RISK ${r.risk}/100 ${r.colour}"></button>`;
  }).join("");
  box.querySelectorAll(".blip").forEach((b) =>
    b.addEventListener("click", () => selectFunnelToken(b.dataset.blip, true)));
  renderFunnelSelectedCard();
}
function renderFunnel() {
  const box = $("funnelBody");
  if (!box) return;
  if (state) funnelIconsReady = true;
  if (stagedStatus === "error" && !staged) {
    box.innerHTML = `<div class="empty-state"><p><strong>The 15-minute funnel could not be loaded.</strong></p>
      <p>${esc(stagedError)} Nothing is faked while the data is unavailable.</p>
      <button type="button" class="btn btn-ghost detail-btn" id="funnelRetryBtn">Try again</button></div>`;
    $("funnelRetryBtn").addEventListener("click", () => loadStaged(true));
    return;
  }
  if (!staged) return; // skeleton stays until the first answer lands
  renderScale();
  const run = staged.latestRun || null;
  const summary = (run && run.summary) || {};
  const checked = summary.checkedByStage || {};
  const counts = FUNNEL_STAGES.map((s) => isNum(checked[s.id]) ? Number(checked[s.id]) : null);
  const widest = Math.max(0, ...counts.filter((n) => n !== null),
    isNum(summary.entered) ? Number(summary.entered) : 0);
  const stages = FUNNEL_STAGES.map((s, i) => {
    const rule = funnelRule(s.id), n = counts[i];
    return `<li class="funnel-stage">
      <p class="mono funnel-window">${esc(rule.window)}</p>
      <p class="funnel-stage-count mono">${n === null ? "—" : n.toLocaleString("en-US")}</p>
      <p class="funnel-stage-checked">${n === null ? "not checked yet" : "checked here"}</p>
      <div class="funnel-stage-bar" aria-hidden="true"><i style="width:${n && widest ? Math.max(3, n / widest * 100) : 0}%"></i></div>
      <h3>${esc(rule.label || s.id)}</h3>
      <p class="funnel-stage-desc">${esc(rule.description || "Rule description not reported.")}</p>
    </li>`;
  }).join("");
  const card = (label, v, note) => `<div class="proof-card">
    <p class="proof-value mono">${isNum(v) ? Number(v).toLocaleString("en-US") : "—"}</p>
    <p class="proof-label">${label}</p><p class="proof-note">${note}</p></div>`;
  const a = staged.aggregate || {};
  const aggregateHtml = isNum(a.pools) ? `
    <div class="guard-box"><h3>All recorded funnel runs — aggregate evidence</h3>
    <p class="detail-note">Recomputed from the append-only checks and re-grades, not hand-typed.
    An early pass with unknown evidence stays yellow in meaning: never SAFE, never full green, never a promise of profit.</p>
    <div class="proof-grid funnel-summary">
      ${card("Finished runs", a.runsFinished, "recorded 15-minute runs")}
      ${card("Pools / checks", a.pools, (isNum(a.checks) ? Number(a.checks).toLocaleString("en-US") : "—") + " timed checks")}
      ${card("Early candidates", a.earlyCandidates, "unique run + pool, risky")}
      ${card("Passed early", a.passedEarly, (isNum(a.passedWithUnknowns) ? a.passedWithUnknowns : "—") + " still had unknown evidence")}
      ${card("Re-grades", a.regrades, (a.regrades60m ?? "—") + " at 60 minutes · " + (a.regrades24h ?? "—") + " at 24 hours")}
      ${card("Early passes healthy + active at 24h", a.passed24HealthyActive, "of " + (a.passed24Graded ?? "—") + " already re-graded; healthy also needs buys and sells in the last hour")}
    </div></div>` : "";
  const runHtml = run ? `
    <p class="detail-line">Latest run <span class="mono">${esc(run.id || "id unknown")}</span>
      · status <strong>${esc(run.status || "unknown")}</strong>
      · started ${run.startedAt ? tsUtc(run.startedAt) : "at an unknown time"}
      · ${run.finishedAt ? "finished " + tsUtc(run.finishedAt) : "not finished yet"}</p>
    <div class="proof-grid funnel-summary">
      ${card("Entered", summary.entered, "new pools taken into this run")}
      ${card("Early candidates", summary.earlyCandidates, "risky, not SAFE")}
      ${card("Passed early", summary.passed, "still standing at 15 minutes, not SAFE")}
      ${card("Eliminated", summary.eliminated, "fell out, reason printed below")}
      ${card("Not enough evidence", summary.insufficient, "data missing, never guessed")}
      ${card("API calls", summary.apiCalls, "CoinGecko calls this run spent")}
    </div>`
    : `<div class="empty-state"><p><strong>No funnel run yet.</strong></p>
       <p>The five timed checks above are the rules as they stand. Tokens will appear here
       only after a real run has followed real pools — this page never invents a run.</p></div>`;
  const tokens = Array.isArray(staged.tokens) ? staged.tokens : [];
  const byStrength = (a, b) =>
    (isNum(b.confidence) ? Number(b.confidence) : -1) - (isNum(a.confidence) ? Number(a.confidence) : -1)
    || String(b.poolCreatedAt || "").localeCompare(String(a.poolCreatedAt || ""));
  const inState = (...names) => tokens.filter((t) => names.includes(t.state));
  const groups = [
    ["Early candidates & passed — strongest first",
      "Passed early checks first, then early candidates, each by evidence confidence. Risky, not SAFE, not a buy recommendation.",
      [...inState("PASSED_EARLY").sort(byStrength), ...inState("EARLY_CANDIDATE").sort(byStrength)]],
    ["Watching", "Still inside the 15 minutes, no call yet.", inState("WATCHING").sort(byStrength)],
    ["Not enough evidence", "The data needed for a call was missing. Missing is never a pass.",
      inState("INSUFFICIENT_EVIDENCE").sort(byStrength)],
    ["Eliminated — and why", "Every token that fell out keeps its reason printed.",
      inState("ELIMINATED").sort(byStrength)],
    ["Other recorded states", "Recorded by the engine under a state this page does not group.",
      tokens.filter((t) => !FUNNEL_STATES[t.state]).sort(byStrength)],
  ];
  const groupsHtml = tokens.length
    ? groups.filter(([, , rows]) => rows.length).map(([title, note, rows]) => `
      <div class="funnel-group"><h3>${title} <span class="mono funnel-group-count">${rows.length}</span></h3>
      <p class="detail-note">${note}</p>${rows.map(funnelTokenHtml).join("")}</div>`).join("")
    : run ? `<div class="empty-state"><p><strong>This run recorded no tokens.</strong></p>
       <p>Honest emptiness: no pool was taken through the funnel, so nothing is listed.</p></div>` : "";
  box.innerHTML = `
    ${groupsHtml}
    <ol class="funnel-stages" aria-label="Five timed checks, first minute to minute 15">${stages}</ol>
    ${runHtml}
    ${aggregateHtml}
    <p class="feed-foot mono">${stagedStatic ? "Funnel data embedded in this static snapshot" : "Funnel data from the radar server"}
      · generated ${staged.generatedAt ? tsUtc(staged.generatedAt) : "at an unrecorded time"}
      ${Array.isArray(staged.regrades) && staged.regrades.length ? ` · ${staged.regrades.length} re-grade record(s)` : ""}
      · On-chain data powered by GeckoTerminal (CoinGecko API)</p>
    ${staged.disclaimer ? `<p class="detail-note muted">${esc(staged.disclaimer)}</p>` : ""}`;
  box.querySelectorAll("[data-funnel-expand]").forEach((b) => b.addEventListener("click", () => {
    const k = b.dataset.funnelExpand;
    expandedFunnel.has(k) ? expandedFunnel.delete(k) : expandedFunnel.add(k);
    renderFunnel();
  }));
  box.querySelectorAll(".funnel-token").forEach((el) =>
    el.addEventListener("mouseenter", () => selectFunnelToken(el.dataset.funnelKey)));
  if (currentView === "funnel") renderFunnelRail();
}
async function loadStaged(force = false) {
  if (stagedStatus === "loading" || (staged && !force)) return;
  if (typeof window.__STATIC_STAGED__ !== "undefined") {
    staged = JSON.parse(JSON.stringify(window.__STATIC_STAGED__));
    stagedStatic = true; stagedStatus = "ok";
    const btn = $("funnelRefreshBtn");
    btn.disabled = true; btn.title = "Static snapshot: funnel data is embedded, not live";
    renderFunnel();
    return;
  }
  if (typeof window.__STATIC_TOKEN_DETAILS__ !== "undefined"
      || typeof window.__STATIC_STATE__ !== "undefined") {
    stagedStatus = "error";
    stagedError = "The funnel was not embedded in this static snapshot, and the radar server is not included here.";
    renderFunnel();
    return;
  }
  stagedStatus = "loading";
  try {
    const res = await fetch("/api/staged");
    if (!res.ok) throw new Error("staged HTTP " + res.status);
    const out = await res.json();
    if (!out || typeof out !== "object") throw new Error("staged answer was not an object");
    staged = out; stagedStatus = "ok"; stagedError = "";
  } catch (err) {
    stagedStatus = staged ? "ok" : "error";
    stagedError = "The radar server could not read it: " + err.message + ".";
    if (staged) toast("Funnel refresh failed — showing the last loaded run. " + err.message);
  }
  renderFunnel();
}
$("funnelRefreshBtn").addEventListener("click", () => loadStaged(true));

async function loadState(animateNew) {
  const res = await fetch("/api/state");
  if (!res.ok) throw new Error("state HTTP " + res.status);
  state = await res.json();
  if (!draft) {
    draft = JSON.parse(JSON.stringify(state.settings));
    renderSettings();
  }
  renderStatus();
  renderEvidence();
  renderFeed(animateNew);
  renderScoreboard();
  if (staged && !funnelIconsReady) renderFunnel();
}


/* Top navigation: one section at a time, hash deep links, browser back works.
   Desktop shows the section buttons; phones get a Menu dropdown pop-up. */
const VIEWS = { radar: "Radar", funnel: "15-minute funnel", overview: "Overview", gates: "My Gates", honesty: "Honesty", readfirst: "Read first" };
function showView(name, push = true) {
  if (!VIEWS[name]) name = "radar"; // Radar is the home page
  currentView = name;
  document.querySelectorAll("[data-view]").forEach((s) => {
    const on = s.dataset.view === name;
    s.hidden = !on;
    s.classList.toggle("is-active", on);
  });
  document.querySelectorAll("[data-nav]").forEach((b) => {
    const on = b.dataset.nav === name;
    b.classList.toggle("is-active", on);
    b.setAttribute("aria-selected", String(on));
  });
  $("menuCurrent").textContent = VIEWS[name];
  if (name === "funnel") { loadStaged(); if (staged) renderFunnelRail(); }
  else if (blipRows.length) renderBlips(blipRows);
  closeMenu();
  if (push && location.hash !== "#" + name) history.pushState({ view: name }, "", "#" + name);
  window.scrollTo({ top: 0, behavior: reducedMotion ? "auto" : "smooth" });
  const panel = document.querySelector(`[data-view="${name}"]`);
  if (hasGsap && !reducedMotion && panel)
    gsap.fromTo(panel, { y: 12, opacity: 0 }, { y: 0, opacity: 1, duration: 0.3, ease: "expo.out" });
}
function closeMenu() {
  $("menuList").classList.remove("is-open");
  $("menuToggle").setAttribute("aria-expanded", "false");
}
document.querySelectorAll("[data-nav]").forEach((b) =>
  b.addEventListener("click", () => showView(b.dataset.nav)));
document.querySelectorAll("[data-goto]").forEach((b) =>
  b.addEventListener("click", () => showView(b.dataset.goto)));
$("menuToggle").addEventListener("click", (e) => {
  e.stopPropagation();
  const open = $("menuList").classList.toggle("is-open");
  $("menuToggle").setAttribute("aria-expanded", String(open));
});
document.addEventListener("click", (e) => {
  if (!e.target.closest(".main-nav")) closeMenu();
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeMenu(); });
window.addEventListener("popstate", () => showView(location.hash.slice(1), false));
showView(location.hash.slice(1) || "radar", false);

/* Live consequence of the draft gates, shown on the My Gates page itself. */
function renderGatePreview() {
  const el = $("gatePreview");
  if (!el || !state || !draft) return;
  const counts = { SAFE: 0, CAUTION: 0, AVOID: 0 };
  let gateFails = 0, gateUnknowns = 0;
  state.feed.forEach((e) => { counts[previewVerdict(e, draft)]++;
    const checks = previewChecks(e, draft).filter((c) => c.enabled);
    gateFails += checks.filter((c) => c.result === "fail").length;
    gateUnknowns += checks.filter((c) => c.result === "unknown").length; });
  const locked = draft.gates.minLockedLiquidityPct || { enabled: true, threshold: 80 };
  const lockedKnown = state.feed.filter((e) => isNum(e.metrics.lockedLiquidityPct)).length;
  el.textContent = `Preview — today's rules re-applied to the verdict-time data of the ${state.feed.length} feed tokens (older ledger verdicts are never rewritten, so a preview can differ from the stamp): ` +
    `${counts.SAFE} SAFE · ${counts.CAUTION} CAUTION · ${counts.AVOID} AVOID, ${gateFails} gate failures and ` +
    `${gateUnknowns} unknown checks in total, with the gates below. ` +
    `Locked-liquidity line: ${locked.enabled ? "at least " + locked.threshold + "%" : "off"} ` +
    `(reported for ${lockedKnown} of ${state.feed.length} feed tokens — CoinGecko updates it daily, so new pools are usually unknown). ` +
    `Move a slider and this line updates before you save.`;
}

/* Controls */
/* Phone only (CSS shows the groups outright on wider screens): the filter
   panel folds behind one labelled button so the table comes first. */
$("filterToggle").addEventListener("click", () => {
  const open = $("filterGroups").classList.toggle("is-open");
  document.querySelector(".filter-panel").classList.toggle("is-open", open);
  $("filterToggle").setAttribute("aria-expanded", String(open));
});
document.querySelectorAll(".tab").forEach((tab) => tab.addEventListener("click", () => {
  document.querySelectorAll(".tab").forEach((t) => {
    t.classList.remove("is-active"); t.setAttribute("aria-selected", "false"); });
  tab.classList.add("is-active"); tab.setAttribute("aria-selected", "true");
  feedFilter = tab.dataset.filter;
  renderFeed(false);
}));
$("saveSettingsBtn").addEventListener("click", async () => {
  const btn = $("saveSettingsBtn");
  btn.disabled = true;
  try {
    const res = await fetch("/api/settings", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify(draft),
    });
    const out = await res.json();
    if (!res.ok || !out.ok) throw new Error(out.error || "save failed");
    draft = out.settings;
    if (state) state.settings = out.settings;
    renderSettings();
    renderFeed(false);
    $("saveStatus").textContent =
      "Saved to data/settings.json — the radar reads it before every sweep. Next sweep " + until(out.nextSweepAt) + ".";
    toast("Your gates are saved. The radar will judge the next sweep by them.");
    await loadState(false);
  } catch (err) {
    toast("Save failed: " + err.message);
  } finally { btn.disabled = false; }
});
$("resetPresetBtn").addEventListener("click", () => {
  draft = JSON.parse(JSON.stringify(PRESET));
  renderSettings();
  renderFeed(false);
  $("saveStatus").textContent = "Preset loaded as a draft — press “Save my gates” to apply it.";
});
$("sweepBtn").addEventListener("click", async () => {
  const btn = $("sweepBtn");
  btn.disabled = true;
  btn.querySelector("span").textContent = "Sweeping…";
  try {
    const res = await fetch("/api/sweep", { method: "POST" });
    const out = await res.json();
    if (!res.ok || !out.ok) throw new Error(out.error || "sweep failed");
    toast(`Sweep done: scanned ${out.scanned} fresh pools, judged ${out.judged} new, ` +
      `skipped ${out.skippedDuplicates} already-judged. Report delivered via ${out.delivered}.`);
    await loadState(true);
  } catch (err) {
    toast("Sweep failed: " + err.message);
  } finally {
    btn.disabled = false;
    btn.querySelector("span").textContent = "Sweep now";
  }
});
$("refreshScoreBtn").addEventListener("click", async () => {
  const btn = $("refreshScoreBtn");
  btn.disabled = true;
  btn.querySelector("span").textContent = "Re-grading…";
  try {
    const res = await fetch("/api/scoreboard/refresh", { method: "POST" });
    const out = await res.json();
    if (!res.ok || !out.ok) throw new Error(out.error || "re-grade failed");
    if (state) state.scoreboard = out.scoreboard;
    scoreCounted = false;
    renderScoreboard();
    toast(`Scoreboard re-graded: ${out.scoreboard.correct} correct, ` +
      `${out.scoreboard.wrong} wrong, ${out.scoreboard.unresolved} unresolved.`);
  } catch (err) {
    toast("Re-grade failed: " + err.message);
  } finally {
    btn.disabled = false;
    btn.querySelector("span").textContent = "Re-grade now";
  }
});
$("guardBtn").addEventListener("click", async () => {
  const btn = $("guardBtn"); btn.disabled = true;
  btn.querySelector("span").textContent = "Checking judged tokens…";
  try {
    const res = await fetch("/api/guard", { method: "POST" });
    const out = await res.json();
    if (!res.ok || !out.ok) throw new Error(out.error || "guard failed");
    toast(out.note + (out.delivered ? " Delivered via " + out.delivered + "." : ""));
    await loadState(false);
  } catch (err) { toast("Guard failed: " + err.message); }
  finally { btn.disabled = false; btn.querySelector("span").textContent = "Check guard now"; }
});
/* Trenching view controls: presets fill the fields, every field stays
   editable, empty means off. Nothing here writes to the server. */
const TRENCH_FIELDS = { ageMax: "tfAgeMax", fdvMin: "tfFdvMin", fdvMax: "tfFdvMax",
  volMin: "tfVolMin", liqMin: "tfLiqMin", devMax: "tfDevMax" };
function syncTrenchFields() {
  for (const [k, id] of Object.entries(TRENCH_FIELDS)) $(id).value = trench[k] === null ? "" : trench[k];
  $("tfTwoSided").checked = trench.twoSided;
  $("tfHideUnknown").checked = trench.hideUnknown;
}
document.querySelectorAll("[data-trench-preset]").forEach((b) => b.addEventListener("click", () => {
  Object.assign(trench, TRENCH_PRESETS[b.dataset.trenchPreset], { preset: b.dataset.trenchPreset });
  syncTrenchFields(); renderFeed(false);
}));
for (const [k, id] of Object.entries(TRENCH_FIELDS)) $(id).addEventListener("input", () => {
  trench[k] = $(id).value === "" || !Number.isFinite(Number($(id).value)) ? null : Number($(id).value);
  trench.preset = "custom"; renderFeed(false);
});
$("tfTwoSided").addEventListener("change", () => {
  trench.twoSided = $("tfTwoSided").checked; trench.preset = "custom"; renderFeed(false); });
$("tfHideUnknown").addEventListener("change", () => {
  trench.hideUnknown = $("tfHideUnknown").checked; renderFeed(false); });
$("trenchToggle").addEventListener("click", () => {
  const f = $("trenchFields"); f.hidden = !f.hidden;
  $("trenchToggle").setAttribute("aria-expanded", String(!f.hidden));
  $("trenchToggle").textContent = f.hidden ? "Adjust ▾" : "Adjust ▴";
});
$("secondLookBtn").addEventListener("click", async () => {
  const btn = $("secondLookBtn"); btn.disabled = true;
  try {
    const res = await fetch("/api/second-look", { method: "POST" });
    const out = await res.json();
    if (!res.ok || !out.ok) throw new Error(out.error || "second look failed");
    toast(out.checked ? `Second look: ${out.checked} mature pool(s) checked, original verdicts unchanged.`
      : `Nothing new to check: ${out.alreadyChecked} already checked, ${out.tooYoung} younger than 15 minutes.`);
    await loadState(false);
  } catch (err) { toast("Second look failed: " + err.message); }
  finally { btn.disabled = false; }
});
$("telegramBtn").addEventListener("click", () =>
  toast("Opening @honest_tail_radar_bot — competition deployment uses one shared gate set and two owner chats."));

/* Ambient motion + ticking clocks */
let sweepTween = null, dotTween = null;
if (hasGsap && !reducedMotion) {
  sweepTween = gsap.to("#radarSweep", { rotation: 360, duration: 6, ease: "none", repeat: -1 });
  dotTween = gsap.to("#statusDot", { opacity: 0.45, duration: 1, ease: "sine.inOut", yoyo: true, repeat: -1 });
  // No second panel entrance here: showView() already animates the active
  // panel, and two overlapping tweens left Overview stuck below full opacity.
}
document.addEventListener("visibilitychange", () => {
  const hidden = document.hidden;
  if (sweepTween) hidden ? sweepTween.pause() : sweepTween.resume();
  if (dotTween) hidden ? dotTween.pause() : dotTween.resume();
});
setInterval(() => {
  if (!state || document.hidden) return;
  renderStatus();
  document.querySelectorAll("[data-age]").forEach((el) => {
    el.textContent = ageShort(el.dataset.age);
  });
}, 1000);
setInterval(() => {
  if (document.hidden) return;
  loadState(true).catch(() => {});
  // A funnel run moves minute by minute; keep the open lane current.
  if (staged && !stagedStatic && !document.querySelector('[data-view="funnel"]').hidden)
    loadStaged(true);
}, 20000);

loadStaged();
loadState(true).catch((err) => {
  $("liveStatusText").textContent = "Could not reach the radar server: " + err.message;
  $("feedList").innerHTML = `<div class="empty-state">
    <p><strong>The dashboard could not load live data.</strong></p>
    <p>Start the server with <span class="mono">npm run serve:watch</span> and reload.
    Nothing on this page is faked while data is unavailable.</p></div>`;
});

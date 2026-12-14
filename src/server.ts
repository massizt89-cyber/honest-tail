// Website server (the face of the radar): serves the static dashboard in
// web/ plus a small JSON API over the same data/ files the engine uses.
// The CoinGecko key stays server-side; the browser only ever sees verdicts,
// settings and the scoreboard. Checklist saves write data/settings.json —
// the exact file the radar reads before every sweep.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import type { CoinGecko } from "./coingecko.js";
import { buildEvidence } from "./evidence.js";
import { runGuard } from "./guard.js";
import { backfillIcons, ICON_FILE, iconDir, readIconCache } from "./icons.js";
import { readLedger } from "./ledger.js";
import { sweep } from "./radar.js";
import { buildScoreboard, readScoreboard } from "./scoreboard.js";
import { ACTIVITY_RULE } from "./gates.js";
import { GATE_META, intervalMs, loadSettings, saveSettings } from "./settings.js";
import { BASE58, cachedTokenDetail, tokenDetail } from "./token-detail.js";
import { runSecondLooks, secondLookByPool } from "./second-look.js";
import { buildStaged } from "./staged.js";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
};

interface RadarState {
  lastSweepAt: string | null;
  nextSweepAt: string | null;
  sweeping: boolean;
  lastSweepSummary: string | null;
}

export function serve(root: string, cg: CoinGecko, port: number, watchMode: boolean) {
  // Public-demo fence (audit 12 Dec 2026): without it, any visitor could
  // change the owner's gates or burn API credits with the POST endpoints.
  // Read-only serves recorded evidence only and needs no API key.
  const readOnly = process.env.DEMO_READ_ONLY === "1";
  if (readOnly) watchMode = false;
  const state: RadarState = {
    lastSweepAt: null, nextSweepAt: null, sweeping: false, lastSweepSummary: null,
  };
  const ledger0 = readLedger(root);
  if (ledger0.length) state.lastSweepAt = ledger0[ledger0.length - 1].ts;

  // Feed: most recent verdicts first, one row per pool (latest wins).
  const feedOf = (ledger: ReturnType<typeof readLedger>) => {
    const seen = new Set<string>();
    const feed = [];
    for (let i = ledger.length - 1; i >= 0 && feed.length < 40; i--) {
      if (seen.has(ledger[i].poolAddress)) continue;
      seen.add(ledger[i].poolAddress);
      feed.push(ledger[i]);
    }
    return feed;
  };
  // Older verdicts predate the icon cache: fill display icons in the
  // background at startup. The ledger itself is never rewritten, and a
  // slow or failed backfill only means neutral placeholders meanwhile.
  if (!readOnly && cg.hasKey) void backfillIcons(root, cg, feedOf(ledger0).map((e) => e.tokenAddress))
    .then((r) => { if (r.fetched || r.failed)
      console.log(`[icons] feed icons: ${r.withIcon} real, ${r.noIcon} none reported, ${r.uncached} pending`); })
    .catch(() => { /* placeholders until the next start or sweep */ });

  const scheduleNext = () => {
    const wait = intervalMs(loadSettings(root));
    // No invented countdown: a next sweep exists only in watch mode.
    state.nextSweepAt = watchMode ? new Date(Date.now() + wait).toISOString() : null;
    return wait;
  };

  const runSweep = async () => {
    if (state.sweeping) return null;
    state.sweeping = true;
    try {
      const r = await sweep(root, cg, loadSettings(root));
      state.lastSweepAt = r.sweptAt;
      state.lastSweepSummary =
        `scanned ${r.scanned} pools, judged ${r.judged} new, ` +
        `skipped ${r.skippedDuplicates} already-judged pools, delivered via ${r.delivered.startsWith("telegram") ? "telegram" : "outbox"}`;
      return r;
    } finally {
      state.sweeping = false;
      scheduleNext();
    }
  };

  if (watchMode) {
    // Autonomous radar: sweep on the user's configured frequency, forever,
    // re-reading settings each cycle so checklist changes apply live.
    const loop = async () => {
      try {
        await runSweep();
        const g = await runGuard(root, cg, loadSettings(root));
        console.log(`[guard] ${g.poolsChecked} pools re-checked, ${g.newAlerts.length} new alert(s)`);
        const sl = await runSecondLooks(root, cg, loadSettings(root));
        if (sl.checked) console.log(`[second-look] ${sl.checked} pool(s) checked at least 15 minutes after their verdict`);
      } catch (err) { console.error(`sweep/guard failed: ${(err as Error).message}`); }
      setTimeout(loop, intervalMs(loadSettings(root)));
    };
    scheduleNext();
    void loop();
  } else {
    scheduleNext();
  }

  const json = (res: ServerResponse, code: number, body: unknown) => {
    res.writeHead(code, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(body));
  };
  const readBody = (req: IncomingMessage) => new Promise<string>((resolve, reject) => {
    let data = "";
    req.on("data", (c) => { data += c; if (data.length > 65_536) reject(new Error("body too large")); });
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      const path = url.pathname;

      if (path === "/api/state" && req.method === "GET") {
        const ledger = readLedger(root);
        const settings = loadSettings(root);
        // Real token icons ride along as display metadata from
        // data/token-icons.json; ledger entries stay exactly as issued.
        const icons = readIconCache(root);
        const looks = secondLookByPool(root);
        const feed = feedOf(ledger).map((e) => ({
          // Local copy only: the browser never calls an image CDN.
          ...e, tokenIconUrl: icons[e.tokenAddress]?.file
            ? `/token-icons/${icons[e.tokenAddress].file}` : null,
          // Mature second look rides along as its own record; the ledger
          // verdict above it is exactly as issued.
          secondLook: looks.get(e.poolAddress) ?? null,
        }));
        return json(res, 200, {
          settings,
          gateMeta: GATE_META,
          activityRule: ACTIVITY_RULE,
          feed,
          verdictCount: ledger.length,
          scoreboard: readScoreboard(root),
          evidence: buildEvidence(root),
          status: {
            lastSweepAt: state.lastSweepAt,
            nextSweepAt: state.nextSweepAt,
            sweeping: state.sweeping,
            watchMode, readOnly,
            lastSweepSummary: state.lastSweepSummary,
            telegramConfigured: Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID),
          },
          attribution: "On-chain data powered by GeckoTerminal (CoinGecko API)",
        });
      }
      if (path === "/api/staged" && req.method === "GET") {
        // The 15-minute staged screen, recomputed from its append-only
        // records. Read-only in every mode: a run is a CLI decision, never
        // something a demo visitor can start or spend credits on.
        return json(res, 200, buildStaged(root, loadSettings(root)));
      }
      if (readOnly && req.method === "POST")
        return json(res, 403, { ok: false, error: "read-only demo: recorded evidence only, no server changes or API calls" });
      if (path === "/api/settings" && req.method === "POST") {
        const saved = saveSettings(root, JSON.parse(await readBody(req)));
        scheduleNext();
        return json(res, 200, { ok: true, settings: saved, nextSweepAt: state.nextSweepAt });
      }
      if (path === "/api/sweep" && req.method === "POST") {
        const r = await runSweep();
        if (!r) return json(res, 409, { ok: false, error: "sweep already running" });
        return json(res, 200, {
          ok: true, sweptAt: r.sweptAt, scanned: r.scanned, judged: r.judged,
          skippedDuplicates: r.skippedDuplicates,
          delivered: r.delivered.startsWith("telegram") ? "telegram" : "outbox",
        });
      }
      if (path === "/api/scoreboard/refresh" && req.method === "POST") {
        const board = await buildScoreboard(root, cg);
        return json(res, 200, { ok: true, scoreboard: board });
      }
      if (path === "/api/guard" && req.method === "POST") {
        const g = await runGuard(root, cg, loadSettings(root));
        return json(res, 200, { ok: true, checkedAt: g.checkedAt, poolsChecked: g.poolsChecked,
          newAlerts: g.newAlerts.length, totalAlerts: g.totalAlerts, note: g.note,
          delivered: g.delivered === null ? null : g.delivered.startsWith("telegram") ? "telegram" : "outbox" });
      }
      if (path === "/api/second-look" && req.method === "POST") {
        const r = await runSecondLooks(root, cg, loadSettings(root));
        return json(res, 200, { ok: true, checkedAt: r.checkedAt, checked: r.checked,
          alreadyChecked: r.alreadyChecked, tooYoung: r.tooYoung,
          poolsTotal: r.poolsTotal, apiCalls: r.apiCalls });
      }
      if (path === "/api/token-detail" && req.method === "GET") {
        // Live evidence for ONE judged token, fetched when its detail row
        // is opened and cached 5 minutes. The pool must already be in the
        // verdict ledger — this endpoint is not an open CoinGecko proxy,
        // and the key never leaves the server.
        const pool = url.searchParams.get("pool") ?? "";
        const ledger = readLedger(root);
        const entry = BASE58.test(pool)
          ? [...ledger].reverse().find((e) => e.poolAddress === pool) : undefined;
        if (!entry) return json(res, 404, { ok: false,
          error: "pool is not in the verdict ledger" });
        if (readOnly) {
          const cached = cachedTokenDetail(root, entry);
          return cached ? json(res, 200, { ok: true, detail: cached, recorded: true })
            : json(res, 404, { ok: false, error: "no recorded detail for this token in the read-only demo" });
        }
        return json(res, 200, { ok: true, detail: await tokenDetail(root, cg, entry) });
      }
      if (path.startsWith("/api/")) return json(res, 404, { ok: false, error: "unknown endpoint" });

      // Downloaded real token icons (strict file names, raster only).
      if (path.startsWith("/token-icons/")) {
        const name = path.slice("/token-icons/".length);
        const file = join(iconDir(root), name);
        if (!ICON_FILE.test(name) || !existsSync(file)) {
          res.writeHead(404, { "content-type": "text/plain" });
          return res.end("not found");
        }
        res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream",
          "cache-control": "public, max-age=604800", "x-content-type-options": "nosniff" });
        return res.end(readFileSync(file));
      }

      // Static dashboard files from web/ (path-traversal safe).
      const rel = path === "/" ? "index.html" : normalize(path).replace(/^(\.\.[/\\])+/, "");
      const file = join(root, "web", rel);
      if (!file.startsWith(join(root, "web")) || !existsSync(file) || !statSync(file).isFile()) {
        res.writeHead(404, { "content-type": "text/plain" });
        return res.end("not found");
      }
      res.writeHead(200, {
        "content-type": MIME[extname(file)] ?? "application/octet-stream",
        "cache-control": extname(file) === ".woff2" ? "public, max-age=604800" : "no-cache",
      });
      res.end(readFileSync(file));
    } catch (err) {
      json(res, 500, { ok: false, error: (err as Error).message });
    }
  });

  server.listen(port, () => {
    console.log(`Honest Tail dashboard: http://localhost:${port}/`);
    console.log(readOnly ? "READ-ONLY DEMO — recorded evidence only, POST endpoints refused, no API calls"
      : watchMode
      ? `radar watch ON — sweeping every ${Math.round(intervalMs(loadSettings(root)) / 1000)}s per data/settings.json`
      : "radar watch OFF — start with `npm run serve:watch` for autonomous sweeps");
    console.log("On-chain data powered by GeckoTerminal (CoinGecko API)");
  });
  return server;
}

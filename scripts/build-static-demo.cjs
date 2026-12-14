// Static one-file demo from the real read-only server state.
// Usage: node scripts/build-static-demo.cjs http://localhost:PORT docs/index.html
// Server MUST be DEMO_READ_ONLY=1. Optional env HONEST_TAIL_CHANNEL_URL=https://t.me/<real-channel>
// only after that public channel really exists; without it the page honestly says no channel yet.
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const BASE = process.argv[2], OUT = process.argv[3];
const REPO = path.join(__dirname, "..");
const b64 = (p, mime) => `data:${mime};base64,` + fs.readFileSync(p).toString("base64");
const safe = (o) => JSON.stringify(o).replace(/</g, "\\u003c");
(async () => {
  const state = await (await fetch(BASE + "/api/state")).json();
  // Persis payload GET /api/staged, ditanam sebagai window.__STATIC_STAGED__
  // (UI membacanya dulu); snapshot.ts menulis payload yang sama ke
  // data/snapshot/static-staged.js dari fungsi buildStaged yang sama.
  const staged = await (await fetch(BASE + "/api/staged")).json();
  if (!state.status.readOnly) throw new Error("server must be DEMO_READ_ONLY=1");
  let icons = 0;
  for (const e of state.feed) {
    if (!e.tokenIconUrl) continue;
    const f = path.join(REPO, "data/token-icons", path.basename(e.tokenIconUrl));
    const ext = path.extname(f).slice(1).replace("jpg", "jpeg");
    e.tokenIconUrl = b64(f, "image/" + ext); icons++;
  }
  const details = {};
  for (const e of state.feed) {
    const f = path.join(REPO, "data/token-detail", e.poolAddress + ".json");
    if (fs.existsSync(f)) details[e.poolAddress] = JSON.parse(fs.readFileSync(f, "utf8"));
  }
  let css = fs.readFileSync(path.join(REPO, "web/styles.css"), "utf8");
  for (const f of ["spacegrotesk-var", "inter-var", "jetbrainsmono-var"])
    css = css.replace(`/fonts/${f}.woff2`, b64(path.join(REPO, `web/fonts/${f}.woff2`), "font/woff2"));
  css += "\n.static-banner{background:#78350f;color:#fef3c7;padding:10px 18px;font-size:13.5px;text-align:center;line-height:1.5}";
  let html = fs.readFileSync(path.join(REPO, "web/index.html"), "utf8");
  html = html.replace('<link rel="stylesheet" href="/styles.css">', "<style>" + css + "</style>");
  html = html.replace(/\/icons\/([a-z0-9-]+)\.svg/g, (m, n) =>
    b64(path.join(REPO, `web/icons/${n}.svg`), "image/svg+xml"));
  html = html.split("/honest-tail-radar-logo.png").join(b64(path.join(REPO, "web/honest-tail-radar-logo.png"), "image/png"));
  const sl = state.evidence.secondLook;
  const a = staged.aggregate || {};
  const madeAt = new Date();
  const madeWib = madeAt.toLocaleString("en-GB", { timeZone: "Asia/Jakarta", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
  const madeUtc = madeAt.toISOString().slice(0, 16).replace("T", " ");
  const banner = `<div class="static-banner">Static recorded demo — real data embedded in this copy made ${madeWib} WIB (${madeUtc} UTC); ` +
    `(last sweep ${state.status.lastSweepAt}, ${state.verdictCount} verdicts, ${sl.checked} mature second looks, ` +
    `${a.pools} funnel pools / ${a.checks} checks / ${a.regrades} re-grades through run ${a.runsFinished}). ` +
    `Server buttons are disabled because the radar server is not in this file; view filters, gate preview, ` +
    `token detail, funnel and honesty scoreboard still work. @honest_tail_radar_bot is live for one shared ` +
    `gate set and two owner chats. Public channel: https://t.me/honest_tail_radar. ` +
    `On-chain data powered by GeckoTerminal (CoinGecko API).</div>`;
  html = html.replace("<body>", "<body>\n" + banner);
  for (const id of ["sweepBtn", "guardBtn", "saveSettingsBtn", "refreshScoreBtn", "secondLookBtn"])
    html = html.replace(new RegExp(`(id="${id}" type="button")`),
      `$1 disabled title="Nonaktif di salinan statis — server radar tidak ikut"`);

  const channel = process.env.HONEST_TAIL_CHANNEL_URL || "";
  if (channel && !/^https:\/\/t\.me\/[A-Za-z0-9_]+$/.test(channel)) throw new Error("HONEST_TAIL_CHANNEL_URL must be a real https://t.me/<name> link");
  const channelNote = channel
    ? `<p class="channel-note">Public Telegram channel: <a href="${channel}" target="_blank" rel="noopener">${channel}</a> · Live bot: <a href="https://t.me/honest_tail_radar_bot" target="_blank" rel="noopener">@honest_tail_radar_bot</a></p>`
    : `<p class="channel-note">Public Telegram channel: not created yet \u2014 no channel link is claimed here. Live bot: <a href="https://t.me/honest_tail_radar_bot" target="_blank" rel="noopener">@honest_tail_radar_bot</a> (one shared gate set, two owner chats; not multi-user yet).</p>`;
  if (!html.includes('id="footerStatus"')) throw new Error("footerStatus missing");
  html = html.replace(/(<p class="mono" id="footerStatus">)/, channelNote + "\n  $1");
  let app = fs.readFileSync(path.join(REPO, "web/app.js"), "utf8");
  const oldLoad = `  const res = await fetch("/api/state");
  if (!res.ok) throw new Error("state HTTP " + res.status);
  state = await res.json();`;
  if (!app.includes(oldLoad)) throw new Error("loadState shape changed");
  app = app.replace(oldLoad,
    `  state = JSON.parse(JSON.stringify(window.__STATIC_STATE__)); // salinan statis: data tertanam`);
  const gsap = fs.readFileSync(path.join(REPO, "web/vendor/gsap.min.js"), "utf8");
  html = html.replace('<script src="/vendor/gsap.min.js"></script>', "<script>" + gsap + "</script>");
  html = html.replace('<script src="/app.js"></script>',
    `<script>window.__STATIC_STATE__=${safe(state)};</script>\n` +
    `<script>window.__STATIC_TOKEN_DETAILS__=${safe(details)};</script>\n` +
    `<script>window.__STATIC_STAGED__=${safe(staged)};</script>\n<script>${app}</script>`);
  if (/src="\/(app|vendor|icons)|href="\/styles/.test(html)) throw new Error("local ref left");
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, html);
  console.log(JSON.stringify({ out: OUT, bytes: Buffer.byteLength(html),
    md5: crypto.createHash("md5").update(html).digest("hex"),
    feed: state.feed.length, verdicts: state.verdictCount, icons,
    details: Object.keys(details).length, secondLooks: sl.checked,
    feedSecondLooks: state.feed.filter((e) => e.secondLook).length,
    stagedRun: staged.latestRun && staged.latestRun.id, stagedTokens: staged.tokens.length, aggregate: staged.aggregate }, null, 2));
})().catch((e) => { console.error(e); process.exit(1); });

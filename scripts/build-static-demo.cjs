// Static one-file demo from the real read-only server state.
// Usage: node scripts/build-static-demo.cjs http://localhost:PORT docs/index.html
// Server MUST be DEMO_READ_ONLY=1. Optional env HONEST_TAIL_CHANNEL_URL=https://t.me/<real-channel>
// only after that public channel really exists; without it the page honestly says no channel yet.
//
// Layout-only rebuild of an already frozen copy (data stays byte-identical,
// later runner rounds never leak in):
//   node scripts/build-static-demo.cjs --reuse docs/index.html docs/index.html
// The three embedded data scripts, the freeze time and the channel note are
// carried over verbatim; only the page shell (HTML/CSS/app) is rebuilt.
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const REPO = path.join(__dirname, "..");
const b64 = (p, mime) => `data:${mime};base64,` + fs.readFileSync(p).toString("base64");
const safe = (o) => JSON.stringify(o).replace(/</g, "\\u003c");
const num = (n) => Number(n).toLocaleString("en-US");
(async () => {
  const reuse = process.argv[2] === "--reuse";
  const OUT = reuse ? process.argv[4] : process.argv[3];
  let state, staged, dataScripts, madeWib, madeUtc, channelNote = null, icons = 0, detailCount = 0;
  if (reuse) {
    const old = fs.readFileSync(process.argv[3], "utf8");
    const grab = (name) => {
      const m = old.match(new RegExp(`<script>window\\.${name}=.*?;</script>`, "s"));
      if (!m) throw new Error(name + " missing in the frozen copy");
      return m[0];
    };
    const stateScript = grab("__STATIC_STATE__"), stagedScript = grab("__STATIC_STAGED__");
    dataScripts = [stateScript, grab("__STATIC_TOKEN_DETAILS__"), stagedScript].join("\n");
    const parse = (s, name) => JSON.parse(s.slice(`<script>window.${name}=`.length, -";</script>".length));
    state = parse(stateScript, "__STATIC_STATE__");
    staged = parse(stagedScript, "__STATIC_STAGED__");
    const made = old.match(/data-made-wib="([^"]+)" data-made-utc="([^"]+)"/) ||
      old.match(/made (.+?) WIB \((\d{4}-\d{2}-\d{2} \d{2}:\d{2}) UTC\)/);
    if (!made) throw new Error("freeze time missing in the frozen copy");
    [, madeWib, madeUtc] = made;
    const note = old.match(/<p class="channel-note">.*?<\/p>/s);
    if (note) channelNote = note[0];
  } else {
    const BASE = process.argv[2];
    state = await (await fetch(BASE + "/api/state")).json();
    // Persis payload GET /api/staged, ditanam sebagai window.__STATIC_STAGED__
    // (UI membacanya dulu); snapshot.ts menulis payload yang sama ke
    // data/snapshot/static-staged.js dari fungsi buildStaged yang sama.
    staged = await (await fetch(BASE + "/api/staged")).json();
    if (!state.status.readOnly) throw new Error("server must be DEMO_READ_ONLY=1");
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
    detailCount = Object.keys(details).length;
    dataScripts = `<script>window.__STATIC_STATE__=${safe(state)};</script>\n` +
      `<script>window.__STATIC_TOKEN_DETAILS__=${safe(details)};</script>\n` +
      `<script>window.__STATIC_STAGED__=${safe(staged)};</script>`;
    const madeAt = new Date();
    madeWib = madeAt.toLocaleString("en-GB", { timeZone: "Asia/Jakarta", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
    madeUtc = madeAt.toISOString().slice(0, 16).replace("T", " ");
  }
  let css = fs.readFileSync(path.join(REPO, "web/styles.css"), "utf8");
  for (const f of ["spacegrotesk-var", "inter-var", "jetbrainsmono-var"])
    css = css.replace(`/fonts/${f}.woff2`, b64(path.join(REPO, `web/fonts/${f}.woff2`), "font/woff2"));
  let html = fs.readFileSync(path.join(REPO, "web/index.html"), "utf8");
  html = html.replace('<link rel="stylesheet" href="/styles.css">', "<style>" + css + "</style>");
  html = html.replace(/\/icons\/([a-z0-9-]+)\.svg/g, (m, n) =>
    b64(path.join(REPO, `web/icons/${n}.svg`), "image/svg+xml"));
  html = html.split("/honest-tail-radar-logo.png").join(b64(path.join(REPO, "web/honest-tail-radar-logo.png"), "image/png"));
  const sl = state.evidence.secondLook;
  const a = staged.aggregate || {};
  // One slim honest line, never a wall of text over the radar (owner order
  // 14 Dec 2026); the full freeze record lives in Read first.
  const strip = `<div class="recorded-strip" data-made-wib="${madeWib}" data-made-utc="${madeUtc}">` +
    `<span class="rec-dot" aria-hidden="true"></span><strong>Recorded demo</strong>` +
    `<span>${madeWib} WIB · Run ${a.runsFinished}</span>` +
    `<span class="rec-live">Bot &amp; channel live</span>` +
    `<button type="button" class="rec-read" data-goto="readfirst">Read first</button></div>`;
  html = html.replace("<body>", "<body>\n" + strip);
  const detailsHtml =
    `<p>This website is a <strong>recorded copy</strong>, not the live server: real data ` +
    `embedded in this copy made ${madeWib} WIB (${madeUtc} UTC) — last sweep ` +
    `${state.status.lastSweepAt}, ${num(state.verdictCount)} verdicts, ${num(sl.checked)} mature ` +
    `second looks, ${num(a.pools)} funnel pools / ${num(a.checks)} checks / ${num(a.regrades)} ` +
    `re-grades through run ${a.runsFinished}. Later rounds do not change these frozen numbers.</p>\n        ` +
    `<p>Server buttons are disabled because the radar server is not in this file; view filters, ` +
    `gate preview, token detail, the funnel and the honesty scoreboard still work. ` +
    `@honest_tail_radar_bot is live for one shared gate set and two owner chats. ` +
    `Public channel: <a href="https://t.me/honest_tail_radar" target="_blank" rel="noopener">https://t.me/honest_tail_radar</a>. ` +
    `On-chain data powered by GeckoTerminal (CoinGecko API).</p>`;
  if (!/<!--recorded-details-->.*?<!--\/recorded-details-->/s.test(html))
    throw new Error("recorded-details marker missing in web/index.html");
  html = html.replace(/<!--recorded-details-->.*?<!--\/recorded-details-->/s,
    "<!--recorded-details-->\n        " + detailsHtml + "\n        <!--/recorded-details-->");
  for (const id of ["sweepBtn", "guardBtn", "saveSettingsBtn", "refreshScoreBtn", "secondLookBtn"])
    html = html.replace(new RegExp(`(id="${id}" type="button")`),
      `$1 disabled title="Disabled in the recorded copy — the radar server is not in this file"`);
  if (!channelNote) {
    const channel = process.env.HONEST_TAIL_CHANNEL_URL || "";
    if (channel && !/^https:\/\/t\.me\/[A-Za-z0-9_]+$/.test(channel)) throw new Error("HONEST_TAIL_CHANNEL_URL must be a real https://t.me/<name> link");
    channelNote = channel
      ? `<p class="channel-note">Public Telegram channel: <a href="${channel}" target="_blank" rel="noopener">${channel}</a> · Live bot: <a href="https://t.me/honest_tail_radar_bot" target="_blank" rel="noopener">@honest_tail_radar_bot</a></p>`
      : `<p class="channel-note">Public Telegram channel: not created yet \u2014 no channel link is claimed here. Live bot: <a href="https://t.me/honest_tail_radar_bot" target="_blank" rel="noopener">@honest_tail_radar_bot</a> (one shared gate set, two owner chats; not multi-user yet).</p>`;
  }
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
  html = html.replace('<script src="/app.js"></script>', dataScripts + `\n<script>${app}</script>`);
  if (/src="\/(app|vendor|icons)|href="\/styles/.test(html)) throw new Error("local ref left");
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, html);
  console.log(JSON.stringify({ out: OUT, reuse, bytes: Buffer.byteLength(html),
    md5: crypto.createHash("md5").update(html).digest("hex"),
    dataMd5: crypto.createHash("md5").update(dataScripts).digest("hex"),
    madeWib, madeUtc, feed: state.feed.length, verdicts: state.verdictCount, icons,
    details: detailCount, secondLooks: sl.checked,
    feedSecondLooks: state.feed.filter((e) => e.secondLook).length,
    stagedRun: staged.latestRun && staged.latestRun.id, stagedTokens: staged.tokens.length, aggregate: staged.aggregate }, null, 2));
})().catch((e) => { console.error(e); process.exit(1); });

// Token icon display cache (owner order 11 Dec 2026: thousands of small
// tokens share near-identical names and pictures, so every Radar row shows
// the token's real icon next to its name, plus a short unique address).
//
// This is DISPLAY metadata only, kept in data/token-icons.json, keyed by
// token address. The verdict ledger is never rewritten to add icons, and
// no verdict rule reads this file.
//
// Source field, verified live 11 Dec 2026 against CoinGecko
// /onchain/networks/solana/tokens/{address}/info: attributes.image_url
// plus attributes.image {thumb 30px, small 50px, large}. We keep "small".
// Measured on the 40 feed tokens that day: 38 real icons, 2 not reported,
// every URL https://assets.geckoterminal.com/...
//
// The server downloads each icon once into data/token-icons/ and serves
// it itself: the dashboard still makes no external requests, no visitor
// IP leaks to an image CDN, and a CDN hiccup cannot blank the table.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CoinGecko, TokenInfo } from "./coingecko.js";

export interface IconRecord {
  /** Real CoinGecko icon URL, or null when CoinGecko reports none. */
  imageUrl: string | null;
  fetchedAt: string;
  /** Local copy under data/token-icons/, once downloaded and verified. */
  file?: string | null;
}
export type IconCache = Record<string, IconRecord>;

// Image URLs come from an API response, so treat them as untrusted:
// HTTPS only, no embedded credentials, CoinGecko/GeckoTerminal asset
// hosts only, and never a URL carrying a query string (no keys, ever).
const ICON_HOSTS = new Set(["assets.geckoterminal.com", "coin-images.coingecko.com"]);

export function safeIconUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw) return null;
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== "https:" || u.username || u.password || u.search || u.hash) return null;
  if (!ICON_HOSTS.has(u.hostname)) return null;
  return u.toString();
}

/** The icon URL a token-info response actually carries, or null. */
export function iconUrlOf(info: TokenInfo | null): string | null {
  if (!info) return null;
  const a = info.attributes;
  return safeIconUrl(a.image?.small) ?? safeIconUrl(a.image?.thumb) ?? safeIconUrl(a.image_url);
}

const cacheFile = (root: string) => join(root, "data", "token-icons.json");
export const iconDir = (root: string) => join(root, "data", "token-icons");
/** "<solana address>.<raster ext>" — the only names the server will serve. */
export const ICON_FILE = /^[1-9A-HJ-NP-Za-km-z]{32,44}\.(png|jpg|webp|gif)$/;

/** Raster type from magic bytes, never from a header or a URL. SVG is
 *  refused on purpose: an icon has no business carrying script. */
function rasterExt(b: Buffer): string | null {
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b.length > 6 && b.toString("ascii", 0, 4) === "GIF8") return "gif";
  if (b.length > 12 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") return "webp";
  return null;
}

async function downloadIcon(root: string, addr: string, url: string): Promise<string | null> {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(addr)) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000),
      headers: { accept: "image/png,image/jpeg,image/webp,image/gif" } });
    // A redirect may not smuggle the download onto another host.
    if (!res.ok || !safeIconUrl(res.url)) return null;
    if (Number(res.headers.get("content-length") ?? 0) > 131_072) return null;
    const bytes = Buffer.from(await res.arrayBuffer());
    if (!bytes.length || bytes.length > 131_072) return null;
    const ext = rasterExt(bytes);
    if (!ext) return null;
    mkdirSync(iconDir(root), { recursive: true });
    const file = `${addr}.${ext}`;
    writeFileSync(join(iconDir(root), file), bytes);
    return file;
  } catch { return null; }
}

/** Download any cached icon whose local copy is missing. */
async function ensureFiles(root: string, icons: IconCache, addresses: string[]): Promise<number> {
  let got = 0;
  for (const addr of addresses) {
    const rec = icons[addr];
    if (!rec?.imageUrl) continue;
    if (rec.file && existsSync(join(iconDir(root), rec.file))) continue;
    rec.file = await downloadIcon(root, addr, rec.imageUrl);
    if (rec.file) got++;
  }
  return got;
}

export function readIconCache(root: string): IconCache {
  const p = cacheFile(root);
  if (!existsSync(p)) return {};
  try {
    const parsed = JSON.parse(readFileSync(p, "utf8")) as { icons?: IconCache };
    const out: IconCache = {};
    for (const [addr, rec] of Object.entries(parsed.icons ?? {}))
      // Re-validate on read: a hand-edited cache cannot smuggle a URL in.
      out[addr] = { imageUrl: safeIconUrl(rec?.imageUrl), fetchedAt: String(rec?.fetchedAt ?? ""),
        file: typeof rec?.file === "string" && ICON_FILE.test(rec.file) ? rec.file : null };
    return out;
  } catch { return {}; }
}

function writeIconCache(root: string, icons: IconCache): void {
  mkdirSync(join(root, "data"), { recursive: true });
  writeFileSync(cacheFile(root), JSON.stringify({
    version: 1,
    note: "Display metadata only (real CoinGecko token icons, attributes.image.small). " +
      "The verdict ledger is never rewritten for icons and no gate reads this file. " +
      "imageUrl null = CoinGecko reported no icon. On-chain data powered by GeckoTerminal (CoinGecko API).",
    icons,
  }, null, 2) + "\n");
}

/** Record icons a sweep already fetched (no extra API calls). */
export async function recordIcons(root: string, seen: Map<string, TokenInfo | null>): Promise<void> {
  if (!seen.size) return;
  const icons = readIconCache(root);
  const now = new Date().toISOString();
  for (const [addr, info] of seen) {
    // A failed token-info call is not evidence of "no icon": leave any
    // existing record alone and let a later backfill retry.
    if (!info) continue;
    const imageUrl = iconUrlOf(info);
    icons[addr] = { imageUrl, fetchedAt: now,
      file: icons[addr]?.imageUrl === imageUrl ? icons[addr].file ?? null : null };
  }
  await ensureFiles(root, icons, [...seen.keys()]);
  writeIconCache(root, icons);
}

/** Fill in icons for addresses not in the cache yet (older verdicts).
 *  One token-info call per missing token; failures stay uncached so they
 *  can be retried, and are counted honestly. */
export async function backfillIcons(root: string, cg: CoinGecko, addresses: string[]) {
  const icons = readIconCache(root);
  const missing = [...new Set(addresses)].filter((a) => !(a in icons));
  let fetched = 0, failed = 0;
  for (const addr of missing) {
    try {
      const info = (await cg.tokenInfo(addr)).data;
      icons[addr] = { imageUrl: iconUrlOf(info), fetchedAt: new Date().toISOString() };
      fetched++;
    } catch { failed++; }
  }
  const wanted = [...new Set(addresses)];
  const downloaded = await ensureFiles(root, icons, wanted);
  if (fetched || downloaded) writeIconCache(root, icons);
  return {
    requested: wanted.length, fetched, failed, downloaded,
    withIcon: wanted.filter((a) => icons[a]?.imageUrl).length,
    localFiles: wanted.filter((a) => icons[a]?.file &&
      existsSync(join(iconDir(root), icons[a].file as string))).length,
    noIcon: wanted.filter((a) => a in icons && !icons[a].imageUrl).length,
    uncached: wanted.filter((a) => !(a in icons)).length,
  };
}

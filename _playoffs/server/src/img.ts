// Pictures for the share cards, without an image library: a small PNG decoder for ESPN's headshots and NFL logos
// (fetched once from ESPN's image CDN and kept in the data cache), and the team logos pre-rendered by
// scripts/team-logos.mjs.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, inflateSync } from 'node:zlib';

export interface Img { w: number; h: number; px: Buffer } // RGBA

const MAX_BYTES = 1_500_000, MAX_SIDE = 1200;

/** Decodes an 8-bit, non-interlaced PNG (gray, RGB, palette, gray+alpha, RGBA). Anything else returns null. */
export function decodePng(buf: Buffer): Img | null {
  if (buf.length < 33 || buf.readUInt32BE(0) !== 0x89504e47) return null;
  let off = 8, w = 0, h = 0, depth = 0, type = 0, interlace = 0;
  const idat: Buffer[] = [];
  let pal: Buffer | null = null, trns: Buffer | null = null;
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off), kind = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (off + 12 + len > buf.length) return null;
    if ((kind === 'IHDR') !== (off === 8) || (kind === 'IHDR' && len !== 13)) return null;
    if (kind === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); depth = data[8]; type = data[9]; interlace = data[12]; }
    else if (kind === 'PLTE') pal = data;
    else if (kind === 'tRNS') trns = data;
    else if (kind === 'IDAT') idat.push(data);
    else if (kind === 'IEND') break;
    off += 12 + len;
  }
  const ch = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[type];
  if (!w || !h || w > MAX_SIDE || h > MAX_SIDE || depth !== 8 || interlace || !ch || (type === 3 && !pal)) return null;
  let raw: Buffer;
  try { raw = inflateSync(Buffer.concat(idat), { maxOutputLength: (w * ch + 1) * h + 16 }); } catch { return null; }
  const stride = w * ch;
  if (raw.length < (stride + 1) * h) return null;
  const cur = Buffer.alloc(stride), prev = Buffer.alloc(stride);
  const px = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= ch ? cur[i - ch] : 0, b = prev[i], c = i >= ch ? prev[i - ch] : 0;
      let v = line[i];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      cur[i] = v & 255;
    }
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4, s = x * ch;
      if (type === 6) { px[o] = cur[s]; px[o + 1] = cur[s + 1]; px[o + 2] = cur[s + 2]; px[o + 3] = cur[s + 3]; }
      else if (type === 2) { px[o] = cur[s]; px[o + 1] = cur[s + 1]; px[o + 2] = cur[s + 2]; px[o + 3] = 255; }
      else if (type === 0) { px[o] = px[o + 1] = px[o + 2] = cur[s]; px[o + 3] = 255; }
      else if (type === 4) { px[o] = px[o + 1] = px[o + 2] = cur[s]; px[o + 3] = cur[s + 1]; }
      else { const k = cur[s]; px[o] = pal![k * 3] ?? 0; px[o + 1] = pal![k * 3 + 1] ?? 0; px[o + 2] = pal![k * 3 + 2] ?? 0; px[o + 3] = trns && k < trns.length ? trns[k] : 255; }
    }
    prev.set(cur);
  }
  return { w, h, px };
}

/** ESPN image CDN paths we draw: player headshots and NFL team logos, by id or abbreviation only. */
export type ImgRef = { kind: 'head'; id: number } | { kind: 'nfl'; abbr: string } | { kind: 'team'; id: number; logo?: string; abbr?: string };
export const refKey = (r: ImgRef) => (r.kind === 'head' ? `head-${r.id}` : r.kind === 'nfl' ? `nfl-${r.abbr}` : `team-${r.id}`);

function cdnUrl(r: ImgRef): string | null {
  if (r.kind === 'head' && Number.isInteger(r.id) && r.id > 0) return `https://a.espncdn.com/combiner/i?img=/i/headshots/nfl/players/full/${r.id}.png&w=350&h=254`;
  if (r.kind === 'nfl' && /^[a-z]{2,4}$/.test(r.abbr)) return `https://a.espncdn.com/combiner/i?img=/i/teamlogos/nfl/500/${r.abbr}.png&w=200&h=200`;
  return null;
}

/**
 * Makes sure the pictures are in the cache (dir/<key>.png; dir/<key>.none marks one ESPN doesn't have, tried again
 * after a week). Fetches a few at a time; failures just mean no picture.
 */
export async function prefetch(refs: ImgRef[], dir: string) {
  mkdirSync(dir, { recursive: true });
  const todo = [...new Map(refs.map((r) => [refKey(r), r])).values()].filter((r) => {
    if (r.kind === 'team' || !cdnUrl(r)) return false;
    if (existsSync(join(dir, `${refKey(r)}.png`))) return false;
    const none = join(dir, `${refKey(r)}.none`);
    return !existsSync(none) || Date.now() - (Number(readFileSync(none, 'utf8')) || 0) > 7 * 86400_000;
  });
  let got = 0, failsInRow = 0;
  const deadline = Date.now() + 90_000; // never let a slow image host hold up the publish
  for (let i = 0; i < todo.length && Date.now() < deadline && failsInRow < 12; i += 6) {
    await Promise.all(todo.slice(i, i + 6).map(async (r) => {
      const f = join(dir, `${refKey(r)}.png`);
      let missing = false; // only a definite "no such picture" is remembered for a week; outages are retried next run
      try {
        const res = await fetch(cdnUrl(r)!, { signal: AbortSignal.timeout(6_000), redirect: 'error' });
        if (res.status === 404) { missing = true; throw new Error('404'); }
        const len = Number(res.headers.get('content-length') ?? 0);
        if (!res.ok || len > MAX_BYTES || !res.body) throw new Error(String(res.status));
        const parts: Buffer[] = [];
        let n = 0;
        for await (const c of res.body as unknown as AsyncIterable<Uint8Array>) {
          n += c.length;
          if (n > MAX_BYTES) throw new Error('too big');
          parts.push(Buffer.from(c));
        }
        const b = Buffer.concat(parts);
        if (!decodePng(b)) { missing = true; throw new Error('not a usable PNG'); }
        writeFileSync(`${f}.tmp`, b);
        renameSync(`${f}.tmp`, f);
        got++; failsInRow = 0;
      } catch {
        failsInRow++;
        if (missing) writeFileSync(join(dir, `${refKey(r)}.none`), String(Date.now()));
      }
    }));
  }
  return got;
}

const teamCache = new Map<string, Img | null>();
/** A picture from the cache: a headshot or NFL logo (fetched by prefetch), or a team logo drawn for the current logo. */
export function loadImg(r: ImgRef, dir: string, webDir: string): Img | null {
  if (r.kind === 'team') {
    const key = `${r.id}:${r.logo ?? ''}`;
    if (!teamCache.has(key)) {
      let img: Img | null = null;
      try {
        const made = JSON.parse(readFileSync(join(webDir, 'og', 'teams', 'teams.json'), 'utf8'));
        if (made[r.id] && made[r.id] === r.logo) img = { w: 160, h: 160, px: gunzipSync(readFileSync(join(webDir, 'og', 'teams', `${r.id}.rgba.gz`)), { maxOutputLength: 160 * 160 * 4 }) };
      } catch { img = null; }
      teamCache.set(key, img && img.px.length === 160 * 160 * 4 ? img : null);
    }
    return teamCache.get(key)!;
  }
  const f = join(dir, `${refKey(r)}.png`);
  if (!existsSync(f)) return null;
  return decodePng(readFileSync(f));
}

/** Drops cached pictures nobody has used for 60 days, so the data cache doesn't keep growing season over season. */
export function pruneImgs(dir: string, used: Set<string>) {
  if (!existsSync(dir)) return 0;
  let gone = 0;
  for (const f of readdirSync(dir)) {
    const key = f.replace(/\.(png|none)$/, '');
    if (used.has(key)) continue;
    try { if (Date.now() - statSync(join(dir, f)).mtimeMs > 60 * 86400_000) { unlinkSync(join(dir, f)); gone++; } } catch { /* ignore */ }
  }
  return gone;
}

// Link-preview image (1200x630 PNG) with live odds, drawn without dependencies: a pre-rendered background
// and bitmap glyphs (see scripts/og-assets.mjs), composited here and PNG-encoded with zlib.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync, gunzipSync } from 'node:zlib';
import type { LeagueState } from './types.js';

export const W = 1200, H = 630;
type Font = { h: number; asc: number; glyphs: Record<string, [number, number, number]>; alpha: Buffer };
export type RGB = [number, number, number];

let assets: { bg: Buffer; fonts: Record<string, Font> } | null = null;
export function load(webDir: string) {
  if (assets) return assets;
  const bg = gunzipSync(readFileSync(join(webDir, 'og', 'bg.rgba.gz')));
  const raw = JSON.parse(gunzipSync(readFileSync(join(webDir, 'og', 'font.json.gz'))).toString('utf8'));
  const fonts: Record<string, Font> = {};
  for (const [k, f] of Object.entries<any>(raw)) fonts[k] = { h: f.h, asc: f.asc, glyphs: f.glyphs, alpha: Buffer.from(f.data, 'base64') };
  assets = { bg, fonts };
  return assets;
}

export class Canvas {
  px: Buffer;
  constructor(bg: Buffer) { this.px = Buffer.from(bg); }
  blend(x: number, y: number, c: RGB, a: number) {
    if (x < 0 || y < 0 || x >= W || y >= H || a <= 0) return;
    const i = (y * W + x) * 4;
    for (let k = 0; k < 3; k++) this.px[i + k] = Math.round(this.px[i + k] * (1 - a) + c[k] * a);
  }
  rect(x: number, y: number, w: number, h: number, c: RGB, a = 1, r = 0) {
    for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) {
      // Rounded corners: skip pixels outside the corner circles.
      const dx = xx < r ? r - xx - 0.5 : xx >= w - r ? xx - (w - r) + 0.5 : 0;
      const dy = yy < r ? r - yy - 0.5 : yy >= h - r ? yy - (h - r) + 0.5 : 0;
      const d = Math.hypot(dx, dy);
      const cov = r && dx && dy ? Math.max(0, Math.min(1, r - d + 0.5)) : 1;
      this.blend(Math.round(x + xx), Math.round(y + yy), c, a * cov);
    }
  }
  width(f: Font, s: string) { let w = 0; for (const ch of s) w += (f.glyphs[ch] ?? f.glyphs['?'])[2]; return w; }
  fit(f: Font, s: string, max: number) {
    if (this.width(f, s) <= max) return s;
    // Names come from league members; cap the length so trimming one char at a time stays cheap.
    let t = [...s].slice(0, 100).join('');
    while (t.length > 1 && this.width(f, t + '…') > max) t = t.slice(0, -1);
    return t.trimEnd() + '…';
  }
  /** Draws text with its top-left at (x, y); align right if right is set, or centered on x if center is set. */
  text(f: Font, s: string, x: number, y: number, c: RGB, opts: { max?: number; right?: boolean; center?: boolean } = {}) {
    const str = opts.max ? this.fit(f, s, opts.max) : s;
    let pen = opts.right ? x - this.width(f, str) : opts.center ? x - this.width(f, str) / 2 : x;
    for (const ch of str) {
      const [off, w, adv] = f.glyphs[ch] ?? f.glyphs['?'];
      const x0 = Math.round(pen) - 2;
      for (let yy = 0; yy < f.h; yy++) for (let xx = 0; xx < w; xx++) {
        const a = f.alpha[off + yy * w + xx];
        if (a) this.blend(x0 + xx, y + yy, c, a / 255);
      }
      pen += adv;
    }
  }
}

/** Fills a circle (anti-aliased edge). */
export function circle(c: Canvas, cx: number, cy: number, r: number, col: RGB, a = 1) {
  for (let y = Math.floor(cy - r - 1); y <= Math.ceil(cy + r + 1); y++) for (let x = Math.floor(cx - r - 1); x <= Math.ceil(cx + r + 1); x++) {
    const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
    const cov = Math.max(0, Math.min(1, r - d + 0.5));
    if (cov > 0) c.blend(x, y, col, a * cov);
  }
}

/**
 * Draws an RGBA picture scaled to cover a size x size square at (x, y), clipped to a circle (or a rounded square
 * when round is false). Sampled 3x3 per pixel, so downscaled photos stay smooth.
 */
export function picture(c: Canvas, img: { w: number; h: number; px: Buffer }, x: number, y: number, size: number, opts: { round?: boolean; focusY?: number } = {}) {
  const round = opts.round ?? true;
  const s = Math.max(size / img.w, size / img.h);
  const ox = (img.w * s - size) / 2, oy = (img.h * s - size) * (opts.focusY ?? 0.5);
  const r = size / 2;
  for (let yy = 0; yy < size; yy++) for (let xx = 0; xx < size; xx++) {
    const d = Math.hypot(xx + 0.5 - r, yy + 0.5 - r);
    const mask = round ? Math.max(0, Math.min(1, r - d + 0.5)) : 1;
    if (mask <= 0) continue;
    let R = 0, G = 0, B = 0, A = 0;
    for (let sy = 0; sy < 3; sy++) for (let sx = 0; sx < 3; sx++) {
      const u = Math.min(img.w - 1, Math.max(0, Math.floor((xx + (sx + 0.5) / 3 + ox) / s)));
      const v = Math.min(img.h - 1, Math.max(0, Math.floor((yy + (sy + 0.5) / 3 + oy) / s)));
      const o = (v * img.w + u) * 4, al = img.px[o + 3] / 255;
      R += img.px[o] * al; G += img.px[o + 1] * al; B += img.px[o + 2] * al; A += al;
    }
    if (A <= 0) continue;
    c.blend(Math.round(x + xx), Math.round(y + yy), [R / A, G / A, B / A], (A / 9) * mask);
  }
}

const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
function crc32(b: Buffer) { let c = -1; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; }
function chunk(type: string, data: Buffer) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
export function png(rgba: Buffer) {
  const raw = Buffer.alloc((W * 3 + 1) * H);
  for (let y = 0; y < H; y++) {
    raw[y * (W * 3 + 1)] = 0;
    for (let x = 0; x < W; x++) {
      const s = (y * W + x) * 4, d = y * (W * 3 + 1) + 1 + x * 3;
      raw[d] = rgba[s]; raw[d + 1] = rgba[s + 1]; raw[d + 2] = rgba[s + 2];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}

export const hex = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const pct = (x: number) => (x >= 0.995 ? '>99%' : x > 0 && x < 0.005 ? '<1%' : `${Math.round(x * 100)}%`);
const COLORS = ['#f2b84b', '#5aa9ff', '#3ccf91', '#c792ea'].map(hex);
const WHITE: RGB = [240, 243, 248], MUTED: RGB = [139, 150, 168], TOILET: RGB = hex('#c08a52');

/** Results ESPN has posted: the champion and the Toilet Bowl loser, once their games are over. */
export function settled(s: LeagueState) {
  const fin = s.matchups.find((m) => m.bracket === 'winners' && m.label === 'Championship' && m.winnerId != null);
  const tb = s.matchups.find((m) => m.bracket === 'toilet' && m.winnerId != null && m.awayId != null);
  return { champ: fin?.winnerId ?? null, toiletLoser: tb ? (tb.winnerId === tb.homeId ? tb.awayId : tb.homeId) : null };
}

export function roundLabel(s: LeagueState) {
  const mp = s.currentMatchupPeriod;
  return mp <= 14 ? 'Quarterfinals' : mp === 15 ? 'Semifinals' : mp === 16 ? 'Championship' : 'Final results';
}

/** Short text summary for link previews. */
export function ogSummary(s: LeagueState) {
  const name = (id: number) => s.teams.find((t) => t.id === id)?.name ?? '?';
  const title = [...s.sim.teams].filter((t) => t.title > 0).sort((a, b) => b.title - a.title).slice(0, 4);
  const tb = [...s.sim.teams].sort((a, b) => b.toiletLoser - a.toiletLoser)[0];
  const done = settled(s);
  const parts = [done.champ != null ? `Champion: ${name(done.champ)}.` : `Title odds: ${title.map((t) => `${name(t.teamId)} ${pct(t.title)}`).join(', ')}.`];
  if (done.toiletLoser != null) parts.push(`Toilet Bowl: ${name(done.toiletLoser)} takes the punishment.`);
  else if (tb?.toiletLoser > 0) parts.push(`Toilet Bowl: ${name(tb.teamId)} ${pct(tb.toiletLoser)} to take the punishment.`);
  return parts.join(' ');
}

export function renderOg(s: LeagueState, webDir: string): Buffer {
  const { bg, fonts } = load(webDir);
  const c = new Canvas(bg);
  const name = (id: number) => s.teams.find((t) => t.id === id)?.name ?? '?';
  const done = settled(s);
  c.text(fonts.small, done.champ != null ? 'Final results  ·  champion crowned' : `${roundLabel(s)}  ·  who wins it all?`, 64, 100, MUTED);

  const title = done.champ != null ? [{ teamId: done.champ, title: 1 }]
    : [...s.sim.teams].filter((t) => t.title > 0).sort((a, b) => b.title - a.title).slice(0, 4);
  const top = title[0]?.title || 1;
  title.forEach((t, i) => {
    const y = 146 + i * 86;
    const col = COLORS[i];
    c.rect(64, y + 8, 10, 30, col, 1, 3);
    const p = done.champ != null ? 'Champion' : pct(t.title);
    c.text(fonts.pct, p, W - 64, y - 2, col, { right: true });
    c.text(fonts.name, name(t.teamId), 92, y, WHITE, { max: W - 64 - 92 - c.width(fonts.pct, p) - 32 });
    c.rect(92, y + 54, W - 64 - 92, 10, [255, 255, 255], 0.07, 5);
    c.rect(92, y + 54, Math.max(10, (W - 64 - 92) * (t.title / top) * 0.98), 10, col, 0.9, 5);
  });

  const tb = [...s.sim.teams].sort((a, b) => b.toiletLoser - a.toiletLoser)[0];
  if (done.toiletLoser != null || (tb && tb.toiletLoser > 0)) {
    const label = done.toiletLoser != null ? 'Toilet Bowl loser:' : 'Toilet Bowl favorite:';
    c.text(fonts.small, label, 64, 508, TOILET);
    const x = 64 + c.width(fonts.small, label) + 12;
    const p = done.toiletLoser != null ? 'takes the punishment' : `${pct(tb.toiletLoser)} to lose`;
    c.text(fonts.small, p, W - 64, 508, TOILET, { right: true });
    c.text(fonts.small, name(done.toiletLoser ?? tb.teamId), x, 508, WHITE, { max: W - 64 - x - c.width(fonts.small, p) - 24 });
  }
  return png(c.px);
}

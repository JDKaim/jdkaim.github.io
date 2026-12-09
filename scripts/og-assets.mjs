// Dev-only: renders the link-preview background and a bitmap font atlas (Inter, OFL) with a browser,
// so the server can draw live odds into a PNG without any runtime dependencies.
// Run: node scripts/og-assets.mjs   (needs Playwright + Inter installed locally)
import { chromium } from 'playwright';
import { gzipSync } from 'node:zlib';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Run from anywhere Playwright resolves; REPO points at this repository.
const REPO = process.env.REPO ?? fileURLToPath(new URL('..', import.meta.url));

const FONT_DIR = process.env.INTER_DIR ?? '/usr/share/fonts/opentype/inter';
const font = (f) => readFileSync(`${FONT_DIR}/${f}`).toString('base64');
const favicon = readFileSync(`${REPO}/web/public/favicon.svg`).toString('base64');
const CHARS = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join('') + '’‘“”–—−…éèáíóúñüöäçÉ·•';
const SIZES = { big: [56, 800], name: [34, 650], pct: [36, 800], small: [24, 600] };

const html = `<html><head><style>
@font-face { font-family: I; src: url(data:font/otf;base64,${font('Inter-Regular.otf')}); font-weight: 400; }
@font-face { font-family: I; src: url(data:font/otf;base64,${font('Inter-SemiBold.otf')}); font-weight: 600 650; }
@font-face { font-family: I; src: url(data:font/otf;base64,${font('Inter-Bold.otf')}); font-weight: 700; }
@font-face { font-family: I; src: url(data:font/otf;base64,${font('Inter-ExtraBold.otf')}); font-weight: 800; }
</style></head><body><span style="font-family:I;font-weight:400">a</span><span style="font-family:I;font-weight:650">a</span><span style="font-family:I;font-weight:700">a</span><span style="font-family:I;font-weight:800">a</span></body></html>`;

const b = await chromium.launch();
const p = await b.newPage();
await p.setContent(html);
await p.evaluate(() => document.fonts.ready);
const out = await p.evaluate(async ({ CHARS, SIZES, favicon }) => {
  const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
  // Background.
  const W = 1200, H = 630;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  const bg = g.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#16110a'); bg.addColorStop(0.45, '#0e1116'); bg.addColorStop(1, '#0b0e13');
  g.fillStyle = bg; g.fillRect(0, 0, W, H);
  const glow = g.createRadialGradient(1080, 90, 10, 1080, 90, 420);
  glow.addColorStop(0, 'rgba(242,184,75,0.22)'); glow.addColorStop(1, 'rgba(242,184,75,0)');
  g.fillStyle = glow; g.fillRect(0, 0, W, H);
  const img = new Image(); img.src = 'data:image/svg+xml;base64,' + favicon; await img.decode();
  g.drawImage(img, 1036, 48, 100, 100);
  g.fillStyle = '#f2b84b'; g.font = '800 22px I'; g.letterSpacing = '4px';
  g.fillText('LUNCH LADS PLAYOFFS', 64, 78);
  g.letterSpacing = '0px';
  g.fillStyle = '#8b96a8'; g.font = '600 22px I';
  g.fillText('playoffs.jdkaim.com  ·  live odds, updated every 5 minutes', 64, 600);
  g.fillStyle = 'rgba(255,255,255,0.08)'; g.fillRect(64, 548, W - 128, 1);
  const bgData = g.getImageData(0, 0, W, H).data;
  // Glyph atlases: alpha only.
  const fonts = {};
  for (const [key, [size, weight]] of Object.entries(SIZES)) {
    const cv = document.createElement('canvas'); const x = cv.getContext('2d');
    x.font = `${weight} ${size}px I`;
    const m = x.measureText('Hgjy’');
    const asc = Math.ceil(m.actualBoundingBoxAscent) + 2, desc = Math.ceil(m.actualBoundingBoxDescent) + 2;
    const h = asc + desc;
    const glyphs = {}; const chunks = []; let off = 0;
    for (const ch of CHARS) {
      const adv = x.measureText(ch).width;
      const w = Math.ceil(adv) + 4;
      cv.width = w; cv.height = h;
      x.font = `${weight} ${size}px I`; x.fillStyle = '#fff'; x.textBaseline = 'alphabetic';
      x.clearRect(0, 0, w, h); x.fillText(ch, 2, asc);
      const d = x.getImageData(0, 0, w, h).data;
      const a = new Uint8Array(w * h);
      for (let i = 0; i < a.length; i++) a[i] = d[i * 4 + 3];
      glyphs[ch] = [off, w, Math.round(adv * 100) / 100];
      chunks.push(a); off += a.length;
    }
    const all = new Uint8Array(off); let o = 0; for (const a of chunks) { all.set(a, o); o += a.length; }
    fonts[key] = { h, asc, glyphs, data: b64(all) };
  }
  return { bg: b64(new Uint8Array(bgData.buffer)), fonts };
}, { CHARS, SIZES, favicon });
await b.close();

writeFileSync(`${REPO}/web/public/og/bg.rgba.gz`, gzipSync(Buffer.from(out.bg, 'base64'), { level: 9 }));
writeFileSync(`${REPO}/web/public/og/font.json.gz`, gzipSync(JSON.stringify(out.fonts), { level: 9 }));
console.log('ok');

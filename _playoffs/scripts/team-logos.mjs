// Dev-only: renders each fantasy team's logo (bundled JPEGs and ESPN's SVG logo packs) to 160x160 RGBA for the
// share cards, so the build can draw them without an image library. Rerun after a team changes its logo:
//   node scripts/team-logos.mjs path/to/state.json   (needs Playwright)
// Teams whose logo can't be fetched are left out (the cards show initials). teams.json records which logo each
// file was drawn from, so a changed logo falls back to initials until this is rerun.
import { chromium } from 'playwright';
import { gzipSync } from 'node:zlib';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('..', import.meta.url));
const state = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const SIZE = 160;
const out = {};
const b = await chromium.launch();
const p = await b.newPage();
for (const t of state.teams) {
  let bytes, type;
  try {
    if (/^logos\/\d+\.(jpg|png|gif|webp)$/.test(t.logo)) { bytes = readFileSync(`${REPO}/web/public/${t.logo}`); type = { jpg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp' }[t.logo.split('.').pop()]; }
    else if (/^https:\/\/g\.espncdn\.com\/lm-static\/.*\.svg$/.test(t.logo)) { const r = await fetch(t.logo); if (!r.ok) throw new Error(r.status); bytes = Buffer.from(await r.arrayBuffer()); type = 'image/svg+xml'; }
    else { console.log(`team ${t.id}: skipped (${t.logo || 'no logo'})`); continue; }
  } catch (e) { console.log(`team ${t.id}: fetch failed ${e.message}`); continue; }
  const data = await p.evaluate(async ({ src, SIZE }) => {
    const img = new Image();
    img.src = src;
    await img.decode();
    const c = document.createElement('canvas'); c.width = SIZE; c.height = SIZE;
    const g = c.getContext('2d');
    // Cover the square, like the site's round avatars.
    const s = Math.max(SIZE / img.naturalWidth, SIZE / img.naturalHeight) || 1;
    const w = img.naturalWidth * s || SIZE, h = img.naturalHeight * s || SIZE;
    g.drawImage(img, (SIZE - w) / 2, (SIZE - h) / 2, w, h);
    const px = g.getImageData(0, 0, SIZE, SIZE).data;
    let bin = ''; for (let i = 0; i < px.length; i += 0x8000) bin += String.fromCharCode(...px.subarray(i, i + 0x8000));
    return btoa(bin);
  }, { src: `data:${type};base64,${bytes.toString('base64')}`, SIZE });
  writeFileSync(`${REPO}/web/public/og/teams/${t.id}.rgba.gz`, gzipSync(Buffer.from(data, 'base64')));
  out[t.id] = t.logo;
  console.log(`team ${t.id}: ok`);
}
writeFileSync(`${REPO}/web/public/og/teams/teams.json`, JSON.stringify(out, null, 1));
await b.close();

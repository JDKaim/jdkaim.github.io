// HTTP server + 5-minute poller. Serves the built web app and a small JSON API.
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { gzipSync } from 'node:zlib';
import { buildState, makeStore } from './league.js';
import { fetchImage } from './espn.js';
import { buildRecap } from './recap.js';
import { ogSummary, renderOg } from './og.js';
import type { HistoryPoint, LeagueState, Recap, SwingEvent } from './types.js';

const PORT = Number(process.env.PORT ?? 8080);
const POLL_MS = Number(process.env.POLL_MINUTES ?? 5) * 60_000;
const STALE_MS = Math.max(30 * 60_000, POLL_MS * 4);
// App Service keeps /home across restarts; locally use ./data.
const DATA_DIR = process.env.DATA_DIR ?? (process.env.WEBSITE_SITE_NAME ? '/home/data' : resolve('data'));
const WEB_DIR = resolve(process.env.WEB_DIR ?? 'dist/web');
// Canonical site URL for link-preview tags (e.g. https://playoffs.jdkaim.com); falls back to a validated Host header.
const PUBLIC_URL = process.env.PUBLIC_URL?.replace(/\/+$/, '');

const cfg = {
  leagueId: process.env.LEAGUE_ID ?? '2119738',
  season: Number(process.env.SEASON ?? 2026),
  espnS2: process.env.ESPN_S2,
  swid: process.env.SWID,
};
if (!cfg.espnS2 || !cfg.swid) console.log('ESPN_S2 / SWID not set: reading the league as public (custom logos come from web/public/logos).');

const store = makeStore(DATA_DIR);
const historyFile = join(DATA_DIR, 'history.json');
let og: { at: number; png: Buffer } | null = null;
let history: HistoryPoint[] = [];
try {
  if (existsSync(historyFile)) history = JSON.parse(readFileSync(historyFile, 'utf8'));
} catch (e) {
  console.error('history.json unreadable, starting fresh:', String(e));
}
// Last line of defense: log and keep serving rather than exit on an unexpected error.
process.on('uncaughtException', (e) => console.error('uncaught:', e));
process.on('unhandledRejection', (e) => console.error('unhandled rejection:', e));
// Serialized once per change rather than per request.
let historyBody: { raw: Buffer; gz: Buffer } | null = null;
let scenarioBody: { of: unknown; raw: Buffer; gz: Buffer } | null = null;
let state: LeagueState | null = null;
let stateGz: Buffer | null = null;
let lastError: string | null = null;
let polling = false;
// Custom team logos live behind ESPN's login even for public leagues. Copies saved in web/public/logos
// (manifest.json maps team id -> the ESPN URL they came from) are served while that URL is unchanged,
// so no cookies are needed; anything else is fetched (with cookies only if they are configured).
let bundledLogos: Record<string, { src: string; file: string; type: string }> | null = null;
function bundledLogo(id: number, src: string) {
  try {
    bundledLogos ??= JSON.parse(readFileSync(join(WEB_DIR, 'logos', 'manifest.json'), 'utf8'));
  } catch { bundledLogos = {}; }
  const b = bundledLogos![String(id)];
  if (!b || b.src !== src || !/^\d+\.(png|jpg|gif|webp)$/.test(b.file)) return null;
  try { return { type: b.type, body: readFileSync(join(WEB_DIR, 'logos', b.file)) }; } catch { return null; }
}
const logoSources = new Map<number, string>();
const logoCache = new Map<number, { at: number; img: { type: string; body: Buffer } | null }>();
const logoJobs = new Map<number, Promise<{ type: string; body: Buffer } | null>>();

function getLogo(id: number) {
  const hit = logoCache.get(id);
  // Failures are cached too (for less time) so a broken logo URL can't be used to hammer its host.
  if (hit && Date.now() - hit.at < (hit.img ? 12 * 3600_000 : 600_000)) return Promise.resolve(hit.img);
  const src = logoSources.get(id);
  if (!src) return Promise.resolve(null);
  const saved = bundledLogo(id, src);
  if (saved) { logoCache.set(id, { at: Date.now(), img: saved }); return Promise.resolve(saved); }
  let job = logoJobs.get(id);
  if (!job) {
    job = fetchImage(src, cfg)
      .catch((e) => { console.error(`logo ${id} failed:`, e?.message ?? e); return null; })
      .then((img) => { logoCache.set(id, { at: Date.now(), img }); return img; })
      .finally(() => logoJobs.delete(id));
    logoJobs.set(id, job);
  }
  return job;
}

const recapJobs = new Map<number, Promise<Recap | null>>();

/** Errors shown to visitors: ESPN status lines pass through, anything else is replaced by a generic message. */
const publicError = (e: any) => {
  const m = String(e?.message ?? e);
  return /^ESPN \d{3} for https:\/\/[\w./-]+$/.test(m) ? m : 'ESPN request failed (see server log)';
};

/** Finds the biggest win-probability swings since the last poll and the player most responsible. */
function swings(prev: LeagueState | null, s: LeagueState): SwingEvent[] {
  if (!prev) return [];
  const events: SwingEvent[] = [];
  for (const m of s.matchups) {
    if (m.status !== 'live' || m.homeWinProb == null || m.awayId == null) continue;
    const before = prev.matchups.find((x) => x.id === m.id);
    if (before?.homeWinProb == null) continue;
    const delta = m.homeWinProb - before.homeWinProb;
    if (Math.abs(delta) < 0.05) continue;
    let best: SwingEvent | null = null;
    for (const teamId of [m.homeId, m.awayId]) {
      const now = m.boxes?.[teamId]?.at(-1);
      const then = before.boxes?.[teamId]?.find((b) => b.scoringPeriod === now?.scoringPeriod);
      if (!now || !then) continue;
      for (const p of now.starters) {
        const added = p.points - (then.starters.find((q) => q.id === p.id)?.points ?? 0);
        // Credit the player whose points moved the needle in the direction of the swing.
        const helps = (teamId === m.homeId ? 1 : -1) * Math.sign(delta) * added;
        if (helps > 0 && (!best || Math.abs(added) > Math.abs(best.points))) {
          best = { t: s.updatedAt, matchupId: m.id, wp: m.homeWinProb, delta, playerId: p.id, name: p.name, points: Math.round(added * 10) / 10, teamId };
        }
      }
    }
    if (best) events.push(best);
  }
  return events;
}

function record(s: LeagueState, prev: LeagueState | null) {
  const pt: HistoryPoint = { t: s.updatedAt, title: {}, toilet: {}, games: {} };
  const ev = swings(prev, s);
  if (ev.length) pt.events = ev;
  for (const o of s.sim.teams) {
    if (o.title > 0) pt.title[o.teamId] = round3(o.title);
    if (o.toiletLoser > 0) pt.toilet[o.teamId] = round3(o.toiletLoser);
  }
  for (const m of s.matchups) if (m.homeWinProb != null && m.status !== 'upcoming') pt.games[m.id] = round3(m.homeWinProb);
  const last = history.at(-1);
  // Skip points that don't move anything (quiet weekdays) to keep the file small.
  if (last && JSON.stringify({ ...last, t: 0 }) === JSON.stringify({ ...pt, t: 0 })) return;
  history.push(pt);
  historyBody = null;
  if (history.length > 6000) history = history.slice(-6000);
  writeFileSync(historyFile, JSON.stringify(history));
}
const round3 = (x: number) => Math.round(x * 1000) / 1000;

async function poll() {
  if (polling) return;
  polling = true;
  const t0 = Date.now();
  try {
    const s = await buildState(cfg, store);
    const prev = state;
    for (const t of s.teams) {
      if (!t.logo) continue;
      if (logoSources.get(t.id) !== t.logo) logoCache.delete(t.id);
      logoSources.set(t.id, t.logo);
      t.logo = `/api/logo/${t.id}?v=${encodeURIComponent(t.logo.slice(-12))}`;
    }
    state = s;
    stateGz = gzipSync(JSON.stringify(s));
    record(s, prev);
    lastError = null;
    console.log(`poll ok in ${Date.now() - t0}ms (sim ${s.sim.ms}ms, ${s.sim.runs} runs)`);
  } catch (e: any) {
    lastError = publicError(e);
    console.error('poll failed:', String(e?.message ?? e));
  } finally {
    polling = false;
  }
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.gz': 'application/gzip', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
};

const SECURITY_HEADERS = {
  'content-security-policy': [
    "default-src 'self'", "script-src 'self'", "style-src 'self'", "img-src 'self' https://a.espncdn.com https://g.espncdn.com",
    "connect-src 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
  ].join('; '),
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'cross-origin-opener-policy': 'same-origin',
  'strict-transport-security': 'max-age=31536000',
};
const esc = (x: string) => x.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Base URL for absolute links in preview tags. Header values are only trusted when they look like a plain host. */
function siteBase(req: import('node:http').IncomingMessage) {
  if (PUBLIC_URL) return PUBLIC_URL;
  const host = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '').split(',')[0].trim();
  if (!/^[a-z0-9.-]+(:\d{1,5})?$/i.test(host)) return 'http://localhost';
  const fwd = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim();
  const proto = fwd === 'http' || fwd === 'https' ? fwd : host.startsWith('localhost') ? 'http' : 'https';
  return `${proto}://${host}`;
}

function handle(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
  // API bodies are gzipped or not depending on the request, so shared caches must key on it.
  res.setHeader('vary', 'accept-encoding');
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { allow: 'GET, HEAD' }); return res.end(); }
  let url: URL;
  try { url = new URL(req.url ?? '/', 'http://x'); } catch { res.writeHead(400); return res.end(); }
  const gz = /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''));
  const json = (body: unknown, status = 200) => {
    const buf = Buffer.from(JSON.stringify(body));
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-cache', ...(gz ? { 'content-encoding': 'gzip' } : {}) });
    res.end(gz ? gzipSync(buf) : buf);
  };
  if (url.pathname === '/api/state') {
    if (!state || !stateGz) return json({ error: lastError ?? 'warming up' }, 503);
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-cache', ...(gz ? { 'content-encoding': 'gzip' } : {}) });
    return res.end(gz ? stateGz : JSON.stringify(state));
  }
  if (url.pathname === '/api/history') {
    if (!historyBody) { const raw = Buffer.from(JSON.stringify(history)); historyBody = { raw, gz: gzipSync(raw) }; }
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-cache', ...(gz ? { 'content-encoding': 'gzip' } : {}) });
    return res.end(gz ? historyBody.gz : historyBody.raw);
  }
  if (url.pathname === '/api/recap') {
    if (!state) return json({ error: 'warming up' }, 503);
    const week = Number(url.searchParams.get('week'));
    if (!Number.isInteger(week) || week < 1 || week >= state.currentScoringPeriod) return json({ error: 'no recap for that week yet' }, 404);
    let job = recapJobs.get(week);
    if (!job) {
      // One build per week at a time, however many visitors ask for it.
      job = buildRecap(cfg, store, week, state, history).finally(() => recapJobs.delete(week));
      recapJobs.set(week, job);
    }
    job
      .then((r) => (r ? json(r) : json({ error: 'no games found' }, 404)))
      .catch((e) => { console.error(`recap ${week} failed:`, String(e?.message ?? e)); json({ error: publicError(e) }, 502); });
    return;
  }
  if (url.pathname === '/api/scenarios') {
    if (!store.scenario) return json({ error: 'warming up' }, 503);
    // ~400 KB of JSON: serialize and gzip once per poll, not once per request.
    if (scenarioBody?.of !== store.scenario) { const raw = Buffer.from(JSON.stringify(store.scenario)); scenarioBody = { of: store.scenario, raw, gz: gzipSync(raw) }; }
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-cache', ...(gz ? { 'content-encoding': 'gzip' } : {}) });
    return res.end(gz ? scenarioBody.gz : scenarioBody.raw);
  }
  const logo = url.pathname.match(/^\/api\/logo\/(\d+)$/);
  if (logo) {
    getLogo(Number(logo[1]))
      .then((img) => {
        if (!img) { res.writeHead(404); return res.end(); }
        // The image comes from a URL a league member picked (it may be SVG): never let it run as a page on our origin.
        res.writeHead(200, { 'content-type': img.type, 'cache-control': 'public, max-age=43200', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox", 'content-disposition': 'inline; filename="logo"' });
        res.end(img.body);
      })
      .catch(() => { res.writeHead(502); res.end(); });
    return;
  }
  if (url.pathname === '/og.png') {
    if (!state) { res.writeHead(503); return res.end(); }
    try {
      if (!og || og.at !== state.updatedAt) og = { at: state.updatedAt, png: renderOg(state, WEB_DIR) };
      res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'public, max-age=300' });
      return res.end(og.png);
    } catch (e) {
      console.error('og render failed', e);
      res.writeHead(500); return res.end();
    }
  }
  if (url.pathname === '/healthz') {
    // Unhealthy (503) before the first successful poll or when ESPN hasn't answered for 30 minutes
    // (for example expired cookies), so Azure's health check and availability alerts notice.
    const fresh = !!state && Date.now() - state.updatedAt < STALE_MS;
    return json({ ok: fresh, updatedAt: state?.updatedAt ?? null, error: lastError }, fresh ? 200 : 503);
  }

  // Static files with SPA fallback.
  let rel: string;
  try { rel = decodeURIComponent(url.pathname); } catch { res.writeHead(400); return res.end(); }
  let file = join(WEB_DIR, rel);
  const inside = relative(WEB_DIR, file);
  // No escaping WEB_DIR (also via backslashes or drive letters on Windows), no dotfiles, no NUL or stream names.
  if (/[\0:]/.test(rel) || isAbsolute(inside) || inside.split(/[\\/]/).some((seg) => seg.startsWith('.'))) { res.writeHead(404); return res.end(); }
  if (!inside || !existsSync(file) || statSync(file).isDirectory()) file = join(WEB_DIR, 'index.html');
  if (!existsSync(file)) { res.writeHead(404); return res.end('Not built'); }
  const ext = extname(file);
  const immutable = file.startsWith(join(WEB_DIR, 'assets') + sep);
  res.writeHead(200, { 'content-type': TYPES[ext] ?? 'application/octet-stream', 'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache' });
  if (ext === '.html' && state) {
    // Link previews (iMessage, GroupMe, Slack...) read these tags; they carry the live odds.
    const base = siteBase(req);
    const desc = esc(ogSummary(state));
    const tags = [
      `<meta property="og:type" content="website" />`,
      `<meta property="og:site_name" content="Lunch Lads Playoffs" />`,
      `<meta property="og:title" content="Lunch Lads Playoffs: live odds" />`,
      `<meta property="og:description" content="${desc}" />`,
      `<meta property="og:url" content="${esc(base)}/" />`,
      `<meta property="og:image" content="${esc(base)}/og.png?v=${state.updatedAt}" />`,
      `<meta property="og:image:width" content="1200" />`,
      `<meta property="og:image:height" content="630" />`,
      `<meta name="twitter:card" content="summary_large_image" />`,
    ].join('\n    ');
    const html = readFileSync(file, 'utf8')
      .replace(/<meta name="description"[^>]*>/, () => `<meta name="description" content="${desc}" />\n    ${tags}`); // function form: no $-patterns from team names
    return res.end(html);
  }
  res.end(readFileSync(file));
}
const server = createServer((req, res) => {
  // A synchronous throw would otherwise reach the uncaughtException handler and leave this response hanging open.
  try { handle(req, res); } catch (e) {
    console.error('request failed:', String((e as any)?.message ?? e));
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
});
// Drop clients that trickle headers or bodies (slowloris).
server.headersTimeout = 15_000;
server.requestTimeout = 30_000;
server.listen(PORT, () => console.log(`listening on :${PORT}, data in ${DATA_DIR}`));

poll();
setInterval(poll, POLL_MS);

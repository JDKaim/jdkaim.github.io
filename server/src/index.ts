// HTTP server + 5-minute poller. Serves the built web app and a small JSON API.
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { buildState, makeStore } from './league.js';
import { buildRecap } from './recap.js';
import { ogSummary, renderOg } from './og.js';
import type { HistoryPoint, LeagueState, SwingEvent } from './types.js';

const PORT = Number(process.env.PORT ?? 8080);
const POLL_MS = Number(process.env.POLL_MINUTES ?? 5) * 60_000;
// App Service keeps /home across restarts; locally use ./data.
const DATA_DIR = process.env.DATA_DIR ?? (process.env.WEBSITE_SITE_NAME ? '/home/data' : resolve('data'));
const WEB_DIR = resolve(process.env.WEB_DIR ?? 'dist/web');

const cfg = {
  leagueId: process.env.LEAGUE_ID ?? '2119738',
  season: Number(process.env.SEASON ?? 2026),
  espnS2: process.env.ESPN_S2,
  swid: process.env.SWID,
};
if (!cfg.espnS2 || !cfg.swid) console.warn('ESPN_S2 / SWID not set: private leagues will fail to load.');

const store = makeStore(DATA_DIR);
const historyFile = join(DATA_DIR, 'history.json');
let og: { at: number; png: Buffer } | null = null;
let history: HistoryPoint[] = existsSync(historyFile) ? JSON.parse(readFileSync(historyFile, 'utf8')) : [];
let state: LeagueState | null = null;
let stateGz: Buffer | null = null;
let lastError: string | null = null;
let polling = false;
// Custom team logos live behind ESPN's login, so the server fetches them with the league cookies.
const logoSources = new Map<number, string>();
const logoCache = new Map<number, { at: number; type: string; body: Buffer }>();

async function getLogo(id: number) {
  const hit = logoCache.get(id);
  if (hit && Date.now() - hit.at < 12 * 3600_000) return hit;
  const src = logoSources.get(id);
  if (!src) return null;
  const headers: Record<string, string> = {};
  if (cfg.espnS2 && cfg.swid && new URL(src).hostname.endsWith('espn.com')) headers.cookie = `espn_s2=${cfg.espnS2}; SWID=${cfg.swid}`;
  const res = await fetch(src, { headers, signal: AbortSignal.timeout(15_000) });
  const type = (res.headers.get('content-type') ?? '').replace('image/jpg', 'image/jpeg');
  if (!res.ok || !type.startsWith('image/')) return null;
  const entry = { at: Date.now(), type, body: Buffer.from(await res.arrayBuffer()) };
  logoCache.set(id, entry);
  return entry;
}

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
    lastError = String(e?.message ?? e);
    console.error('poll failed:', lastError);
  } finally {
    polling = false;
  }
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.gz': 'application/gzip', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
};

createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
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
  if (url.pathname === '/api/history') return json(history);
  if (url.pathname === '/api/recap') {
    if (!state) return json({ error: 'warming up' }, 503);
    const week = Number(url.searchParams.get('week'));
    if (!Number.isInteger(week) || week < 1 || week >= state.currentScoringPeriod) return json({ error: 'no recap for that week yet' }, 404);
    buildRecap(cfg, store, week, state, history)
      .then((r) => (r ? json(r) : json({ error: 'no games found' }, 404)))
      .catch((e) => json({ error: String(e?.message ?? e) }, 502));
    return;
  }
  if (url.pathname === '/api/scenarios') return store.scenario ? json(store.scenario) : json({ error: 'warming up' }, 503);
  const logo = url.pathname.match(/^\/api\/logo\/(\d+)$/);
  if (logo) {
    getLogo(Number(logo[1]))
      .then((img) => {
        if (!img) { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'content-type': img.type, 'cache-control': 'public, max-age=43200' });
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
  if (url.pathname === '/healthz') return json({ ok: !!state, updatedAt: state?.updatedAt ?? null, error: lastError });

  // Static files with SPA fallback.
  const rel = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
  let file = join(WEB_DIR, rel);
  if (!file.startsWith(WEB_DIR) || !existsSync(file) || statSync(file).isDirectory()) file = join(WEB_DIR, 'index.html');
  if (!existsSync(file)) { res.writeHead(404); return res.end('Not built'); }
  const ext = extname(file);
  const immutable = file.includes(`${join(WEB_DIR, 'assets')}`);
  res.writeHead(200, { 'content-type': TYPES[ext] ?? 'application/octet-stream', 'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache' });
  if (ext === '.html' && state) {
    // Link previews (iMessage, GroupMe, Slack...) read these tags; they carry the live odds.
    const host = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? 'localhost');
    const proto = String(req.headers['x-forwarded-proto'] ?? (host.startsWith('localhost') ? 'http' : 'https')).split(',')[0];
    const base = `${proto}://${host}`;
    const esc = (x: string) => x.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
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
      .replace(/<meta name="description"[^>]*>/, `<meta name="description" content="${desc}" />\n    ${tags}`);
    return res.end(html);
  }
  res.end(readFileSync(file));
}).listen(PORT, () => console.log(`listening on :${PORT}, data in ${DATA_DIR}`));

poll();
setInterval(poll, POLL_MS);

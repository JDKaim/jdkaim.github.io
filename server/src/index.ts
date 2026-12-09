// HTTP server + 5-minute poller. Serves the built web app and a small JSON API.
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { buildState, makeStore } from './league.js';
import type { HistoryPoint, LeagueState } from './types.js';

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
let history: HistoryPoint[] = existsSync(historyFile) ? JSON.parse(readFileSync(historyFile, 'utf8')) : [];
let state: LeagueState | null = null;
let stateGz: Buffer | null = null;
let lastError: string | null = null;
let polling = false;

function record(s: LeagueState) {
  const pt: HistoryPoint = { t: s.updatedAt, title: {}, toilet: {}, games: {} };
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
    state = s;
    stateGz = gzipSync(JSON.stringify(s));
    record(s);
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
  '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
};

createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  const gz = /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''));
  const json = (body: unknown, status = 200) => {
    const buf = Buffer.from(JSON.stringify(body));
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-cache', ...(gz ? { 'content-encoding': 'gzip' } : {}) });
    res.end(gz ? gzipSync(buf) : buf);
  };
  if (url.pathname === '/api/state') {
    if (!state || !stateGz) return json({ error: lastError ?? 'warming up' }, 503);
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-cache', ...(gz ? { 'content-encoding': 'gzip' } : {}) });
    return res.end(gz ? stateGz : JSON.stringify(state));
  }
  if (url.pathname === '/api/history') return json(history);
  if (url.pathname === '/healthz') return json({ ok: !!state, updatedAt: state?.updatedAt ?? null, error: lastError });

  // Static files with SPA fallback.
  const rel = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
  let file = join(WEB_DIR, rel);
  if (!file.startsWith(WEB_DIR) || !existsSync(file) || statSync(file).isDirectory()) file = join(WEB_DIR, 'index.html');
  if (!existsSync(file)) { res.writeHead(404); return res.end('Not built'); }
  const ext = extname(file);
  const immutable = file.includes(`${join(WEB_DIR, 'assets')}`);
  res.writeHead(200, { 'content-type': TYPES[ext] ?? 'application/octet-stream', 'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache' });
  res.end(readFileSync(file));
}).listen(PORT, () => console.log(`listening on :${PORT}, data in ${DATA_DIR}`));

poll();
setInterval(poll, POLL_MS);

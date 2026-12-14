// One-shot publish: poll ESPN, simulate, and write everything the static site reads.
//   node dist/server/publish.js [--out dist/web] [--site https://www.jdkaim.com/playoffs]
// Writes <out>/data/{state,history,scenarios,meta}.json, recap-<week>.json and og.png, and, when <out>/index.html
// exists (a production build), bakes the link-preview tags and the content security policy into it.
// DATA_DIR (default ./data) keeps what has to outlive a run: odds history, built recaps and completed box scores.
// In CI it is carried between runs by the Actions cache; anything missing there is seeded from the live site.
import { buildWeek, indexPlayers, WEEK_V, type WeekArchive, type WeekPlays } from './weeks.js';
import { buildStartSit, type StartSit } from './startsit.js';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { buildState, makeStore } from './league.js';
import { buildRecap } from './recap.js';
import { snapName } from './ours.js';
import { buildScorecard, freezePregame, type Pregame } from './scorecard.js';
import { ogSummary, renderOg, settled } from './og.js';
import { stopSimulationWorker } from './worker.js';
import { buildReview, REVIEW_V } from './review.js';
import { buildShares, writeShares } from './share.js';
import type { SeasonReview } from './types.js';
import { fetchActivity, fetchDraft, fetchPoolRanks, fetchRosters, fetchSettings, fetchTransactions } from './espn.js';
import type { HistoryPoint, LeagueState, SwingEvent } from './types.js';

const { values: args } = parseArgs({ options: { out: { type: 'string' }, site: { type: 'string' } } });
const OUT_DIR = resolve(args.out ?? process.env.OUT_DIR ?? 'dist/web');
const DATA_OUT = join(OUT_DIR, 'data');
const DATA_DIR = resolve(process.env.DATA_DIR ?? 'data');
// Source assets (bundled logos, preview background and font), read from the repo rather than the build.
const ASSETS_DIR = resolve(process.env.ASSETS_DIR ?? 'web/public');
// Public URL of the site, for link-preview tags and for seeding history and recaps from the live copy.
const SITE_URL = (args.site ?? process.env.SITE_URL ?? '').replace(/\/+$/, '');
const HISTORY_CAP = 6000;

const cfg = {
  leagueId: process.env.LEAGUE_ID ?? '2119738',
  season: Number(process.env.SEASON ?? 2026),
  espnS2: process.env.ESPN_S2,
  swid: process.env.SWID,
};

/** Fetches a file from the live site: its body, null if it isn't there (404), or throws if the site can't be read. */
async function fromSite(path: string): Promise<string | null> {
  if (!SITE_URL) return null;
  const r = await fetch(`${SITE_URL}/${path}?v=${Date.now()}`, { signal: AbortSignal.timeout(20_000) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`${SITE_URL}/${path}: HTTP ${r.status}`);
  if (Number(r.headers.get('content-length') ?? 0) > 8_000_000) throw new Error(`${SITE_URL}/${path}: too large`);
  const body = await r.text();
  if (body.length > 8_000_000) throw new Error(`${SITE_URL}/${path}: too large`);
  return body;
}

const parseOr = <T>(body: string, fallback: T): T => { try { return JSON.parse(body); } catch { return fallback; } };
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
/** A past week's archive read back from the cache or the live site: the shape the pages rely on. */
function validArchive(v: WeekArchive) {
  return Array.isArray(v.matchups) && Array.isArray(v.nflGames) && v.matchups.every((m) => isObj(m) && typeof m.id === 'string' && /^[\w-]{1,40}$/.test(m.id) && Number.isInteger(m.homeId)
    && isObj(m.boxes) && Object.values(m.boxes).every((l) => Array.isArray(l) && l.every((b) => isObj(b) && Array.isArray(b.starters) && Array.isArray(b.bench)
      && [...b.starters, ...b.bench].every((p) => isObj(p) && Number.isInteger(p.id) && typeof p.name === 'string' && Number.isFinite(p.points)))));
}
const validPlays = (v: unknown): WeekPlays | null => (isObj(v) && isObj(v.byPlayer) && isObj(v.defense) && Object.values(v.byPlayer).every(Array.isArray) ? v as unknown as WeekPlays : null);
const readJson = <T>(file: string): T | null => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null);
const round3 = (x: number) => Math.round(x * 1000) / 1000;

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
    let best: SwingEvent | null = null, bestMag = 0;
    for (const teamId of [m.homeId, m.awayId]) {
      const now = m.boxes?.[teamId]?.at(-1);
      const then = before.boxes?.[teamId]?.find((b) => b.scoringPeriod === now?.scoringPeriod);
      if (!now || !then) continue;
      for (const p of now.starters) {
        const prevP = then.starters.find((q) => q.id === p.id);
        const added = p.points - (prevP?.points ?? 0);
        // A D/ST's points-allowed tier moves with every opponent score, so judge it by the change in its expected
        // final (what the sim used), not by ESPN's running total.
        const moved = p.pos === 'D/ST' && p.oursLive != null && prevP?.oursLive != null ? p.oursLive - prevP.oursLive : added;
        // Credit the player whose points moved the needle in the direction of the swing.
        const helps = (teamId === m.homeId ? 1 : -1) * Math.sign(delta) * moved;
        if (helps > 0 && (!best || Math.abs(moved) > bestMag)) {
          bestMag = Math.abs(moved);
          best = { t: s.updatedAt, matchupId: m.id, wp: m.homeWinProb, delta, playerId: p.id, name: p.name, points: Math.round(added * 10) / 10, teamId };
        }
      }
    }
    if (best) events.push(best);
  }
  return events;
}

/**
 * Until the Dec 13 D/ST fix (commit cd4d233), ESPN's points-allowed tier moves (a shutout bonus at kickoff, lost as
 * the opponent scored) were credited to D/STs as big plays. Keeps a pre-fix D/ST swing only if a real defensive play
 * worth 2+ points happened in that interval. Idempotent; only touches points before the fix.
 */
const DST_FIX_AT = Date.UTC(2026, 11, 14, 3, 15);
function dropTierSwings(history: HistoryPoint[], plays: Record<number, { role?: string; pts?: number; wc?: number }[]> | null | undefined) {
  if (!plays) return;
  for (let i = 0; i < history.length; i++) {
    const h = history[i];
    if (!h.events || h.t >= DST_FIX_AT) continue;
    const from = history[i - 1]?.t ?? 0;
    h.events = h.events.filter((e) => !/ D\/ST$/.test(e.name)
      || (plays[e.playerId] ?? []).some((x) => x.role === 'defense' && (x.pts ?? 0) >= 2 && (x.wc ?? 0) > from && (x.wc ?? 0) <= h.t));
    if (!h.events.length) delete h.events;
  }
}

/** Appends this poll to the odds history unless nothing moved (quiet weekdays), keeping the file small. */
function record(history: HistoryPoint[], s: LeagueState, prev: LeagueState | null): HistoryPoint[] {
  const pt: HistoryPoint = { t: s.updatedAt, title: {}, toilet: {}, games: {} };
  const ev = swings(prev, s);
  if (ev.length) pt.events = ev;
  for (const o of s.sim.teams) {
    if (o.title > 0) pt.title[o.teamId] = round3(o.title);
    if (o.toiletLoser > 0) pt.toilet[o.teamId] = round3(o.toiletLoser);
  }
  for (const m of s.matchups) if (m.homeWinProb != null && m.status !== 'upcoming') pt.games[m.id] = round3(m.homeWinProb);
  const last = history.at(-1);
  if (last && JSON.stringify({ ...last, t: 0 }) === JSON.stringify({ ...pt, t: 0 })) return history;
  return [...history, pt].slice(-HISTORY_CAP);
}

/**
 * Custom team logos uploaded to ESPN sit behind its login even for public leagues, so the site uses the copies saved
 * in web/public/logos while ESPN's URL for them is unchanged. Other https logos (ESPN's CDN, or a link to another
 * site) load directly; the page shows the team's initials when one fails.
 */
function staticLogos(s: LeagueState) {
  let bundled: Record<string, { src: string; file: string }> = {};
  try { bundled = JSON.parse(readFileSync(join(ASSETS_DIR, 'logos', 'manifest.json'), 'utf8')); } catch { /* none */ }
  for (const t of s.teams) {
    const b = bundled[String(t.id)];
    if (t.logo && b?.src === t.logo && /^\d+\.(png|jpg|gif|webp)$/.test(b.file)) t.logo = `logos/${b.file}`;
    else if (/^https:\/\/mystique-api\.fantasy\.espn\.com\//.test(t.logo)) {
      console.log(`team ${t.id}: uploaded logo ${t.logo} isn't bundled; showing initials (refresh web/public/logos)`);
      t.logo = '';
    } else if (!/^https:\/\//.test(t.logo)) t.logo = '';
  }
}

const CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self'", "img-src 'self' https:",
  "connect-src 'self' https://raw.githubusercontent.com", "object-src 'none'", "base-uri 'none'", "form-action 'none'",
].join('; ');
const esc = (x: string) => x.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Bakes the live odds into the preview tags (iMessage, GroupMe, Slack...) and adds the CSP. */
function writeIndex(s: LeagueState) {
  const file = join(OUT_DIR, 'index.html');
  if (!existsSync(file)) return;
  const base = SITE_URL || 'http://localhost:4173';
  const desc = esc(ogSummary(s));
  const tags = [
    `<meta http-equiv="Content-Security-Policy" content="${CSP}" />`,
    `<meta name="description" content="${desc}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="Lunch Lads Playoffs" />`,
    `<meta property="og:title" content="Lunch Lads Playoffs: live odds" />`,
    `<meta property="og:description" content="${desc}" />`,
    `<meta property="og:url" content="${esc(base)}/" />`,
    `<meta property="og:image" content="${esc(base)}/data/og.png?v=${s.updatedAt}" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
  ].join('\n    ');
  // A rerun on the same build swaps the block written last time (it holds the description tag) back to a plain tag.
  const html = readFileSync(file, 'utf8').replace(/<!-- live -->[\s\S]*?<!-- \/live -->/, '<meta name="description" content="" />');
  if (!/<meta name="description"[^>]*>/.test(html)) throw new Error('index.html has no description tag to replace');
  // Function form: no $-patterns from team names.
  writeFileSync(file, html.replace(/<meta name="description"[^>]*>/, () => `<!-- live -->\n    ${tags}\n    <!-- /live -->`));
}

async function main() {
  mkdirSync(DATA_DIR, { recursive: true });
  mkdirSync(DATA_OUT, { recursive: true });
  if (!cfg.espnS2 || !cfg.swid) console.log('ESPN_S2 / SWID not set: reading the league as public.');

  // History and the previous state carry over between runs. A site that can't be read stops the run rather
  // than starting the history over.
  const historyFile = join(DATA_DIR, 'history.json');
  let history = readJson<HistoryPoint[]>(historyFile);
  if (!history) {
    const live = await fromSite('data/history.json');
    history = live ? JSON.parse(live) : [];
    if (!Array.isArray(history)) throw new Error(`${SITE_URL}/data/history.json is not a history list`);
    console.log(live ? `history seeded from the site (${history!.length} points)` : 'no history yet: starting fresh');
  }
  const prevFile = join(DATA_DIR, 'state.json');
  let prev = readJson<LeagueState>(prevFile);
  if (!prev) { const live = await fromSite('data/state.json').catch(() => null); prev = live ? parseOr<LeagueState | null>(live, null) : null; }
  if (prev && !Array.isArray(prev.matchups)) prev = null;

  // Our projections as of each kickoff, and each game's pregame odds (for the scorecard): carried like the history,
  // seeded from the site if missing. Both are checked entry by entry when read.
  const pregameName = `pregame-${cfg.season}.json`;
  for (const name of [snapName(cfg.season), pregameName]) {
    if (existsSync(join(DATA_DIR, name))) continue;
    const live = await fromSite(`data/${name}`).catch(() => null);
    const v = live ? parseOr<unknown>(live, null) : null;
    if (v && typeof v === 'object' && !Array.isArray(v)) { writeFileSync(join(DATA_DIR, name), live!); console.log(`${name} seeded from the site`); }
  }

  const t0 = Date.now();
  const store = makeStore(DATA_DIR);
  const s = await buildState(cfg, store);
  staticLogos(s);
  history = record(history!, s, prev);
  dropTierSwings(history, store.plays?.byPlayer as any);
  console.log(`poll ok in ${Date.now() - t0}ms (sim ${s.sim.ms}ms, ${s.sim.runs} runs)`);

  // Once the title and the Toilet Bowl are decided the final week is finished too, even though ESPN's week
  // counter stays on it.
  const done = settled(s);
  s.seasonOver = done.champ != null && done.toiletLoser != null;
  const finalWeek = Math.max(...s.matchups.flatMap((m) => m.scoringPeriods), s.currentScoringPeriod - 1);
  s.lastRecapWeek = s.seasonOver ? Math.max(s.currentScoringPeriod - 1, Math.min(s.currentScoringPeriod, finalWeek)) : s.currentScoringPeriod - 1;

  // Recaps for every finished week: built once, then reused from the cache or the live site.
  const recapWeeks: number[] = [];
  const recapBodies: unknown[] = [];
  for (let week = 1; week <= s.lastRecapWeek; week++) {
    const name = `recap-${week}.json`;
    const cached = join(DATA_DIR, name);
    let body = existsSync(cached) ? readFileSync(cached, 'utf8') : await fromSite(`data/${name}`).catch(() => null);
    // Republished as is and cached for good, so take only a recap for this week (not an error page or anything else).
    if (body && parseOr<{ week?: unknown } | null>(body, null)?.week !== week) body = null;
    if (!body) {
      const r = await buildRecap(cfg, store, week, s, history);
      if (!r) continue;
      body = JSON.stringify(r);
      console.log(`recap ${week} built`);
    }
    writeFileSync(cached, body);
    writeFileSync(join(DATA_OUT, name), body);
    recapWeeks.push(week);
    recapBodies.push(parseOr<unknown>(body, null));
  }

  // Past weeks (box scores, NFL finals, plays): each finished week is built once, then reused from the cache or
  // the live site. Building is capped per run so a cold start doesn't hold up the refresh.
  const archived: number[] = [];
  const archives: WeekArchive[] = [];
  try {
    const t0 = Date.now();
    let built = 0;
    const rec = new Map<number, [number, number, number]>(); // regular-season W-L-T so far
    let recOk = true; // false once a week is missing, so later records aren't undercounted
    for (let week = 1; week <= s.lastRecapWeek; week++) {
      const wf = join(DATA_DIR, `week-${cfg.season}-${week}.json`), pf = join(DATA_DIR, `weekplays-${cfg.season}-${week}.json`);
      const ok = (body: string | null) => { const v = body ? parseOr<WeekArchive | null>(body, null) : null; return v && v.v === WEEK_V && v.week === week && v.season === cfg.season && validArchive(v) ? v : null; };
      let arch = existsSync(wf) ? ok(readFileSync(wf, 'utf8')) : null;
      let plays: WeekPlays | null = arch && existsSync(pf) ? validPlays(parseOr<unknown>(readFileSync(pf, 'utf8'), null)) : null;
      let keep = true; // cache it (a week built from a failed fetch is published but built again next run)
      if ((!arch || !plays) && Date.now() - t0 < 4 * 60_000) {
        const site = await fromSite(`data/week-${week}.json`).catch(() => null);
        // A week published from an incomplete build is rebuilt rather than taken from the site.
        const sa = ok(site);
        if (sa && (sa as WeekArchive & { complete?: boolean }).complete !== false) {
          const [bp, bd] = await Promise.all([fromSite(`data/plays-${week}.json`).catch(() => null), fromSite(`data/defense-${week}.json`).catch(() => null)]);
          const vp = bp && bd ? validPlays({ byPlayer: parseOr<unknown>(bp, null), defense: parseOr<unknown>(bd, null) }) : null;
          if (vp) { arch = sa; plays = vp; }
        }
      }
      if ((!arch || !plays) && built < 8 && Date.now() - t0 < 3 * 60_000) {
        const r = await buildWeek(cfg, store, week, s).catch((e) => { console.warn(`week ${week} not built:`, (e as Error).message); return null; });
        if (r) { arch = r.archive; plays = r.plays; keep = r.complete; built++; console.log(`week ${week} archived${r.complete ? '' : ' (incomplete; retried next run)'}`); }
      }
      if (!arch || !plays) { recOk = false; continue; }
      if (keep) {
        writeFileSync(wf, JSON.stringify(arch));
        writeFileSync(pf, JSON.stringify(plays));
        // The week's parsed NFL games aren't needed once it's archived.
        for (const f of readdirSync(DATA_DIR)) if (f.startsWith(`pbp-${cfg.season}-${week}-`)) rmSync(join(DATA_DIR, f), { force: true });
      }
      for (const m of arch.matchups) if (m.bracket === 'regular' && m.awayId != null) for (const [t, mine, theirs] of [[m.homeId, m.homePoints, m.awayPoints], [m.awayId, m.awayPoints, m.homePoints]]) {
        const r = rec.get(t) ?? [0, 0, 0];
        r[mine > theirs ? 0 : mine < theirs ? 1 : 2]++;
        rec.set(t, r);
      }
      writeFileSync(join(DATA_OUT, `week-${week}.json`), JSON.stringify({ ...arch, complete: keep, records: recOk && week < 14 ? Object.fromEntries([...rec].map(([t, r]) => [t, [...r]])) : undefined }));
      // When the live week is also finished, its live plays files (written below) stand in for these.
      if (week !== store.plays?.sp) {
        writeFileSync(join(DATA_OUT, `plays-${week}.json`), JSON.stringify(plays.byPlayer));
        writeFileSync(join(DATA_OUT, `defense-${week}.json`), JSON.stringify(plays.defense));
      }
      archived.push(week);
      archives.push(arch);
    }
    writeFileSync(join(DATA_OUT, 'player-weeks.json'), JSON.stringify(indexPlayers(archives)));
  } catch (e) {
    console.warn('past weeks skipped:', (e as Error).message);
  }

  const meta = {
    updatedAt: s.updatedAt,
    weeks: archived,
    gameWindows: s.gameWindows ?? [],
    seasonOver: s.seasonOver,
    recaps: recapWeeks,
  };
  writeFileSync(historyFile, JSON.stringify(history));
  writeFileSync(prevFile, JSON.stringify(s));
  writeFileSync(join(DATA_OUT, 'state.json'), JSON.stringify(s));
  writeFileSync(join(DATA_OUT, 'history.json'), JSON.stringify(history));
  writeFileSync(join(DATA_OUT, 'scenarios.json'), JSON.stringify(store.scenario ?? null));
  writeFileSync(join(DATA_OUT, 'spreads.json'), JSON.stringify(store.spreads ?? null));
  // This week's plays for the player pages' game view.
  if (store.plays) writeFileSync(join(DATA_OUT, `plays-${store.plays.sp}.json`), JSON.stringify(store.plays.byPlayer));
  if (store.plays) writeFileSync(join(DATA_OUT, `defense-${store.plays.sp}.json`), JSON.stringify(store.plays.defense));
  // Player outlooks, one file per scoring period, so a player page downloads only the week it shows.
  const sps = [...new Set((store.outlook ?? []).map((p) => p.sp))];
  for (const sp of sps) writeFileSync(join(DATA_OUT, `players-${sp}.json`), JSON.stringify(store.outlook!.filter((p) => p.sp === sp)));
  // How our projections and odds did against ESPN's (best effort: the site works without it).
  try {
    const pregame = freezePregame(readJson<unknown>(join(DATA_DIR, pregameName)), s);
    writeFileSync(join(DATA_DIR, pregameName), JSON.stringify(pregame));
    writeFileSync(join(DATA_OUT, pregameName), JSON.stringify(pregame));
    if (store.snap) {
      writeFileSync(join(DATA_OUT, snapName(cfg.season)), JSON.stringify(store.snap));
      writeFileSync(join(DATA_OUT, 'scorecard.json'), JSON.stringify(buildScorecard(s, pregame, store.snap)));
    }
  } catch (e) {
    console.warn('scorecard skipped:', (e as Error).message);
  }
  // The season review (trades, pickups, draft): rebuilt every 6 hours or when a week finishes, else republished.
  let review: SeasonReview | null = null;
  try {
    const name = `review-${cfg.season}.json`, file = join(DATA_DIR, name);
    let body = existsSync(file) ? readFileSync(file, 'utf8') : await fromSite(`data/${name}`).catch(() => null);
    const old = body ? parseOr<{ built?: number; through?: number; season?: number; v?: number } | null>(body, null) : null;
    const through = s.currentScoringPeriod - 1;
    if (!old || old.v !== REVIEW_V || old.season !== cfg.season || old.through !== through || Date.now() - (old.built ?? 0) > 6 * 3600_000) {
      const r = await buildReview({
        settings: () => fetchSettings(cfg), draft: () => fetchDraft(cfg), transactions: (sp) => fetchTransactions(cfg, sp),
        rosters: (sp) => fetchRosters(cfg, sp), pool: () => fetchPoolRanks(cfg, s.currentScoringPeriod), activity: () => fetchActivity(cfg),
      }, DATA_DIR, cfg.season, s.currentScoringPeriod);
      body = JSON.stringify(r);
      console.log(`review built: ${r.trades.length} trades, ${r.pickups.length} pickups`);
    }
    writeFileSync(file, body!);
    writeFileSync(join(DATA_OUT, name), body!);
    review = parseOr<SeasonReview | null>(body!, null);
  } catch (e) {
    console.warn('review skipped:', (e as Error).message);
  }
  // Start/sit accuracy for the season, from the recaps.
  let startSit: StartSit | null = null;
  try {
    startSit = buildStartSit(recapBodies);
    if (startSit) writeFileSync(join(DATA_OUT, 'startsit.json'), JSON.stringify(startSit));
  } catch (e) {
    console.warn('start/sit skipped:', (e as Error).message);
  }
  // Share pages with their own link previews (a matchup, a trade, a big game).
  try {
    const t1 = Date.now();
    const shares = buildShares({ s, review, startSit, recaps: recapBodies, history: history!, plays: store.plays?.byPlayer ?? null });
    const r = await writeShares(shares, OUT_DIR, join(DATA_DIR, 'share'), SITE_URL || 'http://localhost:4173', ASSETS_DIR, CSP);
    console.log(`share pages: ${shares.length} (${r.drawn} pictures drawn, ${r.fetched} fetched, in ${Date.now() - t1}ms)`);
  } catch (e) {
    console.warn('share pages skipped:', (e as Error).message);
  }
  writeFileSync(join(DATA_OUT, 'meta.json'), JSON.stringify(meta));
  writeFileSync(join(DATA_OUT, 'og.png'), renderOg(s, ASSETS_DIR));
  writeIndex(s);
  console.log(`published to ${OUT_DIR}: ${history.length} history points, recaps ${recapWeeks.join(',') || 'none'}${meta.seasonOver ? ', season over' : ''}`);
}

try {
  await main();
} finally {
  stopSimulationWorker();
}

import { useEffect, useState } from 'preact/hooks';
import type { HistoryPoint, LeagueState, Matchup, PlayerOutlook, Recap, RecapGame, Team } from '../../server/src/types';

export type { HistoryPoint, LeagueState, Matchup, PlayerOutlook, Recap, RecapGame, Team };
import type { PlayerWeeks, WeekArchive } from '../../server/src/weeks';

/** Link to a player's outlook page (fill-ins and unknown ids get none). */
export const playerHref = (id: number, week?: number) => (week ? `#/player/${id}/${week}` : `#/player/${id}`);

const REFRESH_MS = 60_000;

/**
 * Fresh data is pushed to the repo's live-data branch on every refresh (GitHub's file host allows any site to read
 * it, cached up to 5 minutes); GitHub Pages carries a copy redeployed about hourly. Each check reads both tiny
 * meta.json files and uses whichever copy is newer, so a stuck or missing copy never freezes the site.
 */
const LIVE = 'https://raw.githubusercontent.com/JDKaim/jdkaim.github.io/live-data/';
let fromLive = false;

/** A published data file. The query, new every minute, gets past browser and CDN caches. */
export const dataUrl = (file: string, v: number = Math.floor(Date.now() / REFRESH_MS)) => `${fromLive ? LIVE : 'data/'}${file}?v=${v}`;

async function newestMeta(): Promise<number | null> {
  const read = (url: string) => fetch(url).then((r) => (r.ok ? r.json() : null)).then((m) => (Number.isFinite(m?.updatedAt) ? (m.updatedAt as number) : null)).catch(() => null);
  const v = Math.floor(Date.now() / REFRESH_MS);
  const [live, pages] = await Promise.all([read(`${LIVE}meta.json?v=${v}`), read(`data/meta.json?v=${v}`)]);
  fromLive = live != null && (pages == null || live > pages);
  return fromLive ? live : pages;
}

/**
 * Checks for new data every minute. The data is republished every few minutes during NFL games and hourly
 * otherwise, so each check reads only the tiny meta.json; state and history (~150 KB and growing) are fetched
 * when its timestamp changes, under a query tied to that timestamp so cached copies are reused.
 */
export function useLeague() {
  const [state, setState] = useState<LeagueState | null>(null);
  const [history, setHistory] = useState<HistoryPoint[]>([]);
  const [error, setError] = useState<string | null>(null);
  // Re-renders every check, so "updated 5 min ago" and the stale banner keep up when nothing new arrives.
  const [, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    let loaded = 0;
    const load = async () => {
      try {
        const v = await newestMeta();
        if (v == null || v !== loaded) {
          const [s, h] = await Promise.all([fetch(dataUrl('state.json', v ?? undefined)), fetch(dataUrl('history.json', v ?? undefined))]);
          if (!s.ok) throw new Error(`HTTP ${s.status}`);
          const data: LeagueState = await s.json();
          const hist = h.ok ? await h.json() : [];
          if (!alive) return;
          loaded = data.updatedAt;
          setState(data); setHistory(hist);
        }
        if (alive) { setError(null); setTick((x) => x + 1); }
      } catch (e: any) {
        if (alive) setError(String(e?.message ?? e));
      }
    };
    load();
    const t = setInterval(load, REFRESH_MS);
    const onVis = () => document.visibilityState === 'visible' && load();
    document.addEventListener('visibilitychange', onVis);
    return () => { alive = false; clearInterval(t); document.removeEventListener('visibilitychange', onVis); };
  }, []);
  return { state, history, error };
}

export function useRoute() {
  const [hash, setHash] = useState(location.hash || '#/');
  useEffect(() => {
    const on = () => { setHash(location.hash || '#/'); window.scrollTo(0, 0); };
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return hash.replace(/^#/, '').split('/').filter(Boolean);
}

export const pct = (p: number | null | undefined, digits?: number) => {
  if (p == null) return '–';
  const v = p * 100;
  if (v > 0 && v < 0.5) return '<1%';
  if (v < 100 && v >= 99.5) return '>99%';
  const d = digits ?? (v < 10 && v > 0 ? 1 : 0);
  return `${v.toFixed(d)}%`;
};

/** The other side of a two-way chance, rounded so the pair adds to 100% (65% / 35%, not 65% / 36%). */
export const pctRest = (p: number | null | undefined) => {
  if (p == null) return '–';
  const left = pct(p), right = pct(1 - p);
  return /^\d+%$/.test(left) && /^\d+%$/.test(right) ? `${100 - parseInt(left, 10)}%` : right;
};

/** Fair American odds, rounded to the nearest 10. */
export function american(p: number): string {
  if (p <= 0) return 'OFF';
  if (p >= 1) return 'LOCK';
  const raw = p >= 0.5 ? (-100 * p) / (1 - p) : (100 * (1 - p)) / p;
  const r = Math.round(raw / 10) * 10;
  // A true minus sign keeps negative and positive lines the same width.
  return r > 0 ? `+${r.toLocaleString()}` : `\u2212${(-r).toLocaleString()}`;
}

export const pts = (x: number) => x.toFixed(1);

/** ESPN's projected total for a team in a matchup (live: points plus the unplayed share), when every week has a box score. */
export function espnTotal(m: Matchup, teamId: number | null): number | null {
  if (teamId == null) return null;
  const list = m.boxes?.[teamId] ?? [];
  if (!list.length || list.length !== m.scoringPeriods.length) return null;
  return list.reduce((a, b) => a + b.projected, 0);
}

export function ago(t: number) {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
}

/** League members are on Pacific time, so every time on the site is shown in PT and says so. */
export const kickoff = (t: number) =>
  new Date(t).toLocaleString('en-US', { timeZone: 'America/Los_Angeles', weekday: 'short', hour: 'numeric', minute: '2-digit' }).replace(':00', '') + ' PT';

/** Short team names for tight spots (tiles, sublines, chart labels). */
const SHORT: Record<number, string> = { 1: 'Daktator', 3: 'Ladd', 4: 'Njigbas', 5: 'Kart', 7: 'Hoops', 8: 'Penix', 9: 'Flowers', 10: 'drake london', 12: 'Punishment', 14: 'Ra and roll', 15: 'robolx', 16: 'Trailer Park' };
export function shortName(t: Team | undefined) {
  if (!t) return 'TBD';
  if (SHORT[t.id]) return SHORT[t.id];
  const n = t.name.replace(/^the\s+/i, '');
  return n.length <= 12 ? n : n.split(/\s+/).at(-1)!;
}

export function teamMap(s: LeagueState) {
  return new Map(s.teams.map((t) => [t.id, t]));
}

export function weekLabel(mp: number) {
  return mp === 14 ? 'Week 14' : mp === 15 ? 'Week 15' : mp === 16 ? 'Weeks 16–17' : `Week ${mp}`;
}

export function roundName(s: LeagueState) {
  const mp = s.currentMatchupPeriod;
  return mp <= 14 ? 'Quarterfinals' : mp === 15 ? 'Semifinals' : 'Championship';
}

// ---- Past weeks (built once per finished week; see server/src/weeks.ts) ----
export type { PlayerWeeks, WeekArchive };

/** Finished weeks: 1 through the last recap week. */
export const pastWeeks = (s: LeagueState) => Array.from({ length: Math.max(0, s.lastRecapWeek ?? s.currentScoringPeriod - 1) }, (_, i) => i + 1);
/** Version for files that only change when a week is added: refetched at most hourly. */
const archiveV = (s: LeagueState) => Math.floor(s.updatedAt / 3600_000) * 100 + (s.lastRecapWeek ?? 0);

const weekCache = new Map<string, Promise<WeekArchive | null>>();
export function loadWeekArchive(s: LeagueState, week: number) {
  const key = `${week}:${archiveV(s)}`;
  if (!weekCache.has(key)) weekCache.set(key, fetch(dataUrl(`week-${week}.json`, archiveV(s))).then((r) => (r.ok ? r.json() : null)).catch(() => { weekCache.delete(key); return null; }));
  return weekCache.get(key)!;
}
/** One finished week's matchups with box scores (undefined while loading, null if there's none). */
export function useWeekArchive(s: LeagueState, week: number | null) {
  const [got, setGot] = useState<{ week: number | null; a: WeekArchive | null | undefined }>({ week, a: undefined });
  useEffect(() => {
    let alive = true;
    if (week == null) { setGot({ week, a: null }); return; }
    setGot({ week, a: undefined });
    loadWeekArchive(s, week).then((a) => alive && setGot({ week, a }));
    return () => { alive = false; };
  }, [week, archiveV(s)]);
  return got.week === week ? got.a : undefined;
}

let pwCache: { v: number; p: Promise<PlayerWeeks> } | null = null;
/** Every player's past weeks (week, fantasy team, matchup, points, projection, started). */
export function usePlayerWeeks(s: LeagueState) {
  const [pw, setPw] = useState<PlayerWeeks | null>(null);
  useEffect(() => {
    const v = archiveV(s);
    if (!pwCache || pwCache.v !== v) pwCache = { v, p: fetch(dataUrl('player-weeks.json', v)).then((r) => (r.ok ? r.json() : {})).catch(() => ({})) };
    let alive = true;
    pwCache.p.then((x) => alive && setPw(x));
    return () => { alive = false; };
  }, [archiveV(s)]);
  return pw;
}
/** The archive version, for loading a past week's plays. */
export const pastV = archiveV;

/** The team a visitor follows (stored on their device only). Their team is highlighted in green everywhere. */
const FOLLOW_KEY = 'llp-follow';
export function getFollow(): number | null {
  try { const v = Number(localStorage.getItem(FOLLOW_KEY)); return Number.isInteger(v) && v > 0 ? v : null; } catch { return null; }
}
export function setFollow(id: number | null) {
  try { if (id == null) localStorage.removeItem(FOLLOW_KEY); else localStorage.setItem(FOLLOW_KEY, String(id)); } catch { /* private mode */ }
  dispatchEvent(new Event('llp-follow'));
}
export function useFollow(): number | null {
  const [id, setId] = useState(getFollow);
  useEffect(() => {
    const on = () => setId(getFollow());
    addEventListener('llp-follow', on); addEventListener('storage', on);
    return () => { removeEventListener('llp-follow', on); removeEventListener('storage', on); };
  }, []);
  return id;
}
/** The followed team's matchup in the current scoring period, if it has one. */
export function currentMatchupOf(s: LeagueState, id: number | null): Matchup | undefined {
  if (id == null) return undefined;
  return s.matchups.find((m) => m.scoringPeriods.includes(s.currentScoringPeriod) && (m.homeId === id || m.awayId === id));
}

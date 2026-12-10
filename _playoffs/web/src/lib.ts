import { useEffect, useState } from 'preact/hooks';
import type { HistoryPoint, LeagueState, Matchup, PlayerOutlook, Recap, RecapGame, Team } from '../../server/src/types';

export type { HistoryPoint, LeagueState, Matchup, PlayerOutlook, Recap, RecapGame, Team };

/** Link to a player's outlook page (fill-ins and unknown ids get none). */
export const playerHref = (id: number) => `#/player/${id}`;

const REFRESH_MS = 60_000;

/** A published data file. The query, new every minute, gets past browser and CDN caches. */
export const dataUrl = (file: string, v: number = Math.floor(Date.now() / REFRESH_MS)) => `data/${file}?v=${v}`;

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
        const m = await fetch(dataUrl('meta.json'));
        const v: number | null = m.ok ? (await m.json()).updatedAt ?? null : null;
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

export const kickoff = (t: number) =>
  new Date(t).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' });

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

// Builds the full LeagueState: fetch, normalize, simulate.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fetchBoxScores, fetchLeague, fetchProSchedule, fetchRosters, fetchScoreboard, type EspnConfig } from './espn.js';
import {
  addDist, boxDist, futureDist, parsePro, parseScoreboard, parseTeams, teamBox, winProb,
  type Ctx, type Dist, type ProTeam,
} from './model.js';
import { simulate } from './sim.js';
import type { Bracket, LeagueState, Matchup, TeamBox } from './types.js';

export interface Store {
  dataDir: string;
  pro?: { at: number; map: Map<number, ProTeam> };
  boxCache: Map<string, any[]>; // `${mp}:${sp}` -> schedule entries (completed scoring periods only)
}

export function makeStore(dataDir: string): Store {
  mkdirSync(dataDir, { recursive: true });
  return { dataDir, boxCache: new Map() };
}

async function getPro(cfg: EspnConfig, store: Store) {
  if (!store.pro || Date.now() - store.pro.at > 6 * 3600_000) {
    store.pro = { at: Date.now(), map: parsePro(await fetchProSchedule(cfg)) };
  }
  return store.pro.map;
}

async function getBoxEntries(cfg: EspnConfig, store: Store, mp: number, sp: number, complete: boolean) {
  const key = `${mp}:${sp}`;
  const file = join(store.dataDir, `box-${mp}-${sp}.json`);
  if (complete) {
    const hit = store.boxCache.get(key);
    if (hit) return hit;
    if (existsSync(file)) {
      const entries = JSON.parse(readFileSync(file, 'utf8'));
      store.boxCache.set(key, entries);
      return entries;
    }
  }
  const raw = await fetchBoxScores(cfg, mp, sp);
  const entries = (raw.schedule ?? []).filter((m: any) => m.matchupPeriodId === mp);
  if (complete) {
    store.boxCache.set(key, entries);
    writeFileSync(file, JSON.stringify(entries));
  }
  return entries;
}

const FIRST_PLAYOFF_PERIOD = 14;

function labelFor(bracket: Bracket, mp: number, periods: { qf: number; sf: number; final: number }, tier: string) {
  if (bracket === 'winners') return mp === periods.qf ? 'Quarterfinal' : mp === periods.sf ? 'Semifinal' : 'Championship';
  if (bracket === 'placement') return mp === periods.sf ? '5th place game' : '3rd place game';
  if (bracket === 'toilet') return 'Toilet Bowl';
  if (tier.startsWith('LOSERS')) return 'Consolation ladder';
  return 'Regular season';
}

function bracketOf(tier: string | undefined): Bracket {
  if (!tier || tier === 'NONE') return 'regular';
  if (tier === 'WINNERS_BRACKET') return 'winners';
  if (tier.startsWith('WINNERS_')) return 'placement';
  return 'consolation';
}

export async function buildState(cfg: EspnConfig, store: Store): Promise<LeagueState> {
  const notes: string[] = [];
  const league = await fetchLeague(cfg);
  const pro = await getPro(cfg, store);
  const cmp: number = league.status.currentMatchupPeriod;
  const csp: number = league.status.latestScoringPeriod ?? league.scoringPeriodId;
  const finalSp: number = league.status.finalScoringPeriod ?? 17;
  const mpMap: Record<string, number[]> = league.settings.scheduleSettings.matchupPeriods;
  const periods = { qf: FIRST_PLAYOFF_PERIOD, sf: FIRST_PLAYOFF_PERIOD + 1, final: FIRST_PLAYOFF_PERIOD + 2 };

  let live = new Map();
  try {
    if (csp <= finalSp) live = parseScoreboard(await fetchScoreboard(cfg, csp));
  } catch (e) {
    notes.push('Live NFL clock unavailable; using kickoff times.');
  }
  const ctx: Ctx = { season: cfg.season, pro, live, now: Date.now() };
  const teams = parseTeams(league);
  const rosterRaw = await fetchRosters(cfg, Math.min(csp, finalSp));
  const rosterEntries = new Map<number, any[]>(rosterRaw.teams.map((t: any) => [t.id, t.roster?.entries ?? []]));

  // Regular season results (weeks 1-13) and per-scoring-period points for everything played.
  const schedule: any[] = league.schedule ?? [];
  const spPoints = new Map<string, number>(); // `${teamId}:${sp}` -> points
  for (const m of schedule) {
    for (const side of [m.home, m.away]) {
      if (!side) continue;
      for (const [sp, pts] of Object.entries<number>(side.pointsByScoringPeriod ?? {})) spPoints.set(`${side.teamId}:${sp}`, pts);
    }
  }
  const regularSeason = schedule
    .filter((m) => m.matchupPeriodId < FIRST_PLAYOFF_PERIOD && m.away)
    .map((m) => ({ week: m.matchupPeriodId, homeId: m.home.teamId, awayId: m.away.teamId, homePoints: m.home.totalPoints, awayPoints: m.away.totalPoints }));
  const regular: Record<number, { wins: number; pf: number }> = {};
  for (const t of teams) regular[t.id] = { wins: 0, pf: 0 };
  for (const g of regularSeason) {
    regular[g.homeId].pf += g.homePoints;
    regular[g.awayId].pf += g.awayPoints;
    if (g.homePoints > g.awayPoints) regular[g.homeId].wins++;
    else if (g.awayPoints > g.homePoints) regular[g.awayId].wins++;
    else { regular[g.homeId].wins += 0.5; regular[g.awayId].wins += 0.5; }
  }

  // Box scores for every playoff-era scoring period that has started.
  const boxes = new Map<string, TeamBox>(); // `${teamId}:${sp}`
  for (let mp = FIRST_PLAYOFF_PERIOD; mp <= cmp; mp++) {
    for (const sp of mpMap[String(mp)] ?? [mp]) {
      if (sp > csp) continue;
      try {
        const entries = await getBoxEntries(cfg, store, mp, sp, sp < csp);
        for (const m of entries) {
          for (const side of [m.home, m.away]) {
            const re = side?.rosterForCurrentScoringPeriod?.entries;
            if (re?.length) boxes.set(`${side.teamId}:${sp}`, teamBox(side.teamId, re, sp, ctx));
          }
        }
      } catch (e) {
        notes.push(`Box scores for week ${sp} unavailable right now.`);
      }
    }
  }

  // Score distribution per team per matchup period.
  const distCache = new Map<string, Dist>();
  const dist = (teamId: number, mp: number): Dist => {
    const key = `${teamId}:${mp}`;
    const hit = distCache.get(key);
    if (hit) return hit;
    let d: Dist = { mu: 0, sd: 0 };
    for (const sp of mpMap[String(mp)] ?? [mp]) {
      let part: Dist;
      const box = boxes.get(`${teamId}:${sp}`);
      if (sp < csp) {
        part = { mu: box?.points ?? spPoints.get(`${teamId}:${sp}`) ?? 0, sd: 0 };
      } else if (sp === csp && box && box.starters.some((l) => l.game.state !== 'pre' && l.game.state !== 'none' && l.game.state !== 'bye')) {
        part = boxDist(box);
      } else {
        part = futureDist(rosterEntries.get(teamId) ?? [], sp, ctx);
      }
      d = addDist(d, part);
    }
    distCache.set(key, d);
    return d;
  };

  // Posted playoff-era pairings.
  const posted: Record<number, { bracket: string; a: number; b: number }[]> = {};
  for (const m of schedule) {
    if (m.matchupPeriodId < FIRST_PLAYOFF_PERIOD || !m.away) continue;
    (posted[m.matchupPeriodId] ??= []).push({ bracket: m.playoffTierType ?? '', a: m.home.teamId, b: m.away.teamId });
  }

  const sim = simulate({ teams, dist, posted, regular, periods, currentPeriod: cmp, runs: 40000 });

  // Matchups shown on the site.
  const matchups: Matchup[] = [];
  const statusOf = (mp: number, a: number, b: number | null): Matchup['status'] => {
    const sps = mpMap[String(mp)] ?? [mp];
    if (sps.every((sp) => sp < csp)) return 'final';
    if (sps[0] > csp) return 'upcoming';
    const started = [a, b].some((id) => id != null && boxes.get(`${id}:${csp}`)?.starters.some((l) => l.game.state === 'live' || l.game.state === 'final'));
    return started || sps[0] < csp ? 'live' : 'upcoming';
  };
  const mkMatchup = (mp: number, bracket: Bracket, tier: string, a: number, b: number | null, id: string, estimated: boolean, winnerId: number | null): Matchup => {
    const sps = mpMap[String(mp)] ?? [mp];
    const da = dist(a, mp);
    const db = b != null ? dist(b, mp) : null;
    const pts = (t: number) => sps.reduce((s, sp) => s + (boxes.get(`${t}:${sp}`)?.points ?? (sp < csp ? spPoints.get(`${t}:${sp}`) ?? 0 : 0)), 0);
    const status = statusOf(mp, a, b);
    const boxesFor: Record<number, TeamBox[]> = {};
    for (const t of [a, b]) if (t != null) boxesFor[t] = sps.map((sp) => boxes.get(`${t}:${sp}`)).filter(Boolean) as TeamBox[];
    return {
      id, matchupPeriod: mp, scoringPeriods: sps, bracket, label: labelFor(bracket, mp, periods, tier),
      homeId: a, awayId: b,
      homePoints: round(pts(a)), awayPoints: b != null ? round(pts(b)) : 0,
      homeProjected: round(da.mu), awayProjected: db ? round(db.mu) : 0,
      homeWinProb: db ? (status === 'final' ? (winnerId === a ? 1 : 0) : winProb(da, db)) : null,
      winnerId, status, isEstimated: estimated, boxes: boxesFor,
    };
  };
  for (const m of schedule) {
    if (m.matchupPeriodId < FIRST_PLAYOFF_PERIOD) continue;
    const bracket = bracketOf(m.playoffTierType);
    const a = m.home.teamId;
    const b = m.away?.teamId ?? null;
    if (b == null) continue; // byes
    const winnerId = m.winner === 'HOME' ? a : m.winner === 'AWAY' ? b : null;
    matchups.push(mkMatchup(m.matchupPeriodId, bracket, m.playoffTierType ?? '', a, b, `m${m.id}`, false, winnerId));
  }
  // Toilet Bowl: once Week 15 is final the pair is set; before that, show the likeliest pair as an estimate.
  const tb = sim.pairings.filter((p) => p.round === 'toilet').sort((x, y) => y.chance - x.chance)[0];
  if (tb) {
    const existing = matchups.find((m) => m.matchupPeriod === periods.final && [m.homeId, m.awayId].includes(tb.aId) && [m.homeId, m.awayId].includes(tb.bId));
    if (existing) { existing.bracket = 'toilet'; existing.label = 'Toilet Bowl'; }
    else matchups.push(mkMatchup(periods.final, 'toilet', '', tb.aId, tb.bId, `tb-${tb.aId}-${tb.bId}`, tb.chance < 0.999, null));
  }
  if (!(posted[periods.sf] ?? []).some((m) => m.bracket.startsWith('LOSERS')) && cmp <= periods.sf) {
    notes.push('Week 15 consolation pairings are estimated (worst record vs next worst) until ESPN posts them.');
  }

  const liveNow = [...boxes.values()].some((b) => b.scoringPeriod === csp && b.playersLive > 0);
  return {
    leagueName: league.settings.name,
    season: cfg.season,
    updatedAt: Date.now(),
    currentMatchupPeriod: cmp,
    currentScoringPeriod: csp,
    liveNow,
    teams,
    matchups,
    regularSeason,
    sim,
    notes,
  };
}

const round = (x: number) => Math.round(x * 100) / 100;

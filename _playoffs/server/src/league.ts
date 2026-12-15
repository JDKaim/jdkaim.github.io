// Builds the full LeagueState: fetch, normalize, simulate.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fetchGameSummary, fetchBoxScores, fetchLeague, fetchPlayerPool, fetchProSchedule, fetchRosters, fetchScoreboard, type EspnConfig } from './espn.js';
import { parsePro, parseScoreboard, parseLines, parseTeams, teamBox, type Ctx, type ProTeam } from './model.js';
import { buildWeekPlan } from './plan.js';
import { computeSeason, type SeasonInfo } from './season.js';
import { runSimulation } from './worker.js';
import { buildOutlooks } from './outlook.js';
import { annotateBoxes, loadSnap, saveSnap, updateSnap, type Snap } from './ours.js';
import { lineupAdvice } from './lineup.js';
import { buildPlays, makeScorer } from './plays.js';
import type { GamePlay, DefenseGame, PlayerOutlook } from './types.js';
import type { Bracket, LeagueState, Matchup, NflGame, TeamBox } from './types.js';

export interface Store {
  dataDir: string;
  pro?: { at: number; map: Map<number, ProTeam> };
  season?: { at: number; info: SeasonInfo };
  /** Packed per-run outcomes for the what-if page (see SimOutput.scenario). */
  scenario?: { ids: number[]; period: number; data: string; toilet: string } | null;
  /** Joint simulated scores for this matchup period (see SimOutput.spreads), base64 Int16 tenths. */
  spreads?: { ids: number[]; period: number; runs: number; data: string; slots: { key: string; round: string; label: string; period: number }[]; slotTeams: string; slotScores: string } | null;
  /** Player outlooks for every scoring period still to play (the player pages). */
  outlook?: PlayerOutlook[];
  /** This week's plays by rostered player id (the player pages' game view). */
  plays?: { sp: number; byPlayer: Record<number, GamePlay[]>; defense: Record<number, DefenseGame> };
  /** Our projections and ESPN's per week, as of each player's kickoff (the accuracy scorecard). */
  snap?: Snap;
  boxCache: Map<string, any[]>; // `${mp}:${sp}` -> schedule entries (completed scoring periods only)
  lines: Map<number, { at: number; map: Map<number, number> }>; // scoring period -> NFL team -> implied points
}

export function makeStore(dataDir: string): Store {
  mkdirSync(dataDir, { recursive: true });
  return { dataDir, boxCache: new Map(), lines: new Map() };
}

export async function getPro(cfg: EspnConfig, store: Store) {
  if (!store.pro || Date.now() - store.pro.at > 6 * 3600_000) {
    store.pro = { at: Date.now(), map: parsePro(await fetchProSchedule(cfg)) };
  }
  return store.pro.map;
}

/** Player volatility and defense strength, recomputed from ESPN's player pool twice a day. */
async function getSeason(cfg: EspnConfig, store: Store, pro: Map<number, ProTeam>, csp: number) {
  if (!store.season || Date.now() - store.season.at > 12 * 3600_000) {
    try {
      const pool = await fetchPlayerPool(cfg, csp);
      store.season = { at: Date.now(), info: computeSeason(pool, pro, csp - 1, cfg.season) };
    } catch {
      store.season ??= { at: 0, info: { vol: new Map(), defense: new Map(), replacement: new Map(), recent: new Map() } };
    }
  }
  return store.season.info;
}

export async function getBoxEntries(cfg: EspnConfig, store: Store, mp: number, sp: number, complete: boolean) {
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
const GAME_MS = 3.75 * 3600_000;

/** Kickoff to roughly the final whistle for every NFL game in the playoff weeks, overlapping windows merged. */
function gameWindows(pro: Map<number, ProTeam>, from: number, to: number): [number, number][] {
  const starts = new Set<number>();
  for (const t of pro.values()) for (let sp = from; sp <= to; sp++) for (const g of t.games[sp] ?? []) if (g.date) starts.add(g.date);
  const out: [number, number][] = [];
  for (const st of [...starts].sort((a, b) => a - b)) {
    const last = out.at(-1);
    if (last && st <= last[1]) last[1] = Math.max(last[1], st + GAME_MS);
    else out.push([st, st + GAME_MS]);
  }
  return out;
}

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
  const lines = new Map<number, Map<number, number>>();
  try {
    if (csp <= finalSp) {
      const sb = await fetchScoreboard(cfg, csp);
      live = parseScoreboard(sb);
      // ESPN drops a game's odds once it's over (and may during it), which would change the line factor at
      // kickoff and shift the week's average as games finish. Keep each team's last posted line for the week.
      const file = join(store.dataDir, `lines-${cfg.season}-${csp}.json`);
      let saved: Record<string, number> = {};
      try { if (existsSync(file)) saved = JSON.parse(readFileSync(file, 'utf8')); } catch { /* start over */ }
      const merged = new Map<number, number>([...Object.entries(saved).map(([k, v]) => [Number(k), v] as [number, number]), ...parseLines(sb)]);
      if (merged.size) writeFileSync(file, JSON.stringify(Object.fromEntries(merged)));
      lines.set(csp, merged);
    }
  } catch (e) {
    notes.push('Live NFL clock unavailable; using kickoff times.');
  }
  // Betting lines for later weeks, once sportsbooks post them (refreshed hourly).
  for (let sp = csp + 1; sp <= finalSp; sp++) {
    const hit = store.lines.get(sp);
    if (!hit || Date.now() - hit.at > 3600_000) {
      try { store.lines.set(sp, { at: Date.now(), map: parseLines(await fetchScoreboard(cfg, sp)) }); } catch { /* keep what we had */ }
    }
    const m = store.lines.get(sp)?.map;
    if (m?.size) lines.set(sp, m);
  }
  const ctx: Ctx = { season: cfg.season, pro, live, now: Date.now(), lines, dstScore: makeScorer(league.settings.scoringSettings?.scoringItems ?? [], 16) };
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
    .map((m) => ({ id: `m${m.id}`, week: m.matchupPeriodId, homeId: m.home.teamId, awayId: m.away.teamId, homePoints: m.home.totalPoints, awayPoints: m.away.totalPoints }));
  const regular: Record<number, { wins: number; pf: number }> = {};
  for (const t of teams) regular[t.id] = { wins: 0, pf: 0 };
  for (const g of regularSeason) {
    regular[g.homeId].pf += g.homePoints;
    regular[g.awayId].pf += g.awayPoints;
    if (g.homePoints > g.awayPoints) regular[g.homeId].wins++;
    else if (g.awayPoints > g.homePoints) regular[g.awayId].wins++;
    else { regular[g.homeId].wins += 0.5; regular[g.awayId].wins += 0.5; }
  }

  // ESPN's record stops at the regular season. Count finished playoff and ladder games too (byes add points only), since
  // the Toilet Bowl goes by the full record.
  for (const t of teams) t.regular = { wins: t.wins, losses: t.losses, ties: t.ties, pointsFor: t.pointsFor };
  const byId = new Map(teams.map((t) => [t.id, t]));
  for (const m of schedule) {
    // A bye still scores: its points count toward points for once the week is over.
    if (m.matchupPeriodId >= FIRST_PLAYOFF_PERIOD && !m.away && m.matchupPeriodId < cmp) {
      const h = byId.get(m.home.teamId);
      if (h) { const p = m.home.totalPoints ?? 0; h.pointsFor += p; (h.byes ??= {})[m.matchupPeriodId] = p; }
      continue;
    }
    if (m.matchupPeriodId < FIRST_PLAYOFF_PERIOD || !m.away || !['HOME', 'AWAY', 'TIE'].includes(m.winner)) continue;
    const h = byId.get(m.home.teamId), a = byId.get(m.away.teamId);
    if (!h || !a) continue;
    const hp = m.home.totalPoints ?? 0, ap = m.away.totalPoints ?? 0;
    h.pointsFor += hp; h.pointsAgainst += ap; a.pointsFor += ap; a.pointsAgainst += hp;
    if (m.winner === 'HOME') { h.wins++; a.losses++; } else if (m.winner === 'AWAY') { a.wins++; h.losses++; } else { h.ties++; a.ties++; }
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

  // Entries per team for the current week (box scores carry live stats) and later weeks (rosters).
  const boxEntries = new Map<number, any[]>();
  if (csp <= finalSp) {
    const cmpForCsp = Number(Object.entries(mpMap).find(([, sps]) => sps.includes(csp))?.[0] ?? cmp);
    try {
      for (const m of await getBoxEntries(cfg, store, cmpForCsp, csp, false)) {
        for (const side of [m.home, m.away]) {
          const re = side?.rosterForCurrentScoringPeriod?.entries;
          if (re?.length) boxEntries.set(side.teamId, re);
        }
      }
    } catch { /* fall back to rosters */ }
  }
  const season = await getSeason(cfg, store, pro, csp);
  const weeks = [];
  for (let sp = csp; sp <= finalSp; sp++) {
    const entriesByTeam = new Map<number, any[]>();
    for (const t of teams) entriesByTeam.set(t.id, (sp === csp ? boxEntries.get(t.id) : undefined) ?? rosterEntries.get(t.id) ?? []);
    weeks.push(buildWeekPlan({ sp, csp, entriesByTeam, ctx, season }));
  }
  store.outlook = buildOutlooks(weeks, csp);
  // Our projections beside ESPN's on every box score, and kept per week for the scorecard.
  const snap = loadSnap(store.dataDir, cfg.season);
  const curPlan = weeks.find((w) => w.sp === csp);
  if (curPlan) updateSnap(snap, curPlan);
  saveSnap(store.dataDir, cfg.season, snap);
  store.snap = snap;
  annotateBoxes(boxes.values(), csp, curPlan, snap);
  const fixed: Record<string, number> = {};
  for (const t of teams) {
    for (let sp = FIRST_PLAYOFF_PERIOD; sp < csp; sp++) {
      fixed[`${t.id}:${sp}`] = boxes.get(`${t.id}:${sp}`)?.points ?? spPoints.get(`${t.id}:${sp}`) ?? 0;
    }
  }
  const mpWeeks: Record<number, number[]> = {};
  for (const [mp, sps] of Object.entries(mpMap)) mpWeeks[Number(mp)] = sps;

  // Posted playoff-era pairings.
  const posted: Record<number, { bracket: string; a: number; b: number }[]> = {};
  for (const m of schedule) {
    if (m.matchupPeriodId < FIRST_PLAYOFF_PERIOD || !m.away) continue;
    (posted[m.matchupPeriodId] ??= []).push({ bracket: m.playoffTierType ?? '', a: m.home.teamId, b: m.away.teamId });
  }

  const { meanScores, scenario, spreads, ...sim } = await runSimulation({
    teams, periods, currentPeriod: cmp, mpWeeks, posted, regular, fixed, weeks,
    runs: Number(process.env.SIM_RUNS ?? 60000), seed: 20261209,
  });
  store.scenario = scenario ? { ids: scenario.ids, period: scenario.period, data: Buffer.from(scenario.runs.buffer, scenario.runs.byteOffset, scenario.runs.byteLength).toString('base64'), toilet: Buffer.from(scenario.toilet.buffer, scenario.toilet.byteOffset, scenario.toilet.byteLength).toString('base64') } : null;
  store.spreads = spreads ? { ids: spreads.ids, period: spreads.period, runs: spreads.runs, data: Buffer.from(spreads.scores.buffer, spreads.scores.byteOffset, spreads.scores.byteLength).toString('base64'),
    slots: spreads.slots, slotTeams: Buffer.from(spreads.slotTeams.buffer, spreads.slotTeams.byteOffset, spreads.slotTeams.byteLength).toString('base64'),
    slotScores: Buffer.from(spreads.slotScores.buffer, spreads.slotScores.byteOffset, spreads.slotScores.byteLength).toString('base64') } : null;
  const ROUNDS_BY_MP: Record<number, string[]> = {
    [periods.qf]: ['qf', 'ladder1'], [periods.sf]: ['sf', 'fifth', 'ladder2'], [periods.final]: ['final', 'third', 'toilet'],
  };
  const pairOdds = (mp: number, a: number, b: number) => {
    const p = sim.pairings.find((x) => (ROUNDS_BY_MP[mp] ?? []).includes(x.round) && ((x.aId === a && x.bId === b) || (x.aId === b && x.bId === a)));
    return p ? (p.aId === a ? p.aWin : 1 - p.aWin) : null;
  };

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
    // Our projected total: the sum of our player projections (the same numbers as the lineups) when every week of
    // the matchup has a box score, otherwise the simulation's average.
    const ourSum = (t: number) => {
      let sum = 0;
      for (const sp of sps) {
        const b = boxes.get(`${t}:${sp}`);
        if (sp < csp) sum += b?.points ?? spPoints.get(`${t}:${sp}`) ?? 0;
        else if (b?.ourProjected != null) sum += b.ourProjected;
        else return null;
      }
      return sum;
    };
    const proj = (t: number) => ourSum(t) ?? meanScores[`${t}:${mp}`] ?? pts(t);
    const pts = (t: number) => sps.reduce((s, sp) => s + (boxes.get(`${t}:${sp}`)?.points ?? (sp < csp ? spPoints.get(`${t}:${sp}`) ?? 0 : 0)), 0);
    // ESPN's posted winner settles it even if its scoring period counter never moves past the last week.
    const status = winnerId != null ? 'final' : statusOf(mp, a, b);
    const boxesFor: Record<number, TeamBox[]> = {};
    for (const t of [a, b]) if (t != null) boxesFor[t] = sps.map((sp) => boxes.get(`${t}:${sp}`)).filter(Boolean) as TeamBox[];
    return {
      id, matchupPeriod: mp, scoringPeriods: sps, bracket, label: labelFor(bracket, mp, periods, tier),
      homeId: a, awayId: b,
      homePoints: round(pts(a)), awayPoints: b != null ? round(pts(b)) : 0,
      homeProjected: round(proj(a)), awayProjected: b != null ? round(proj(b)) : 0,
      homeWinProb: b == null ? null : status === 'final' ? (winnerId === a ? 1 : winnerId === b ? 0 : null) : pairOdds(mp, a, b),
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
    else {
      const est = mkMatchup(periods.final, 'toilet', '', tb.aId, tb.bId, `tb-${tb.aId}-${tb.bId}`, tb.chance < 0.999, null);
      if (est.isEstimated) est.label = `Toilet Bowl · likeliest pair (${Math.round(tb.chance * 100)}%)`;
      matchups.push(est);
    }
  }
  if (!(posted[periods.sf] ?? []).some((m) => m.bracket.startsWith('LOSERS')) && cmp <= periods.sf) {
    notes.push('Week 15 consolation pairings follow the fixed ladder (winners move up, losers move down) until ESPN posts them.');
  }

  // Start/sit helper for this week's real (posted) matchups that aren't decided yet.
  let lineups: LeagueState['lineups'];
  if (curPlan) {
    try {
      const t1 = Date.now();
      const matches = matchups.filter((m) => !m.isEstimated && m.awayId != null && m.status !== 'final' && m.scoringPeriods.includes(csp)).map((m) => {
        const fixed: Record<number, number> = {};
        for (const t of [m.homeId, m.awayId!]) fixed[t] = m.scoringPeriods.filter((sp) => sp < csp).reduce((a, sp) => a + (boxes.get(`${t}:${sp}`)?.points ?? spPoints.get(`${t}:${sp}`) ?? 0), 0);
        return { matchupId: m.id, a: m.homeId, b: m.awayId!, fixed, later: m.scoringPeriods.filter((sp) => sp > csp) };
      });
      lineups = [];
      for (const mt of matches) lineups.push(...lineupAdvice(curPlan, weeks.filter((w) => mt.later.includes(w.sp)), [mt]));
      console.log(`lineup helper: ${lineups.length} teams in ${Date.now() - t1}ms`);
    } catch (e) {
      console.warn('lineup helper skipped:', (e as Error).message);
    }
  }

  const liveNow = [...boxes.values()].some((b) => b.scoringPeriod === csp && b.playersLive > 0);

  // This week's NFL games, for the NFL game pages.
  const nflGames: NflGame[] = [];
  if (csp <= finalSp) {
    const seen = new Set<number>();
    for (const t of pro.values()) for (const g of t.games[csp] ?? []) {
      if (seen.has(g.id)) continue;
      seen.add(g.id);
      const lg = live.get(g.id);
      // Without the scoreboard: live from kickoff, final ~3h20m later (as for player lines).
      const st = g.date > Date.now() ? 'pre' : Date.now() - g.date >= 200 * 60_000 ? 'final' : 'live';
      nflGames.push({
        id: g.id, kickoff: g.date, home: pro.get(g.home)?.abbrev ?? '?', away: pro.get(g.away)?.abbrev ?? '?',
        state: lg?.state ?? st, detail: lg?.detail ?? '',
        homeScore: lg?.scores.get(g.home) ?? null, awayScore: lg?.scores.get(g.away) ?? null,
      });
    }
    nflGames.sort((a, b) => a.kickoff - b.kickoff || a.id - b.id);
  }
  // Play-by-play for rostered players in this week's started games (best effort: the page works without it).
  if (csp <= finalSp) {
    try {
      const abbrToId = new Map([...pro.values()].map((t) => [t.abbrev, t.id]));
      const roster = [];
      for (const b of boxes.values()) if (b.scoringPeriod === csp) for (const l of [...b.starters, ...b.bench]) {
        const id = abbrToId.get(l.proTeam);
        if (id != null) roster.push({ id: l.id, name: l.name, pro: id, dst: l.pos === 'D/ST' });
      }
      const games = nflGames.map((g) => ({ id: g.id, state: g.state, home: abbrToId.get(g.home) ?? -1, away: abbrToId.get(g.away) ?? -1 }));
      const items = league.settings.scoringSettings?.scoringItems ?? [];
      store.plays = { sp: csp, ...(await buildPlays(store.dataDir, cfg.season, csp, games, roster, makeScorer(items), fetchGameSummary, makeScorer(items, 16))) };
    } catch (e) {
      console.warn('play-by-play skipped:', (e as Error).message);
    }
  }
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
    gameWindows: gameWindows(pro, FIRST_PLAYOFF_PERIOD, finalSp),
    nflGames,
    sim,
    lineups,
    notes,
  };
}

const round = (x: number) => Math.round(x * 100) / 100;

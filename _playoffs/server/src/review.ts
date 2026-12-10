// Season review: how every trade, waiver pickup and draft pick worked out, in points over replacement.
//
// ESPN's public API hides accepted trades (only the acceptance shows, without the players), so trades are read from
// the rosters: a player on one team in a week and on another the next, without a waiver or free-agent add, was traded.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReviewDraftPick, ReviewPlayer, ReviewPickup, ReviewTeam, ReviewTrade, SeasonReview } from './types.js';

/** Bumped when the review's shape or method changes, so a cached copy is rebuilt. */
export const REVIEW_V = 3;

const POS: Record<number, string> = { 1: 'QB', 2: 'RB', 3: 'WR', 4: 'TE', 5: 'K', 16: 'D/ST' };
const BENCH = new Set([20, 21]); // bench, IR

/** One week's rosters: team -> [player, lineup slot, points that week]. */
export type WeekRosters = Record<number, [number, number, number][]>;

export interface ReviewFetch {
  settings: () => Promise<any>;
  draft: () => Promise<any>;
  /** Transactions ESPN files under one scoring period. */
  transactions: (sp: number) => Promise<any>;
  /** Rosters (with each player's points that week) for one scoring period. */
  rosters: (sp: number) => Promise<any>;
  /** The player pool: season totals, games played, positions and ESPN's preseason ranks. */
  pool: () => Promise<any>;
  /** The league activity feed (only its transaction topics are read: trades with every player in them). */
  activity?: () => Promise<any>;
}

interface Info { name: string; pos: string; pro: number; total: number; gp: number; espnRank: number | null; ros?: number; inj?: string }

function compactRosters(raw: any, sp: number, info: Map<number, Info>): WeekRosters {
  const out: WeekRosters = {};
  for (const t of raw?.teams ?? []) {
    out[t.id] = (t.roster?.entries ?? []).map((e: any) => {
      const p = e.playerPoolEntry?.player;
      if (p && !info.has(e.playerId)) info.set(e.playerId, { name: p.fullName ?? '', pos: POS[p.defaultPositionId] ?? '', pro: p.proTeamId ?? 0, total: 0, gp: 0, espnRank: null });
      const wk = (p?.stats ?? []).find((s: any) => s.statSourceId === 0 && s.statSplitTypeId === 1 && s.scoringPeriodId === sp);
      return [e.playerId, e.lineupSlotId, Math.round((wk?.appliedTotal ?? 0) * 100) / 100];
    });
  }
  return out;
}

/**
 * Builds the review from ESPN. Rosters of finished weeks never change, so they are kept in dataDir and fetched once.
 * `csp` is the current scoring period: weeks before it are complete and count toward the values.
 */
export async function buildReview(f: ReviewFetch, dataDir: string, season: number, csp: number): Promise<SeasonReview> {
  const info = new Map<number, Info>();
  const settings = await f.settings();
  const slots: Record<string, number> = settings?.settings?.rosterSettings?.lineupSlotCounts ?? {};
  const nTeams = (settings?.teams ?? []).length || 12;

  // Pool first: names, positions, season totals and ESPN's preseason rank.
  const pool = await f.pool();
  for (const x of pool?.players ?? []) {
    const p = x.player;
    if (!p) continue;
    const st = (p.stats ?? []).find((s: any) => s.seasonId === season && s.statSourceId === 0 && s.statSplitTypeId === 0);
    info.set(p.id, {
      name: p.fullName ?? '', pos: POS[p.defaultPositionId] ?? '', pro: p.proTeamId ?? 0,
      total: Math.round((st?.appliedTotal ?? 0) * 10) / 10, gp: Number(st?.stats?.['210'] ?? 0),
      espnRank: p.draftRanksByRankType?.PPR?.rank ?? null,
      ros: Math.round(((p.stats ?? []).find((s: any) => s.seasonId === season && s.statSourceId === 1 && s.statSplitTypeId === 0)?.appliedTotal ?? 0) * 10) / 10,
      inj: p.injuryStatus && p.injuryStatus !== 'ACTIVE' ? String(p.injuryStatus) : undefined,
    });
  }

  // Rosters for every week so far (finished weeks from the cache).
  const weeks: Record<number, WeekRosters> = {};
  for (let sp = 1; sp <= csp; sp++) {
    const file = join(dataDir, `rosters-${season}-${sp}.json`);
    let w: WeekRosters | null = null;
    if (sp < csp && existsSync(file)) { try { w = JSON.parse(readFileSync(file, 'utf8')); } catch { w = null; } }
    if (!w || typeof w !== 'object') {
      w = compactRosters(await f.rosters(sp), sp, info);
      if (sp < csp) writeFileSync(file, JSON.stringify(w));
    }
    weeks[sp] = w;
  }
  // Players seen only in cached rosters (dropped long ago and not in the pool) still need a name.
  const missing = new Set<number>();
  for (const w of Object.values(weeks)) for (const list of Object.values(w)) for (const [id] of list) if (!info.has(id)) missing.add(id);
  if (missing.size) for (let sp = 1; sp < csp && missing.size; sp++) {
    if (![...missing].some((id) => Object.values(weeks[sp]).some((l) => l.some(([x]) => x === id)))) continue;
    compactRosters(await f.rosters(sp), sp, info);
    for (const id of [...missing]) if (info.has(id)) missing.delete(id);
  }

  // Replacement level: the points per game of the players just past the league's starters at each position.
  const flex = (slots['23'] ?? 0) * nTeams;
  const starters: Record<string, number> = {
    QB: (slots['0'] ?? 1) * nTeams, RB: (slots['2'] ?? 2) * nTeams + Math.round(flex * 0.45), WR: (slots['4'] ?? 2) * nTeams + Math.round(flex * 0.45),
    TE: (slots['6'] ?? 1) * nTeams + Math.round(flex * 0.1), K: (slots['17'] ?? 1) * nTeams, 'D/ST': (slots['16'] ?? 1) * nTeams,
  };
  const done = Math.max(1, csp - 1); // weeks finished
  const repl: Record<string, number> = {};
  const byPos = new Map<string, [number, Info][]>();
  for (const [id, p] of info) if (p.pos) (byPos.get(p.pos) ?? byPos.set(p.pos, []).get(p.pos)!).push([id, p]);
  for (const [pos, list] of byPos) {
    list.sort((a, b) => b[1].total - a[1].total);
    const n = starters[pos] ?? 12;
    const next = list.slice(n, n + 5).map(([, p]) => p.total / Math.max(1, p.pos === 'K' || p.pos === 'D/ST' ? done : p.gp || done));
    repl[pos] = next.length ? Math.round((next.reduce((a, b) => a + b, 0) / next.length) * 10) / 10 : 0;
  }
  const finishRank = new Map<number, number>();
  for (const [, list] of byPos) list.forEach(([id], k) => finishRank.set(id, k + 1));

  const player = (id: number): ReviewPlayer => {
    const p = info.get(id);
    return { id, name: p?.name ?? `Player ${id}`, pos: p?.pos ?? '', pro: p?.pro ?? 0 };
  };
  /** Points over replacement a player put in one team's starting lineup, for the weeks given. */
  const started = (id: number, team: number, from: number, to: number) => {
    let por = 0, pts = 0, n = 0, on = 0;
    const r = repl[info.get(id)?.pos ?? ''] ?? 0;
    for (let w = from; w <= to && w < csp; w++) {
      const e = weeks[w]?.[team]?.find(([x]) => x === id);
      if (!e) continue;
      on++;
      if (BENCH.has(e[1])) continue;
      n++; pts += e[2]; por += e[2] - r;
    }
    return { por: Math.round(por * 10) / 10, pts: Math.round(pts * 10) / 10, starts: n, weeks: on };
  };
  /** The last week of an unbroken stretch on a team, starting at `from`. */
  const stintEnd = (id: number, team: number, from: number) => {
    let w = from;
    while (w + 1 <= csp && weeks[w + 1]?.[team]?.some(([x]) => x === id)) w++;
    return w;
  };
  const onTeam = (w: number, id: number) => {
    for (const [t, list] of Object.entries(weeks[w] ?? {})) if (list.some(([x]) => x === id)) return Number(t);
    return 0;
  };

  // Waiver and free-agent adds (and drops, to name who let a player go).
  const adds: { id: number; team: number; sp: number; at: number; kind: 'waiver' | 'free agent' }[] = [];
  const drops: { id: number; team: number; sp: number; at: number }[] = [];
  const seen = new Set<string>();
  for (let sp = 0; sp <= csp; sp++) {
    const raw = await f.transactions(sp).catch(() => null);
    for (const t of raw?.transactions ?? []) {
      if (seen.has(t.id) || t.status !== 'EXECUTED') continue;
      seen.add(t.id);
      const at = Number(t.processDate ?? t.proposedDate ?? 0);
      for (const i of t.items ?? []) {
        if (i.type === 'ADD' && (t.type === 'WAIVER' || t.type === 'FREEAGENT')) adds.push({ id: i.playerId, team: i.toTeamId, sp: t.scoringPeriodId ?? sp, at, kind: t.type === 'WAIVER' ? 'waiver' : 'free agent' });
        if (i.type === 'DROP') drops.push({ id: i.playerId, team: i.fromTeamId, sp: t.scoringPeriodId ?? sp, at });
      }
    }
  }
  adds.sort((a, b) => a.at - b.at);

  /** The scoring period of a moment, from the transactions around it (the week after the last one filed before it). */
  const weeksBefore = (at: number) => { const ws = adds.filter((x) => x.at <= at).map((x) => x.sp + 1); return ws.length ? [Math.max(...ws)] : [2]; };
  const pickups: ReviewPickup[] = [];
  for (const a of adds) {
    // The first week he shows on the team's roster, from the week of the add on.
    let w0 = 0;
    for (let w = Math.max(1, a.sp); w <= Math.min(csp, a.sp + 1); w++) if (weeks[w]?.[a.team]?.some(([x]) => x === a.id)) { w0 = w; break; }
    if (!w0) continue;
    const w1 = stintEnd(a.id, a.team, w0);
    const v = started(a.id, a.team, w0, w1);
    const from = drops.filter((d) => d.id === a.id && d.at <= a.at && d.team !== a.team).at(-1);
    pickups.push({ player: player(a.id), team: a.team, week: w0, kind: a.kind, until: w1 >= csp ? null : w1, ...v, droppedBy: from?.team ?? null });
  }

  const trades: ReviewTrade[] = [];
  const sideOf = (team: number, w: number, got: { id: number; w: number }[]) => {
    const list = got.map((m) => {
      const end = stintEnd(m.id, team, m.w);
      const v = weeks[m.w]?.[team]?.some(([x]) => x === m.id) ? started(m.id, team, m.w, end) : { por: 0, pts: 0, starts: 0, weeks: 0 };
      return { player: player(m.id), ...v, until: !v.weeks ? m.w - 1 : end >= csp ? null : end };
    });
    return { team, got: list, por: Math.round(list.reduce((s, x) => s + x.por, 0) * 10) / 10 };
  };
  // Trades from the league's activity feed: every player, who sent him and who got him (message type 244).
  const feed = f.activity ? await f.activity().catch(() => null) : null;
  const topics: any[] = (feed?.communication?.topicsByType?.ACTIVITY_TRANSACTIONS ?? []).filter((t: any) => (t.messages ?? []).some((m: any) => m.messageTypeId === 244));
  for (const t of topics.sort((a, b) => a.date - b.date)) {
    const moves = (t.messages as any[]).filter((m) => m.messageTypeId === 244).map((m) => ({ id: Number(m.targetId), from: Number(m.from), to: Number(m.to) }));
    // The first week each player shows on his new team (after being on the old one); a player cut right away
    // takes the trade's week.
    const firstOn = (m: { id: number; from: number; to: number }) => {
      for (let w = 2; w <= csp; w++) if (weeks[w]?.[m.to]?.some(([x]) => x === m.id) && weeks[w - 1]?.[m.from]?.some(([x]) => x === m.id)) return w;
      return 0;
    };
    const found = moves.map(firstOn).filter((w) => w > 0);
    const wk = found.length ? Math.min(...found) : Math.min(csp, Math.max(2, ...weeksBefore(t.date)));
    const teams = [...new Set(moves.flatMap((m) => [m.from, m.to]))].sort((a, b) => a - b);
    trades.push({ week: wk, exact: true, sides: teams.map((team) => sideOf(team, wk, moves.filter((m) => m.to === team).map((m) => ({ id: m.id, w: Math.max(wk, firstOn(m) || wk) })))) });
  }
  // Without the feed: players who moved straight from one team to another between two weeks.
  for (let w = 2; w <= csp && !topics.length; w++) {
    const moved: { id: number; from: number; to: number }[] = [];
    for (const [t, list] of Object.entries(weeks[w] ?? {})) {
      for (const [id] of list) {
        const prev = onTeam(w - 1, id);
        if (!prev || prev === Number(t)) continue;
        if (adds.some((a) => a.id === id && a.team === Number(t) && a.sp >= w - 1 && a.sp <= w)) continue;
        moved.push({ id, from: prev, to: Number(t) });
      }
    }
    // Deals in the same week that share a team are shown together (a player can pass through a team mid-week).
    const groups: { teams: Set<number>; moves: typeof moved }[] = [];
    for (const m of moved) {
      const hit = groups.filter((g) => g.teams.has(m.from) || g.teams.has(m.to));
      const g = { teams: new Set([m.from, m.to, ...hit.flatMap((h) => [...h.teams])]), moves: [m, ...hit.flatMap((h) => h.moves)] };
      for (const h of hit) groups.splice(groups.indexOf(h), 1);
      groups.push(g);
    }
    for (const g of groups) {
      const side = (team: number) => {
        const got = g.moves.filter((m) => m.to === team).map((m) => {
          const end = stintEnd(m.id, team, w);
          return { player: player(m.id), ...started(m.id, team, w, end), until: end >= csp ? null : end };
        });
        return { team, got, por: Math.round(got.reduce((s, x) => s + x.por, 0) * 10) / 10 };
      };
      trades.push({ week: w, sides: [...g.teams].sort((x, y) => x - y).map(side) });
    }
  }

  // The draft: where each player went in this league against how he finished at his position.
  const picks = (await f.draft())?.draftDetail?.picks ?? [];
  const posOrder = new Map<string, number>();
  const seasonPor = (id: number) => {
    const p = info.get(id);
    if (!p) return 0;
    return Math.round((p.total - (repl[p.pos] ?? 0) * done) * 10) / 10;
  };
  // The value a pick at each positional slot "should" have returned: what the player who finished there scored.
  const finishPor = new Map<string, number[]>();
  for (const [pos, list] of byPos) finishPor.set(pos, list.map(([id]) => seasonPor(id)));
  const draft: ReviewDraftPick[] = [...picks].sort((a: any, b: any) => a.overallPickNumber - b.overallPickNumber).map((pk: any) => {
    const p = info.get(pk.playerId);
    const pos = p?.pos ?? '';
    const posPick = (posOrder.get(pos) ?? 0) + 1;
    posOrder.set(pos, posPick);
    const por = seasonPor(pk.playerId);
    const expect = finishPor.get(pos)?.[posPick - 1] ?? 0;
    return {
      player: player(pk.playerId), team: pk.teamId, pick: pk.overallPickNumber, round: pk.roundId, posPick, espnRank: p?.espnRank ?? null,
      finish: finishRank.get(pk.playerId) ?? null, total: p?.total ?? 0, gp: p?.gp ?? 0, por, vsSlot: Math.round((por - expect) * 10) / 10,
    };
  });
  const drafted = new Set(picks.map((p: any) => p.playerId));
  const gems = [...info.entries()].filter(([id, p]) => !drafted.has(id) && p.pos)
    .map(([id, p]) => ({ player: player(id), por: seasonPor(id), total: p.total, finish: finishRank.get(id) ?? null, team: onTeam(Math.max(1, csp - 1), id) || null }))
    .sort((a, b) => b.por - a.por).slice(0, 10);

  // Each team's front office: what its draft, pickups and trades added to its lineups.
  const teams: ReviewTeam[] = [];
  const ids = new Set<number>(Object.keys(weeks[1] ?? {}).map(Number));
  for (const t of ids) {
    const draftPor = draft.filter((d) => d.team === t).reduce((s, d) => s + started(d.player.id, t, 1, stintEnd(d.player.id, t, 1)).por, 0);
    const pickPor = pickups.filter((p) => p.team === t).reduce((s, p) => s + p.por, 0);
    const tradeNet = trades.reduce((s, tr) => {
      const mine = tr.sides.find((x) => x.team === t);
      const others = tr.sides.filter((x) => x.team !== t);
      return mine && others.length ? s + mine.por - others.reduce((a, x) => a + x.por, 0) / others.length : s;
    }, 0);
    teams.push({ team: t, draft: Math.round(draftPor * 10) / 10, pickups: Math.round(pickPor * 10) / 10, trades: Math.round(tradeNet * 10) / 10, moves: pickups.filter((p) => p.team === t).length });
  }

  // For the trade calculator: everyone on a roster now, with ESPN's rest-of-season projection and season pace.
  const finalSp = Number(settings?.status?.finalScoringPeriod ?? 17);
  const rostered: SeasonReview['rostered'] = [];
  for (const [t, list] of Object.entries(weeks[csp] ?? {})) for (const [id] of list) {
    const p = info.get(id);
    if (!p?.pos) continue;
    const g = p.pos === 'K' || p.pos === 'D/ST' ? done : p.gp || 0;
    rostered.push({ ...player(id), team: Number(t), ros: p.ros ?? 0, ppg: g ? Math.round((p.total / g) * 10) / 10 : 0, ...(p.inj ? { inj: p.inj } : {}) });
  }
  const lineup: Record<string, number> = { QB: slots['0'] ?? 1, RB: slots['2'] ?? 2, WR: slots['4'] ?? 2, TE: slots['6'] ?? 1, FLEX: slots['23'] ?? 0, K: slots['17'] ?? 1, 'D/ST': slots['16'] ?? 1 };

  return { v: REVIEW_V, season, through: csp - 1, weeksLeft: Math.max(0, finalSp - csp + 1), lineup, rostered, built: Date.now(), replacement: repl, trades, pickups, draft, gems, teams };
}

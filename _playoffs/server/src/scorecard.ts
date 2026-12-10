// "How did we do": our projections and pregame odds against ESPN's, once the games are played.
import { phi } from './engine.js';
import type { Snap } from './ours.js';
import type { HistoryPoint, LeagueState, ScoreGame, ScoreRow, ScoreWeek, Scorecard, TeamBox } from './types.js';

const r2 = (x: number) => Math.round(x * 100) / 100;
const r3 = (x: number) => Math.round(x * 1000) / 1000;
const POS_ORDER = ['QB', 'RB', 'WR', 'TE', 'K', 'D/ST'];

export function buildScorecard(s: LeagueState, history: HistoryPoint[], snap: Snap): Scorecard {
  // Every playoff-era box score, once per team and week.
  const boxes = new Map<string, TeamBox>();
  for (const m of s.matchups) for (const list of Object.values(m.boxes ?? {})) for (const b of list) boxes.set(`${b.teamId}:${b.scoringPeriod}`, b);

  const weeks: ScoreWeek[] = [];
  const all: { o: number; e: number }[] = [];
  for (const sp of Object.keys(snap).map(Number).sort((a, b) => a - b)) {
    if (sp > s.currentScoringPeriod) continue;
    const saved = snap[sp];
    const rows: ScoreRow[] = [];
    let pending = 0;
    for (const b of boxes.values()) {
      if (b.scoringPeriod !== sp) continue;
      for (const l of [...b.starters, ...b.bench]) {
        const v = saved[l.id];
        if (!v || v[1] == null || l.slot === 'IR') continue;
        const [ours, espn] = v;
        if (Math.max(ours, espn) < 0.5) continue; // ruled out ahead of time: nothing to judge
        const over = sp < s.currentScoringPeriod || l.game.state === 'final';
        if (!over) { if (l.game.state !== 'bye' && l.game.state !== 'none') pending++; continue; }
        rows.push({ id: l.id, name: l.name, pos: l.pos, teamId: b.teamId, ours, espn, pts: l.points });
      }
    }
    if (!rows.length) continue;
    const mae = (f: (r: ScoreRow) => number, list = rows) => r2(list.reduce((a, r) => a + Math.abs(f(r) - r.pts), 0) / list.length);
    const closer = rows.reduce((a, r) => {
      const d = Math.abs(r.espn - r.pts) - Math.abs(r.ours - r.pts);
      return a + (Math.abs(d) < 0.05 ? 0.5 : d > 0 ? 1 : 0);
    }, 0) / rows.length;
    const edge = (r: ScoreRow) => Math.abs(r.espn - r.pts) - Math.abs(r.ours - r.pts);
    const differ = rows.filter((r) => Math.abs(r.ours - r.espn) >= 0.5);
    weeks.push({
      sp, complete: pending === 0, n: rows.length, maeOurs: mae((r) => r.ours), maeEspn: mae((r) => r.espn), closer: r3(closer),
      byPos: POS_ORDER.map((pos) => {
        const list = rows.filter((r) => r.pos === pos);
        return { pos, n: list.length, ours: list.length ? mae((r) => r.ours, list) : 0, espn: list.length ? mae((r) => r.espn, list) : 0 };
      }).filter((x) => x.n > 0),
      wins: [...differ].sort((a, b) => edge(b) - edge(a)).filter((r) => edge(r) > 0).slice(0, 4),
      losses: [...differ].sort((a, b) => edge(a) - edge(b)).filter((r) => edge(r) < 0).slice(0, 4),
    });
    for (const r of rows) all.push({ o: Math.abs(r.ours - r.pts), e: Math.abs(r.espn - r.pts) });
  }

  // Finished games: our first live reading (at the week's first kickoff) against a normal model on ESPN's projections.
  const games: ScoreGame[] = [];
  for (const m of s.matchups) {
    if (m.status !== 'final' || m.awayId == null || m.winnerId == null) continue;
    const ours = history.find((h) => h.games?.[m.id] != null)?.games[m.id];
    const ha = m.boxes?.[m.homeId] ?? [], aw = m.boxes?.[m.awayId] ?? [];
    if (ours == null || ha.length !== m.scoringPeriods.length || aw.length !== m.scoringPeriods.length) continue;
    const proj = (list: TeamBox[]) => list.reduce((a, b) => a + b.starters.reduce((x, p) => x + p.projected, 0), 0);
    const sd = 26 * Math.sqrt(2 * m.scoringPeriods.length);
    games.push({
      id: m.id, label: m.label, matchupPeriod: m.matchupPeriod, homeId: m.homeId, awayId: m.awayId,
      ours: r3(ours), espn: r3(phi((proj(ha) - proj(aw)) / sd)), homeWon: m.winnerId === m.homeId,
    });
  }
  const brier = (f: (g: ScoreGame) => number) => r3(games.reduce((a, g) => a + (f(g) - (g.homeWon ? 1 : 0)) ** 2, 0) / games.length);

  return {
    updatedAt: s.updatedAt,
    weeks,
    total: all.length ? {
      n: all.length,
      maeOurs: r2(all.reduce((a, x) => a + x.o, 0) / all.length),
      maeEspn: r2(all.reduce((a, x) => a + x.e, 0) / all.length),
      closer: r3(all.reduce((a, x) => a + (Math.abs(x.e - x.o) < 0.05 ? 0.5 : x.e > x.o ? 1 : 0), 0) / all.length),
    } : null,
    games,
    brier: games.length ? { n: games.length, ours: brier((g) => g.ours), espn: brier((g) => g.espn) } : null,
  };
}


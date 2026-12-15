import { useEffect, useState } from 'preact/hooks';
import { GameStatus, Headshot, LineChart, Section, ShareButton, SplitBar, StatusPill, TeamLogo } from '../components';
import { kickoff, shortName, useFollow } from '../lib';
import { RootByGame, weekBaseline } from '../parts';
import { espnTotal, pastV, pct, pctRest, playerHref, pts, teamMap, useWeekArchive, weekLabel, type HistoryPoint, type LeagueState, type Matchup, type WeekArchive } from '../lib';
import { LineupHelper } from './Lineup';
import type { NflGame, PlayerLine, SwingEvent, TeamBox } from '../../../server/src/types';
import { nflGameFor } from './Nfl';
import { loadPlays } from './GameView';
import type { GamePlay } from '../../../server/src/types';

interface Replay { week: number; windows: [number, number][]; points: { t: number; games: Record<string, number> }[]; events: SwingEvent[] }
const replays = new Map<number, Promise<Replay | null>>();
/** Weeks 1-14 (14 redone after the D/ST fix); 1-13 predate the live tracker: their win odds were replayed once from NFL play-by-play (web/public/wp). */
function useReplay(week: number | undefined) {
  const [r, setR] = useState<Replay | null>(null);
  useEffect(() => {
    setR(null);
    if (week == null || !Number.isInteger(week) || week < 1 || week > 14) return;
    if (!replays.has(week)) replays.set(week, fetch(`wp/week-${week}.json?v=6`).then((x) => (x.ok ? x.json() : null)).catch(() => null).then((x) => { if (!x) replays.delete(week); return x; }));
    let alive = true;
    replays.get(week)!.then((x) => alive && setR(x && x.week === week && Array.isArray(x.points) && Array.isArray(x.events) ? x : null));
    return () => { alive = false; };
  }, [week]);
  return r;
}

/** A matchup page: this week's from the live state, a past week's (#/game/<id>/<week>) from that week's archive. */
export function Game({ s, history, id, week }: { s: LeagueState; history: HistoryPoint[]; id: string; week?: number }) {
  const cur = s.matchups.find((x) => x.id === id);
  const inState = !!cur && (week == null || Object.values(cur.boxes ?? {}).some((l) => l.some((b) => b.scoringPeriod === week)));
  const arch = useWeekArchive(s, inState || week == null ? null : week);
  if (inState) return <GameBody s={s} history={history} m={cur!} />;
  if (week == null) return <p class="muted">Game not found. <a href="#/">Back home</a></p>;
  if (arch === undefined) return <div class="loading"><div class="spinner" />Loading week {week}…</div>;
  const m = arch?.matchups.find((x) => x.id === id);
  if (!m) return <p class="muted">Game not found. <a href={`#/week/${week}`}>Back to week {week}</a></p>;
  return <GameBody s={s} history={history} m={m} past={arch!} />;
}

function GameBody({ s, history, m, past }: { s: LeagueState; history: HistoryPoint[]; m: Matchup; past?: WeekArchive }) {
  const teams = teamMap(s);
  const [tab, setTab] = useState<number | null>(null);
  const you = useFollow();
  const [rootPick, setRootFor] = useState<number | null>(null);
  const replay = useReplay(past?.week ?? (m.matchupPeriod === 14 && m.status === 'final' ? 14 : undefined));
  if (m.awayId == null) return <p class="muted">Game not found. <a href="#/">Back home</a></p>;
  const nflFor = (p: PlayerLine, sp: number) => (past ? null : nflGameFor(s, p, sp));
  const wk = past?.week;
  const a = teams.get(m.homeId)!;
  const b = teams.get(m.awayId)!;
  const rootFor = rootPick ?? (you === b.id ? b.id : a.id);
  const p = m.homeWinProb ?? 0.5;
  const boxesA = m.boxes?.[a.id] ?? [];
  const boxesB = m.boxes?.[b.id] ?? [];
  const periods = m.scoringPeriods.filter((sp) => boxesA.some((x) => x.scoringPeriod === sp));
  const sp = tab ?? periods.at(-1) ?? null;
  const boxA = boxesA.find((x) => x.scoringPeriod === sp);
  const boxB = boxesB.find((x) => x.scoringPeriod === sp);

  const live = history.filter((h) => h.games[m.id] != null).map((h) => ({ t: h.t, v: h.games[m.id] }));
  // Week 14 was replayed after the D/ST fix; its live history used the old model.
  const replayed = !!replay && (replay.week === 14 || live.length < 2);
  const wp = replayed ? replay!.points.filter((h) => h.games[m.id] != null).map((h) => ({ t: h.t, v: h.games[m.id] })) : live;
  // The biggest swings (at most 8), numbered in time order.
  const swings = (replayed ? replay!.events : history.flatMap((h) => h.events ?? [])).filter((e) => e.matchupId === m.id)
    .sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta)).slice(0, 8).sort((x, y) => x.t - y.t);
  const swingText = (e: SwingEvent) => `${e.name} ${e.points >= 0 ? '+' : '\u2212'}${pts(Math.abs(e.points))} pts → ${teams.get(e.teamId)?.name} ${Math.round(Math.abs(e.delta) * 100)}% swing`;

  return (
    <>
      <div class="back-row"><a class="back" href={past ? `#/week/${past.week}` : '#/'}>← {past ? `All of week ${past.week}` : 'All games'}</a>{past && <a class="back" href={`#/recap/${past.week}`}>Week {past.week} recap</a>}</div>
      <div class="game-hero">
        <div class="gh-top"><span class="eyebrow">{m.label} · <span class="nowrap">{past ? (m.label === `Week ${past.week}` ? "Regular season" : `Week ${past.week}`) : weekLabel(m.matchupPeriod)}</span></span><span class="gh-actions">{past ? <ShareButton slug={`result-${m.id.toLowerCase()}`} /> : <ShareButton slug={`game-${m.id}`} />}<StatusPill m={m} /></span></div>
        <div class="gh-teams">
          <TeamSide team={a} pts={m.homePoints} proj={m.homeProjected} espn={espnTotal(m, a.id)} won={m.winnerId === a.id} status={m.status} rec={past ? past.records?.[a.id] ?? null : undefined} />
          <div class="gh-vs">vs</div>
          <TeamSide team={b} pts={m.awayPoints} proj={m.awayProjected} espn={espnTotal(m, b.id)} won={m.winnerId === b.id} status={m.status} right rec={past ? past.records?.[b.id] ?? null : undefined} />
        </div>
        {m.homeWinProb != null && (
          <div class="gh-prob">
            <span><b>{pct(p)}</b> win</span>
            <SplitBar left={p} leftColor={a.id === you ? 'var(--you)' : p >= 0.5 ? 'var(--text)' : 'var(--card-3)'} rightColor={b.id === you ? 'var(--you)' : p < 0.5 ? 'var(--text)' : 'var(--card-3)'} />
            <span>win <b>{pctRest(p)}</b></span>
          </div>
        )}
      </div>

      {!past && m.status !== 'final' && <Stake s={s} history={history} m={m} ids={[a.id, b.id]} />}

      {periods.length > 1 && (
        <div class="tabs">
          {periods.map((x) => <button key={x} class={x === sp ? 'active' : ''} onClick={() => setTab(x)}>Week {x}</button>)}
        </div>
      )}

      {boxA && boxB ? (
        <>
          <Section title="Lineups" sub={past ? "Fantasy points, with the pregame projection and how far above or below it each player finished." : "Points so far, with our projection (proj) and ESPN's. Tap a player for his outlook."}>
            <div class="lineup">
              <div class="lu-head">
                <span><TeamLogo team={a} size={24} /><b>{a.name}</b></span>
                <span />
                <span class="r"><b>{b.name}</b><TeamLogo team={b} size={24} /></span>
              </div>
              {boxA.starters.map((pa, i) => {
                const pb = boxB.starters[i];
                return (
                  <div class="lu-row" key={i}>
                    <PlayerCell p={pa} nfl={nflFor(pa, sp!)} week={wk} />
                    <div class="lu-slot">{pa.slot}</div>
                    {pb ? <PlayerCell p={pb} nfl={nflFor(pb, sp!)} week={wk} right /> : <div />}
                  </div>
                );
              })}
              <div class="lu-row total">
                <div class="lu-total"><b>{pts(boxA.points)}</b><TotalProj box={boxA} /></div>
                <div class="lu-slot">Total</div>
                <div class="lu-total r"><b>{pts(boxB.points)}</b><TotalProj box={boxB} /></div>
              </div>
            </div>
          </Section>

          <div class="grid-2 stats-row">
            <BoxStats box={boxA} name={a.name} />
            <BoxStats box={boxB} name={b.name} />
          </div>

          <div class="grid-2 tight">
            <Bench box={boxA} name={a.name} week={wk} />
            <Bench box={boxB} name={b.name} week={wk} />
          </div>
        </>
      ) : (
        <p class="muted">Lineups appear here once the week begins.</p>
      )}
      {!past && m.status !== 'final' && (s.sim.players ?? []).length > 0 && (
        <Section title="Who to root for" sub="Grouped by NFL game. How much a big game from each player (beating his projection) moves the team's chance to win.">
          <div class="seg">
            {[a, b].map((t) => <button key={t.id} class={rootFor === t.id ? 'on' : ''} onClick={() => setRootFor(t.id)}><TeamLogo team={t} size={24} /><span>{shortName(t)} fan</span></button>)}
          </div>
          <RootByGame s={s} teamId={rootFor} limit={10} />
        </Section>
      )}

      <PointsChart s={s} m={m} a={a.id} b={b.id} names={[a.name, b.name]} past={past} windows={replayed ? replay!.windows : s.gameWindows} />

      {wp.length > 1 && (
        <Section title="Win probability" sub={[replayed ? 'Replayed after the fact from NFL play-by-play, every 10 minutes; points are spread through each game where the play-by-play was incomplete.' : '', swings.length ? 'Numbered points mark the biggest swings and the player behind each one.' : ''].filter(Boolean).join(' ') || undefined}>
          <LineChart
            series={[{ name: a.name, color: 'var(--home)', points: wp }, { name: b.name, color: 'var(--away)', points: wp.map((x) => ({ t: x.t, v: 1 - x.v })) }]}
            markers={swings.map((e) => (e.delta >= 0 ? { t: e.t, v: e.wp, label: swingText(e), color: 'var(--home)' } : { t: e.t, v: 1 - e.wp, label: swingText(e), color: 'var(--away)' }))}
            windows={replayed ? replay!.windows : s.gameWindows}
          />
          {swings.length > 0 && (
            <div class="swings">
              {swings.map((e, i) => {
                const gain = e.teamId === a.id ? e.delta : -e.delta;
                return (
                  <div class="swing" key={i}>
                    <span class="swing-n" style={{ borderColor: e.delta >= 0 ? 'var(--home)' : 'var(--away)' }}>{i + 1}</span>
                    <span class="swing-text">
                      <span class="muted">{kickoff(e.t)}</span>{' '}
                      <b>{e.name}</b> {e.points >= 0 ? '+' : '−'}{pts(Math.abs(e.points))} pts → {teams.get(e.teamId)?.name} <span class={gain >= 0 ? 'up' : 'down'}>{gain >= 0 ? '+' : '−'}{Math.round(Math.abs(gain) * 100)}%</span>
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </Section>
      )}

      {m.status !== 'final' && (s.lineups ?? []).some((x) => x.matchupId === m.id) && (
        <div class="grid-2 tight">
          <LineupHelper s={s} teamId={a.id} matchupId={m.id} />
          <LineupHelper s={s} teamId={b.id} matchupId={m.id} />
        </div>
      )}

    </>
  );
}

function TotalProj({ box }: { box: TeamBox }) {
  if (box.starters.every((p) => p.game.state === 'final' || p.game.state === 'bye' || p.game.state === 'none')) return null;
  return <span class="lu-proj">{box.ourProjected != null && <span class="small">Projected {pts(box.ourProjected)}</span>}<span class="muted small">ESPN {pts(box.projected)}</span></span>;
}

/** rec: a past week's record after that week (null if unknown); undefined for this week (seed and record now). */
function TeamSide({ team, pts: score, proj, espn, won, status, right, rec }: { team: any; pts: number; proj: number; espn: number | null; won: boolean; status: string; right?: boolean; rec?: [number, number, number] | null }) {
  return (
    <a class={`gh-side ${right ? 'r' : ''} ${status === 'final' && !won ? 'lost' : ''}`} href={`#/team/${team.id}`}>
      <TeamLogo team={team} size={84} />
      <div class="gh-name">{team.name}</div>
      <div class="gh-meta">{rec === undefined ? `#${team.seed} seed · ${team.wins}-${team.losses}` : rec ? `${rec[0]}-${rec[1]}${rec[2] ? `-${rec[2]}` : ''} after this week` : ''}</div>
      <div class="gh-score">{status === 'upcoming' ? pts(proj) : pts(score)}</div>
      {status !== 'final' && <div class="gh-meta">{status === 'upcoming' ? <span>projected</span> : <span>Projected {pts(proj)}</span>}</div>}
      {status !== 'final' && espn != null && <div class="gh-meta">ESPN {pts(espn)}</div>}
    </a>
  );
}

function PlayerCell({ p, nfl, right, week }: { p: PlayerLine; nfl: NflGame | null; right?: boolean; week?: number }) {
  const delta = p.game.state === 'final' ? p.points - p.projected : null;
  return (
    <div class={`pc ${right ? 'r' : ''} ${p.game.state === 'live' ? 'is-live' : ''}`}>
      <Headshot p={p} size={46} />
      <div class="pc-info">
        <div class="pc-name"><a class="pl-link" href={playerHref(p.id, week)}>{p.name}</a>{p.injuryStatus && <span class="inj" title={p.injuryStatus.replace('_', ' ')}>{p.injuryStatus.slice(0, 1)}</span>}{p.played === false && <span class="inj dnp" title="Didn't play in his NFL game">DNP</span>}{p.game.state === 'bye' && week != null && <span class="inj dnp" title="His NFL team was on a bye">BYE</span>}</div>
        <div class="pc-meta">{p.pos} · {nfl ? <a href={`#/nfl/${nfl.id}`} title="Who this NFL game matters to">{p.proTeam} {p.opponent ?? ''}</a> : <>{p.proTeam} {p.opponent ?? ''}</>}</div>
        <GameStatus p={p} />
      </div>
      <div class="pc-pts">
        <div class="pc-score">{p.game.state === 'pre' ? '–' : pts(p.points)}</div>
        {p.ours != null && <div class="pc-meta">proj {pts(p.ours)}</div>}
        <div class="pc-meta">ESPN {pts(p.projected)}</div>
        {delta != null && <div class={`delta ${delta >= 0 ? 'up' : 'down'}`}>{delta >= 0 ? '+' : '−'}{pts(Math.abs(delta))}</div>}
      </div>
    </div>
  );
}

function BoxStats({ box, name }: { box: TeamBox; name: string }) {
  const left = Math.max(0, box.optimalPoints - box.points);
  const best = [...box.starters].sort((x, y) => (y.points - y.projected) - (x.points - x.projected))[0];
  const done = box.starters.every((p) => p.game.state === 'final' || p.game.state === 'bye' || p.game.state === 'none');
  return (
    <div class="card stats-card">
      <div class="card-head"><b>{name}</b></div>
      <div class="stat-grid">
        {box.starters.some((p) => p.played != null) ? (
          <div><span class="stat">{box.starters.filter((p) => p.played === false || p.game.state === 'bye').length}</span><span class="muted small">starters who didn't play</span></div>
        ) : (<>
          <div><span class="stat">{box.playersLeft}</span><span class="muted small">yet to play</span></div>
          <div><span class="stat">{box.playersLive}</span><span class="muted small">playing now</span></div>
        </>)}
        <div><span class="stat">{pts(box.benchPoints)}</span><span class="muted small">bench points</span></div>
        <div><span class="stat">{done ? pts(left) : '–'}</span><span class="muted small">left on bench</span></div>
      </div>
      {best && (best.game.state === 'live' || best.game.state === 'final') && (
        <div class="muted small">Biggest beat: <b>{best.name}</b> ({best.points - best.projected >= 0 ? '+' : '−'}{pts(Math.abs(best.points - best.projected))} vs projection)</div>
      )}
    </div>
  );
}

function Bench({ box, name, week }: { box: TeamBox; name: string; week?: number }) {
  return (
    <Section title={`${name} bench`}>
      <div class="bench">
        {box.bench.map((p) => (
          <div class="bench-row" key={p.id}>
            <Headshot p={p} size={32} />
            <div class="pc-info">
              <div class="pc-name">{p.slot === 'IR' ? p.name : <a class="pl-link" href={playerHref(p.id, week)}>{p.name}</a>}{p.slot === 'IR' && <span class="inj">IR</span>}{p.played === false && p.slot !== 'IR' && <span class="inj dnp" title="Didn't play in his NFL game">DNP</span>}</div>
              <div class="pc-meta">{p.pos} · {p.proTeam}</div>
            </div>
            <div class="pc-score sm">{p.game.state === 'bye' || p.game.state === 'none' ? <span class="muted">{p.game.state === 'bye' ? 'BYE' : '–'}</span> : p.game.state === 'pre' ? <span class="bench-proj">{p.ours != null && <span>proj {pts(p.ours)} · </span>}<span class="muted">ESPN</span> {pts(p.projected)}</span> : pts(p.points)}</div>
          </div>
        ))}
      </div>
    </Section>
  );
}

/**
 * Each team's starters' points through the week, play by play (from the same plays as the player pages), with
 * touchdowns and other big plays marked. Points the plays don't carry (a D/ST's points allowed, stat corrections)
 * are added when that player's NFL game ends.
 */
function PointsChart({ s, m, a, b, names, past, windows }: { s: LeagueState; m: Matchup; a: number; b: number; names: [string, string]; past?: WeekArchive; windows?: [number, number][] }) {
  const sps = m.scoringPeriods.filter((sp) => (m.boxes?.[a] ?? []).some((x) => x.scoringPeriod === sp));
  const v = past ? pastV(s) : s.updatedAt;
  const [plays, setPlays] = useState<Record<number, Record<number, GamePlay[]>> | null>(null);
  useEffect(() => {
    let alive = true;
    Promise.all(sps.map((sp) => loadPlays(sp, v).then((x) => [sp, x] as const))).then((l) => alive && setPlays(Object.fromEntries(l)));
    return () => { alive = false; };
  }, [sps.join(','), v]);
  if (!plays) return null;
  const games = past?.nflGames ?? s.nflGames ?? [];
  type Ev = { t: number; pts: number; team: number; name: string; play?: GamePlay };
  const evs: Ev[] = [];
  for (const team of [a, b]) for (const box of m.boxes?.[team] ?? []) {
    const all = plays[box.scoringPeriod] ?? {};
    // When each NFL team's game ended: its players' last play (any rostered player), else kickoff + 3 hours.
    const endOf = (pro: string) => {
      let end = 0;
      for (const [pid, l] of Object.entries(all)) for (const p of l) if (p.wc && (box.starters.concat(box.bench).find((x) => String(x.id) === pid)?.proTeam ?? '') === pro) end = Math.max(end, p.wc);
      const g = games.find((x) => x.home === pro || x.away === pro);
      return end || (g ? g.kickoff + 3 * 3600e3 : 0);
    };
    for (const p of box.starters) {
      const l = (all[p.id] ?? []).filter((x) => Number.isFinite(x.wc));
      let sum = 0;
      for (const x of l) { evs.push({ t: x.wc!, pts: x.pts ?? 0, team, name: p.name, play: x }); sum += x.pts ?? 0; }
      const g = games.find((x) => x.home === p.proTeam || x.away === p.proTeam);
      const final = past || g?.state === 'final';
      const rest = (p.points ?? 0) - sum;
      if (final && Math.abs(rest) > 0.05) { const t = Math.max(endOf(p.proTeam), l.at(-1)?.wc ?? 0); if (t) evs.push({ t: t + 1000, pts: rest, team, name: p.name }); }
    }
  }
  if (evs.length < 2) return null;
  evs.sort((x, y) => x.t - y.t);
  const t0 = Math.min(evs[0].t - 15 * 60e3, ...(windows ?? []).filter(([s0, s1]) => s1 >= evs[0].t && s0 <= evs[0].t).map(([s0]) => s0));
  const tot = { [a]: 0, [b]: 0 } as Record<number, number>;
  const series: Record<number, { t: number; v: number }[]> = { [a]: [{ t: t0, v: 0 }], [b]: [{ t: t0, v: 0 }] };
  const marks: { t: number; v: number; label: string; color: string; size: number }[] = [];
  for (const e of evs) {
    // Steps, not slopes: hold the score until the play, then jump.
    const prev = series[e.team].at(-1)!;
    if (prev.t < e.t - 1) series[e.team].push({ t: e.t - 1, v: prev.v });
    tot[e.team] += e.pts;
    series[e.team].push({ t: e.t, v: Math.round(tot[e.team] * 100) / 100 });
    if (e.play && (e.play.td || Math.abs(e.pts) >= 6)) marks.push({ t: e.t, v: tot[e.team], size: Math.abs(e.pts), color: e.team === a ? 'var(--home)' : 'var(--away)',
      label: `${e.name} ${e.pts >= 0 ? '+' : '\u2212'}${pts(Math.abs(e.pts))}: ${e.play.text.replace(/\s*[A-Z]\.\w+ extra point.*$/, '').slice(0, 120)}` });
  }
  for (const tm of [a, b]) if (series[tm].at(-1)!.t < evs.at(-1)!.t) series[tm].push({ t: evs.at(-1)!.t, v: series[tm].at(-1)!.v });
  const end = past ? undefined : Date.now();
  if (end && end > evs.at(-1)!.t) for (const tm of [a, b]) series[tm].push({ t: Math.min(end, (windows?.at(-1)?.[1] ?? end)), v: series[tm].at(-1)!.v });
  // The biggest plays (at most 10) get numbers, in time order.
  const top = [...marks].sort((x, y) => y.size - x.size).slice(0, 10).sort((x, y) => x.t - y.t);
  const yMax = Math.max(20, Math.ceil(Math.max(tot[a], tot[b]) / 10) * 10 + 10);
  return (
    <Section title="Points through the week" sub="Each team's starters, play by play. Numbered points mark touchdowns and other big plays; a D/ST's points allowed are added when its game ends.">
      <LineChart series={[{ name: names[0], color: 'var(--home)', points: series[a] }, { name: names[1], color: 'var(--away)', points: series[b] }]}
        yMax={yMax} format={(x) => pts(x)} markers={top} windows={windows} />
      {top.length > 0 && (
        <div class="swings">
          {top.map((e, i) => (
            <div class="swing" key={i}>
              <span class="swing-n" style={{ borderColor: e.color }}>{i + 1}</span>
              <span class="swing-text"><span class="muted">{kickoff(e.t)}</span>{' '}{e.label}</span>
            </div>
          ))}
        </div>
      )}
    </Section>
  );
}

/** What winning or losing this game means: the next round and the title (or Toilet Bowl) odds either way. */
function Stake({ s, history, m, ids }: { s: LeagueState; history: HistoryPoint[]; m: Matchup; ids: number[] }) {
  const teams = teamMap(s);
  const base = weekBaseline(s, history);
  const rows = ids.map((id) => {
    const t = teams.get(id)!, o = s.sim.teams.find((x) => x.teamId === id);
    if (!o) return null;
    if (m.bracket === 'winners') {
      const d = base ? Math.round((o.title - (base.p.title[id] ?? o.title)) * 100) : 0;
      const next = m.matchupPeriod === 14 ? 'the semifinal' : m.matchupPeriod === 15 ? 'the championship' : 'the title';
      return (
        <div class="stake-row" key={id}>
          <TeamLogo team={t} size={36} />
          <div>
            <b>{t.name}</b>
            <span>Win: {m.label === 'Championship' ? 'the title' : <>into {next}{o.winNext != null ? <>, title odds rise to <b class="num">{pct(o.winNext)}</b></> : null}</>} · Lose: out of the title race</span>
            <span>Title odds now {pct(o.title)} {base && <i class={d < 0 ? 'dn' : ''}>({d === 0 ? `no change since ${base.day}` : `${d > 0 ? '▲' : '▼'}${Math.abs(d)} since ${base.day}`})</i>}</span>
          </div>
        </div>
      );
    }
    if (o.toiletIfWinNext != null && o.toiletIfLoseNext != null) {
      return (
        <div class="stake-row" key={id}>
          <TeamLogo team={t} size={36} />
          <div>
            <b>{t.name}</b>
            <span>Chance to lose the Toilet Bowl: {pct(o.toiletLoser)} now · <b class="num">{pct(o.toiletIfWinNext)}</b> with a win · <b class="num">{pct(o.toiletIfLoseNext)}</b> with a loss</span>
          </div>
        </div>
      );
    }
    return null;
  }).filter(Boolean);
  if (!rows.length) return null;
  return (
    <a class="card stake" href={m.bracket === 'winners' ? '#/race' : '#/toilet'}>
      <div class="stake-h">What's at stake <span>{m.bracket === 'winners' ? 'Bracket ›' : 'Toilet Bowl ›'}</span></div>
      {rows}
    </a>
  );
}

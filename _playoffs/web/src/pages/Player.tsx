import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { dataUrl, kickoff, pastV, pct, pts, teamMap, usePlayerWeeks, useWeekArchive, type LeagueState, type PlayerOutlook, type PlayerWeeks } from '../lib';
import { Empty, Headshot, Section, ShareButton, TeamLogo } from '../components';
import { GameView } from './GameView';

/** Outlook files are per scoring period; each is fetched once per data update. */
const cache = new Map<string, Promise<PlayerOutlook[]>>();
function loadWeek(sp: number, v: number): Promise<PlayerOutlook[]> {
  const key = `${sp}:${v}`;
  if (!cache.has(key)) {
    // Older updates are never read again: drop them so a page left open all game day doesn't pile up copies.
    for (const k of cache.keys()) if (k.startsWith(`${sp}:`)) cache.delete(k);
    cache.set(key, fetch(dataUrl(`players-${sp}.json`, v)).then((r) => (r.ok ? r.json() : [])).catch(() => {
      cache.delete(key);
      return [];
    }));
  }
  return cache.get(key)!;
}

const headshotUrl = (o: PlayerOutlook) => o.pos === 'D/ST'
  ? `https://a.espncdn.com/i/teamlogos/nfl/500/${o.nfl.toLowerCase()}.png`
  : `https://a.espncdn.com/i/headshots/nfl/players/full/${o.id}.png`;
const nflLogo = (abbrev: string) => (abbrev && abbrev !== 'FA' ? `https://a.espncdn.com/i/teamlogos/nfl/500/${abbrev.toLowerCase()}.png` : '');

/** Chance of at least x points if he plays (from the published over[] table). */
function over(o: PlayerOutlook, x: number): number {
  const k = Math.ceil(x) - o.hist.lo;
  if (k <= 0) return 1;
  if (k >= o.over.length) return 0;
  return o.over[k];
}

/** A player's page: this week's outlook (live state), or any finished week he was on a roster (#/player/<id>/<week>). */
export function PlayerPage({ s, id, sp }: { s: LeagueState; id: number; sp?: number }) {
  const pw = usePlayerWeeks(s);
  const entry = pw?.[id] ?? null;
  const past = entry?.w.map((x) => x[0]) ?? [];
  if (sp != null && sp !== s.currentScoringPeriod && past.includes(sp)) return <PastPlayer s={s} id={id} week={sp} entry={entry!} />;
  return <CurrentPlayer s={s} id={id} sp={sp} entry={entry} fallback={pw == null ? undefined : past.length ? past[past.length - 1] : null} />;
}

/** Week tabs: every finished week he was rostered, then this week. */
function WeekTabs({ id, entry, now, active }: { id: number; entry: PlayerWeeks[string] | null; now: number | null; active: number }) {
  const weeks = [...(entry?.w.map((x) => x[0]) ?? []), ...(now != null ? [now] : [])];
  if (weeks.length < 2) return null;
  return (
    <div class="rc-weeks pl-weeks">
      {weeks.map((w) => <a key={w} href={`#/player/${id}/${w}`} class={w === active ? 'active' : ''}>{w === now ? `Wk ${w} (now)` : `Wk ${w}`}</a>)}
    </div>
  );
}

/** His season, week by week (finished weeks). */
function SeasonLog({ s, id, entry, active }: { s: LeagueState; id: number; entry: PlayerWeeks[string] | null; active?: number }) {
  if (!entry?.w.length) return null;
  const teams = teamMap(s);
  const total = entry.w.reduce((t, x) => t + (x[5] ? x[3] : 0), 0);
  return (
    <Section title="Season log" sub={`Fantasy points each finished week, and whether he was in the lineup (${pts(total)} points while starting).`}>
      <div class="card table-wrap">
        <table class="table pl-log">
          <thead><tr><th>Week</th><th>Fantasy team</th><th class="num">Points</th><th class="num sr-hide-sm">ESPN proj.</th><th>Lineup</th></tr></thead>
          <tbody>
            {entry.w.map(([w, t, mid, p, pr, st, pl]) => (
              <tr key={w} class={w === active ? 'active' : ''}>
                <td><a href={`#/player/${id}/${w}`}><span class="sr-hide-sm">Week </span>{w}</a></td>
                <td><a href={`#/game/${mid}/${w}`}>{teams.get(t)?.name ?? '?'}</a></td>
                <td class="num"><b>{pts(p)}</b></td>
                <td class="num muted sr-hide-sm">{pts(pr)}</td>
                <td class={st ? '' : 'muted'}>{st ? 'started' : 'bench'}{pl === 0 && <span class="inj dnp">DNP</span>}{pl === -1 && <span class="inj dnp">BYE</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

/** A finished week: his line from that week's box score, and his plays from that game. */
function PastPlayer({ s, id, week, entry, note }: { s: LeagueState; id: number; week: number; entry: PlayerWeeks[string]; note?: string }) {
  const a = useWeekArchive(s, week);
  const teams = teamMap(s);
  const row = entry.w.find((x) => x[0] === week)!;
  const m = a?.matchups.find((x) => x.id === row[2]);
  const p = m ? Object.values(m.boxes ?? {}).flatMap((l) => l.flatMap((b) => [...b.starters, ...b.bench])).find((x) => x.id === id) : undefined;
  const team = teams.get(row[1]);
  const opp = m ? teams.get(m.homeId === row[1] ? (m.awayId ?? -1) : m.homeId) : undefined;
  const nfl = p && a ? a.nflGames.find((g) => g.home === p.proTeam || g.away === p.proTeam) : undefined;
  const now = s.currentScoringPeriod;
  const diff = row[3] - row[4];
  const rosteredNow = s.matchups.some((x) => Object.values(x.boxes ?? {}).some((l) => l.some((b) => b.scoringPeriod === now && [...b.starters, ...b.bench].some((q) => q.id === id))));
  return (
    <>
      {note && <div class="card muted small pl-note">{note}</div>}
      <div class="pl-hero card">
        {p ? <Headshot p={p} size={96} /> : <Headshot p={{ id, name: entry.n, pos: entry.p } as any} size={96} />}
        <div class="pl-hero-info">
          <h1 class="pl-name">{entry.n}</h1>
          <div class="muted">{entry.p}{p ? ` · ${p.proTeam}${p.opponent ? ` ${p.opponent.replace(/^@/, '@ ')}` : ''}` : ''}</div>
          {nfl && nfl.homeScore != null && <span class="pl-game"><b>{nfl.away} {nfl.awayScore ?? 0} – {nfl.home} {nfl.homeScore ?? 0}</b><span class="muted small">Final</span></span>}
          <a class="pl-team" href={`#/game/${row[2]}/${week}`}><TeamLogo team={team} size={24} /><span>{team?.name ?? '?'}</span><span class="muted small">· {row[5] ? 'started' : 'on the bench'}{opp ? ` vs ${opp.name}` : ''}</span>{row[6] === 0 && <span class="inj dnp">didn't play</span>}</a>
        </div>
      </div>
      <WeekTabs id={id} entry={entry} now={rosteredNow ? now : null} active={week} />
      <Section title={`Week ${week}`}>
        <div class="card pl-tiles">
          <div><span class="stat">{pts(row[3])}</span><span class="muted small">fantasy points</span></div>
          <div><span class="stat muted-stat">{pts(row[4])}</span><span class="muted small">ESPN's projection</span></div>
          {p?.ours != null && <div><span class="stat">{pts(p.ours)}</span><span class="muted small">our projection</span></div>}
          {row[6] === 1 ? <div><span class={`stat ${diff >= 0 ? 'up' : 'down'}`}>{diff >= 0 ? '+' : '−'}{pts(Math.abs(diff))}</span><span class="muted small">vs ESPN</span></div>
            : <div><span class="stat down">{row[6] === -1 ? 'Bye' : "Didn't play"}</span><span class="muted small">{row[6] === -1 ? 'his NFL team was off' : 'wasn\'t active in an NFL game that week'}</span></div>}
        </div>
        {rosteredNow && <div class="muted small wk-links"><a href={`#/player/${id}`}>This week →</a></div>}
      </Section>
      {p && p.game.state !== 'bye' && p.game.state !== 'none' && <GameView key={`${id}-${week}`} id={id} sp={week} v={pastV(s)} pos={entry.p} done />}
      <SeasonLog s={s} id={id} entry={entry} active={week} />
    </>
  );
}

function CurrentPlayer({ s, id, sp: spArg, entry, fallback }: { s: LeagueState; id: number; sp?: number; entry: PlayerWeeks[string] | null; fallback: number | null | undefined }) {
  const teams = teamMap(s);
  const first = s.currentScoringPeriod;
  const weeks = useMemo(() => {
    // Only the week in progress is published for now (later weeks can be added by listing them here).
    return [first];
  }, [first]);
  const [loadedRows, setRows] = useState<{ id: number; r: Record<number, PlayerOutlook | null> }>({ id, r: {} });
  // Rows still held for the previous player (between navigating and the new lookup) aren't shown.
  const rows = loadedRows.id === id ? loadedRows.r : {};
  useEffect(() => {
    let alive = true;
    Promise.all(weeks.map((sp) => loadWeek(sp, s.updatedAt))).then((all) => {
      if (!alive) return;
      const r: Record<number, PlayerOutlook | null> = {};
      weeks.forEach((sp, k) => { r[sp] = all[k].find((p) => p.id === id) ?? null; });
      setRows({ id, r });
    });
    return () => { alive = false; };
  }, [id, s.updatedAt, weeks.join()]);

  const have = weeks.filter((sp) => rows[sp]);
  const sp = spArg && rows[spArg] ? spArg : have[0];
  const o = sp != null ? rows[sp] : null;
  const loaded = weeks.every((w) => w in rows);
  if (!o) {
    if (loaded && fallback != null && entry) return <PastPlayer s={s} id={id} week={fallback} entry={entry} note={spArg != null && spArg !== fallback ? `He wasn't on a roster in week ${spArg}. Showing week ${fallback}, his last week on a roster.` : `He isn't on a roster in the league now. Showing week ${fallback}, his last week on a roster.`} />;
    return loaded && fallback !== undefined ? <Empty>This player hasn't been on a roster in the league this season.</Empty> : <div class="loading"><div class="spinner" />Loading the player…</div>;
  }

  const team = teams.get(o.teamId);
  const g = sp === first ? s.nflGames?.find((x) => x.home === o.nfl || x.away === o.nfl) : undefined;
  const live = o.state === 'live';
  const line = { id: o.id, name: o.name, pos: o.pos as any, headshot: headshotUrl(o), teamLogo: nflLogo(o.nfl) } as any;
  const impact = sp === first ? s.sim.players?.find((p) => p.playerId === o.id) : undefined;

  return (
    <>
      <div class="pl-hero card">
        <Headshot p={line} size={96} />
        <div class="pl-hero-info">
          <h1 class="pl-name">{o.name}{o.status && o.status !== 'ACTIVE' && <span class="inj" title={o.status.replace('_', ' ')}>{o.status.replace('_', ' ').toLowerCase()}</span>}</h1>
          <div class="muted">{o.pos} · {o.nfl}{o.opp ? (g && g.away === o.nfl ? ` @ ${o.opp}` : ` vs ${o.opp}`) : ''} <ShareButton slug={`player-${Math.abs(o.id)}`} /></div>
          {g && (
            <a class="pl-game" href={`#/nfl/${g.id}`}>
              {g.state === 'pre' ? <>Kickoff {kickoff(g.kickoff)}</> : <>
                {g.state === 'live' && <span class="pill live sm"><span class="dot" />Live</span>}
                <b>{g.away} {g.awayScore ?? 0} – {g.home} {g.homeScore ?? 0}</b><span class="muted small">{g.detail}</span>
              </>}
            </a>
          )}
          <a class="pl-team" href={`#/team/${o.teamId}`}><TeamLogo team={team} size={24} /><span>{team?.name ?? '?'}</span><span class="muted small">· {o.starter ? 'starting' : 'on the bench'}</span></a>
        </div>
      </div>

      <WeekTabs id={id} entry={entry} now={first} active={sp!} />

      {o.state === 'bye' ? (
        <Section title={`Week ${sp}`}><Empty>{o.nfl === 'FA' ? 'He isn\'t on an NFL team right now' : `No NFL game for ${o.nfl} this week`}, so no points.</Empty></Section>
      ) : o.state === 'pre' && (o.pPlay <= 0 || (o.proj <= 0 && o.pct[4] <= 0)) ? (
        <Section title={`Week ${sp}`}><Empty>{o.pPlay <= 0
          ? `He's listed as ${(o.status ?? 'out').replace('_', ' ').toLowerCase()}, so the simulation has him scoring 0 this week.`
          : 'ESPN projects him for 0 points (not expected to see the field), so the simulation has him at 0 this week.'}</Empty></Section>
      ) : (
        <Outlook o={o} live={live} />
      )}

      {sp === first && <GameView key={o.id} id={o.id} sp={sp} v={s.updatedAt} pos={o.pos} />}

      {impact && impact.effects.length > 0 && (
        <Section title="Why he matters this week" sub="How a big week from him (beating his projection) vs a miss moves each team's chances, weighted by how often he's in a lineup.">
          <div class="card">
            {impact.effects.slice().sort((a, b) => Math.abs(b.odds) + Math.abs(b.win ?? 0) - Math.abs(a.odds) - Math.abs(a.win ?? 0)).slice(0, 8).map((e) => (
              <div class="pl-effect" key={e.teamId}>
                <a href={`#/team/${e.teamId}`} class="pl-effect-team"><TeamLogo team={teams.get(e.teamId)} size={22} /><span>{teams.get(e.teamId)?.name}</span></a>
                {e.win != null && Math.abs(e.win) >= 0.005 && <span class={e.win >= 0 ? 'up' : 'down'}>{signed(e.win)} to win this week</span>}
                {Math.abs(e.odds) >= 0.005 && <span class={e.odds >= 0 ? 'up' : 'down'}>{signed(e.odds)} {e.kind === 'title' ? 'title odds' : 'to avoid the Toilet Bowl'}</span>}
              </div>
            ))}
          </div>
        </Section>
      )}
      <SeasonLog s={s} id={id} entry={entry} />
    </>
  );
}

const signed = (x: number) => `${x >= 0 ? '+' : '−'}${Math.round(Math.abs(x) * 100)}%`;

function Outlook({ o, live }: { o: PlayerOutlook; live: boolean }) {
  // Eight quick picks in steps of 5 (2 when the range is narrow, late in a game), starting just below the likely range (so a live game doesn't show 100%, 100%, ...).
  const step = o.pct[4] - o.pct[0] < 15 ? 2 : 5;
  // The slider starts on one of the quick picks.
  const defaultX = Math.max(step, Math.round((live ? o.mean : o.proj) / step) * step);
  const [x, setX] = useState(defaultX);
  useEffect(() => setX(defaultX), [o.id, o.sp]);
  const final = o.state === 'final';
  const plays = o.pPlay;
  const maybe = plays < 0.995;
  const start = Math.max(step, Math.floor(o.pct[0] / step) * step);
  const thresholds = Array.from({ length: 8 }, (_, k) => start + step * k);
  const max = o.hist.lo + o.hist.p.length;

  if (final) {
    return (
      <Section title="Final">
        <div class="card pl-tiles"><div><span class="stat">{pts(o.sofar)}</span><span class="muted small">points (projected {pts(o.proj)})</span></div></div>
      </Section>
    );
  }
  return (
    <>
      <Section title={live ? 'Rest of the game' : 'Outlook'} sub={live
        ? `He has ${pts(o.sofar)} so far with about ${Math.round(o.left * 100)}% of his game left. The simulation keeps those points and simulates only the rest.`
        : 'From the same simulation as the odds: our projection, how boom-or-bust his position and he have been this season, and his injury status.'}>
        <div class="card pl-tiles">
          <div><span class="stat">{pts(live ? o.mean : o.proj)}</span><span class="muted small">{live ? 'expected final' : 'our projection'}{maybe ? ' if he plays' : ''}</span></div>
          {o.espn != null && <div><span class="stat muted-stat">{pts(o.espn)}</span><span class="muted small">ESPN's projection</span></div>}
          <div><span class="stat">{pts(o.pct[2])}+</span><span class="muted small">half the time he scores at least this</span></div>
          <div><span class="stat">{pts(o.pct[0])}–{pts(o.pct[4])}</span><span class="muted small">likely range (80% of runs)</span></div>
          {live ? <div><span class="stat">{pts(o.sofar)}</span><span class="muted small">so far</span></div>
            : <div><span class="stat">{pct(plays)}</span><span class="muted small">chance he plays</span></div>}
        </div>
      </Section>

      <Why o={o} live={live} />

      <Section title="How many points?" sub={maybe ? `Chances if he plays. He plays in about ${pct(plays)} of simulations; otherwise he scores 0.` : undefined}>
        <div class="card">
          <Dist o={o} x={x} />
          <div class="pl-slider">
            <label for="pl-x">Chance of at least <b>{x}</b> points</label>
            <input id="pl-x" type="range" min={Math.max(0, Math.floor(o.hist.lo))} max={Math.max(defaultX + 5, max)} step={1} value={x} onInput={(e) => setX(Number((e.target as HTMLInputElement).value))} />
            <b class="pl-slider-val">{pct(over(o, x))}</b>
          </div>
          <div class="pl-thresholds">
            {thresholds.map((t) => (
              <button key={t} class={t === x ? 'active' : ''} onClick={() => setX(t)}>
                <span class="muted small">{t}+ pts</span><b>{pct(over(o, t))}</b>
              </button>
            ))}
          </div>
        </div>
      </Section>
    </>
  );
}

/** Distribution of simulated points: one bar per point, bars at or above the chosen threshold highlighted. */
function Dist({ o, x }: { o: PlayerOutlook; x: number }) {
  const [hover, setHover] = useState<number | null>(null);
  // Drawn at the container's real width so labels stay readable on phones.
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(640);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.max(260, Math.round(el.clientWidth))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = W < 500 ? 170 : 210, padL = 8, padR = 8, padB = 24, padT = 10;
  const bins = o.hist.p;
  const n = bins.length;
  const top = Math.max(...bins, 0.001);
  const bw = (W - padL - padR) / n;
  const X = (v: number) => padL + (v - o.hist.lo) * bw;
  const Y = (p: number) => padT + (H - padT - padB) * (1 - p / top);
  // Axis labels every 1-2 points on a narrow range (late in a game), else every 5 or 10.
  const step = n <= 10 ? 1 : n <= 20 ? 2 : n * 28 > W ? 10 : 5;
  const ticks: number[] = [];
  for (let t = Math.ceil(o.hist.lo / step) * step; t <= o.hist.lo + n; t += step) ticks.push(t);
  const hb = hover != null ? bins[hover] : null;
  return (
    <div class="pl-dist" ref={box}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Distribution of ${o.name}'s simulated points`} onMouseLeave={() => setHover(null)}>
        {bins.map((p, k) => {
          const v = o.hist.lo + k;
          const on = v >= x;
          return (
            <g key={k} onMouseEnter={() => setHover(k)} onClick={() => setHover(k)}>
              <rect x={X(v)} y={padT} width={bw} height={H - padT - padB} fill="transparent" />
              <rect x={X(v) + 1} y={Y(p)} width={Math.max(1, bw - 2)} height={Math.max(0, H - padB - Y(p))} rx={Math.min(3, bw / 3)}
                fill={on ? 'var(--accent)' : '#3a4a63'} opacity={hover == null || hover === k ? 1 : 0.75} />
            </g>
          );
        })}
        <line x1={X(o.mean)} x2={X(o.mean)} y1={padT} y2={H - padB} stroke="var(--text-2)" stroke-dasharray="4 4" stroke-width={1.5} />
        <text x={X(o.mean) + 4} y={padT + 10} class="pl-axis">avg {pts(o.mean)}</text>
        <line x1={padL} x2={W - padR} y1={H - padB} y2={H - padB} stroke="var(--line)" />
        {ticks.map((t) => <text key={t} x={X(t)} y={H - 6} text-anchor="middle" class="pl-axis">{t}</text>)}
      </svg>
      <div class="muted small pl-dist-note">
        {hover != null && hb != null
          ? <><b>{o.hist.lo + hover}–{o.hist.lo + hover + 1} points</b>: {pct(hb, 1)} of runs{hover === n - 1 ? ' (or more)' : ''}</>
          : <>Each bar is one point of fantasy scoring; bright bars are {x}+ points. Tap or hover a bar for its share of runs.</>}
      </div>
    </div>
  );
}

/** Plain-language reasons our projection differs from ESPN's. */
function Why({ o, live }: { o: PlayerOutlook; live: boolean }) {
  const a = o.adj;
  if (!a || o.espn == null) return null;
  const pc = (f: number) => `${f >= 1 ? '+' : '\u2212'}${Math.round(Math.abs(f - 1) * 100)}%`;
  const items: string[] = [];
  if (Math.abs(a.line - 1) >= 0.01) items.push(`${pc(a.line)} for the betting line: Vegas expects ${o.pos === 'D/ST' ? `${o.opp ?? 'the opponent'} to score ${a.line > 1 ? 'less' : 'more'}` : `${o.nfl} to score ${a.line > 1 ? 'more' : 'less'}`} than an average team.`);
  if (Math.abs(a.form - 1) >= 0.01) items.push(`${pc(a.form)} for recent form against this opponent (last four games, and ${o.pos === 'D/ST' ? `how defenses have scored against ${o.opp ?? 'the opponent'}` : `how ${o.opp ?? 'the opponent'} has defended ${o.pos}s`}).`);
  if (live && Math.abs(a.usage - 1) >= 0.01) items.push(`${pc(a.usage)} for the rest of the game because he's getting ${a.usage > 1 ? 'more' : 'less'} work than projected so far (${o.pos === 'QB' ? 'pass attempts and carries' : 'carries and targets'}).`);
  const sc = a.script ?? 1;
  if (live && Math.abs(sc - 1) >= 0.01) items.push(`${pc(sc)} for the rest of the game because of the score: ${sc < 1
    ? (o.pos === 'RB' ? `${o.nfl} is behind and will lean on the pass` : `${o.nfl} is ahead and will lean on the run${sc <= 0.75 ? ', and with a big lead the starters may sit' : ''}`)
    : (o.pos === 'RB' ? `${o.nfl} is ahead and will run to burn clock` : `${o.nfl} is behind and has to throw`)}.`);
  if (live) items.push(`${pts(o.sofar)} points banked, with about ${Math.round(o.left * 100)}% of his game left.`);
  if (!items.length) items.push('No adjustment this week: our number matches ESPN\'s.');
  return (
    <Section title="Our projection vs ESPN's">
      <div class="card"><ul class="pl-why">{items.map((t) => <li key={t}>{t}</li>)}</ul></div>
    </Section>
  );
}

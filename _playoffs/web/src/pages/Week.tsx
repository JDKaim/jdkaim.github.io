import { useEffect, useRef } from 'preact/hooks';
import { MatchupCard, Section } from '../components';
import { pastWeeks, pts, teamMap, useWeekArchive, type LeagueState } from '../lib';

/** Any finished week: every matchup's final score, each linking to its full box score. */
export function WeekPage({ s, week: arg }: { s: LeagueState; week?: number }) {
  const weeks = pastWeeks(s);
  const week = arg && weeks.includes(arg) ? arg : weeks.at(-1) ?? null;
  const a = useWeekArchive(s, week);
  const teams = teamMap(s);
  // Keep the chosen week in view in the scrolling strip.
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = strip.current, x = el?.querySelector<HTMLElement>('a.active');
    if (el && x) el.scrollLeft = x.offsetLeft - el.offsetLeft - (el.clientWidth - x.offsetWidth) / 2;
  }, [week, weeks.length]);
  if (week == null) return <div class="loading">Past weeks appear once a week is in the books.</div>;
  const games = (a?.matchups ?? []).filter((m) => m.awayId != null);
  const top = (a?.matchups ?? []).flatMap((m) => Object.entries(m.boxes ?? {}).flatMap(([t, l]) => l.flatMap((b) => b.starters.map((p) => ({ p, t: Number(t) })))))
    .sort((x, y) => y.p.points - x.p.points).slice(0, 5);
  // Starters who never got on the field (injured, inactive or benched by their NFL team) or were on a bye.
  const zeros = (a?.matchups ?? []).flatMap((m) => Object.entries(m.boxes ?? {}).flatMap(([t, l]) => l.flatMap((b) => b.starters
    .filter((p) => p.played === false || p.game.state === 'bye').map((p) => ({ p, t: Number(t), m: m.id })))));
  return (
    <>
      <Section title={`Week ${week}`} sub="Every matchup from a finished week. Open one for both lineups, the bench, and each player's plays from that game.">
        <div class="rc-weeks" ref={strip}>
          {weeks.map((w) => <a key={w} href={`#/week/${w}`} class={w === week ? 'active' : ''}>{w >= 14 ? `Wk ${w}` : w}</a>)}
          <a href="#/">Now</a>
        </div>
        <div class="wk-links small"><a href={`#/recap/${week}`}>Week {week} recap →</a></div>
      </Section>
      {a === undefined ? <div class="loading"><div class="spinner" />Loading week {week}…</div>
        : !a ? <div class="card muted">This week's box scores aren't ready yet. They're added a few weeks at a time with each refresh.</div>
        : (
          <>
            <div class="grid-2">{games.map((m) => <MatchupCard key={m.id} m={m} teams={teams} href={`#/game/${m.id}/${week}`} records={a.records ?? null} />)}</div>
            <Section title="Started but didn't play" sub="Starters who never got into their NFL game (ruled out, inactive, held out or without a team) or whose team was on a bye.">
              <div class="card">
                {zeros.length ? zeros.map(({ p, t, m }) => (
                  <div key={`${t}-${p.id}`} class="wk-top">
                    <a href={`#/player/${p.id}/${week}`}><b>{p.name}</b></a><span class="muted small">{p.pos} · {p.proTeam} · started by <a href={`#/game/${m}/${week}`}>{teams.get(t)?.name}</a></span><span class="wk-pts"><span class="inj dnp">{p.game.state === 'bye' ? 'BYE' : 'DNP'}</span></span>
                  </div>
                )) : <span class="muted">Every starter played this week.</span>}
              </div>
            </Section>
            {top.length > 0 && (
              <Section title="Top scorers">
                <div class="card">
                  {top.map(({ p, t }) => (
                    <a key={p.id} class="wk-top" href={`#/player/${p.id}/${week}`}>
                      <b>{p.name}</b><span class="muted small">{p.pos} · {teams.get(t)?.name}</span><span class="wk-pts">{pts(p.points)}</span>
                    </a>
                  ))}
                </div>
              </Section>
            )}
          </>
        )}
    </>
  );
}

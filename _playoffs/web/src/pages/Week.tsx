import { useEffect, useRef } from 'preact/hooks';
import { MatchupCard, Section, ShareButton } from '../components';
import { pastWeeks, teamMap, useFollow, useWeekArchive, type LeagueState } from '../lib';
import { Recap } from './Recap';

/** Any finished week: every matchup's final score, each linking to its full box score. */
export function WeekPage({ s, week: arg }: { s: LeagueState; week?: number }) {
  const weeks = pastWeeks(s);
  const week = arg && weeks.includes(arg) ? arg : weeks.at(-1) ?? null;
  const a = useWeekArchive(s, week);
  const teams = teamMap(s);
  const you = useFollow();
  // Keep the chosen week in view in the scrolling strip.
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = strip.current, x = el?.querySelector<HTMLElement>('a.active');
    if (el && x) el.scrollLeft = x.offsetLeft - el.offsetLeft - (el.clientWidth - x.offsetWidth) / 2;
  }, [week, weeks.length]);
  if (week == null) return <div class="loading">Past weeks appear once a week is in the books.</div>;
  const mine = (m: { homeId: number; awayId: number | null }) => you != null && (m.homeId === you || m.awayId === you);
  const games = (a?.matchups ?? []).filter((m) => m.awayId != null).sort((x, y) => Number(mine(y)) - Number(mine(x)));
  // Starters who never got on the field (injured, inactive or benched by their NFL team) or were on a bye.
  const zeros = (a?.matchups ?? []).flatMap((m) => Object.entries(m.boxes ?? {}).flatMap(([t, l]) => l.flatMap((b) => b.starters
    .filter((p) => p.played === false || p.game.state === 'bye').map((p) => ({ p, t: Number(t), m: m.id })))));
  return (
    <>
      <div class="share-head"><h1 class="page-title">Week {week}</h1>{(s.lastRecapWeek ?? 0) >= week && <ShareButton slug={`recap-${week}`} />}</div>
      <div class="rc-weeks" ref={strip}>
          {weeks.map((w) => <a key={w} href={`#/week/${w}`} class={w === week ? 'active' : ''}>{w >= 14 ? `Wk ${w}` : w}</a>)}
          <a href="#/">Now</a>
      </div>
      {a === undefined ? <div class="loading"><div class="spinner" />Loading week {week}…</div>
        : !a ? <div class="card muted">This week's box scores aren't ready yet. They're added a few weeks at a time with each refresh.</div>
        : (
          <>
            <Section title="Results" sub="Open a game for both lineups, the bench, and each player's plays.">
            <div class="grid-2">{games.map((m) => <MatchupCard key={m.id} m={m} teams={teams} href={`#/game/${m.id}/${week}`} records={a.records ?? null} />)}</div>
            </Section>
            <Recap s={s} week={week} embedded />
            <Section title="Started but didn't play" sub="Starters who never got into their NFL game (ruled out, inactive, held out or without a team) or whose team was on a bye.">
              <div class="card">
                {zeros.length ? zeros.map(({ p, t, m }) => (
                  <div key={`${t}-${p.id}`} class="wk-top">
                    <a href={`#/player/${p.id}/${week}`}><b>{p.name}</b></a><span class="muted small">{p.pos} · {p.proTeam} · started by <a href={`#/game/${m}/${week}`}>{teams.get(t)?.name}</a></span><span class="wk-pts"><span class="inj dnp">{p.game.state === 'bye' ? 'BYE' : 'DNP'}</span></span>
                  </div>
                )) : <span class="muted">Every starter played this week.</span>}
              </div>
            </Section>
          </>
        )}
    </>
  );
}

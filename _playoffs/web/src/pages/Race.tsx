import { LineChart, Section, ShareButton, TeamLogo } from '../components';
import { pct, shortName, teamMap, useFollow, type HistoryPoint, type LeagueState } from '../lib';
import { TitleTiles, weekBaseline } from '../parts';
import { Bracket } from './Bracket';

/** Chart colors by meaning, not identity: your team green, the favorite white, everyone else grey. */
export const lineColor = (id: number, rank: number, you: number | null) =>
  id === you ? 'var(--you)' : rank === 0 ? '#E8EEF2' : ['#9EACB8', '#7D8C98', '#5F6E7A', '#4A5864', '#3B4853'][Math.min(4, rank - 1)];

/** #/race: the glanceable title picture. Tiles, your path, the bracket, the trend, finish positions. */
export function Race({ s, history }: { s: LeagueState; history: HistoryPoint[] }) {
  const you = useFollow();
  const teams = teamMap(s);
  const playoff = [...s.sim.teams].filter((o) => teams.get(o.teamId)!.seed <= 6).sort((a, b) => b.title - a.title);
  const base = weekBaseline(s, history);
  const mine = playoff.find((o) => o.teamId === you);
  const series = playoff.map((o, i) => ({
    name: shortName(teams.get(o.teamId)),
    color: lineColor(o.teamId, i, you),
    points: history.map((h) => ({ t: h.t, v: h.title[o.teamId] ?? 0 })),
  })).reverse();
  const yMax = Math.min(1, Math.ceil((Math.max(0.1, ...series.flatMap((x) => x.points.map((p) => p.v))) + 0.05) * 10) / 10);
  const fav = playoff[0];
  return (
    <>
      <div class="share-head"><h1 class="page-title">Title race</h1><ShareButton slug="odds" /></div>
      <p class="lead">{fav && <><b>{teams.get(fav.teamId)?.name}</b> lead at {pct(fav.title)}. </>}Each team's chance to win it all, from {s.sim.runs.toLocaleString()} simulated playoffs.</p>
      <h2 class="sec">Title odds <small>{base ? `change since ${base.day}` : ''}</small></h2>
      <TitleTiles s={s} history={history} />
      {mine && mine.title > 0 && (
        <div class="card your-path">
          <div class="stake-h">Your path: {teams.get(mine.teamId)?.name}</div>
          <div class="yp-steps">
            <div><b class="num">{pct(mine.makeFinal)}</b><span>reach the final</span></div>
            {mine.winNext != null && <div><b class="num">{pct(mine.winNext)}</b><span>title odds if they win next</span></div>}
            {mine.inFinal != null && <div><b class="num">{pct(mine.inFinal)}</b><span>title odds once in the final</span></div>}
            <div><b class="num you">{pct(mine.title)}</b><span>title odds now</span></div>
          </div>
        </div>
      )}
      <Section title="Bracket">
        <Bracket s={s} />
      </Section>
      <Section title="Title odds over time" sub={`${you != null ? 'Your team in green, ' : ''}the favorite in white.`}>
        <LineChart series={series} yMax={yMax} windows={s.gameWindows} />
      </Section>
      <Section title="Finish position" sub="Chance of each final place, 1st to 6th. Numbers are percentages.">
        <div class="flat fin">
          {playoff.map((o) => (
            <a class="fin-row" href={`#/team/${o.teamId}`} key={o.teamId}>
              <span class={`fin-n ${o.teamId === you ? 'you' : ''}`}><TeamLogo team={teams.get(o.teamId)} size={22} />{shortName(teams.get(o.teamId))}</span>
              <span class="fin-bar">{o.place.map((v, i) => <i key={i} style={{ width: `${v * 100}%`, background: `var(--g${i + 1})`, color: i < 2 ? '#0A1117' : '#E8EEF2' }}>{v >= 0.1 ? Math.round(v * 100) : ''}</i>)}</span>
            </a>
          ))}
          <div class="fin-legend">{['1st', '2nd', '3rd', '4th', '5th', '6th'].map((l, i) => <span key={l}><i style={{ background: `var(--g${i + 1})` }} />{l}</span>)}</div>
        </div>
      </Section>
      <p class="note"><a href="#/odds">Betting board, games that matter and every possible matchup ›</a></p>
    </>
  );
}

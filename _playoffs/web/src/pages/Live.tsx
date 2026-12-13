import { MatchupCard } from '../components';
import { currentMatchupOf, pct, pts, roundName, shortName, teamMap, useFollow, type HistoryPoint, type LeagueState } from '../lib';
import { SwingRows, TitleTiles, weekBaseline } from '../parts';
import { BigPlays } from './BigPlays';
import { Home } from './Home';

/** #/ : the week in progress. Your game first, title odds, biggest plays, the Toilet Bowl race. */
export function Live({ s, history }: { s: LeagueState; history: HistoryPoint[] }) {
  const you = useFollow();
  const teams = teamMap(s);
  const cur = s.matchups.filter((m) => m.matchupPeriod === s.currentMatchupPeriod && m.bracket !== 'regular');
  // Between seasons / after the final, the old home page (results and final standings) still tells the story best.
  if (!cur.length || s.seasonOver) return <Home s={s} history={history} />;
  const mineFirst = <T extends { homeId: number; awayId: number | null; status: string }>(xs: T[]) =>
    [...xs].sort((a, b) => (+(b.homeId === you || b.awayId === you) - +(a.homeId === you || a.awayId === you)) || (+(b.status === 'live') - +(a.status === 'live')));
  const winners = mineFirst(cur.filter((m) => m.bracket === 'winners'));
  const others = mineFirst(cur.filter((m) => m.bracket !== 'winners'));
  const my = currentMatchupOf(s, you);
  const lead = my ?? winners.find((m) => m.status === 'live') ?? winners[0];
  const base = weekBaseline(s, history);
  const tb = [...s.sim.teams].filter((o) => o.toiletLoser > 0.02).sort((a, b) => b.toiletLoser - a.toiletLoser).slice(0, 3);
  const left = (m: typeof lead) => [m.homeId, m.awayId].reduce<number>((n, id) => n + (id == null ? 0 : (m.boxes?.[id]?.at(-1)?.playersLeft ?? 0) + (m.boxes?.[id]?.at(-1)?.playersLive ?? 0)), 0);
  const story = (() => {
    if (!lead || lead.awayId == null) return '';
    const a = teams.get(lead.homeId)!, b = teams.get(lead.awayId)!;
    if (lead.status === 'upcoming') return `${a.name} and ${b.name} haven't kicked off yet.`;
    const [w, l, wp, lp] = lead.homePoints >= lead.awayPoints ? [a, b, lead.homePoints, lead.awayPoints] : [b, a, lead.awayPoints, lead.homePoints];
    if (lead.status === 'final') return `${w.name} beat ${l.name} ${pts(wp)}–${pts(lp)}.`;
    const n = left(lead);
    return `${w.name} lead ${l.name} ${pts(wp)}–${pts(lp)}${n ? ` with ${n} player${n === 1 ? '' : 's'} left to play` : ''}.`;
  })();
  const followSwing = you != null && my && my.status !== 'final';
  return (
    <div class="live">
      <h1 class="page-title">{roundName(s)}</h1>
      {story && <p class="lead">{story}</p>}
      <div class="cols">
        <div>
          <h2 class="sec">Games</h2>
          <div class="grid-2">{winners.map((m) => <MatchupCard key={m.id} m={m} teams={teams} compact />)}</div>
          <h2 class="sec">Title odds <small>{base ? `change since ${base.day}` : ''}</small><a class="sec-more" href="#/race">The race ›</a></h2>
          <TitleTiles s={s} history={history} />
          {history.some((h) => (h.events ?? []).length) && (
            <>
              <h2 class="sec">Biggest plays <a class="sec-more" href="#/plays">All plays ›</a></h2>
              <BigPlays s={s} history={history} limit={3} period={s.currentMatchupPeriod} />
            </>
          )}
          {others.length > 0 && (
            <>
              <h2 class="sec">Toilet Bowl race <small>losers move down the ladder</small><a class="sec-more" href="#/toilet">More ›</a></h2>
              <div class="grid-2">{others.map((m) => <MatchupCard key={m.id} m={m} teams={teams} compact />)}</div>
            </>
          )}
        </div>
        <div>
          {followSwing ? (
            <>
              <h2 class="sec">Players who swing your game <a class="sec-more" href={`#/game/${my!.id}`}>Your game ›</a></h2>
              <SwingRows s={s} teamId={you!} limit={4} />
              <p class="note">How much {shortName(teams.get(you!))}'s chance to win moves if each player beats his projection.</p>
            </>
          ) : you == null ? (
            <p class="note follow-hint">Tap <b>★</b> at the top to follow your team. Its game stays pinned and the players who swing it show up here.</p>
          ) : null}
          <h2 class="sec">Toilet Bowl watch <small>chance to lose it</small><a class="sec-more" href="#/toilet">More ›</a></h2>
          <div class="flat">
            {tb.map((o, i) => (
              <a class="rowl" href={`#/team/${o.teamId}`} key={o.teamId}>
                <span class="rank">{i + 1}</span>
                <span class="m"><b class={o.teamId === you ? 'you' : ''}>{teams.get(o.teamId)?.name}</b><span class="meter bad"><i style={{ width: `${o.toiletLoser * 100}%` }} /></span></span>
                <span class="v num">{pct(o.toiletLoser)}</span>
              </a>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

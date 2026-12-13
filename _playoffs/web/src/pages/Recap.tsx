import { useEffect, useRef, useState } from 'preact/hooks';
import { Headshot, Section, ShareButton, TeamLogo } from '../components';
import { dataUrl, pct, teamMap, type LeagueState, type Recap as RecapData, type RecapGame } from '../lib';

const f1 = (x: number) => (x < 0 ? '−' : '') + Math.abs(x).toFixed(1);
const signed = (x: number) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x).toFixed(1)}`;

function useRecap(week: number, updatedAt: number) {
  const [data, setData] = useState<{ week: number; recap: RecapData | null; error?: string } | null>(null);
  useEffect(() => {
    let live = true;
    setData(null);
    fetch(dataUrl(`recap-${week}.json`, updatedAt))
      .then(async (r) => ({ ok: r.ok, body: r.ok ? await r.json() : null }))
      .then(({ ok, body }) => live && setData({ week, recap: body, error: ok ? undefined : 'No recap for that week yet.' }))
      .catch(() => live && setData({ week, recap: null, error: 'Could not load this recap.' }));
    return () => { live = false; };
  }, [week, updatedAt]);
  return data;
}

export function Recap({ s, week: asked, embedded }: { s: LeagueState; week?: number; embedded?: boolean }) {
  const last = s.lastRecapWeek ?? s.currentScoringPeriod - 1;
  const week = asked && asked >= 1 && asked <= last ? asked : last;
  const data = useRecap(week, s.updatedAt);
  const teams = teamMap(s);
  const name = (id: number) => teams.get(id)?.name ?? '?';
  const r = data?.week === week ? data.recap : null;
  const game = (id: string | null) => r?.games.find((g) => g.id === id);

  // On narrow screens the week strip scrolls: keep the selected week in view (the latest week sits at the far end).
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = strip.current, a = el?.querySelector<HTMLElement>('a.active');
    if (el && a) el.scrollLeft = a.offsetLeft - el.offsetLeft - (el.clientWidth - a.offsetWidth) / 2;
  }, [week, last]);
  const weeks = Array.from({ length: Math.max(0, last) }, (_, i) => i + 1);
  const picker = (
    <div class="rc-weeks" ref={strip}>
      {weeks.map((w) => <a key={w} href={`#/recap/${w}`} class={w === week ? 'active' : ''}>{w >= 14 ? `Wk ${w}` : w}</a>)}
    </div>
  );

  if (last < 1) return embedded ? null : <div class="loading">The first recap appears once a week is in the books.</div>;

  const headline = (() => {
    if (!r) return '';
    const bits: string[] = [];
    if (r.upset) bits.push(`${name(r.upset.winnerId)} beat ${name(r.upset.loserId)} as a ${pct(r.upset.pre)} underdog.`);
    bits.push(`${name(r.high.teamId)} put up the week's best ${f1(r.high.points)}, while ${name(r.low.teamId)} managed just ${f1(r.low.points)}.`);
    const costly = r.blunders.find((b) => b.costly);
    if (costly) bits.push(`${name(costly.teamId)} left ${f1(costly.left)} on the bench, enough to change the result.`);
    return bits.join(' ');
  })();

  const GameLine = ({ g }: { g: RecapGame }) => {
    const homeWon = g.homePoints > g.awayPoints, awayWon = g.awayPoints > g.homePoints;
    const Side = ({ id, pts, won, pre }: { id: number; pts: number; won: boolean; pre: number }) => (
      <div class={`rc-side ${won ? 'won' : ''}`}>
        <TeamLogo team={teams.get(id)} size={26} />
        <span class="rc-name">{name(id)}</span>
        <span class="muted small">{pct(pre)}</span>
        <b class="rc-pts">{f1(pts)}</b>
      </div>
    );
    return (
      <div class="card rc-game">
        <div class="rc-top"><span class="eyebrow">{g.partial ? `${g.label} · ${g.partial}` : g.label}</span>{!g.partial && <ShareButton slug={`result-${g.id}`} />}</div>
        <a class="rc-link" href={g.id.startsWith('m') ? `#/game/${g.id}/${week}` : undefined}>
          <Side id={g.homeId} pts={g.homePoints} won={!g.partial && homeWon} pre={g.homePre} />
          <Side id={g.awayId} pts={g.awayPoints} won={!g.partial && awayWon} pre={1 - g.homePre} />
        </a>
      </div>
    );
  };

  const Award = ({ title, teamId, big, children }: { title: string; teamId?: number; big: string; children?: any }) => (
    <div class="card rc-award">
      <div class="eyebrow">{title}</div>
      <div class="rc-award-main">
        {teamId != null && <TeamLogo team={teams.get(teamId)} size={40} />}
        <div class="rc-award-text"><b>{big}</b>{children && <div class="muted small">{children}</div>}</div>
      </div>
    </div>
  );

  if (embedded && asked !== week) return null;
  return (
    <>
      {embedded ? (r && <p class="lead">{headline}</p>) : (
        <>
          <div class="page-head">
            <span class="eyebrow">Weekly recap</span>
            <div class="share-head"><h1>Week {week} in review</h1>{r && <ShareButton slug={`recap-${week}`} />}</div>
            {r && <p class="lead">{headline}</p>}
          </div>
          {picker}
        </>
      )}
      {!data && <div class="loading"><div class="spinner" />Pulling the box scores…</div>}
      {data && !r && <p class="muted">{data.error ?? 'No recap for this week.'}</p>}
      {r && (
        <>
          <Section title="Awards">
            <div class="grid-3">
              {r.upset ? (
                <Award title="Upset of the week" teamId={r.upset.winnerId} big={name(r.upset.winnerId)}>
                  Won as a {pct(r.upset.pre)} underdog against {name(r.upset.loserId)}
                </Award>
              ) : <Award title="Upset of the week" big="Chalk all around">Every favorite won.</Award>}
              <Award title="Top score" teamId={r.high.teamId} big={name(r.high.teamId)}>{f1(r.high.points)} points</Award>
              <Award title="Bottom of the barrel" teamId={r.low.teamId} big={name(r.low.teamId)}>{f1(r.low.points)} points</Award>
              {game(r.closest) && (() => { const g = game(r.closest)!; const w = g.homePoints >= g.awayPoints ? g.homeId : g.awayId; return (
                <Award title="Nail-biter" teamId={w} big={`${name(w)} by ${f1(Math.abs(g.homePoints - g.awayPoints))}`}>over {name(w === g.homeId ? g.awayId : g.homeId)}</Award>
              ); })()}
              {game(r.blowout) && (() => { const g = game(r.blowout)!; const w = g.homePoints >= g.awayPoints ? g.homeId : g.awayId; return (
                <Award title="Biggest blowout" teamId={w} big={`${name(w)} by ${f1(Math.abs(g.homePoints - g.awayPoints))}`}>over {name(w === g.homeId ? g.awayId : g.homeId)}</Award>
              ); })()}
              {r.swing ? (
                <Award title="Swing play" teamId={r.swing.teamId} big={`${r.swing.name}, ${signed(r.swing.points)} pts`}>
                  Moved {name(r.swing.teamId)}'s win chances {signed(Math.abs(r.swing.delta) * 100)} points
                </Award>
              ) : (
                <Award title="Most points left on the bench" teamId={r.blunders[0]?.teamId} big={r.blunders[0] ? name(r.blunders[0].teamId) : '–'}>
                  {r.blunders[0] ? `${f1(r.blunders[0].left)} points sat` : 'Nobody'}
                </Award>
              )}
            </div>
          </Section>

          <div class="grid-2">
            <Section title="Players of the week" sub="Highest-scoring starters.">
              <div class="rc-players">
                {r.mvps.map((m, i) => (
                  <div class="rc-player" key={m.player.id}>
                    <span class="rc-rank">{i + 1}</span>
                    <Headshot p={m.player} size={44} />
                    <div class="rc-pinfo"><b>{m.player.name}</b><span class="muted small">{m.player.pos} · {name(m.teamId)}</span></div>
                    <span class="rc-ppts up">{f1(m.player.points)}</span>
                  </div>
                ))}
              </div>
            </Section>
            <Section title="Duds of the week" sub="Starters who fell furthest short of their projection.">
              <div class="rc-players">
                {r.duds.map((m) => (
                  <div class="rc-player" key={m.player.id}>
                    <Headshot p={m.player} size={44} />
                    <div class="rc-pinfo"><b>{m.player.name}</b><span class="muted small">{f1(m.player.points)} pts on a {f1(m.player.projected)} ESPN projection{m.player.ours != null ? ` (ours ${f1(m.player.ours)})` : ''} · {name(m.teamId)}</span></div>
                    <span class="rc-ppts down">{signed(m.diff)}</span>
                  </div>
                ))}
              </div>
            </Section>
          </div>

          {r.blunders.length > 0 && (
            <Section title="Bench blunders" sub="Points left on the bench compared with the best possible lineup.">
              <div class="grid-2">
                {r.blunders.map((b) => (
                  <div class={`card rc-blunder ${b.costly ? 'costly' : ''}`} key={b.teamId}>
                    <div class="rc-blunder-head">
                      <TeamLogo team={teams.get(b.teamId)} size={30} />
                      <b class="rc-name">{name(b.teamId)}</b>
                      <span class="rc-left">{f1(b.left)} left</span>
                    </div>
                    {b.benchStar && b.benchedFor && (
                      <p class="small">
                        Benched <b>{b.benchStar.name}</b> ({f1(b.benchStar.points)}) and started <b>{b.benchedFor.name}</b> ({f1(b.benchedFor.points)}).
                      </p>
                    )}
                    {b.costly && <p class="rc-costly small">The best lineup would have won the game.</p>}
                  </div>
                ))}
              </div>
            </Section>
          )}

          {r.movers.length > 0 && (
            <Section title="Odds on the move" sub="How the week changed everyone's outlook.">
              <div class="table-wrap"><table class="table">
                <thead><tr><th>Team</th><th>Odds</th><th class="num">Before</th><th class="num">After</th><th class="num">Change</th></tr></thead>
                <tbody>
                  {r.movers.map((m) => {
                    const d = m.to - m.from;
                    const good = m.kind === 'title' ? d > 0 : d < 0;
                    return (
                      <tr key={`${m.kind}${m.teamId}`}>
                        <td><span class="team-cell"><TeamLogo team={teams.get(m.teamId)} size={22} /><span>{name(m.teamId)}</span></span></td>
                        <td class="muted">{m.kind === 'title' ? 'Title' : 'Toilet Bowl loss'}</td>
                        <td class="num">{pct(m.from)}</td>
                        <td class="num"><b>{pct(m.to)}</b></td>
                        <td class={`num ${good ? 'up' : 'down'}`}>{signed(d * 100)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table></div>
            </Section>
          )}

          {!embedded && <Section title="Every result" sub={r.games.some((g) => g.preSource === 'sim') ? 'Small percentages are each team\'s pre-game chance from our simulation.' : 'Small percentages are each team\'s pre-game chance, from ESPN projections.'}>
            <div class="grid-3">{r.games.map((g) => <GameLine key={g.id} g={g} />)}</div>
          </Section>}
        </>
      )}
    </>
  );
}

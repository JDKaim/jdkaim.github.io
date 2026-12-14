import { TeamLogo } from '../components';
import { pct, pts, teamMap, type LeagueState, type Team } from '../lib';

/** Fixed 6-team bracket: 1 and 2 on byes, 3v6 and 4v5 in the quarterfinals, two-week final. */
export function Bracket({ s }: { s: LeagueState }) {
  const teams = teamMap(s);
  const seeds = [...s.teams].sort((a, b) => a.seed - b.seed).slice(0, 6);
  const [s1, s2, s3, s4, s5, s6] = seeds;
  const odds = new Map(s.sim.teams.map((o) => [o.teamId, o]));
  const real = (mp: number, a: number, b: number) =>
    s.matchups.find((m) => m.matchupPeriod === mp && m.bracket === 'winners' && [m.homeId, m.awayId].includes(a) && [m.homeId, m.awayId].includes(b));

  const Slot = ({ t, score, prob, won, lost }: { t?: Team; score?: number | null; prob?: number | null; won?: boolean; lost?: boolean }) => (
    <a class={`bk-slot ${won ? 'won' : ''} ${lost ? 'lost' : ''}`} href={t ? `#/team/${t.id}` : undefined}>
      {t ? <TeamLogo team={t} size={26} /> : <span class="logo logo-fallback" style={{ width: '26px', height: '26px' }}>?</span>}
      <span class="bk-name">{t ? <><small>{t.seed}</small> {t.name}</> : 'TBD'}</span>
      <span class="bk-val">{score != null ? pts(score) : prob != null ? pct(prob) : ''}</span>
    </a>
  );

  const Game = ({ mp, a, b, title }: { mp: number; a: Team; b: Team; title: string }) => {
    const m = real(mp, a.id, b.id);
    const started = m && m.status !== 'upcoming';
    const aIsHome = m?.homeId === a.id;
    const aPts = m ? (aIsHome ? m.homePoints : m.awayPoints) : null;
    const bPts = m ? (aIsHome ? m.awayPoints : m.homePoints) : null;
    const aWin = m?.homeWinProb != null ? (aIsHome ? m.homeWinProb : 1 - m.homeWinProb) : null;
    return (
      <div class="bk-game">
        <div class="bk-title">{title}{m && m.status === 'live' && <span class="pill live sm"><span class="dot" />Live</span>}</div>
        <Slot t={a} score={started ? aPts : null} prob={!started ? aWin : null} won={m?.winnerId === a.id} lost={m?.winnerId === b.id} />
        <Slot t={b} score={started ? bPts : null} prob={!started && aWin != null ? 1 - aWin : null} won={m?.winnerId === b.id} lost={m?.winnerId === a.id} />
      </div>
    );
  };

  // Semifinal: show the bye team and the possible opponents with their odds of getting there.
  const Semi = ({ top, from, slot }: { top: Team; from: [Team, Team]; slot: string }) => {
    const p = s.sim.pairings.filter((x) => x.round === 'sf' && (x.aId === top.id || x.bId === top.id));
    const opp = from
      .map((t) => ({ t, chance: p.find((x) => x.aId === t.id || x.bId === t.id)?.chance ?? 0 }))
      .sort((x, y) => y.chance - x.chance);
    const settled = opp.find((o) => o.chance >= 0.999);
    const m = settled ? real(15, top.id, settled.t.id) : undefined;
    return (
      <div class="bk-game">
        <div class="bk-title">Semifinal {slot.slice(-1)}{m && m.status === 'live' && <span class="pill live sm"><span class="dot" />Live</span>}</div>
        <Slot t={top} prob={odds.get(top.id)?.makeFinal} won={m?.winnerId === top.id} lost={!!settled && m?.winnerId === settled.t.id} />
        {settled ? (
          <Slot t={settled.t} prob={odds.get(settled.t.id)?.makeFinal} won={m?.winnerId === settled.t.id} lost={m?.winnerId === top.id} />
        ) : (
          <div class="bk-opps">
            {opp.map((o) => (
              <div class="bk-opp" key={o.t.id}><TeamLogo team={o.t} size={20} /><span class="bk-opp-name">{o.t.name}</span><span class="muted">{pct(o.chance)}</span></div>
            ))}
          </div>
        )}
        <div class="bk-foot muted small">{settled ? 'value shown: chance to reach the final' : 'top seed: chance to reach the final · others: chance to get here'}</div>
        {!m || m.status !== 'final' ? <a class="bk-go" href={`#/next/${slot}`}>Lines &amp; matchups <span>›</span></a> : null}
      </div>
    );
  };

  const finalists = [...s.sim.teams].filter((o) => o.makeFinal > 0).sort((a, b) => b.title - a.title);

  return (
    <div class="bracket">
      <div class="bk-col">
        <div class="bk-round">Quarterfinals · Wk 14</div>
        <div class="bk-bye"><Slot t={s1} /><span class="muted small">Bye</span></div>
        <Game mp={14} a={s4} b={s5} title="Quarterfinal" />
        <div class="bk-bye"><Slot t={s2} /><span class="muted small">Bye</span></div>
        <Game mp={14} a={s3} b={s6} title="Quarterfinal" />
      </div>
      <div class="bk-col">
        <div class="bk-round">Semifinals · Wk 15</div>
        <Semi top={s1} from={[s4, s5]} slot="sf-1" />
        <Semi top={s2} from={[s3, s6]} slot="sf-2" />
      </div>
      <div class="bk-col">
        <div class="bk-round">Championship · Wks 16–17</div>
        <div class="bk-game trophy">
          <div class="bk-title">🏆 Title odds</div>
          {finalists.map((o) => (
            <Slot key={o.teamId} t={teams.get(o.teamId)} prob={o.title} />
          ))}
          {s.currentMatchupPeriod < 16 && <a class="bk-go" href="#/next/final-1">Lines &amp; matchups <span>›</span></a>}
        </div>
      </div>
    </div>
  );
}

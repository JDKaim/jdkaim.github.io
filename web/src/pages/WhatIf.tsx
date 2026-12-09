import { useEffect, useMemo, useState } from 'preact/hooks';
import { Section, TeamLogo } from '../components';
import { pct, teamMap, weekLabel, type LeagueState, type Team } from '../lib';

type Scenario = { ids: number[]; period: number; runs: Uint32Array };
type Pick = 'win' | 'lose' | undefined;

function useScenario(updatedAt: number) {
  const [sc, setSc] = useState<Scenario | null>(null);
  useEffect(() => {
    fetch('/api/scenarios')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d?.data) return;
        const bin = atob(d.data);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        setSc({ ids: d.ids, period: d.period, runs: new Uint32Array(bytes.buffer) });
      })
      .catch(() => {});
  }, [updatedAt]);
  return sc;
}

export function WhatIf({ s }: { s: LeagueState }) {
  const teams = teamMap(s);
  const sc = useScenario(s.updatedAt);
  // Picks: this week by game (winner id), next week by team (win/lose).
  const [thisWeek, setThisWeek] = useState<Record<string, number | undefined>>({});
  const [nextWeek, setNextWeek] = useState<Record<number, Pick>>({});
  const games = s.matchups.filter((m) => m.matchupPeriod === s.currentMatchupPeriod && m.awayId != null && m.bracket !== 'regular');
  const hasNext = s.currentMatchupPeriod < 16;

  const result = useMemo(() => {
    if (!sc) return null;
    const pos = new Map(sc.ids.map((id, i) => [id, i]));
    let req = 0, forbid = 0;
    for (const m of games) {
      const w = thisWeek[m.id];
      if (w == null) continue;
      const l = w === m.homeId ? m.awayId! : m.homeId;
      req |= 1 << pos.get(w)!;
      forbid |= 1 << pos.get(l)!;
    }
    for (const [id, p] of Object.entries(nextWeek)) {
      if (!p) continue;
      const bit = 1 << (12 + pos.get(Number(id))!);
      if (p === 'win') req |= bit; else forbid |= bit;
    }
    req >>>= 0; forbid >>>= 0;
    const champ = new Float64Array(sc.ids.length), tb = new Float64Array(sc.ids.length);
    const base = { champ: new Float64Array(sc.ids.length), tb: new Float64Array(sc.ids.length) };
    let n = 0;
    for (let r = 0; r < sc.runs.length; r++) {
      const w = sc.runs[r];
      base.champ[(w >>> 24) & 15]++;
      base.tb[(w >>> 28) & 15]++;
      if (((w & req) >>> 0) !== req || (w & forbid) !== 0) continue;
      n++;
      champ[(w >>> 24) & 15]++;
      tb[(w >>> 28) & 15]++;
    }
    const total = sc.runs.length;
    const rows = sc.ids.map((id, i) => ({
      id, title: n ? champ[i] / n : 0, titleBase: base.champ[i] / total, tb: n ? tb[i] / n : 0, tbBase: base.tb[i] / total,
    }));
    return { n, total, rows };
  }, [sc, thisWeek, nextWeek]);

  const picks = Object.values(thisWeek).filter((v) => v != null).length + Object.values(nextWeek).filter(Boolean).length;
  const playoff = [...s.teams].filter((t) => t.seed <= 6).sort((a, b) => a.seed - b.seed);
  const ladder = [...s.teams].filter((t) => t.seed > 6).sort((a, b) => a.seed - b.seed);

  const Delta = ({ now, base }: { now: number; base: number }) => {
    const d = now - base;
    if (Math.abs(d) < 0.0005) return <span class="muted">–</span>;
    return <span class={d > 0 ? 'up' : 'down'}>{d > 0 ? '+' : '−'}{(Math.abs(d) * 100).toFixed(1)}</span>;
  };

  return (
    <>
      <div class="page-head">
        <span class="eyebrow">Scenario machine</span>
        <h1>What if…?</h1>
        <p class="lead">Pick winners and see how the title and Toilet Bowl odds change. Results come from the same {s.sim.runs.toLocaleString()} simulated postseasons, keeping only the ones where your picks came true.</p>
      </div>

      <Section title={`${weekLabel(s.currentMatchupPeriod)} games`} sub="Tap a team to make them the winner. Tap again to clear.">
        <div class="grid-2">
          {games.map((m) => {
            const pick = thisWeek[m.id];
            const Btn = ({ t }: { t: Team }) => (
              <button class={`wi-team ${pick === t.id ? 'on' : pick != null ? 'off' : ''}`} onClick={() => setThisWeek({ ...thisWeek, [m.id]: pick === t.id ? undefined : t.id })}>
                <TeamLogo team={t} size={28} /><span>{t.name}</span>
              </button>
            );
            return (
              <div class="card wi-game" key={m.id}>
                <div class="eyebrow">{m.label}</div>
                <Btn t={teams.get(m.homeId)!} />
                <Btn t={teams.get(m.awayId!)!} />
              </div>
            );
          })}
        </div>
      </Section>

      {hasNext && (
        <Section title={`${weekLabel(s.currentMatchupPeriod + 1)} results`} sub="Matchups depend on this week, so pick by team: wins or loses its game next week.">
          <div class="grid-2">
            {[{ title: 'Playoff teams', list: playoff }, { title: 'Consolation ladder', list: ladder }].map((g) => (
              <div class="card" key={g.title}>
                <div class="eyebrow">{g.title}</div>
                {g.list.map((t) => {
                  const p = nextWeek[t.id];
                  const set = (v: Pick) => setNextWeek({ ...nextWeek, [t.id]: p === v ? undefined : v });
                  return (
                    <div class="wi-next" key={t.id}>
                      <TeamLogo team={t} size={24} /><span class="wi-name">{t.name}</span>
                      <button class={`wi-chip ${p === 'win' ? 'on' : ''}`} onClick={() => set('win')}>Wins</button>
                      <button class={`wi-chip ${p === 'lose' ? 'on lose' : ''}`} onClick={() => set('lose')}>Loses</button>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </Section>
      )}

      <Section title="Odds in this scenario" sub={result ? (picks ? `${result.n.toLocaleString()} of ${result.total.toLocaleString()} simulations match your picks (${pct(result.n / result.total)}).` : 'Make some picks above. Changes are shown in percentage points.') : 'Loading simulations…'}>
        {picks > 0 && (
          <button class="wi-reset" onClick={() => { setThisWeek({}); setNextWeek({}); }}>Clear all picks</button>
        )}
        {result && result.n === 0 && <p class="muted">None of the simulations match these picks. Some combinations can't happen together (for example, two teams that would have to play each other both winning).</p>}
        {result && result.n > 0 && (
          <div class="grid-2 tight">
            <div>
              <h3 class="subhead">Title odds</h3>
              <div class="table-wrap"><table class="table">
                <thead><tr><th>Team</th><th class="num">Odds</th><th class="num">Change</th></tr></thead>
                <tbody>
                  {result.rows.filter((r) => r.titleBase > 0).sort((a, b) => b.title - a.title).map((r) => (
                    <tr key={r.id}>
                      <td><span class="team-cell"><TeamLogo team={teams.get(r.id)} size={22} /><span>{teams.get(r.id)?.name}</span></span></td>
                      <td class="num"><b>{pct(r.title)}</b></td>
                      <td class="num"><Delta now={r.title} base={r.titleBase} /></td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            </div>
            <div>
              <h3 class="subhead toilet-sub">Toilet Bowl loss odds</h3>
              <div class="table-wrap"><table class="table">
                <thead><tr><th>Team</th><th class="num">Odds</th><th class="num">Change</th></tr></thead>
                <tbody>
                  {result.rows.filter((r) => r.tbBase > 0).sort((a, b) => b.tb - a.tb).map((r) => (
                    <tr key={r.id}>
                      <td><span class="team-cell"><TeamLogo team={teams.get(r.id)} size={22} /><span>{teams.get(r.id)?.name}</span></span></td>
                      <td class="num"><b>{pct(r.tb)}</b></td>
                      <td class="num"><Delta now={r.tb} base={r.tbBase} /></td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            </div>
          </div>
        )}
      </Section>
    </>
  );
}

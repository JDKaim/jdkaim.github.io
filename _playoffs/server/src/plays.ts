// Play-by-play for the players on fantasy rosters: what each one did, play by play, from ESPN's public NFL
// game summaries. ESPN's text gives the yard line, yards, direction (left/middle/right) and pass depth
// (short/deep), which is enough for a zone chart; exact catch spots and routes (Next Gen Stats) aren't public.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DefenseDrive, DefenseGame, GamePlay } from './types.js';

const NAME = String.raw`[A-Z][a-zA-Z]{0,2}\.\s?(?:St\. |Van |Mc)?[A-Z][A-Za-z'\-]+(?:\s(?:Jr\.|Sr\.|III|II|IV|V))?`;
const reLead = new RegExp(`^(${NAME})`);
const norm = (s: string) => s.toLowerCase().replace(/\b(jr|sr|iii|ii|iv|v)\b\.?/g, '').replace(/[^a-z]/g, '');
const clockSec = (c?: string) => { const [m, s] = (c ?? '0:00').split(':').map(Number); return (m || 0) * 60 + (s || 0); };

export interface RosterPlayer { id: number; name: string; pro: number; dst?: boolean }
type Stats = Record<number, number>;

/** Splits "Ja.Williams" into a first-name prefix and a normalized last name. */
function splitAbbrev(n: string): [string, string] | null {
  const m = n.match(/^([A-Za-z]{1,3})\.\s?(.*)$/);
  return m ? [m[1].toLowerCase(), norm(m[2])] : null;
}

/** Fantasy points for cumulative stats, with the league's 100/200/300/400-yard bonuses. */
export function makeScorer(items: { statId: number; points: number; pointsOverrides?: Record<string, number> }[], slot?: number) {
  // A D/ST's scoring lives in the per-slot overrides (slot 16).
  const w = new Map(items.map((i) => [i.statId, slot != null ? i.pointsOverrides?.[slot] ?? i.points : i.points]));
  const bonus = (st: Stats) => {
    const py = st[3] ?? 0, ry = st[24] ?? 0, cy = st[42] ?? 0;
    return (py >= 400 ? w.get(18) ?? 0 : py >= 300 ? w.get(17) ?? 0 : 0)
      + (ry >= 200 ? w.get(38) ?? 0 : ry >= 100 ? w.get(37) ?? 0 : 0)
      + (cy >= 200 ? w.get(57) ?? 0 : cy >= 100 ? w.get(56) ?? 0 : 0);
  };
  return (st: Stats) => {
    let p = 0;
    for (const [k, v] of Object.entries(st)) if (![17, 18, 37, 38, 56, 57].includes(Number(k))) p += (w.get(Number(k)) ?? 0) * v;
    return p + bonus(st);
  };
}

interface RawEvent { name: string; team: number; st: Stats; play: Omit<GamePlay, 'pts' | 'role'>; role: GamePlay['role'] }

/** One parsed game: player events, each team's offensive drives, scoring through the game and yards gained. */
interface ParsedGame {
  v: 2;
  events: RawEvent[];
  drives: (DefenseDrive & { team: number })[];
  /** Score after each scoring play: [share played, home, away]. */
  scores: [number, number, number][];
  home: number;
  away: number;
  abbr: Record<number, string>;
  yards: Record<number, number>;
}

/** Field-goal stat ids by distance: [made, attempted, missed] (ESPN's 0-39, 40-49, 50-59, 60+, plus 50+). */
function fgStats(dist: number, good: boolean): Stats {
  const tiers = dist < 40 ? [[80, 81, 82]] : dist < 50 ? [[77, 78, 79]] : dist < 60 ? [[198, 199, 200], [74, 75, 76]] : [[201, 202, 203], [74, 75, 76]];
  const st: Stats = { 84: 1, ...(good ? { 83: 1, 214: dist } : { 85: 1 }) };
  for (const [m, a, x] of tiers) { st[a] = 1; st[good ? m : x] = 1; }
  return st;
}

const PA_TIERS: [number, number][] = [[0, 89], [6, 90], [13, 91], [17, 92], [21, 121], [27, 122], [34, 123], [45, 124], [Infinity, 125]];
const YA_TIERS: [number, number][] = [[99, 128], [199, 129], [299, 130], [349, 131], [399, 132], [449, 133], [499, 134], [549, 135], [Infinity, 136]];
const tierStat = (tiers: [number, number][], v: number) => tiers.find(([hi]) => v <= hi)![1];

/** Yards from the end zone the defense protects, from a drive's yard-line text ("NYG 28") and the offense's abbreviation. */
function toGoal(text: string | undefined, offAbbr: string): number | null {
  const m = (text ?? '').match(/^([A-Z]{2,4})?\s*(\d{1,2})$/);
  if (!m) return null;
  const n = Number(m[2]);
  if (!m[1]) return n; // midfield
  return m[1] === offAbbr ? 100 - n : n;
}

/** Reads one game summary into per-player events (only offensive skill plays: passes, targets, runs, sacks, fumbles, 2-pt tries). */
function parsePlays(summary: any): ParsedGame {
  const out: RawEvent[] = [];
  const comp = summary?.header?.competitions?.[0];
  const abbrOf = new Map<number, string>((comp?.competitors ?? []).map((c: any) => [Number(c.team?.id), c.team?.abbreviation]));
  const home = Number((comp?.competitors ?? []).find((c: any) => c.homeAway === 'home')?.team?.id ?? 0);
  const away = Number((comp?.competitors ?? []).find((c: any) => c.homeAway === 'away')?.team?.id ?? 0);
  const other = (t: number) => (t === home ? away : home);
  const scores: ParsedGame['scores'] = [];
  let lastScore = '0:0';
  const plays = (summary?.drives?.previous ?? []).flatMap((d: any) => d.plays ?? []);
  const current = summary?.drives?.current?.plays ?? [];
  const allPlays = [...plays, ...current];
  for (const [n, p] of allPlays.entries()) {
    let text: string = p.text ?? '';
    for (let k = 0; k < 4; k++) {
      text = text.replace(/^\s*(\([^)]*\)\s*)+/, '')
        .replace(/^.*?(reported in as eligible|Direct snap to [^.]*?|is now playing [^.]*?|Shotgun|Pistol|[A-Z][a-z]+ formation)\.\s*/, '')
        .replace(/^\s*(\([^)]*\)\s*)+/, '');
    }
    if (/No Play|NULLIFIED|REVERSED/i.test(text)) continue;
    const off = Number(p.start?.team?.id ?? 0);
    const per = Number(p.period?.number ?? 1);
    const clk = String(p.clock?.displayValue ?? '');
    const el = Math.min(1, (Math.min(per, 4) - 1) * 0.25 + (900 - clockSec(clk)) / 3600);
    const los = Number(p.start?.yardsToEndzone ?? 0);
    const wc = p.wallclock ? Date.parse(p.wallclock) : NaN;
    const base = { q: per, clk, el: Math.round(el * 1000) / 1000, los, text: text.slice(0, 220), ...(Number.isFinite(wc) ? { wc } : {}) };
    const yards = (s: string) => { const m = s.match(/for (-?\d+) yards?/); return m ? Number(m[1]) : 0; };
    const sideOf = (s: string): 'L' | 'M' | 'R' => (/\bleft\b/.test(s) ? 'L' : /\bright\b/.test(s) ? 'R' : 'M');
    const add = (name: string, role: GamePlay['role'], st: Partial<Stats>, extra: Partial<GamePlay>, team = off) =>
      out.push({ name, team, role, st: st as Stats, play: { ...base, kind: 'run', yds: 0, side: 'M', deep: false, td: false, ...extra } as any });
    const type = String(p.type?.text ?? '');

    // The score through the game (for points allowed).
    if (p.homeScore != null && p.awayScore != null) {
      const sc = `${p.homeScore}:${p.awayScore}`;
      if (sc !== lastScore) { scores.push([base.el, Number(p.homeScore), Number(p.awayScore)]); lastScore = sc; }
    }

    // Kickers: field goals and extra points (an extra point is written at the end of the touchdown play).
    const fg = text.match(new RegExp(`(${NAME}) (\\d+) yard field goal is (GOOD|No Good|BLOCKED)`));
    if (fg) {
      const dist = Number(fg[2]), good = fg[3] === 'GOOD';
      const why = text.slice(fg.index! + fg[0].length).match(/^,\s*(Wide Left|Wide Right|Short|Hit [^,.]+)/)?.[1];
      add(fg[1], 'kicker', fgStats(dist, good), { kind: 'fg', yds: dist, good, los: Math.max(0, dist - 17), side: /Left/.test(why ?? '') ? 'L' : /Right/.test(why ?? '') ? 'R' : 'M' });
    }
    const xp = text.match(new RegExp(`(${NAME}) extra point is (GOOD|No Good|BLOCKED)`));
    if (xp) add(xp[1], 'kicker', xp[2] === 'GOOD' ? { 86: 1, 87: 1 } : { 87: 1, 88: 1 }, { kind: 'xp', yds: 33, good: xp[2] === 'GOOD', los: 15 });

    // Team defense and special teams (credited to the team that didn't start the play with the ball).
    const def = other(off);
    if (off && def) {
      const dAdd = (kind: GamePlay['kind'], st: Stats, extra: Partial<GamePlay> = {}) => add('', 'defense', st, { kind, n, ...extra }, def);
      if (/ sacked /.test(text) && !/No Play/.test(text)) dAdd('sack', { 99: 1 }, { yds: yards(text.split(/ sacked /)[1] ?? '') });
      if (/INTERCEPTED/.test(text)) dAdd('int', { 95: 1 });
      const fum = text.match(new RegExp(`FUMBLES \\((${NAME})\\)`));
      if (fum) dAdd('ff', { 106: 1 });
      const rec = text.match(/RECOVERED by ([A-Z]{2,4})-/)?.[1];
      if (/FUMBLES/.test(text) && rec && rec === abbrOf.get(def) && !/(Kickoff|Punt)/.test(type)) dAdd('fr', { 96: 1 });
      if (/BLOCKED/.test(text) && /(Punt|Field Goal)/.test(type)) dAdd('block', { 97: 1 });
      if (/Safety/i.test(type)) dAdd('safety', { 98: 1 });
      if (/Return Touchdown|Blocked .* Touchdown/i.test(type)) {
        const id = /Interception/.test(type) ? 103 : /Fumble/.test(type) ? 104 : /Kickoff/.test(type) ? 101 : /Punt/.test(type) ? 102 : 93;
        dAdd('td', { [id]: 1 }, { td: true });
      }
    }

    if (/TWO-POINT CONVERSION/.test(text)) {
      if (!/ATTEMPT SUCCEEDS/.test(text)) continue;
      const m = text.match(new RegExp(`ATTEMPT\\. (${NAME}) pass to (${NAME})`));
      if (m) { add(m[1], 'passer', { 19: 1 }, { kind: 'two' }); add(m[2], 'target', { 44: 1 }, { kind: 'two' }); }
      else { const r = text.match(new RegExp(`ATTEMPT\\. (${NAME}) rushes`)); if (r) add(r[1], 'rusher', { 26: 1 }, { kind: 'two' }); }
      continue;
    }
    const lead = text.match(reLead)?.[1];
    if (!lead) continue;
    const rest = text.slice(lead.length);
    const first = rest.split(/\.\s/)[0];
    const td = /TOUCHDOWN/.test(text);
    if (/^ pass/.test(rest) && !/sacked/.test(first)) {
      const tgt = rest.match(new RegExp(` to (${NAME})`))?.[1];
      const intc = /INTERCEPTED/.test(rest), inc = /incomplete/.test(first);
      const y = !inc && !intc ? yards(rest) : 0;
      const deep = /\bdeep\b/.test(first);
      const side = sideOf(first);
      const kind = intc ? 'int' : inc ? 'inc' : 'catch';
      add(lead, 'passer', { 0: 1, ...(inc || intc ? {} : { 1: 1, 3: y }), ...(td && !intc ? { 4: 1 } : {}), ...(intc ? { 20: 1 } : {}) }, { kind, yds: y, side, deep, td: td && !intc, target: tgt });
      if (tgt) add(tgt, 'target', { 58: 1, ...(inc || intc ? {} : { 53: 1, 42: y }), ...(td && !intc ? { 43: 1 } : {}) }, { kind, yds: y, side, deep, td: td && !intc });
    } else if (/sacked/.test(first)) {
      add(lead, 'passer', { 64: 1 }, { kind: 'sack', yds: yards(first) });
    } else if (/^ (up the middle|left|right|scrambles|kneels|rushed|to |for |pushed|ran |guard|tackle|end|middle)/.test(rest)
      && !/(punts|kicks|field goal|extra point|spiked)/.test(first) && /Rush|Touchdown|Fumble/.test(type)) {
      const y = yards(rest.split(/FUMBLES|Lateral/)[0]);
      const tdRun = td && /Rushing Touchdown/.test(type);
      add(lead, 'rusher', { 23: 1, 24: y, ...(tdRun ? { 25: 1 } : {}) }, { kind: 'run', yds: y, side: /up the middle/.test(first) ? 'M' : sideOf(first), td: tdRun });
    }
    const fm = text.match(new RegExp(`(${NAME}) FUMBLES`));
    if (fm) {
      const rec = text.match(/RECOVERED by ([A-Z]{2,3})-/)?.[1];
      const lost = !!rec && rec !== abbrOf.get(off);
      add(fm[1], 'fumble', { 68: 1, ...(lost ? { 72: 1 } : {}) }, { kind: 'fumble' });
    }
  }
  // Drives, by offense: where each started and ended (yards from the end zone the defense protects) and the result.
  const drives: ParsedGame['drives'] = [];
  const allDrives = [...(summary?.drives?.previous ?? []), ...(summary?.drives?.current ? [summary.drives.current] : [])];
  for (const d of allDrives) {
    const team = Number(d.team?.id ?? 0);
    const ab = d.team?.abbreviation ?? '';
    const from = toGoal(d.start?.text, ab), to = toGoal(d.end?.text, ab);
    if (!team || from == null) continue;
    const plays = d.plays ?? [];
    const first = plays[0], last = plays[plays.length - 1];
    const own = (q: any) => Number(team === home ? q?.homeScore ?? 0 : q?.awayScore ?? 0);
    const per = Number(d.start?.period?.number ?? 1), clk = String(d.start?.clock?.displayValue ?? '');
    const el = Math.min(1, (Math.min(per, 4) - 1) * 0.25 + (900 - clockSec(clk)) / 3600);
    // Points on the drive: the offense's score after its last play minus before its first (scores are after each play).
    const prior = (() => { const i = allPlays.indexOf(first); return i > 0 ? own(allPlays[i - 1]) : 0; })();
    const result = String(d.displayResult ?? d.result ?? (d === summary?.drives?.current ? 'In progress' : ''));
    drives.push({ team, n0: allPlays.indexOf(first), n1: allPlays.indexOf(last), q: per, clk, el: Math.round(el * 1000) / 1000, from, to: /Touchdown/i.test(result) ? 0 : to ?? from, result, pts: Math.max(0, (last ? own(last) : prior) - prior) });
  }
  const yardsOf: Record<number, number> = {};
  for (const t of summary?.boxscore?.teams ?? []) {
    const v = (t.statistics ?? []).find((x: any) => x.name === 'totalYards')?.displayValue;
    if (v != null && Number.isFinite(Number(v))) yardsOf[Number(t.team?.id)] = Number(v);
  }
  return { v: 2, events: out, drives, scores, home, away, abbr: Object.fromEntries(abbrOf), yards: yardsOf };
}

/**
 * Builds each rostered player's plays for this week's started games. Finished games are parsed once and kept
 * in dataDir (a few KB each); live games are refetched every run.
 */
export async function buildPlays(
  dataDir: string, season: number, sp: number,
  games: { id: number; state: string; home: number; away: number }[],
  roster: RosterPlayer[], score: (st: Stats) => number, fetchSummary: (id: number) => Promise<any>,
  scoreDst: (st: Stats) => number = score,
): Promise<{ byPlayer: Record<number, GamePlay[]>; defense: Record<number, DefenseGame> }> {
  const out: Record<number, GamePlay[]> = {};
  const defense: Record<number, DefenseGame> = {};
  for (const g of games) {
    if (g.state !== 'live' && g.state !== 'final') continue;
    const mine = roster.filter((r) => r.pro === g.home || r.pro === g.away);
    if (!mine.length) continue;
    const file = join(dataDir, `pbp-${season}-${sp}-${g.id}.json`);
    let game: ParsedGame | null = null;
    if (g.state === 'final' && existsSync(file)) {
      try { const v = JSON.parse(readFileSync(file, 'utf8')); game = v?.v === 2 && Array.isArray(v.events) ? v : null; } catch { game = null; }
    }
    if (!game) {
      try { game = parsePlays(await fetchSummary(g.id)); } catch { continue; }
      if (g.state === 'final' && game.events.length) writeFileSync(file, JSON.stringify(game));
    }
    const events = game.events;
    // Match "Ja.Williams" to a rostered player on that NFL team: same last name, first name starting with the prefix.
    const owner = new Map<string, number | null>();
    const who = (name: string, team: number, role: GamePlay['role']) => {
      if (role === 'defense') return mine.find((r) => r.dst && r.pro === team)?.id ?? null;
      const key = `${team}:${name}`;
      if (owner.has(key)) return owner.get(key)!;
      const ab = splitAbbrev(name);
      const hits = ab ? mine.filter((r) => {
        if (r.pro !== team) return false;
        const parts = r.name.split(' ');
        return parts[0].toLowerCase().startsWith(ab[0]) && norm(parts.slice(1).join(' ')) === ab[1];
      }) : [];
      const id = hits.length === 1 ? hits[0].id : null;
      owner.set(key, id);
      return id;
    };
    const cum = new Map<number, Stats>();
    for (const e of events) {
      const id = who(e.name, e.team, e.role);
      if (id == null) continue;
      const sc = e.role === 'defense' ? scoreDst : score;
      const st = cum.get(id) ?? {};
      const before = sc(st);
      for (const [k, v] of Object.entries(e.st)) st[Number(k)] = (st[Number(k)] ?? 0) + v;
      cum.set(id, st);
      (out[id] ??= []).push({ ...e.play, role: e.role, pts: Math.round((sc(st) - before) * 100) / 100 });
    }
    // Team defenses: the opponent's drives, points allowed through the game, yards allowed, and the tier points.
    for (const r of mine.filter((x) => x.dst)) {
      const opp = r.pro === game.home ? game.away : game.home;
      const oppIsHome = opp === game.home;
      const pa: [number, number][] = [[0, 0]];
      for (const [el, h, a] of game.scores) { const v = oppIsHome ? h : a; if (v !== pa[pa.length - 1][1]) pa.push([el, v]); }
      const allowed = pa[pa.length - 1][1], yards = game.yards[opp] ?? 0;
      defense[r.id] = {
        opp: game.abbr[opp] ?? '', drives: game.drives.filter((d) => d.team === opp).map(({ team: _t, ...d }) => d), pa, allowed, yards,
        tierPts: { pa: scoreDst({ [tierStat(PA_TIERS, allowed)]: 1 }), ya: scoreDst({ [tierStat(YA_TIERS, yards)]: 1 }) },
        paTiers: PA_TIERS.map(([hi, id]) => [Number.isFinite(hi) ? hi : 999, scoreDst({ [id]: 1 })]),
      };
    }
  }
  return { byPlayer: out, defense };
}

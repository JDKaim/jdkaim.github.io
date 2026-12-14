// Play-by-play for the players on fantasy rosters: what each one did, play by play, from ESPN's public NFL
// game summaries. ESPN's text gives the yard line, yards, direction (left/middle/right) and pass depth
// (short/deep), which is enough for a zone chart; exact catch spots and routes (Next Gen Stats) aren't public.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DefenseDrive, DefenseGame, GamePlay } from './types.js';

const NAME = String.raw`[A-Z][a-zA-Z]{0,2}\.\s?(?:St\. |Van |Mc)?[A-Z][A-Za-z'\-]+(?:\s(?:Jr\.|Sr\.|III|II|IV|V))?`;
const reLead = new RegExp(`^(${NAME})`);
const norm = (s: string) => s.toLowerCase().replace(/\b(jr|sr|iii|ii|iv|v)\b\.?/g, '').replace(/[^a-z]/g, '');
/** Play text uses the league's old codes for some teams ("HST-", "BLT-", "ARZ-", "CLV-", "WAS-", "LA-"). */
const ALIAS: Record<string, string> = { HST: 'HOU', BLT: 'BAL', ARZ: 'ARI', CLV: 'CLE', WAS: 'WSH', LA: 'LAR' };
const canon = (a?: string) => (a ? ALIAS[a] ?? a : a);
const clockSec = (c?: string) => { const [m, s] = (c ?? '0:00').split(':').map(Number); return (m || 0) * 60 + (s || 0); };
/** Share of regulation played; overtime is pinned to the end so charts never run backwards. */
const elapsed = (per: number, clk: string) => (per > 4 ? 1 : Math.min(1, (Math.max(1, per) - 1) * 0.25 + (900 - clockSec(clk)) / 3600));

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
      + (cy >= 200 ? w.get(57) ?? 0 : cy >= 100 ? w.get(56) ?? 0 : 0)
      // Every 25 kick-return (114) and punt-return (115) yards: ESPN's 117 and 119.
      + Math.floor(Math.max(0, st[114] ?? 0) / 25) * (w.get(117) ?? 0) + Math.floor(Math.max(0, st[115] ?? 0) / 25) * (w.get(119) ?? 0);
  };
  return (st: Stats) => {
    let p = 0;
    for (const [k, v] of Object.entries(st)) if (![17, 18, 37, 38, 56, 57, 117, 119].includes(Number(k))) p += (w.get(Number(k)) ?? 0) * v;
    return p + bonus(st);
  };
}

interface RawEvent { name: string; team: number; st: Stats; play: Omit<GamePlay, 'pts' | 'role'>; role: GamePlay['role'] }

/** One parsed game: player events, each team's offensive drives, scoring through the game and yards gained. */
interface ParsedGame {
  v: 6;
  events: RawEvent[];
  drives: (DefenseDrive & { team: number })[];
  /** Score after each scoring play: [share played, home, away]. */
  scores: [number, number, number][];
  home: number;
  away: number;
  abbr: Record<number, string>;
  yards: Record<number, number>;
  nonOff: Record<number, number>;
  /** Non-offense scores as they happened: [share played, team, points]. */
  nonOffAt: [number, number, number][];
  /** Whether ESPN's summary says the game is over (only then is the parse cached). */
  done: boolean;
}

/** Field-goal stat ids by distance: [made, attempted, missed] (ESPN's 0-39, 40-49, 50-59, 60+, plus 50+). */
function fgStats(dist: number, good: boolean): Stats {
  const tiers = dist < 40 ? [[80, 81, 82]] : dist < 50 ? [[77, 78, 79]] : dist < 60 ? [[198, 199, 200], [74, 75, 76]] : [[201, 202, 203], [74, 75, 76]];
  const st: Stats = { 84: 1, ...(good ? { 83: 1, 214: dist } : { 85: 1 }) };
  for (const [m, a, x] of tiers) { st[a] = 1; st[good ? m : x] = 1; }
  return st;
}

export const PA_TIERS: [number, number][] = [[0, 89], [6, 90], [13, 91], [17, 92], [21, 121], [27, 122], [34, 123], [45, 124], [Infinity, 125]];
export const YA_TIERS: [number, number][] = [[99, 128], [199, 129], [299, 130], [349, 131], [399, 132], [449, 133], [499, 134], [549, 135], [Infinity, 136]];
const tierStat = (tiers: [number, number][], v: number) => tiers.find(([hi]) => (Number.isFinite(v) ? v : 0) <= hi)![1];

/** Yards from the end zone the defense protects, from a drive's yard-line text ("NYG 28") and the offense's abbreviation. */
function toGoal(text: string | undefined, offAbbr: string): number | null {
  const m = (text ?? '').match(/^([A-Z]{2,4})?\s*(\d{1,2})$/);
  if (!m) return null;
  const n = Number(m[2]);
  if (!m[1]) return n; // midfield
  return m[1] === offAbbr ? 100 - n : n;
}

/**
 * Play text occasionally misses a play or is a yard off the official stats (which decide the yardage bonuses), so once
 * a game is final each player's yards, catches, interceptions and lost fumbles are squared with the box score: the
 * difference goes on his last play of that kind. Names two players on a team share are left alone.
 */
const BOX: Record<string, Record<string, number>> = { passing: { YDS: 3, INT: 20, SACKS: 64 }, rushing: { YDS: 24 }, receiving: { REC: 53, YDS: 42 }, fumbles: { FUM: 68, LOST: 72 }, kicking: { XP: 86 } };
/** Box values: plain numbers, "4-33" (sacks-yards: the count) or "2/3" (made/attempted extra points). */
const boxNum = (label: string, raw: unknown): Record<number, number> | null => {
  const t = String(raw ?? '');
  if (label === 'XP') { const m = t.match(/^(\d+)\/(\d+)$/); return m ? { 86: Number(m[1]), 87: Number(m[2]), 88: Number(m[2]) - Number(m[1]) } : null; }
  return null;
};

function reconcile(out: RawEvent[], summary: any) {
  const key = (team: number, first: string, last: string) => `${team}|${first[0]?.toLowerCase()}:${norm(last)}`;
  const evKey = (e: RawEvent) => { const s = splitAbbrev(e.name); return s ? `${e.team}|${s[0][0]}:${s[1]}` : null; };
  const official = new Map<string, Record<number, number>>(), seen = new Map<string, Set<string>>();
  for (const t of summary?.boxscore?.players ?? []) {
    const team = Number(t.team?.id);
    for (const cat of t.statistics ?? []) {
      const map = BOX[cat.name];
      if (!map) continue;
      for (const a of cat.athletes ?? []) {
        const [first, ...rest] = String(a.athlete?.displayName ?? '').split(' ');
        if (!first || !rest.length) continue;
        const k = key(team, first, rest.join(' '));
        const who = seen.get(k) ?? new Set(); who.add(String(a.athlete?.id)); seen.set(k, who);
        const o = official.get(k) ?? {};
        (cat.labels ?? []).forEach((l: string, i: number) => {
          const id = map[l];
          if (id == null) return;
          const v = l === 'XP' ? boxNum(l, a.stats?.[i]) : (() => { const n = Number(l === 'SACKS' ? String(a.stats?.[i] ?? '').split('-')[0] : a.stats?.[i]); return Number.isFinite(n) ? { [id]: n } : null; })();
          if (v) Object.assign(o, v);
        });
        official.set(k, o);
      }
    }
  }
  const mine = new Map<string, RawEvent[]>();
  for (const e of out) { const k = evKey(e); if (k && e.role !== 'defense') mine.set(k, [...(mine.get(k) ?? []), e]); }
  for (const [k, o] of official) {
    const evs = mine.get(k);
    if (!evs?.length || (seen.get(k)?.size ?? 0) > 1) continue;
    for (const [id, v] of Object.entries(o)) {
      const have = evs.reduce((a, e) => a + (e.st[Number(id)] ?? 0), 0);
      const d = v - have;
      if (!d || Math.abs(d) > 40) continue; // a big gap means a misread name, not a missed play
      const last = [...evs].reverse().find((e) => e.st[Number(id)] != null) ?? evs[evs.length - 1];
      last.st = { ...last.st, [id]: (last.st[Number(id)] ?? 0) + d };
      // Keep the play's own yards in step, so totals added up from plays match too.
      if ((id === '24' || id === '42' || id === '3') && last.st[Number(id)] != null && typeof last.play.yds === 'number') last.play = { ...last.play, yds: last.play.yds + d };
    }
  }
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
  /** Points each team scored without its offense (return touchdowns, safeties): ESPN leaves them out of points allowed. */
  const nonOff: Record<number, number> = {};
  // While a game is live ESPN can list the drive in progress under both previous and current: keep each once.
  const prevDrives: any[] = summary?.drives?.previous ?? [];
  const cur = summary?.drives?.current;
  const allDrives = [...prevDrives, ...(cur && !prevDrives.some((d) => d.id != null && d.id === cur.id) ? [cur] : [])];
  const seen = new Set<string>();
  const allPlays = allDrives.flatMap((d: any) => d.plays ?? []).filter((p: any) => { if (p.id == null) return true; const k = String(p.id); if (seen.has(k)) return false; seen.add(k); return true; });
  const nonOffAt: [number, number, number][] = [];
  const addNon = (team: number, pts: number, el: number) => { nonOff[team] = (nonOff[team] ?? 0) + pts; nonOffAt.push([el, team, pts]); };
  for (const [n, p] of allPlays.entries()) {
    let text: string = p.text ?? '';
    // After a replay reversal the text restates the play as ruled ("...the play was REVERSED.(Shotgun) X right tackle ...").
    const rv = text.lastIndexOf('REVERSED.');
    if (rv >= 0) text = text.slice(rv + 'REVERSED.'.length);
    for (let k = 0; k < 4; k++) {
      text = text.replace(/^\s*(\([^)]*\)\s*)+/, '')
        .replace(new RegExp(`^.*?(reported in as eligible|Direct snap to ${NAME}|is now playing [^.]*?|Shotgun|Pistol|[A-Z][a-z]+ formation)\\.\\s*`), '')
        .replace(/^\s*(\([^)]*\)\s*)+/, '');
    }
    text = text.trim(); // some plays start with a stray space
    if (/No Play/i.test(text)) continue;
    // A touchdown wiped out by a foul enforced from its spot still counts up to the spot (handled below as a foul).
    if (/TOUCHDOWN NULLIFIED by Penalty/.test(text) && /enforced at [A-Z]{2,4} \d/.test(text)) text = text.replace(/,?\s*TOUCHDOWN NULLIFIED by Penalty\.?/, '. ');
    if (/NULLIFIED/i.test(text)) continue;
    // A botched snap the quarterback falls on and then throws: read the throw.
    text = text.replace(new RegExp(`^${NAME} (?:to [A-Z]{0,4} ?\\d+ )?for -?\\d+ yards?\\. FUMBLES, and recovers at [A-Z]{0,4} ?\\d+\\.\\s*(?=${NAME} pass )`), '');
    const off = Number(p.start?.team?.id ?? 0);
    const per = Number(p.period?.number ?? 1);
    const clk = String(p.clock?.displayValue ?? '');
    const el = elapsed(per, clk);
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
      if (sc !== lastScore) { scores.push([base.el, Number(p.homeScore) || 0, Number(p.awayScore) || 0]); lastScore = sc; }
    }

    // Who scored on this play: the kicker's team on a try, the D/ST on a return touchdown.
    const def = other(off);
    const prev = allPlays[n - 1];
    const dh = Number(p.homeScore ?? 0) - Number(prev?.homeScore ?? 0), da = Number(p.awayScore ?? 0) - Number(prev?.awayScore ?? 0);
    const gain = dh > 0 ? home : da > 0 ? away : 0;
    const scorer = dh >= 6 || da >= 6 ? gain : def;

    // Kickers: field goals and extra points (an extra point is written at the end of the touchdown play).
    const fg = text.match(new RegExp(`(${NAME}) (\\d+) yard field goal is (GOOD|No Good|BLOCKED)`));
    if (fg) {
      const dist = Number(fg[2]), good = fg[3] === 'GOOD';
      const why = text.slice(fg.index! + fg[0].length).match(/^,\s*(Wide Left|Wide Right|Short|Hit [^,.]+)/)?.[1];
      add(fg[1], 'kicker', fgStats(dist, good), { kind: 'fg', yds: dist, good, los: Math.max(0, dist - 17), side: /Left/.test(why ?? '') ? 'L' : /Right/.test(why ?? '') ? 'R' : 'M' });
    }
    const xp = text.match(new RegExp(`(${NAME}) extra point is (GOOD|No Good|BLOCKED)`));
    if (xp) add(xp[1], 'kicker', xp[2] === 'GOOD' ? { 86: 1, 87: 1 } : { 87: 1, 88: 1 }, { kind: 'xp', yds: 33, good: xp[2] === 'GOOD', los: 15 }, gain || off);

    // Team defense and special teams (credited to the team that didn't start the play with the ball).

    // Some scoring plays carry only ESPN's scoring-summary line ("Chase Brown 4 Yd pass from Joe Burrow (Evan McPherson Kick)").
    const sm = text.match(/^([A-Z][\w.'-]*(?: [A-Z][\w.'-]*)+) (\d+) Yd (?:pass from ([A-Z][\w.'-]*(?: [A-Z][\w.'-]*)+)|(Run|Rush)|((?:Blocked )?(?:Interception|Fumble|Kickoff|Punt|Field Goal|Blocked Punt)) Return)\b(?: \((.*)\))?/);
    if (sm) {
      const ab = (full: string) => { const [f, ...r] = full.split(' '); return `${f.replace(/\./g, '').slice(0, 3)}.${r.join(' ')}`; };
      const y = Number(sm[2]);
      if (sm[3]) {
        add(ab(sm[3]), 'passer', { 0: 1, 1: 1, 3: y, 4: 1 }, { kind: 'catch', yds: y, td: true, target: ab(sm[1]) });
        add(ab(sm[1]), 'target', { 58: 1, 53: 1, 42: y, 43: 1 }, { kind: 'catch', yds: y, td: true });
      } else if (sm[4]) add(ab(sm[1]), 'rusher', { 23: 1, 24: y, 25: 1 }, { kind: 'run', yds: y, td: true });
      else if (sm[5]) {
        const id = /Interception/.test(sm[5]) ? 103 : /Blocked/.test(sm[5]) ? 93 : /Fumble/.test(sm[5]) ? 104 : /Kickoff/.test(sm[5]) ? 101 : 102;
        add('', 'defense', { [id]: 1 }, { kind: 'td', n, yds: y, td: true }, scorer);
        addNon(scorer, 6, base.el);
        if (id === 101 || id === 102) add(ab(sm[1]), 'rusher', { [id]: 1 }, { kind: 'ret', yds: y, td: true }, scorer);
      }
      const after = sm[6] ?? '';
      const k = after.match(/^(.+) Kick$/);
      if (k) add(ab(k[1]), 'kicker', { 86: 1, 87: 1 }, { kind: 'xp', yds: 33, good: true, los: 15 }, scorer);
      const t2 = after.match(/^(.+?) (?:Pass to (.+?)|Run) for Two-Point Conversion$/);
      if (t2?.[2]) { add(ab(t2[1]), 'passer', { 19: 1 }, { kind: 'two' }, scorer); add(ab(t2[2]), 'target', { 44: 1 }, { kind: 'two' }, scorer); }
      else if (t2) add(ab(t2[1]), 'rusher', { 26: 1 }, { kind: 'two' }, scorer);
      continue;
    }

    if (off && def) {
      const dAdd = (kind: GamePlay['kind'], st: Stats, extra: Partial<GamePlay> = {}) => add('', 'defense', st, { kind, n, ...extra }, def);
      if (/ sacked /.test(text) && !/No Play/.test(text)) dAdd('sack', { 99: 1 }, { yds: yards(text.split(/ sacked /)[1] ?? '') });
      if (/INTERCEPTED/.test(text)) dAdd('int', { 95: 1 });
      // On kicks and after interceptions the ball carrier is on the team that started the play on defense.
      const fi = text.indexOf('FUMBLES');
      const fDef = fi >= 0 && /INTERCEPTED|kicks |punts /.test(text.slice(0, fi)) ? off : def;
      if (new RegExp(`FUMBLES \\((${NAME})\\)`).test(text)) add('', 'defense', { 106: 1 }, { kind: 'ff', n }, fDef);
      const rec = canon(text.match(/RECOVERED by ([A-Z]{2,4})-/)?.[1]);
      if (fi >= 0 && rec && rec === abbrOf.get(fDef)) add('', 'defense', { 96: 1 }, { kind: 'fr', n }, fDef);
      if (/BLOCKED/.test(text) && /(Punt|Field Goal)/.test(type)) dAdd('block', { 97: 1 });
      if (/Safety/i.test(type)) { dAdd('safety', { 98: 1 }); addNon(def, 2, base.el); }
      // Kick and punt return yards for the receiving team's D/ST (ESPN 114/115, scored per 25 yards as 117/119).
      const ret = /(Kickoff|Punt)/.test(type) && !/BLOCKED|MUFFS|Fair Catch|Touchback/.test(text)
        ? text.match(new RegExp(`(?:kicks|punts) -?\\d+ yards? (?:from|to) [^.]*?(?:, Center-${NAME})?\\.\\s+(${NAME}) (?:to|pushed|ran|for) [^.]*?(?:for (-?\\d+) yards?|for no gain)`)) : null;
      if (ret) {
        const ry = Number(ret[2] ?? 0);
        dAdd('ret', { [/Punt/.test(type) ? 115 : 114]: ry }, { yds: ry, td: false });
        if (/TOUCHDOWN/.test(text) && /Return Touchdown/.test(type)) add(ret[1], 'rusher', { [/Punt/.test(type) ? 102 : 101]: 1 }, { kind: 'ret', yds: ry, td: true }, scorer);
      }
      // A touchdown by the team without the ball at the snap (pick-six, fumble return, kick/punt return, blocked kick).
      if (/TOUCHDOWN/.test(text) && gain && gain !== off && (dh >= 6 || da >= 6)) {
        const id = /BLOCKED/.test(text) ? 93 : /INTERCEPTED/.test(text) ? 103 : /FUMBLES|MUFFS/.test(text) ? 104 : / kicks /.test(text) ? 101 : / punts /.test(text) ? 102 : 93;
        add('', 'defense', { [id]: 1 }, { kind: 'td', n, td: true }, gain);
        addNon(gain, 6, base.el);
      }
    }

    // A try after a touchdown is written at the end of the touchdown play: score it, then read the play itself.
    const tp = text.indexOf('TWO-POINT CONVERSION');
    if (tp >= 0) {
      const tail = text.slice(tp);
      if (/ATTEMPT SUCCEEDS/.test(tail)) {
        const m = tail.match(new RegExp(`ATTEMPT\\. (${NAME}) pass to (${NAME})`));
        if (m) { add(m[1], 'passer', { 19: 1 }, { kind: 'two' }); add(m[2], 'target', { 44: 1 }, { kind: 'two' }); }
        else { const r = tail.match(new RegExp(`ATTEMPT\\. (${NAME}) (?:rushes|up the middle|left|right|scrambles)`)); if (r) add(r[1], 'rusher', { 26: 1 }, { kind: 'two' }); }
      }
      if (tp === 0) continue;
      text = text.slice(0, tp);
    }
    const lead = text.match(reLead)?.[1];
    if (!lead) continue;
    const rest = text.slice(lead.length);
    const first = rest.split(/\.\s/)[0];
    // The touchdown is the offense's only if it didn't lose the ball first (a fumble or interception returned for a
    // score belongs to the defense), and it goes to whoever carried it in: the last lateral receiver, if any.
    const tdAt = text.indexOf('TOUCHDOWN');
    const lostFirst = tdAt >= 0 && (/INTERCEPTED/.test(text.slice(0, tdAt)) || (() => {
      const f = text.slice(0, tdAt).lastIndexOf('FUMBLES');
      if (f < 0) return false;
      const rec = text.slice(f, tdAt).match(/RECOVERED by ([A-Z]{2,3})-/)?.[1];
      return !!rec && canon(rec) !== canon(abbrOf.get(off));
    })());
    const td = tdAt >= 0 && !lostFirst;
    // Laterals after the catch or run: each carrier is credited with his leg (receiving or rushing yards); a passer gets them all.
    const laterals = rest.split(/\.\s*Lateral to /).slice(1).flatMap((seg) => {
      const m = seg.match(new RegExp(`^(${NAME})`));
      return m && !/INTERCEPTED|FUMBLES/.test(rest.split(seg)[0].slice(-80)) ? [{ name: m[1], y: yards(seg.split(/FUMBLES|\.\s*Lateral/)[0]) }] : [];
    });
    const latY = laterals.reduce((a, l) => a + l.y, 0);
    const latTd = td && laterals.length > 0; // the last lateral receiver scored
    // An accepted offensive foul past the line (holding on a long run) is enforced from its spot: the carrier is
    // credited only with the yards up to it.
    const foul = text.match(/PENALTY on ([A-Z]{2,3})-[^,]*,[^,]*, \d+ yards?, enforced at ([A-Z]{2,4} \d{1,2}|50)/);
    const foulSpot = foul && canon(foul[1]) === canon(abbrOf.get(off)) ? toGoal(foul[2] === '50' ? '50' : foul[2].replace(/^([A-Z]+)/, (a) => canon(a)!), canon(abbrOf.get(off)) ?? '') : null;
    const toSpot = (y: number) => (foulSpot != null && los - foulSpot >= 0 && los - foulSpot < y ? los - foulSpot : y);
    if (/^ pass/.test(rest) && !/sacked/.test(first)) {
      const tgt = rest.match(new RegExp(` to (${NAME})`))?.[1];
      const intc = /INTERCEPTED/.test(rest), inc = /incomplete/.test(first);
      const y = !inc && !intc ? toSpot(yards(rest.split(/\.\s*Lateral to /)[0])) : 0;
      const deep = /\bdeep\b/.test(first);
      const side = sideOf(first);
      const kind = intc ? 'int' : inc ? 'inc' : 'catch';
      add(lead, 'passer', { 0: 1, ...(inc || intc ? {} : { 1: 1, 3: y + latY }), ...(td && !intc ? { 4: 1 } : {}), ...(intc ? { 20: 1 } : {}) }, { kind, yds: y, side, deep, td: td && !intc, target: tgt });
      if (tgt) add(tgt, 'target', { 58: 1, ...(inc || intc ? {} : { 53: 1, 42: y }), ...(td && !intc && !latTd ? { 43: 1 } : {}) }, { kind, yds: y, side, deep, td: td && !intc && !latTd });
      if (!inc && !intc) laterals.forEach((l, i) => { const t = latTd && i === laterals.length - 1; add(l.name, 'target', { 42: l.y, ...(t ? { 43: 1 } : {}) }, { kind: 'run', yds: l.y, side, deep, td: t }); });
    } else if (/sacked/.test(first)) {
      add(lead, 'passer', { 64: 1 }, { kind: 'sack', yds: yards(first) });
    } else if (/^ (up the middle|left|right|scrambles|kneels|rushed|to |for |pushed|ran |guard|tackle|end|middle)/.test(rest)
      && !/(punts|kicks|field goal|extra point|spiked)/.test(first) && /Rush|Touchdown|Fumble/.test(type)) {
      const y = toSpot(yards(rest.split(/FUMBLES|Lateral/)[0]));
      const tdRun = td && /Rushing Touchdown/.test(type);
      add(lead, 'rusher', { 23: 1, 24: y, ...(tdRun && !latTd ? { 25: 1 } : {}) }, { kind: 'run', yds: y, side: /up the middle/.test(first) ? 'M' : sideOf(first), td: tdRun && !latTd });
      laterals.forEach((l, i) => { const t = tdRun && latTd && i === laterals.length - 1; add(l.name, 'rusher', { 24: l.y, ...(t ? { 25: 1 } : {}) }, { kind: 'run', yds: l.y, td: t }); });
    }
    // The fumbler is the last ball carrier named before "FUMBLES" (names in parentheses are tacklers/forcers).
    // An upper-case "RECOVERED by" marks a change of possession, i.e. a lost fumble.
    // A play can hold several fumbles (a teammate recovers, then fumbles again): each one is scored on its own, and
    // a lost one flips which team the next carrier plays for.
    const fumbles = [...text.matchAll(/FUMBLES/g)].map((m) => m.index!);
    let flips = 0;
    fumbles.forEach((fi, k) => {
      const before = text.slice(0, fi).replace(/\([^)]*\)/g, '').replace(/\[[^\]]*\]/g, '');
      const carriers = [...before.matchAll(new RegExp(`(?:^|\\.\\s+|\\bto |\\bby )(${NAME})(?= |\\.|$)`, 'g'))].map((x) => x[1]);
      const name = carriers[carriers.length - 1];
      // Defenders after a turnover and kick returners play for the other team.
      const turned = (/INTERCEPTED|kicks|punts/.test(before) ? 1 : 0) + flips;
      const team = turned % 2 ? def : off;
      const seg = text.slice(fi, fumbles[k + 1] ?? text.length);
      const rec = seg.match(/RECOVERED by ([A-Z]{2,4})-/)?.[1];
      const lost = !!rec && canon(rec) !== canon(abbrOf.get(team));
      if (lost) flips++;
      if (name) add(name, 'fumble', { 68: 1, ...(lost ? { 72: 1 } : {}) }, { kind: 'fumble' }, team);
      // An offensive player who forces a fumble after a turnover (tackling the returner) scores a forced fumble.
      const forcer = seg.match(new RegExp(`^FUMBLES \\((${NAME})\\)`))?.[1];
      if (forcer && turned % 2) add(forcer, 'fumble', { 106: 1 }, { kind: 'ff' }, off);
    });
  }
  // Drives, by offense: where each started and ended (yards from the end zone the defense protects) and the result.
  const drives: ParsedGame['drives'] = [];
  for (const d of allDrives) {
    const team = Number(d.team?.id ?? 0);
    const ab = d.team?.abbreviation ?? '';
    const from = toGoal(d.start?.text, ab), to = toGoal(d.end?.text, ab);
    if (!team || from == null) continue;
    const plays = d.plays ?? [];
    const first = plays[0], last = plays[plays.length - 1];
    const own = (q: any) => Number(team === home ? q?.homeScore ?? 0 : q?.awayScore ?? 0);
    const per = Number(d.start?.period?.number ?? 1), clk = String(d.start?.clock?.displayValue ?? '');
    const el = elapsed(per, clk);
    // Points on the drive: the offense's score after its last play minus before its first (scores are after each play).
    const prior = (() => { const i = allPlays.indexOf(first); return i > 0 ? own(allPlays[i - 1]) : 0; })();
    const result = String(d.displayResult || d.result || (d === cur ? 'In progress' : ''));
    drives.push({ team, n0: allPlays.indexOf(first), n1: allPlays.indexOf(last), q: per, clk, el: Math.round(el * 1000) / 1000, from, to: /Touchdown/i.test(result) ? 0 : to ?? from, result, pts: Math.max(0, (last ? own(last) : prior) - prior) });
  }
  const yardsOf: Record<number, number> = {};
  for (const t of summary?.boxscore?.teams ?? []) {
    const v = (t.statistics ?? []).find((x: any) => x.name === 'totalYards')?.displayValue;
    if (v != null && Number.isFinite(Number(v))) yardsOf[Number(t.team?.id)] = Number(v);
  }
  const done = comp?.status?.type?.completed === true;
  if (done) reconcile(out, summary);
  return { v: 6, events: out, drives, scores, home, away, abbr: Object.fromEntries(abbrOf), yards: yardsOf, nonOff, nonOffAt, done };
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
  const want = games.filter((g) => (g.state === 'live' || g.state === 'final') && roster.some((r) => r.pro === g.home || r.pro === g.away));
  const fileOf = (g: { id: number }) => join(dataDir, `pbp-${season}-${sp}-${g.id}.json`);
  const read = (f: string): ParsedGame | null => {
    if (!existsSync(f)) return null;
    try {
      const v = JSON.parse(readFileSync(f, 'utf8'));
      return v?.v === 6 && Array.isArray(v.events) && Array.isArray(v.scores) && Array.isArray(v.drives) && v.yards && typeof v.yards === 'object' ? v : null;
    } catch { return null; }
  };
  // Finished games come from the cache; the rest are fetched together (a few at a time).
  const parsed = new Map<number, ParsedGame | null>();
  for (const g of want) if (g.state === 'final') { const c = read(fileOf(g)); if (c?.done) parsed.set(g.id, c); }
  const todo = want.filter((g) => !parsed.has(g.id));
  for (let i = 0; i < todo.length; i += 4) {
    const got = await Promise.allSettled(todo.slice(i, i + 4).map((g) => fetchSummary(g.id).then(parsePlays)));
    got.forEach((res, k) => {
      const g = todo[i + k], f = fileOf(g);
      if (res.status === 'fulfilled') {
        // Keep the latest parse; a finished game with both teams' yards is never fetched again.
        const game = { ...res.value, done: res.value.done && Object.keys(res.value.yards).length >= 2 };
        if (game.events.length) { try { writeFileSync(f, JSON.stringify(game)); } catch { /* cache is optional */ } }
        parsed.set(g.id, game);
      } else parsed.set(g.id, read(f)); // a failed fetch falls back to the last parse
    });
  }
  for (const g of want) {
    const game = parsed.get(g.id);
    if (!game) continue;
    const mine = roster.filter((r) => r.pro === g.home || r.pro === g.away);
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
      // A postponed game, or one with no plays yet, has nothing to show.
      if (!game.events.length && !game.drives.length) continue;
      // Points allowed leaves out scores the opponent made without its offense (return TDs, safeties).
      const non = (el: number) => (game.nonOffAt ?? []).reduce((t, [e, tm, p]) => t + (tm === opp && e <= el ? p : 0), 0);
      for (const [el, h, a] of game.scores) { const v = Math.max(0, (oppIsHome ? h : a) - non(el)); if (v !== pa[pa.length - 1][1]) pa.push([el, v]); }
      const allowed = pa[pa.length - 1][1];
      const yards = game.yards[opp] ?? null;
      defense[r.id] = {
        opp: game.abbr[opp] ?? '', drives: game.drives.filter((d) => d.team === opp).map(({ team: _t, ...d }) => d), pa, allowed, yards,
        tierPts: { pa: scoreDst({ [tierStat(PA_TIERS, allowed)]: 1 }), ya: yards == null ? 0 : scoreDst({ [tierStat(YA_TIERS, yards)]: 1 }) },
        paTiers: PA_TIERS.map(([hi, id]) => [Number.isFinite(hi) ? hi : 999, scoreDst({ [id]: 1 })]),
      };
    }
  }
  return { byPlayer: out, defense };
}

/** For offline accuracy checks against box scores. */
export const parseGameForCheck = (summary: unknown) => parsePlays(summary);

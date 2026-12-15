// Shared shapes between the server (which builds them) and the web app (which renders them).

export type Pos = 'QB' | 'RB' | 'WR' | 'TE' | 'K' | 'D/ST' | 'OTHER';
export type GameState = 'pre' | 'live' | 'final' | 'bye' | 'none';

export interface Team {
  id: number;
  name: string;
  abbrev: string;
  logo: string;
  seed: number; // final regular season rank / playoff seed (1-12)
  wins: number;
  losses: number;
  ties: number;
  pointsFor: number;
  pointsAgainst: number;
  /** Regular season only (ESPN's record); wins/losses/points above also count finished playoff and ladder games. */
  regular?: { wins: number; losses: number; ties: number; pointsFor: number };
  /** Points scored in finished bye weeks (counted in pointsFor, no win or loss), by matchup period. */
  byes?: Record<number, number>;
}

export interface PlayerLine {
  id: number;
  name: string;
  pos: Pos;
  slot: string; // QB, RB, WR, TE, FLEX, D/ST, K, Bench, IR
  starter: boolean;
  proTeam: string; // NFL abbrev, e.g. KC
  opponent: string | null; // e.g. "@LV" or "vs DEN"
  headshot: string;
  teamLogo: string;
  injuryStatus: string | null;
  /** Past weeks only: whether he got into his NFL game (ESPN's games-played stat). */
  played?: boolean;
  projected: number; // ESPN pregame projection for this scoring period
  points: number; // actual so far
  liveProjected: number; // points + remaining share of projection
  /** Our full-game projection (ESPN's adjusted for the betting line, plus recent form for QBs and defenses). */
  ours?: number;
  /** Our expected final: points so far + our projection for the rest of his game (live usage and score included). */
  oursLive?: number;
  game: { state: GameState; detail: string; kickoff: number | null; fracRemaining: number };
}

export interface TeamBox {
  teamId: number;
  scoringPeriod: number;
  points: number;
  projected: number; // live projected total for starters
  /** The same total from our projections (set when every starter has one). */
  ourProjected?: number;
  starters: PlayerLine[];
  bench: PlayerLine[];
  benchPoints: number;
  optimalPoints: number; // best possible lineup score with the actual points (complete periods only meaningful)
  playersLeft: number;
  playersLive: number;
}

export type Bracket = 'winners' | 'consolation' | 'toilet' | 'placement' | 'regular';

export interface Matchup {
  id: string; // e.g. "14-1v10" or ESPN schedule id
  matchupPeriod: number;
  scoringPeriods: number[];
  bracket: Bracket;
  label: string; // "Quarterfinal", "Semifinal", "Championship", "Toilet Bowl", "Consolation"...
  homeId: number;
  awayId: number | null;
  homePoints: number;
  awayPoints: number;
  homeProjected: number;
  awayProjected: number;
  homeWinProb: number | null;
  winnerId: number | null;
  status: 'upcoming' | 'live' | 'final';
  isEstimated: boolean; // pairing computed by us, not yet posted by ESPN
  boxes?: Record<number, TeamBox[]>; // by teamId, one per scoring period of the matchup
}

export interface PairingOdds {
  round: string; // 'qf' | 'sf' | 'final' | 'third' | 'fifth' | 'toilet'
  roundLabel: string;
  aId: number;
  bId: number;
  chance: number; // probability this pairing happens
  aWin: number; // P(a beats b | they meet)
  leverage: number | null; // 0-100, how much the title distribution moves on this result
}

export interface TeamOdds {
  teamId: number;
  title: number;
  makeFinal: number;
  winNext: number | null; // P(title | wins next game)
  inFinal: number | null; // P(title | makes final)
  place: number[]; // P(finish 1st..6th) for playoff teams
  toiletBowl: number; // P(in Toilet Bowl)
  toiletLoser: number; // P(lose Toilet Bowl)
  toiletIfWinNext: number | null; // P(lose Toilet Bowl | wins next ladder game)
  toiletIfLoseNext: number | null; // P(lose Toilet Bowl | loses next ladder game)
  toiletIfIn: number | null; // P(lose Toilet Bowl | makes it)
  worstRecord: number; // P(finishes Week 15 with the league's worst record, PF tiebreak)
  toiletOpponents: { teamId: number; face: number; beat: number }[]; // beat = P(escape | they meet)
  finalOpponents: { teamId: number; face: number; beat: number }[];
}

export interface RootingEntry {
  playerId: number;
  name: string;
  pos: string;
  nfl: string;
  fantasyTeamId: number;
  /** Change in the team's title odds (or Toilet Bowl loss odds) between this player beating and missing his projection. */
  impact: number;
}

export interface Rooting {
  kind: 'title' | 'toilet';
  rootFor: RootingEntry[];
  rootAgainst: RootingEntry[];
}

/** How one player's result this week (beating vs missing his projection) moves a fantasy team's chances. */
export interface PlayerEffect {
  teamId: number;
  /** Change in the team's chance of winning this week's matchup; null if it has no game this week. */
  win: number | null;
  /** Change in its title odds ('title'), or in its chance of escaping the Toilet Bowl ('toilet'). */
  odds: number;
  kind: 'title' | 'toilet';
}

export interface PlayerImpact {
  playerId: number;
  name: string;
  pos: string;
  nfl: string; // NFL team abbrev
  fantasyTeamId: number;
  /** Share of simulated runs he's in the lineup. */
  share: number;
  effects: PlayerEffect[];
}

/** An NFL game in the scoring period in progress. */
export interface NflGame {
  id: number;
  kickoff: number;
  home: string; // abbrevs
  away: string;
  state: GameState;
  detail: string;
  homeScore: number | null;
  awayScore: number | null;
}

export interface SimResult {
  runs: number;
  ms: number;
  teams: TeamOdds[];
  pairings: PairingOdds[];
  /** Rooting guide for the week in progress, by fantasy team id. */
  rooting?: Record<number, Rooting>;
  /** Every player in a lineup this week and the teams his result moves (for the NFL game pages). */
  players?: PlayerImpact[];
}

export interface SwingEvent {
  t: number;
  matchupId: string;
  wp: number; // home win probability after the swing
  delta: number; // change in home win probability
  playerId: number;
  name: string;
  points: number; // points the player added in the interval
  teamId: number; // fantasy team the player plays for
}

export interface HistoryPoint {
  t: number;
  title: Record<number, number>;
  toilet: Record<number, number>;
  games: Record<string, number>; // matchup id -> home win prob
  events?: SwingEvent[];
}

export interface LeagueState {
  leagueName: string;
  season: number;
  updatedAt: number;
  currentMatchupPeriod: number;
  currentScoringPeriod: number;
  liveNow: boolean;
  teams: Team[];
  matchups: Matchup[]; // playoff-era matchups (weeks 14+), real and estimated
  regularSeason: { id?: string; week: number; homeId: number; awayId: number; homePoints: number; awayPoints: number }[];
  /** When NFL games are on during the playoffs (merged kickoff-to-final windows, ms), for the charts' time axis. */
  gameWindows?: [number, number][];
  /** NFL games in the scoring period in progress. */
  nflGames?: NflGame[];
  /** Set by publish: the title and the Toilet Bowl are both decided. */
  seasonOver?: boolean;
  /** Set by publish: the last week with a recap (ESPN's week counter stays on the final week once it's over). */
  lastRecapWeek?: number;
  sim: SimResult;
  /** Start/sit helper for every team with a game this week that can still change its lineup. */
  lineups?: LineupAdvice[];
  notes: string[];
}

export interface LineupMovePlayer { id: number; name: string; pos: string; ours: number; espn: number | null }

/** One lineup change: start `in` instead of `out` (out is null when it fills an empty slot). */
export interface LineupMove {
  in: LineupMovePlayer;
  out: LineupMovePlayer | null;
  /** Change in the chance of winning the matchup, and in expected points. */
  win: number;
  pts: number;
}

export interface LineupAdvice {
  teamId: number;
  oppId: number;
  matchupId: string;
  sp: number;
  /** Win chance with the lineup as set, as the helper measures it (the matchup's headline odds can differ by noise). */
  win: number;
  /** Changes worth making, in order (each measured after the ones before it), and the win chance after all of them. */
  moves: LineupMove[];
  best: number;
  /** Every single swap tried against the lineup as set, best first (the top few). */
  options: LineupMove[];
  /** Starters already locked because their games have started. */
  locked: number;
}

export interface ScoreRow { id: number; name: string; pos: string; teamId: number; ours: number; espn: number; pts: number }

export interface ScoreWeek {
  sp: number;
  /** Every game of the week is over (otherwise: players whose games are over so far). */
  complete: boolean;
  n: number;
  /** Average miss in points: ours and ESPN's. */
  maeOurs: number;
  maeEspn: number;
  /** Share of players where ours was closer (ties count half). */
  closer: number;
  byPos: { pos: string; n: number; ours: number; espn: number }[];
  /** Where ours beat ESPN's by the most, and where it did worst against it. */
  wins: ScoreRow[];
  losses: ScoreRow[];
}

export interface ScoreGame {
  id: string;
  label: string;
  matchupPeriod: number;
  homeId: number;
  awayId: number;
  /** Home team's pregame chance: our simulation, and ESPN's projections (normal model). */
  ours: number;
  espn: number;
  homeWon: boolean;
}

export interface Scorecard {
  updatedAt: number;
  weeks: ScoreWeek[];
  total: { n: number; maeOurs: number; maeEspn: number; closer: number } | null;
  games: ScoreGame[];
  /** Brier score of the finished games (lower is better). */
  brier: { n: number; ours: number; espn: number } | null;
}

export interface RecapGame {
  id: string;
  label: string;
  /** Set for a multi-week matchup that isn't over yet, e.g. 'after week 1 of 2'. Points are the running totals. */
  partial?: string;
  homeId: number;
  awayId: number;
  homePoints: number;
  awayPoints: number;
  /** Home team's chance before kickoff: our simulation when we have it, otherwise ESPN projections. */
  homePre: number;
  preSource: 'sim' | 'projections';
  homeProj: number;
  awayProj: number;
  /** Best possible score from each roster with hindsight. */
  homeOptimal: number;
  awayOptimal: number;
}

export interface RecapPlayer { teamId: number; player: PlayerLine }

export interface Recap {
  week: number;
  complete: boolean;
  games: RecapGame[];
  upset: { gameId: string; winnerId: number; loserId: number; pre: number } | null;
  closest: string | null;
  blowout: string | null;
  high: { teamId: number; points: number };
  low: { teamId: number; points: number };
  mvps: RecapPlayer[];
  duds: (RecapPlayer & { diff: number })[];
  /** Teams that left the most on the bench; costly = the better lineup would have won. */
  blunders: { teamId: number; left: number; costly: boolean; benchStar: PlayerLine | null; benchedFor: PlayerLine | null }[];
  movers: { teamId: number; kind: 'title' | 'toilet'; from: number; to: number }[];
  swing: SwingEvent | null;
}

/** One player's simulated points for one scoring period (the player outlook page). */
export interface PlayerOutlook {
  id: number;
  name: string;
  pos: string;
  nfl: string;
  /** NFL opponent abbrev (null on a bye). */
  opp: string | null;
  teamId: number;
  sp: number;
  /** In his fantasy lineup (as set on ESPN right now). */
  starter: boolean;
  /** ESPN injury status, e.g. QUESTIONABLE. */
  status: string | null;
  state: 'pre' | 'live' | 'final' | 'bye';
  /** Chance he plays at all (1 once his game has started). */
  pPlay: number;
  /** Points scored so far this week. */
  sofar: number;
  /** Our full-game projection: ESPN's, adjusted for the betting line (and recent form for QBs and defenses). */
  proj: number;
  /** ESPN's own projection (null if ESPN hasn't posted one). */
  espn: number | null;
  /** The factors behind ours: betting line, recent form, live usage (1 = no change). */
  adj: { line: number; form: number; usage: number; script?: number } | null;
  /** Share of his NFL game still to play. */
  left: number;
  /** Simulated points if he plays: mean, 10th/25th/50th/75th/90th percentiles, and one-point bins from lo. */
  mean: number;
  pct: number[];
  hist: { lo: number; p: number[] };
  /** over[k] = chance of at least hist.lo + k points (if he plays). */
  over: number[];
}

/** One play a rostered player was part of (from ESPN's play-by-play text). */
export interface GamePlay {
  q: number;
  clk: string;
  /** Share of regulation played at the snap (0-1). */
  el: number;
  /** Yards to the end zone at the snap. */
  los: number;
  /** Offense: run/catch/inc/int/sack/fumble/two. Kicker: fg/xp. Defense (D/ST): sack, int, fr (fumble recovered),
   *  ff (forced fumble), td, safety, block, ret (kick/punt return; also a skill player's return TD). */
  kind: 'run' | 'catch' | 'inc' | 'int' | 'sack' | 'fumble' | 'two' | 'fg' | 'xp' | 'fr' | 'ff' | 'td' | 'safety' | 'block' | 'ret';
  role: 'passer' | 'target' | 'rusher' | 'fumble' | 'kicker' | 'defense';
  /** Kicks: made or missed. */
  good?: boolean;
  /** Defense plays: the play's index in the game (to place it on its drive). */
  n?: number;
  yds: number;
  side: 'L' | 'M' | 'R';
  deep: boolean;
  td: boolean;
  /** Receiver's name on a pass (passer's plays only). */
  target?: string;
  /** Wall-clock time of the snap (ms), when ESPN gives it. */
  wc?: number;
  /** Fantasy points from this play (yardage bonuses land on the play that crosses the line). */
  pts: number;
  text: string;
}

/** One opponent drive, as a team defense saw it (the D/ST page). */
export interface DefenseDrive {
  /** First and last play of the drive (indexes in the game). */
  n0: number;
  n1: number;
  q: number;
  clk: string;
  el: number;
  /** Yards from the end zone the defense protects, at the start and end of the drive. */
  from: number;
  to: number;
  /** ESPN's result, e.g. Punt, Touchdown, Field Goal, Interception, Downs, End of Half. */
  result: string;
  /** Points the opponent scored on the drive. */
  pts: number;
}

/** A team defense's game (the D/ST page): opponent drives, points allowed through the game, yards allowed. */
export interface DefenseGame {
  opp: string;
  drives: DefenseDrive[];
  /** Points allowed after each opponent score: [share of the game played, total]. */
  pa: [number, number][];
  allowed: number;
  /** Total yards allowed, or null until ESPN reports them. */
  yards: number | null;
  /** Fantasy points from the points-allowed and yards-allowed tiers, as things stand. */
  tierPts: { pa: number; ya: number };
  /** The league's points-allowed tiers: [most points allowed in the tier, fantasy points]. */
  paTiers: [number, number][];
}

// ---- Season review (trades, pickups, draft) ----
export interface ReviewPlayer { id: number; name: string; pos: string; pro: number }
/** Points over replacement a player put in a team's starting lineup ("por"), with raw started points and weeks. */
export interface ReviewValue { por: number; pts: number; starts: number; weeks: number }
export interface ReviewPickup extends ReviewValue {
  player: ReviewPlayer;
  team: number;
  /** First week on the roster. */
  week: number;
  kind: 'waiver' | 'free agent';
  /** Last week on the roster, or null if still there. */
  until: number | null;
  /** The team that dropped him before this pickup, if any. */
  droppedBy: number | null;
}
export interface ReviewTradeSide { team: number; got: (ReviewValue & { player: ReviewPlayer; until: number | null })[]; por: number }
/** One trade, or deals in the same week that share a team (sides: every team involved). */
export interface ReviewTrade { week: number; sides: ReviewTradeSide[]; /** From ESPN's trade log (else read from rosters). */ exact?: boolean }
export interface ReviewDraftPick {
  player: ReviewPlayer;
  team: number;
  pick: number;
  round: number;
  /** Order he went among his position in this draft (RB1, RB2...). */
  posPick: number;
  espnRank: number | null;
  /** Where he ranks at his position in season points. */
  finish: number | null;
  total: number;
  gp: number;
  /** Season points over replacement (all weeks, any team). */
  por: number;
  /** por minus what the player who finished at his draft slot (same position) produced. */
  vsSlot: number;
}
export interface ReviewTeam { team: number; draft: number; pickups: number; trades: number; moves: number }
export interface SeasonReview {
  v: number;
  season: number;
  /** Last finished week counted. */
  through: number;
  built: number;
  /** Replacement points per game by position. */
  replacement: Record<string, number>;
  trades: ReviewTrade[];
  pickups: ReviewPickup[];
  draft: ReviewDraftPick[];
  gems: { player: ReviewPlayer; por: number; total: number; finish: number | null; team: number | null }[];
  teams: ReviewTeam[];
  /** Weeks left including the current one, the league's starting slots, and every rostered player now. */
  weeksLeft: number;
  lineup: Record<string, number>;
  rostered: (ReviewPlayer & { team: number; ros: number; ppg: number; inj?: string })[];
}

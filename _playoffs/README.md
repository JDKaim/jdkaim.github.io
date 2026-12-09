# Lunch Lads Playoffs

Live playoff and Toilet Bowl tracker for ESPN league 2119738: championship odds, a fair-odds betting board, paths to the title, games that matter, bracket, and per-game box scores with player headshots.

## How it works

A static site at **https://www.jdkaim.com/playoffs/**, part of the jdkaim.github.io repo (this folder is `_playoffs/`, which Jekyll skips). There is no server: a GitHub Actions workflow polls ESPN, runs the simulation and publishes JSON files next to the page.

- **Workflow** (`.github/workflows/pages.yml` at the repo root): runs on every push to `master`, by hand, and every 5 minutes. A scheduled run first asks `scripts/gate.mjs` whether to publish: every run during NFL game windows (30 minutes before kickoff to 90 after), hourly otherwise, daily once the title and the Toilet Bowl are decided. When it publishes it builds this app, runs `publish`, builds the Jekyll site and deploys both to GitHub Pages together.
- **Publish** (`server/src/publish.ts`): one ESPN poll (`league.ts`: league settings, matchups, rosters and box scores from ESPN's fantasy API, NFL game clocks from ESPN's public scoreboard) and one simulation, then writes `data/state.json`, `history.json`, `scenarios.json`, `meta.json`, `recap-<week>.json` and `og.png`, and bakes the live odds into `index.html`'s link-preview tags. If ESPN fails, the run fails and nothing is deployed: the last good data stays up and the page shows its stale-data banner.
- **Simulation** (`server/src/sim.ts`, `engine.ts`, `plan.ts`): 60,000 Monte Carlo runs (on a worker thread, fixed seed) of the rest of the bracket, the 5th/3rd place games, the fixed consolation ladder and the Toilet Bowl. Every rostered player is simulated individually:
  - mean = ESPN's weekly projection (future weeks: rest-of-season average x opponent's points allowed to the position),
  - misses drawn from this league's empirical miss distribution by position (`calib.ts`, regenerate with `dist/server/calibrate.js`), scaled by each player's own volatility (`season.ts`),
  - correlated within each NFL game (QB/receiver stacks, D/ST vs offense, shootouts) via a Gaussian copula with correlations measured from 2026 weekly scores,
  - availability by injury status, with managers subbing their best backup; this week's lineups stand, later weeks use the best projected lineup,
  - live games keep scored points and only randomize the unplayed share by game clock.
- **Backtest** (`server/src/backtest.ts`): replays Weeks 1–13 with pregame info only; writes `data/backtest.json`.
- **NFL game pages** (`web/src/pages/Nfl.tsx`, `#/nfl`): for each NFL game this week, every player in a fantasy lineup and how his result moves each fantasy team's chance of winning this week and its title (or Toilet Bowl escape) odds. The simulation splits its runs by whether he beats or misses his projection (`sim.ts`, `players`); effects under 1 point are dropped as noise.
- **Web** (`web/`): Preact + Vite, built with relative paths and hash routes so it works under `/playoffs/`. It checks for new data every minute.

### Storage

No database. The workflow keeps `data/` (odds history, previous state, built recaps) in the Actions cache from run to run; if the cache is gone, `publish` seeds the history and recaps from the live site, so they survive. Box scores are refetched from ESPN each run.

## Run locally

```sh
npm ci
npm run build
npm run dev:data   # one poll + simulation, written to web/public/data
npm run dev:web    # http://localhost:5173
npm run sim:check  # print the current odds to the console
```

To check a production build: `npm run build && npm run publish:site`, then serve `dist/web` with any static file server.

## Hosting (GitHub Pages)

1. The repo's **Settings → Actions → General** must allow workflows (forks start with them off).
2. **Settings → Pages → Build and deployment → Source: GitHub Actions.** Switching back to "Deploy from a branch" (`master`, `/`) returns jdkaim.com to GitHub's legacy Jekyll build, without the playoffs app.
3. GitHub emails you when a scheduled run fails (it notifies the account that last changed the workflow's schedule).
4. To stop updates after the season, disable the workflow in the Actions tab (the gate already drops to one run a day once everything is decided).

The league is public on ESPN, so no ESPN login is needed. Custom team logos uploaded to ESPN sit behind a login even for public leagues, so copies are saved in `web/public/logos`, with `manifest.json` mapping each team to the ESPN image it came from; if a team uploads a new logo it shows initials until the file is refreshed. If the league goes private again, add the `espn_s2` and `SWID` cookie values as repository secrets `ESPN_S2` and `SWID` (Actions logs are public, so never print them).

## Rules modeled

- 6-team bracket, seeds 1–2 on byes, 3v6 and 4v5 in Week 14, no reseeding, two-week final (Weeks 16–17). Ties go to the higher seed.
- 5th place game (QF losers, Week 15) and 3rd place game (SF losers, Weeks 16–17).
- Seeds 7–12 play a consolation ladder in Weeks 14–15. The two worst records afterward (regular season + ladder, lower points for breaks ties) meet in a two-week aggregate Toilet Bowl. The ladder is fixed (winners move up, losers move down): Week 15 is W(7v8) v W(9v10), L(7v8) v W(11v12), L(9v10) v L(11v12) until ESPN posts the pairings. Record and points for count Weeks 1–15.

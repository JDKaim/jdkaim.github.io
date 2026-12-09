# Lunch Lads Playoffs

Live playoff and Toilet Bowl tracker for ESPN league 2119738: championship odds, a fair-odds betting board, paths to the title, games that matter, bracket, and per-game box scores with player headshots.

## How it works

One Node 22 process (no runtime dependencies):

- **Poller** (`server/src/league.ts`): every 5 minutes pulls league settings, matchups, rosters and box scores from ESPN's fantasy API (the league is public; `espn_s2`/`SWID` cookies are used only if set) plus NFL game clocks from ESPN's public scoreboard.
- **Simulation** (`server/src/sim.ts`, `engine.ts`, `plan.ts`): 60,000 Monte Carlo runs (on a worker thread, fixed seed) of the rest of the bracket, the 5th/3rd place games, the fixed consolation ladder and the Toilet Bowl. Every rostered player is simulated individually:
  - mean = ESPN's weekly projection (future weeks: rest-of-season average x opponent's points allowed to the position),
  - misses drawn from this league's empirical miss distribution by position (`calib.ts`, regenerate with `dist/server/calibrate.js`), scaled by each player's own volatility (`season.ts`),
  - correlated within each NFL game (QB/receiver stacks, D/ST vs offense, shootouts) via a Gaussian copula with correlations measured from 2026 weekly scores,
  - availability by injury status, with managers subbing their best backup; this week's lineups stand, later weeks use the best projected lineup,
  - live games keep scored points and only randomize the unplayed share by game clock.
- **Backtest** (`server/src/backtest.ts`): replays Weeks 1–13 with pregame info only; writes `data/backtest.json`.
- **API**: `GET /api/state` (everything the page needs), `GET /api/history` (odds over time), `GET /healthz`.
- **Web** (`web/`): Preact + Vite, built into `dist/web` and served by the same process.

Credentials stay on the server. The browser only sees team names, scores and odds.

### Storage

No database. State is rebuilt from ESPN on every poll. Two kinds of small files go to `DATA_DIR` (`/home/data` on App Service, which survives restarts):

- `history.json`: odds snapshots for the "over time" charts (capped at 6,000 points)
- `box-<period>-<week>.json`: cached box scores for completed weeks

## Run locally

```sh
cp .env.example .env   # ESPN_S2/SWID only if the league is private
npm ci
npm run build
npm run dev:server     # http://localhost:8080
npm run sim:check      # print the current odds to the console
```

For frontend work, run `npm run dev:web` alongside the server (Vite proxies `/api`).

## Deploy (Azure App Service)

1. Create a **Linux** Web App, runtime **Node 22 LTS**, plan **Basic B1 or higher** (one instance).
2. Settings → Configuration → General settings: **Always On = On**, **HTTPS Only = On**, startup command `node dist/server/index.js`.
3. Settings → Environment variables (application settings): `LEAGUE_ID=2119738`, `SEASON=2026`, `PUBLIC_URL=https://playoffs.jdkaim.com` (used for link-preview URLs instead of trusting the Host header), `SCM_DO_BUILD_DURING_DEPLOYMENT=false`. Data goes to `/home/data` automatically.
4. Monitoring → Health check: path `/healthz`. It answers 503 before the first poll and whenever ESPN hasn't answered for 30 minutes (for example an ESPN outage, or expired cookies if the league goes private), so Azure restarts a hung app and an availability alert on it will email you.
5. Download the publish profile. In GitHub: add secret `AZURE_WEBAPP_PUBLISH_PROFILE` and repository variable `AZURE_WEBAPP_NAME`. Pushes to `main` deploy automatically (Actions → re-run to deploy the current build right away).

The league is set to public on ESPN, so no ESPN login is needed. Custom team logos (which ESPN keeps behind a login even for public leagues) are saved in `web/public/logos`, with `manifest.json` mapping each team to the ESPN image it came from; if a team uploads a new logo it shows initials until the file is refreshed. `ESPN_S2`/`SWID` are optional and only needed if the league goes private again: they give full access to the account they come from, so keep them only in the App Service settings.

### Custom domain (GoDaddy)

In App Service → Custom domains → Add, choose `playoffs.jdkaim.com`. In GoDaddy DNS add:

| Type | Name | Value |
|---|---|---|
| CNAME | `playoffs` | `<app-name>.azurewebsites.net` |
| TXT | `asuid.playoffs` | the Custom Domain Verification ID shown by Azure |

Then validate, and add a free **App Service Managed Certificate** with an SNI SSL binding.

## Rules modeled

- 6-team bracket, seeds 1–2 on byes, 3v6 and 4v5 in Week 14, no reseeding, two-week final (Weeks 16–17). Ties go to the higher seed.
- 5th place game (QF losers, Week 15) and 3rd place game (SF losers, Weeks 16–17).
- Seeds 7–12 play a consolation ladder in Weeks 14–15. The two worst records afterward (regular season + ladder, lower points for breaks ties) meet in a two-week aggregate Toilet Bowl. The ladder is fixed (winners move up, losers move down): Week 15 is W(7v8) v W(9v10), L(7v8) v W(11v12), L(9v10) v L(11v12) until ESPN posts the pairings. Record and points for count Weeks 1–15.

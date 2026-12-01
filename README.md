# BRACKET NIGHT

A live broadcast-style dashboard for running and watching a weekly Melee bracket. It shows a custom SVG bracket, a TO set queue, a stream queue and alerts, matchup cards with H2H and ratings, multi-stream Twitch with chat, and a results/TNF ticker.

It runs as one Render web service. The Node backend polls start.gg once per tournament and pushes changes to every viewer over Server-Sent Events. API tokens never reach the browser.

---

## Quick start (local)

```bash
npm install
cp .env.example .env        # add STARTGG_TOKEN (demo mode works without it)
npm run dev                 # API on :3000, web on http://localhost:5173
```

Open http://localhost:5173 and click **Try the demo replay**. It replays SconeFest Fall 2026 #10 at 20× speed and loops forever. `/?t=demo&speed=60` speeds it up.

| Script | What it does |
|---|---|
| `npm run dev` | API (tsx watch) and Vite with a proxy |
| `npm test` | Vitest: rate limiter, H2H, upset factor, bracket layout, Glicko-2, LuckyStats budget manager, diff/demo |
| `npm run typecheck` | `tsc --noEmit` across server, shared, and web |
| `npm run validate:queries` | Validates every start.gg GraphQL document against the live schema (introspection) |
| `npm run record -- <start.gg url>` | Records a completed tournament as the demo fixture (`server/fixtures/demo.json`) |
| `npm run probe:luckystats -- [userId,userId]` | One real LuckyStats call from this machine, with a plain-English verdict (blocked / ok / bad key / not found) and the quota headers. On the deployed site: `/api/admin/luckystats/probe?key=<ADMIN_KEY>` tests from Render's IP |
| `npm run build && npm start` | Production build (Vite → `dist/web`, esbuild → `dist/server`) and start |

## Deploy to Render

1. Push this repo to GitHub. Never commit `.env`; it's gitignored.
2. In Render, go to **New → Blueprint** and pick the repo. `render.yaml` creates:
   - `bracket-night`: a free Node web service with health check `/health`
   - `bracket-night-cache`: a free Key Value (Redis) instance, wired in as `REDIS_URL`
3. Fill in the secrets Render prompts for:
   - `STARTGG_TOKEN`: required for live tournaments
   - `PUBLIC_HOSTNAMES`: your Render hostname, e.g. `bracket-night.onrender.com`, plus any custom domain, comma-separated. Twitch refuses to embed on a hostname that isn't listed.
   - `LUCKYSTATS_API_KEY`, `LUCKYSTATS_REGION_SLUG`: optional
   - `TWITCH_CLIENT_ID`, `TWITCH_CLIENT_SECRET`: optional, for live dots and viewer counts
   - `ADMIN_KEY`: optional; protects "Warm LuckyStats cache" and "Refresh now"
4. Deploy, then open `https://<host>/health`.

> **Render free tier sleeps after ~15 minutes idle** and takes about 30 s to wake. **Open the site 10 minutes before bracket.** That wakes the service and warms the start.gg history/Glicko cache. With Key Value attached, caches survive sleeps and redeploys.

## Architecture

```
Browser (React SPA) ── SSE /api/stream?t=<slug> ──┐   REST: /api/tournament, /api/matchup,
                                                   │         /api/player, /api/pr, /api/twitch/status,
Fastify (one Render service)                       │         /api/nfl, /api/admin/*, /health
  ├─ HubRegistry → TournamentHub per tournament ───┘   one shared poll loop, diff → patches, feed items
  │     └─ LiveSource (start.gg) | DemoSource (fixture on a virtual clock)
  ├─ StartggClient: priority token bucket (≤80 req/60 s), backoff + jitter, Zod at the edge
  ├─ StartggStats: H2H via Player.sets(opponentId) + local Glicko-2 from recent history
  ├─ LuckyStatsClient: quota-header sync, reserves, Retry-After, dedupe, 24 h/12 h caches
  ├─ Twitch Helix (optional), ESPN NFL scoreboard (optional)
  └─ Cache: in-memory LRU, write-through to Redis when REDIS_URL is set
shared/: Zod model, bracket layout, upset factor, Glicko-2, H2H, TO queue derivations (pure, unit-tested)
```

**Polling:** each poll fetches only sets with `updatedAfter = lastSeen − 30 s`. It runs every 10 s while any set is called or in progress, every 30 s when idle, and every 2 min when the event is complete. Entrants refresh about every 2 min, the stream queue every other tick, and a full resync runs every ~5 min (it also catches preview→real set ids when the bracket starts). Each set costs about 50 GraphQL objects, so pages are 15 sets to stay under the 1,000-object limit. An 8-person event costs about 1 request per poll. At most 3 live tournaments are tracked at once, and a tracker shuts down 2 min after its last viewer leaves.

**Why SSE:** data only flows server → client. SSE reconnects on its own, works through Render's proxy (20 s heartbeats, `X-Accel-Buffering: no`), and needs no extra dependency. Every reconnect gets a full snapshot, so there's no patch-gap handling to get wrong.

**Security:** helmet CSP (`script-src 'self' player.twitch.tv embed.twitch.tv`, `frame-src` limited to Twitch's player/chat/clips, `frame-ancestors 'self'`, `object-src 'none'`), HSTS in production, nosniff, a strict referrer policy, 120 req/min per IP on `/api/*`, slug validation, and an admin key for mutating admin calls. Tokens live only in env and `log.ts` redacts token-shaped strings.

## Data sources: feasibility and terms

| Source | Status | Notes |
|---|---|---|
| **start.gg** GraphQL | ✅ Primary | Official API with a bearer token. Limits are 80 req/60 s and 1,000 objects per request, handled by the token bucket, per-page object estimates, and backoff on "Rate limit exceeded". Every query is validated against the live schema (`npm run validate:queries`). |
| **LuckyStats** `/api/v1` | ✅ Working (since Dec 1) | Official API from `LUCKYSTATS_INTEGRATION.md`. The maintainer lifted the Vercel bot checkpoint for our API traffic. Our account is on the **Power** tier (1,500/hr, 15,000/day). The client follows the guide: priority queue, reserve thresholds, `Retry-After`, 503 backoff, ID fallbacks, negative caching, and the required "Data: LuckyStats.gg" attribution. If it ever breaks, the app falls back to start.gg H2H and local Glicko-2. |
| **Local Glicko-2** | ✅ Fallback | Built from each entrant's last ~160 offline start.gg sets, excluding tonight. It's labeled "computed by us" and isn't comparable to LuckyStats Elo. New players show as unrated (1500 ± 350). |
| **Twitch** embeds | ✅ | Official `player.twitch.tv/js/embed/v1.js` player plus the chat iframe. `parent` = `PUBLIC_HOSTNAMES` + current host + localhost. Browsers force muted autoplay, so unmuting takes one click. Below 400 px wide Twitch embeds aren't interactive, so phones get "open stream" buttons with an opt-in embed. |
| **Twitch Helix** | ✅ Optional | App access token (client credentials), `GET /helix/streams`, cached 30 s. |
| **ESPN NFL scoreboard** | ⚠️ Optional, unofficial | `site.api.espn.com/.../nfl/scoreboard` and `summary` (win probability) are undocumented public endpoints with no published terms. They're fetched server-side only, cached 15 s while live, and fail quietly. Set `NFL_TICKER=off` to disable. |
| **TNF on Prime Video** | ⚠️ Expect the fallback | The quick-add uses the `primevideo` Twitch channel. NFL rights often block embedding or simulcast, so expect the fallback card with a pop-out link. The score ticker still works. |
| **Liquipedia** | ⏸ Deferred | MediaWiki API: 1 req/2 s (parse: 1/30 s), custom User-Agent with contact info required, gzip, CC-BY-SA 3.0 attribution. Their terms steer data use to LPDB (key on approval). Low value for a local weekly. |
| **Slippi ranked** | ⏸ Deep links only | No documented public API (slippi.gg uses a private GraphQL backend). |
| **SSBMRank / Melee Stats lists** | ⏸ Phase 2 | Could ship as static reference JSON with attribution. |
| **Local .slp replays** | ⏸ Phase 3 | slippi-js ingestion if setups record. |

### LuckyStats open questions (answered Dec 1, from a live response)

1. Batch lookups: `stream/players` accepts multiple ids on our tier (`batchSupported: true`).
2. Id type: start.gg **user** ids work with `source=startgg`. The player-id retry stays as a fallback.
3. Matchup block shape: it differs from the published example.
   - H2H is nested in `matchup.h2h.player1Wins`.
   - Set win probability is `matchup.winProbability.blended` (best-of aware); per-game is `.game`.
   - Projected rating changes are in `matchup.estimatedGlickoAfterNextSet.ifPlayer1Wins` / `ifPlayer2Wins`.
   - `matchup.order` says which user id is player1.
   - `comparison` has Glicko rank and career sets; `matchupMeta` has streak and days since last meeting.

   A recorded response lives in `server/fixtures/luckystats/matchup-block.json` and is covered by tests.

### Message to the LuckyStats maintainer

> Hi! I run a weekly Melee local and built a small non-commercial dashboard for our bracket nights. It shows the bracket, streams, and stats on a TV at the venue, credits "Data: LuckyStats.gg" with links to your profiles, and follows your integration guide (server-side key, caching, quota headers, no bulk pulls). One snag: every API request from our server, including authenticated `/api/v1/stream/players` calls with a Bearer key, gets a Vercel Security Checkpoint challenge (`x-vercel-mitigated: challenge`). Could authenticated `/api/v1` traffic be exempted from the bot challenge, or is there a different host we should use? Thanks for building LuckyStats!

## UI guide

- **Presets:** **TO Mode** (bracket, set queue, alerts, stream queue, who's waiting, first stream), **Watch Party** (bracket stream and chat, second stream or TNF, live sets, compact bracket, NFL), **Stream Match** (the stream plus a live stats panel for whatever set start.gg has on that stream: H2H with history, LuckyStats rating and projected change for a win or loss, set and per-game win probability, OPK+/DEF+/NEU+/OVR+, streak, and each player's path tonight. It follows the stream automatically, showing "up next on stream" from the stream queue between sets. The panel's dropdown pins it to one stream if you have several), **Theater** (one big stream with an on-stream matchup overlay), **Projector** (big bracket and up-next for a venue TV, locked layout, 1.55× type). Drag panels by their title bar and resize from the corner. Layouts save per preset in localStorage. **⋯ → Reset this layout** restores a preset's default.
- **Add / remove panels:** every panel has a ✕ in its title bar. **+ Panel** in the header adds any panel back: bracket, set queue, alerts, stream queue, who's waiting, live sets, TNF, a Twitch stream or its chat, or a **Sports scores** board (NFL, college football, NBA, WNBA, men's college hoops, NHL, MLB, MLS, Premier League, Champions League; switch league from the panel's dropdown). Live games from any scores panel also scroll in the bottom ticker. Scores come from ESPN's unofficial public scoreboard, cached 30 s while live.
- **Share** copies a URL with the tournament, preset, streams, and layout. Friends who open it see your setup.
- **Bracket:** pick a phase or pool, hover a player to light up their path, and click any set for the Matchup Card. Cyan pulse = in progress, amber dashed = called, magenta tag = on stream, magenta glow + `UPSET ×n` = upset factor, dimmed = final.
- **Matchup Card:** every number carries a chip: **LIVE**, **CACHED** (start.gg or LuckyStats, with time), or **COMPUTED** (by us).
- **Audio:** 🔇/🔊 per stream, a volume slider, and **Solo** (audio focus) to mute every other stream.
- **Character icons** come from start.gg. To swap in your own pack, drop images in `web/public/icons/` with a `manifest.json` (see the README there).

## Known limitations (Phase 1)

- The TO panel is read-only. Calling sets and reporting scores is Phase 3 (OAuth).
- Projected end time is a range from the median set length, observed parallelism, and the remaining critical path. It's noisy at 8–20 entrants.
- "Called" and "in progress" timers depend on the TO marking sets in start.gg. Many locals don't, so in-progress sets may only appear once reported.
- Round-robin pools render as columns by round, with no pool table yet.
- The demo fixture is an 8-person bracket. Run `npm run record -- <bigger tournament>` to stress-test layout. Unit tests already cover synthetic 4–64-entrant brackets.

## Thursday checklist

**Afternoon (setup)**
- [ ] Render deploy is green and `https://<host>/health` shows `"startgg":"ok"` and `"redis":"ok"`.
- [ ] `PUBLIC_HOSTNAMES` contains the exact hostname you'll use, and a stream embeds on it (not just on localhost).
- [ ] Run the demo (`/?t=demo&speed=60`) on the venue laptop and TV. Click a set, hover a player, check Projector mode is readable from the back of the room.
- [ ] LuckyStats: `LUCKYSTATS_API_KEY` is set on Render. **⋯ → Sources & quotas** shows the tier. If it says `blocked`, expect local Glicko and start.gg H2H (that's fine).
- [ ] If LuckyStats works: set the region slug, check PR badges load, click **Warm LuckyStats cache** once registration closes, check a test pair's Matchup Card shows LuckyStats data with the attribution link, and confirm the app still works with the key removed.
- [ ] Optional: set `TWITCH_CLIENT_ID`/`SECRET` and check the live dot and viewer count.

**10 minutes before bracket**
- [ ] Open the site (this wakes Render) and paste tonight's start.gg link. Confirm the event name, entrant count, and phase/pool list.
- [ ] Wait about a minute, then open any Matchup Card. The local Glicko note should be gone and ratings should show.
- [ ] Add the bracket stream with chat and click "enable audio". Add TNF or confirm its fallback card shows a pop-out link.
- [ ] Laptop: **TO Mode**. Venue TV: **Projector**. Friends: **Watch Party**, then **Share** the link in the group chat.
- [ ] Set the stale threshold in Alerts (default 20 min).

**First sets**
- [ ] Report or mark one set in start.gg and confirm it lands in the dashboard within about 15 s.
- [ ] Stream queue matches start.gg.
- [ ] If anything looks stuck: **⋯ → Sources & quotas → Refresh bracket now**.

## Phase 2+ (not started)

Monte Carlo odds (to win, top 8, projected placements), SPR and Upset leaderboards (`seedingPerformance()` already exists in `shared/upset.ts`), Twitch chat hype meter (anonymous `justinfan` IRC), weekly series history (LuckyStats `events/search` or start.gg), AI recap (Anthropic API, structured data only). Phase 3: start.gg OAuth TO actions, Slippi `.slp` stats.

# LuckyStats API Integration — Bracket Night

This file replaces the "DATA SOURCE 2: LuckyStats — investigate" section of the main Bracket Night spec. LuckyStats has an official, documented API, so **do not scrape luckystats.gg pages**. Use only the `/api/v1/*` endpoints described here.

Treat the endpoint and field descriptions below as the contract. Response shapes come from LuckyStats' published examples, so validate them with Zod and log (don't crash) when a live response doesn't match.

---

## 1. Ground rules (from LuckyStats' terms)

- **Attribution is required.** Show "Data: LuckyStats.gg" (linked) on every panel, card, or overlay that displays LuckyStats data. Link player names and events to the `url` fields LuckyStats returns.
- **Cache on our side.** Never request the same player or event repeatedly. See section 4.
- **No bulk dumps.** Paginated directory dumps aren't supported. Only look up the specific players and events tonight's bracket needs.
- **The key stays server-side.** Read it from the `LUCKYSTATS_API_KEY` env var. It must never appear in frontend code, logs, error messages, or the repo. Add it to `.env.example` as a placeholder and to `render.yaml` as a secret (`sync: false`).

---

## 2. Auth and rate limits

Every request sends:

```
Authorization: Bearer ${LUCKYSTATS_API_KEY}
```

Base URL: `https://luckystats.gg/api/v1`

Quotas are per LuckyStats account across all keys:

| Tier       | Burst    | Hourly | Daily  | Batch lookup (`players/resolve?ids=`) |
|------------|----------|--------|--------|----------------------------------------|
| Free       | 10/min   | 60/hr  | 300/day | 1 ID (no batch)                       |
| Premium    | 30/min   | 600/hr | 5,000/day | up to 25 IDs                        |
| Power User | 60/min   | 1,500/hr | 15,000/day | up to 25 IDs                     |

Free-tier keys **also** share a per-IP cap of 120/hr and 600/day.

> **Render warning:** Render services can share outbound IPs with other Render apps. If another app on the same IP uses LuckyStats, we could hit the per-IP cap without having made those calls ourselves. Handle unexpected 429s gracefully and surface them in the admin status panel.

Every response includes these headers. Read them on **every** call and feed them into the budget manager:

- `X-RateLimit-Tier`
- `X-RateLimit-Limit-Hour`, `X-RateLimit-Remaining-Hour`
- `X-RateLimit-Limit-Day`, `X-RateLimit-Remaining-Day`

A 429 includes `Retry-After` (seconds). Honor it exactly and pause the whole LuckyStats queue until then.

**Assume the free tier unless `X-RateLimit-Tier` says otherwise.** Design everything to work within 60/hr and 300/day, and unlock bigger batches automatically if the tier header reports Premium or Power User.

---

## 3. Endpoints we use

### 3.1 `GET /stream/players` — primary endpoint for the matchup card

Built for broadcast overlays. This is the most valuable endpoint for us.

| Param | Notes |
|-------|-------|
| `ids` | **Required.** 1–10 comma-separated player IDs (start.gg, Parry.gg, or LuckyStats). |
| `source` | `startgg`, `parrygg`, or `luckystats`. Always send `source=startgg` with start.gg IDs. Required if an ID returns 409. |
| `include_online` | `true` to include online sets in the 2-player matchup history. Default off for our LAN weekly. Make it a setting. |

Passing exactly **2 distinct players** also returns a `matchup` block with head-to-head history, win probabilities, and projected rating deltas.

Key response fields:

```ts
type StreamPlayersResponse = {
  players: Array<{
    id: string;               // LuckyStats player ID
    gamerTag: string;
    startggUserId: string | null;
    parryggUserId: string | null;
    elo: number;
    advancedStats: {
      opkPlus: number;        // punish, 100 = global average
      defPlus: number;        // survival
      neutralPlus: number;
      overallPlus: number;
      games: number;          // sample size; show it
    } | null;
    country: string | null;
    primaryRegion: string | null;
    regionRank: number | null;
    luckyRank: { rank: number; points: number } | null;
    characterId: number | null;
    characterName: string | null;
    tournamentCount: number;
  }>;
  matchup?: {
    ok: boolean;
    player1Wins: number;
    player2Wins: number;
    // Docs say win probabilities and projected rating deltas are also
    // included. Their exact field names aren't in the published example:
    // log the full matchup object on first use and type it from what comes back.
  };
};
```

**Open questions to resolve on first run** (log findings in the README):

1. Does `stream/players` accept 10 IDs on the **free** tier, or is it subject to the 1-ID batch limit? If 10 work, use it for prefetching (section 5). If not, fall back to one ID per call.
2. Does it expect a start.gg **user** ID or **player** ID? start.gg entrants expose both (`participants.player.id` and `participants.user.id`). Try user ID first, since the response returns `startggUserId`. Handle 404 and 409 by retrying with the other ID type.

### 3.2 `GET /players/resolve` — full profile for the player card

| Param | Notes |
|-------|-------|
| `id` + `source` | Any player ID with a disambiguator. |
| `startgg_user_id` / `startgg_player_id` | Prefer these explicit params when we know which start.gg ID we have. |
| `ids` + `id_type` | **Premium/Power only:** up to 25 IDs. `id_type`: `startgg_user_id` (default), `startgg_player_id`, `parrygg_user_id`, or `id`. |

Use this only when someone opens a player's full profile, since it's one call per player on free tier. Fields worth showing:

- `elo`, `eloRd` (uncertainty: show as ± or a confidence bar), `eloRank`
- `luckyRank.rank`, `luckyRank.points`, `playerClass.name` (e.g. "World Class")
- `mainCharacter` + `mainCharacterPercentage`, `secondaryCharacter` + percentage
- `characterRatings[]`: per-character Elo, RD, rated sets, wins
- `advancedStats`: OPK+, DEF+, NEU+, OVR+, `games`
- `primaryRegion`, `regionRank`, `regions[]`
- `tournamentCount`, `totalSets`
- `socials`: twitter, twitch, youtube, discord. **If `socials.twitch` is set, show a one-click "Add stream" button** that drops that channel into the multi-stream grid.
- `aliases[]`, `bio`, `profileImageUrl`, `url`

The endpoint respects players' visibility settings, so expect missing fields and private profiles. Render "Profile private on LuckyStats" rather than an error.

### 3.3 `GET /players/search`

`q` (2–100 chars), `limit` (1–20, default 10). Use only as a fallback when an entrant can't be resolved by start.gg ID (e.g. a new player or a renamed account). Present results to the TO to confirm a manual match, then store that mapping permanently.

### 3.4 `GET /events/resolve`

Resolves an event by LuckyStats ID or by start.gg / Parry.gg / Liquipedia identifiers. Tournament-level IDs resolve to the main Melee Singles event, with siblings in `otherEvents`.

Useful params: `startgg_slug` (slug or full URL), `startgg_event_id`, `startgg_tournament_id`, `standings_limit` (1–32, default 16).

Uses:

- **Past weeks (series history):** resolve previous weeks of our weekly to get standings with each player's `elo`, `eloDelta`, and `performance.tpr` (tournament performance rating), plus `rankingTier` and `stats.upsetCount`.
- **Tonight's event:** try once at load. LuckyStats probably won't have a live event until after it finishes, so a 404 is expected and should be cached for the night (don't retry every poll).
- **Post-event recap:** offer a "Pull LuckyStats results" button the next day to show Elo changes from the night.

### 3.5 `GET /events/search`

`q`, `limit`. Use to find past instances of the weekly series by name for the history view.

### 3.6 `GET /regions/resolve` and `/regions/search`

`slug` (e.g. `nem`), `id`, `crew_id`, `season_id` (defaults to the current featured season), `limit` (1–50).

Returns the region's seasons and its PR standings: the published PR if one exists, otherwise provisional standings (`rankings.source` tells which). Each row has `rank`, `rating`, `wins`, `losses`, `attendance`, `mainCharacter`, `elo`, and `externalIds.startggUserId`.

Uses:

- **One call per night.** Make the region slug a setting (`LUCKYSTATS_REGION_SLUG`), fetch once at load, and cache all night.
- Match rows to tonight's entrants by `startggUserId` and show **PR badges** (e.g. "#3 PR") on bracket nodes and player cards. Label provisional standings as "Provisional."
- A "PR players remaining" counter in the ticker.

### 3.7 Fantasy Draft endpoints (optional, Phase 2)

- `GET /fantasy/contests` (optional `status`: open, locked, settled)
- `GET /fantasy/contests/resolve` (`id` or `source_event_id`, `include_pool`)
- `GET /fantasy/leaderboard` (`contest_id`, `league_id`, `limit`)

Contests most likely exist only for big events, not our weekly. At load, check once whether a contest exists for tonight's start.gg event ID. If it does, show its leaderboard in a panel. If not, our own pick'em feature handles it. Picks stay hidden until the contest locks, so don't try to display them early.

---

## 4. Caching

Use a persistent cache, not just memory, because Render restarts would otherwise burn quota on re-fetches.

- Preferred: Render Key Value (Redis-compatible) if configured via `REDIS_URL`.
- Fallback: JSON file cache on a Render persistent disk, then in-memory.

TTLs:

| Data | TTL | Why |
|------|-----|-----|
| Player profile (`players/resolve`) | 24 h | Ratings change after events, not during ours. |
| Player block from `stream/players` | 24 h | Same. |
| Matchup block for a pair | 12 h, keyed by sorted ID pair | H2H won't change mid-night except for tonight's sets, which we compute ourselves from start.gg. |
| Region PR | 12 h | |
| ID mapping (start.gg ID → LuckyStats ID) | Permanent | Store confirmed and manual mappings forever. |
| Negative results (404 / private) | Rest of the night | Don't re-ask. |
| Tonight's event lookup 404 | Rest of the night | |

**Combine H2H correctly:** LuckyStats' head-to-head reflects history up to its last ingest. Add tonight's completed sets from start.gg on top, and label it e.g. "H2H 7–4 (incl. 1–0 tonight)". Never double-count if LuckyStats already ingested a set.

---

## 5. Budget manager (critical on free tier)

Build one `LuckyStatsClient` class that every call goes through. It owns:

1. **A token bucket** matching the tier's burst limit (10/min on free).
2. **Hourly and daily counters**, synced from response headers.
3. **A priority queue**, highest first:
   1. Matchup for a set that is **on stream** or just went **in progress**
   2. Anything a user **clicked**
   3. Matchups for sets that are **called / up next**
   4. Background prefetch
4. **Reserve thresholds:** when `Remaining-Hour` drops below 15, stop background prefetch. Below 5, serve only on-stream sets. At 0, serve cache only and show "LuckyStats quota reached, showing cached data" in the admin panel.
5. **429 handling:** pause the queue for `Retry-After`, then resume. 503: exponential backoff with jitter, max 3 retries.
6. **Deduplication:** concurrent requests for the same key share one in-flight promise.

### Prefetch plan for Thursday

Registrations are known before bracket starts, so warm the cache in the afternoon:

- **Pre-warm (Thursday afternoon):** an admin button "Warm LuckyStats cache" that fetches player blocks for all registered entrants.
  - If `stream/players` accepts 10 IDs on free tier: about 1 call per 10 entrants (e.g. 64 entrants ≈ 7 calls).
  - If not: 1 call per entrant, spread out under the hourly cap, with a progress bar and ETA.
  - Plus 1 region call.
- **During bracket:** spend the remaining hourly budget on matchup blocks, by priority. On free tier, a 64-player double-elimination bracket has well over 60 sets, so **not every set gets a LuckyStats matchup**, and that's fine. On-stream and clicked sets come first. Every other set falls back to our own Glicko-2 / start.gg H2H, labeled as such.
- Show a small **quota gauge** in TO Mode (hour and day remaining).

---

## 6. ID mapping

start.gg is the source of truth for tonight. For each entrant, collect both `participants[].user.id` and `participants[].player.id` from start.gg.

Resolution order:
1. Permanent mapping table (cache).
2. `stream/players` / `players/resolve` with `source=startgg` and the user ID.
3. Retry with the player ID on 404.
4. On 409, retry with `source` set as the error's `allowed_sources` indicates.
5. If still unresolved: mark "Not on LuckyStats," and offer the TO a manual match via `players/search`.

Store the LuckyStats `id` and `url` once resolved.

---

## 7. Where the data appears in the UI

- **Bracket nodes:** small Elo number, PR badge if ranked in the region. Win probability bar between the two players when a matchup block is cached.
- **Matchup card:**
  - Side-by-side Elo (with RD), Lucky Rank, player class, main/secondary character with percentages.
  - Radar or bar chart of OPK+ / DEF+ / NEU+ / OVR+ against a 100 baseline. Show the `games` sample size, and grey the chart out if games < 20.
  - H2H (LuckyStats history + tonight), win probability, projected rating change for each outcome.
  - "Data: LuckyStats.gg" credit with links.
- **Player card:** full profile from section 3.2, per-character ratings table, region and PR rank, socials with the "Add stream" button.
- **Ticker:** "Upset: [lower seed] beats [higher seed] (+N projected Elo)" when a cached matchup block exists. "PR players remaining: X."
- **Projector mode:** Elo and PR badges only. Keep it readable from across a room.
- **Simulation (Phase 2):** seed the Monte Carlo bracket sim with LuckyStats Elo/RD where available, our own Glicko-2 otherwise.

Every number shows its source on hover: **LuckyStats**, **start.gg**, or **computed by us**.

---

## 8. Error handling

| Status | Behavior |
|--------|----------|
| 400 | Bug in our request. Log params (never the key) and alert in admin panel. |
| 401 | Key missing, invalid, or revoked. Disable LuckyStats features, show "LuckyStats key invalid" in admin, keep the rest of the app working. |
| 403 | Premium-only feature (e.g. batch) or suspended access. If batch: fall back to single lookups automatically and remember that for the session. |
| 404 | No public match. Cache as negative. |
| 409 | Ambiguous ID. Retry with `source` from `allowed_sources`. |
| 429 | Honor `Retry-After`, pause the queue. |
| 503 | Backoff and retry, max 3 times, then serve cache. |

A LuckyStats outage must never break the bracket, streams, or start.gg features. Each panel has its own error boundary.

---

## 9. Testing and demo mode

- **Record fixtures:** a script that makes a small number of real calls (one player, one pair, one region, one past event) and saves the responses to `fixtures/luckystats/`. Unit tests and demo mode use these fixtures, so **demo mode never spends real quota**.
- **Unit tests:** budget manager (priority ordering, reserve thresholds, 429 pause), ID resolution fallbacks, cache TTLs, H2H merge without double-counting.
- **Zod schemas** for every response, built from the shapes above and refined from the recorded fixtures.
- **Thursday checklist** (add to README):
  - [ ] `LUCKYSTATS_API_KEY` set on Render
  - [ ] Tier detected and shown in admin panel
  - [ ] Region slug set and PR loaded
  - [ ] Cache warmed for registered entrants
  - [ ] Matchup card shows LuckyStats data on a test pair
  - [ ] Attribution visible on every LuckyStats panel
  - [ ] Turning off the key leaves the app fully working on fallback stats

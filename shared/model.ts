// Normalized domain model shared by server and web. These are OUR shapes
// (validated on the way out of normalize.ts), not raw start.gg shapes.
import { z } from 'zod';

export const SetState = z.enum(['NOT_STARTED', 'CALLED', 'IN_PROGRESS', 'COMPLETED']);
export type SetState = z.infer<typeof SetState>;

export const Provenance = z.object({
  kind: z.enum(['live', 'cached', 'computed']),
  source: z.enum(['startgg', 'luckystats', 'bracket-night']),
  asOf: z.number(), // ms epoch
});
export type Provenance = z.infer<typeof Provenance>;

export const SlotView = z.object({
  entrantId: z.string().nullable(),
  prereqType: z.string().nullable(), // 'seed' | 'set' | 'bye' | ...
  prereqId: z.string().nullable(),
  prereqPlacement: z.number().nullable(), // 1 = winner of prereq, 2 = loser
  score: z.number().nullable(), // -1 = DQ
});
export type SlotView = z.infer<typeof SlotView>;

export const GameView = z.object({
  order: z.number(),
  winnerId: z.string().nullable(),
  stage: z.string().nullable(),
  selections: z.array(z.object({ entrantId: z.string(), characterId: z.number() })),
});
export type GameView = z.infer<typeof GameView>;

export const UpsetInfo = z.object({ factor: z.number(), winnerSeed: z.number(), loserSeed: z.number() });
export type UpsetInfo = z.infer<typeof UpsetInfo>;

export const SetView = z.object({
  id: z.string(),
  groupId: z.string().nullable(),
  round: z.number(),
  fullRoundText: z.string(),
  identifier: z.string(),
  state: SetState,
  queued: z.boolean(), // in a stream queue
  slots: z.array(SlotView),
  winnerId: z.string().nullable(),
  totalGames: z.number().nullable(),
  startedAt: z.number().nullable(), // ms
  completedAt: z.number().nullable(), // ms
  updatedAt: z.number().nullable(), // ms
  streamName: z.string().nullable(),
  station: z.number().nullable(),
  games: z.array(GameView),
  isDQ: z.boolean(),
  upset: UpsetInfo.nullable(),
});
export type SetView = z.infer<typeof SetView>;

export const PlayerInfo = z.object({
  playerId: z.string().nullable(),
  userId: z.string().nullable(),
  userSlug: z.string().nullable(),
  gamerTag: z.string(),
  prefix: z.string().nullable(),
  location: z.string().nullable(),
  image: z.string().nullable(),
  twitch: z.string().nullable(),
  twitter: z.string().nullable(),
});
export type PlayerInfo = z.infer<typeof PlayerInfo>;

export const EntrantView = z.object({
  id: z.string(),
  name: z.string(),
  seed: z.number().nullable(),
  placement: z.number().nullable(),
  dq: z.boolean(),
  player: PlayerInfo,
  mains: z.array(z.number()), // character ids, most-played first (from tonight's games)
});
export type EntrantView = z.infer<typeof EntrantView>;

export const PhaseGroupView = z.object({
  id: z.string(),
  ident: z.string(),
  bracketType: z.string().nullable(),
  phaseId: z.string(),
  phaseName: z.string(),
});
export type PhaseGroupView = z.infer<typeof PhaseGroupView>;

export const EventView = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string().nullable(),
  state: z.string().nullable(),
  numEntrants: z.number().nullable(),
  groups: z.array(PhaseGroupView),
});
export type EventView = z.infer<typeof EventView>;

export const StreamInfo = z.object({ name: z.string(), source: z.string().nullable() });
export const StreamQueueEntry = z.object({ stream: z.string(), setIds: z.array(z.string()) });
export type StreamQueueEntry = z.infer<typeof StreamQueueEntry>;

export const CharacterInfo = z.object({ id: z.number(), name: z.string(), image: z.string().nullable() });
export type CharacterInfo = z.infer<typeof CharacterInfo>;

export const TournamentMeta = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  startAt: z.number().nullable(),
  location: z.string().nullable(),
  image: z.string().nullable(),
  streams: z.array(StreamInfo),
  events: z.array(z.object({ id: z.string(), name: z.string(), numEntrants: z.number().nullable() })),
});
export type TournamentMeta = z.infer<typeof TournamentMeta>;

export const FeedItem = z.object({
  id: z.string(),
  ts: z.number(),
  kind: z.enum(['set.called', 'set.started', 'set.completed', 'upset', 'stream.assigned', 'dq']),
  setId: z.string(),
  text: z.string(),
});
export type FeedItem = z.infer<typeof FeedItem>;

export const Snapshot = z.object({
  key: z.string(), // hub key: slug#eventId
  source: z.enum(['live', 'demo']),
  tournament: TournamentMeta,
  event: EventView,
  entrants: z.record(z.string(), EntrantView),
  sets: z.record(z.string(), SetView),
  streamQueue: z.array(StreamQueueEntry),
  feed: z.array(FeedItem),
  fetchedAt: z.number(),
  now: z.number(), // server's notion of "now" (virtual clock in demo mode)
  clockRate: z.number(), // 1 live; demo speed multiplier otherwise
});
export type Snapshot = z.infer<typeof Snapshot>;

export interface Patch {
  seq: number;
  sets?: SetView[];
  removedSetIds?: string[];
  entrants?: EntrantView[];
  streamQueue?: StreamQueueEntry[];
  feed?: FeedItem[];
  eventState?: string | null;
  now: number;
}

export interface SourceStatus {
  name: string;
  state: 'ok' | 'degraded' | 'down' | 'disabled';
  detail?: string;
  at: number;
}

// ---- Matchup card ----
export interface RatingView {
  rating: number;
  rd: number | null;
  provenance: Provenance;
  label: string; // "LuckyStats Elo" | "Local Glicko-2"
}

export interface LuckyPlayerView {
  id: string;
  url: string | null;
  elo: number | null;
  eloRd: number | null;
  luckyRank: { rank: number; points: number } | null;
  playerClass: string | null;
  primaryRegion: string | null;
  regionRank: number | null;
  characterName: string | null;
  advanced: { opkPlus: number; defPlus: number; neutralPlus: number; overallPlus: number; games: number } | null;
  twitch: string | null;
}

export interface LuckyMatchupView {
  winProbA: number | null; // set win probability
  gameWinProbA: number | null;
  bestOf: number | null;
  ifAWins: { a: number | null; b: number | null } | null; // projected rating change
  ifBWins: { a: number | null; b: number | null } | null;
  glickoRank: { a: number | null; b: number | null };
  careerSets: { a: number | null; b: number | null };
  streak: { leader: 'a' | 'b'; length: number } | null;
  daysSinceLast: number | null;
  totalSets: number | null;
  recent: { date: number | null; winner: 'a' | 'b'; score: string | null; event: string | null; round: string | null; online: boolean }[];
}

export interface H2HView {
  aWins: number;
  bWins: number;
  tonightA: number;
  tonightB: number;
  lastMeeting: { date: number | null; event: string | null; score: string | null; winner: 'a' | 'b' } | null;
  provenance: Provenance;
  basis: 'luckystats' | 'startgg';
}

export interface MatchupView {
  setId: string;
  a: EntrantView | null;
  b: EntrantView | null;
  h2h: H2HView | null;
  ratingA: RatingView | null;
  ratingB: RatingView | null;
  winProbA: { value: number; provenance: Provenance; label: string } | null;
  lucky: { a: LuckyPlayerView | null; b: LuckyPlayerView | null; match: LuckyMatchupView | null } | null;
  pathA: string[]; // set ids played tonight, chronological
  pathB: string[];
  notes: string[];
}

export const TOURNAMENT_SLUG_RE = /^tournament\/[a-z0-9][a-z0-9-]{0,120}$/;

/** Accepts a full start.gg URL, "tournament/foo", or just "foo". Returns "tournament/foo" or null. */
export function parseTournamentSlug(input: string): string | null {
  const s = input.trim().toLowerCase();
  const m = s.match(/tournament\/([a-z0-9][a-z0-9-]*)/);
  const slug = m ? `tournament/${m[1]}` : /^[a-z0-9][a-z0-9-]*$/.test(s) ? `tournament/${s}` : null;
  return slug && TOURNAMENT_SLUG_RE.test(slug) ? slug : null;
}

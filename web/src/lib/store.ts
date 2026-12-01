// Client state: the live tournament snapshot (fed by SSE patches) plus UI state.
import { create } from 'zustand';
import type { CharacterInfo, EntrantView, FeedItem, Patch, SetView, Snapshot, SourceStatus } from '../../../shared/model';
import { load, save } from './storage';
import type { PresetId, StreamSpec } from './layout';

export type Conn = 'idle' | 'connecting' | 'live' | 'reconnecting' | 'error';

export interface Settings {
  staleMin: number;
  crt: boolean;
  showElo: boolean;
}

export interface AppConfig {
  parents: string[];
  twitchHelix: boolean;
  luckystats: { enabled: boolean; state: string };
  demoDefault: boolean;
  hasStartgg: boolean;
  nfl: boolean;
  adminKeyRequired: boolean;
}

interface State {
  config: AppConfig | null;
  characters: Record<number, CharacterInfo>;
  iconOverrides: Record<string, string>;
  slug: string; // what the user asked for ("demo" or tournament/xyz)
  snap: Snapshot | null;
  clock: { serverNow: number; at: number; rate: number };
  conn: Conn;
  error: string | null;
  status: SourceStatus | null;
  groupId: string | null;
  hoverEntrant: string | null;
  matchupSet: string | null;
  preset: PresetId;
  streams: StreamSpec[];
  focus: string | null; // audio-focused channel
  settings: Settings;
  prByEntrant: Record<string, number>;

  setConfig(c: AppConfig): void;
  setCharacters(list: CharacterInfo[], overrides: Record<string, string>): void;
  setSlug(s: string): void;
  setConn(c: Conn, error?: string | null): void;
  applySnapshot(s: Snapshot): void;
  applyPatch(p: Patch): void;
  tick(now: number): void;
  setStatus(s: SourceStatus): void;
  setGroup(id: string | null): void;
  hover(id: string | null): void;
  openMatchup(id: string | null): void;
  setPreset(p: PresetId): void;
  addStream(channel: string, chat?: boolean): void;
  removeStream(channel: string): void;
  updateStream(channel: string, patch: Partial<StreamSpec>): void;
  setStreams(s: StreamSpec[]): void;
  soloAudio(channel: string | null): void;
  updateSettings(p: Partial<Settings>): void;
  setPR(m: Record<string, number>): void;
}

// Stable fallbacks: zustand selectors must not return fresh objects each call (infinite re-render).
export const EMPTY_FEED: FeedItem[] = [];
export const EMPTY_ENTRANTS: Record<string, EntrantView> = {};

const persistStreams =(s: StreamSpec[]) => save('bn:streams', s);

export const useStore = create<State>((set, get) => ({
  config: null,
  characters: {},
  iconOverrides: {},
  slug: load<string>('bn:slug', ''),
  snap: null,
  clock: { serverNow: Date.now(), at: Date.now(), rate: 1 },
  conn: 'idle',
  error: null,
  status: null,
  groupId: null,
  hoverEntrant: null,
  matchupSet: null,
  preset: load<PresetId>('bn:preset', 'to'),
  streams: load<StreamSpec[]>('bn:streams', []),
  focus: null,
  settings: { staleMin: 20, crt: false, showElo: true, ...load<Partial<Settings>>('bn:settings', {}) },
  prByEntrant: {},

  setConfig: (config) => set({ config }),
  setCharacters: (list, overrides) => set({ characters: Object.fromEntries(list.map((c) => [c.id, c])), iconOverrides: overrides }),
  setSlug: (slug) => {
    save('bn:slug', slug);
    set({ slug, snap: null, groupId: null, matchupSet: null, error: null, prByEntrant: {} });
  },
  setConn: (conn, error = null) => set({ conn, error }),
  applySnapshot: (snap) => {
    const st = get();
    const groupId = st.groupId && snap.event.groups.some((g) => g.id === st.groupId) ? st.groupId : pickGroup(snap);
    set({ snap, groupId, clock: { serverNow: snap.now, at: Date.now(), rate: snap.clockRate } });
  },
  applyPatch: (p) => {
    const snap = get().snap;
    if (!snap) return;
    const sets: Record<string, SetView> = { ...snap.sets };
    for (const s of p.sets ?? []) sets[s.id] = s;
    for (const id of p.removedSetIds ?? []) delete sets[id];
    let entrants = snap.entrants;
    if (p.entrants?.length) {
      entrants = { ...snap.entrants };
      for (const e of p.entrants) entrants[e.id] = e as EntrantView;
    }
    const feed: FeedItem[] = p.feed?.length ? [...snap.feed, ...p.feed].slice(-80) : snap.feed;
    set({
      snap: { ...snap, sets, entrants, feed, streamQueue: p.streamQueue ?? snap.streamQueue, now: p.now },
      clock: { serverNow: p.now, at: Date.now(), rate: snap.clockRate },
    });
  },
  tick: (now) => {
    const snap = get().snap;
    if (snap) set({ clock: { serverNow: now, at: Date.now(), rate: snap.clockRate } });
  },
  setStatus: (status) => set({ status }),
  setGroup: (groupId) => set({ groupId }),
  hover: (hoverEntrant) => set({ hoverEntrant }),
  openMatchup: (matchupSet) => set({ matchupSet }),
  setPreset: (preset) => {
    save('bn:preset', preset);
    set({ preset });
  },
  addStream: (channel, chat = false) => {
    const ch = normalizeChannel(channel);
    if (!ch || get().streams.some((s) => s.channel === ch)) return;
    const streams = [...get().streams, { channel: ch, chat, volume: 0.5, muted: true }].slice(0, 8);
    persistStreams(streams);
    set({ streams });
  },
  removeStream: (channel) => {
    const streams = get().streams.filter((s) => s.channel !== channel);
    persistStreams(streams);
    set({ streams, focus: get().focus === channel ? null : get().focus });
  },
  updateStream: (channel, patch) => {
    const streams = get().streams.map((s) => (s.channel === channel ? { ...s, ...patch } : s));
    persistStreams(streams);
    set({ streams });
  },
  setStreams: (streams) => {
    persistStreams(streams);
    set({ streams });
  },
  soloAudio: (channel) => {
    const streams = get().streams.map((s) => ({ ...s, muted: channel ? s.channel !== channel : s.muted }));
    persistStreams(streams);
    set({ streams, focus: channel });
  },
  updateSettings: (p) => {
    const settings = { ...get().settings, ...p };
    save('bn:settings', settings);
    set({ settings });
  },
  setPR: (prByEntrant) => set({ prByEntrant }),
}));

/** Accepts "name", "twitch.tv/name", or a full URL. */
export function normalizeChannel(input: string): string | null {
  const s = input.trim().toLowerCase();
  const m = s.match(/twitch\.tv\/(?:popout\/)?([a-z0-9_]{2,25})/);
  const ch = m ? m[1] : s.replace(/^@/, '');
  return /^[a-z0-9_]{2,25}$/.test(ch) ? ch : null;
}

/** Default group: the one with live action, else the latest phase that has sets. */
export function pickGroup(snap: Snapshot): string | null {
  const groups = snap.event.groups;
  if (!groups.length) return null;
  const sets = Object.values(snap.sets);
  const score = (gid: string) => {
    const mine = sets.filter((s) => s.groupId === gid);
    const live = mine.filter((s) => s.state === 'IN_PROGRESS' || s.state === 'CALLED').length;
    return live * 1000 + mine.length;
  };
  return groups.slice().sort((a, b) => score(b.id) - score(a.id))[0].id;
}

/** Server-clock "now" (virtual in demo mode). */
export function serverNow(clock: State['clock']): number {
  return clock.serverNow + (Date.now() - clock.at) * clock.rate;
}

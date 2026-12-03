// Panel layout presets, persistence, and URL-shareable layouts.
import type { LayoutItem } from 'react-grid-layout';
import { b64urlDecode, b64urlEncode, load, save } from './storage';

export type PresetId = 'to' | 'watch' | 'stream' | 'rotate' | 'theater' | 'projector';

export const PRESETS: { id: PresetId; label: string; hint: string }[] = [
  { id: 'to', label: 'TO Mode', hint: 'Bracket, set queue, stream queue, alerts' },
  { id: 'watch', label: 'Watch Party', hint: 'Bracket stream + chat + TNF + live sets' },
  { id: 'stream', label: 'Stream Match', hint: 'Stream + live H2H and stats for the on-stream set' },
  { id: 'rotate', label: 'Stream + Rotator', hint: 'Stream, chat, and one panel cycling bracket / match stats / scores' },
  { id: 'theater', label: 'Theater', hint: 'One big stream with stats overlay' },
  { id: 'projector', label: 'Projector', hint: 'Big bracket and up-next for the venue TV' },
];

export interface StreamSpec {
  channel: string; // lowercase twitch login
  chat: boolean;
  volume: number; // 0..1
  muted: boolean;
}

export const COLS = 12;
export const ROW_H = 32;

type Item = { i: string; x: number; y: number; w: number; h: number; minW?: number; minH?: number };
export type GridItem = Item;

// ---- Panel catalog (the "+ Panel" menu) ----
export const SCORE_LEAGUES: { id: string; label: string }[] = [
  { id: 'nfl', label: 'NFL' },
  { id: 'ncaaf', label: 'College Football' },
  { id: 'nba', label: 'NBA' },
  { id: 'wnba', label: 'WNBA' },
  { id: 'ncaam', label: "Men's College Hoops" },
  { id: 'nhl', label: 'NHL' },
  { id: 'mlb', label: 'MLB' },
  { id: 'mls', label: 'MLS' },
  { id: 'epl', label: 'Premier League' },
  { id: 'ucl', label: 'Champions League' },
];

export const PANEL_CATALOG: { id: string; label: string; hint: string; w: number; h: number; minW: number; minH: number }[] = [
  { id: 'rotator', label: 'Rotator', hint: "Cycles bracket, match stats, tonight's games, weather, traffic, transit", w: 4, h: 16, minW: 2, minH: 4 },
  { id: 'streammatch', label: 'Stream match stats', hint: 'H2H + ratings for the set on stream', w: 4, h: 18, minW: 2, minH: 4 },
  { id: 'bracket', label: 'Bracket', hint: 'Live SVG bracket', w: 8, h: 16, minW: 2, minH: 3 },
  { id: 'queue', label: 'Set queue', hint: 'In progress, up next, on deck', w: 4, h: 11, minW: 2, minH: 3 },
  { id: 'alerts', label: 'Alerts', hint: 'Stale sets and source problems', w: 4, h: 6, minW: 2, minH: 2 },
  { id: 'streamq', label: 'Stream queue', hint: "start.gg's stream queue", w: 4, h: 7, minW: 2, minH: 2 },
  { id: 'waiting', label: "Who's waiting on whom", hint: 'Blocked bracket paths', w: 4, h: 7, minW: 2, minH: 2 },
  { id: 'live', label: 'Live sets', hint: 'Compact live sets + recent results', w: 6, h: 6, minW: 2, minH: 2 },
  { id: 'nfl', label: 'Thursday Night Football', hint: 'TNF score + win probability', w: 3, h: 4, minW: 1, minH: 2 },
];

export function panelSize(id: string): { w: number; h: number; minW: number; minH: number } {
  const base = PANEL_CATALOG.find((p) => p.id === id);
  if (base) return base;
  if (id.startsWith('scores:')) return { w: 4, h: 9, minW: 2, minH: 2 };
  if (id.startsWith('chat:')) return { w: 3, h: 12, minW: 1, minH: 3 };
  if (id.startsWith('stream:')) return { w: 6, h: 12, minW: 2, minH: 3 };
  return { w: 6, h: 12, minW: 2, minH: 3 };
}

/**
 * Minimums always come from the catalog, never from a saved layout: older saves
 * carried bigger minimums that would otherwise stop panels from shrinking.
 */
export function withMins(items: Item[]): Item[] {
  return items.map((it) => {
    const { minW, minH } = panelSize(it.i);
    return { ...it, minW, minH, w: Math.max(it.w, minW), h: Math.max(it.h, minH) };
  });
}

/** Append a panel at the bottom of the grid (react-grid-layout compacts it upward). */
export function withPanel(items: Item[], id: string): Item[] {
  if (items.some((it) => it.i === id)) return items;
  const s = panelSize(id);
  const bottom = items.reduce((m, it) => Math.max(m, it.y + it.h), 0);
  return [...items, { i: id, x: 0, y: bottom, ...s }];
}

const streamItem = (ch: string, x: number, y: number, w: number, h: number): Item => ({ i: `stream:${ch}`, x, y, w, h });
const chatItem = (ch: string, x: number, y: number, w: number, h: number): Item => ({ i: `chat:${ch}`, x, y, w, h });

/** Build a preset layout for the current set of streams. */
export function presetLayout(id: PresetId, streams: StreamSpec[]): Item[] {
  const [first, second, ...rest] = streams;
  switch (id) {
    case 'to': {
      const items: Item[] = [
        { i: 'bracket', x: 0, y: 0, w: 8, h: 17, minW: 4, minH: 8 },
        { i: 'queue', x: 8, y: 0, w: 4, h: 11, minW: 3, minH: 6 },
        { i: 'alerts', x: 8, y: 11, w: 4, h: 6, minW: 3, minH: 4 },
        { i: 'streamq', x: 0, y: 17, w: 4, h: 7, minW: 3, minH: 4 },
        { i: 'waiting', x: 4, y: 17, w: 4, h: 7, minW: 3, minH: 4 },
      ];
      if (first) items.push(streamItem(first.channel, 8, 17, 4, 7));
      return items;
    }
    case 'watch': {
      const items: Item[] = [];
      if (first) {
        items.push(streamItem(first.channel, 0, 0, 7, 15));
        if (first.chat) items.push(chatItem(first.channel, 7, 0, 2, 15));
      }
      const sx = first?.chat ? 9 : 7;
      if (second) {
        items.push(streamItem(second.channel, sx, 0, 12 - sx, 8));
        if (second.chat) items.push(chatItem(second.channel, sx, 8, 12 - sx, 7));
      } else items.push({ i: 'nfl', x: sx, y: 0, w: 12 - sx, h: 4, minW: 2, minH: 3 });
      items.push({ i: 'live', x: 0, y: 15, w: 7, h: 6, minW: 3, minH: 4 });
      items.push({ i: 'bracket', x: 7, y: 15, w: 5, h: 6, minW: 3, minH: 5 });
      if (second) items.push({ i: 'nfl', x: 7, y: 21, w: 5, h: 4, minW: 2, minH: 3 });
      rest.forEach((s, k) => items.push(streamItem(s.channel, (k % 3) * 4, 25 + Math.floor(k / 3) * 8, 4, 8)));
      return items;
    }
    case 'stream': {
      const items: Item[] = [];
      if (first) items.push(streamItem(first.channel, 0, 0, 8, 15));
      items.push({ i: 'streammatch', x: first ? 8 : 0, y: 0, w: first ? 4 : 12, h: 22, minW: 3, minH: 8 });
      if (first?.chat) {
        items.push(chatItem(first.channel, 0, 15, 3, 7));
        items.push({ i: 'live', x: 3, y: 15, w: 5, h: 7, minW: 3, minH: 4 });
      } else items.push({ i: 'live', x: 0, y: 15, w: first ? 8 : 12, h: 7, minW: 3, minH: 4 });
      return items;
    }
    case 'rotate': {
      // Stream | chat | rotator, all one row so the whole thing fits on one screen.
      const items: Item[] = [];
      let x = 0;
      if (first) {
        items.push(streamItem(first.channel, 0, 0, first.chat ? 7 : 8, 18));
        x = first.chat ? 7 : 8;
        if (first.chat) {
          items.push(chatItem(first.channel, 7, 0, 2, 18));
          x = 9;
        }
      }
      items.push({ i: 'rotator', x, y: 0, w: 12 - x, h: 18 });
      (second ? [second, ...rest] : rest).forEach((s, k) => items.push(streamItem(s.channel, (k % 3) * 4, 18 + Math.floor(k / 3) * 8, 4, 8)));
      return items;
    }
    case 'theater': {
      const items: Item[] = [];
      if (first) {
        items.push(streamItem(first.channel, 0, 0, first.chat ? 10 : 12, 21));
        if (first.chat) items.push(chatItem(first.channel, 10, 0, 2, 21));
      } else items.push({ i: 'bracket', x: 0, y: 0, w: 12, h: 21 });
      return items;
    }
    case 'projector':
      return [
        { i: 'bracket', x: 0, y: 0, w: 8, h: 20 },
        { i: 'queue', x: 8, y: 0, w: 4, h: 20 },
      ];
  }
}

/** Make sure every stream/chat in `streams` has a panel and drop panels for removed streams. */
export function reconcile(items: Item[], streams: StreamSpec[]): Item[] {
  const wanted = new Set<string>();
  for (const s of streams) {
    wanted.add(`stream:${s.channel}`);
    if (s.chat) wanted.add(`chat:${s.channel}`);
  }
  let out = withMins(items).filter((it) => !(it.i.startsWith('stream:') || it.i.startsWith('chat:')) || wanted.has(it.i));
  const bottom = () => out.reduce((m, it) => Math.max(m, it.y + it.h), 0);
  for (const s of streams) {
    if (!out.some((it) => it.i === `stream:${s.channel}`)) out = [...out, streamItem(s.channel, 0, bottom(), s.chat ? 9 : 12, 12)];
    if (s.chat && !out.some((it) => it.i === `chat:${s.channel}`)) {
      const st = out.find((it) => it.i === `stream:${s.channel}`)!;
      out = [...out, chatItem(s.channel, Math.min(10, st.x + st.w), st.y, 3, st.h)];
    }
  }
  return withMins(out);
}

const KEY = (p: PresetId) => `bn:layout:${p}`;

export function loadLayout(p: PresetId, streams: StreamSpec[]): Item[] {
  const saved = load<Item[] | null>(KEY(p), null);
  return reconcile(saved && Array.isArray(saved) ? saved : presetLayout(p, streams), streams);
}

export function saveLayout(p: PresetId, items: readonly LayoutItem[] | Item[]): void {
  save(
    KEY(p),
    items.map(({ i, x, y, w, h, minW, minH }) => ({ i, x, y, w, h, minW, minH })),
  );
}

export function resetLayout(p: PresetId): void {
  save(KEY(p), null);
}

// ---- URL sharing ----
export interface ShareState {
  t?: string;
  p?: PresetId;
  streams?: StreamSpec[];
  layout?: Item[];
}

export function encodeShare(s: ShareState): string {
  const params = new URLSearchParams();
  if (s.t) params.set('t', s.t);
  if (s.p) params.set('p', s.p);
  if (s.streams?.length) params.set('s', s.streams.map((x) => `${x.channel}${x.chat ? '+c' : ''}`).join(','));
  if (s.layout?.length) params.set('l', b64urlEncode(JSON.stringify(s.layout.map((it) => [it.i, it.x, it.y, it.w, it.h]))));
  return params.toString();
}

export function decodeShare(search: string): ShareState {
  const params = new URLSearchParams(search);
  const out: ShareState = {};
  const t = params.get('t');
  if (t) out.t = t;
  const p = params.get('p') as PresetId | null;
  if (p && PRESETS.some((x) => x.id === p)) out.p = p;
  const s = params.get('s');
  if (s)
    out.streams = s
      .split(',')
      .map((tok) => tok.trim().toLowerCase())
      .filter(Boolean)
      .map((tok) => ({ channel: tok.replace(/\+c$/, '').replace(/[^a-z0-9_]/g, ''), chat: tok.endsWith('+c'), volume: 0.5, muted: true }))
      .filter((x) => x.channel.length >= 2)
      .slice(0, 8);
  const l = params.get('l');
  if (l) {
    try {
      const arr = JSON.parse(b64urlDecode(l)) as [string, number, number, number, number][];
      out.layout = arr
        .filter((a) => Array.isArray(a) && typeof a[0] === 'string' && a.slice(1).every((n) => Number.isFinite(n)))
        .map(([i, x, y, w, h]) => ({ i, x, y, w, h }));
    } catch {
      /* ignore malformed share links */
    }
  }
  return out;
}

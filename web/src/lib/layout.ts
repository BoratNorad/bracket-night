// Panel layout presets, persistence, and URL-shareable layouts.
import type { LayoutItem } from 'react-grid-layout';
import { b64urlDecode, b64urlEncode, load, save } from './storage';

export type PresetId = 'to' | 'watch' | 'theater' | 'projector';

export const PRESETS: { id: PresetId; label: string; hint: string }[] = [
  { id: 'to', label: 'TO Mode', hint: 'Bracket, set queue, stream queue, alerts' },
  { id: 'watch', label: 'Watch Party', hint: 'Bracket stream + chat + TNF + live sets' },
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

const streamItem = (ch: string, x: number, y: number, w: number, h: number): Item => ({ i: `stream:${ch}`, x, y, w, h, minW: 3, minH: 6 });
const chatItem = (ch: string, x: number, y: number, w: number, h: number): Item => ({ i: `chat:${ch}`, x, y, w, h, minW: 2, minH: 6 });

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
  let out = items.filter((it) => !(it.i.startsWith('stream:') || it.i.startsWith('chat:')) || wanted.has(it.i));
  const bottom = () => out.reduce((m, it) => Math.max(m, it.y + it.h), 0);
  for (const s of streams) {
    if (!out.some((it) => it.i === `stream:${s.channel}`)) out = [...out, streamItem(s.channel, 0, bottom(), s.chat ? 9 : 12, 12)];
    if (s.chat && !out.some((it) => it.i === `chat:${s.channel}`)) {
      const st = out.find((it) => it.i === `stream:${s.channel}`)!;
      out = [...out, chatItem(s.channel, Math.min(10, st.x + st.w), st.y, 3, st.h)];
    }
  }
  return out;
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

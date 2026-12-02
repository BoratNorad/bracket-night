// Loads Twitch's official interactive player script once (https://dev.twitch.tv/docs/embed/video-and-clips).
import { canEmbedOn, cleanParents } from '../../../shared/twitchParent';

export interface TwitchPlayer {
  setVolume(v: number): void;
  getVolume(): number;
  setMuted(m: boolean): void;
  getMuted(): boolean;
  play(): void;
  pause(): void;
  addEventListener(ev: string, cb: () => void): void;
  destroy?: () => void;
}

interface TwitchNS {
  Player: {
    new (el: HTMLElement | string, opts: Record<string, unknown>): TwitchPlayer;
    READY: string;
    PLAYING: string;
    OFFLINE: string;
    ONLINE: string;
    PLAYBACK_BLOCKED?: string;
  };
}

declare global {
  interface Window {
    Twitch?: TwitchNS;
  }
}

let loading: Promise<TwitchNS> | null = null;

export function loadTwitch(): Promise<TwitchNS> {
  if (window.Twitch?.Player) return Promise.resolve(window.Twitch);
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://player.twitch.tv/js/embed/v1.js';
    s.async = true;
    s.onload = () => (window.Twitch?.Player ? resolve(window.Twitch) : reject(new Error('Twitch player unavailable')));
    s.onerror = () => {
      loading = null;
      reject(new Error('Could not load the Twitch player (blocked by a browser extension or network?)'));
    };
    document.head.appendChild(s);
  });
  return loading;
}

/** Every hostname Twitch must allow as `parent`: configured public hosts + this page + localhost. */
export function twitchParents(configured: string[] | undefined): string[] {
  return cleanParents([...(configured ?? []), window.location.hostname, 'localhost']);
}

/** Twitch refuses IP-address hosts and non-https pages (except localhost). */
export const pageCanEmbed = () => canEmbedOn(window.location.hostname, window.location.protocol);

export function chatUrl(channel: string, parents: string[]): string {
  const qs = parents.map((p) => `parent=${encodeURIComponent(p)}`).join('&');
  return `https://www.twitch.tv/embed/${encodeURIComponent(channel)}/chat?${qs}&darkpopout`;
}

export const PRIME_VIDEO_CHANNEL = 'primevideo';

// Twitch Helix (optional): live status + viewer counts via an app access token.
import { log } from '../lib/log.js';

export interface ChannelStatus {
  login: string;
  live: boolean;
  viewers: number | null;
  title: string | null;
  game: string | null;
  startedAt: string | null;
}

export class TwitchService {
  private token: { value: string; exp: number } | null = null;
  private cache = new Map<string, { at: number; v: ChannelStatus }>();
  lastError: string | null = null;

  constructor(
    private clientId: string,
    private secret: string,
  ) {}

  get enabled() {
    return Boolean(this.clientId && this.secret);
  }

  private async appToken(): Promise<string> {
    if (this.token && this.token.exp > Date.now() + 60_000) return this.token.value;
    const res = await fetch('https://id.twitch.tv/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: this.clientId, client_secret: this.secret, grant_type: 'client_credentials' }),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error(`twitch token ${res.status}`);
    const j = (await res.json()) as { access_token: string; expires_in: number };
    this.token = { value: j.access_token, exp: Date.now() + j.expires_in * 1000 };
    return j.access_token;
  }

  async status(logins: string[]): Promise<Record<string, ChannelStatus>> {
    const out: Record<string, ChannelStatus> = {};
    const want = [...new Set(logins.map((l) => l.toLowerCase()).filter((l) => /^[a-z0-9_]{2,25}$/.test(l)))].slice(0, 100);
    const stale: string[] = [];
    for (const l of want) {
      const c = this.cache.get(l);
      if (c && Date.now() - c.at < 30_000) out[l] = c.v;
      else stale.push(l);
    }
    if (!stale.length || !this.enabled) return out;
    try {
      const token = await this.appToken();
      const qs = new URLSearchParams();
      for (const l of stale) qs.append('user_login', l);
      const res = await fetch(`https://api.twitch.tv/helix/streams?${qs}`, {
        headers: { 'Client-Id': this.clientId, Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(10000),
      });
      if (res.status === 401) this.token = null;
      if (!res.ok) throw new Error(`helix ${res.status}`);
      const j = (await res.json()) as { data: { user_login: string; viewer_count: number; title: string; game_name: string; started_at: string }[] };
      const live = new Map(j.data.map((d) => [d.user_login.toLowerCase(), d]));
      for (const l of stale) {
        const d = live.get(l);
        const v: ChannelStatus = d
          ? { login: l, live: true, viewers: d.viewer_count, title: d.title, game: d.game_name, startedAt: d.started_at }
          : { login: l, live: false, viewers: null, title: null, game: null, startedAt: null };
        this.cache.set(l, { at: Date.now(), v });
        out[l] = v;
      }
      this.lastError = null;
    } catch (e) {
      this.lastError = (e as Error).message;
      log.warn('twitch status failed', { msg: this.lastError });
    }
    return out;
  }
}

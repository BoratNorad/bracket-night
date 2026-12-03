import 'dotenv/config';
import { cleanParents } from '../shared/twitchParent.js';

const list = (v: string | undefined) =>
  (v ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

export const config = {
  port: Number(process.env.PORT ?? 3000),
  startggToken: process.env.STARTGG_TOKEN ?? '',
  twitchClientId: process.env.TWITCH_CLIENT_ID ?? '',
  twitchClientSecret: process.env.TWITCH_CLIENT_SECRET ?? '',
  luckyKey: process.env.LUCKYSTATS_API_KEY ?? '',
  luckyRegion: process.env.LUCKYSTATS_REGION_SLUG ?? '',
  luckyIncludeOnline: process.env.LUCKYSTATS_INCLUDE_ONLINE === 'true',
  publicHostnames: cleanParents([...list(process.env.PUBLIC_HOSTNAMES), 'localhost']),
  redisUrl: process.env.REDIS_URL || undefined,
  adminKey: process.env.ADMIN_KEY ?? '',
  anthropicKey: process.env.ANTHROPIC_API_KEY ?? '',
  demo: process.env.DEMO === '1' || process.env.DEMO === 'true',
  demoSpeed: Number(process.env.DEMO_SPEED ?? 20),
  maxHubs: Number(process.env.MAX_HUBS ?? 3),
  tomtomKey: process.env.TOMTOM_API_KEY ?? '',
  transitlandKey: process.env.TRANSITLAND_API_KEY ?? '',
  nflEnabled: process.env.NFL_TICKER !== 'off',
  isProd: process.env.NODE_ENV === 'production',
};

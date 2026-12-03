// "Tonight" filter for the rotator's scores view: games live now, plus today's evening games.
export interface TonightGameLike {
  state: 'pre' | 'in' | 'post';
  startTime: string | null;
}

/** Evening starts at this local hour; earlier finished/upcoming games (e.g. Premier League) are dropped. */
export const EVENING_HOUR = 16;

export function isTonight(g: TonightGameLike, now: Date = new Date()): boolean {
  if (g.state === 'in') return true;
  if (!g.startTime) return false;
  const t = new Date(g.startTime);
  if (Number.isNaN(t.getTime())) return false;
  const sameDay = t.getFullYear() === now.getFullYear() && t.getMonth() === now.getMonth() && t.getDate() === now.getDate();
  // Past midnight, a late game that started yesterday evening still counts until it's final (handled by 'in' above).
  return sameDay && t.getHours() >= EVENING_HOUR;
}

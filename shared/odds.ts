// Win probability → betting odds. These are "fair" odds (no bookmaker margin), for fun, not wagering.

const clamp = (p: number) => Math.min(0.99, Math.max(0.01, p));

/** American moneyline: favorites negative (−150 = bet 150 to win 100), underdogs positive (+130). */
export function american(p: number): number {
  const q = clamp(p);
  const raw = q >= 0.5 ? -(q / (1 - q)) * 100 : ((1 - q) / q) * 100;
  // Sportsbooks quote in steps of 5; an even matchup is "EVEN" (±100).
  const r = Math.round(raw / 5) * 5;
  return Math.abs(r) < 100 ? (r < 0 ? -100 : 100) : r;
}

export function formatAmerican(p: number): string {
  const a = american(p);
  if (Math.abs(a) === 100) return 'EVEN';
  return a > 0 ? `+${a}` : `−${Math.abs(a)}`;
}

/** Decimal odds: total payout per 1 staked (2.50 = win 1.50 on a 1 bet). */
export function decimal(p: number): string {
  return (1 / clamp(p)).toFixed(2);
}

/** Tooltip text with every format, e.g. "−150 · 1.67 · 60% implied". */
export function oddsTitle(p: number): string {
  return `${formatAmerican(p)} · ${decimal(p)} decimal · ${Math.round(clamp(p) * 100)}% implied`;
}

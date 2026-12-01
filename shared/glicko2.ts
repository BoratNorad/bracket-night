// Glicko-2 (Glickman, 2012). Ratings in Glicko-1 scale (1500 / 350) at the API.
// Rating periods are passed in by the caller (we use one period per tournament).

export interface Rating {
  rating: number;
  rd: number;
  vol: number;
}

export interface GameResult {
  opponent: Rating;
  score: 0 | 0.5 | 1;
}

const SCALE = 173.7178;
const TAU = 0.5;
const EPS = 0.000001;

export const DEFAULT_RATING: Rating = { rating: 1500, rd: 350, vol: 0.06 };

const g = (phi: number) => 1 / Math.sqrt(1 + (3 * phi * phi) / (Math.PI * Math.PI));
const E = (mu: number, muj: number, phij: number) => 1 / (1 + Math.exp(-g(phij) * (mu - muj)));

export function updateRating(r: Rating, results: GameResult[], tau = TAU): Rating {
  const mu = (r.rating - 1500) / SCALE;
  const phi = r.rd / SCALE;
  if (results.length === 0) {
    const phiStar = Math.sqrt(phi * phi + r.vol * r.vol);
    return { rating: r.rating, rd: Math.min(350, phiStar * SCALE), vol: r.vol };
  }
  let vInv = 0;
  let deltaSum = 0;
  for (const res of results) {
    const muj = (res.opponent.rating - 1500) / SCALE;
    const phij = res.opponent.rd / SCALE;
    const e = E(mu, muj, phij);
    const gj = g(phij);
    vInv += gj * gj * e * (1 - e);
    deltaSum += gj * (res.score - e);
  }
  const v = 1 / vInv;
  const delta = v * deltaSum;

  // Volatility via the Illinois algorithm.
  const a = Math.log(r.vol * r.vol);
  const f = (x: number) => {
    const ex = Math.exp(x);
    return (ex * (delta * delta - phi * phi - v - ex)) / (2 * (phi * phi + v + ex) ** 2) - (x - a) / (tau * tau);
  };
  let A = a;
  let B: number;
  if (delta * delta > phi * phi + v) B = Math.log(delta * delta - phi * phi - v);
  else {
    let k = 1;
    while (f(a - k * tau) < 0) k++;
    B = a - k * tau;
  }
  let fA = f(A);
  let fB = f(B);
  let iter = 0;
  while (Math.abs(B - A) > EPS && iter++ < 100) {
    const C = A + ((A - B) * fA) / (fB - fA);
    const fC = f(C);
    if (fC * fB <= 0) {
      A = B;
      fA = fB;
    } else fA /= 2;
    B = C;
    fB = fC;
  }
  const vol = Math.exp(A / 2);
  const phiStar = Math.sqrt(phi * phi + vol * vol);
  const phiNew = 1 / Math.sqrt(1 / (phiStar * phiStar) + 1 / v);
  const muNew = mu + phiNew * phiNew * deltaSum;
  return { rating: muNew * SCALE + 1500, rd: Math.min(350, phiNew * SCALE), vol };
}

/** Probability that A beats B, accounting for both players' uncertainty. */
export function winProbability(a: { rating: number; rd: number | null }, b: { rating: number; rd: number | null }): number {
  const mu = (a.rating - 1500) / SCALE;
  const muj = (b.rating - 1500) / SCALE;
  const pa = (a.rd ?? 0) / SCALE;
  const pb = (b.rd ?? 0) / SCALE;
  return E(mu, muj, Math.sqrt(pa * pa + pb * pb));
}

export interface HistorySet {
  periodKey: string; // tournament/event id
  periodTime: number; // for ordering
  a: string;
  b: string;
  winner: string;
}

/** Runs Glicko-2 over a set history, one rating period per event, in chronological order. */
export function rateHistory(history: HistorySet[]): Map<string, Rating> {
  const ratings = new Map<string, Rating>();
  const get = (id: string) => ratings.get(id) ?? DEFAULT_RATING;
  const periods = new Map<string, HistorySet[]>();
  for (const h of history) periods.set(h.periodKey, [...(periods.get(h.periodKey) ?? []), h]);
  const ordered = [...periods.values()].sort((x, y) => x[0].periodTime - y[0].periodTime);
  for (const sets of ordered) {
    const results = new Map<string, GameResult[]>();
    const snapshot = new Map<string, Rating>();
    for (const s of sets) {
      for (const p of [s.a, s.b]) if (!snapshot.has(p)) snapshot.set(p, get(p));
    }
    for (const s of sets) {
      const ra = snapshot.get(s.a)!;
      const rb = snapshot.get(s.b)!;
      const aWon = s.winner === s.a;
      results.set(s.a, [...(results.get(s.a) ?? []), { opponent: rb, score: aWon ? 1 : 0 }]);
      results.set(s.b, [...(results.get(s.b) ?? []), { opponent: ra, score: aWon ? 0 : 1 }]);
    }
    for (const [p, res] of results) ratings.set(p, updateRating(snapshot.get(p)!, res));
  }
  return ratings;
}

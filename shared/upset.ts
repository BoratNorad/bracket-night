// Upset Factor, the standard SSBM measure: how many "placement tiers" apart the
// two seeds are. Tiers in double elimination are 1,2,3,4,5,7,9,13,17,25,33,49,65,97,...

const tiers: number[] = (() => {
  const t = [1, 2, 3, 4];
  let a = 5;
  let b = 7;
  while (a < 1 << 20) {
    t.push(a, b);
    const next = (a - 1) * 2 + 1;
    b = next + (next - 1) / 2;
    a = next;
  }
  return t;
})();

/** Index of the placement tier a seed is expected to finish in (0 = 1st). */
export function seedTier(seed: number): number {
  if (!Number.isFinite(seed) || seed < 1) return 0;
  let idx = 0;
  for (let i = 0; i < tiers.length; i++) {
    if (tiers[i] <= seed) idx = i;
    else break;
  }
  return idx;
}

/** Positive when the worse seed won. 0 when seeds are in the same tier or the better seed won. */
export function upsetFactor(winnerSeed: number, loserSeed: number): number {
  return Math.max(0, seedTier(winnerSeed) - seedTier(loserSeed));
}

/** Seeding Performance Rating: tiers better (+) or worse (-) than seed. Phase 2 uses this. */
export function seedingPerformance(seed: number, placement: number): number {
  return seedTier(seed) - seedTier(placement);
}

export const PLACEMENT_TIERS = tiers;

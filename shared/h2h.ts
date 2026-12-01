// Head-to-head aggregation. Pure; inputs are already-normalized set records.

export interface H2HSet {
  id: string;
  completedAt: number | null; // ms
  eventName: string | null;
  isOnline: boolean;
  winnerPlayerId: string;
  playerIds: [string, string];
  scores: [number | null, number | null]; // aligned with playerIds
}

export interface H2HRecord {
  aWins: number;
  bWins: number;
  sets: H2HSet[];
  last: H2HSet | null;
}

const isDQ = (s: H2HSet) => s.scores.some((x) => x === -1);

export function computeH2H(
  sets: H2HSet[],
  a: string,
  b: string,
  opts: { includeOnline?: boolean; includeDQ?: boolean } = {},
): H2HRecord {
  const seen = new Set<string>();
  const relevant = sets.filter((s) => {
    if (seen.has(s.id)) return false;
    seen.add(s.id);
    const ids = new Set(s.playerIds);
    if (!(ids.has(a) && ids.has(b)) || a === b) return false;
    if (!opts.includeOnline && s.isOnline) return false;
    if (!opts.includeDQ && isDQ(s)) return false;
    return true;
  });
  relevant.sort((x, y) => (y.completedAt ?? 0) - (x.completedAt ?? 0));
  let aWins = 0;
  let bWins = 0;
  for (const s of relevant) {
    if (s.winnerPlayerId === a) aWins++;
    else if (s.winnerPlayerId === b) bWins++;
  }
  return { aWins, bWins, sets: relevant, last: relevant[0] ?? null };
}

/**
 * Combine an external (LuckyStats) H2H with tonight's sets from start.gg.
 * External history only covers events it has ingested. If tonight's event is
 * already ingested, tonight's sets are already counted and must not be added.
 */
export function mergeH2H(
  external: { aWins: number; bWins: number },
  tonight: { aWins: number; bWins: number },
  externalIncludesTonight: boolean,
): { aWins: number; bWins: number; tonightA: number; tonightB: number } {
  if (externalIncludesTonight) return { ...external, tonightA: tonight.aWins, tonightB: tonight.bWins };
  return {
    aWins: external.aWins + tonight.aWins,
    bWins: external.bWins + tonight.bWins,
    tonightA: tonight.aWins,
    tonightB: tonight.bWins,
  };
}

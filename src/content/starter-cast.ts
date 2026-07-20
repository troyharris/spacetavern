// Hand-authored slice cast (docs/04, docs/14 Tier 1: "hand-authored cast of ~5"). Sociability
// is spread wide so the walking-skeleton thread (an arrival on tick 1) is near-certain.

export interface ColonistSeed {
  id: number;
  name: string;
  sociability: number;
}

export const STARTER_CAST: ColonistSeed[] = [
  { id: 1, name: 'Okafor', sociability: 90 },
  { id: 2, name: 'Dmitri', sociability: 70 },
  { id: 3, name: 'Reyes', sociability: 55 },
  { id: 4, name: 'Chen', sociability: 40 },
  { id: 5, name: 'Ilsa', sociability: 25 },
];

// Golden-seed default for new games (matches src/sim/golden/evening-seed-1.json).
export const DEFAULT_SEED = 1;

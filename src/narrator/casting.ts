import type { BeatSeed } from '../content/beat-seeds.js';
import type { SimColonist } from '../sim/types.js';

// Casting (docs/07 scheduler step 4, docs/04 "casting: how colonists get into stories"):
// deterministic given a supplied roll — narrator doesn't own an RNG instance (docs/03: the
// single seeded RNG lives with the sim/orchestrator boundary), so randomness comes in as a
// [0, 1) draw the caller already took from the right named stream.

/** Present colonists matching the seed's casting hints; falls back to any present colonist. */
export function eligibleParticipants(
  seed: BeatSeed,
  presentColonists: SimColonist[],
): SimColonist[] {
  const hints = seed.castingHints;
  const matches = presentColonists.filter((c) => {
    if (hints.traits && !hints.traits.some((t) => c.traits.includes(t))) return false;
    if (hints.moodBelow !== undefined && !(c.mood < hints.moodBelow)) return false;
    if (hints.moodAbove !== undefined && !(c.mood > hints.moodAbove)) return false;
    if (hints.minIntoxication !== undefined && !(c.intoxication >= hints.minIntoxication))
      return false;
    return true;
  });
  return matches.length > 0 ? matches : presentColonists;
}

/** Spotlight history for one colonist (docs/07, Phase 3 Contract 9). */
export interface FeaturedStats {
  lastFeaturedDay: number;
  featuresInLast7Days: number;
}

/**
 * Spotlight weight: `max(0.1, min(1, (day − lastFeaturedDay) / 3)) / (1 + featuresInLast7Days)`.
 * A never-featured colonist (no stats) has weight 1.
 */
export function spotlightWeight(day: number, stats: FeaturedStats | undefined): number {
  if (!stats) return 1;
  const recency = Math.max(0.1, Math.min(1, (day - stats.lastFeaturedDay) / 3));
  return recency / (1 + stats.featuresInLast7Days);
}

/** Weighted pick from one [0, 1) roll. Equal weights reduce to `floor(roll * n)`. */
export function weightedPick(weights: number[], roll: number): number {
  if (weights.length === 0) throw new Error('weightedPick: no weights');
  const total = weights.reduce((a, b) => a + b, 0);
  const target = roll * total;
  let cumulative = 0;
  for (let i = 0; i < weights.length; i++) {
    cumulative += weights[i]!;
    if (target < cumulative) return i;
  }
  return weights.length - 1;
}

/**
 * Returns null when nobody is present at all. Hints filter first; `featured` (keyed by colonist
 * id) then down-weights recently featured colonists. Consumes exactly the one supplied roll.
 */
export function castParticipant(
  seed: BeatSeed,
  presentColonists: SimColonist[],
  roll: number,
  spotlight?: { day: number; featured: ReadonlyMap<number, FeaturedStats> },
): SimColonist | null {
  const candidates = eligibleParticipants(seed, presentColonists);
  if (candidates.length === 0) return null;
  const weights = candidates.map((c) =>
    spotlight ? spotlightWeight(spotlight.day, spotlight.featured.get(c.id)) : 1,
  );
  return candidates[weightedPick(weights, roll)]!;
}

export function pickSeed(seeds: BeatSeed[], roll: number): BeatSeed {
  const index = Math.min(Math.floor(roll * seeds.length), seeds.length - 1);
  return seeds[index]!;
}

/** Most colonists an unprompted action can name (docs/08, Phase 3 Contract 10). */
export const MAX_UNPROMPTED_PARTICIPANTS = 3;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Present colonists named in an unprompted action's text: case-insensitive whole-word match on
 * name, ordered by first mention (ties by id), at most three, possibly none. Absent colonists are
 * never matched.
 */
export function matchNamedParticipants(
  text: string,
  presentColonists: readonly SimColonist[],
): SimColonist[] {
  const hits: { colonist: SimColonist; index: number }[] = [];
  for (const colonist of presentColonists) {
    if (colonist.name.trim() === '') continue;
    const pattern = new RegExp(
      `(?<![\\p{L}\\p{N}_])${escapeRegExp(colonist.name)}(?![\\p{L}\\p{N}_])`,
      'iu',
    );
    const match = pattern.exec(text);
    if (match) hits.push({ colonist, index: match.index });
  }
  return hits
    .sort((a, b) => a.index - b.index || a.colonist.id - b.colonist.id)
    .slice(0, MAX_UNPROMPTED_PARTICIPANTS)
    .map((h) => h.colonist);
}

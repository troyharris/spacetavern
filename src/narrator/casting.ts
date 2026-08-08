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

/** Returns null when nobody is present at all. */
export function castParticipant(
  seed: BeatSeed,
  presentColonists: SimColonist[],
  roll: number,
): SimColonist | null {
  const candidates = eligibleParticipants(seed, presentColonists);
  if (candidates.length === 0) return null;
  const index = Math.min(Math.floor(roll * candidates.length), candidates.length - 1);
  return candidates[index]!;
}

export function pickSeed(seeds: BeatSeed[], roll: number): BeatSeed {
  const index = Math.min(Math.floor(roll * seeds.length), seeds.length - 1);
  return seeds[index]!;
}

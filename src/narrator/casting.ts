import type { BeatSeed, PairConditions } from '../content/beat-seeds.js';
import { PLAYER_ID } from '../shared/constants.js';
import type { SimColonist, SimRelationship } from '../sim/types.js';

// Casting (docs/07 scheduler step 4, docs/04 "casting: how colonists get into stories"):
// deterministic given a supplied roll — narrator doesn't own an RNG instance (docs/03: the
// single seeded RNG lives with the sim/orchestrator boundary), so randomness comes in as a
// [0, 1) draw the caller already took from the right named stream.

/** Directed-edge lookup over the sim's relationships; a missing edge reads as the defaults. */
export type EdgeIndex = ReadonlyMap<string, SimRelationship>;

export function indexEdges(relationships: readonly SimRelationship[]): EdgeIndex {
  return new Map(relationships.map((r) => [`${r.source}>${r.target}`, r]));
}

function edge(edges: EdgeIndex, source: number, target: number): SimRelationship | undefined {
  return edges.get(`${source}>${target}`);
}

/** Present colonists matching the seed's casting hints. A strict seed returns only the matches
 * (possibly none); otherwise nobody matching falls back to every present colonist. */
export function eligibleParticipants(
  seed: Pick<BeatSeed, 'castingHints' | 'strict'>,
  presentColonists: SimColonist[],
  relationships: readonly SimRelationship[] = [],
): SimColonist[] {
  const hints = seed.castingHints;
  const edges = indexEdges(relationships);
  const matches = presentColonists.filter((c) => {
    if (hints.traits && !hints.traits.some((t) => c.traits.includes(t))) return false;
    if (hints.moodBelow !== undefined && !(c.mood < hints.moodBelow)) return false;
    if (hints.moodAbove !== undefined && !(c.mood > hints.moodAbove)) return false;
    if (hints.minIntoxication !== undefined && !(c.intoxication >= hints.minIntoxication))
      return false;
    if (hints.cashAtMost !== undefined && !(c.cash <= hints.cashAtMost)) return false;
    if (
      hints.keeperAffinityAtLeast !== undefined ||
      hints.keeperAffinityAtMost !== undefined ||
      hints.keeperRomanceAtLeast !== undefined
    ) {
      const toKeeper = edge(edges, c.id, PLAYER_ID);
      const affinity = toKeeper?.affinity ?? 0;
      const romance = toKeeper?.romance ?? 0;
      if (hints.keeperAffinityAtLeast !== undefined && !(affinity >= hints.keeperAffinityAtLeast))
        return false;
      if (hints.keeperAffinityAtMost !== undefined && !(affinity <= hints.keeperAffinityAtMost))
        return false;
      if (hints.keeperRomanceAtLeast !== undefined && !(romance >= hints.keeperRomanceAtLeast))
        return false;
    }
    return true;
  });
  if (matches.length > 0 || seed.strict) return matches;
  return presentColonists;
}

/** Whether an unordered pair meets a pair seed's conditions (Contract 2). `a` is the lower id. */
export function pairMeetsConditions(
  conditions: PairConditions,
  a: SimColonist,
  b: SimColonist,
  edges: EdgeIndex,
): boolean {
  const ab = edge(edges, a.id, b.id);
  const ba = edge(edges, b.id, a.id);
  const minAffinity = Math.min(ab?.affinity ?? 0, ba?.affinity ?? 0);
  if (conditions.lowAffinityAtMost !== undefined && !(minAffinity <= conditions.lowAffinityAtMost))
    return false;
  if (
    conditions.highAffinityAtLeast !== undefined &&
    !(minAffinity >= conditions.highAffinityAtLeast)
  )
    return false;
  if (conditions.kinds && !(conditions.kinds as string[]).includes(ab?.kind ?? 'neutral'))
    return false;
  if (
    conditions.romanceAtLeast !== undefined &&
    !(Math.max(ab?.romance ?? 0, ba?.romance ?? 0) >= conditions.romanceAtLeast)
  )
    return false;
  if (
    conditions.traitsAny &&
    !conditions.traitsAny.some((t) => a.traits.includes(t) || b.traits.includes(t))
  )
    return false;
  if (
    conditions.minIntoxicationEach !== undefined &&
    !(
      a.intoxication >= conditions.minIntoxicationEach &&
      b.intoxication >= conditions.minIntoxicationEach
    )
  )
    return false;
  return true;
}

/** Present unordered pairs (a.id < b.id, in id order) that meet the seed's pair conditions. */
export function enumeratePairs(
  seed: BeatSeed,
  presentColonists: readonly SimColonist[],
  relationships: readonly SimRelationship[] = [],
): [SimColonist, SimColonist][] {
  if (seed.cast !== 'pair') return [];
  const conditions = seed.pairConditions ?? {};
  const edges = indexEdges(relationships);
  const sorted = [...presentColonists].sort((x, y) => x.id - y.id);
  const pairs: [SimColonist, SimColonist][] = [];
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      if (pairMeetsConditions(conditions, sorted[i]!, sorted[j]!, edges))
        pairs.push([sorted[i]!, sorted[j]!]);
    }
  }
  return pairs;
}

export interface SeedEligibilityContext {
  day: number;
  /** Whether `day` is a payday (the sim's `isPayday`; passed in so narrator stays sim-value-free). */
  isPayday: boolean;
  presentColonists: SimColonist[];
  relationships: readonly SimRelationship[];
}

/** Whether the scheduler may offer this seed now: `requires`, then a castable participant set. */
export function isSeedEligible(seed: BeatSeed, ctx: SeedEligibilityContext): boolean {
  const req = seed.requires;
  if (ctx.presentColonists.length < (req?.minPresent ?? 1)) return false;
  if (req?.payday && !ctx.isPayday) return false;
  if (req?.minDay !== undefined && ctx.day < req.minDay) return false;
  if (seed.cast === 'none') return true;
  if (seed.cast === 'pair')
    return enumeratePairs(seed, ctx.presentColonists, ctx.relationships).length > 0;
  return eligibleParticipants(seed, ctx.presentColonists, ctx.relationships).length > 0;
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
 * Returns null when nobody qualifies (a strict seed with no match, or an empty room). Hints
 * filter first; `featured` (keyed by colonist id) then down-weights recently featured colonists.
 * Consumes exactly the one supplied roll.
 */
export function castParticipant(
  seed: Pick<BeatSeed, 'castingHints' | 'strict'>,
  presentColonists: SimColonist[],
  roll: number,
  spotlight?: { day: number; featured: ReadonlyMap<number, FeaturedStats> },
  relationships: readonly SimRelationship[] = [],
): SimColonist | null {
  const candidates = eligibleParticipants(seed, presentColonists, relationships);
  if (candidates.length === 0) return null;
  const weights = candidates.map((c) =>
    spotlight ? spotlightWeight(spotlight.day, spotlight.featured.get(c.id)) : 1,
  );
  return candidates[weightedPick(weights, roll)]!;
}

/**
 * Casts a pair seed: each qualifying present pair is weighted by
 * `spotlightWeight(a) x spotlightWeight(b)`; one roll picks one. Null when no pair qualifies.
 */
export function castPair(
  seed: BeatSeed,
  presentColonists: SimColonist[],
  roll: number,
  spotlight?: { day: number; featured: ReadonlyMap<number, FeaturedStats> },
  relationships: readonly SimRelationship[] = [],
): [SimColonist, SimColonist] | null {
  const pairs = enumeratePairs(seed, presentColonists, relationships);
  if (pairs.length === 0) return null;
  const weight = (c: SimColonist) =>
    spotlight ? spotlightWeight(spotlight.day, spotlight.featured.get(c.id)) : 1;
  return pairs[
    weightedPick(
      pairs.map(([a, b]) => weight(a) * weight(b)),
      roll,
    )
  ]!;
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

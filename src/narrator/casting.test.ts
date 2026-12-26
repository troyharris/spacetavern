import { describe, expect, it } from 'vitest';
import { BEAT_SEEDS, type BeatSeed, type PairConditions } from '../content/beat-seeds.js';
import { PLAYER_ID } from '../shared/constants.js';
import { STARTER_CAST } from '../content/starter-cast.js';
import type { SimColonist, SimRelationship } from '../sim/types.js';
import { createRng } from '../sim/rng.js';
import {
  castPair,
  castParticipant,
  eligibleParticipants,
  enumeratePairs,
  isSeedEligible,
  type SeedEligibilityContext,
  matchNamedParticipants,
  pickSeed,
  spotlightWeight,
  weightedPick,
  type FeaturedStats,
} from './casting.js';

function presentColonist(id: number, overrides: Partial<SimColonist> = {}): SimColonist {
  const seed = STARTER_CAST.find((s) => s.id === id);
  if (!seed) throw new Error(`no starter cast seed for id ${id}`);
  return {
    id: seed.id,
    name: seed.name,
    age: seed.age,
    pronouns: seed.pronouns,
    sociability: seed.sociability,
    present: true,
    departsAfterTick: 8,
    job: seed.job,
    wageRate: seed.wageRate,
    portraitRef: null,
    traits: seed.traits,
    mood: seed.mood,
    cash: seed.cash,
    intoxication: 0,
    status: 'active' as const,
    presentTicksToday: [],
    bioFacts: seed.bioFacts,
    ...overrides,
  };
}

const seedById = (id: string) => {
  const seed = BEAT_SEEDS.find((s) => s.id === id);
  if (!seed) throw new Error(`no beat seed ${id}`);
  return seed;
};

describe('eligibleParticipants', () => {
  it('matches colonists whose traits overlap the seed hint', () => {
    const seed = seedById('confides-in-you'); // traits: private, melancholy, homesick
    const present = [1, 2, 3, 4, 5].map((id) => presentColonist(id));
    const names = eligibleParticipants(seed, present)
      .map((c) => c.name)
      .sort();
    // Dmitri (hot_headed, private), Chen (suspicious, private), Ilsa (homesick, melancholy).
    expect(names).toEqual(['Chen', 'Dmitri', 'Ilsa']);
  });

  it('falls back to all present colonists when nobody matches the hint', () => {
    const seed = seedById('had-too-many'); // minIntoxication: 3
    const present = [1, 2].map((id) => presentColonist(id, { intoxication: 0 }));
    expect(eligibleParticipants(seed, present)).toHaveLength(2);
  });

  it('matches colonists meeting the minIntoxication hint', () => {
    const seed = seedById('had-too-many');
    const present = [
      presentColonist(1, { intoxication: 4 }),
      presentColonist(2, { intoxication: 1 }),
    ];
    expect(eligibleParticipants(seed, present).map((c) => c.id)).toEqual([1]);
  });

  it('returns everyone for a seed with no casting hints', () => {
    const seed = seedById('price-complaint');
    const present = [1, 2, 3].map((id) => presentColonist(id));
    expect(eligibleParticipants(seed, present)).toHaveLength(3);
  });
});

describe('castParticipant', () => {
  it('returns null when nobody is present (empty-room => no cast)', () => {
    expect(castParticipant(seedById('price-complaint'), [], 0.5)).toBeNull();
  });

  it('picks deterministically from eligible candidates by roll', () => {
    const seed = seedById('price-complaint');
    const present = [1, 2, 3].map((id) => presentColonist(id));
    expect(castParticipant(seed, present, 0)?.id).toBe(1);
    expect(castParticipant(seed, present, 0.99)?.id).toBe(3);
  });
});

describe('pickSeed', () => {
  it('picks deterministically by roll', () => {
    expect(pickSeed(BEAT_SEEDS, 0).id).toBe(BEAT_SEEDS[0]!.id);
    expect(pickSeed(BEAT_SEEDS, 0.99).id).toBe(BEAT_SEEDS[BEAT_SEEDS.length - 1]!.id);
  });
});

describe('spotlightWeight', () => {
  it('gives a never-featured colonist weight 1', () => {
    expect(spotlightWeight(10, undefined)).toBe(1);
  });

  it.each([
    // [day, lastFeaturedDay, featuresInLast7Days, expected]
    [5, 4, 1, 1 / 6], // (1/3) / 2 // (1/3) / 2
    [5, 5, 1, 0.05], // recency floor 0.1, / 2
    [5, 2, 0, 1], // 3 days ago, no recent => full
    [5, 1, 0, 1], // clamped at 1
    [5, 3, 2, 2 / 9], // (2/3) / 3
    [8, 7, 3, 1 / 12], // (1/3) / 4
  ])('day %i last %i recent %i', (day, last, recent, expected) => {
    expect(
      spotlightWeight(day, { lastFeaturedDay: last, featuresInLast7Days: recent }),
    ).toBeCloseTo(expected, 10);
  });

  it('down-weights recency and frequency monotonically', () => {
    const w = (last: number, n: number) =>
      spotlightWeight(10, { lastFeaturedDay: last, featuresInLast7Days: n });
    expect(w(9, 1)).toBeLessThan(w(8, 1));
    expect(w(8, 1)).toBeLessThan(w(7, 1));
    expect(w(5, 3)).toBeLessThan(w(5, 1));
  });
});

describe('weightedPick', () => {
  it('reduces to floor(roll * n) for equal weights', () => {
    for (const n of [1, 2, 3, 5, 7]) {
      for (let k = 0; k < 100; k++) {
        const roll = k / 100;
        expect(weightedPick(Array(n).fill(1), roll)).toBe(Math.floor(roll * n));
      }
    }
  });

  it('respects proportions and clamps at the end', () => {
    expect(weightedPick([1, 3], 0.2)).toBe(0);
    expect(weightedPick([1, 3], 0.3)).toBe(1);
    expect(weightedPick([1, 3], 0.999999)).toBe(1);
  });
});

describe('castParticipant spotlight', () => {
  const seed = seedById('price-complaint');
  const present = [1, 2, 3].map((id) => presentColonist(id));

  it('with empty history matches the uniform pick', () => {
    const spotlight = { day: 4, featured: new Map<number, FeaturedStats>() };
    for (const roll of [0, 0.2, 0.5, 0.7, 0.99]) {
      expect(castParticipant(seed, present, roll, spotlight)?.id).toBe(
        castParticipant(seed, present, roll)?.id,
      );
    }
  });

  it('shifts picks away from a just-featured colonist', () => {
    const featured = new Map<number, FeaturedStats>([
      [1, { lastFeaturedDay: 3, featuresInLast7Days: 2 }],
    ]);
    // Uniform would pick colonist 1 for roll 0.2; weights are ~[0.11, 1, 1].
    expect(castParticipant(seed, present, 0.2)?.id).toBe(1);
    expect(castParticipant(seed, present, 0.2, { day: 4, featured })?.id).toBe(2);
  });

  it('still filters by hints first, then falls back when hints match nobody', () => {
    const hinted = seedById('had-too-many'); // minIntoxication: 3; nobody qualifies
    const featured = new Map<number, FeaturedStats>([
      [1, { lastFeaturedDay: 3, featuresInLast7Days: 5 }],
    ]);
    const result = castParticipant(hinted, present, 0, { day: 4, featured });
    expect(result).not.toBeNull();
    expect(present.map((c) => c.id)).toContain(result!.id);
  });

  it('rotates over 20 seeds at most half as often on consecutive days as uniform casting', () => {
    const colonists = [1, 2, 3, 4, 5].map((id) => presentColonist(id));
    let weightedRepeats = 0;
    let uniformRepeats = 0;
    for (let seedNum = 1; seedNum <= 20; seedNum++) {
      for (const mode of ['weighted', 'uniform'] as const) {
        const rng = createRng(seedNum);
        const history: { day: number; id: number }[] = [];
        let prev: number | null = null;
        for (let day = 1; day <= 20; day++) {
          const featured = new Map<number, FeaturedStats>();
          for (const h of history) {
            const cur = featured.get(h.id);
            const recent = day - h.day <= 7 ? 1 : 0;
            featured.set(h.id, {
              lastFeaturedDay: Math.max(cur?.lastFeaturedDay ?? 0, h.day),
              featuresInLast7Days: (cur?.featuresInLast7Days ?? 0) + recent,
            });
          }
          const pick = castParticipant(
            seedById('price-complaint'),
            colonists,
            rng.next('scheduler'),
            mode === 'weighted' ? { day, featured } : undefined,
          )!;
          if (prev === pick.id) {
            if (mode === 'weighted') weightedRepeats++;
            else uniformRepeats++;
          }
          history.push({ day, id: pick.id });
          prev = pick.id;
        }
      }
    }
    expect(uniformRepeats).toBeGreaterThan(0);
    expect(weightedRepeats).toBeLessThanOrEqual(uniformRepeats / 2);
  });
});

describe('matchNamedParticipants', () => {
  const okafor = presentColonist(1);
  const dmitri = presentColonist(2);
  const reyes = presentColonist(3);
  const chen = presentColonist(4);
  const room = [okafor, dmitri, reyes, chen];

  it('matches whole-word names case-insensitively, ordered by first mention', () => {
    const text = `I slide a glass to ${reyes.name.toUpperCase()}, then tell ${okafor.name.toLowerCase()} to relax.`;
    expect(matchNamedParticipants(text, room).map((c) => c.id)).toEqual([reyes.id, okafor.id]);
  });

  it('does not match inside a longer word', () => {
    expect(matchNamedParticipants(`I thank ${dmitri.name}s and ${dmitri.name}ish`, room)).toEqual(
      [],
    );
    expect(matchNamedParticipants(`I call out "${dmitri.name}!"`, room)).toHaveLength(1);
  });

  it('caps at three and may return none', () => {
    const text = `${okafor.name} ${dmitri.name} ${reyes.name} ${chen.name}`;
    expect(matchNamedParticipants(text, room).map((c) => c.id)).toEqual([
      okafor.id,
      dmitri.id,
      reyes.id,
    ]);
    expect(matchNamedParticipants('I wipe down the bar.', room)).toEqual([]);
  });

  it('ignores colonists who are not in the list (absent colonists are never passed in)', () => {
    expect(matchNamedParticipants(`Hello ${chen.name}`, [okafor])).toEqual([]);
  });
});

// ---------- Phase 4 Step 4: casting v2 ----------

const seedNamed = (id: string) => seedById(id);

function rel(
  source: number,
  target: number,
  affinity: number,
  extra: Partial<SimRelationship> = {},
): SimRelationship {
  return {
    source,
    target,
    affinity,
    romance: 0,
    note: null,
    kind: 'neutral',
    kindSinceDay: 0,
    ...extra,
  };
}

/** Synthetic colonist, independent of the starter cast. */
function col(id: number, overrides: Partial<SimColonist> = {}): SimColonist {
  return {
    id,
    name: `C${id}`,
    sociability: 50,
    present: true,
    departsAfterTick: 8,
    job: 'tech',
    traits: ['stoic'],
    mood: 0,
    cash: 40,
    intoxication: 0,
    bioFacts: [],
    status: 'active',
    presentTicksToday: [],
    ...overrides,
  };
}

describe('single hints (v2)', () => {
  it('cashAtMost is inclusive at its boundary', () => {
    const seed = seedNamed('short-on-scrip'); // cashAtMost 5, strict
    const present = [col(1, { cash: 5 }), col(2, { cash: 6 }), col(3, { cash: 0 })];
    expect(eligibleParticipants(seed, present).map((c) => c.id)).toEqual([1, 3]);
  });

  it('keeperAffinityAtLeast / AtMost read the colonist->player edge, inclusive', () => {
    const present = [col(1), col(2), col(3)];
    const edges = [rel(1, PLAYER_ID, 30), rel(2, PLAYER_ID, 29), rel(3, PLAYER_ID, -30)];
    expect(
      eligibleParticipants(seedNamed('warm-regular'), present, edges).map((c) => c.id),
    ).toEqual([1]);
    expect(
      eligibleParticipants(seedNamed('old-grievance'), present, edges).map((c) => c.id),
    ).toEqual([3]);
  });

  it('does not read the player->colonist edge', () => {
    const edges = [rel(PLAYER_ID, 1, 90)];
    expect(eligibleParticipants(seedNamed('warm-regular'), [col(1)], edges)).toEqual([]);
  });

  it('a missing edge counts as 0 (affinity ≥ 0 hints fail, ≤ 0 hints pass at 0)', () => {
    const present = [col(1)];
    expect(eligibleParticipants(seedNamed('warm-regular'), present)).toEqual([]);
    expect(eligibleParticipants(seedNamed('lingering-look'), present)).toEqual([]);
    const probe = { ...seedNamed('old-grievance'), castingHints: { keeperAffinityAtMost: 0 } };
    expect(eligibleParticipants(probe, present).map((c) => c.id)).toEqual([1]);
  });

  it('keeperRomanceAtLeast is inclusive at 10', () => {
    const present = [col(1), col(2)];
    const edges = [rel(1, PLAYER_ID, 0, { romance: 10 }), rel(2, PLAYER_ID, 0, { romance: 9 })];
    expect(
      eligibleParticipants(seedNamed('lingering-look'), present, edges).map((c) => c.id),
    ).toEqual([1]);
  });

  it('strict seeds return nobody on no match; non-strict seeds fall back to everyone', () => {
    const present = [col(1), col(2)];
    expect(eligibleParticipants(seedNamed('song-from-home'), present)).toEqual([]); // strict
    expect(castParticipant(seedNamed('song-from-home'), present, 0.5)).toBeNull();
    expect(eligibleParticipants(seedNamed('confides-in-you'), present)).toHaveLength(2);
    expect(eligibleParticipants(seedNamed('payday-round'), present)).toHaveLength(2);
  });

  it('keeps the castParticipant signature for existing callers (roll consumed once, same pick)', () => {
    const present = [col(1), col(2), col(3)];
    expect(castParticipant(seedNamed('price-complaint'), present, 0.99)?.id).toBe(3);
  });
});

describe('pair conditions', () => {
  const pairSeed = (conditions: PairConditions): BeatSeed => ({
    ...seedNamed('argument-flares'),
    pairConditions: conditions,
  });
  const a = col(1);
  const b = col(2);

  it('lowAffinityAtMost uses the lower of the two directions, inclusive', () => {
    const s = pairSeed({ lowAffinityAtMost: -15 });
    expect(enumeratePairs(s, [a, b], [rel(1, 2, -15), rel(2, 1, 20)])).toHaveLength(1);
    expect(enumeratePairs(s, [a, b], [rel(1, 2, -14), rel(2, 1, 20)])).toHaveLength(0);
    expect(enumeratePairs(s, [a, b], [rel(1, 2, 20), rel(2, 1, -16)])).toHaveLength(1);
  });

  it('a missing edge counts as affinity 0 in both directions', () => {
    expect(
      enumeratePairs(pairSeed({ lowAffinityAtMost: -15 }), [a, b], [rel(1, 2, 50)]),
    ).toHaveLength(0); // min(50, missing 0) = 0
    expect(
      enumeratePairs(pairSeed({ lowAffinityAtMost: -15 }), [a, b], [rel(1, 2, -50)]),
    ).toHaveLength(1); // min(-50, missing 0) = -50
    expect(enumeratePairs(pairSeed({ lowAffinityAtMost: 0 }), [a, b], [])).toHaveLength(1);
    expect(enumeratePairs(pairSeed({ highAffinityAtLeast: 0 }), [a, b], [])).toHaveLength(1);
    expect(
      enumeratePairs(pairSeed({ highAffinityAtLeast: 1 }), [a, b], [rel(1, 2, 50)]),
    ).toHaveLength(0);
  });

  it('highAffinityAtLeast needs both directions at or above the value', () => {
    const s = pairSeed({ highAffinityAtLeast: 10 });
    expect(enumeratePairs(s, [a, b], [rel(1, 2, 10), rel(2, 1, 10)])).toHaveLength(1);
    expect(enumeratePairs(s, [a, b], [rel(1, 2, 10), rel(2, 1, 9)])).toHaveLength(0);
  });

  it('kinds reads the a->b edge (lower id first); missing means neutral', () => {
    const s = pairSeed({ kinds: ['friends', 'partners'] });
    expect(enumeratePairs(s, [a, b], [rel(1, 2, 0, { kind: 'friends' })])).toHaveLength(1);
    expect(enumeratePairs(s, [a, b], [rel(2, 1, 0, { kind: 'friends' })])).toHaveLength(0);
    expect(enumeratePairs(pairSeed({ kinds: ['neutral'] }), [a, b], [])).toHaveLength(1);
    expect(enumeratePairs(s, [a, b], [])).toHaveLength(0);
  });

  it('romanceAtLeast uses the larger direction, inclusive', () => {
    const s = pairSeed({ romanceAtLeast: 20 });
    expect(enumeratePairs(s, [a, b], [rel(2, 1, 0, { romance: 20 })])).toHaveLength(1);
    expect(enumeratePairs(s, [a, b], [rel(2, 1, 0, { romance: 19 })])).toHaveLength(0);
  });

  it('traitsAny needs at least one of the pair to have a listed trait', () => {
    const s = pairSeed({ traitsAny: ['romantic'] });
    expect(enumeratePairs(s, [a, col(2, { traits: ['romantic'] })])).toHaveLength(1);
    expect(enumeratePairs(s, [a, b])).toHaveLength(0);
  });

  it('minIntoxicationEach needs both colonists at or above the value', () => {
    const s = pairSeed({ minIntoxicationEach: 2 });
    expect(
      enumeratePairs(s, [col(1, { intoxication: 2 }), col(2, { intoxication: 2 })]),
    ).toHaveLength(1);
    expect(
      enumeratePairs(s, [col(1, { intoxication: 2 }), col(2, { intoxication: 1 })]),
    ).toHaveLength(0);
  });

  it('enumerates unordered pairs in id order regardless of input order', () => {
    const s = pairSeed({});
    const pairs = enumeratePairs(s, [col(3), col(1), col(2)]);
    expect(pairs.map(([x, y]) => [x.id, y.id])).toEqual([
      [1, 2],
      [1, 3],
      [2, 3],
    ]);
  });

  it('excludes absent colonists only through the caller (pairs are of what is passed)', () => {
    expect(enumeratePairs(pairSeed({}), [col(1)])).toEqual([]);
    expect(enumeratePairs(seedNamed('price-complaint'), [col(1), col(2)])).toEqual([]);
  });
});

describe('castPair', () => {
  const s = { ...seedNamed('card-game'), pairConditions: {} };
  const present = [col(1), col(2), col(3)];

  it('is null when no pair qualifies', () => {
    expect(castPair(s, [col(1)], 0.5)).toBeNull();
  });

  it('picks by roll over equal weights in enumeration order', () => {
    const ids = (r: number) => castPair(s, present, r)!.map((c) => c.id);
    expect(ids(0)).toEqual([1, 2]);
    expect(ids(0.4)).toEqual([1, 3]);
    expect(ids(0.99)).toEqual([2, 3]);
  });

  it('weights each pair by the product of spotlight weights', () => {
    const featured = new Map<number, FeaturedStats>([
      [1, { lastFeaturedDay: 4, featuresInLast7Days: 3 }],
    ]);
    // Weights: (1,2) and (1,3) are ~0.0833 each, (2,3) is 1; a low roll now lands on (2,3).
    expect(castPair(s, present, 0.5)!.map((c) => c.id)).toEqual([1, 3]);
    expect(castPair(s, present, 0.5, { day: 5, featured })!.map((c) => c.id)).toEqual([2, 3]);
  });

  it('is deterministic for the same state and roll', () => {
    const run = () => castPair(s, present, 0.37)!.map((c) => c.id);
    expect(run()).toEqual(run());
  });

  it('is deterministic through the seeded scheduler stream', () => {
    const pick = (seed: number) =>
      castPair(s, present, createRng(seed).next('scheduler'))!.map((c) => c.id);
    expect(pick(7)).toEqual(pick(7));
  });
});

describe('isSeedEligible: reachability across a constructed 25-colonist state', () => {
  const TRAIT_ROTATION = [['stoic'], ['gregarious'], ['romantic'], ['homesick'], ['hot_headed']];
  const colonists = Array.from({ length: 25 }, (_, i) =>
    col(i + 1, { traits: TRAIT_ROTATION[i % 5]! }),
  );
  const base: SeedEligibilityContext = {
    day: 1,
    isPayday: false,
    presentColonists: colonists,
    relationships: [],
  };

  it('a calm day-1 room (no edges, sober, cash 40) makes only the unconditional seeds eligible', () => {
    const eligible = BEAT_SEEDS.filter((s) => isSeedEligible(s, base)).map((s) => s.id);
    expect(eligible).toContain('confides-in-you');
    expect(eligible).toContain('price-complaint');
    expect(eligible).toContain('lost-comm-unit');
    expect(eligible).not.toContain('short-on-scrip');
    expect(eligible).not.toContain('payday-round');
    expect(eligible).not.toContain('health-inspector'); // minDay 3
  });

  // Each entry mutates the base room so exactly that seed's gate opens.
  const arrange: Record<string, () => SeedEligibilityContext> = {
    'confides-in-you': () => base,
    'had-too-many': () => base,
    'price-complaint': () => base,
    'short-on-scrip': () => ({
      ...base,
      presentColonists: [col(1, { cash: 3 }), ...colonists.slice(1)],
    }),
    'payday-round': () => ({ ...base, day: 7, isPayday: true }),
    'song-from-home': () => base, // homesick colonists exist in the rotation
    'warm-regular': () => ({ ...base, relationships: [rel(2, PLAYER_ID, 30)] }),
    'lingering-look': () => ({ ...base, relationships: [rel(2, PLAYER_ID, 0, { romance: 10 })] }),
    'old-grievance': () => ({ ...base, relationships: [rel(2, PLAYER_ID, -30)] }),
    'health-inspector': () => ({ ...base, day: 3 }),
    'card-game': () => base,
    'company-rep-cut': () => ({ ...base, day: 5 }),
    'cooler-failure': () => ({ ...base, day: 2 }),
    'lost-comm-unit': () => base,
    'shift-boss-noise': () => ({ ...base, day: 2 }),
    'argument-flares': () => ({
      ...base,
      relationships: [rel(1, 2, -15), rel(2, 1, -15)],
    }),
    'quiet-reconciliation': () => ({ ...base, relationships: [rel(1, 2, -5), rel(2, 1, -5)] }),
    'flirtation-across-the-bar': () => ({
      ...base,
      // 3 is romantic; 3 and 4 like each other.
      relationships: [rel(3, 4, 10), rel(4, 3, 10)],
    }),
    'old-friends-toast': () => ({
      ...base,
      relationships: [rel(1, 2, 40, { kind: 'friends' }), rel(2, 1, 40, { kind: 'friends' })],
    }),
    'arm-wrestling': () => ({
      ...base,
      presentColonists: [
        col(1, { traits: ['gregarious'], intoxication: 2 }),
        col(2, { intoxication: 2 }),
        ...colonists.slice(2),
      ],
    }),
    'rivals-sniping': () => ({
      ...base,
      relationships: [rel(1, 2, -40, { kind: 'rivals' }), rel(2, 1, -40, { kind: 'rivals' })],
    }),
  };

  it.each(BEAT_SEEDS.map((s) => s.id))('%s becomes eligible in a constructed state', (id) => {
    const seed = BEAT_SEEDS.find((s) => s.id === id)!;
    const ctx = arrange[id]!();
    expect(isSeedEligible(seed, ctx)).toBe(true);
  });

  it('covers every seed in the library', () => {
    expect(Object.keys(arrange).sort()).toEqual(BEAT_SEEDS.map((s) => s.id).sort());
  });

  it.each([
    ['payday-round', { ...base, day: 7, isPayday: false }],
    ['health-inspector', { ...base, day: 2 }],
    ['company-rep-cut', { ...base, day: 4 }],
    ['cooler-failure', { ...base, day: 1 }],
    ['argument-flares', { ...base, relationships: [rel(1, 2, -14), rel(2, 1, -14)] }],
  ])('%s is ineligible just outside its gate', (id, ctx) => {
    expect(
      isSeedEligible(
        BEAT_SEEDS.find((s) => s.id === id)!,
        ctx,
      ),
    ).toBe(false);
  });

  it('an empty room fires nothing (minPresent defaults to 1), even for cast none', () => {
    const empty = { ...base, presentColonists: [] };
    for (const s of BEAT_SEEDS) expect(isSeedEligible(s, empty), s.id).toBe(false);
  });

  it('honors an explicit minPresent', () => {
    const s: BeatSeed = { ...seedNamed('lost-comm-unit'), requires: { minPresent: 3 } };
    expect(isSeedEligible(s, { ...base, presentColonists: colonists.slice(0, 2) })).toBe(false);
    expect(isSeedEligible(s, { ...base, presentColonists: colonists.slice(0, 3) })).toBe(true);
  });

  it('single seeds cast a participant who actually matches the arranged hint', () => {
    const ctx = arrange['short-on-scrip']!();
    const seed = seedNamed('short-on-scrip');
    expect(castParticipant(seed, ctx.presentColonists, 0.9, undefined, ctx.relationships)?.id).toBe(
      1,
    );
  });
});

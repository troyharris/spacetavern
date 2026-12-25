import { describe, expect, it } from 'vitest';
import { BEAT_SEEDS } from '../content/beat-seeds.js';
import { STARTER_CAST } from '../content/starter-cast.js';
import type { SimColonist } from '../sim/types.js';
import { createRng } from '../sim/rng.js';
import {
  castParticipant,
  eligibleParticipants,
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

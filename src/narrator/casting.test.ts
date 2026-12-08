import { describe, expect, it } from 'vitest';
import { BEAT_SEEDS } from '../content/beat-seeds.js';
import { STARTER_CAST } from '../content/starter-cast.js';
import type { SimColonist } from '../sim/types.js';
import { castParticipant, eligibleParticipants, pickSeed } from './casting.js';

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

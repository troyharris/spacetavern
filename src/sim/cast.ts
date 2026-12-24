import type { Rng } from './rng.js';

// Pure archetype rolling for the 25-colonist cast (docs/03, docs/04; Phase 3 Contract 1). Roster
// data is passed in because sim/ imports nothing outside itself. All draws come from the `'cast'`
// stream in the exact order below, so the set is a deterministic function of the game seed.

export interface CastRoster {
  /** Job slots: one entry per job with its head count and inclusive wage range. */
  jobs: readonly { job: string; count: number; wageMin: number; wageMax: number }[];
  /** The closed trait list. */
  traits: readonly string[];
  /** Trait pairs that may not appear on one colonist. */
  conflictingTraitPairs: readonly (readonly [string, string])[];
  /** At least 30 authored hints; each colonist draws a distinct one. */
  hints: readonly string[];
}

export interface CastArchetype {
  id: number;
  job: string;
  age: number;
  pronouns: string;
  sociability: number;
  traits: string[];
  wageRate: number;
  cash: number;
  mood: number;
  archetypeHint: string;
}

const STREAM = 'cast';

function intIn(rng: Rng, min: number, max: number): number {
  return min + Math.floor(rng.next(STREAM) * (max - min + 1));
}

export function rollCastArchetypes(rng: Rng, roster: CastRoster): CastArchetype[] {
  const slots = roster.jobs.flatMap((entry) => Array.from({ length: entry.count }, () => entry));
  if (roster.hints.length < slots.length) {
    throw new Error('cast roster needs at least one hint per colonist');
  }

  // 1. Fisher-Yates shuffle; ids are 1..N in shuffled order.
  for (let i = slots.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next(STREAM) * (i + 1));
    [slots[i], slots[j]] = [slots[j]!, slots[i]!];
  }

  const hintPool = [...roster.hints];
  const conflicts = (chosen: readonly string[], candidate: string): boolean =>
    roster.conflictingTraitPairs.some(
      ([a, b]) =>
        (candidate === a && chosen.includes(b)) || (candidate === b && chosen.includes(a)),
    );

  return slots.map((slot, index) => {
    const age = intIn(rng, 22, 60);
    const pronounRoll = rng.next(STREAM);
    const pronouns = pronounRoll < 0.45 ? 'she/her' : pronounRoll < 0.9 ? 'he/him' : 'they/them';
    const sociability = intIn(rng, 15, 90);
    const traitCount = rng.next(STREAM) < 0.7 ? 2 : 3;
    const traitPool = [...roster.traits];
    const traits: string[] = [];
    while (traits.length < traitCount && traitPool.length > 0) {
      const pick = traitPool.splice(Math.floor(rng.next(STREAM) * traitPool.length), 1)[0]!;
      if (!conflicts(traits, pick)) traits.push(pick);
    }
    const wageRate = intIn(rng, slot.wageMin, slot.wageMax);
    const cash = intIn(rng, 20, 80);
    const mood = intIn(rng, -10, 30);
    const archetypeHint = hintPool.splice(Math.floor(rng.next(STREAM) * hintPool.length), 1)[0]!;
    return {
      id: index + 1,
      job: slot.job,
      age,
      pronouns,
      sociability,
      traits,
      wageRate,
      cash,
      mood,
      archetypeHint,
    };
  });
}

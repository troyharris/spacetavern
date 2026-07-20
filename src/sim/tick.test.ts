import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createRng } from './rng.js';
import { runTick } from './tick.js';
import type { SimColonist, SimJournalEntry, SimState } from './types.js';

// Self-contained fixture cast (sim/ may not import src/content/ — see docs/11 module
// boundaries). Mirrors src/content/starter-cast.ts in shape and values by convention only.
const GOLDEN_SEED = 1;
const EVENING_TICKS = 8;

function freshCast(): SimColonist[] {
  return [
    { id: 1, name: 'Okafor', sociability: 90, present: false, departsAfterTick: null },
    { id: 2, name: 'Dmitri', sociability: 70, present: false, departsAfterTick: null },
    { id: 3, name: 'Reyes', sociability: 55, present: false, departsAfterTick: null },
    { id: 4, name: 'Chen', sociability: 40, present: false, departsAfterTick: null },
    { id: 5, name: 'Ilsa', sociability: 25, present: false, departsAfterTick: null },
  ];
}

function freshState(): SimState {
  return { day: 1, tick: 0, colonists: freshCast() };
}

function playEvening(seed: number, ticks = EVENING_TICKS): SimJournalEntry[] {
  const rng = createRng(seed);
  let state = freshState();
  const entries: SimJournalEntry[] = [];
  for (let i = 0; i < ticks; i++) {
    const result = runTick(state, { type: 'advance' }, rng);
    state = result.state;
    entries.push(...result.entries);
  }
  return entries;
}

const goldenPath = fileURLToPath(new URL(`./golden/evening-seed-${GOLDEN_SEED}.json`, import.meta.url));

describe('runTick — golden evening', () => {
  it(`matches the blessed golden journal for seed ${GOLDEN_SEED}`, () => {
    const entries = playEvening(GOLDEN_SEED);

    if (process.env['UPDATE_GOLDEN']) {
      writeFileSync(goldenPath, JSON.stringify(entries, null, 2) + '\n');
      throw new Error('Golden journal re-blessed — review the diff before committing, then rerun tests.');
    }

    const golden = JSON.parse(readFileSync(goldenPath, 'utf-8'));
    expect(entries).toEqual(golden);
  });

  it('produces at least one arrival on tick 1 (the roadmap walking-skeleton thread)', () => {
    const rng = createRng(GOLDEN_SEED);
    const result = runTick(freshState(), { type: 'advance' }, rng);
    const arrivals = result.entries.filter((e) => e.type === 'colonist_arrived');
    expect(arrivals.length).toBeGreaterThanOrEqual(1);
  });
});

describe('runTick — determinism', () => {
  it('same seed + same actions produce identical journals across two full runs', () => {
    const first = playEvening(GOLDEN_SEED);
    const second = playEvening(GOLDEN_SEED);
    expect(first).toEqual(second);
  });

  it('does not mutate the input state', () => {
    const state = freshState();
    const snapshot = JSON.parse(JSON.stringify(state));
    const rng = createRng(GOLDEN_SEED);
    runTick(state, { type: 'advance' }, rng);
    expect(state).toEqual(snapshot);
  });
});

describe('runTick — edge cases', () => {
  it('emits no arrivals when everyone is already present', () => {
    const state: SimState = {
      day: 1,
      tick: 0,
      colonists: freshCast().map((c) => ({ ...c, present: true, departsAfterTick: 99 })),
    };
    const rng = createRng(GOLDEN_SEED);
    const result = runTick(state, { type: 'advance' }, rng);
    expect(result.entries.some((e) => e.type === 'colonist_arrived')).toBe(false);
  });

  it('a colonist departs exactly when departsAfterTick < the new tick', () => {
    const state: SimState = {
      day: 1,
      tick: 1,
      colonists: [
        { id: 1, name: 'Stays', sociability: 0, present: true, departsAfterTick: 2 },
        { id: 2, name: 'Leaves', sociability: 0, present: true, departsAfterTick: 1 },
      ],
    };
    const rng = createRng(GOLDEN_SEED);
    const result = runTick(state, { type: 'advance' }, rng); // tick -> 2

    const departed = result.entries.filter((e) => e.type === 'colonist_departed');
    expect(departed).toEqual([{ type: 'colonist_departed', colonistId: 2, name: 'Leaves' }]);

    const stays = result.state.colonists.find((c) => c.id === 1);
    const leaves = result.state.colonists.find((c) => c.id === 2);
    expect(stays?.present).toBe(true);
    expect(leaves?.present).toBe(false);
    expect(leaves?.departsAfterTick).toBeNull();
  });
});

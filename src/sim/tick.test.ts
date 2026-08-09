import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { runEndOfDay } from './endOfDay.js';
import { createRng } from './rng.js';
import { runTick } from './tick.js';
import type { SimColonist, SimJournalEntry, SimState } from './types.js';
import type { Rng } from './rng.js';

// Self-contained fixture cast (sim/ may not import src/content/ — see docs/11 module
// boundaries). Mirrors src/content/starter-cast.ts in shape and values by convention only.
const GOLDEN_SEED = 1;
const EVENING_TICKS = 8;

function freshCast(): SimColonist[] {
  return [
    {
      id: 1,
      name: 'Okafor',
      sociability: 90,
      present: false,
      departsAfterTick: null,
      job: 'hauler',
      traits: ['gregarious', 'generous'],
      mood: 20,
      cash: 45,
      intoxication: 0,
      bioFacts: [],
    },
    {
      id: 2,
      name: 'Dmitri',
      sociability: 70,
      present: false,
      departsAfterTick: null,
      job: 'welder',
      traits: ['hot_headed', 'private'],
      mood: -10,
      cash: 30,
      intoxication: 0,
      bioFacts: [],
    },
    {
      id: 3,
      name: 'Reyes',
      sociability: 55,
      present: false,
      departsAfterTick: null,
      job: 'med-tech',
      traits: ['stoic', 'dry_witted'],
      mood: 5,
      cash: 50,
      intoxication: 0,
      bioFacts: [],
    },
    {
      id: 4,
      name: 'Chen',
      sociability: 40,
      present: false,
      departsAfterTick: null,
      job: 'admin',
      traits: ['suspicious', 'private'],
      mood: -5,
      cash: 60,
      intoxication: 0,
      bioFacts: [],
    },
    {
      id: 5,
      name: 'Ilsa',
      sociability: 25,
      present: false,
      departsAfterTick: null,
      job: 'botanist',
      traits: ['homesick', 'melancholy'],
      mood: -20,
      cash: 25,
      intoxication: 0,
      bioFacts: [],
    },
  ];
}

function freshState(): SimState {
  return {
    day: 1,
    tick: 0,
    phase: 'evening',
    colonists: freshCast(),
    relationships: [],
    tavern: {
      cash: 200,
      reputation: 0,
      revenueToday: 0,
      drinksToday: 0,
      openingCash: 200,
      costOfGoodsToday: 0,
      restockSpendToday: 0,
      otherIncomeToday: 0,
      otherExpenseToday: 0,
      upkeep: 0,
      insolvencySinceDay: null,
    },
    menu: [
      {
        key: 'swill',
        name: 'cheap swill',
        displayOrder: 0,
        unitCost: 0,
        referencePrice: 0,
        price: 4,
        stock: null,
        pendingRestock: 0,
      },
    ],
    economy: { wageIndex: 1, supplyCostIndex: 1, activeShoves: [] },
  };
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
  const endOfDay = runEndOfDay(state);
  entries.push(...endOfDay.entries);
  return entries;
}

const goldenPath = fileURLToPath(
  new URL(`./golden/evening-seed-${GOLDEN_SEED}.json`, import.meta.url),
);

describe('runTick — golden evening', () => {
  it(`matches the blessed golden journal for seed ${GOLDEN_SEED} (full evening + end-of-day)`, () => {
    const entries = playEvening(GOLDEN_SEED);

    if (process.env['UPDATE_GOLDEN']) {
      writeFileSync(goldenPath, JSON.stringify(entries, null, 2) + '\n');
      throw new Error(
        'Golden journal re-blessed — review the diff before committing, then rerun tests.',
      );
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
  function arrivalRng(stayRoll: number): Rng {
    let arrivalDraw = 0;
    return {
      next(stream) {
        if (stream === 'arrivals') {
          arrivalDraw++;
          if (arrivalDraw === 1) return 0;
          if (arrivalDraw === 2) return stayRoll;
          return 1;
        }
        return 1;
      },
      positions: () => ({ arrivals: arrivalDraw }),
    };
  }

  function singleColonistState(): SimState {
    return {
      ...freshState(),
      colonists: [
        {
          id: 1,
          name: 'Visitor',
          sociability: 100,
          present: false,
          departsAfterTick: null,
          job: '',
          traits: [],
          mood: 0,
          cash: 100,
          intoxication: 0,
          bioFacts: [],
        },
      ],
    };
  }

  it('a minimum one-tick stay is present only for its arrival tick', () => {
    const rng = arrivalRng(0);
    const arrived = runTick(singleColonistState(), { type: 'advance' }, rng);
    expect(arrived.state.colonists[0]?.departsAfterTick).toBe(1);

    const departed = runTick(arrived.state, { type: 'advance' }, rng);
    expect(departed.entries).toContainEqual({
      type: 'colonist_departed',
      colonistId: 1,
      name: 'Visitor',
    });
    expect(departed.state.colonists[0]?.present).toBe(false);
  });

  it('a maximum four-tick stay remains through four ticks and leaves before the fifth', () => {
    const rng = arrivalRng(0.999999);
    let result = runTick(singleColonistState(), { type: 'advance' }, rng);
    expect(result.state.colonists[0]?.departsAfterTick).toBe(4);
    for (let tick = 2; tick <= 4; tick++) {
      result = runTick(result.state, { type: 'advance' }, rng);
      expect(result.state.colonists[0]?.present, `tick ${tick}`).toBe(true);
      expect(result.entries.some((entry) => entry.type === 'colonist_departed')).toBe(false);
    }
    result = runTick(result.state, { type: 'advance' }, rng);
    expect(result.entries).toContainEqual({
      type: 'colonist_departed',
      colonistId: 1,
      name: 'Visitor',
    });
    expect(result.state.colonists[0]?.present).toBe(false);
  });

  it('emits no arrivals when everyone is already present', () => {
    const state: SimState = {
      ...freshState(),
      colonists: freshCast().map((c) => ({ ...c, present: true, departsAfterTick: 99 })),
    };
    const rng = createRng(GOLDEN_SEED);
    const result = runTick(state, { type: 'advance' }, rng);
    expect(result.entries.some((e) => e.type === 'colonist_arrived')).toBe(false);
  });

  it('a colonist departs exactly when departsAfterTick < the new tick', () => {
    const state: SimState = {
      ...freshState(),
      tick: 1,
      colonists: [
        {
          id: 1,
          name: 'Stays',
          sociability: 0,
          present: true,
          departsAfterTick: 2,
          job: '',
          traits: [],
          mood: 0,
          cash: 100,
          intoxication: 0,
          bioFacts: [],
        },
        {
          id: 2,
          name: 'Leaves',
          sociability: 0,
          present: true,
          departsAfterTick: 1,
          job: '',
          traits: [],
          mood: 0,
          cash: 100,
          intoxication: 0,
          bioFacts: [],
        },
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

  it('does not let a departing colonist re-enter during the same tick', () => {
    const state: SimState = {
      ...singleColonistState(),
      tick: 1,
      colonists: [
        {
          ...singleColonistState().colonists[0]!,
          present: true,
          departsAfterTick: 1,
        },
      ],
    };
    let arrivalDraws = 0;
    const rng: Rng = {
      next: (stream) => {
        if (stream === 'arrivals') arrivalDraws++;
        return 0;
      },
      positions: () => ({ arrivals: arrivalDraws }),
    };

    const result = runTick(state, { type: 'advance' }, rng);

    expect(result.entries).toContainEqual({
      type: 'colonist_departed',
      colonistId: 1,
      name: 'Visitor',
    });
    expect(result.entries.some((entry) => entry.type === 'colonist_arrived')).toBe(false);
    expect(result.state.colonists[0]?.present).toBe(false);
    expect(arrivalDraws).toBe(0);
  });

  it('a broke present colonist never orders a drink', () => {
    const state: SimState = {
      ...freshState(),
      tick: 1,
      colonists: [
        {
          id: 1,
          name: 'Broke',
          sociability: 0,
          present: true,
          departsAfterTick: 8,
          job: '',
          traits: [],
          mood: 50,
          cash: 0,
          intoxication: 0,
          bioFacts: [],
        },
      ],
    };
    const rng = createRng(GOLDEN_SEED);
    const result = runTick(state, { type: 'advance' }, rng);
    expect(result.entries.some((e) => e.type === 'drink_ordered')).toBe(false);
    expect(result.state.colonists[0]?.cash).toBe(0);
  });
});

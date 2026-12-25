import { describe, expect, it } from 'vitest';
import { runEndOfDay } from './endOfDay.js';
import { createRng } from './rng.js';
import { runTick } from './tick.js';
import type { SimColonist, SimJournalEntry, SimState } from './types.js';

// Property/invariant tests (docs/13 layer 1) run across many seeds: money conservation, no
// negative cash, clamps hold, presence coherence, and determinism/resume. Self-contained
// fixture cast — sim/ may not import src/content/ (docs/11).

const EVENING_TICKS = 8;
const SEED_COUNT = 50;

const finiteMenu = () => [
  {
    key: 'swill',
    name: 'cheap swill',
    displayOrder: 0,
    unitCost: 2,
    referencePrice: 4,
    price: 4,
    stock: 24,
    pendingRestock: 0,
  },
  {
    key: 'lager',
    name: 'standard lager',
    displayOrder: 1,
    unitCost: 3,
    referencePrice: 6,
    price: 6,
    stock: 16,
    pendingRestock: 0,
  },
  {
    key: 'imported_spirit',
    name: 'imported spirit',
    displayOrder: 2,
    unitCost: 6,
    referencePrice: 10,
    price: 10,
    stock: 8,
    pendingRestock: 0,
  },
];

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
      status: 'active' as const,
      presentTicksToday: [],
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
      status: 'active' as const,
      presentTicksToday: [],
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
      status: 'active' as const,
      presentTicksToday: [],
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
      status: 'active' as const,
      presentTicksToday: [],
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
      status: 'active' as const,
      presentTicksToday: [],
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
      beatBudgetToday: 3,
      cash: 200,
      reputation: 0,
      revenueToday: 0,
      drinksToday: 0,
      openingCash: 200,
      costOfGoodsToday: 0,
      restockSpendToday: 0,
      otherIncomeToday: 0,
      otherExpenseToday: 0,
      upkeep: 18,
      insolvencySinceDay: null,
      unpromptedActionsToday: 0,
    },
    menu: finiteMenu(),
    economy: { colonyEventHistory: [], wageIndex: 1, supplyCostIndex: 1, activeShoves: [] },
  };
}

function totalCash(state: SimState): number {
  return state.tavern.cash + state.colonists.reduce((sum, c) => sum + c.cash, 0);
}

function playFullEvening(seed: number): { entries: SimJournalEntry[]; states: SimState[] } {
  const rng = createRng(seed);
  let state = freshState();
  const entries: SimJournalEntry[] = [];
  const states: SimState[] = [state];
  for (let i = 0; i < EVENING_TICKS; i++) {
    const result = runTick(state, { type: 'advance' }, rng);
    state = result.state;
    entries.push(...result.entries);
    states.push(state);
  }
  const endOfDay = runEndOfDay(state, createRng(1));
  entries.push(...endOfDay.entries);
  states.push(endOfDay.state);
  return { entries, states };
}

describe('sim invariants (property tests across many seeds)', () => {
  for (let seed = 1; seed <= SEED_COUNT; seed++) {
    it(`seed ${seed}: visible money plus the upkeep sink is conserved`, () => {
      const { states } = playFullEvening(seed);
      const before = totalCash(states[0]!);
      const after = totalCash(states.at(-1)!);
      expect(after + states[0]!.tavern.upkeep).toBe(before);
    });

    it(`seed ${seed}: no colonist cash ever goes negative`, () => {
      const { states } = playFullEvening(seed);
      for (const state of states) {
        for (const c of state.colonists) {
          expect(c.cash).toBeGreaterThanOrEqual(0);
        }
      }
    });

    it(`seed ${seed}: stock never goes negative`, () => {
      const { states } = playFullEvening(seed);
      for (const state of states) {
        for (const item of state.menu) {
          expect(item.stock).not.toBeNull();
          expect(item.stock).toBeGreaterThanOrEqual(0);
        }
      }
    });

    it(`seed ${seed}: mood stays within [-100, 100] and intoxication within [0, 5]`, () => {
      const { states } = playFullEvening(seed);
      for (const state of states) {
        for (const c of state.colonists) {
          expect(c.mood).toBeGreaterThanOrEqual(-100);
          expect(c.mood).toBeLessThanOrEqual(100);
          expect(c.intoxication).toBeGreaterThanOrEqual(0);
          expect(c.intoxication).toBeLessThanOrEqual(5);
        }
      }
    });

    it(`seed ${seed}: nobody orders a drink while absent`, () => {
      const { entries } = playFullEvening(seed);
      const present = new Set<number>();
      for (const e of entries) {
        if (e.type === 'colonist_arrived') present.add(e.colonistId);
        if (e.type === 'colonist_departed') present.delete(e.colonistId);
        if (e.type === 'drink_ordered') expect(present.has(e.colonistId)).toBe(true);
      }
    });

    it(`seed ${seed}: identical journal across two full runs`, () => {
      const first = playFullEvening(seed).entries;
      const second = playFullEvening(seed).entries;
      expect(first).toEqual(second);
    });
  }

  it('resuming from persisted rngPositions at every tick boundary reproduces the unbroken run', () => {
    const seed = 7;
    const unbroken = playFullEvening(seed).entries;

    for (let splitAt = 1; splitAt < EVENING_TICKS; splitAt++) {
      const rngA = createRng(seed);
      let state = freshState();
      const entries: SimJournalEntry[] = [];
      for (let i = 0; i < splitAt; i++) {
        const result = runTick(state, { type: 'advance' }, rngA);
        state = result.state;
        entries.push(...result.entries);
      }
      const positions = rngA.positions();

      const rngB = createRng(seed, positions);
      for (let i = splitAt; i < EVENING_TICKS; i++) {
        const result = runTick(state, { type: 'advance' }, rngB);
        state = result.state;
        entries.push(...result.entries);
      }
      const endOfDay = runEndOfDay(state, createRng(1));
      entries.push(...endOfDay.entries);

      expect(entries).toEqual(unbroken);
    }
  });
});

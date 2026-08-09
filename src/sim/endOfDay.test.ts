import { describe, expect, it } from 'vitest';
import { runEndOfDay } from './endOfDay.js';
import type { SimState } from './types.js';

function stateWith(overrides: Partial<SimState>): SimState {
  return {
    day: 1,
    tick: 8,
    phase: 'evening',
    colonists: [
      {
        id: 1,
        name: 'Okafor',
        sociability: 90,
        present: true,
        departsAfterTick: 12,
        job: 'hauler',
        traits: [],
        mood: 40,
        cash: 20,
        intoxication: 3,
        bioFacts: [],
      },
      {
        id: 2,
        name: 'Dmitri',
        sociability: 70,
        present: false,
        departsAfterTick: null,
        job: 'welder',
        traits: [],
        mood: -40,
        cash: 10,
        intoxication: 0,
        bioFacts: [],
      },
    ],
    relationships: [],
    tavern: {
      cash: 240,
      reputation: 0,
      revenueToday: 40,
      drinksToday: 10,
      openingCash: 0,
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
    ...overrides,
  };
}

describe('runEndOfDay', () => {
  it('sends every present colonist home and resets intoxication', () => {
    const result = runEndOfDay(stateWith({}));

    const okafor = result.state.colonists.find((c) => c.id === 1);
    expect(okafor?.present).toBe(false);
    expect(okafor?.departsAfterTick).toBeNull();
    expect(okafor?.intoxication).toBe(0);

    const dmitri = result.state.colonists.find((c) => c.id === 2);
    expect(dmitri?.intoxication).toBe(0);

    expect(result.entries).toContainEqual({
      type: 'colonist_departed',
      colonistId: 1,
      name: 'Okafor',
    });
    expect(result.entries.some((e) => e.type === 'colonist_departed' && e.colonistId === 2)).toBe(
      false,
    );
  });

  it('relaxes mood toward zero without crossing it', () => {
    const result = runEndOfDay(stateWith({}));
    const okafor = result.state.colonists.find((c) => c.id === 1);
    const dmitri = result.state.colonists.find((c) => c.id === 2);
    expect(okafor?.mood).toBe(30); // 40 * 0.75
    expect(dmitri?.mood).toBe(-30); // -40 * 0.75
  });

  it('rolls the day counter and resets daily tavern tallies', () => {
    const result = runEndOfDay(stateWith({}));
    expect(result.state.day).toBe(2);
    expect(result.state.tick).toBe(0);
    expect(result.state.phase).toBe('closed');
    expect(result.state.tavern.revenueToday).toBe(0);
    expect(result.state.tavern.drinksToday).toBe(0);
    expect(result.state.tavern.cash).toBe(240); // carries over, only the daily tallies reset
  });

  it('emits a day_completed entry with the closing day tallies', () => {
    const result = runEndOfDay(stateWith({}));
    expect(result.entries).toContainEqual({
      type: 'day_completed',
      day: 1,
      drinksSold: 10,
      revenue: 40,
    });
  });

  it('does not mutate the input state', () => {
    const state = stateWith({});
    const snapshot = JSON.parse(JSON.stringify(state));
    runEndOfDay(state);
    expect(state).toEqual(snapshot);
  });
});

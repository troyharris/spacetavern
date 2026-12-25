import { describe, expect, it } from 'vitest';
import { UNPROMPTED_ACTIONS_PER_EVENING } from './tuning.js';
import type { SimState } from './types.js';
import { beginUnpromptedAction } from './unprompted.js';

function stateWithCount(count: number): SimState {
  return {
    day: 1,
    tick: 2,
    phase: 'evening',
    colonists: [],
    relationships: [],
    tavern: {
      beatBudgetToday: 3,
      cash: 100,
      reputation: 0,
      revenueToday: 0,
      drinksToday: 0,
      openingCash: 100,
      costOfGoodsToday: 0,
      restockSpendToday: 0,
      otherIncomeToday: 0,
      otherExpenseToday: 0,
      upkeep: 18,
      insolvencySinceDay: null,
      unpromptedActionsToday: count,
    },
    menu: [],
    economy: { colonyEventHistory: [], wageIndex: 1, supplyCostIndex: 1, activeShoves: [] },
  };
}

describe('beginUnpromptedAction', () => {
  it('counts actions 1..6 as within the cap and 7+ as over it', () => {
    let state = stateWithCount(0);
    for (let n = 1; n <= UNPROMPTED_ACTIONS_PER_EVENING + 2; n++) {
      const result = beginUnpromptedAction(state);
      expect(result.state.tavern.unpromptedActionsToday).toBe(n);
      expect(result.withinCap).toBe(n <= UNPROMPTED_ACTIONS_PER_EVENING);
      state = result.state;
    }
  });

  it('never mutates its input', () => {
    const input = stateWithCount(2);
    const frozen = JSON.stringify(input);
    beginUnpromptedAction(input);
    expect(JSON.stringify(input)).toBe(frozen);
  });
});

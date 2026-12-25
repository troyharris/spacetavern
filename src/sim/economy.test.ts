import { describe, expect, it } from 'vitest';
import {
  applyEconomyShove,
  economyForDay,
  effectiveIndex,
  isPayday,
  nextPaydayDay,
  paydayAmount,
  payWages,
  shoveContribution,
} from './economy.js';
import { runEndOfDay } from './endOfDay.js';
import { createRng } from './rng.js';
import { effectiveRestockUnitCost, openManagedDay } from './management.js';
import type { SimColonist, SimEconomyShove, SimState } from './types.js';

function colonist(id: number, wageRate: number | undefined, cash = 10): SimColonist {
  return {
    id,
    name: `C${id}`,
    sociability: 50,
    present: false,
    departsAfterTick: null,
    job: 'hauler',
    traits: [],
    mood: 0,
    cash,
    intoxication: 0,
    status: 'active' as const,
    presentTicksToday: [],
    bioFacts: [],
    ...(wageRate === undefined ? {} : { wageRate }),
  };
}

function baseState(overrides: Partial<SimState> = {}): SimState {
  return {
    day: 1,
    tick: 12,
    phase: 'evening',
    colonists: [colonist(1, 18), colonist(2, 17), colonist(3, undefined)],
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
      unpromptedActionsToday: 0,
    },
    menu: [
      {
        key: 'lager',
        name: 'standard lager',
        displayOrder: 1,
        unitCost: 3,
        referencePrice: 6,
        price: 6,
        stock: 10,
        pendingRestock: 5,
      },
    ],
    economy: { colonyEventHistory: [], wageIndex: 1, supplyCostIndex: 1, activeShoves: [] },
    ...overrides,
  };
}

const shove = (over: Partial<SimEconomyShove> = {}): SimEconomyShove => ({
  id: 's1',
  index: 'supply_cost',
  amount: 0.3,
  startDay: 1,
  decayDays: 10,
  ...over,
});

describe('payday calendar and amounts', () => {
  it('is a payday only on multiples of seven', () => {
    expect([0, 1, 6, 7, 8, 13, 14, 21].map(isPayday)).toEqual([
      false,
      false,
      false,
      true,
      false,
      false,
      true,
      true,
    ]);
    expect([1, 7, 8, 14, 15].map(nextPaydayDay)).toEqual([7, 7, 14, 14, 21]);
  });

  it('rounds to whole scrip', () => {
    expect(paydayAmount(18, 1)).toBe(126);
    expect(paydayAmount(17, 0.7)).toBe(83); // 83.3
    expect(paydayAmount(16, 1.253)).toBe(140); // 140.336
    expect(paydayAmount(3, 0.5)).toBe(11); // 10.5 rounds up
  });

  it('pays only colonists with a wage rate, without touching tavern cash', () => {
    const wages = payWages(baseState().colonists, 1);
    expect(wages.payments).toEqual([
      { colonistId: 1, amount: 126 },
      { colonistId: 2, amount: 119 },
    ]);
    expect(wages.total).toBe(245);
    expect(wages.colonists.map((c) => c.cash)).toEqual([136, 129, 10]);
  });
});

describe('end-of-day paydays', () => {
  it('does not pay on Day 6 or 8 but pays on Days 7 and 14 as external inflow', () => {
    for (const day of [6, 8]) {
      const result = runEndOfDay(baseState({ day }), createRng(1));
      expect(result.ledger.paydayTotal).toBe(0);
      expect(result.entries.some((e) => e.type === 'wages_paid')).toBe(false);
      expect(result.state.colonists.map((c) => c.cash)).toEqual([10, 10, 10]);
    }
    for (const day of [7, 14]) {
      const result = runEndOfDay(baseState({ day }), createRng(1));
      expect(result.ledger.paydayTotal).toBe(245);
      expect(result.state.colonists.map((c) => c.cash)).toEqual([136, 129, 10]);
      expect(result.state.tavern.cash).toBe(82); // 100 - upkeep only; wages never reduce it
      expect(result.ledger.closingCash).toBe(
        result.ledger.openingCash +
          result.ledger.salesRevenue +
          result.ledger.otherIncome -
          result.ledger.restockSpend -
          result.ledger.upkeep -
          result.ledger.otherExpense +
          0,
      );
      expect(result.entries).toContainEqual({
        type: 'wages_paid',
        day,
        wageIndex: 1,
        payments: [
          { colonistId: 1, amount: 126 },
          { colonistId: 2, amount: 119 },
        ],
        total: 245,
      });
    }
  });

  it("pays with the closing day's wage index, not the next day's decayed index", () => {
    const economy = {
      wageIndex: 0.7,
      supplyCostIndex: 1,
      colonyEventHistory: [],
      activeShoves: [shove({ id: 'w', index: 'wage', amount: -0.3, startDay: 7, decayDays: 10 })],
    };
    const result = runEndOfDay(baseState({ day: 7, economy }), createRng(1));
    expect(result.ledger.wageIndex).toBe(0.7);
    expect(result.ledger.paydayTotal).toBe(paydayAmount(18, 0.7) + paydayAmount(17, 0.7));
    expect(result.state.economy.wageIndex).toBe(0.73); // Day 8: 1 - 0.3 * 0.9
  });
});

describe('shove contribution, indices, clamp, expiry', () => {
  it('decays linearly to zero over decayDays', () => {
    const s = shove({ amount: 0.2, startDay: 5, decayDays: 4 });
    const values = [5, 6, 7, 8, 9, 10].map((d) => shoveContribution(s, d));
    [0.2, 0.15, 0.1, 0.05, 0, 0].forEach((v, i) => expect(values[i]).toBeCloseTo(v, 12));
  });

  it('sums overlapping positive and negative shoves on the same index before clamping', () => {
    const shoves = [
      shove({ id: 'a', amount: 0.3, decayDays: 10 }),
      shove({ id: 'b', amount: -0.2, decayDays: 5, startDay: 1 }),
    ];
    expect(effectiveIndex('supply_cost', shoves, 1)).toBe(1.1);
    expect(effectiveIndex('supply_cost', shoves, 3)).toBe(1.12); // 0.24 - 0.12
    expect(effectiveIndex('wage', shoves, 1)).toBe(1);
  });

  it('clamps to the documented bounds and rounds to three decimals', () => {
    const many = (index: 'wage' | 'supply_cost', amount: number) =>
      Array.from({ length: 8 }, (_, i) => shove({ id: `x${i}`, index, amount }));
    expect(effectiveIndex('wage', many('wage', 0.3), 1)).toBe(1.5);
    expect(effectiveIndex('wage', many('wage', -0.3), 1)).toBe(0.5);
    expect(effectiveIndex('supply_cost', many('supply_cost', 0.3), 1)).toBe(2);
    expect(effectiveIndex('supply_cost', many('supply_cost', -0.3), 1)).toBe(0.5);
    expect(effectiveIndex('supply_cost', [shove({ amount: 0.1, decayDays: 3 })], 2)).toBe(1.067);
  });

  it('expires a shove exactly when its contribution reaches zero', () => {
    const s = shove({ startDay: 15, decayDays: 10 });
    const day24 = economyForDay([s], 24);
    expect(day24.expiredShoveIds).toEqual([]);
    expect(day24.economy.supplyCostIndex).toBe(1.03);
    const day25 = economyForDay([s], 25);
    expect(day25.expiredShoveIds).toEqual(['s1']);
    expect(day25.economy.activeShoves).toEqual([]);
    expect(day25.economy.supplyCostIndex).toBe(1);
  });
});

describe('applyEconomyShove', () => {
  it('applies immediately to the named index only and journals it', () => {
    const result = applyEconomyShove(
      baseState({ day: 15, phase: 'closed' }),
      shove({ startDay: 15 }),
    );
    if (!result.ok) throw new Error(result.reason);
    expect(result.state.economy.supplyCostIndex).toBe(1.3);
    expect(result.state.economy.wageIndex).toBe(1);
    expect(result.state.economy.activeShoves).toEqual([shove({ startDay: 15 })]);
    expect(result.entries).toEqual([{ type: 'economy_shove_applied', ...shove({ startDay: 15 }) }]);
  });

  it('does not mutate its input', () => {
    const state = baseState({ day: 15 });
    const frozen = JSON.stringify(state);
    applyEconomyShove(state, shove({ startDay: 15 }));
    expect(JSON.stringify(state)).toBe(frozen);
  });

  it('rejects invalid shoves', () => {
    const state = baseState({ day: 15 });
    const reason = (over: Partial<SimEconomyShove>) => {
      const r = applyEconomyShove(state, shove({ startDay: 15, ...over }));
      return r.ok ? 'ok' : r.reason;
    };
    expect(reason({ id: '' })).toBe('invalid_id');
    expect(reason({ amount: 0.31 })).toBe('invalid_amount');
    expect(reason({ amount: -0.31 })).toBe('invalid_amount');
    expect(reason({ amount: Number.NaN })).toBe('invalid_amount');
    expect(reason({ decayDays: 0 })).toBe('invalid_decay_days');
    expect(reason({ decayDays: 31 })).toBe('invalid_decay_days');
    expect(reason({ decayDays: 2.5 })).toBe('invalid_decay_days');
    expect(reason({ startDay: 14 })).toBe('invalid_start_day');
    expect(reason({ startDay: 16 })).toBe('invalid_start_day');
    expect(reason({ index: 'bogus' as never })).toBe('invalid_index');
    expect(reason({ amount: 0.3, decayDays: 30 })).toBe('ok');
  });

  it('rejects a duplicate id', () => {
    const first = applyEconomyShove(baseState({ day: 15 }), shove({ startDay: 15 }));
    if (!first.ok) throw new Error(first.reason);
    expect(applyEconomyShove(first.state, shove({ startDay: 15 }))).toEqual({
      ok: false,
      reason: 'duplicate_id',
    });
  });
});

describe('next-day update ordering', () => {
  it('a shove applied on Day D is full strength on D and decayed one step on D+1', () => {
    const applied = applyEconomyShove(
      baseState({ day: 15, phase: 'closed' }),
      shove({ startDay: 15, decayDays: 10 }),
    );
    if (!applied.ok) throw new Error(applied.reason);
    expect(applied.state.economy.supplyCostIndex).toBe(1.3); // same day: immediate, undecayed

    const closed = runEndOfDay({ ...applied.state, phase: 'evening', tick: 12 }, createRng(1));
    expect(closed.ledger.supplyCostIndex).toBe(1.3); // Day 15's ledger keeps the day's index
    expect(closed.state.day).toBe(16);
    expect(closed.state.economy.supplyCostIndex).toBe(1.27); // next day: 1 + 0.3 * 0.9
    expect(closed.entries).toContainEqual({
      type: 'economy_indices_updated',
      day: 16,
      wageIndex: 1,
      supplyCostIndex: 1.27,
      expiredShoveIds: [],
    });
  });

  it('journals expiry and returns to exactly 1.0', () => {
    const state = baseState({
      day: 24,
      economy: {
        colonyEventHistory: [],
        wageIndex: 1,
        supplyCostIndex: 1.03,
        activeShoves: [shove({ startDay: 15 })],
      },
    });
    const closed = runEndOfDay(state, createRng(1));
    expect(closed.state.economy).toEqual({
      wageIndex: 1,
      supplyCostIndex: 1,
      activeShoves: [],
      colonyEventHistory: [],
    });
    expect(closed.entries).toContainEqual({
      type: 'economy_indices_updated',
      day: 25,
      wageIndex: 1,
      supplyCostIndex: 1,
      expiredShoveIds: ['s1'],
    });
  });

  it('emits no indices entry when nothing changes', () => {
    const closed = runEndOfDay(baseState(), createRng(1));
    expect(closed.entries.some((e) => e.type === 'economy_indices_updated')).toBe(false);
  });

  it('is deterministic', () => {
    const state = baseState({
      day: 14,
      economy: {
        colonyEventHistory: [],
        wageIndex: 0.8,
        supplyCostIndex: 1.2,
        activeShoves: [shove({ startDay: 10 })],
      },
    });
    expect(runEndOfDay(state, createRng(1))).toEqual(runEndOfDay(state, createRng(1)));
  });
});

describe('supply index drives restock quotes and receipt', () => {
  it('quotes before and after decay', () => {
    const item = baseState().menu[0]!;
    const s = shove({ amount: 0.3, startDay: 15, decayDays: 10 });
    // unitCost 3: 3*1.3 = 3.9 -> 4; Day 16 index 1.27 -> 3.81 -> 4; Day 20 1.15 -> 3.45 -> 3
    expect(effectiveRestockUnitCost(item, economyForDay([s], 15).economy.supplyCostIndex)).toBe(4);
    expect(effectiveRestockUnitCost(item, economyForDay([s], 16).economy.supplyCostIndex)).toBe(4);
    expect(effectiveRestockUnitCost(item, economyForDay([s], 20).economy.supplyCostIndex)).toBe(3);
    expect(effectiveRestockUnitCost(item, economyForDay([s], 25).economy.supplyCostIndex)).toBe(3);
  });

  it('charges receipt at the current supply index', () => {
    const state = baseState({
      day: 15,
      phase: 'closed',
      economy: {
        colonyEventHistory: [],
        wageIndex: 1,
        supplyCostIndex: 1.3,
        activeShoves: [shove({ startDay: 15 })],
      },
    });
    const opened = openManagedDay(state);
    if (!opened.ok) throw new Error(opened.reason);
    expect(opened.state.tavern.cash).toBe(100 - 5 * 4);
  });
});

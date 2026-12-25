import { describe, expect, it } from 'vitest';
import { runEndOfDay } from './endOfDay.js';
import { createRng } from './rng.js';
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
        traits: [],
        mood: -40,
        cash: 10,
        intoxication: 0,
        status: 'active' as const,
        presentTicksToday: [],
        bioFacts: [],
      },
    ],
    relationships: [],
    tavern: {
      beatBudgetToday: 3,
      cash: 240,
      reputation: 0,
      revenueToday: 40,
      drinksToday: 10,
      openingCash: 200,
      costOfGoodsToday: 12,
      restockSpendToday: 0,
      otherIncomeToday: 0,
      otherExpenseToday: 0,
      upkeep: 0,
      insolvencySinceDay: null,
      unpromptedActionsToday: 0,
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
    economy: { colonyEventHistory: [], wageIndex: 1, supplyCostIndex: 1, activeShoves: [] },
    ...overrides,
  };
}

describe('runEndOfDay', () => {
  it('resets the unprompted-action counter', () => {
    const base = stateWith({});
    const state = stateWith({ tavern: { ...base.tavern, unpromptedActionsToday: 5 } });
    expect(runEndOfDay(state, createRng(1)).state.tavern.unpromptedActionsToday).toBe(0);
  });

  it('sends every present colonist home and resets intoxication', () => {
    const result = runEndOfDay(stateWith({}), createRng(1));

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
    // r = 0.5 makes the off-screen mood swing exactly 0, isolating the relax.
    const result = runEndOfDay(stateWith({}), { next: () => 0.5, positions: () => ({}) });
    const okafor = result.state.colonists.find((c) => c.id === 1);
    const dmitri = result.state.colonists.find((c) => c.id === 2);
    expect(okafor?.mood).toBe(30); // 40 * 0.75
    expect(dmitri?.mood).toBe(-30); // -40 * 0.75
  });

  it('rolls the day counter and resets every daily tavern tally', () => {
    const result = runEndOfDay(stateWith({}), createRng(1));
    expect(result.state.day).toBe(2);
    expect(result.state.tick).toBe(0);
    expect(result.state.phase).toBe('closed');
    expect(result.state.tavern.revenueToday).toBe(0);
    expect(result.state.tavern.drinksToday).toBe(0);
    expect(result.state.tavern.costOfGoodsToday).toBe(0);
    expect(result.state.tavern.restockSpendToday).toBe(0);
    expect(result.state.tavern.otherIncomeToday).toBe(0);
    expect(result.state.tavern.otherExpenseToday).toBe(0);
    expect(result.state.tavern.cash).toBe(240); // carries over, only the daily tallies reset
    expect(result.state.tavern.openingCash).toBe(240);
  });

  it('returns and journals a complete immutable ledger closure', () => {
    const result = runEndOfDay(stateWith({}), createRng(1));
    const ledger = {
      day: 1,
      openingCash: 200,
      salesRevenue: 40,
      drinksSold: 10,
      costOfGoods: 12,
      restockSpend: 0,
      upkeep: 0,
      otherIncome: 0,
      otherExpense: 0,
      closingCash: 240,
      wageIndex: 1,
      supplyCostIndex: 1,
      paydayTotal: 0,
    };
    expect(result.ledger).toEqual(ledger);
    expect(result.entries).toContainEqual({ type: 'day_ledger_closed', ...ledger });
    expect(result.entries).toContainEqual({ type: 'upkeep_paid', day: 1, amount: 0 });
  });

  it('charges upkeep once and satisfies the cash accounting identity', () => {
    const result = runEndOfDay(
      stateWith({
        tavern: {
          ...stateWith({}).tavern,
          cash: 230,
          openingCash: 200,
          revenueToday: 40,
          restockSpendToday: 7,
          otherIncomeToday: 3,
          otherExpenseToday: 6,
          upkeep: 18,
        },
      }),
      createRng(1),
    );

    expect(result.ledger.closingCash).toBe(212);
    expect(result.ledger.closingCash).toBe(
      result.ledger.openingCash +
        result.ledger.salesRevenue +
        result.ledger.otherIncome -
        result.ledger.restockSpend -
        result.ledger.upkeep -
        result.ledger.otherExpense,
    );
    expect(result.state.tavern.cash).toBe(212);
    expect(result.entries).toContainEqual({ type: 'upkeep_paid', day: 1, amount: 18 });
  });

  it('does not mutate the input state', () => {
    const state = stateWith({});
    const snapshot = JSON.parse(JSON.stringify(state));
    runEndOfDay(state, createRng(1));
    expect(state).toEqual(snapshot);
  });

  describe('exact ledgers and the cash identity', () => {
    const base = stateWith({}).tavern;
    const cases: {
      name: string;
      tavern: Partial<typeof base>;
      expected: Record<string, number>;
    }[] = [
      {
        name: 'sales only',
        tavern: {
          cash: 230,
          openingCash: 200,
          revenueToday: 30,
          drinksToday: 6,
          costOfGoodsToday: 12,
        },
        expected: {
          salesRevenue: 30,
          drinksSold: 6,
          costOfGoods: 12,
          restockSpend: 0,
          upkeep: 0,
          closingCash: 230,
        },
      },
      {
        name: 'no sales, upkeep only',
        tavern: {
          cash: 200,
          openingCash: 200,
          revenueToday: 0,
          drinksToday: 0,
          costOfGoodsToday: 0,
          upkeep: 18,
        },
        expected: {
          salesRevenue: 0,
          drinksSold: 0,
          costOfGoods: 0,
          restockSpend: 0,
          upkeep: 18,
          closingCash: 182,
        },
      },
      {
        name: 'restock day',
        tavern: {
          cash: 180,
          openingCash: 200,
          revenueToday: 20,
          drinksToday: 5,
          costOfGoodsToday: 10,
          restockSpendToday: 40,
          upkeep: 18,
        },
        expected: {
          salesRevenue: 20,
          costOfGoods: 10,
          restockSpend: 40,
          upkeep: 18,
          closingCash: 162,
        },
      },
      {
        name: 'other income and expense',
        tavern: {
          cash: 205,
          openingCash: 200,
          revenueToday: 0,
          drinksToday: 0,
          costOfGoodsToday: 0,
          otherIncomeToday: 15,
          otherExpenseToday: 10,
          upkeep: 18,
        },
        expected: { otherIncome: 15, otherExpense: 10, upkeep: 18, closingCash: 187 },
      },
    ];

    it.each(cases)('$name', ({ tavern, expected }) => {
      const result = runEndOfDay(stateWith({ tavern: { ...base, ...tavern } }), createRng(1));
      expect(result.ledger).toMatchObject(expected);
      const l = result.ledger;
      expect(l.closingCash).toBe(
        l.openingCash + l.salesRevenue + l.otherIncome - l.restockSpend - l.upkeep - l.otherExpense,
      );
      expect(result.state.tavern.cash).toBe(l.closingCash);
      expect(result.state.tavern.openingCash).toBe(l.closingCash);
      expect(result.state.tavern).toMatchObject({
        revenueToday: 0,
        drinksToday: 0,
        costOfGoodsToday: 0,
        restockSpendToday: 0,
        otherIncomeToday: 0,
        otherExpenseToday: 0,
      });
    });
  });
});

describe('insolvency timeline (docs/06)', () => {
  function closeWith(cash: number, since: number | null, day = 1) {
    const base = stateWith({ day });
    return runEndOfDay(
      {
        ...base,
        tavern: { ...base.tavern, cash, upkeep: 0, insolvencySinceDay: since },
      },
      createRng(1),
    );
  }

  it('treats exactly zero closing cash as solvent', () => {
    const result = closeWith(0, null);
    expect(result.ledger.closingCash).toBe(0);
    expect(result.state.tavern.insolvencySinceDay).toBeNull();
    expect(result.ending).toBeNull();
    expect(result.entries.some((e) => e.type.startsWith('insolvency'))).toBe(false);
  });

  it('starts insolvency on the first negative close with three recovery days', () => {
    const result = closeWith(-1, null, 5);
    expect(result.state.tavern.insolvencySinceDay).toBe(5);
    expect(result.ending).toBeNull();
    expect(result.entries).toContainEqual({
      type: 'insolvency_started',
      day: 5,
      cash: -1,
      recoveryDays: 3,
    });
  });

  it.each([
    [6, 2],
    [7, 1],
  ])('warns on Day %i with %i recovery days remaining', (day, remaining) => {
    const result = closeWith(-10, 5, day);
    expect(result.state.tavern.insolvencySinceDay).toBe(5);
    expect(result.ending).toBeNull();
    expect(result.entries).toContainEqual({
      type: 'insolvency_warning',
      day,
      cash: -10,
      recoveryDays: remaining,
    });
  });

  it('recovers on the last allowed day (D+2) with a nonnegative close', () => {
    const result = closeWith(0, 5, 7);
    expect(result.state.tavern.insolvencySinceDay).toBeNull();
    expect(result.ending).toBeNull();
    expect(result.entries).toContainEqual({ type: 'solvency_restored', day: 7, cash: 0 });
  });

  it('declares bankruptcy only on D+3 and finishes on that closed day', () => {
    const result = closeWith(-3, 5, 8);
    expect(result.ending).toEqual({ reason: 'bankruptcy', day: 8 });
    expect(result.state.phase).toBe('closed');
    expect(result.state.day).toBe(9);
    expect(result.entries).toContainEqual({
      type: 'bankruptcy_declared',
      day: 8,
      cash: -3,
      insolvencySinceDay: 5,
    });
  });

  it('a nonnegative close on D+3 recovers instead of bankrupting', () => {
    const result = closeWith(0, 5, 8);
    expect(result.ending).toBeNull();
    expect(result.entries.map((e) => e.type)).toContain('solvency_restored');
  });

  it('evaluates solvency after upkeep', () => {
    const base = stateWith({});
    const result = runEndOfDay(
      { ...base, tavern: { ...base.tavern, cash: 10, upkeep: 18 } },
      createRng(1),
    );
    expect(result.ledger.closingCash).toBe(-8);
    expect(result.state.tavern.insolvencySinceDay).toBe(1);
  });

  it('does not mutate its input', () => {
    const base = stateWith({});
    const input = { ...base, tavern: { ...base.tavern, cash: -5 } };
    const before = JSON.stringify(input);
    runEndOfDay(input, createRng(1));
    expect(JSON.stringify(input)).toBe(before);
  });
});

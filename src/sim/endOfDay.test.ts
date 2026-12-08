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
      openingCash: 200,
      costOfGoodsToday: 12,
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

  it('rolls the day counter and resets every daily tavern tally', () => {
    const result = runEndOfDay(stateWith({}));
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
    const result = runEndOfDay(stateWith({}));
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
    runEndOfDay(state);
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
      const result = runEndOfDay(stateWith({ tavern: { ...base, ...tavern } }));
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

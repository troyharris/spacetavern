import { describe, expect, it } from 'vitest';
import {
  effectiveRestockUnitCost,
  openManagedDay,
  replaceManagementPlan,
  stockStatus,
} from './management.js';
import type { SimManagementPlanLine, SimState } from './types.js';

function closedState(): SimState {
  return {
    day: 2,
    tick: 0,
    phase: 'closed',
    colonists: [],
    relationships: [],
    tavern: {
      beatBudgetToday: 3,
      cash: 20,
      reputation: 0,
      revenueToday: 0,
      drinksToday: 0,
      openingCash: 20,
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
        key: 'swill',
        name: 'cheap swill',
        displayOrder: 0,
        unitCost: 2,
        referencePrice: 4,
        price: 4,
        stock: 2,
        pendingRestock: 0,
      },
      {
        key: 'lager',
        name: 'standard lager',
        displayOrder: 1,
        unitCost: 3,
        referencePrice: 6,
        price: 6,
        stock: 3,
        pendingRestock: 0,
      },
      {
        key: 'imported_spirit',
        name: 'imported spirit',
        displayOrder: 2,
        unitCost: 6,
        referencePrice: 10,
        price: 10,
        stock: 1,
        pendingRestock: 0,
      },
    ],
    economy: { colonyEventHistory: [], wageIndex: 1, supplyCostIndex: 1.25, activeShoves: [] },
  };
}

function plan(
  overrides: Partial<
    Record<'swill' | 'lager' | 'imported_spirit', Partial<SimManagementPlanLine>>
  > = {},
): SimManagementPlanLine[] {
  return [
    { itemKey: 'swill', price: 5, restockQuantity: 4, ...overrides.swill },
    { itemKey: 'lager', price: 7, restockQuantity: 2, ...overrides.lager },
    {
      itemKey: 'imported_spirit',
      price: 12,
      restockQuantity: 1,
      ...overrides.imported_spirit,
    },
  ];
}

describe('replaceManagementPlan', () => {
  it('atomically replaces all prices and pending quantities in canonical menu order', () => {
    const state = closedState();
    const result = replaceManagementPlan(state, plan().reverse());
    if (!result.ok) throw new Error(result.reason);

    expect(result.changed).toBe(true);
    expect(
      result.state.menu.map(({ key, price, pendingRestock }) => ({ key, price, pendingRestock })),
    ).toEqual([
      { key: 'swill', price: 5, pendingRestock: 4 },
      { key: 'lager', price: 7, pendingRestock: 2 },
      { key: 'imported_spirit', price: 12, pendingRestock: 1 },
    ]);
    expect(result.entries).toEqual([
      {
        type: 'menu_prices_set',
        day: 2,
        changes: [
          { itemKey: 'swill', from: 4, to: 5 },
          { itemKey: 'lager', from: 6, to: 7 },
          { itemKey: 'imported_spirit', from: 10, to: 12 },
        ],
      },
      {
        type: 'restock_order_set',
        day: 2,
        lines: [
          { itemKey: 'swill', quantity: 4, unitCost: 3, total: 12 },
          { itemKey: 'lager', quantity: 2, unitCost: 4, total: 8 },
          { itemKey: 'imported_spirit', quantity: 1, unitCost: 8, total: 8 },
        ],
      },
    ]);
    expect(state).toEqual(closedState());
  });

  it('treats an identical complete plan as a no-op', () => {
    const first = replaceManagementPlan(closedState(), plan());
    if (!first.ok) throw new Error(first.reason);
    const second = replaceManagementPlan(first.state, plan());
    if (!second.ok) throw new Error(second.reason);
    expect(second).toEqual({ ok: true, changed: false, state: first.state, entries: [] });
  });

  it.each([
    { name: 'missing line', value: plan().slice(0, 2), reason: 'invalid_item_set' },
    {
      name: 'duplicate key',
      value: plan({ lager: { itemKey: 'swill' } }),
      reason: 'invalid_item_set',
    },
    {
      name: 'unknown key',
      value: plan({ lager: { itemKey: 'water' } }),
      reason: 'invalid_item_set',
    },
    { name: 'price below bound', value: plan({ swill: { price: 0 } }), reason: 'invalid_price' },
    { name: 'price above bound', value: plan({ swill: { price: 100 } }), reason: 'invalid_price' },
    {
      name: 'fractional price',
      value: plan({ swill: { price: 4.5 } }),
      reason: 'invalid_price',
    },
    {
      name: 'negative restock',
      value: plan({ swill: { restockQuantity: -1 } }),
      reason: 'invalid_restock_quantity',
    },
    {
      name: 'restock above bound',
      value: plan({ swill: { restockQuantity: 100 } }),
      reason: 'invalid_restock_quantity',
    },
    {
      name: 'fractional restock',
      value: plan({ swill: { restockQuantity: 1.5 } }),
      reason: 'invalid_restock_quantity',
    },
  ])('rejects $name without changing the input', ({ value, reason }) => {
    const state = closedState();
    expect(replaceManagementPlan(state, value)).toEqual({ ok: false, reason });
    expect(state).toEqual(closedState());
  });

  it('rejects an otherwise-valid plan during the evening', () => {
    expect(replaceManagementPlan({ ...closedState(), phase: 'evening' }, plan())).toEqual({
      ok: false,
      reason: 'day_not_closed',
    });
  });

  it('quotes whole-scrip unit costs with the one-scrip floor', () => {
    expect(effectiveRestockUnitCost(closedState().menu[0]!, 1.25)).toBe(3);
    expect(effectiveRestockUnitCost({ ...closedState().menu[0]!, unitCost: 1 }, 0.5)).toBe(1);
  });
});

describe('openManagedDay', () => {
  it('receives stock, permits negative cash, records spend, clears the order, and opens once', () => {
    const planned = replaceManagementPlan(closedState(), plan());
    if (!planned.ok) throw new Error(planned.reason);
    const result = openManagedDay(planned.state);
    if (!result.ok) throw new Error(result.reason);

    expect(result.state.phase).toBe('evening');
    expect(result.state.tavern.cash).toBe(-8);
    expect(result.state.tavern.restockSpendToday).toBe(28);
    expect(result.state.menu.map((item) => [item.key, item.stock, item.pendingRestock])).toEqual([
      ['swill', 6, 0],
      ['lager', 5, 0],
      ['imported_spirit', 2, 0],
    ]);
    expect(result.entries).toEqual([
      {
        type: 'restock_arrived',
        day: 2,
        lines: [
          { itemKey: 'swill', quantity: 4, unitCost: 3, total: 12 },
          { itemKey: 'lager', quantity: 2, unitCost: 4, total: 8 },
          { itemKey: 'imported_spirit', quantity: 1, unitCost: 8, total: 8 },
        ],
        total: 28,
      },
      { type: 'day_opened', day: 2 },
    ]);
    expect(openManagedDay(result.state)).toEqual({ ok: false, reason: 'day_not_closed' });
  });

  it('opens a zero-order plan without charging or emitting an empty receipt', () => {
    const state = closedState();
    const result = openManagedDay(state);
    if (!result.ok) throw new Error(result.reason);
    expect(result.state.tavern.cash).toBe(20);
    expect(result.state.tavern.restockSpendToday).toBe(0);
    expect(result.entries).toEqual([{ type: 'day_opened', day: 2 }]);
  });

  it('rejects legacy nullable stock rather than inventing inventory', () => {
    const state = closedState();
    state.menu[0] = { ...state.menu[0]!, stock: null };
    expect(openManagedDay(state)).toEqual({ ok: false, reason: 'non_finite_stock' });
  });
});

describe('stockStatus', () => {
  it.each([
    [0, 'out'],
    [1, 'low'],
    [5, 'low'],
    [6, 'ok'],
    [null, 'out'],
    [-1, 'out'],
  ] as const)('stock %s is %s', (stock, expected) => {
    expect(stockStatus({ stock })).toBe(expected);
  });
});

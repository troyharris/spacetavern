import {
  LOW_STOCK_THRESHOLD,
  MENU_PRICE_MAX,
  MENU_PRICE_MIN,
  PENDING_RESTOCK_MAX,
  PENDING_RESTOCK_MIN,
} from './tuning.js';
import type {
  SimJournalEntry,
  SimManagementPlanLine,
  SimMenuItem,
  SimState,
  TickResult,
} from './types.js';

export type ManagementPlanFailureReason =
  'day_not_closed' | 'invalid_item_set' | 'invalid_price' | 'invalid_restock_quantity';

export type ManagementPlanResult =
  | (TickResult & { ok: true; changed: boolean })
  | { ok: false; reason: ManagementPlanFailureReason };

export type OpenManagedDayResult =
  (TickResult & { ok: true }) | { ok: false; reason: 'day_not_closed' | 'non_finite_stock' };

export type StockStatus = 'ok' | 'low' | 'out';

/** Out at 0 (or a legacy null), low at or below LOW_STOCK_THRESHOLD (docs/06). */
export function stockStatus(item: Pick<SimMenuItem, 'stock'>): StockStatus {
  if (item.stock === null || item.stock <= 0) return 'out';
  return item.stock <= LOW_STOCK_THRESHOLD ? 'low' : 'ok';
}

/** The whole-scrip supply quote fixed by docs/06. */
export function effectiveRestockUnitCost(item: SimMenuItem, supplyCostIndex: number): number {
  return Math.max(1, Math.round(item.unitCost * supplyCostIndex));
}

/**
 * Replaces the complete between-days price/restock plan. The input order is deliberately ignored:
 * state menu order owns deterministic persistence and journal ordering.
 */
export function replaceManagementPlan(
  state: SimState,
  plan: readonly SimManagementPlanLine[],
): ManagementPlanResult {
  if (state.phase !== 'closed') return { ok: false, reason: 'day_not_closed' };
  if (plan.length !== state.menu.length) return { ok: false, reason: 'invalid_item_set' };

  const planByKey = new Map<string, SimManagementPlanLine>();
  for (const line of plan) {
    if (planByKey.has(line.itemKey)) return { ok: false, reason: 'invalid_item_set' };
    planByKey.set(line.itemKey, line);
  }
  if (state.menu.some((item) => !planByKey.has(item.key))) {
    return { ok: false, reason: 'invalid_item_set' };
  }

  for (const item of state.menu) {
    const line = planByKey.get(item.key)!;
    if (
      !Number.isInteger(line.price) ||
      line.price < MENU_PRICE_MIN ||
      line.price > MENU_PRICE_MAX
    ) {
      return { ok: false, reason: 'invalid_price' };
    }
    if (
      !Number.isInteger(line.restockQuantity) ||
      line.restockQuantity < PENDING_RESTOCK_MIN ||
      line.restockQuantity > PENDING_RESTOCK_MAX
    ) {
      return { ok: false, reason: 'invalid_restock_quantity' };
    }
  }

  const priceChanges: Extract<SimJournalEntry, { type: 'menu_prices_set' }>['changes'] = [];
  let restockChanged = false;
  const menu = state.menu.map((item) => {
    const line = planByKey.get(item.key)!;
    if (line.price !== item.price) {
      priceChanges.push({ itemKey: item.key, from: item.price, to: line.price });
    }
    if (line.restockQuantity !== item.pendingRestock) restockChanged = true;
    return { ...item, price: line.price, pendingRestock: line.restockQuantity };
  });

  if (priceChanges.length === 0 && !restockChanged) {
    return { ok: true, changed: false, state, entries: [] };
  }

  const entries: SimJournalEntry[] = [];
  if (priceChanges.length > 0) {
    entries.push({ type: 'menu_prices_set', day: state.day, changes: priceChanges });
  }
  if (restockChanged) {
    entries.push({
      type: 'restock_order_set',
      day: state.day,
      lines: menu.map((item) => {
        const unitCost = effectiveRestockUnitCost(item, state.economy.supplyCostIndex);
        return {
          itemKey: item.key,
          quantity: item.pendingRestock,
          unitCost,
          total: item.pendingRestock * unitCost,
        };
      }),
    });
  }

  return { ok: true, changed: true, state: { ...state, menu }, entries };
}

/** Receives the committed order and opens the next evening as one pure transition. */
export function openManagedDay(state: SimState): OpenManagedDayResult {
  if (state.phase !== 'closed') return { ok: false, reason: 'day_not_closed' };
  if (state.menu.some((item) => item.stock === null)) {
    return { ok: false, reason: 'non_finite_stock' };
  }

  const lines: Extract<SimJournalEntry, { type: 'restock_arrived' }>['lines'] = [];
  let total = 0;
  const menu = state.menu.map((item) => {
    const unitCost = effectiveRestockUnitCost(item, state.economy.supplyCostIndex);
    const lineTotal = item.pendingRestock * unitCost;
    if (item.pendingRestock > 0) {
      lines.push({
        itemKey: item.key,
        quantity: item.pendingRestock,
        unitCost,
        total: lineTotal,
      });
    }
    total += lineTotal;
    return { ...item, stock: item.stock! + item.pendingRestock, pendingRestock: 0 };
  });

  const entries: SimJournalEntry[] = [];
  if (lines.length > 0) entries.push({ type: 'restock_arrived', day: state.day, lines, total });
  entries.push({ type: 'day_opened', day: state.day });

  return {
    ok: true,
    state: {
      ...state,
      phase: 'evening',
      tavern: {
        ...state.tavern,
        cash: state.tavern.cash - total,
        restockSpendToday: state.tavern.restockSpendToday + total,
      },
      menu,
    },
    entries,
  };
}

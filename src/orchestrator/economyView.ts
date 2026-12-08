import { nextPaydayDay } from '../sim/economy.js';
import { recoveryDaysRemaining } from '../sim/endOfDay.js';
import { effectiveRestockUnitCost, stockStatus, type StockStatus } from '../sim/management.js';
import type { GameSnapshot } from '../store/gameRepo.js';

// Read-only projection of sim rules for the server (which must not import sim, docs/11).

export interface MenuLineDescription {
  key: string;
  name: string;
  displayOrder: number;
  unitCost: number;
  referencePrice: number;
  price: number;
  stock: number;
  pendingRestock: number;
  restockUnitCost: number;
  stockStatus: StockStatus;
}

/** Menu lines in display order, with the supply quote and stock status computed by sim. */
export function describeMenu(snapshot: GameSnapshot): MenuLineDescription[] {
  return [...snapshot.menu]
    .sort((a, b) => a.displayOrder - b.displayOrder)
    .map((item) => ({
      key: item.key,
      name: item.name,
      displayOrder: item.displayOrder,
      unitCost: item.unitCost,
      referencePrice: item.referencePrice,
      price: item.price,
      stock: item.stock ?? 0,
      pendingRestock: item.pendingRestock,
      restockUnitCost: effectiveRestockUnitCost(item, snapshot.economy.supplyCostIndex),
      stockStatus: stockStatus(item),
    }));
}

/** The first payday on or after the snapshot's current day (docs/06). */
export function describeNextPayday(snapshot: GameSnapshot): number {
  return nextPaydayDay(snapshot.day);
}

export interface InsolvencyDescription {
  sinceDay: number;
  recoveryDaysRemaining: number;
}

/** Active insolvency notice after the most recent close; null when solvent or finished. */
export function describeInsolvency(snapshot: GameSnapshot): InsolvencyDescription | null {
  if (snapshot.status === 'finished') return null;
  const sinceDay = snapshot.tavern.insolvencySinceDay;
  const remaining = recoveryDaysRemaining(snapshot.day - 1, sinceDay);
  if (sinceDay === null || remaining === null) return null;
  return { sinceDay, recoveryDaysRemaining: remaining };
}

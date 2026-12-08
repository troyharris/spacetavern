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

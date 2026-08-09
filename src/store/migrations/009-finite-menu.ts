import type Database from 'better-sqlite3';
import type { Migration } from './index.js';

// Activates the accepted Phase 2 economy for every existing world. The old swill price and any
// already-finite stock are preserved; historical infinite stock receives the compatibility grant.
export const migration009FiniteMenu: Migration = {
  version: 9,
  name: 'finite-menu',
  up(db: Database.Database) {
    db.exec(`
      UPDATE menu_items
      SET display_order = 0,
          unit_cost = 2,
          reference_price = 4,
          stock = COALESCE(stock, 24),
          pending_restock = 0
      WHERE item_key = 'swill';

      INSERT INTO menu_items
        (game_id, item_key, name, display_order, unit_cost, reference_price, price, stock,
         pending_restock)
      SELECT id, 'lager', 'standard lager', 1, 3, 6, 6, 16, 0 FROM games;

      INSERT INTO menu_items
        (game_id, item_key, name, display_order, unit_cost, reference_price, price, stock,
         pending_restock)
      SELECT id, 'imported_spirit', 'imported spirit', 2, 6, 10, 10, 8, 0 FROM games;

      UPDATE tavern
      SET upkeep = 18,
          opening_cash = CASE
            WHEN (SELECT phase FROM games WHERE games.id = tavern.game_id) = 'evening'
              THEN cash - revenue_today
            ELSE cash
          END;

      UPDATE economy
      SET wage_index = 1.0,
          supply_cost_index = 1.0,
          active_shoves_json = '[]';
    `);
  },
};

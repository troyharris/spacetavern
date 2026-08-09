import type Database from 'better-sqlite3';
import type { Migration } from './index.js';

// Additive Phase 2 foundation only. Migration 009 activates finite stock, the authored menu,
// upkeep, and opening-cash backfills; these defaults deliberately leave Phase 1 play unchanged.
export const migration007EconomyFoundation: Migration = {
  version: 7,
  name: 'economy-foundation',
  up(db: Database.Database) {
    db.exec(`
      ALTER TABLE tavern ADD COLUMN opening_cash INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE tavern ADD COLUMN cost_of_goods_today INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE tavern ADD COLUMN restock_spend_today INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE tavern ADD COLUMN other_income_today INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE tavern ADD COLUMN other_expense_today INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE tavern ADD COLUMN upkeep INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE tavern ADD COLUMN insolvency_since_day INTEGER;

      ALTER TABLE menu_items ADD COLUMN display_order INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE menu_items ADD COLUMN unit_cost INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE menu_items ADD COLUMN reference_price INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE menu_items ADD COLUMN pending_restock INTEGER NOT NULL DEFAULT 0;

      CREATE TABLE economy (
        game_id INTEGER PRIMARY KEY REFERENCES games(id),
        wage_index REAL NOT NULL DEFAULT 1.0,
        supply_cost_index REAL NOT NULL DEFAULT 1.0,
        active_shoves_json TEXT NOT NULL DEFAULT '[]'
      );

      INSERT INTO economy (game_id)
      SELECT id FROM games;
    `);
  },
};

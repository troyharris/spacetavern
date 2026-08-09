import type Database from 'better-sqlite3';
import type { Migration } from './index.js';

export const migration008DailyLedgers: Migration = {
  version: 8,
  name: 'daily-ledgers',
  up(db: Database.Database) {
    db.exec(`
      CREATE TABLE daily_ledgers (
        game_id INTEGER NOT NULL REFERENCES games(id),
        day INTEGER NOT NULL,
        opening_cash INTEGER NOT NULL,
        sales_revenue INTEGER NOT NULL,
        drinks_sold INTEGER NOT NULL,
        cost_of_goods INTEGER NOT NULL,
        restock_spend INTEGER NOT NULL,
        upkeep INTEGER NOT NULL,
        other_income INTEGER NOT NULL,
        other_expense INTEGER NOT NULL,
        closing_cash INTEGER NOT NULL,
        wage_index REAL NOT NULL,
        supply_cost_index REAL NOT NULL,
        payday_total INTEGER NOT NULL,
        PRIMARY KEY (game_id, day)
      );

      CREATE INDEX daily_ledgers_game_day_desc ON daily_ledgers (game_id, day DESC);
    `);
  },
};

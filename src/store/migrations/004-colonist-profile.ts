import type Database from 'better-sqlite3';
import type { Migration } from './index.js';

// ADR-0006 requires the nullable portrait slot even while the product remains text-only.
// The other fields already belong to the canonical colonist model (docs/04).
export const migration004ColonistProfile: Migration = {
  version: 4,
  name: 'colonist-profile',
  up(db: Database.Database) {
    db.exec(`
      ALTER TABLE colonists ADD COLUMN age INTEGER NOT NULL DEFAULT 30;
      ALTER TABLE colonists ADD COLUMN pronouns TEXT NOT NULL DEFAULT 'they/them';
      ALTER TABLE colonists ADD COLUMN wage_rate INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE colonists ADD COLUMN portrait_ref TEXT;

      UPDATE colonists
      SET
        age = CASE id
          WHEN 1 THEN 38 WHEN 2 THEN 34 WHEN 3 THEN 42 WHEN 4 THEN 29 WHEN 5 THEN 31
          ELSE age
        END,
        pronouns = CASE id
          WHEN 1 THEN 'she/her' WHEN 2 THEN 'he/him' WHEN 3 THEN 'she/her'
          WHEN 4 THEN 'she/her' WHEN 5 THEN 'she/her'
          ELSE pronouns
        END,
        wage_rate = CASE id
          WHEN 1 THEN 18 WHEN 2 THEN 20 WHEN 3 THEN 22 WHEN 4 THEN 16 WHEN 5 THEN 17
          ELSE wage_rate
        END;

      -- Phase 0 games predate the slice companion rows. Migrations 002/003 intentionally stay
      -- immutable; backfill those worlds here so they are loadable after reaching v4.
      INSERT INTO player (game_id, name, backstory)
      SELECT id, 'the keeper', '' FROM games
      WHERE NOT EXISTS (SELECT 1 FROM player WHERE player.game_id = games.id);

      INSERT INTO tavern (game_id, cash, reputation, revenue_today, drinks_today)
      SELECT id, 200, 0, 0, 0 FROM games
      WHERE NOT EXISTS (SELECT 1 FROM tavern WHERE tavern.game_id = games.id);

      INSERT INTO menu_items (game_id, item_key, name, price, stock)
      SELECT id, 'swill', 'cheap swill', 4, NULL FROM games
      WHERE NOT EXISTS (SELECT 1 FROM menu_items WHERE menu_items.game_id = games.id);
    `);
  },
};

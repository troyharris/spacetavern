import type Database from 'better-sqlite3';
import type { Migration } from './index.js';

// Adds the ending fields for finished games. The existing `status` column is retained; rows that
// were already 'finished' before Phase 2 keep a null reason/day (no ending is invented for them).
export const migration010GameEndings: Migration = {
  version: 10,
  name: 'game-endings',
  up(db: Database.Database) {
    db.exec(`
      ALTER TABLE games ADD COLUMN finished_reason TEXT;
      ALTER TABLE games ADD COLUMN finished_day INTEGER;
    `);
  },
};

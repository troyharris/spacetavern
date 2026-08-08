import type Database from 'better-sqlite3';
import type { Migration } from './index.js';

export const migration005PendingDaySummaries: Migration = {
  version: 5,
  name: 'pending-day-summaries',
  up(db: Database.Database) {
    db.exec(`
      CREATE TABLE pending_day_summaries (
        game_id INTEGER NOT NULL REFERENCES games(id),
        day INTEGER NOT NULL,
        tick INTEGER NOT NULL,
        request_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        journal_id INTEGER,
        created_at TEXT NOT NULL,
        completed_at TEXT,
        PRIMARY KEY (game_id, day)
      );
    `);
  },
};

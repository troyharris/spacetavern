import type Database from 'better-sqlite3';
import type { Migration } from './index.js';

export const migration006AiLogAttempts: Migration = {
  version: 6,
  name: 'ai-log-attempts',
  up(db: Database.Database) {
    db.exec(`
      ALTER TABLE ai_log ADD COLUMN endpoint TEXT NOT NULL DEFAULT 'unknown';
      ALTER TABLE ai_log ADD COLUMN attempt INTEGER NOT NULL DEFAULT 1;
      ALTER TABLE ai_log ADD COLUMN is_fallback INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE ai_log ADD COLUMN raw_response_text TEXT;
      ALTER TABLE ai_log ADD COLUMN transport_error TEXT;
    `);
  },
};

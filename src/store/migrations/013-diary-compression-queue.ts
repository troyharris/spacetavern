import type Database from 'better-sqlite3';
import type { Migration } from './index.js';

// Phase 3 diary compression queue (docs/10, docs/09 Contract 6): a durable per-colonist queue for
// the background `compress_diary` task. `request_json` freezes the compression request at queue
// time so a restart resumes the identical work; `through_day` is the newest compressed entry day.
export const migration013DiaryCompressionQueue: Migration = {
  version: 13,
  name: 'diary-compression-queue',
  up(db: Database.Database) {
    db.exec(`
      CREATE TABLE pending_diary_compressions (
        game_id INTEGER NOT NULL REFERENCES games(id),
        colonist_id INTEGER NOT NULL,
        requested_day INTEGER NOT NULL,
        through_day INTEGER NOT NULL,
        request_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'failed', 'complete')),
        created_at TEXT NOT NULL,
        completed_at TEXT,
        PRIMARY KEY (game_id, colonist_id, requested_day)
      );
    `);
  },
};

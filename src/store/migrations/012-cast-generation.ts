import type Database from 'better-sqlite3';
import type { Migration } from './index.js';

// Phase 3 cast generation (docs/10, Contract 8): one row per 5-colonist batch of the AI-generated
// cast. `archetypes_json` is written at game creation (rolled before any AI call); `result_json`
// holds the validated batch result once `status = 'complete'`. `games.status` gains the value
// 'generating'; that column has no CHECK constraint, so no table rebuild is needed.
export const migration012CastGeneration: Migration = {
  version: 12,
  name: 'cast-generation',
  up(db: Database.Database) {
    db.exec(`
      CREATE TABLE cast_generation_batches (
        game_id INTEGER NOT NULL REFERENCES games(id),
        batch INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'failed', 'complete')),
        archetypes_json TEXT NOT NULL,
        result_json TEXT,
        created_at TEXT NOT NULL,
        completed_at TEXT,
        PRIMARY KEY (game_id, batch)
      );
    `);
  },
};

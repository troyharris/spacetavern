import type Database from 'better-sqlite3';
import type { Migration } from './index.js';

// Phase 3 foundation (docs/10): colonist status, relationship kind, the unprompted-action counter,
// and the diaries table. Defaults preserve Phase 2 behavior; nothing reads the new columns yet.
// Kind thresholds mirror docs/05: friends >= 40, rivals <= -40. Colonist<->colonist kinds are
// symmetric (both directed edges qualify); colonist->player edges (target 0 = PLAYER_ID) use their
// own affinity. Edges authored by the player (source 0) and everything else stay 'neutral'.
export const migration011ColonistMemoryFoundation: Migration = {
  version: 11,
  name: 'colonist-memory-foundation',
  up(db: Database.Database) {
    db.exec(`
      ALTER TABLE colonists ADD COLUMN status TEXT NOT NULL DEFAULT 'active';
      ALTER TABLE relationships ADD COLUMN kind TEXT NOT NULL DEFAULT 'neutral';
      ALTER TABLE tavern ADD COLUMN unprompted_actions_today INTEGER NOT NULL DEFAULT 0;

      UPDATE relationships
      SET kind = CASE
        WHEN target_id = 0 AND affinity >= 40 THEN 'friends'
        WHEN target_id = 0 AND affinity <= -40 THEN 'rivals'
        WHEN source_id <> 0 AND target_id <> 0 AND affinity >= 40 AND EXISTS (
          SELECT 1 FROM relationships r2
          WHERE r2.game_id = relationships.game_id
            AND r2.source_id = relationships.target_id
            AND r2.target_id = relationships.source_id
            AND r2.affinity >= 40
        ) THEN 'friends'
        WHEN source_id <> 0 AND target_id <> 0 AND affinity <= -40 AND EXISTS (
          SELECT 1 FROM relationships r2
          WHERE r2.game_id = relationships.game_id
            AND r2.source_id = relationships.target_id
            AND r2.target_id = relationships.source_id
            AND r2.affinity <= -40
        ) THEN 'rivals'
        ELSE 'neutral'
      END;

      CREATE TABLE diaries (
        game_id INTEGER NOT NULL REFERENCES games(id),
        colonist_id INTEGER NOT NULL,
        opening TEXT NOT NULL DEFAULT '',
        entries_json TEXT NOT NULL DEFAULT '[]',
        compressed_through_day INTEGER NOT NULL DEFAULT 0,
        updated_day INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (game_id, colonist_id)
      );
    `);
  },
};

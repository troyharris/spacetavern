import type Database from 'better-sqlite3';
import type { Migration } from './index.js';

// Phase 4 foundation (docs/10, PHASE_4_IMPLEMENTATION_PLAN Contract 9): beat mode/class/follow-up
// link, follow-up bookkeeping, relationship `kind_since_day`, the per-evening beat budget, and
// the colony-event history. Defaults preserve Phase 3 behavior; nothing reads the new columns yet.
// Legacy beats read as `decision` (class null reads as `colonist_player`); live follow-ups that
// never had an expiry get `earliest_day + 7`, so they can expire once the scheduler lands.
export const migration014DramaFoundation: Migration = {
  version: 14,
  name: 'drama-foundation',
  up(db: Database.Database) {
    db.exec(`
      ALTER TABLE beats ADD COLUMN mode TEXT NOT NULL DEFAULT 'decision';
      ALTER TABLE beats ADD COLUMN class TEXT;
      ALTER TABLE beats ADD COLUMN followup_id INTEGER;

      ALTER TABLE followups ADD COLUMN created_day INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE followups ADD COLUMN source_beat_id INTEGER;
      ALTER TABLE followups ADD COLUMN consumed_beat_id INTEGER;
      UPDATE followups SET expires_day = earliest_day + 7 WHERE expires_day IS NULL;
      CREATE INDEX idx_followups_game_status ON followups (game_id, status);

      ALTER TABLE relationships ADD COLUMN kind_since_day INTEGER NOT NULL DEFAULT 0;

      ALTER TABLE tavern ADD COLUMN beat_budget_today INTEGER NOT NULL DEFAULT 3;

      ALTER TABLE economy ADD COLUMN colony_event_history_json TEXT NOT NULL DEFAULT '[]';
    `);
  },
};

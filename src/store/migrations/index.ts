import type Database from 'better-sqlite3';
import { migration001Init } from './001-init.js';
import { migration002Slice } from './002-slice.js';
import { migration003ColonistsCompositeKey } from './003-colonists-composite-key.js';
import { migration004ColonistProfile } from './004-colonist-profile.js';
import { migration005PendingDaySummaries } from './005-pending-day-summaries.js';
import { migration006AiLogAttempts } from './006-ai-log-attempts.js';
import { migration007EconomyFoundation } from './007-economy-foundation.js';
import { migration008DailyLedgers } from './008-daily-ledgers.js';
import { migration009FiniteMenu } from './009-finite-menu.js';
import { migration010GameEndings } from './010-game-endings.js';
import { migration011ColonistMemoryFoundation } from './011-colonist-memory-foundation.js';
import { migration012CastGeneration } from './012-cast-generation.js';
import { migration013DiaryCompressionQueue } from './013-diary-compression-queue.js';
import { migration014DramaFoundation } from './014-drama-foundation.js';

export interface Migration {
  version: number;
  name: string;
  up(db: Database.Database): void;
}

// Forward-only, explicitly listed (no dynamic directory scanning) — new migrations append here.
const MIGRATIONS: Migration[] = [
  migration001Init,
  migration002Slice,
  migration003ColonistsCompositeKey,
  migration004ColonistProfile,
  migration005PendingDaySummaries,
  migration006AiLogAttempts,
  migration007EconomyFoundation,
  migration008DailyLedgers,
  migration009FiniteMenu,
  migration010GameEndings,
  migration011ColonistMemoryFoundation,
  migration012CastGeneration,
  migration013DiaryCompressionQueue,
  migration014DramaFoundation,
];

/** The one authoritative application schema version used by migrations and new games. */
export const CURRENT_SCHEMA_VERSION = MIGRATIONS.at(-1)?.version ?? 0;

interface MigrationRow {
  version: number;
}

// Runs at app start before any game loads (docs/10). Applying twice is a no-op.
export function runMigrations(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedVersions = new Set(
    (db.prepare('SELECT version FROM migrations').all() as MigrationRow[]).map(
      (row) => row.version,
    ),
  );

  for (const migration of MIGRATIONS) {
    if (appliedVersions.has(migration.version)) continue;
    const apply = db.transaction(() => {
      migration.up(db);
      db.prepare('UPDATE games SET schema_version = ?').run(migration.version);
      db.prepare('INSERT INTO migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
        migration.version,
        migration.name,
        new Date().toISOString(),
      );
    });
    apply();
  }
}

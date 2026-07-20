import type Database from 'better-sqlite3';
import { migration001Init } from './001-init.js';

export interface Migration {
  version: number;
  name: string;
  up(db: Database.Database): void;
}

// Forward-only, explicitly listed (no dynamic directory scanning) — new migrations append here.
const MIGRATIONS: Migration[] = [migration001Init];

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
    (db.prepare('SELECT version FROM migrations').all() as MigrationRow[]).map((row) => row.version),
  );

  for (const migration of MIGRATIONS) {
    if (appliedVersions.has(migration.version)) continue;
    const apply = db.transaction(() => {
      migration.up(db);
      db.prepare('INSERT INTO migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
        migration.version,
        migration.name,
        new Date().toISOString(),
      );
    });
    apply();
  }
}

import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

// Per-user data directory (docs/11: DB lives outside the repo, not bundled with the app).
export function defaultDataDir(): string {
  const override = process.env['SPACE_TAVERN_DATA_DIR'];
  if (override) return override;

  if (process.platform === 'darwin') {
    return join(homedir(), 'Library', 'Application Support', 'space-tavern');
  }
  if (process.platform === 'win32') {
    const appData = process.env['APPDATA'] ?? join(homedir(), 'AppData', 'Roaming');
    return join(appData, 'space-tavern');
  }
  const xdgDataHome = process.env['XDG_DATA_HOME'] ?? join(homedir(), '.local', 'share');
  return join(xdgDataHome, 'space-tavern');
}

export function defaultDbPath(): string {
  return join(defaultDataDir(), 'space-tavern.db');
}

export function openDb(path: string): Database.Database {
  if (path !== ':memory:') {
    mkdirSync(dirname(path), { recursive: true });
  }
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  return db;
}

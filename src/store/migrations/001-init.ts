import type Database from 'better-sqlite3';
import type { Migration } from './index.js';

// Column names track the docs/10 sketch so later migrations extend, not rework, this shape.
export const migration001Init: Migration = {
  version: 1,
  name: 'init',
  up(db: Database.Database) {
    db.exec(`
      CREATE TABLE games (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        seed INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        day INTEGER NOT NULL,
        tick INTEGER NOT NULL,
        schema_version INTEGER NOT NULL,
        rng_positions_json TEXT NOT NULL,
        settings_json TEXT
      );

      CREATE TABLE colonists (
        id INTEGER PRIMARY KEY,
        game_id INTEGER NOT NULL REFERENCES games(id),
        name TEXT NOT NULL,
        sociability INTEGER NOT NULL,
        presence_json TEXT NOT NULL
      );

      CREATE TABLE journal (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        game_id INTEGER NOT NULL REFERENCES games(id),
        day INTEGER NOT NULL,
        tick INTEGER NOT NULL,
        type TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );

      CREATE INDEX journal_game ON journal (game_id, id);
    `);
  },
};

import type Database from 'better-sqlite3';
import type { Migration } from './index.js';

// Full Phase 1 slice schema (docs/10 sketch, docs/15 Chunk 1): one migration for the whole
// slice so later implementation chunks are code-only. Column names track the docs/10 sketch.
export const migration002Slice: Migration = {
  version: 2,
  name: 'slice',
  up(db: Database.Database) {
    db.exec(`
      ALTER TABLE games ADD COLUMN phase TEXT NOT NULL DEFAULT 'evening';

      ALTER TABLE colonists ADD COLUMN job TEXT NOT NULL DEFAULT '';
      ALTER TABLE colonists ADD COLUMN traits_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE colonists ADD COLUMN mood INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE colonists ADD COLUMN cash INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE colonists ADD COLUMN intoxication INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE colonists ADD COLUMN backstory TEXT NOT NULL DEFAULT '';
      ALTER TABLE colonists ADD COLUMN bio_facts_json TEXT NOT NULL DEFAULT '[]';

      CREATE TABLE player (
        game_id INTEGER PRIMARY KEY REFERENCES games(id),
        name TEXT NOT NULL,
        backstory TEXT NOT NULL
      );

      CREATE TABLE tavern (
        game_id INTEGER PRIMARY KEY REFERENCES games(id),
        cash INTEGER NOT NULL,
        reputation INTEGER NOT NULL,
        revenue_today INTEGER NOT NULL,
        drinks_today INTEGER NOT NULL
      );

      CREATE TABLE menu_items (
        game_id INTEGER NOT NULL REFERENCES games(id),
        item_key TEXT NOT NULL,
        name TEXT NOT NULL,
        price INTEGER NOT NULL,
        stock INTEGER,
        PRIMARY KEY (game_id, item_key)
      );

      CREATE TABLE relationships (
        game_id INTEGER NOT NULL REFERENCES games(id),
        source_id INTEGER NOT NULL,
        target_id INTEGER NOT NULL,
        affinity INTEGER NOT NULL DEFAULT 0,
        romance INTEGER NOT NULL DEFAULT 0,
        note TEXT,
        PRIMARY KEY (game_id, source_id, target_id)
      );

      CREATE TABLE memories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        game_id INTEGER NOT NULL REFERENCES games(id),
        colonist_id INTEGER NOT NULL,
        day INTEGER NOT NULL,
        text TEXT NOT NULL,
        importance INTEGER NOT NULL,
        tags_json TEXT NOT NULL DEFAULT '[]'
      );
      CREATE INDEX memories_colonist ON memories (game_id, colonist_id, importance DESC, id DESC);

      CREATE TABLE followups (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        game_id INTEGER NOT NULL REFERENCES games(id),
        hint TEXT NOT NULL,
        participants_json TEXT NOT NULL,
        earliest_day INTEGER NOT NULL,
        expires_day INTEGER,
        status TEXT NOT NULL DEFAULT 'live'
      );

      CREATE TABLE beats (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        game_id INTEGER NOT NULL REFERENCES games(id),
        day INTEGER NOT NULL,
        tick INTEGER,
        seed_id TEXT NOT NULL,
        participants_json TEXT NOT NULL DEFAULT '[]',
        brief_json TEXT,
        status TEXT NOT NULL DEFAULT 'scheduled',
        opening_narration TEXT,
        opening_source TEXT,
        player_input TEXT,
        resolution_narration TEXT,
        stance TEXT,
        resolution_source TEXT
      );
      CREATE INDEX beats_game_day_tick ON beats (game_id, day, tick);

      CREATE TABLE ai_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        game_id INTEGER NOT NULL REFERENCES games(id),
        journal_id INTEGER,
        task TEXT NOT NULL,
        model TEXT NOT NULL,
        request_json TEXT NOT NULL,
        response_json TEXT,
        validation_report_json TEXT,
        latency_ms INTEGER,
        outcome TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);
  },
};

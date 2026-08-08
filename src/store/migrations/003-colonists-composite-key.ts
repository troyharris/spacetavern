import type Database from 'better-sqlite3';
import type { Migration } from './index.js';

// Bug fix: `colonists.id` was a bare INTEGER PRIMARY KEY (globally unique across the whole
// database), but the hand-authored starter cast (docs/04, docs/14) assigns the same ids (1-5)
// to every new game. The first game claims ids 1-5 forever; any second game's colonist insert
// then hits "UNIQUE constraint failed: colonists.id". Every query in the app already scopes by
// game_id (docs/11: colonist ids are only ever meaningful within a game) — the schema just
// hadn't caught up. SQLite can't ALTER a table's primary key, so this rebuilds the table.
export const migration003ColonistsCompositeKey: Migration = {
  version: 3,
  name: 'colonists-composite-key',
  up(db: Database.Database) {
    db.exec(`
      CREATE TABLE colonists_new (
        id INTEGER NOT NULL,
        game_id INTEGER NOT NULL REFERENCES games(id),
        name TEXT NOT NULL,
        sociability INTEGER NOT NULL,
        presence_json TEXT NOT NULL,
        job TEXT NOT NULL DEFAULT '',
        traits_json TEXT NOT NULL DEFAULT '[]',
        mood INTEGER NOT NULL DEFAULT 0,
        cash INTEGER NOT NULL DEFAULT 0,
        intoxication INTEGER NOT NULL DEFAULT 0,
        backstory TEXT NOT NULL DEFAULT '',
        bio_facts_json TEXT NOT NULL DEFAULT '[]',
        PRIMARY KEY (game_id, id)
      );

      INSERT INTO colonists_new
        (id, game_id, name, sociability, presence_json, job, traits_json, mood, cash,
         intoxication, backstory, bio_facts_json)
      SELECT
        id, game_id, name, sociability, presence_json, job, traits_json, mood, cash,
        intoxication, backstory, bio_facts_json
      FROM colonists;

      DROP TABLE colonists;
      ALTER TABLE colonists_new RENAME TO colonists;
    `);
  },
};

import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { openDb } from './db.js';
import {
  appendJournal,
  createGame,
  findActiveGame,
  listJournal,
  loadGame,
  saveSnapshot,
  type ColonistInput,
} from './gameRepo.js';
import { CURRENT_SCHEMA_VERSION, runMigrations } from './migrations/index.js';

const BASE_PLAYER = { name: 'Keeper', backstory: '' };
const BASE_TAVERN = { cash: 200, reputation: 0 };
const BASE_MENU = [{ key: 'swill', name: 'cheap swill', price: 4, stock: null }];

function colonistInput(
  overrides: Partial<ColonistInput> & Pick<ColonistInput, 'id' | 'name' | 'sociability'>,
): ColonistInput {
  return {
    age: 30,
    pronouns: 'they/them',
    job: 'hauler',
    wageRate: 18,
    traits: ['gregarious'],
    mood: 0,
    cash: 20,
    backstory: '',
    bioFacts: [],
    ...overrides,
  };
}

describe('migrations', () => {
  it('applies pending migrations and records versions', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const rows = db.prepare('SELECT version, name FROM migrations ORDER BY version').all() as {
      version: number;
      name: string;
    }[];
    expect(rows).toEqual([
      { version: 1, name: 'init' },
      { version: 2, name: 'slice' },
      { version: 3, name: 'colonists-composite-key' },
      { version: 4, name: 'colonist-profile' },
      { version: 5, name: 'pending-day-summaries' },
      { version: 6, name: 'ai-log-attempts' },
    ]);
    expect(rows.at(-1)?.version).toBe(CURRENT_SCHEMA_VERSION);
  });

  it('reopening (re-running migrations) is a no-op', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    runMigrations(db);
    const rows = db.prepare('SELECT version FROM migrations').all();
    expect(rows).toHaveLength(CURRENT_SCHEMA_VERSION);
  });

  it('upgrades the checked-in Phase 0 database without losing world history or RNG state', () => {
    const fixturePath = fileURLToPath(new URL('./fixtures/phase0.db', import.meta.url));
    const tempDir = mkdtempSync(join(tmpdir(), 'space-tavern-phase0-'));
    const migratedPath = join(tempDir, 'migrated.db');
    copyFileSync(fixturePath, migratedPath);

    const db = openDb(migratedPath);
    try {
      runMigrations(db);
      const snapshot = loadGame(db, 7);
      expect(snapshot).toBeDefined();
      expect(snapshot?.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
      expect(snapshot?.rngPositions).toEqual({ arrivals: 3, purchases: 2 });
      expect(snapshot?.colonists).toEqual([
        expect.objectContaining({
          id: 1,
          name: 'Okafor',
          age: 38,
          pronouns: 'she/her',
          wageRate: 18,
          portraitRef: null,
        }),
      ]);
      expect(listJournal(db, 7)).toEqual([
        {
          id: 11,
          day: 1,
          tick: 0,
          type: 'game_created',
          payload: { type: 'game_created', seed: 99, name: 'Old Tavern' },
        },
        {
          id: 12,
          day: 1,
          tick: 1,
          type: 'tick_advanced',
          payload: { type: 'tick_advanced', day: 1, tick: 1 },
        },
      ]);

      const ledger = db.prepare('SELECT MAX(version) AS version FROM migrations').get() as {
        version: number;
      };
      expect(ledger.version).toBe(CURRENT_SCHEMA_VERSION);
    } finally {
      db.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});

describe('gameRepo', () => {
  it('regression: two games in the same database can reuse the same starter-cast colonist ids', () => {
    // Bug: colonists.id was a bare INTEGER PRIMARY KEY (global across the whole DB), but every
    // new game's hand-authored starter cast reuses ids 1-5 (docs/04) — a second game's insert
    // collided with the first's ("UNIQUE constraint failed: colonists.id"). Migration 3 makes
    // (game_id, id) the composite key, since every query already scopes by game_id.
    const db = openDb(':memory:');
    runMigrations(db);

    const gameA = createGame(db, {
      name: 'Game A',
      seed: 1,
      colonists: [colonistInput({ id: 1, name: 'Okafor', sociability: 90 })],
      player: BASE_PLAYER,
      tavern: BASE_TAVERN,
      menu: BASE_MENU,
    });
    const gameB = createGame(db, {
      name: 'Game B',
      seed: 2,
      colonists: [colonistInput({ id: 1, name: 'Okafor', sociability: 90 })],
      player: BASE_PLAYER,
      tavern: BASE_TAVERN,
      menu: BASE_MENU,
    });

    expect(gameA).not.toBe(gameB);
    expect(loadGame(db, gameA)?.colonists[0]?.name).toBe('Okafor');
    expect(loadGame(db, gameB)?.colonists[0]?.name).toBe('Okafor');
  });

  it('round-trips a created game snapshot through loadGame', () => {
    const db = openDb(':memory:');
    runMigrations(db);

    const gameId = createGame(db, {
      name: 'Outpost Tavern',
      seed: 1,
      colonists: [
        colonistInput({ id: 1, name: 'Okafor', sociability: 90, mood: 20, cash: 45 }),
        colonistInput({ id: 2, name: 'Dmitri', sociability: 70, mood: -10, cash: 30 }),
      ],
      player: BASE_PLAYER,
      tavern: BASE_TAVERN,
      menu: BASE_MENU,
    });

    const snapshot = loadGame(db, gameId);
    expect(snapshot).toEqual({
      id: gameId,
      name: 'Outpost Tavern',
      seed: 1,
      day: 1,
      tick: 0,
      phase: 'evening',
      schemaVersion: CURRENT_SCHEMA_VERSION,
      rngPositions: {},
      colonists: [
        {
          id: 1,
          name: 'Okafor',
          age: 30,
          pronouns: 'they/them',
          sociability: 90,
          present: false,
          departsAfterTick: null,
          job: 'hauler',
          wageRate: 18,
          portraitRef: null,
          traits: ['gregarious'],
          mood: 20,
          cash: 45,
          intoxication: 0,
          backstory: '',
          bioFacts: [],
        },
        {
          id: 2,
          name: 'Dmitri',
          age: 30,
          pronouns: 'they/them',
          sociability: 70,
          present: false,
          departsAfterTick: null,
          job: 'hauler',
          wageRate: 18,
          portraitRef: null,
          traits: ['gregarious'],
          mood: -10,
          cash: 30,
          intoxication: 0,
          backstory: '',
          bioFacts: [],
        },
      ],
      relationships: [],
      tavern: { cash: 200, reputation: 0, revenueToday: 0, drinksToday: 0 },
      menu: [{ key: 'swill', name: 'cheap swill', price: 4, stock: null }],
      player: { name: 'Keeper', backstory: '' },
    });
  });

  it('saveSnapshot persists day/tick/phase/rngPositions/colonist/tavern/relationship changes', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const gameId = createGame(db, {
      name: 'Outpost Tavern',
      seed: 1,
      colonists: [colonistInput({ id: 1, name: 'Okafor', sociability: 90 })],
      player: BASE_PLAYER,
      tavern: BASE_TAVERN,
      menu: BASE_MENU,
    });

    const snapshot = loadGame(db, gameId);
    if (!snapshot) throw new Error('expected snapshot');
    snapshot.day = 1;
    snapshot.tick = 1;
    snapshot.phase = 'evening';
    snapshot.rngPositions = { arrivals: 2 };
    snapshot.colonists[0] = {
      ...snapshot.colonists[0]!,
      present: true,
      departsAfterTick: 3,
      mood: 15,
      cash: 41,
      intoxication: 1,
      bioFacts: ['A new fact'],
    };
    snapshot.tavern = { cash: 204, reputation: 1, revenueToday: 4, drinksToday: 1 };
    snapshot.relationships = [{ sourceId: 0, targetId: 1, affinity: 5, romance: 0, note: null }];
    saveSnapshot(db, snapshot);

    const reloaded = loadGame(db, gameId);
    expect(reloaded).toEqual(snapshot);
  });

  it('appendJournal + listJournal round-trip entries in order', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const gameId = createGame(db, {
      name: 'Outpost Tavern',
      seed: 1,
      colonists: [],
      player: BASE_PLAYER,
      tavern: BASE_TAVERN,
      menu: BASE_MENU,
    });

    appendJournal(db, gameId, [
      { day: 1, tick: 1, type: 'tick_advanced', payload: { day: 1, tick: 1 } },
      { day: 1, tick: 1, type: 'colonist_arrived', payload: { colonistId: 1, name: 'Okafor' } },
    ]);

    const journal = listJournal(db, gameId);
    expect(journal).toEqual([
      { id: 1, day: 1, tick: 1, type: 'tick_advanced', payload: { day: 1, tick: 1 } },
      {
        id: 2,
        day: 1,
        tick: 1,
        type: 'colonist_arrived',
        payload: { colonistId: 1, name: 'Okafor' },
      },
    ]);
  });

  it('findActiveGame returns the active game id', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    expect(findActiveGame(db)).toBeUndefined();

    const gameId = createGame(db, {
      name: 'Outpost Tavern',
      seed: 1,
      colonists: [],
      player: BASE_PLAYER,
      tavern: BASE_TAVERN,
      menu: BASE_MENU,
    });
    expect(findActiveGame(db)).toBe(gameId);
  });
});

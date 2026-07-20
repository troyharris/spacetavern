import { describe, expect, it } from 'vitest';
import { openDb } from './db.js';
import {
  appendJournal,
  createGame,
  findActiveGame,
  listJournal,
  loadGame,
  saveSnapshot,
} from './gameRepo.js';
import { runMigrations } from './migrations/index.js';

describe('migrations', () => {
  it('applies pending migrations and records versions', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const rows = db.prepare('SELECT version, name FROM migrations ORDER BY version').all();
    expect(rows).toEqual([{ version: 1, name: 'init' }]);
  });

  it('reopening (re-running migrations) is a no-op', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    runMigrations(db);
    const rows = db.prepare('SELECT version FROM migrations').all();
    expect(rows).toHaveLength(1);
  });
});

describe('gameRepo', () => {
  it('round-trips a created game snapshot through loadGame', () => {
    const db = openDb(':memory:');
    runMigrations(db);

    const gameId = createGame(db, {
      name: 'Outpost Tavern',
      seed: 1,
      colonists: [
        { id: 1, name: 'Okafor', sociability: 90 },
        { id: 2, name: 'Dmitri', sociability: 70 },
      ],
    });

    const snapshot = loadGame(db, gameId);
    expect(snapshot).toEqual({
      id: gameId,
      name: 'Outpost Tavern',
      seed: 1,
      day: 1,
      tick: 0,
      rngPositions: {},
      colonists: [
        { id: 1, name: 'Okafor', sociability: 90, present: false, departsAfterTick: null },
        { id: 2, name: 'Dmitri', sociability: 70, present: false, departsAfterTick: null },
      ],
    });
  });

  it('saveSnapshot persists day/tick/rngPositions/presence changes', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const gameId = createGame(db, {
      name: 'Outpost Tavern',
      seed: 1,
      colonists: [{ id: 1, name: 'Okafor', sociability: 90 }],
    });

    const snapshot = loadGame(db, gameId);
    if (!snapshot) throw new Error('expected snapshot');
    snapshot.day = 1;
    snapshot.tick = 1;
    snapshot.rngPositions = { arrivals: 2 };
    snapshot.colonists[0] = { ...snapshot.colonists[0]!, present: true, departsAfterTick: 3 };
    saveSnapshot(db, snapshot);

    const reloaded = loadGame(db, gameId);
    expect(reloaded).toEqual(snapshot);
  });

  it('appendJournal + listJournal round-trip entries in order', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const gameId = createGame(db, { name: 'Outpost Tavern', seed: 1, colonists: [] });

    appendJournal(db, gameId, [
      { day: 1, tick: 1, type: 'tick_advanced', payload: { day: 1, tick: 1 } },
      { day: 1, tick: 1, type: 'colonist_arrived', payload: { colonistId: 1, name: 'Okafor' } },
    ]);

    const journal = listJournal(db, gameId);
    expect(journal).toEqual([
      { id: 1, day: 1, tick: 1, type: 'tick_advanced', payload: { day: 1, tick: 1 } },
      { id: 2, day: 1, tick: 1, type: 'colonist_arrived', payload: { colonistId: 1, name: 'Okafor' } },
    ]);
  });

  it('findActiveGame returns the active game id', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    expect(findActiveGame(db)).toBeUndefined();

    const gameId = createGame(db, { name: 'Outpost Tavern', seed: 1, colonists: [] });
    expect(findActiveGame(db)).toBe(gameId);
  });
});

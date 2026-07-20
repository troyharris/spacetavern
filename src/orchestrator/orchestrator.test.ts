import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { listJournal } from '../store/gameRepo.js';
import { openDb } from '../store/db.js';
import { runMigrations } from '../store/migrations/index.js';
import { advance, ensureGame } from './orchestrator.js';

let tmpDir: string;

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), 'space-tavern-test-'));
});

afterEach(() => {
  rmSync(tmpDir, { recursive: true, force: true });
});

describe('ensureGame', () => {
  it('creates a game with a game_created journal row when none exists', () => {
    const db = openDb(join(tmpDir, 'a.db'));
    runMigrations(db);

    const gameId = ensureGame(db);
    const journal = listJournal(db, gameId);
    expect(journal).toHaveLength(1);
    expect(journal[0]?.type).toBe('game_created');
  });

  it('is idempotent: a second call returns the same active game, no new rows', () => {
    const db = openDb(join(tmpDir, 'a.db'));
    runMigrations(db);

    const first = ensureGame(db);
    const second = ensureGame(db);
    expect(second).toBe(first);
    expect(listJournal(db, first)).toHaveLength(1);
  });
});

describe('advance', () => {
  it('commits a new day/tick/journal in one transaction and includes at least one arrival on tick 1', () => {
    const db = openDb(join(tmpDir, 'a.db'));
    runMigrations(db);
    const gameId = ensureGame(db);

    const result = advance(db, gameId);
    expect(result.state.tick).toBe(1);
    const arrivals = result.entries.filter((e) => e.payload.type === 'colonist_arrived');
    expect(arrivals.length).toBeGreaterThanOrEqual(1);

    // Journal round-trips through the DB with real assigned ids.
    const journal = listJournal(db, gameId);
    expect(journal).toHaveLength(1 + result.entries.length); // game_created + this tick's entries
  });
});

describe('advance — quit/reopen', () => {
  it('resumes an interrupted 8-tick evening identically to an uninterrupted run', () => {
    // Uninterrupted reference run, entirely in memory.
    const referenceDb = openDb(':memory:');
    runMigrations(referenceDb);
    const referenceGameId = ensureGame(referenceDb);
    for (let i = 0; i < 8; i++) advance(referenceDb, referenceGameId);
    const referenceJournal = listJournal(referenceDb, referenceGameId);

    // Interrupted run: 3 ticks, close the connection, reopen fresh, 5 more ticks.
    const dbPath = join(tmpDir, 'game.db');
    let db = openDb(dbPath);
    runMigrations(db);
    const gameId = ensureGame(db);
    for (let i = 0; i < 3; i++) advance(db, gameId);
    db.close();

    db = openDb(dbPath);
    runMigrations(db);
    for (let i = 0; i < 5; i++) advance(db, gameId);

    const resumedJournal = listJournal(db, gameId);
    expect(resumedJournal).toEqual(referenceJournal);
  });
});

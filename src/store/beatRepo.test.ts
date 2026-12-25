import { describe, expect, it } from 'vitest';
import { openDb } from './db.js';
import { runMigrations } from './migrations/index.js';
import { createNewGame, ensureGame } from '../orchestrator/orchestrator.js';
import * as beatRepo from './beatRepo.js';

function setup() {
  const db = openDb(':memory:');
  runMigrations(db);
  const gameId = ensureGame(db);
  return { db, gameId };
}

function addBeat(
  db: ReturnType<typeof openDb>,
  gameId: number,
  day: number,
  participants: number[],
  seedId = 'price-complaint',
) {
  db.prepare(
    `INSERT INTO beats (game_id, day, tick, seed_id, participants_json, status) VALUES (?, ?, 3, ?, ?, 'resolved')`,
  ).run(gameId, day, seedId, JSON.stringify(participants));
}

describe('featuredHistory', () => {
  it('is empty when nobody has been featured (scheduled beats have no participants)', () => {
    const { db, gameId } = setup();
    expect(beatRepo.featuredHistory(db, gameId, 0, 1).size).toBe(0);
  });

  it('reports last featured day all-time and the count within the window', () => {
    const { db, gameId } = setup();
    addBeat(db, gameId, 2, [1]);
    addBeat(db, gameId, 5, [1]);
    addBeat(db, gameId, 6, [2]);
    addBeat(db, gameId, 20, [1]);
    // Casting day 21 → window starts day 14: colonist 1 has one recent feature (day 20).
    const h = beatRepo.featuredHistory(db, gameId, 14, 21);
    expect(h.get(1)).toEqual({ lastFeaturedDay: 20, featuresInLast7Days: 1 });
    expect(h.get(2)).toEqual({ lastFeaturedDay: 6, featuresInLast7Days: 0 });
    expect(h.has(3)).toBe(false);
  });

  it('excludes unprompted beats and the casting day itself', () => {
    const { db, gameId } = setup();
    addBeat(db, gameId, 4, [3], 'unprompted');
    addBeat(db, gameId, 5, [4]);
    const h = beatRepo.featuredHistory(db, gameId, 0, 5);
    expect(h.has(3)).toBe(false);
    expect(h.has(4)).toBe(false);
  });

  it('is scoped to the game', () => {
    const { db, gameId } = setup();
    const other = createNewGame(db, { playerName: 'Sam', backstory: 'x' }, { seed: 7 });
    addBeat(db, other, 2, [1]);
    expect(beatRepo.featuredHistory(db, gameId, 0, 10).size).toBe(0);
  });
});

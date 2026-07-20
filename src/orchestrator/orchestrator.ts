import type Database from 'better-sqlite3';
import { DEFAULT_SEED, STARTER_CAST } from '../content/starter-cast.js';
import { journalPayload, type JournalPayload } from '../shared/journal.js';
import type { SimState } from '../sim/types.js';
import { createRng } from '../sim/rng.js';
import { runTick } from '../sim/tick.js';
import {
  appendJournal,
  createGame,
  findActiveGame,
  loadGame,
  saveSnapshot,
  type GameSnapshot,
} from '../store/gameRepo.js';

// The only writer (docs/11): owns the tick protocol and every transaction boundary.
// AI calls (Phase 1+) will happen OUTSIDE these transactions, per docs/10.

const GAME_NAME = 'Outpost Tavern';

/** If no active game exists, creates one from the starter cast. Returns the active game id. */
export function ensureGame(db: Database.Database): number {
  const existing = findActiveGame(db);
  if (existing !== undefined) return existing;

  const create = db.transaction(() => {
    const gameId = createGame(db, {
      name: GAME_NAME,
      seed: DEFAULT_SEED,
      colonists: STARTER_CAST,
    });
    const createdPayload: JournalPayload = { type: 'game_created', seed: DEFAULT_SEED, name: GAME_NAME };
    appendJournal(db, gameId, [{ day: 1, tick: 0, type: createdPayload.type, payload: createdPayload }]);
    return gameId;
  });

  return create();
}

function snapshotToSimState(snapshot: GameSnapshot): SimState {
  return {
    day: snapshot.day,
    tick: snapshot.tick,
    colonists: snapshot.colonists.map((c) => ({
      id: c.id,
      name: c.name,
      sociability: c.sociability,
      present: c.present,
      departsAfterTick: c.departsAfterTick,
    })),
  };
}

export interface AdvanceResult {
  state: SimState;
  entries: { id: number; payload: JournalPayload }[];
}

/** Runs one tick in memory, then commits state + journal together in one transaction. */
export function advance(db: Database.Database, gameId: number): AdvanceResult {
  const snapshot = loadGame(db, gameId);
  if (!snapshot) throw new Error(`advance: no such game ${gameId}`);

  const simState = snapshotToSimState(snapshot);
  const rng = createRng(snapshot.seed, snapshot.rngPositions);
  const tickResult = runTick(simState, { type: 'advance' }, rng);

  // Validate every sim-emitted entry against the shared schema before it can be persisted
  // (docs/09 validation-ladder discipline, applied from day one even with zero AI involved).
  const validatedPayloads: JournalPayload[] = tickResult.entries.map((entry) => journalPayload.parse(entry));

  const commit = db.transaction(() => {
    const newSnapshot: GameSnapshot = {
      id: snapshot.id,
      name: snapshot.name,
      seed: snapshot.seed,
      day: tickResult.state.day,
      tick: tickResult.state.tick,
      rngPositions: rng.positions(),
      colonists: tickResult.state.colonists.map((c) => ({
        id: c.id,
        name: c.name,
        sociability: c.sociability,
        present: c.present,
        departsAfterTick: c.departsAfterTick,
      })),
    };
    saveSnapshot(db, newSnapshot);

    const ids = appendJournal(
      db,
      gameId,
      validatedPayloads.map((payload) => ({
        day: tickResult.state.day,
        tick: tickResult.state.tick,
        type: payload.type,
        payload,
      })),
    );

    return ids;
  });

  const ids = commit();

  return {
    state: tickResult.state,
    entries: validatedPayloads.map((payload, i) => ({ id: ids[i]!, payload })),
  };
}

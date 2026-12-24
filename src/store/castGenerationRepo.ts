import type Database from 'better-sqlite3';

// Persistence for the AI cast-generation lifecycle (docs/09 Contract 8, docs/10). Plain rows only:
// the orchestrator owns transaction boundaries and the game's `generating -> active` transition.

export type CastBatchStatus = 'pending' | 'failed' | 'complete';

/** The archetype fields sent to the model. Stats beyond these never leave the sim/store. */
export interface StoredArchetype {
  id: number;
  job: string;
  age: number;
  pronouns: string;
  sociability: number;
  traits: string[];
  wageRate: number;
  cash: number;
  mood: number;
  archetypeHint: string;
}

export interface StoredBatchColonist {
  slot: number;
  name: string;
  backstory: string;
  bioFacts: string[];
}

export interface StoredBatchResult {
  colonists: StoredBatchColonist[];
}

export interface CastBatchRow {
  gameId: number;
  batch: number;
  status: CastBatchStatus;
  archetypes: StoredArchetype[];
  result: StoredBatchResult | null;
}

interface DbRow {
  game_id: number;
  batch: number;
  status: CastBatchStatus;
  archetypes_json: string;
  result_json: string | null;
}

function fromDb(row: DbRow): CastBatchRow {
  return {
    gameId: row.game_id,
    batch: row.batch,
    status: row.status,
    archetypes: JSON.parse(row.archetypes_json) as StoredArchetype[],
    result: row.result_json ? (JSON.parse(row.result_json) as StoredBatchResult) : null,
  };
}

export function insertCastBatches(
  db: Database.Database,
  gameId: number,
  batches: StoredArchetype[][],
): void {
  const insert = db.prepare(
    `INSERT INTO cast_generation_batches (game_id, batch, status, archetypes_json, created_at)
     VALUES (?, ?, 'pending', ?, ?)`,
  );
  const now = new Date().toISOString();
  batches.forEach((archetypes, index) => {
    insert.run(gameId, index + 1, JSON.stringify(archetypes), now);
  });
}

export function listCastBatches(db: Database.Database, gameId: number): CastBatchRow[] {
  return (
    db
      .prepare('SELECT * FROM cast_generation_batches WHERE game_id = ? ORDER BY batch')
      .all(gameId) as DbRow[]
  ).map(fromDb);
}

/** The lowest-numbered batch that is not complete, or undefined when every batch is complete. */
export function findNextIncompleteBatch(
  db: Database.Database,
  gameId: number,
): CastBatchRow | undefined {
  const row = db
    .prepare(
      `SELECT * FROM cast_generation_batches
       WHERE game_id = ? AND status <> 'complete' ORDER BY batch LIMIT 1`,
    )
    .get(gameId) as DbRow | undefined;
  return row ? fromDb(row) : undefined;
}

export function getCastBatch(
  db: Database.Database,
  gameId: number,
  batch: number,
): CastBatchRow | undefined {
  const row = db
    .prepare('SELECT * FROM cast_generation_batches WHERE game_id = ? AND batch = ?')
    .get(gameId, batch) as DbRow | undefined;
  return row ? fromDb(row) : undefined;
}

/** Returns true when the batch was still `pending` and is now complete (idempotent otherwise). */
export function completeCastBatch(
  db: Database.Database,
  gameId: number,
  batch: number,
  result: StoredBatchResult,
): boolean {
  const changes = db
    .prepare(
      `UPDATE cast_generation_batches
       SET status = 'complete', result_json = ?, completed_at = ?
       WHERE game_id = ? AND batch = ? AND status = 'pending'`,
    )
    .run(JSON.stringify(result), new Date().toISOString(), gameId, batch).changes;
  return changes === 1;
}

export function failCastBatch(db: Database.Database, gameId: number, batch: number): boolean {
  return (
    db
      .prepare(
        `UPDATE cast_generation_batches SET status = 'failed'
         WHERE game_id = ? AND batch = ? AND status = 'pending'`,
      )
      .run(gameId, batch).changes === 1
  );
}

/** Explicit retry: moves the failed batch back to pending. False when nothing had failed. */
export function retryCastBatch(db: Database.Database, gameId: number): boolean {
  const failed = db
    .prepare(
      `SELECT batch FROM cast_generation_batches
       WHERE game_id = ? AND status = 'failed' ORDER BY batch LIMIT 1`,
    )
    .get(gameId) as { batch: number } | undefined;
  if (!failed) return false;
  return (
    db
      .prepare(
        `UPDATE cast_generation_batches SET status = 'pending'
         WHERE game_id = ? AND batch = ? AND status = 'failed'`,
      )
      .run(gameId, failed.batch).changes === 1
  );
}

/** Sets `generating -> active`. False when the game was not generating (idempotent finalize). */
export function activateGeneratedGame(db: Database.Database, gameId: number): boolean {
  return (
    db
      .prepare(`UPDATE games SET status = 'active' WHERE id = ? AND status = 'generating'`)
      .run(gameId).changes === 1
  );
}

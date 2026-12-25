import type Database from 'better-sqlite3';

// The durable queue behind background diary compression (docs/09 Contract 6, docs/10). One row per
// (colonist, requested day). `request_json` freezes the request so a restart resumes identical work.

export interface CompressionRequest {
  colonistId: number;
  throughDay: number;
  openingBefore: string;
  entriesToCompress: { day: number; text: string }[];
}

export type CompressionStatus = 'pending' | 'failed' | 'complete';

export interface CompressionRow {
  gameId: number;
  colonistId: number;
  requestedDay: number;
  throughDay: number;
  request: CompressionRequest;
  status: CompressionStatus;
}

interface DbRow {
  game_id: number;
  colonist_id: number;
  requested_day: number;
  through_day: number;
  request_json: string;
  status: CompressionStatus;
}

function fromDb(row: DbRow): CompressionRow {
  return {
    gameId: row.game_id,
    colonistId: row.colonist_id,
    requestedDay: row.requested_day,
    throughDay: row.through_day,
    request: JSON.parse(row.request_json) as CompressionRequest,
    status: row.status,
  };
}

/** True while a `pending` or `failed` row exists for the colonist (a failed one retries nightly). */
export function hasOpenCompression(
  db: Database.Database,
  gameId: number,
  colonistId: number,
): boolean {
  return (
    db
      .prepare(
        `SELECT 1 FROM pending_diary_compressions
         WHERE game_id = ? AND colonist_id = ? AND status IN ('pending', 'failed') LIMIT 1`,
      )
      .get(gameId, colonistId) !== undefined
  );
}

export function insertCompression(
  db: Database.Database,
  input: { gameId: number; requestedDay: number; request: CompressionRequest },
): void {
  db.prepare(
    `INSERT OR IGNORE INTO pending_diary_compressions
       (game_id, colonist_id, requested_day, through_day, request_json, status, created_at)
     VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
  ).run(
    input.gameId,
    input.request.colonistId,
    input.requestedDay,
    input.request.throughDay,
    JSON.stringify(input.request),
    new Date().toISOString(),
  );
}

/** The next `pending` row for the game, oldest request first. */
export function findNextPendingCompression(
  db: Database.Database,
  gameId: number,
): CompressionRow | undefined {
  const row = db
    .prepare(
      `SELECT * FROM pending_diary_compressions
       WHERE game_id = ? AND status = 'pending' ORDER BY requested_day, colonist_id LIMIT 1`,
    )
    .get(gameId) as DbRow | undefined;
  return row ? fromDb(row) : undefined;
}

export function getCompression(
  db: Database.Database,
  gameId: number,
  colonistId: number,
  requestedDay: number,
): CompressionRow | undefined {
  const row = db
    .prepare(
      `SELECT * FROM pending_diary_compressions
       WHERE game_id = ? AND colonist_id = ? AND requested_day = ?`,
    )
    .get(gameId, colonistId, requestedDay) as DbRow | undefined;
  return row ? fromDb(row) : undefined;
}

export function listCompressions(db: Database.Database, gameId: number): CompressionRow[] {
  return (
    db
      .prepare(
        'SELECT * FROM pending_diary_compressions WHERE game_id = ? ORDER BY requested_day, colonist_id',
      )
      .all(gameId) as DbRow[]
  ).map(fromDb);
}

/** pending -> failed. Returns false when the row was already settled elsewhere. */
export function markCompressionFailed(
  db: Database.Database,
  gameId: number,
  colonistId: number,
  requestedDay: number,
): boolean {
  return (
    db
      .prepare(
        `UPDATE pending_diary_compressions SET status = 'failed'
         WHERE game_id = ? AND colonist_id = ? AND requested_day = ? AND status = 'pending'`,
      )
      .run(gameId, colonistId, requestedDay).changes > 0
  );
}

/** pending -> complete. Returns false when the row was already settled elsewhere. */
export function markCompressionComplete(
  db: Database.Database,
  gameId: number,
  colonistId: number,
  requestedDay: number,
): boolean {
  return (
    db
      .prepare(
        `UPDATE pending_diary_compressions SET status = 'complete', completed_at = ?
         WHERE game_id = ? AND colonist_id = ? AND requested_day = ? AND status = 'pending'`,
      )
      .run(new Date().toISOString(), gameId, colonistId, requestedDay).changes > 0
  );
}

/** The nightly reset: every `failed` row becomes `pending` again. Returns how many were reset. */
export function resetFailedCompressions(db: Database.Database, gameId: number): number {
  return db
    .prepare(
      `UPDATE pending_diary_compressions SET status = 'pending'
       WHERE game_id = ? AND status = 'failed'`,
    )
    .run(gameId).changes;
}

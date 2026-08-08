import type Database from 'better-sqlite3';

export interface PendingSummaryRequest {
  daySlice: string;
}

export interface PendingSummaryRow {
  gameId: number;
  day: number;
  tick: number;
  request: PendingSummaryRequest;
  status: 'pending' | 'failed' | 'complete';
  journalId: number | null;
}

interface DbRow {
  game_id: number;
  day: number;
  tick: number;
  request_json: string;
  status: 'pending' | 'failed' | 'complete';
  journal_id: number | null;
}

function fromDb(row: DbRow): PendingSummaryRow {
  return {
    gameId: row.game_id,
    day: row.day,
    tick: row.tick,
    request: JSON.parse(row.request_json) as PendingSummaryRequest,
    status: row.status,
    journalId: row.journal_id,
  };
}

export function createPendingSummary(
  db: Database.Database,
  input: { gameId: number; day: number; tick: number; request: PendingSummaryRequest },
): void {
  db.prepare(
    `INSERT INTO pending_day_summaries
       (game_id, day, tick, request_json, status, created_at)
     VALUES (?, ?, ?, ?, 'pending', ?)`,
  ).run(
    input.gameId,
    input.day,
    input.tick,
    JSON.stringify(input.request),
    new Date().toISOString(),
  );
}

export function findPendingSummary(
  db: Database.Database,
  gameId: number,
): PendingSummaryRow | undefined {
  const row = db
    .prepare(
      `SELECT * FROM pending_day_summaries WHERE game_id = ? AND status IN ('pending', 'failed') ORDER BY day LIMIT 1`,
    )
    .get(gameId) as DbRow | undefined;
  return row ? fromDb(row) : undefined;
}

export function markPendingSummaryFailed(db: Database.Database, gameId: number, day: number): void {
  db.prepare(
    `UPDATE pending_day_summaries SET status = 'failed' WHERE game_id = ? AND day = ? AND status = 'pending'`,
  ).run(gameId, day);
}

export function retryPendingSummary(db: Database.Database, gameId: number, day: number): void {
  db.prepare(
    `UPDATE pending_day_summaries SET status = 'pending' WHERE game_id = ? AND day = ? AND status = 'failed'`,
  ).run(gameId, day);
}

export function getSummaryWork(
  db: Database.Database,
  gameId: number,
  day: number,
): PendingSummaryRow | undefined {
  const row = db
    .prepare('SELECT * FROM pending_day_summaries WHERE game_id = ? AND day = ?')
    .get(gameId, day) as DbRow | undefined;
  return row ? fromDb(row) : undefined;
}

export function completePendingSummary(
  db: Database.Database,
  gameId: number,
  day: number,
  journalId: number,
): void {
  db.prepare(
    `UPDATE pending_day_summaries
     SET status = 'complete', journal_id = ?, completed_at = ?
     WHERE game_id = ? AND day = ? AND status = 'pending'`,
  ).run(journalId, new Date().toISOString(), gameId, day);
}

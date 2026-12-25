import type Database from 'better-sqlite3';

export interface DiaryColonistRef {
  id: number;
  name: string;
}

export interface LiveFollowupRef {
  id: number;
  hint: string;
  earliestDay: number;
  expiresDay: number | null;
}

export interface PendingSummaryRequest {
  daySlice: string;
  /** Colonists eligible for a nightly diary line (docs/09 Contract 6). Old rows read as `[]`. */
  diaryColonists: DiaryColonistRef[];
  /** Open threads the summary may foreshadow (docs/07). Old rows read as `[]`. */
  liveFollowups: LiveFollowupRef[];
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

function parseRequest(json: string): PendingSummaryRequest {
  // Rows written before Phase 3 Step 7 have no `diaryColonists`; they read as an empty list.
  // Rows written before Phase 4 Step 2 have no `liveFollowups`; they read as an empty list.
  const parsed = JSON.parse(json) as {
    daySlice: string;
    diaryColonists?: DiaryColonistRef[];
    liveFollowups?: LiveFollowupRef[];
  };
  return {
    daySlice: parsed.daySlice,
    diaryColonists: parsed.diaryColonists ?? [],
    liveFollowups: parsed.liveFollowups ?? [],
  };
}

function fromDb(row: DbRow): PendingSummaryRow {
  return {
    gameId: row.game_id,
    day: row.day,
    tick: row.tick,
    request: parseRequest(row.request_json),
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

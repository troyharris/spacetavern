import type Database from 'better-sqlite3';

// store/ has no game logic (docs/11). Follow-ups are stored here; validation clamps them
// (narrator), the close transaction expires them (`expireThrough`), and the scheduler's tick
// transaction consumes them (`consumeFollowup`).

export interface FollowupRow {
  id: number;
  hint: string;
  participants: number[];
  earliestDay: number;
  expiresDay: number | null;
  status: string;
  /** Day the follow-up was scheduled; 0 for rows created before migration 014. */
  createdDay: number;
  sourceBeatId: number | null;
  consumedBeatId: number | null;
}

interface FollowupDbRow {
  id: number;
  hint: string;
  participants_json: string;
  earliest_day: number;
  expires_day: number | null;
  status: string;
  created_day: number;
  source_beat_id: number | null;
  consumed_beat_id: number | null;
}

function fromDbRow(row: FollowupDbRow): FollowupRow {
  return {
    id: row.id,
    hint: row.hint,
    participants: JSON.parse(row.participants_json) as number[],
    earliestDay: row.earliest_day,
    expiresDay: row.expires_day,
    status: row.status,
    createdDay: row.created_day,
    sourceBeatId: row.source_beat_id,
    consumedBeatId: row.consumed_beat_id,
  };
}

export function insertFollowup(
  db: Database.Database,
  gameId: number,
  input: {
    hint: string;
    participants: number[];
    earliestDay: number;
    expiresDay: number | null;
    createdDay: number;
    sourceBeatId: number | null;
  },
): number {
  const result = db
    .prepare(
      `INSERT INTO followups
         (game_id, hint, participants_json, earliest_day, expires_day, status, created_day, source_beat_id)
       VALUES (?, ?, ?, ?, ?, 'live', ?, ?)`,
    )
    .run(
      gameId,
      input.hint,
      JSON.stringify(input.participants),
      input.earliestDay,
      input.expiresDay,
      input.createdDay,
      input.sourceBeatId,
    );
  return Number(result.lastInsertRowid);
}

export function listFollowups(db: Database.Database, gameId: number): FollowupRow[] {
  const rows = db
    .prepare('SELECT * FROM followups WHERE game_id = ? ORDER BY id')
    .all(gameId) as FollowupDbRow[];
  return rows.map(fromDbRow);
}

export function countLive(db: Database.Database, gameId: number): number {
  const row = db
    .prepare(`SELECT COUNT(*) AS n FROM followups WHERE game_id = ? AND status = 'live'`)
    .get(gameId) as { n: number };
  return row.n;
}

/** Live follow-ups ordered by id. */
export function listLive(db: Database.Database, gameId: number): FollowupRow[] {
  const rows = db
    .prepare(`SELECT * FROM followups WHERE game_id = ? AND status = 'live' ORDER BY id`)
    .all(gameId) as FollowupDbRow[];
  return rows.map(fromDbRow);
}

/**
 * Marks every live follow-up with `expires_day < newDay` as expired and returns their ids in id
 * order (the caller journals `followup_expired`). Rows with a null expiry never expire here;
 * migration 014 backfilled legacy nulls.
 */
export function expireThrough(db: Database.Database, gameId: number, newDay: number): number[] {
  const ids = (
    db
      .prepare(
        `SELECT id FROM followups
         WHERE game_id = ? AND status = 'live' AND expires_day IS NOT NULL AND expires_day < ?
         ORDER BY id`,
      )
      .all(gameId, newDay) as { id: number }[]
  ).map((r) => r.id);
  const mark = db.prepare(`UPDATE followups SET status = 'expired' WHERE id = ?`);
  for (const id of ids) mark.run(id);
  return ids;
}

/** The scheduler fired this follow-up as a beat: `live` -> `consumed`, atomic with the tick. */
export function consumeFollowup(db: Database.Database, followupId: number, beatId: number): void {
  const changed = db
    .prepare(
      `UPDATE followups SET status = 'consumed', consumed_beat_id = ? WHERE id = ? AND status = 'live'`,
    )
    .run(beatId, followupId).changes;
  if (changed !== 1) throw new Error(`consumeFollowup: follow-up ${followupId} is not live`);
}

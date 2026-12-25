import type Database from 'better-sqlite3';

// store/ has no game logic (docs/11). Followups are stored and journaled but never scheduled
// into a beat at slice (plan decision — the scheduler stub ignores this table; docs/07's
// follow-up-driven arcs land with the full scheduler).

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
  input: { hint: string; participants: number[]; earliestDay: number; expiresDay: number | null },
): number {
  const result = db
    .prepare(
      `INSERT INTO followups (game_id, hint, participants_json, earliest_day, expires_day, status)
       VALUES (?, ?, ?, ?, ?, 'live')`,
    )
    .run(
      gameId,
      input.hint,
      JSON.stringify(input.participants),
      input.earliestDay,
      input.expiresDay,
    );
  return Number(result.lastInsertRowid);
}

export function listFollowups(db: Database.Database, gameId: number): FollowupRow[] {
  const rows = db
    .prepare('SELECT * FROM followups WHERE game_id = ? ORDER BY id')
    .all(gameId) as FollowupDbRow[];
  return rows.map(fromDbRow);
}

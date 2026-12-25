import type Database from 'better-sqlite3';

// Diaries (docs/05 warm tier, docs/10): one row per colonist, created lazily on the first nightly
// line. store/ holds no game logic — word counting, compression planning, and the idempotence
// rule live in narrator/diary.ts; this file only reads and writes rows.

export interface DiaryEntry {
  day: number;
  text: string;
}

export interface DiaryRow {
  colonistId: number;
  opening: string;
  entries: DiaryEntry[];
  compressedThroughDay: number;
  updatedDay: number;
}

interface DiaryDbRow {
  colonist_id: number;
  opening: string;
  entries_json: string;
  compressed_through_day: number;
  updated_day: number;
}

function fromDb(row: DiaryDbRow): DiaryRow {
  return {
    colonistId: row.colonist_id,
    opening: row.opening,
    entries: JSON.parse(row.entries_json) as DiaryEntry[],
    compressedThroughDay: row.compressed_through_day,
    updatedDay: row.updated_day,
  };
}

export function getDiary(
  db: Database.Database,
  gameId: number,
  colonistId: number,
): DiaryRow | undefined {
  const row = db
    .prepare('SELECT * FROM diaries WHERE game_id = ? AND colonist_id = ?')
    .get(gameId, colonistId) as DiaryDbRow | undefined;
  return row ? fromDb(row) : undefined;
}

export function getDiaries(
  db: Database.Database,
  gameId: number,
  colonistIds: number[],
): Record<number, DiaryRow> {
  const result: Record<number, DiaryRow> = {};
  for (const id of colonistIds) {
    const row = getDiary(db, gameId, id);
    if (row) result[id] = row;
  }
  return result;
}

/** Insert or replace one diary row (the caller computed the new contents). */
export function saveDiary(db: Database.Database, gameId: number, diary: DiaryRow): void {
  db.prepare(
    `INSERT INTO diaries (game_id, colonist_id, opening, entries_json, compressed_through_day, updated_day)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (game_id, colonist_id) DO UPDATE SET
       opening = excluded.opening,
       entries_json = excluded.entries_json,
       compressed_through_day = excluded.compressed_through_day,
       updated_day = excluded.updated_day`,
  ).run(
    gameId,
    diary.colonistId,
    diary.opening,
    JSON.stringify(diary.entries),
    diary.compressedThroughDay,
    diary.updatedDay,
  );
}

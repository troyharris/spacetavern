import type Database from 'better-sqlite3';

// store/ has no game logic (docs/11). Memories are hot-tier context (docs/05): per colonist,
// top-K by importance/recency, always included when that colonist appears in a prompt.

export interface MemoryRow {
  id: number;
  colonistId: number;
  day: number;
  text: string;
  importance: number;
  tags: string[];
}

interface MemoryDbRow {
  id: number;
  colonist_id: number;
  day: number;
  text: string;
  importance: number;
  tags_json: string;
}

function fromDbRow(row: MemoryDbRow): MemoryRow {
  return {
    id: row.id,
    colonistId: row.colonist_id,
    day: row.day,
    text: row.text,
    importance: row.importance,
    tags: JSON.parse(row.tags_json) as string[],
  };
}

export function insertMemory(
  db: Database.Database,
  gameId: number,
  input: { colonistId: number; day: number; text: string; importance: number; tags: string[] },
): number {
  const result = db
    .prepare(
      `INSERT INTO memories (game_id, colonist_id, day, text, importance, tags_json) VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(
      gameId,
      input.colonistId,
      input.day,
      input.text,
      input.importance,
      JSON.stringify(input.tags),
    );
  return Number(result.lastInsertRowid);
}

/** Upper bound on candidate rows per colonist; JS ranks these by effective importance. */
export const MEMORY_CANDIDATE_LIMIT = 50;
/** Rows older than this many days that are not importance 5 have fully decayed (docs/05). */
export const MEMORY_CANDIDATE_WINDOW_DAYS = 240;

/**
 * Bounded candidate set per colonist for the hot tier (docs/05 decay contract): every
 * importance-5 memory plus anything from the last 240 days, ordered importance desc, day desc,
 * id desc, at most 50 rows. The store applies no decay math (that is sim/memory.ts); the
 * orchestrator ranks these rows by effective importance.
 */
export function memoryCandidatesByColonist(
  db: Database.Database,
  gameId: number,
  colonistIds: number[],
  currentDay: number,
): Record<number, MemoryRow[]> {
  const result: Record<number, MemoryRow[]> = {};
  const stmt = db.prepare(
    `SELECT * FROM memories
     WHERE game_id = ? AND colonist_id = ? AND (importance = 5 OR day > ?)
     ORDER BY importance DESC, day DESC, id DESC LIMIT ?`,
  );
  for (const colonistId of colonistIds) {
    const rows = stmt.all(
      gameId,
      colonistId,
      currentDay - MEMORY_CANDIDATE_WINDOW_DAYS,
      MEMORY_CANDIDATE_LIMIT,
    ) as MemoryDbRow[];
    result[colonistId] = rows.map(fromDbRow);
  }
  return result;
}

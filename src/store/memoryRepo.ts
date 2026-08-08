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

const TOP_MEMORIES_PER_COLONIST = 5; // docs/05 assumption: K=5

/** Top-K memories per colonist by importance desc, recency desc (docs/05 hot tier). */
export function topMemoriesByColonist(
  db: Database.Database,
  gameId: number,
  colonistIds: number[],
): Record<number, MemoryRow[]> {
  const result: Record<number, MemoryRow[]> = {};
  const stmt = db.prepare(
    `SELECT * FROM memories WHERE game_id = ? AND colonist_id = ?
     ORDER BY importance DESC, day DESC, id DESC LIMIT ?`,
  );
  for (const colonistId of colonistIds) {
    const rows = stmt.all(gameId, colonistId, TOP_MEMORIES_PER_COLONIST) as MemoryDbRow[];
    result[colonistId] = rows.map(fromDbRow);
  }
  return result;
}

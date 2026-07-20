import type Database from 'better-sqlite3';

// store/ has no game logic (docs/11): these are plain rows, not sim types. The orchestrator
// translates between this shape and src/sim's SimState. No transactions in here — the
// orchestrator owns transaction boundaries (docs/10: one tick = one transaction).

export interface ColonistInput {
  id: number;
  name: string;
  sociability: number;
}

export interface ColonistRow {
  id: number;
  name: string;
  sociability: number;
  present: boolean;
  departsAfterTick: number | null;
}

export interface GameSnapshot {
  id: number;
  name: string;
  seed: number;
  day: number;
  tick: number;
  rngPositions: Record<string, number>;
  colonists: ColonistRow[];
}

interface PresenceJson {
  present: boolean;
  departsAfterTick: number | null;
}

interface GameRow {
  id: number;
  name: string;
  seed: number;
  day: number;
  tick: number;
  rng_positions_json: string;
}

interface ColonistDbRow {
  id: number;
  name: string;
  sociability: number;
  presence_json: string;
}

interface JournalDbRow {
  id: number;
  day: number;
  tick: number;
  type: string;
  payload_json: string;
}

export interface JournalEntryInput {
  day: number;
  tick: number;
  type: string;
  payload: unknown;
}

export interface JournalRow {
  id: number;
  day: number;
  tick: number;
  type: string;
  payload: unknown;
}

export function createGame(
  db: Database.Database,
  input: { name: string; seed: number; colonists: ColonistInput[] },
): number {
  const result = db
    .prepare(
      `INSERT INTO games (name, created_at, seed, status, day, tick, schema_version, rng_positions_json)
       VALUES (?, ?, ?, 'active', 1, 0, 1, '{}')`,
    )
    .run(input.name, new Date().toISOString(), input.seed);
  const gameId = Number(result.lastInsertRowid);

  const insertColonist = db.prepare(
    `INSERT INTO colonists (id, game_id, name, sociability, presence_json) VALUES (?, ?, ?, ?, ?)`,
  );
  const absentPresence: PresenceJson = { present: false, departsAfterTick: null };
  for (const colonist of input.colonists) {
    insertColonist.run(
      colonist.id,
      gameId,
      colonist.name,
      colonist.sociability,
      JSON.stringify(absentPresence),
    );
  }

  return gameId;
}

export function loadGame(db: Database.Database, gameId: number): GameSnapshot | undefined {
  const gameRow = db
    .prepare('SELECT id, name, seed, day, tick, rng_positions_json FROM games WHERE id = ?')
    .get(gameId) as GameRow | undefined;
  if (!gameRow) return undefined;

  const colonistRows = db
    .prepare('SELECT id, name, sociability, presence_json FROM colonists WHERE game_id = ? ORDER BY id')
    .all(gameId) as ColonistDbRow[];

  return {
    id: gameRow.id,
    name: gameRow.name,
    seed: gameRow.seed,
    day: gameRow.day,
    tick: gameRow.tick,
    rngPositions: JSON.parse(gameRow.rng_positions_json) as Record<string, number>,
    colonists: colonistRows.map((row) => {
      const presence = JSON.parse(row.presence_json) as PresenceJson;
      return {
        id: row.id,
        name: row.name,
        sociability: row.sociability,
        present: presence.present,
        departsAfterTick: presence.departsAfterTick,
      };
    }),
  };
}

export function saveSnapshot(db: Database.Database, snapshot: GameSnapshot): void {
  db.prepare('UPDATE games SET day = ?, tick = ?, rng_positions_json = ? WHERE id = ?').run(
    snapshot.day,
    snapshot.tick,
    JSON.stringify(snapshot.rngPositions),
    snapshot.id,
  );

  const updateColonist = db.prepare(
    'UPDATE colonists SET presence_json = ? WHERE id = ? AND game_id = ?',
  );
  for (const colonist of snapshot.colonists) {
    const presence: PresenceJson = {
      present: colonist.present,
      departsAfterTick: colonist.departsAfterTick,
    };
    updateColonist.run(JSON.stringify(presence), colonist.id, snapshot.id);
  }
}

/** Returns the assigned journal row ids, in the same order as `entries`. */
export function appendJournal(
  db: Database.Database,
  gameId: number,
  entries: JournalEntryInput[],
): number[] {
  const insert = db.prepare(
    'INSERT INTO journal (game_id, day, tick, type, payload_json) VALUES (?, ?, ?, ?, ?)',
  );
  const ids: number[] = [];
  for (const entry of entries) {
    const result = insert.run(gameId, entry.day, entry.tick, entry.type, JSON.stringify(entry.payload));
    ids.push(Number(result.lastInsertRowid));
  }
  return ids;
}

export function listJournal(db: Database.Database, gameId: number): JournalRow[] {
  const rows = db
    .prepare('SELECT id, day, tick, type, payload_json FROM journal WHERE game_id = ? ORDER BY id')
    .all(gameId) as JournalDbRow[];
  return rows.map((row) => ({
    id: row.id,
    day: row.day,
    tick: row.tick,
    type: row.type,
    payload: JSON.parse(row.payload_json) as unknown,
  }));
}

export function findActiveGame(db: Database.Database): number | undefined {
  const row = db.prepare("SELECT id FROM games WHERE status = 'active' LIMIT 1").get() as
    | { id: number }
    | undefined;
  return row?.id;
}

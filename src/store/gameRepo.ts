import type Database from 'better-sqlite3';
import { CURRENT_SCHEMA_VERSION } from './migrations/index.js';

// store/ has no game logic (docs/11): these are plain rows, not sim types. The orchestrator
// translates between this shape and src/sim's SimState. No transactions in here — the
// orchestrator owns transaction boundaries (docs/10: one tick = one transaction).

export interface ColonistInput {
  id: number;
  name: string;
  age: number;
  pronouns: string;
  sociability: number;
  job: string;
  wageRate: number;
  traits: string[];
  mood: number;
  cash: number;
  backstory: string;
  bioFacts: string[];
}

export interface ColonistRow {
  id: number;
  name: string;
  age: number;
  pronouns: string;
  sociability: number;
  present: boolean;
  departsAfterTick: number | null;
  job: string;
  wageRate: number;
  portraitRef: string | null;
  traits: string[];
  mood: number;
  cash: number;
  intoxication: number;
  backstory: string;
  bioFacts: string[];
}

export interface RelationshipRow {
  sourceId: number;
  targetId: number;
  affinity: number;
  romance: number;
  note: string | null;
}

export interface TavernRow {
  cash: number;
  reputation: number;
  revenueToday: number;
  drinksToday: number;
}

export interface MenuItemRow {
  key: string;
  name: string;
  price: number;
  stock: number | null;
}

export interface PlayerRow {
  name: string;
  backstory: string;
}

export type GamePhase = 'evening' | 'closed';

export interface GameSnapshot {
  id: number;
  name: string;
  seed: number;
  day: number;
  tick: number;
  phase: GamePhase;
  schemaVersion: number;
  rngPositions: Record<string, number>;
  colonists: ColonistRow[];
  relationships: RelationshipRow[];
  tavern: TavernRow;
  menu: MenuItemRow[];
  player: PlayerRow;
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
  phase: string;
  schema_version: number;
  rng_positions_json: string;
}

interface ColonistDbRow {
  id: number;
  name: string;
  age: number;
  pronouns: string;
  sociability: number;
  presence_json: string;
  job: string;
  wage_rate: number;
  portrait_ref: string | null;
  traits_json: string;
  mood: number;
  cash: number;
  intoxication: number;
  backstory: string;
  bio_facts_json: string;
}

interface RelationshipDbRow {
  source_id: number;
  target_id: number;
  affinity: number;
  romance: number;
  note: string | null;
}

interface TavernDbRow {
  cash: number;
  reputation: number;
  revenue_today: number;
  drinks_today: number;
}

interface MenuItemDbRow {
  item_key: string;
  name: string;
  price: number;
  stock: number | null;
}

interface PlayerDbRow {
  name: string;
  backstory: string;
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
  input: {
    name: string;
    seed: number;
    colonists: ColonistInput[];
    player: { name: string; backstory: string };
    tavern: { cash: number; reputation: number };
    menu: { key: string; name: string; price: number; stock: number | null }[];
  },
): number {
  const result = db
    .prepare(
      `INSERT INTO games (name, created_at, seed, status, day, tick, phase, schema_version, rng_positions_json)
       VALUES (?, ?, ?, 'active', 1, 0, 'evening', ?, '{}')`,
    )
    .run(input.name, new Date().toISOString(), input.seed, CURRENT_SCHEMA_VERSION);
  const gameId = Number(result.lastInsertRowid);

  const insertColonist = db.prepare(
    `INSERT INTO colonists
       (id, game_id, name, age, pronouns, sociability, presence_json, job, wage_rate,
        traits_json, mood, cash, intoxication, backstory, bio_facts_json, portrait_ref)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, NULL)`,
  );
  const absentPresence: PresenceJson = { present: false, departsAfterTick: null };
  for (const colonist of input.colonists) {
    insertColonist.run(
      colonist.id,
      gameId,
      colonist.name,
      colonist.age,
      colonist.pronouns,
      colonist.sociability,
      JSON.stringify(absentPresence),
      colonist.job,
      colonist.wageRate,
      JSON.stringify(colonist.traits),
      colonist.mood,
      colonist.cash,
      colonist.backstory,
      JSON.stringify(colonist.bioFacts),
    );
  }

  db.prepare('INSERT INTO player (game_id, name, backstory) VALUES (?, ?, ?)').run(
    gameId,
    input.player.name,
    input.player.backstory,
  );

  db.prepare(
    `INSERT INTO tavern (game_id, cash, reputation, revenue_today, drinks_today)
     VALUES (?, ?, ?, 0, 0)`,
  ).run(gameId, input.tavern.cash, input.tavern.reputation);

  const insertMenuItem = db.prepare(
    'INSERT INTO menu_items (game_id, item_key, name, price, stock) VALUES (?, ?, ?, ?, ?)',
  );
  for (const item of input.menu) {
    insertMenuItem.run(gameId, item.key, item.name, item.price, item.stock);
  }

  return gameId;
}

export function loadGame(db: Database.Database, gameId: number): GameSnapshot | undefined {
  const gameRow = db
    .prepare(
      'SELECT id, name, seed, day, tick, phase, schema_version, rng_positions_json FROM games WHERE id = ?',
    )
    .get(gameId) as GameRow | undefined;
  if (!gameRow) return undefined;

  const colonistRows = db
    .prepare(
      `SELECT id, name, age, pronouns, sociability, presence_json, job, wage_rate, traits_json,
              mood, cash, intoxication, backstory, bio_facts_json, portrait_ref
       FROM colonists WHERE game_id = ? ORDER BY id`,
    )
    .all(gameId) as ColonistDbRow[];

  const relationshipRows = db
    .prepare(
      'SELECT source_id, target_id, affinity, romance, note FROM relationships WHERE game_id = ?',
    )
    .all(gameId) as RelationshipDbRow[];

  const tavernRow = db
    .prepare('SELECT cash, reputation, revenue_today, drinks_today FROM tavern WHERE game_id = ?')
    .get(gameId) as TavernDbRow | undefined;
  if (!tavernRow) throw new Error(`loadGame: no tavern row for game ${gameId}`);

  const menuRows = db
    .prepare(
      'SELECT item_key, name, price, stock FROM menu_items WHERE game_id = ? ORDER BY item_key',
    )
    .all(gameId) as MenuItemDbRow[];

  const playerRow = db
    .prepare('SELECT name, backstory FROM player WHERE game_id = ?')
    .get(gameId) as PlayerDbRow | undefined;
  if (!playerRow) throw new Error(`loadGame: no player row for game ${gameId}`);

  return {
    id: gameRow.id,
    name: gameRow.name,
    seed: gameRow.seed,
    day: gameRow.day,
    tick: gameRow.tick,
    phase: gameRow.phase as GamePhase,
    schemaVersion: gameRow.schema_version,
    rngPositions: JSON.parse(gameRow.rng_positions_json) as Record<string, number>,
    colonists: colonistRows.map((row) => {
      const presence = JSON.parse(row.presence_json) as PresenceJson;
      return {
        id: row.id,
        name: row.name,
        age: row.age,
        pronouns: row.pronouns,
        sociability: row.sociability,
        present: presence.present,
        departsAfterTick: presence.departsAfterTick,
        job: row.job,
        wageRate: row.wage_rate,
        portraitRef: row.portrait_ref,
        traits: JSON.parse(row.traits_json) as string[],
        mood: row.mood,
        cash: row.cash,
        intoxication: row.intoxication,
        backstory: row.backstory,
        bioFacts: JSON.parse(row.bio_facts_json) as string[],
      };
    }),
    relationships: relationshipRows.map((row) => ({
      sourceId: row.source_id,
      targetId: row.target_id,
      affinity: row.affinity,
      romance: row.romance,
      note: row.note,
    })),
    tavern: {
      cash: tavernRow.cash,
      reputation: tavernRow.reputation,
      revenueToday: tavernRow.revenue_today,
      drinksToday: tavernRow.drinks_today,
    },
    menu: menuRows.map((row) => ({
      key: row.item_key,
      name: row.name,
      price: row.price,
      stock: row.stock,
    })),
    player: { name: playerRow.name, backstory: playerRow.backstory },
  };
}

export function saveSnapshot(db: Database.Database, snapshot: GameSnapshot): void {
  db.prepare(
    'UPDATE games SET day = ?, tick = ?, phase = ?, rng_positions_json = ? WHERE id = ?',
  ).run(
    snapshot.day,
    snapshot.tick,
    snapshot.phase,
    JSON.stringify(snapshot.rngPositions),
    snapshot.id,
  );

  const updateColonist = db.prepare(
    `UPDATE colonists
     SET presence_json = ?, job = ?, traits_json = ?, mood = ?, cash = ?, intoxication = ?,
         backstory = ?, bio_facts_json = ?
     WHERE id = ? AND game_id = ?`,
  );
  for (const colonist of snapshot.colonists) {
    const presence: PresenceJson = {
      present: colonist.present,
      departsAfterTick: colonist.departsAfterTick,
    };
    updateColonist.run(
      JSON.stringify(presence),
      colonist.job,
      JSON.stringify(colonist.traits),
      colonist.mood,
      colonist.cash,
      colonist.intoxication,
      colonist.backstory,
      JSON.stringify(colonist.bioFacts),
      colonist.id,
      snapshot.id,
    );
  }

  db.prepare(
    'UPDATE tavern SET cash = ?, reputation = ?, revenue_today = ?, drinks_today = ? WHERE game_id = ?',
  ).run(
    snapshot.tavern.cash,
    snapshot.tavern.reputation,
    snapshot.tavern.revenueToday,
    snapshot.tavern.drinksToday,
    snapshot.id,
  );

  // Relationships are sparse (docs/10) — upsert whatever edges the snapshot carries. Empty at
  // slice-Chunk-1 (no effects wired yet); the reducer (Chunk 2) is what starts populating this.
  const upsertRelationship = db.prepare(
    `INSERT INTO relationships (game_id, source_id, target_id, affinity, romance, note)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (game_id, source_id, target_id)
     DO UPDATE SET affinity = excluded.affinity, romance = excluded.romance, note = excluded.note`,
  );
  for (const rel of snapshot.relationships) {
    upsertRelationship.run(
      snapshot.id,
      rel.sourceId,
      rel.targetId,
      rel.affinity,
      rel.romance,
      rel.note,
    );
  }
}

/** Lighter than saveSnapshot — for RNG draws taken after the main tick commit (Chunk 5 casting). */
export function updateRngPositions(
  db: Database.Database,
  gameId: number,
  rngPositions: Record<string, number>,
): void {
  db.prepare('UPDATE games SET rng_positions_json = ? WHERE id = ?').run(
    JSON.stringify(rngPositions),
    gameId,
  );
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
    const result = insert.run(
      gameId,
      entry.day,
      entry.tick,
      entry.type,
      JSON.stringify(entry.payload),
    );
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

export function listJournalForDay(
  db: Database.Database,
  gameId: number,
  day: number,
): JournalRow[] {
  const rows = db
    .prepare(
      'SELECT id, day, tick, type, payload_json FROM journal WHERE game_id = ? AND day = ? ORDER BY id',
    )
    .all(gameId, day) as JournalDbRow[];
  return rows.map((row) => ({
    id: row.id,
    day: row.day,
    tick: row.tick,
    type: row.type,
    payload: JSON.parse(row.payload_json) as unknown,
  }));
}

export interface GameListRow {
  id: number;
  name: string;
  day: number;
  phase: GamePhase;
  status: string;
  playerName: string;
}

export function listGames(db: Database.Database): GameListRow[] {
  const rows = db
    .prepare(
      `SELECT g.id, g.name, g.day, g.phase, g.status, p.name AS player_name
       FROM games g JOIN player p ON p.game_id = g.id
       ORDER BY g.id DESC`,
    )
    .all() as {
    id: number;
    name: string;
    day: number;
    phase: string;
    status: string;
    player_name: string;
  }[];
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    day: row.day,
    phase: row.phase as GamePhase,
    status: row.status,
    playerName: row.player_name,
  }));
}

export function findActiveGame(db: Database.Database): number | undefined {
  const row = db.prepare("SELECT id FROM games WHERE status = 'active' LIMIT 1").get() as
    { id: number } | undefined;
  return row?.id;
}

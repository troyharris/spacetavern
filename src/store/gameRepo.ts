import type Database from 'better-sqlite3';
import { CURRENT_SCHEMA_VERSION } from './migrations/index.js';

// store/ has no game logic (docs/11): these are plain rows, not sim types. The orchestrator
// translates between this shape and src/sim's SimState. No transactions in here — the
// orchestrator owns transaction boundaries (docs/10: one tick = one transaction).

export type ColonistStatus = 'active';
export type RelationshipKind =
  'neutral' | 'friends' | 'rivals' | 'lovers' | 'partners' | 'estranged';

const RELATIONSHIP_KINDS: readonly string[] = [
  'neutral',
  'friends',
  'rivals',
  'lovers',
  'partners',
  'estranged',
];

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
  status: ColonistStatus;
  presentTicksToday: number[];
}

export interface RelationshipRow {
  sourceId: number;
  targetId: number;
  affinity: number;
  romance: number;
  note: string | null;
  kind: RelationshipKind;
  /** Day the current kind began (docs/05); 0 for legacy rows. */
  kindSinceDay: number;
}

export interface TavernRow {
  cash: number;
  reputation: number;
  revenueToday: number;
  drinksToday: number;
  openingCash: number;
  costOfGoodsToday: number;
  restockSpendToday: number;
  otherIncomeToday: number;
  otherExpenseToday: number;
  upkeep: number;
  insolvencySinceDay: number | null;
  unpromptedActionsToday: number;
  /** The evening's drawn beat budget (docs/07); 3 for legacy rows. */
  beatBudgetToday: number;
}

export interface MenuItemRow {
  key: string;
  name: string;
  displayOrder: number;
  unitCost: number;
  referencePrice: number;
  price: number;
  stock: number | null;
  pendingRestock: number;
}

export interface EconomyShoveRow {
  id: string;
  index: 'wage' | 'supply_cost';
  amount: number;
  startDay: number;
  decayDays: number;
}

export interface ColonyEventHistoryRow {
  day: number;
  eventId: string;
}

export interface EconomyRow {
  wageIndex: number;
  supplyCostIndex: number;
  activeShoves: EconomyShoveRow[];
  /** The last colony events rolled (docs/03); empty for legacy rows. */
  colonyEventHistory: ColonyEventHistoryRow[];
}

export interface PlayerRow {
  name: string;
  backstory: string;
}

export type GamePhase = 'evening' | 'closed';
export type GameStatus = 'generating' | 'active' | 'finished';
export type FinishedReason = 'bankruptcy';

export interface GameSnapshot {
  id: number;
  name: string;
  seed: number;
  day: number;
  tick: number;
  phase: GamePhase;
  schemaVersion: number;
  status: GameStatus;
  finishedReason: FinishedReason | null;
  finishedDay: number | null;
  rngPositions: Record<string, number>;
  colonists: ColonistRow[];
  relationships: RelationshipRow[];
  tavern: TavernRow;
  menu: MenuItemRow[];
  economy: EconomyRow;
  player: PlayerRow;
}

interface PresenceJson {
  present: boolean;
  departsAfterTick: number | null;
  /** Absent in rows written before Phase 3; reads as []. */
  presentTicksToday?: number[];
}

interface GameRow {
  id: number;
  name: string;
  seed: number;
  day: number;
  tick: number;
  phase: string;
  schema_version: number;
  status: string;
  finished_reason: string | null;
  finished_day: number | null;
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
  status: string;
}

interface RelationshipDbRow {
  source_id: number;
  target_id: number;
  affinity: number;
  romance: number;
  note: string | null;
  kind: string;
  kind_since_day: number;
}

interface TavernDbRow {
  cash: number;
  reputation: number;
  revenue_today: number;
  drinks_today: number;
  opening_cash: number;
  cost_of_goods_today: number;
  restock_spend_today: number;
  other_income_today: number;
  other_expense_today: number;
  upkeep: number;
  insolvency_since_day: number | null;
  unprompted_actions_today: number;
  beat_budget_today: number;
}

interface MenuItemDbRow {
  item_key: string;
  name: string;
  display_order: number;
  unit_cost: number;
  reference_price: number;
  price: number;
  stock: number | null;
  pending_restock: number;
}

interface EconomyDbRow {
  wage_index: number;
  supply_cost_index: number;
  active_shoves_json: string;
  colony_event_history_json: string;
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

export interface WorldRowsInput {
  colonists: ColonistInput[];
  tavern: {
    cash: number;
    reputation: number;
    openingCash?: number;
    costOfGoodsToday?: number;
    restockSpendToday?: number;
    otherIncomeToday?: number;
    otherExpenseToday?: number;
    upkeep?: number;
    insolvencySinceDay?: number | null;
  };
  menu: {
    key: string;
    name: string;
    displayOrder?: number;
    unitCost?: number;
    referencePrice?: number;
    price: number;
    stock: number | null;
    pendingRestock?: number;
  }[];
  economy?: Omit<EconomyRow, 'colonyEventHistory'>;
}

/** Inserts the colonist, tavern, menu, and economy rows for an existing game. Shared by
 * `createGame` and the cast-generation finalize transaction (docs/09 Contract 8). */
export function insertWorldRows(
  db: Database.Database,
  gameId: number,
  input: WorldRowsInput,
): void {
  const insertColonist = db.prepare(
    `INSERT INTO colonists
       (id, game_id, name, age, pronouns, sociability, presence_json, job, wage_rate,
        traits_json, mood, cash, intoxication, backstory, bio_facts_json, portrait_ref)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, NULL)`,
  );
  const absentPresence: PresenceJson = {
    present: false,
    departsAfterTick: null,
    presentTicksToday: [],
  };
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

  db.prepare(
    `INSERT INTO tavern
       (game_id, cash, reputation, revenue_today, drinks_today, opening_cash,
        cost_of_goods_today, restock_spend_today, other_income_today, other_expense_today,
        upkeep, insolvency_since_day)
     VALUES (?, ?, ?, 0, 0, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    gameId,
    input.tavern.cash,
    input.tavern.reputation,
    input.tavern.openingCash ?? 0,
    input.tavern.costOfGoodsToday ?? 0,
    input.tavern.restockSpendToday ?? 0,
    input.tavern.otherIncomeToday ?? 0,
    input.tavern.otherExpenseToday ?? 0,
    input.tavern.upkeep ?? 0,
    input.tavern.insolvencySinceDay ?? null,
  );

  const insertMenuItem = db.prepare(
    `INSERT INTO menu_items
       (game_id, item_key, name, display_order, unit_cost, reference_price, price, stock,
        pending_restock)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const item of input.menu) {
    insertMenuItem.run(
      gameId,
      item.key,
      item.name,
      item.displayOrder ?? 0,
      item.unitCost ?? 0,
      item.referencePrice ?? 0,
      item.price,
      item.stock,
      item.pendingRestock ?? 0,
    );
  }

  const economy = input.economy ?? {
    wageIndex: 1,
    supplyCostIndex: 1,
    activeShoves: [],
  };
  db.prepare(
    `INSERT INTO economy (game_id, wage_index, supply_cost_index, active_shoves_json)
     VALUES (?, ?, ?, ?)`,
  ).run(gameId, economy.wageIndex, economy.supplyCostIndex, JSON.stringify(economy.activeShoves));
}

export function insertPlayer(
  db: Database.Database,
  gameId: number,
  player: { name: string; backstory: string },
): void {
  db.prepare('INSERT INTO player (game_id, name, backstory) VALUES (?, ?, ?)').run(
    gameId,
    player.name,
    player.backstory,
  );
}

/** Inserts the `games` row only. `status` is 'active' for the starter path and 'generating' for
 * the AI cast path, where world rows are inserted at finalize. */
export function insertGameRow(
  db: Database.Database,
  input: {
    name: string;
    seed: number;
    status: GameStatus;
    rngPositions?: Record<string, number>;
  },
): number {
  const result = db
    .prepare(
      `INSERT INTO games (name, created_at, seed, status, day, tick, phase, schema_version, rng_positions_json)
       VALUES (?, ?, ?, ?, 1, 0, 'evening', ?, ?)`,
    )
    .run(
      input.name,
      new Date().toISOString(),
      input.seed,
      input.status,
      CURRENT_SCHEMA_VERSION,
      JSON.stringify(input.rngPositions ?? {}),
    );
  return Number(result.lastInsertRowid);
}

export function createGame(
  db: Database.Database,
  input: WorldRowsInput & {
    name: string;
    seed: number;
    player: { name: string; backstory: string };
  },
): number {
  const gameId = insertGameRow(db, { name: input.name, seed: input.seed, status: 'active' });
  insertPlayer(db, gameId, input.player);
  insertWorldRows(db, gameId, input);
  return gameId;
}

export function loadGame(db: Database.Database, gameId: number): GameSnapshot | undefined {
  const gameRow = db
    .prepare(
      'SELECT id, name, seed, day, tick, phase, schema_version, status, finished_reason, finished_day, rng_positions_json FROM games WHERE id = ?',
    )
    .get(gameId) as GameRow | undefined;
  if (!gameRow) return undefined;

  const colonistRows = db
    .prepare(
      `SELECT id, name, age, pronouns, sociability, presence_json, job, wage_rate, traits_json,
              mood, cash, intoxication, backstory, bio_facts_json, portrait_ref, status
       FROM colonists WHERE game_id = ? ORDER BY id`,
    )
    .all(gameId) as ColonistDbRow[];

  const relationshipRows = db
    .prepare(
      'SELECT source_id, target_id, affinity, romance, note, kind, kind_since_day FROM relationships WHERE game_id = ?',
    )
    .all(gameId) as RelationshipDbRow[];

  const tavernRow = db
    .prepare(
      `SELECT cash, reputation, revenue_today, drinks_today, opening_cash, cost_of_goods_today,
              restock_spend_today, other_income_today, other_expense_today, upkeep,
              insolvency_since_day, unprompted_actions_today, beat_budget_today
       FROM tavern WHERE game_id = ?`,
    )
    .get(gameId) as TavernDbRow | undefined;
  if (!tavernRow) throw new Error(`loadGame: no tavern row for game ${gameId}`);

  const menuRows = db
    .prepare(
      `SELECT item_key, name, display_order, unit_cost, reference_price, price, stock,
              pending_restock
       FROM menu_items WHERE game_id = ? ORDER BY display_order, item_key`,
    )
    .all(gameId) as MenuItemDbRow[];

  const economyRow = db
    .prepare(
      `SELECT wage_index, supply_cost_index, active_shoves_json, colony_event_history_json
       FROM economy WHERE game_id = ?`,
    )
    .get(gameId) as EconomyDbRow | undefined;
  if (!economyRow) throw new Error(`loadGame: no economy row for game ${gameId}`);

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
    status: parseStatus(gameRow.status, gameRow.id),
    finishedReason: parseFinishedReason(gameRow.finished_reason, gameRow.id),
    finishedDay: gameRow.finished_day,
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
        status: parseColonistStatus(row.status, row.id, gameRow.id),
        presentTicksToday: presence.presentTicksToday ?? [],
      };
    }),
    relationships: relationshipRows.map((row) => ({
      sourceId: row.source_id,
      targetId: row.target_id,
      affinity: row.affinity,
      romance: row.romance,
      note: row.note,
      kind: parseRelationshipKind(row.kind, row.source_id, row.target_id, gameRow.id),
      kindSinceDay: row.kind_since_day,
    })),
    tavern: {
      cash: tavernRow.cash,
      reputation: tavernRow.reputation,
      revenueToday: tavernRow.revenue_today,
      drinksToday: tavernRow.drinks_today,
      openingCash: tavernRow.opening_cash,
      costOfGoodsToday: tavernRow.cost_of_goods_today,
      restockSpendToday: tavernRow.restock_spend_today,
      otherIncomeToday: tavernRow.other_income_today,
      otherExpenseToday: tavernRow.other_expense_today,
      upkeep: tavernRow.upkeep,
      insolvencySinceDay: tavernRow.insolvency_since_day,
      unpromptedActionsToday: tavernRow.unprompted_actions_today,
      beatBudgetToday: tavernRow.beat_budget_today,
    },
    menu: menuRows.map((row) => ({
      key: row.item_key,
      name: row.name,
      displayOrder: row.display_order,
      unitCost: row.unit_cost,
      referencePrice: row.reference_price,
      price: row.price,
      stock: row.stock,
      pendingRestock: row.pending_restock,
    })),
    economy: {
      wageIndex: economyRow.wage_index,
      supplyCostIndex: economyRow.supply_cost_index,
      activeShoves: JSON.parse(economyRow.active_shoves_json) as EconomyShoveRow[],
      colonyEventHistory: JSON.parse(
        economyRow.colony_event_history_json,
      ) as ColonyEventHistoryRow[],
    },
    player: { name: playerRow.name, backstory: playerRow.backstory },
  };
}

function parseStatus(value: string, gameId: number): GameStatus {
  if (value !== 'generating' && value !== 'active' && value !== 'finished') {
    throw new Error(`loadGame: invalid status ${value} for game ${gameId}`);
  }
  return value;
}

function parseColonistStatus(value: string, colonistId: number, gameId: number): ColonistStatus {
  if (value !== 'active') {
    throw new Error(
      `loadGame: invalid status ${value} for colonist ${colonistId} in game ${gameId}`,
    );
  }
  return value;
}

function parseRelationshipKind(
  value: string,
  sourceId: number,
  targetId: number,
  gameId: number,
): RelationshipKind {
  if (!RELATIONSHIP_KINDS.includes(value)) {
    throw new Error(
      `loadGame: invalid relationship kind ${value} for ${sourceId}->${targetId} in game ${gameId}`,
    );
  }
  return value as RelationshipKind;
}

function parseFinishedReason(value: string | null, gameId: number): FinishedReason | null {
  if (value === null) return null;
  if (value !== 'bankruptcy') {
    throw new Error(`loadGame: invalid finished_reason ${value} for game ${gameId}`);
  }
  return value;
}

/** Marks a game finished. Part of the close transaction; a no-op error if already finished. */
export function markGameFinished(
  db: Database.Database,
  gameId: number,
  reason: FinishedReason,
  day: number,
): void {
  const result = db
    .prepare(
      `UPDATE games SET status = 'finished', finished_reason = ?, finished_day = ?
       WHERE id = ? AND status = 'active'`,
    )
    .run(reason, day, gameId);
  if (result.changes !== 1) {
    throw new Error(`markGameFinished: game ${gameId} is missing or already finished`);
  }
}

export function getGameStatus(db: Database.Database, gameId: number): GameStatus | undefined {
  const row = db.prepare('SELECT status FROM games WHERE id = ?').get(gameId) as
    { status: string } | undefined;
  if (!row) return undefined;
  if (row.status !== 'generating' && row.status !== 'active' && row.status !== 'finished') {
    throw new Error(`getGameStatus: invalid status ${row.status} for game ${gameId}`);
  }
  return row.status;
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
         backstory = ?, bio_facts_json = ?, status = ?
     WHERE id = ? AND game_id = ?`,
  );
  for (const colonist of snapshot.colonists) {
    const presence: PresenceJson = {
      present: colonist.present,
      departsAfterTick: colonist.departsAfterTick,
      presentTicksToday: colonist.presentTicksToday,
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
      colonist.status,
      colonist.id,
      snapshot.id,
    );
  }

  db.prepare(
    `UPDATE tavern
     SET cash = ?, reputation = ?, revenue_today = ?, drinks_today = ?, opening_cash = ?,
         cost_of_goods_today = ?, restock_spend_today = ?, other_income_today = ?,
         other_expense_today = ?, upkeep = ?, insolvency_since_day = ?,
         unprompted_actions_today = ?, beat_budget_today = ?
     WHERE game_id = ?`,
  ).run(
    snapshot.tavern.cash,
    snapshot.tavern.reputation,
    snapshot.tavern.revenueToday,
    snapshot.tavern.drinksToday,
    snapshot.tavern.openingCash,
    snapshot.tavern.costOfGoodsToday,
    snapshot.tavern.restockSpendToday,
    snapshot.tavern.otherIncomeToday,
    snapshot.tavern.otherExpenseToday,
    snapshot.tavern.upkeep,
    snapshot.tavern.insolvencySinceDay,
    snapshot.tavern.unpromptedActionsToday,
    snapshot.tavern.beatBudgetToday,
    snapshot.id,
  );

  const updateMenuItem = db.prepare(
    `UPDATE menu_items
     SET name = ?, display_order = ?, unit_cost = ?, reference_price = ?, price = ?, stock = ?,
         pending_restock = ?
     WHERE game_id = ? AND item_key = ?`,
  );
  for (const item of snapshot.menu) {
    updateMenuItem.run(
      item.name,
      item.displayOrder,
      item.unitCost,
      item.referencePrice,
      item.price,
      item.stock,
      item.pendingRestock,
      snapshot.id,
      item.key,
    );
  }

  db.prepare(
    `UPDATE economy
     SET wage_index = ?, supply_cost_index = ?, active_shoves_json = ?,
         colony_event_history_json = ?
     WHERE game_id = ?`,
  ).run(
    snapshot.economy.wageIndex,
    snapshot.economy.supplyCostIndex,
    JSON.stringify(snapshot.economy.activeShoves),
    JSON.stringify(snapshot.economy.colonyEventHistory),
    snapshot.id,
  );

  // Relationships are sparse (docs/10) — upsert whatever edges the snapshot carries. Empty at
  // slice-Chunk-1 (no effects wired yet); the reducer (Chunk 2) is what starts populating this.
  const upsertRelationship = db.prepare(
    `INSERT INTO relationships
       (game_id, source_id, target_id, affinity, romance, note, kind, kind_since_day)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (game_id, source_id, target_id)
     DO UPDATE SET affinity = excluded.affinity, romance = excluded.romance, note = excluded.note,
                   kind = excluded.kind, kind_since_day = excluded.kind_since_day`,
  );
  for (const rel of snapshot.relationships) {
    upsertRelationship.run(
      snapshot.id,
      rel.sourceId,
      rel.targetId,
      rel.affinity,
      rel.romance,
      rel.note,
      rel.kind,
      rel.kindSinceDay,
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

function mapJournalRows(rows: JournalDbRow[]): JournalRow[] {
  return rows.map((row) => ({
    id: row.id,
    day: row.day,
    tick: row.tick,
    type: row.type,
    payload: JSON.parse(row.payload_json) as unknown,
  }));
}

function typePlaceholders(types: readonly string[]): string {
  return types.map(() => '?').join(', ');
}

export function listJournalForDay(
  db: Database.Database,
  gameId: number,
  day: number,
  types?: readonly string[],
): JournalRow[] {
  const typeClause = types ? ` AND type IN (${typePlaceholders(types)})` : '';
  const rows = db
    .prepare(
      `SELECT id, day, tick, type, payload_json FROM journal WHERE game_id = ? AND day = ?${typeClause} ORDER BY id`,
    )
    .all(gameId, day, ...(types ?? [])) as JournalDbRow[];
  return mapJournalRows(rows);
}

/** Journal rows of the given types with `day >= minDay`, oldest first (docs/12 bounded payload). */
export function listJournalSince(
  db: Database.Database,
  gameId: number,
  minDay: number,
  types: readonly string[],
): JournalRow[] {
  const rows = db
    .prepare(
      `SELECT id, day, tick, type, payload_json FROM journal WHERE game_id = ? AND day >= ? AND type IN (${typePlaceholders(types)}) ORDER BY id`,
    )
    .all(gameId, minDay, ...types) as JournalDbRow[];
  return mapJournalRows(rows);
}

/** The latest `day_summary` text for `day`, without scanning the whole journal into memory. */
export function findDaySummaryText(
  db: Database.Database,
  gameId: number,
  day: number,
): string | undefined {
  const row = db
    .prepare(
      `SELECT json_extract(payload_json, '$.text') AS text FROM journal
       WHERE game_id = ? AND type = 'day_summary' AND json_extract(payload_json, '$.day') = ?
       ORDER BY id DESC LIMIT 1`,
    )
    .get(gameId, day) as { text: string | null } | undefined;
  return row?.text ?? undefined;
}

/** Last day each colonist arrived at the tavern, keyed by colonist id (personnel `lastSeenDay`). */
export function lastArrivalDays(db: Database.Database, gameId: number): Map<number, number> {
  const rows = db
    .prepare(
      `SELECT json_extract(payload_json, '$.colonistId') AS colonist_id, MAX(day) AS day
       FROM journal WHERE game_id = ? AND type = 'colonist_arrived' GROUP BY colonist_id`,
    )
    .all(gameId) as { colonist_id: number; day: number }[];
  return new Map(rows.map((r) => [r.colonist_id, r.day]));
}

export interface GameListRow {
  id: number;
  name: string;
  day: number;
  phase: GamePhase;
  status: GameStatus;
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
    status: parseStatus(row.status, row.id),
    playerName: row.player_name,
  }));
}

export function findActiveGame(db: Database.Database): number | undefined {
  const row = db.prepare("SELECT id FROM games WHERE status = 'active' LIMIT 1").get() as
    { id: number } | undefined;
  return row?.id;
}

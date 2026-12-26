import type Database from 'better-sqlite3';

// store/ has no game logic (docs/11) — plain rows/queries for the beats table (docs/10). The
// orchestrator (Chunk 5) owns the beat lifecycle and every status transition's meaning; this
// file just persists whatever it's told.

export type BeatStatus =
  | 'scheduled'
  | 'narrating'
  | 'opening_failed'
  | 'awaiting_input'
  | 'resolving'
  | 'window_open'
  | 'closing'
  | 'closing_failed'
  | 'resolved'
  | 'expired';
/** Phase 4 beat modes (docs/07). Legacy rows default to `decision`. */
export type BeatMode = 'decision' | 'autonomous' | 'window';
/** Phase 4 beat classes (docs/07); null in the table for legacy rows, read as `colonist_player`. */
export type BeatClass =
  | 'colonist_player'
  | 'tavern_decision'
  | 'colonist_colonist'
  | 'colony_event'
  | 'followup'
  | 'unprompted';
// `fallback` remains readable for pre-change games; new narration is always AI-authored.
export type NarrationSource = 'ai' | 'fallback';

export interface BeatRow {
  id: number;
  gameId: number;
  day: number;
  tick: number | null;
  seedId: string;
  participants: number[];
  brief: unknown | null;
  status: BeatStatus;
  openingNarration: string | null;
  openingSource: NarrationSource | null;
  playerInput: string | null;
  resolutionNarration: string | null;
  stance: string | null;
  resolutionSource: NarrationSource | null;
  mode: BeatMode;
  /** As stored: null for beats created before migration 014 (treat as `colonist_player`). */
  class: BeatClass | null;
  /** The follow-up this beat continues, once the scheduler consumes follow-ups. */
  followupId: number | null;
}

interface BeatDbRow {
  id: number;
  game_id: number;
  day: number;
  tick: number | null;
  seed_id: string;
  participants_json: string;
  brief_json: string | null;
  status: BeatStatus;
  opening_narration: string | null;
  opening_source: NarrationSource | null;
  player_input: string | null;
  resolution_narration: string | null;
  stance: string | null;
  resolution_source: NarrationSource | null;
  mode: BeatMode;
  class: BeatClass | null;
  followup_id: number | null;
}

function fromDbRow(row: BeatDbRow): BeatRow {
  return {
    id: row.id,
    gameId: row.game_id,
    day: row.day,
    tick: row.tick,
    seedId: row.seed_id,
    participants: JSON.parse(row.participants_json) as number[],
    brief: row.brief_json !== null ? (JSON.parse(row.brief_json) as unknown) : null,
    status: row.status,
    openingNarration: row.opening_narration,
    openingSource: row.opening_source,
    playerInput: row.player_input,
    resolutionNarration: row.resolution_narration,
    stance: row.stance,
    resolutionSource: row.resolution_source,
    mode: row.mode,
    class: row.class,
    followupId: row.followup_id,
  };
}

/** Schedules the next evening's beat (day/tick/seed already drawn by the caller's RNG). */
export function createScheduledBeat(
  db: Database.Database,
  input: { gameId: number; day: number; tick: number; seedId: string },
): number {
  const result = db
    .prepare(
      `INSERT INTO beats (game_id, day, tick, seed_id, participants_json, status) VALUES (?, ?, ?, ?, '[]', 'scheduled')`,
    )
    .run(input.gameId, input.day, input.tick, input.seedId);
  return Number(result.lastInsertRowid);
}

/**
 * Inserts a beat of any class/mode already cast (docs/07). The Step 5 scheduler creates beats this
 * way; until then tests inject non-`decision` beats through it. `brief` is built from the new id so
 * the stored brief carries its own `beatId`.
 */
export function createBeat(
  db: Database.Database,
  input: {
    gameId: number;
    day: number;
    tick: number;
    seedId: string;
    class: BeatClass;
    mode: BeatMode;
    participants: number[];
    brief: (beatId: number) => unknown;
    followupId?: number | null;
    status?: BeatStatus;
  },
): number {
  const result = db
    .prepare(
      `INSERT INTO beats (game_id, day, tick, seed_id, participants_json, status, mode, class, followup_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.gameId,
      input.day,
      input.tick,
      input.seedId,
      JSON.stringify(input.participants),
      input.status ?? 'narrating',
      input.mode,
      input.class,
      input.followupId ?? null,
    );
  const beatId = Number(result.lastInsertRowid);
  db.prepare('UPDATE beats SET brief_json = ? WHERE id = ?').run(
    JSON.stringify(input.brief(beatId)),
    beatId,
  );
  return beatId;
}

/** An unprompted player action's beat (docs/08): born `resolving` with the input stored. */
export function createUnpromptedBeat(
  db: Database.Database,
  input: {
    gameId: number;
    day: number;
    tick: number;
    participants: number[];
    /** Built from the new beat's id, so the stored brief carries its own `beatId`. */
    brief: (beatId: number) => unknown;
    playerInput: string;
  },
): number {
  const result = db
    .prepare(
      `INSERT INTO beats (game_id, day, tick, seed_id, participants_json, status, player_input)
       VALUES (?, ?, ?, 'unprompted', ?, 'resolving', ?)`,
    )
    .run(
      input.gameId,
      input.day,
      input.tick,
      JSON.stringify(input.participants),
      input.playerInput,
    );
  const beatId = Number(result.lastInsertRowid);
  db.prepare('UPDATE beats SET brief_json = ? WHERE id = ?').run(
    JSON.stringify(input.brief(beatId)),
    beatId,
  );
  return beatId;
}

/** Casting decided who's in it; the beat is now narrating its opening. */
export function setBeatCast(
  db: Database.Database,
  beatId: number,
  participants: number[],
  brief: unknown,
): void {
  db.prepare(
    `UPDATE beats SET participants_json = ?, brief_json = ?, status = 'narrating' WHERE id = ?`,
  ).run(JSON.stringify(participants), JSON.stringify(brief), beatId);
}

export function setBeatOpening(
  db: Database.Database,
  beatId: number,
  narration: string,
  source: NarrationSource,
): void {
  db.prepare(
    `UPDATE beats SET opening_narration = ?, opening_source = ?, status = 'awaiting_input' WHERE id = ?`,
  ).run(narration, source, beatId);
}

/** The opening remains committed but cannot advance until the player explicitly retries AI. */
export function setBeatOpeningFailed(db: Database.Database, beatId: number): void {
  db.prepare(`UPDATE beats SET status = 'opening_failed' WHERE id = ?`).run(beatId);
}

/** Window opening landed: the beat waits, unblocking, for an intervention or the next advance. */
export function setBeatWindowOpen(
  db: Database.Database,
  beatId: number,
  narration: string,
  source: NarrationSource,
): void {
  db.prepare(
    `UPDATE beats SET opening_narration = ?, opening_source = ?, status = 'window_open' WHERE id = ?`,
  ).run(narration, source, beatId);
}

/** Autonomous beats are narrated whole in one call: the narration is stored as the opening. */
export function setBeatAutonomousResolved(
  db: Database.Database,
  beatId: number,
  narration: string,
  source: NarrationSource,
): void {
  db.prepare(
    `UPDATE beats SET opening_narration = ?, opening_source = ?, status = 'resolved' WHERE id = ?`,
  ).run(narration, source, beatId);
}

/** The advance tick that closes an open window (same transaction as the tick). */
export function setBeatClosing(db: Database.Database, beatId: number): void {
  db.prepare(`UPDATE beats SET status = 'closing' WHERE id = ? AND status = 'window_open'`).run(
    beatId,
  );
}

/** Closing narration exhausted its attempts; it waits for an explicit retry. */
export function setBeatClosingFailed(db: Database.Database, beatId: number): void {
  db.prepare(`UPDATE beats SET status = 'closing_failed' WHERE id = ?`).run(beatId);
}

export function retryBeatClosing(db: Database.Database, beatId: number): void {
  db.prepare(`UPDATE beats SET status = 'closing' WHERE id = ? AND status = 'closing_failed'`).run(
    beatId,
  );
}

/** A window beat takes the keeper's intervention: input stored, resolution begins. */
export function setWindowBeatResolving(
  db: Database.Database,
  beatId: number,
  playerInput: string,
): boolean {
  return (
    db
      .prepare(
        `UPDATE beats SET player_input = ?, status = 'resolving' WHERE id = ? AND status = 'window_open'`,
      )
      .run(playerInput, beatId).changes === 1
  );
}

export function retryBeatOpening(db: Database.Database, beatId: number): void {
  db.prepare(
    `UPDATE beats SET status = 'narrating' WHERE id = ? AND status = 'opening_failed'`,
  ).run(beatId);
}

export function setBeatResolving(db: Database.Database, beatId: number, playerInput: string): void {
  db.prepare(`UPDATE beats SET player_input = ?, status = 'resolving' WHERE id = ?`).run(
    playerInput,
    beatId,
  );
}

export function setBeatResolved(
  db: Database.Database,
  beatId: number,
  input: { narration: string; stance: string | null; source: NarrationSource },
): void {
  db.prepare(
    `UPDATE beats SET resolution_narration = ?, stance = ?, resolution_source = ?, status = 'resolved' WHERE id = ?`,
  ).run(input.narration, input.stance, input.source, beatId);
}

/** Crash/failure recovery: return to input while retaining the attempted text for a retry. */
export function revertBeatToAwaitingInput(db: Database.Database, beatId: number): void {
  db.prepare(`UPDATE beats SET status = 'awaiting_input' WHERE id = ?`).run(beatId);
}

export function expireBeat(db: Database.Database, beatId: number): void {
  db.prepare(`UPDATE beats SET status = 'expired' WHERE id = ?`).run(beatId);
}

export function getBeat(db: Database.Database, beatId: number): BeatRow | undefined {
  const row = db.prepare('SELECT * FROM beats WHERE id = ?').get(beatId) as BeatDbRow | undefined;
  return row ? fromDbRow(row) : undefined;
}

export function findScheduledBeatForDay(
  db: Database.Database,
  gameId: number,
  day: number,
): BeatRow | undefined {
  const row = db
    .prepare(`SELECT * FROM beats WHERE game_id = ? AND day = ? AND status = 'scheduled'`)
    .get(gameId, day) as BeatDbRow | undefined;
  return row ? fromDbRow(row) : undefined;
}

/** The one beat, if any, currently occupying the tick. */
export function findLiveBeat(db: Database.Database, gameId: number): BeatRow | undefined {
  const row = db
    .prepare(
      `SELECT * FROM beats WHERE game_id = ? AND status IN ('narrating', 'opening_failed', 'awaiting_input', 'resolving', 'closing', 'closing_failed')
       ORDER BY id DESC LIMIT 1`,
    )
    .get(gameId) as BeatDbRow | undefined;
  return row ? fromDbRow(row) : undefined;
}

/** The `window_open` beat, if any. It does not block `advance` (docs/07). */
export function findOpenWindow(db: Database.Database, gameId: number): BeatRow | undefined {
  const row = db
    .prepare(
      `SELECT * FROM beats WHERE game_id = ? AND status = 'window_open' ORDER BY id DESC LIMIT 1`,
    )
    .get(gameId) as BeatDbRow | undefined;
  return row ? fromDbRow(row) : undefined;
}

/**
 * Today's scheduler beats in creation order: every row of the day that is not an unprompted action
 * and has left `scheduled` (docs/07 Contract 3 step 3). Legacy `scheduled` rows are ignored.
 */
export function listFiredSchedulerBeats(
  db: Database.Database,
  gameId: number,
  day: number,
): BeatRow[] {
  const rows = db
    .prepare(
      `SELECT * FROM beats WHERE game_id = ? AND day = ? AND seed_id != 'unprompted'
         AND status != 'scheduled' ORDER BY id`,
    )
    .all(gameId, day) as BeatDbRow[];
  return rows.map(fromDbRow);
}

/** Seed ids of scheduler beats fired on days `fromDay..toDay` inclusive. */
export function seedIdsFiredBetween(
  db: Database.Database,
  gameId: number,
  fromDay: number,
  toDay: number,
): string[] {
  return (
    db
      .prepare(
        `SELECT DISTINCT seed_id FROM beats WHERE game_id = ? AND day >= ? AND day <= ?
           AND seed_id != 'unprompted' AND status != 'scheduled'`,
      )
      .all(gameId, fromDay, toDay) as { seed_id: string }[]
  ).map((r) => r.seed_id);
}

export interface FeaturedHistoryEntry {
  lastFeaturedDay: number;
  featuresInLast7Days: number;
}

/**
 * Spotlight history per colonist from fired scheduler beats (participants recorded, not
 * `unprompted`). `lastFeaturedDay` is all-time; the count covers days `sinceDay` and later
 * (callers pass `day - 7`) but strictly before `beforeDay`, the day being cast.
 */
export function featuredHistory(
  db: Database.Database,
  gameId: number,
  sinceDay: number,
  beforeDay: number = Number.MAX_SAFE_INTEGER,
): Map<number, FeaturedHistoryEntry> {
  const rows = db
    .prepare(
      `SELECT CAST(j.value AS INTEGER) AS colonist_id,
              MAX(b.day) AS last_day,
              SUM(CASE WHEN b.day >= ? THEN 1 ELSE 0 END) AS recent
         FROM beats b, json_each(b.participants_json) j
        WHERE b.game_id = ? AND b.day < ? AND b.seed_id != 'unprompted'
        GROUP BY colonist_id`,
    )
    .all(sinceDay, gameId, beforeDay) as {
    colonist_id: number;
    last_day: number;
    recent: number;
  }[];
  return new Map(
    rows.map((r) => [
      r.colonist_id,
      { lastFeaturedDay: r.last_day, featuresInLast7Days: r.recent },
    ]),
  );
}

import { randomInt } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { AiClient } from '../ai/client.js';
import { CAST_ROSTER } from '../content/cast-roster.js';
import {
  GENERATED_CAST_DAILY_UPKEEP,
  MENU_ITEMS,
  STARTING_TAVERN_CASH,
  STARTING_TAVERN_REPUTATION,
} from '../content/tuning.js';
import { generateColonistBatch } from '../narrator/tasks.js';
import { CAST_TOTAL_BATCHES, type SetupResponse } from '../shared/api.js';
import { CAST_BATCH_SIZE } from '../shared/effects.js';
import { journalPayload, type JournalPayload } from '../shared/journal.js';
import { rollCastArchetypes } from '../sim/cast.js';
import { createRng } from '../sim/rng.js';
import {
  activateGeneratedGame,
  completeCastBatch,
  failCastBatch,
  findNextIncompleteBatch,
  insertCastBatches,
  listCastBatches,
  retryCastBatch,
  type CastBatchRow,
  type StoredArchetype,
} from '../store/castGenerationRepo.js';
import {
  appendJournal,
  getGameStatus,
  insertGameRow,
  insertPlayer,
  insertWorldRows,
  loadGame,
  saveSnapshot,
  type ColonistInput,
} from '../store/gameRepo.js';
import { appendAttemptLogs } from './aiLogging.js';
import { scheduleNextBeat } from './beats.js';
import { getInFlightCastWork, trackCastWork } from './inFlight.js';

// The cast-generation lifecycle (docs/09 Contract 8, docs/11): five sequential batches of five
// colonists, persisted per batch, then one idempotent finalize transaction. AI calls happen OUTSIDE
// transactions; every durable step is its own short transaction, so a crash at any seam leaves a
// state the startup check or the setup poll can resume. Failed batches wait for explicit retry.

const GAME_NAME = 'Outpost Tavern';

/** Test-only seams for crash injection. A throw aborts generation exactly as a crash would. */
export interface CastGenerationHooks {
  /** After a model result validated, before the batch-commit transaction. */
  beforeBatchCommit?: (batch: number) => void;
  /** After a batch committed, before the next AI call (or finalize). */
  afterBatchCommit?: (batch: number) => void;
  /** Inside the finalize transaction, after rows were inserted — a throw rolls everything back. */
  duringFinalize?: () => void;
  /** After the finalize transaction committed. */
  afterFinalize?: () => void;
}

function toStoredArchetype(a: ReturnType<typeof rollCastArchetypes>[number]): StoredArchetype {
  return {
    id: a.id,
    job: a.job,
    age: a.age,
    pronouns: a.pronouns,
    sociability: a.sociability,
    traits: [...a.traits],
    wageRate: a.wageRate,
    cash: a.cash,
    mood: a.mood,
    archetypeHint: a.archetypeHint,
  };
}

/**
 * `POST /api/games` (docs/09): one transaction creates the `generating` game, the player,
 * `game_created`, the rolled archetypes as five batch rows, and the RNG positions. No AI runs here;
 * the caller starts `startCastGeneration` after commit. `options.seed` is a test-only hatch.
 */
export function createGeneratingGame(
  db: Database.Database,
  input: { name?: string; playerName: string; backstory: string },
  options: { seed?: number } = {},
): number {
  const seed = options.seed ?? randomInt(1, 2 ** 31);
  const name = input.name ?? GAME_NAME;
  const create = db.transaction(() => {
    const rng = createRng(seed);
    const archetypes = rollCastArchetypes(rng, CAST_ROSTER).map(toStoredArchetype);
    const batches: StoredArchetype[][] = [];
    for (let i = 0; i < archetypes.length; i += CAST_BATCH_SIZE) {
      batches.push(archetypes.slice(i, i + CAST_BATCH_SIZE));
    }
    if (batches.length !== CAST_TOTAL_BATCHES) {
      throw new Error(`createGeneratingGame: expected ${CAST_TOTAL_BATCHES} batches`);
    }
    const gameId = insertGameRow(db, {
      name,
      seed,
      status: 'generating',
      rngPositions: rng.positions(),
    });
    insertPlayer(db, gameId, { name: input.playerName, backstory: input.backstory });
    const created: JournalPayload = {
      type: 'game_created',
      seed,
      name,
      playerName: input.playerName,
    };
    appendJournal(db, gameId, [{ day: 1, tick: 0, type: created.type, payload: created }]);
    insertCastBatches(db, gameId, batches);
    return gameId;
  });
  return create();
}

function playerNameOf(db: Database.Database, gameId: number): string {
  const row = db.prepare('SELECT name FROM player WHERE game_id = ?').get(gameId) as
    { name: string } | undefined;
  if (!row) throw new Error(`castGeneration: no player row for game ${gameId}`);
  return row.name;
}

function takenNames(db: Database.Database, gameId: number): string[] {
  return listCastBatches(db, gameId)
    .filter((b) => b.status === 'complete' && b.result)
    .flatMap((b) => b.result!.colonists.map((c) => c.name));
}

async function runBatch(
  db: Database.Database,
  gameId: number,
  batch: CastBatchRow,
  aiClient: AiClient,
  hooks: CastGenerationHooks,
): Promise<boolean> {
  const result = await generateColonistBatch(aiClient, {
    archetypes: batch.archetypes,
    playerName: playerNameOf(db, gameId),
    takenNames: takenNames(db, gameId),
  });

  if (result.outcome === 'failed') {
    const commitFailure = db.transaction(() => {
      if (!failCastBatch(db, gameId, batch.batch)) return; // already settled elsewhere
      const [journalId] = appendJournal(db, gameId, [
        {
          day: 1,
          tick: 0,
          type: 'ai_task_failed',
          payload: {
            type: 'ai_task_failed',
            task: 'generate_colonist',
            message: `AI did not return a valid colonist batch (${batch.batch} of ${CAST_TOTAL_BATCHES}). Registration is paused until you retry.`,
          },
        },
      ]);
      if (journalId === undefined) throw new Error('castGeneration: failure journal had no id');
      appendAttemptLogs(db, {
        gameId,
        journalId,
        task: 'generate_colonist',
        attempts: result.attempts,
      });
    });
    commitFailure();
    return false;
  }

  hooks.beforeBatchCommit?.(batch.batch);
  const commit = db.transaction(() => {
    const completed = completeCastBatch(db, gameId, batch.batch, {
      colonists: result.colonists,
    });
    if (!completed) return; // a duplicate runner already committed this batch
    const payload = journalPayload.parse({
      type: 'cast_batch_generated',
      batch: batch.batch,
      names: result.colonists.map((c) => c.name),
    });
    const [journalId] = appendJournal(db, gameId, [
      { day: 1, tick: 0, type: payload.type, payload },
    ]);
    if (journalId === undefined) throw new Error('castGeneration: batch journal had no id');
    appendAttemptLogs(db, {
      gameId,
      journalId,
      task: 'generate_colonist',
      attempts: result.attempts,
    });
  });
  commit();
  hooks.afterBatchCommit?.(batch.batch);
  return true;
}

/**
 * The single idempotent finalize transaction (docs/09 Contract 8). Inserts the 25 colonists, the
 * tavern, menu, and economy rows, journals `cast_generated`, schedules the day-1 beat, saves RNG
 * positions, and flips the game to `active`. A game that is no longer `generating` is a no-op.
 */
export function finalizeCastGeneration(
  db: Database.Database,
  gameId: number,
  hooks: CastGenerationHooks = {},
): boolean {
  const finalize = db.transaction((): boolean => {
    if (getGameStatus(db, gameId) !== 'generating') return false;
    const batches = listCastBatches(db, gameId);
    if (batches.length !== CAST_TOTAL_BATCHES || batches.some((b) => b.status !== 'complete')) {
      throw new Error(`finalizeCastGeneration: game ${gameId} has incomplete batches`);
    }

    const colonists: ColonistInput[] = batches.flatMap((batch) =>
      batch.archetypes.map((archetype, index) => {
        const generated = batch.result?.colonists.find((c) => c.slot === index + 1);
        if (!generated) {
          throw new Error(`finalizeCastGeneration: batch ${batch.batch} missing slot ${index + 1}`);
        }
        return {
          id: archetype.id,
          name: generated.name,
          age: archetype.age,
          pronouns: archetype.pronouns,
          sociability: archetype.sociability,
          job: archetype.job,
          wageRate: archetype.wageRate,
          traits: archetype.traits,
          mood: archetype.mood,
          cash: archetype.cash,
          backstory: generated.backstory,
          bioFacts: generated.bioFacts,
        };
      }),
    );

    insertWorldRows(db, gameId, {
      colonists,
      tavern: {
        cash: STARTING_TAVERN_CASH,
        reputation: STARTING_TAVERN_REPUTATION,
        openingCash: STARTING_TAVERN_CASH,
        upkeep: GENERATED_CAST_DAILY_UPKEEP,
      },
      menu: MENU_ITEMS.map((item) => ({
        key: item.key,
        name: item.name,
        displayOrder: item.displayOrder,
        unitCost: item.unitCost,
        referencePrice: item.referencePrice,
        price: item.startingPrice,
        stock: item.startingStock,
        pendingRestock: 0,
      })),
    });
    hooks.duringFinalize?.();

    const payload = journalPayload.parse({
      type: 'cast_generated',
      colonists: colonists.map((c) => ({ id: c.id, name: c.name, job: c.job })),
    });
    appendJournal(db, gameId, [{ day: 1, tick: 0, type: payload.type, payload }]);

    // Positions were persisted at creation (after the `cast` draws); resume from them.
    const seedRow = db.prepare('SELECT seed FROM games WHERE id = ?').get(gameId) as {
      seed: number;
    };
    const positionsRow = db
      .prepare('SELECT rng_positions_json FROM games WHERE id = ?')
      .get(gameId) as { rng_positions_json: string };
    const rng = createRng(
      seedRow.seed,
      JSON.parse(positionsRow.rng_positions_json) as Record<string, number>,
    );
    scheduleNextBeat(db, gameId, 1, rng);

    if (!activateGeneratedGame(db, gameId)) {
      throw new Error(`finalizeCastGeneration: game ${gameId} left generating mid-finalize`);
    }
    saveSnapshot(db, { ...loadGame(db, gameId)!, rngPositions: rng.positions() });
    return true;
  });
  const finalized = finalize();
  if (finalized) hooks.afterFinalize?.();
  return finalized;
}

/** Runs batches in order until finalized, a batch fails, or a hook/crash throws. */
export async function runCastGeneration(
  db: Database.Database,
  gameId: number,
  aiClient: AiClient,
  hooks: CastGenerationHooks = {},
): Promise<void> {
  for (;;) {
    if (getGameStatus(db, gameId) !== 'generating') return;
    const next = findNextIncompleteBatch(db, gameId);
    if (!next) {
      finalizeCastGeneration(db, gameId, hooks);
      return;
    }
    if (next.status === 'failed') return; // waits for the explicit retry
    const ok = await runBatch(db, gameId, next, aiClient, hooks);
    if (!ok) return;
  }
}

/**
 * Starts (or resumes) generation unless it is already in flight or a batch is failed. Safe to call
 * from `POST /api/games`, the setup poll, and the startup integrity check; returns the tracked work.
 */
export function startCastGeneration(
  db: Database.Database,
  gameId: number,
  aiClient: AiClient,
  hooks: CastGenerationHooks = {},
): Promise<void> | undefined {
  const inFlight = getInFlightCastWork(db, gameId);
  if (inFlight) return inFlight;
  if (getGameStatus(db, gameId) !== 'generating') return undefined;
  const next = findNextIncompleteBatch(db, gameId);
  if (next?.status === 'failed') return undefined;
  const work = runCastGeneration(db, gameId, aiClient, hooks).catch(() => {
    // A thrown failure (a crash seam) leaves the durable pending batch as the resume signal.
  });
  trackCastWork(db, gameId, work);
  return work;
}

/** `GET /setup`: progress, resuming a pending batch that is not in flight (docs/09 Contract 8). */
export function getSetupProgress(
  db: Database.Database,
  gameId: number,
  aiClient: AiClient,
): SetupResponse | undefined {
  const status = getGameStatus(db, gameId);
  if (status === undefined) return undefined;
  if (status === 'generating') startCastGeneration(db, gameId, aiClient);
  const batches = listCastBatches(db, gameId);
  return {
    status,
    completedBatches:
      status === 'generating'
        ? batches.filter((b) => b.status === 'complete').length
        : CAST_TOTAL_BATCHES,
    totalBatches: CAST_TOTAL_BATCHES,
    failed: batches.some((b) => b.status === 'failed'),
  };
}

/** `POST /setup/retry`: false (HTTP 409) when nothing failed; otherwise resumes generation. */
export function retryCastGeneration(
  db: Database.Database,
  gameId: number,
  aiClient: AiClient,
): boolean {
  if (getGameStatus(db, gameId) !== 'generating') return false;
  const retry = db.transaction(() => retryCastBatch(db, gameId));
  if (!retry()) return false;
  startCastGeneration(db, gameId, aiClient);
  return true;
}

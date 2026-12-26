import { randomInt } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { AiClient } from '../ai/client.js';
import { DEFAULT_SEED, STARTER_CAST, type ColonistSeed } from '../content/starter-cast.js';
import {
  DAILY_UPKEEP,
  MENU_ITEMS,
  STARTING_TAVERN_CASH,
  STARTING_TAVERN_REPUTATION,
  TICKS_PER_EVENING,
} from '../content/tuning.js';
import { expireThrough, listLive } from '../store/followupRepo.js';
import { buildDaySlice } from '../narrator/daySlice.js';
import { diaryEligibleColonists, diaryOverflows, planDiaryCompression } from '../narrator/diary.js';
import { dailySummary } from '../narrator/tasks.js';
import { journalPayload, type JournalPayload } from '../shared/journal.js';
import { createRng } from '../sim/rng.js';
import { runEndOfDay } from '../sim/endOfDay.js';
import { openManagedDay, replaceManagementPlan } from '../sim/management.js';
import { runTick } from '../sim/tick.js';
import type { SimManagementPlanLine, SimState } from '../sim/types.js';
import { insertDailyLedger } from '../store/dailyLedgerRepo.js';
import {
  hasOpenCompression,
  insertCompression,
  resetFailedCompressions,
} from '../store/compressionRepo.js';
import { getDiary, saveDiary } from '../store/diaryRepo.js';
import {
  appendJournal,
  createGame,
  findActiveGame,
  getGameStatus,
  listGames as listGamesRepo,
  listJournalForDay,
  loadGame,
  markGameFinished,
  saveSnapshot,
  type GameListRow,
} from '../store/gameRepo.js';
import {
  completePendingSummary,
  createPendingSummary,
  findPendingSummary,
  getSummaryWork,
  markPendingSummaryFailed,
  retryPendingSummary,
  type PendingSummaryRequest,
  type PendingSummaryRow,
} from '../store/pendingSummaryRepo.js';
import {
  expireUnfiredBeat,
  getPendingBeat,
  persistPlannedBeat,
  planBeatForTick,
  runBeatClosing,
  type PlannedBeat,
  resumeStuckBeatIfNeeded,
  planEvening,
  startBeatNarration,
} from './beats.js';
import { mergeStateIntoSnapshot, snapshotToSimState } from './stateMapping.js';
import { getInFlightSummaryWork, trackBeatWork, trackSummaryWork } from './inFlight.js';
import { findLiveBeat, findOpenWindow, setBeatClosing } from '../store/beatRepo.js';
import { appendAttemptLogs } from './aiLogging.js';
import { startCastGeneration } from './castGeneration.js';
import { startDiaryCompression, type DiaryCompressionHooks } from './diaryCompression.js';

// The only writer (docs/11): owns the tick protocol, the beat lifecycle (via beats.ts), and the
// day cycle. AI calls happen OUTSIDE transactions throughout (docs/10).

const GAME_NAME = 'Outpost Tavern';
const DEFAULT_PLAYER_NAME = 'the keeper'; // used only by the dev-convenience `ensureGame` wrapper.

function colonistSeedToInput(seed: ColonistSeed) {
  return {
    id: seed.id,
    name: seed.name,
    age: seed.age,
    pronouns: seed.pronouns,
    sociability: seed.sociability,
    job: seed.job,
    wageRate: seed.wageRate,
    traits: seed.traits,
    mood: seed.mood,
    cash: seed.cash,
    backstory: seed.backstory,
    bioFacts: seed.bioFacts,
  };
}

/** Real new-game flow (docs/02): starter cast + player + tavern/menu + day-1 beat scheduling,
 * all in one transaction. `options.seed` is a test-only escape hatch — real games get a fresh
 * random seed (the sim itself never generates its own randomness source, docs/03). */
export function createNewGame(
  db: Database.Database,
  input: { name?: string; playerName: string; backstory: string },
  options: { seed?: number } = {},
): number {
  const seed = options.seed ?? randomInt(1, 2 ** 31);
  const name = input.name ?? GAME_NAME;

  const create = db.transaction(() => {
    const gameId = createGame(db, {
      name,
      seed,
      colonists: STARTER_CAST.map(colonistSeedToInput),
      player: { name: input.playerName, backstory: input.backstory },
      tavern: {
        cash: STARTING_TAVERN_CASH,
        reputation: STARTING_TAVERN_REPUTATION,
        openingCash: STARTING_TAVERN_CASH,
        upkeep: DAILY_UPKEEP,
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
    const createdPayload: JournalPayload = {
      type: 'game_created',
      seed,
      name,
      playerName: input.playerName,
    };
    appendJournal(db, gameId, [
      { day: 1, tick: 0, type: createdPayload.type, payload: createdPayload },
    ]);

    const rng = createRng(seed);
    planEvening(db, gameId, 1, rng);
    saveSnapshot(db, { ...loadGame(db, gameId)!, rngPositions: rng.positions() });

    return gameId;
  });

  return create();
}

export function listGames(db: Database.Database): GameListRow[] {
  return listGamesRepo(db);
}

/** Dev/test convenience: auto-creates one default (deterministically-seeded) game if none is
 * active. Superseded by `createNewGame` for real play (Chunk 6 wires the actual new-game form). */
export function ensureGame(db: Database.Database): number {
  const existing = findActiveGame(db);
  if (existing !== undefined) return existing;
  return createNewGame(
    db,
    { playerName: DEFAULT_PLAYER_NAME, backstory: '' },
    { seed: DEFAULT_SEED },
  );
}

export type AdvanceOutcome =
  | {
      ok: true;
      state: SimState;
      entries: { id: number; day: number; tick: number; payload: JournalPayload }[];
      beatPending: boolean;
    }
  | { ok: false; reason: 'beat_pending' | 'evening_over' | 'game_finished' };

/**
 * Runs one tick in memory, then commits state + journal together in one transaction (docs/10:
 * "one tick = one transaction"). Refuses while a beat is pending player input, and once the
 * evening's last tick has been reached — the caller must resolve the beat, or call `closeDay`,
 * respectively. If a beat is scheduled for the tick that just ran, casts it and kicks off its
 * opening narration asynchronously (docs/11 tick protocol) before returning.
 */
export interface AdvanceHooks {
  /** Test-only failure injection at the old tick/beat transaction seam. */
  afterTickPersistence?: () => void;
  /** Test-only crash injection after commit but before network work starts. */
  afterCommitBeforeAi?: () => void;
}

export function advance(
  db: Database.Database,
  gameId: number,
  aiClient: AiClient,
  hooks: AdvanceHooks = {},
): AdvanceOutcome {
  // Only a *live* beat blocks the tick; an open intervention window does not (docs/07).
  if (findLiveBeat(db, gameId)) return { ok: false, reason: 'beat_pending' };
  const openWindow = findOpenWindow(db, gameId);

  const snapshot = loadGame(db, gameId);
  if (!snapshot) throw new Error(`advance: no such game ${gameId}`);
  if (snapshot.status !== 'active') return { ok: false, reason: 'game_finished' };
  if (snapshot.phase === 'closed' || snapshot.tick >= TICKS_PER_EVENING) {
    return { ok: false, reason: 'evening_over' };
  }

  const simState = snapshotToSimState(snapshot);
  const rng = createRng(snapshot.seed, snapshot.rngPositions);
  const tickResult = runTick(simState, { type: 'advance' }, rng);

  // Validate every sim-emitted entry against the shared schema before it can be persisted
  // (docs/09 validation-ladder discipline, applied even to zero-AI sim events).
  const validatedPayloads: JournalPayload[] = tickResult.entries.map((entry) =>
    journalPayload.parse(entry),
  );
  // A closing window occupies this tick's one beat slot: nothing new fires (docs/07 Contract 1).
  const plannedBeat: PlannedBeat = planBeatForTick(
    db,
    gameId,
    tickResult.state,
    rng,
    snapshot.player.name,
    openWindow !== undefined,
  );

  const commit = db.transaction(() => {
    const newSnapshot = mergeStateIntoSnapshot(snapshot, tickResult.state, rng.positions());
    saveSnapshot(db, newSnapshot);
    const ids = appendJournal(
      db,
      gameId,
      validatedPayloads.map((payload) => ({
        day: tickResult.state.day,
        tick: tickResult.state.tick,
        type: payload.type,
        payload,
      })),
    );
    hooks.afterTickPersistence?.();
    const firedBeatId = persistPlannedBeat(db, gameId, tickResult.state, plannedBeat);
    if (openWindow) setBeatClosing(db, openWindow.id);
    return { ids, firedBeatId };
  });
  const { ids, firedBeatId } = commit();

  hooks.afterCommitBeforeAi?.();
  startBeatNarration(db, gameId, firedBeatId, aiClient);
  if (openWindow) {
    trackBeatWork(openWindow.id, runBeatClosing(db, gameId, openWindow.id, aiClient));
  }
  const beatPending = firedBeatId !== null || openWindow !== undefined;

  return {
    ok: true,
    state: tickResult.state,
    entries: validatedPayloads.map((payload, i) => ({
      id: ids[i]!,
      day: tickResult.state.day,
      tick: tickResult.state.tick,
      payload,
    })),
    beatPending,
  };
}

function loadDaySummaryRequest(
  db: Database.Database,
  gameId: number,
  day: number,
  seed: number,
  colonists: readonly { id: number; name: string }[],
): PendingSummaryRequest {
  const rows = listJournalForDay(db, gameId, day).map((row) => ({
    day: row.day,
    tick: row.tick,
    payload: journalPayload.parse(row.payload),
  }));
  return {
    daySlice: buildDaySlice(rows, seed),
    diaryColonists: diaryEligibleColonists(rows, colonists),
    // After the close's expiry pass: the live threads the summary may foreshadow, at most 5.
    liveFollowups: listLive(db, gameId)
      .slice(0, 5)
      .map((f) => ({
        id: f.id,
        hint: f.hint,
        earliestDay: f.earliestDay,
        expiresDay: f.expiresDay,
      })),
  };
}

/**
 * End-of-day sequence (docs/02): deterministic ledger + off-screen step, then one AI call for
 * the daily summary (outside the transaction, docs/10), then the summary is journaled and the
 * game marks `phase: 'closed'`. Schedules the next evening's beat while it's here (docs/07).
 */
export interface CloseDayHooks {
  /** Test-only seams inside the background diary compression runner. */
  diaryCompression?: DiaryCompressionHooks;
  /** Test-only rollback injection immediately before the immutable ledger insert. */
  beforeLedgerPersistence?: () => void;
  /** Test-only rollback injection immediately after the immutable ledger insert. */
  afterLedgerPersistence?: () => void;
  /** Test-only crash injection after durable deterministic state, before the AI call. */
  afterPreparedCommit?: () => void;
  /** Test-only crash injection after the AI result, before final persistence. */
  beforeFinalize?: () => void;
}

/**
 * Part of the summary-success transaction (docs/09 Contract 6): journals rejected and accepted
 * diary lines, appends accepted lines to the diaries, resets last night's failed compressions, and
 * queues a compression for any diary now over DIARY_MAX_WORDS that has none open.
 */
function persistDiaryLines(
  db: Database.Database,
  pending: PendingSummaryRow,
  summary: Extract<Awaited<ReturnType<typeof dailySummary>>, { outcome: 'ok' }>,
): void {
  resetFailedCompressions(db, pending.gameId);
  const entries = [
    ...summary.rejectedDiaryLines.map((r) => ({
      day: pending.day,
      tick: pending.tick,
      type: 'diary_line_rejected' as const,
      payload: journalPayload.parse({
        type: 'diary_line_rejected',
        colonistId: r.colonistId,
        reason: r.reason,
      }),
    })),
    ...summary.diaryLines.map((line) => ({
      day: pending.day,
      tick: pending.tick,
      type: 'diary_entry_added' as const,
      payload: journalPayload.parse({
        type: 'diary_entry_added',
        colonistId: line.colonistId,
        day: pending.day,
        text: line.text,
      }),
    })),
  ];
  appendJournal(db, pending.gameId, entries);

  for (const line of summary.diaryLines) {
    const existing = getDiary(db, pending.gameId, line.colonistId) ?? {
      colonistId: line.colonistId,
      opening: '',
      entries: [],
      compressedThroughDay: 0,
      updatedDay: 0,
    };
    // Idempotent per day: a re-run never double-appends the same day's line.
    const entriesNow = existing.entries.some((e) => e.day === pending.day)
      ? existing.entries
      : [...existing.entries, { day: pending.day, text: line.text }];
    const diary = { ...existing, entries: entriesNow, updatedDay: pending.day };
    saveDiary(db, pending.gameId, diary);
    if (diaryOverflows(diary) && !hasOpenCompression(db, pending.gameId, line.colonistId)) {
      const request = planDiaryCompression(line.colonistId, diary);
      if (request)
        insertCompression(db, { gameId: pending.gameId, requestedDay: pending.day, request });
    }
  }
}

async function runPendingDaySummary(
  db: Database.Database,
  pending: PendingSummaryRow,
  aiClient: AiClient,
  hooks: CloseDayHooks = {},
): Promise<boolean> {
  const summary = await dailySummary(
    aiClient,
    pending.request.daySlice,
    pending.request.diaryColonists,
    pending.request.liveFollowups,
  );
  hooks.beforeFinalize?.();

  if (summary.outcome === 'failed') {
    const commitFailure = db.transaction(() => {
      const fresh = getSummaryWork(db, pending.gameId, pending.day);
      if (!fresh || fresh.status === 'complete') return;
      markPendingSummaryFailed(db, pending.gameId, pending.day);
      const [journalId] = appendJournal(db, pending.gameId, [
        {
          day: pending.day,
          tick: pending.tick,
          type: 'ai_task_failed',
          payload: {
            type: 'ai_task_failed',
            task: 'daily_summary',
            message:
              'AI did not return a valid daily summary. The closed day is preserved for retry.',
          },
        },
      ]);
      if (journalId === undefined)
        throw new Error('runPendingDaySummary: failure journal insert returned no id');
      appendAttemptLogs(db, {
        gameId: pending.gameId,
        journalId,
        task: 'daily_summary',
        attempts: summary.attempts,
      });
    });
    commitFailure();
    return false;
  }

  const commit = db.transaction(() => {
    const fresh = getSummaryWork(db, pending.gameId, pending.day);
    if (!fresh || fresh.status === 'complete') return;
    const [journalId] = appendJournal(db, pending.gameId, [
      {
        day: pending.day,
        tick: pending.tick,
        type: 'day_summary',
        payload: {
          type: 'day_summary',
          day: pending.day,
          text: summary.narration,
          source: 'ai',
        },
      },
    ]);
    if (journalId === undefined)
      throw new Error('runPendingDaySummary: journal insert returned no id');
    appendAttemptLogs(db, {
      gameId: pending.gameId,
      journalId,
      task: 'daily_summary',
      attempts: summary.attempts,
    });
    completePendingSummary(db, pending.gameId, pending.day, journalId);
    persistDiaryLines(db, pending, summary);
  });
  commit();
  // Background maintenance starts only after the summary is durable, and is never awaited.
  startDiaryCompression(db, pending.gameId, aiClient, hooks.diaryCompression);
  return true;
}

function resumePendingDaySummaryIfNeeded(
  db: Database.Database,
  gameId: number,
  aiClient: AiClient,
): void {
  if (getInFlightSummaryWork(db, gameId)) return;
  const pending = findPendingSummary(db, gameId);
  // `pending` means a crash interrupted work and is safe to resume once. `failed` means the
  // bounded ladder completed and must wait for an explicit player retry.
  if (!pending || pending.status !== 'pending') return;
  const work = runPendingDaySummary(db, pending, aiClient)
    .then(() => undefined)
    .catch(() => {
      // A thrown process-level failure leaves the durable pending row as the crash-retry signal.
    });
  trackSummaryWork(db, gameId, work);
}

export async function closeDay(
  db: Database.Database,
  gameId: number,
  aiClient: AiClient,
  hooks: CloseDayHooks = {},
): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (getPendingBeat(db, gameId)) return { ok: false, reason: 'beat_pending' };

  const alreadyPending = findPendingSummary(db, gameId);
  if (alreadyPending) {
    const existingWork = getInFlightSummaryWork(db, gameId);
    if (existingWork) await existingWork;
    const stillPending = findPendingSummary(db, gameId);
    if (!stillPending) return { ok: true };
    if (stillPending.status === 'failed') {
      retryPendingSummary(db, gameId, stillPending.day);
    }
    const completed = await runPendingDaySummary(
      db,
      getSummaryWork(db, stillPending.gameId, stillPending.day)!,
      aiClient,
      hooks,
    );
    return completed ? { ok: true } : { ok: false, reason: 'ai_unavailable' };
  }

  const snapshot = loadGame(db, gameId);
  if (!snapshot) return { ok: false, reason: 'game not found' };
  if (snapshot.phase === 'closed') {
    const completed = getSummaryWork(db, gameId, snapshot.day - 1);
    return completed?.status === 'complete'
      ? { ok: true }
      : { ok: false, reason: 'day already closed' };
  }
  if (snapshot.tick < TICKS_PER_EVENING) return { ok: false, reason: 'evening not over yet' };

  const simState = snapshotToSimState(snapshot);
  const rng = createRng(snapshot.seed, snapshot.rngPositions);
  const endOfDayResult = runEndOfDay(simState, rng);
  const validatedPayloads: JournalPayload[] = endOfDayResult.entries.map((entry) =>
    journalPayload.parse(entry),
  );

  const commit1 = db.transaction(() => {
    expireUnfiredBeat(db, gameId, snapshot.day, snapshot.tick);
    // Silent follow-up expiry (docs/07): bookkeeping only, atomic with the close.
    const expiredFollowups = expireThrough(db, gameId, endOfDayResult.state.day);
    if (expiredFollowups.length > 0) {
      appendJournal(
        db,
        gameId,
        expiredFollowups.map((followupId) => ({
          day: snapshot.day,
          tick: snapshot.tick,
          type: 'followup_expired',
          payload: { type: 'followup_expired', followupId },
        })),
      );
    }
    const newSnapshot = mergeStateIntoSnapshot(
      snapshot,
      endOfDayResult.state,
      snapshot.rngPositions,
    );
    saveSnapshot(db, newSnapshot);
    appendJournal(
      db,
      gameId,
      validatedPayloads.map((payload) => ({
        day: snapshot.day,
        tick: snapshot.tick,
        type: payload.type,
        payload,
      })),
    );
    hooks.beforeLedgerPersistence?.();
    insertDailyLedger(db, { gameId, ...endOfDayResult.ledger });
    hooks.afterLedgerPersistence?.();
    if (endOfDayResult.ending) {
      // Bankruptcy commits with the close, before any network call; no further beat is scheduled.
      markGameFinished(db, gameId, endOfDayResult.ending.reason, endOfDayResult.ending.day);
    } else {
      planEvening(db, gameId, endOfDayResult.state.day, rng);
    }
    saveSnapshot(db, { ...loadGame(db, gameId)!, rngPositions: rng.positions() });
    createPendingSummary(db, {
      gameId,
      day: snapshot.day,
      tick: snapshot.tick,
      // Build this only after the deterministic close rows exist, so the durable retry request
      // contains the exact ledger facts that were committed alongside it.
      request: loadDaySummaryRequest(
        db,
        gameId,
        snapshot.day,
        snapshot.seed,
        endOfDayResult.state.colonists,
      ),
    });
  });
  commit1();
  hooks.afterPreparedCommit?.();

  // AI call outside the transaction (docs/10); completion is an idempotent second transaction.
  const completed = await runPendingDaySummary(
    db,
    findPendingSummary(db, gameId)!,
    aiClient,
    hooks,
  );

  return completed ? { ok: true } : { ok: false, reason: 'ai_unavailable' };
}

export function openDay(
  db: Database.Database,
  gameId: number,
  hooks: ManagementPersistenceHooks = {},
): { ok: true } | { ok: false; reason: string } {
  const commit = db.transaction(() => {
    const status = getGameStatus(db, gameId);
    if (!status) return { ok: false as const, reason: 'game not found' };
    if (status !== 'active') return { ok: false as const, reason: 'game is finished' };

    const snapshot = loadGame(db, gameId)!;
    if (snapshot.phase !== 'closed') {
      return { ok: false as const, reason: 'day is not closed' };
    }
    if (getSummaryWork(db, gameId, snapshot.day - 1)?.status !== 'complete') {
      return { ok: false as const, reason: 'daily summary is still awaiting AI' };
    }

    const result = openManagedDay(snapshotToSimState(snapshot));
    if (!result.ok) {
      return {
        ok: false as const,
        reason:
          result.reason === 'non_finite_stock' ? 'menu stock is not finite' : 'day is not closed',
      };
    }
    const payloads = result.entries.map((entry) => journalPayload.parse(entry));
    hooks.beforeSnapshotPersistence?.();
    saveSnapshot(db, mergeStateIntoSnapshot(snapshot, result.state, snapshot.rngPositions));
    hooks.afterSnapshotPersistence?.();
    appendJournal(
      db,
      gameId,
      payloads.map((payload) => ({
        day: snapshot.day,
        tick: snapshot.tick,
        type: payload.type,
        payload,
      })),
    );
    return { ok: true as const };
  });
  return commit();
}

export interface ManagementPersistenceHooks {
  /** Test-only rollback injection immediately before snapshot persistence. */
  beforeSnapshotPersistence?: () => void;
  /** Test-only rollback injection immediately after snapshot persistence. */
  afterSnapshotPersistence?: () => void;
}

export function setManagementPlan(
  db: Database.Database,
  gameId: number,
  plan: readonly SimManagementPlanLine[],
  hooks: ManagementPersistenceHooks = {},
): { ok: true } | { ok: false; reason: string } {
  const commit = db.transaction(() => {
    const status = getGameStatus(db, gameId);
    if (!status) return { ok: false as const, reason: 'game not found' };
    if (status !== 'active') return { ok: false as const, reason: 'game is finished' };

    const snapshot = loadGame(db, gameId)!;
    if (snapshot.phase !== 'closed') {
      return { ok: false as const, reason: 'day is not closed' };
    }
    if (getSummaryWork(db, gameId, snapshot.day - 1)?.status !== 'complete') {
      return { ok: false as const, reason: 'daily summary is still awaiting AI' };
    }

    const result = replaceManagementPlan(snapshotToSimState(snapshot), plan);
    if (!result.ok) return { ok: false as const, reason: 'invalid management plan' };
    if (!result.changed) return { ok: true as const };

    const payloads = result.entries.map((entry) => journalPayload.parse(entry));
    hooks.beforeSnapshotPersistence?.();
    saveSnapshot(db, mergeStateIntoSnapshot(snapshot, result.state, snapshot.rngPositions));
    hooks.afterSnapshotPersistence?.();
    appendJournal(
      db,
      gameId,
      payloads.map((payload) => ({
        day: snapshot.day,
        tick: snapshot.tick,
        type: payload.type,
        payload,
      })),
    );
    return { ok: true as const };
  });
  return commit();
}

/**
 * Crash recovery (docs/11): call once when a game is loaded (server start, or a fresh request
 * for a game not yet touched this process). A beat stuck `narrating` retries lazily; one stuck
 * `resolving` reverts to `awaiting_input` so the same question is asked again.
 */
export function runStartupIntegrityCheck(
  db: Database.Database,
  gameId: number,
  aiClient: AiClient,
): void {
  // A game still generating its cast has no beats or summaries; resume its pending batch only.
  // Failed batches wait for the explicit retry (startCastGeneration declines them).
  if (getGameStatus(db, gameId) === 'generating') {
    startCastGeneration(db, gameId, aiClient);
    return;
  }
  resumeStuckBeatIfNeeded(db, gameId, aiClient);
  resumePendingDaySummaryIfNeeded(db, gameId, aiClient);
  // Resume only `pending` compression rows, and only once the summary is settled: a pending summary
  // starts the runner itself when it completes (docs/11). `failed` rows wait for the nightly reset.
  if (!findPendingSummary(db, gameId)) startDiaryCompression(db, gameId, aiClient);
}

export {
  actUnprompted,
  getPendingBeat,
  letItPass,
  resolveBeat,
  retryBeatNarration,
  withdrawUnprompted,
} from './beats.js';
export {
  createGeneratingGame,
  getSetupProgress,
  retryCastGeneration,
  startCastGeneration,
} from './castGeneration.js';

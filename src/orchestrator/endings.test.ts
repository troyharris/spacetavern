import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AiClient } from '../ai/client.js';
import { createFixtureAiClient } from '../ai/index.js';
import { listDailyLedgers } from '../store/dailyLedgerRepo.js';
import { openDb } from '../store/db.js';
import { listJournal, loadGame, saveSnapshot } from '../store/gameRepo.js';
import { runMigrations } from '../store/migrations/index.js';
import { findPendingSummary } from '../store/pendingSummaryRepo.js';
import { getInFlightSummaryWork } from './inFlight.js';
import {
  advance,
  closeDay,
  createNewGame,
  ensureGame,
  letItPass,
  listGames,
  openDay,
  resolveBeat,
  retryBeatNarration,
  runStartupIntegrityCheck,
  setManagementPlan,
} from './orchestrator.js';
import { TICKS_PER_EVENING } from '../content/tuning.js';

// Step 9 gate (docs/PHASE_2_IMPLEMENTATION_PLAN.md): a deliberate bad run receives every warning,
// ends in fiction at D+3, and remains readable but unplayable across restart.

let db: ReturnType<typeof openDb>;
let failSummary = false;

beforeEach(() => {
  failSummary = false;
  db = openDb(':memory:');
  runMigrations(db);
});
afterEach(() => db.close());

function client(): AiClient {
  return createFixtureAiClient({
    narrate_beat: () => JSON.stringify({ narration: 'Something happens.', effects: [] }),
    resolve_player_action: () =>
      JSON.stringify({ narration: 'The moment passes.', stance: 'played', effects: [] }),
    daily_summary: () =>
      failSummary ? 'invalid' : JSON.stringify({ narration: 'A day at the Outpost Tavern.' }),
  });
}

/** Puts the current open evening at its last tick with the given tavern cash (upkeep still applies). */
function endEveningWithCash(gameId: number, cash: number): void {
  const snapshot = loadGame(db, gameId)!;
  saveSnapshot(db, {
    ...snapshot,
    tick: TICKS_PER_EVENING,
    tavern: { ...snapshot.tavern, cash },
  });
}

async function closeWithCash(gameId: number, cash: number) {
  endEveningWithCash(gameId, cash);
  const result = await closeDay(db, gameId, client());
  const work = getInFlightSummaryWork(db, gameId);
  if (work) await work;
  return result;
}

function ensureGameForContrast(): number {
  const id = createNewGame(db, { playerName: 'Other', backstory: '' }, { seed: 7 });
  endEveningWithCash(id, 500);
  void closeDay(db, id, client());
  return id;
}

function types(gameId: number): string[] {
  return listJournal(db, gameId).map((row) => row.type);
}

async function driveToBankruptcy(gameId: number): Promise<void> {
  expect((await closeWithCash(gameId, -100)).ok).toBe(true); // Day 1: started
  expect(openDay(db, gameId).ok).toBe(true);
  expect((await closeWithCash(gameId, -100)).ok).toBe(true); // Day 2: 2 remain
  expect(openDay(db, gameId).ok).toBe(true);
  expect((await closeWithCash(gameId, -100)).ok).toBe(true); // Day 3: 1 remains
  expect(openDay(db, gameId).ok).toBe(true);
  expect((await closeWithCash(gameId, -100)).ok).toBe(true); // Day 4: bankrupt
}

describe('insolvency → bankruptcy through the orchestrator', () => {
  it('emits every warning, then finishes on D+3 with exact status/phase/reason/day', async () => {
    const gameId = ensureGame(db);
    await driveToBankruptcy(gameId);

    const warnings = listJournal(db, gameId)
      .filter((r) => r.type === 'insolvency_started' || r.type === 'insolvency_warning')
      .map((r) => [r.type, (r.payload as { day: number; recoveryDays: number }).recoveryDays]);
    expect(warnings).toEqual([
      ['insolvency_started', 3],
      ['insolvency_warning', 2],
      ['insolvency_warning', 1],
    ]);
    expect(types(gameId).filter((t) => t === 'bankruptcy_declared')).toHaveLength(1);

    const snapshot = loadGame(db, gameId)!;
    expect(snapshot.status).toBe('finished');
    expect(snapshot.finishedReason).toBe('bankruptcy');
    expect(snapshot.finishedDay).toBe(4);
    expect(snapshot.phase).toBe('closed');
    expect(snapshot.day).toBe(5);
    expect(listDailyLedgers(db, gameId)).toHaveLength(4);
    expect(findPendingSummary(db, gameId)).toBeUndefined();
    expect(types(gameId).filter((t) => t === 'day_summary')).toHaveLength(4);
  });

  it('recovers on the last allowed day and never finishes', async () => {
    const gameId = ensureGame(db);
    await closeWithCash(gameId, -100);
    openDay(db, gameId);
    await closeWithCash(gameId, -100);
    openDay(db, gameId);
    await closeWithCash(gameId, 18); // upkeep 18 → closes at exactly 0
    const snapshot = loadGame(db, gameId)!;
    expect(snapshot.status).toBe('active');
    expect(snapshot.tavern.insolvencySinceDay).toBeNull();
    expect(types(gameId)).toContain('solvency_restored');
    expect(types(gameId)).not.toContain('bankruptcy_declared');
  });

  it('plans no further evening for a finished game', async () => {
    const gameId = ensureGame(db);
    await driveToBankruptcy(gameId);
    const future = db.prepare('SELECT id FROM beats WHERE game_id = ? AND day > 4').all(gameId);
    expect(future).toEqual([]);
    // Contrast: an ordinary close plans the next evening (a second budget draw).
    const other = ensureGameForContrast();
    expect(loadGame(db, other)!.rngPositions.scheduler).toBe(2);
    expect(loadGame(db, gameId)!.status).toBe('finished');
  });

  it('rejects every gameplay mutation on a finished game and changes nothing', async () => {
    const gameId = ensureGame(db);
    await driveToBankruptcy(gameId);
    const snapshotBefore = loadGame(db, gameId);
    const journalBefore = listJournal(db, gameId);

    expect(advance(db, gameId, client())).toEqual({ ok: false, reason: 'game_finished' });
    expect(openDay(db, gameId)).toEqual({ ok: false, reason: 'game is finished' });
    expect(
      setManagementPlan(db, gameId, [
        { itemKey: 'swill', price: 4, restockQuantity: 0 },
        { itemKey: 'lager', price: 6, restockQuantity: 0 },
        { itemKey: 'imported_spirit', price: 10, restockQuantity: 0 },
      ]),
    ).toEqual({ ok: false, reason: 'game is finished' });
    expect(resolveBeat(db, gameId, 'hello', client()).ok).toBe(false);
    expect(letItPass(db, gameId, client()).ok).toBe(false);
    expect(retryBeatNarration(db, gameId, client()).ok).toBe(false);
    expect((await closeDay(db, gameId, client())).ok).toBe(true); // idempotent, no new work

    expect(loadGame(db, gameId)).toEqual(snapshotBefore);
    expect(listJournal(db, gameId)).toEqual(journalBefore);
  });

  it('lists the finished game with its status', async () => {
    const gameId = ensureGame(db);
    expect(listGames(db).map((g) => g.status)).toEqual(['active']);
    await driveToBankruptcy(gameId);
    expect(listGames(db).map((g) => [g.id, g.status])).toEqual([[gameId, 'finished']]);
  });
});

describe('finished-game summary failure and crash seams', () => {
  it('commits bankruptcy before the summary AI; a failed final summary stays retryable', async () => {
    const gameId = ensureGame(db);
    await closeWithCash(gameId, -100);
    openDay(db, gameId);
    await closeWithCash(gameId, -100);
    openDay(db, gameId);
    await closeWithCash(gameId, -100);
    openDay(db, gameId);

    failSummary = true;
    endEveningWithCash(gameId, -100);
    const result = await closeDay(db, gameId, client());
    expect(result).toEqual({ ok: false, reason: 'ai_unavailable' });

    const snapshot = loadGame(db, gameId)!;
    expect(snapshot.status).toBe('finished'); // the AI outcome never decides the ending
    expect(findPendingSummary(db, gameId)?.status).toBe('failed');
    expect(openDay(db, gameId).ok).toBe(false);

    failSummary = false;
    expect((await closeDay(db, gameId, client())).ok).toBe(true);
    expect(findPendingSummary(db, gameId)).toBeUndefined();
    expect(types(gameId).filter((t) => t === 'day_summary')).toHaveLength(4);
    expect(loadGame(db, gameId)!.status).toBe('finished');
  });

  it('crash before the finished commit rolls back fully; after it, startup resumes the summary once', async () => {
    const gameId = ensureGame(db);
    await closeWithCash(gameId, -100);
    openDay(db, gameId);
    await closeWithCash(gameId, -100);
    openDay(db, gameId);
    await closeWithCash(gameId, -100);
    openDay(db, gameId);
    endEveningWithCash(gameId, -100);

    const before = loadGame(db, gameId);
    const journalBefore = listJournal(db, gameId);
    await expect(
      closeDay(db, gameId, client(), {
        afterLedgerPersistence: () => {
          throw new Error('crash before finished commit');
        },
      }),
    ).rejects.toThrow('crash before finished commit');
    expect(loadGame(db, gameId)).toEqual(before);
    expect(loadGame(db, gameId)!.status).toBe('active');
    expect(listJournal(db, gameId)).toEqual(journalBefore);

    await expect(
      closeDay(db, gameId, client(), {
        afterPreparedCommit: () => {
          throw new Error('crash after finished commit');
        },
      }),
    ).rejects.toThrow('crash after finished commit');
    expect(loadGame(db, gameId)!.status).toBe('finished');
    expect(types(gameId).filter((t) => t === 'bankruptcy_declared')).toHaveLength(1);

    runStartupIntegrityCheck(db, gameId, client());
    await getInFlightSummaryWork(db, gameId);
    expect(types(gameId).filter((t) => t === 'day_summary')).toHaveLength(4);
    expect(types(gameId).filter((t) => t === 'bankruptcy_declared')).toHaveLength(1);
    expect(listDailyLedgers(db, gameId)).toHaveLength(4);
  });
});

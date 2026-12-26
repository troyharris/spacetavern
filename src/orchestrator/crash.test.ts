import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AiClient } from '../ai/client.js';
import { createFixtureAiClient } from '../ai/index.js';
import * as beatRepo from '../store/beatRepo.js';
import { listDailyLedgers } from '../store/dailyLedgerRepo.js';
import { openDb } from '../store/db.js';
import { listJournal, loadGame, saveSnapshot } from '../store/gameRepo.js';
import { runMigrations } from '../store/migrations/index.js';
import { findPendingSummary, getSummaryWork } from '../store/pendingSummaryRepo.js';
import { getInFlightSummaryWork } from './inFlight.js';
import {
  advance,
  closeDay,
  ensureGame,
  getPendingBeat,
  openDay,
  runStartupIntegrityCheck,
  setManagementPlan,
} from './orchestrator.js';
import { advanceAndSettle, resolveBeatAndSettle, runTicks } from './testHelpers.js';

// Persistence/crash-recovery guarantees (pillar P2, docs/11 startup integrity check): the world
// is committed continuously, so quit/reopen and crash-mid-work must resume coherently.

let tmpDir: string;

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), 'space-tavern-crash-test-'));
});

afterEach(() => {
  rmSync(tmpDir, { recursive: true, force: true });
});

function autoClient(): AiClient {
  return createFixtureAiClient({
    narrate_beat: () => JSON.stringify({ narration: 'Something happens.', effects: [] }),
    resolve_player_action: () =>
      JSON.stringify({ narration: 'The moment passes.', stance: 'played', effects: [] }),
    daily_summary: () => JSON.stringify({ narration: 'A day at the Outpost Tavern.' }),
  });
}

async function runUntilBeatPending(
  db: ReturnType<typeof openDb>,
  gameId: number,
  client: AiClient,
): Promise<number> {
  for (let i = 0; i < 8; i++) {
    const result = await advanceAndSettle(db, gameId, client);
    if (result.ok && result.beatPending) {
      const beat = getPendingBeat(db, gameId);
      if (beat) return beat.id;
    }
  }
  throw new Error('no beat fired within 8 ticks — unexpected for this fixture');
}

describe('mid-pending-beat quit/reopen', () => {
  it('resumes with the exact same question, and can still be resolved afterward', async () => {
    const dbPath = join(tmpDir, 'game.db');
    let db = openDb(dbPath);
    runMigrations(db);
    const gameId = ensureGame(db);
    const client = autoClient();

    const beatId = await runUntilBeatPending(db, gameId, client);
    const beatBefore = beatRepo.getBeat(db, beatId);
    expect(beatBefore?.status).toBe('awaiting_input');
    expect(beatBefore?.openingNarration).toBeTruthy();

    db.close();
    db = openDb(dbPath);
    runMigrations(db);

    const beatAfter = beatRepo.getBeat(db, beatId);
    expect(beatAfter?.status).toBe('awaiting_input');
    expect(beatAfter?.openingNarration).toBe(beatBefore?.openingNarration);
    expect(beatAfter?.participants).toEqual(beatBefore?.participants);

    await resolveBeatAndSettle(db, gameId, 'I nod and say nothing.', client);
    expect(beatRepo.getBeat(db, beatId)?.status).toBe('resolved');
  });
});

describe('crash recovery — startup integrity check', () => {
  it('rolls back the entire tick when persistence fails at the former tick/beat seam', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const gameId = ensureGame(db);
    const lastTick = 8; // the scheduler always fires at the last tick while budget remains
    const before = loadGame(db, gameId)!;
    saveSnapshot(db, {
      ...before,
      tick: lastTick - 1,
      colonists: before.colonists.map((colonist) => ({
        ...colonist,
        present: true,
        departsAfterTick: 99,
      })),
    });
    const priorSnapshot = loadGame(db, gameId)!;
    const priorJournal = listJournal(db, gameId);

    expect(() =>
      advance(db, gameId, autoClient(), {
        afterTickPersistence: () => {
          throw new Error('injected persistence failure');
        },
      }),
    ).toThrow('injected persistence failure');

    expect(loadGame(db, gameId)).toEqual(priorSnapshot);
    expect(listJournal(db, gameId)).toEqual(priorJournal);
    expect(beatRepo.listFiredSchedulerBeats(db, gameId, 1)).toEqual([]);
  });

  it('leaves a complete pending beat when the process stops after commit but before AI startup', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const gameId = ensureGame(db);
    const lastTick = 8; // the scheduler always fires at the last tick while budget remains
    const before = loadGame(db, gameId)!;
    saveSnapshot(db, {
      ...before,
      tick: lastTick - 1,
      colonists: before.colonists.map((colonist) => ({
        ...colonist,
        present: true,
        departsAfterTick: 99,
      })),
    });

    expect(() =>
      advance(db, gameId, autoClient(), {
        afterCommitBeforeAi: () => {
          throw new Error('injected crash before AI');
        },
      }),
    ).toThrow('injected crash before AI');

    expect(loadGame(db, gameId)?.tick).toBe(lastTick);
    const pending = beatRepo.findLiveBeat(db, gameId);
    expect(pending?.status).toBe('narrating');
    expect(pending?.brief).toBeTruthy();
    expect(listJournal(db, gameId).some((row) => row.type === 'beat_created')).toBe(true);
  });

  it('reverts a beat stuck in resolving (crash mid-AI-call) back to awaiting_input', async () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const gameId = ensureGame(db);
    const client = autoClient();

    const beatId = await runUntilBeatPending(db, gameId, client);
    const openingNarration = beatRepo.getBeat(db, beatId)?.openingNarration;

    // Simulate a crash mid-resolution: the row is left in 'resolving' with nothing tracked in
    // this (fresh) process — exactly what a real restart would see.
    beatRepo.setBeatResolving(db, beatId, 'I do something reckless.');
    expect(beatRepo.getBeat(db, beatId)?.status).toBe('resolving');

    runStartupIntegrityCheck(db, gameId, client);

    const recovered = beatRepo.getBeat(db, beatId);
    expect(recovered?.status).toBe('awaiting_input');
    expect(recovered?.openingNarration).toBe(openingNarration); // the original question still stands

    // Still resolvable afterward.
    await resolveBeatAndSettle(db, gameId, 'I nod.', client);
    expect(beatRepo.getBeat(db, beatId)?.status).toBe('resolved');
  });

  it('is a no-op when there is no live beat', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const gameId = ensureGame(db);
    expect(() => runStartupIntegrityCheck(db, gameId, autoClient())).not.toThrow();
    expect(getPendingBeat(db, gameId)).toBeUndefined();
  });
});

describe('RNG resume across a day boundary', () => {
  it('an interrupted two-day run matches an uninterrupted reference run exactly', async () => {
    const client = autoClient();

    const referenceDb = openDb(':memory:');
    runMigrations(referenceDb);
    const referenceGameId = ensureGame(referenceDb);
    await runTicks(referenceDb, referenceGameId, client, 8);
    await closeDay(referenceDb, referenceGameId, client);
    openDay(referenceDb, referenceGameId);
    await runTicks(referenceDb, referenceGameId, client, 8);
    const referenceJournal = listJournal(referenceDb, referenceGameId);

    const dbPath = join(tmpDir, 'game.db');
    let db = openDb(dbPath);
    runMigrations(db);
    const gameId = ensureGame(db);
    await runTicks(db, gameId, client, 8);
    await closeDay(db, gameId, client);
    db.close();

    db = openDb(dbPath);
    runMigrations(db);
    openDay(db, gameId);
    await runTicks(db, gameId, client, 8);

    const resumedJournal = listJournal(db, gameId);
    expect(resumedJournal).toEqual(referenceJournal);
  });
});

describe('durable end-of-day summary recovery', () => {
  async function readyToClose() {
    const db = openDb(':memory:');
    runMigrations(db);
    const gameId = ensureGame(db);
    await runTicks(db, gameId, autoClient(), 8);
    return { db, gameId };
  }

  function summaryCount(db: ReturnType<typeof openDb>, gameId: number): number {
    return listJournal(db, gameId).filter((row) => row.type === 'day_summary').length;
  }

  it.each(['beforeLedgerPersistence', 'afterLedgerPersistence'] as const)(
    'rolls back the entire deterministic close when failure is injected at %s',
    async (hook) => {
      const { db, gameId } = await readyToClose();
      const snapshotBefore = loadGame(db, gameId);
      const journalBefore = listJournal(db, gameId);

      await expect(
        closeDay(db, gameId, autoClient(), {
          [hook]: () => {
            throw new Error(`injected ${hook}`);
          },
        }),
      ).rejects.toThrow(`injected ${hook}`);

      expect(loadGame(db, gameId)).toEqual(snapshotBefore);
      expect(listJournal(db, gameId)).toEqual(journalBefore);
      expect(listDailyLedgers(db, gameId)).toEqual([]);
      expect(findPendingSummary(db, gameId)).toBeUndefined();
    },
  );

  it('startup resumes work persisted before the AI call and creates exactly one summary', async () => {
    const { db, gameId } = await readyToClose();
    await expect(
      closeDay(db, gameId, autoClient(), {
        afterPreparedCommit: () => {
          throw new Error('injected crash before summary AI');
        },
      }),
    ).rejects.toThrow('injected crash before summary AI');

    expect(loadGame(db, gameId)?.phase).toBe('closed');
    expect(findPendingSummary(db, gameId)?.day).toBe(1);
    expect(findPendingSummary(db, gameId)?.request.daySlice).toContain(
      'Day 1 ledger: opening cash 200',
    );
    expect(listDailyLedgers(db, gameId)).toHaveLength(1);
    expect(summaryCount(db, gameId)).toBe(0);

    runStartupIntegrityCheck(db, gameId, autoClient());
    await getInFlightSummaryWork(db, gameId);
    expect(getSummaryWork(db, gameId, 1)?.status).toBe('complete');
    expect(summaryCount(db, gameId)).toBe(1);

    await closeDay(db, gameId, autoClient());
    expect(listDailyLedgers(db, gameId)).toHaveLength(1);
    expect(summaryCount(db, gameId)).toBe(1);
  });

  it('retries a summary after the process fails during the AI call', async () => {
    const { db, gameId } = await readyToClose();
    const crashingClient: AiClient = {
      completeTask: async () => {
        throw new Error('injected crash during summary AI');
      },
    };

    await expect(closeDay(db, gameId, crashingClient)).rejects.toThrow(
      'injected crash during summary AI',
    );
    expect(findPendingSummary(db, gameId)).toBeDefined();
    expect(listDailyLedgers(db, gameId)).toHaveLength(1);
    expect(summaryCount(db, gameId)).toBe(0);

    await closeDay(db, gameId, autoClient());
    expect(listDailyLedgers(db, gameId)).toHaveLength(1);
    expect(summaryCount(db, gameId)).toBe(1);
  });

  it('retries after an AI result is returned but before final persistence', async () => {
    const { db, gameId } = await readyToClose();
    await expect(
      closeDay(db, gameId, autoClient(), {
        beforeFinalize: () => {
          throw new Error('injected crash before summary persistence');
        },
      }),
    ).rejects.toThrow('injected crash before summary persistence');
    expect(findPendingSummary(db, gameId)).toBeDefined();
    expect(listDailyLedgers(db, gameId)).toHaveLength(1);
    expect(summaryCount(db, gameId)).toBe(0);

    await closeDay(db, gameId, autoClient());
    await closeDay(db, gameId, autoClient());
    expect(listDailyLedgers(db, gameId)).toHaveLength(1);
    expect(summaryCount(db, gameId)).toBe(1);
  });
});

describe('between-days management crash safety', () => {
  const plan = [
    { itemKey: 'swill', price: 5, restockQuantity: 4 },
    { itemKey: 'lager', price: 7, restockQuantity: 2 },
    { itemKey: 'imported_spirit', price: 12, restockQuantity: 1 },
  ];

  async function readyForManagement(dbPath: string) {
    const db = openDb(dbPath);
    runMigrations(db);
    const gameId = ensureGame(db);
    const client = autoClient();
    await runTicks(db, gameId, client, 8);
    await closeDay(db, gameId, client);
    return { db, gameId };
  }

  it.each(['beforeSnapshotPersistence', 'afterSnapshotPersistence'] as const)(
    'rolls back an entire plan replacement when failure is injected at %s',
    async (hook) => {
      const { db, gameId } = await readyForManagement(join(tmpDir, `plan-${hook}.db`));
      const before = loadGame(db, gameId);
      const journalBefore = listJournal(db, gameId);

      expect(() =>
        setManagementPlan(db, gameId, plan, {
          [hook]: () => {
            throw new Error(`injected ${hook}`);
          },
        }),
      ).toThrow(`injected ${hook}`);
      expect(loadGame(db, gameId)).toEqual(before);
      expect(listJournal(db, gameId)).toEqual(journalBefore);
    },
  );

  it.each(['beforeSnapshotPersistence', 'afterSnapshotPersistence'] as const)(
    'rolls back receipt and charge together when open failure is injected at %s',
    async (hook) => {
      const { db, gameId } = await readyForManagement(join(tmpDir, `open-${hook}.db`));
      setManagementPlan(db, gameId, plan);
      const before = loadGame(db, gameId);
      const journalBefore = listJournal(db, gameId);

      expect(() =>
        openDay(db, gameId, {
          [hook]: () => {
            throw new Error(`injected ${hook}`);
          },
        }),
      ).toThrow(`injected ${hook}`);
      expect(loadGame(db, gameId)).toEqual(before);
      expect(listJournal(db, gameId)).toEqual(journalBefore);
    },
  );

  it('survives refresh with the exact plan and receives it exactly once across connections', async () => {
    const dbPath = join(tmpDir, 'management-reopen.db');
    const ready = await readyForManagement(dbPath);
    let db = ready.db;
    const gameId = ready.gameId;
    expect(setManagementPlan(db, gameId, plan)).toEqual({ ok: true });
    const cashBefore = loadGame(db, gameId)!.tavern.cash;
    db.close();

    db = openDb(dbPath);
    runMigrations(db);
    expect(
      loadGame(db, gameId)?.menu.map((item) => [item.key, item.price, item.pendingRestock]),
    ).toEqual([
      ['swill', 5, 4],
      ['lager', 7, 2],
      ['imported_spirit', 12, 1],
    ]);
    expect(setManagementPlan(db, gameId, plan)).toEqual({ ok: true });
    expect(openDay(db, gameId)).toEqual({ ok: true });
    expect(openDay(db, gameId)).toEqual({ ok: false, reason: 'day is not closed' });
    expect(loadGame(db, gameId)?.tavern.cash).toBe(cashBefore - 20);
    expect(listJournal(db, gameId).filter((row) => row.type === 'restock_arrived')).toHaveLength(1);
  });
});

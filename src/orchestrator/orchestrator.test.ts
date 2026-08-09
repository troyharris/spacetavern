import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFixtureAiClient } from '../ai/index.js';
import type { AiClient } from '../ai/client.js';
import { getDailyLedger, listDailyLedgers } from '../store/dailyLedgerRepo.js';
import { listJournal, loadGame } from '../store/gameRepo.js';
import { openDb } from '../store/db.js';
import { runMigrations } from '../store/migrations/index.js';
import { advance, closeDay, ensureGame, openDay } from './orchestrator.js';
import { advanceAndSettle, letItPassAndSettle, runTicks } from './testHelpers.js';

let tmpDir: string;

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), 'space-tavern-test-'));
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

describe('ensureGame', () => {
  it('creates a game with a game_created journal row when none exists', () => {
    const db = openDb(join(tmpDir, 'a.db'));
    runMigrations(db);

    const gameId = ensureGame(db);
    const journal = listJournal(db, gameId);
    expect(journal).toHaveLength(1);
    expect(journal[0]?.type).toBe('game_created');
    expect(loadGame(db, gameId)).toEqual(
      expect.objectContaining({
        tavern: expect.objectContaining({ openingCash: 200, upkeep: 18 }),
        menu: [
          expect.objectContaining({ key: 'swill', price: 4, stock: 24 }),
          expect.objectContaining({ key: 'lager', price: 6, stock: 16 }),
          expect.objectContaining({ key: 'imported_spirit', price: 10, stock: 8 }),
        ],
      }),
    );
  });

  it('is idempotent: a second call returns the same active game, no new rows', () => {
    const db = openDb(join(tmpDir, 'a.db'));
    runMigrations(db);

    const first = ensureGame(db);
    const second = ensureGame(db);
    expect(second).toBe(first);
    expect(listJournal(db, first)).toHaveLength(1);
  });
});

describe('advance', () => {
  it('commits a new day/tick/journal in one transaction and includes at least one arrival on tick 1', () => {
    const db = openDb(join(tmpDir, 'a.db'));
    runMigrations(db);
    const gameId = ensureGame(db);

    const result = advance(db, gameId, autoClient());
    if (!result.ok) throw new Error(`expected ok, got ${result.reason}`);
    expect(result.state.tick).toBe(1);
    const arrivals = result.entries.filter((e) => e.payload.type === 'colonist_arrived');
    expect(arrivals.length).toBeGreaterThanOrEqual(1);

    const journal = listJournal(db, gameId);
    expect(journal).toHaveLength(1 + result.entries.length); // game_created + this tick's entries
    const reloaded = loadGame(db, gameId)!;
    expect(reloaded.menu).toEqual(result.state.menu);
    expect(reloaded.tavern.costOfGoodsToday).toBe(result.state.tavern.costOfGoodsToday);
  });

  it('refuses with evening_over once the last tick is reached', async () => {
    const db = openDb(join(tmpDir, 'a.db'));
    runMigrations(db);
    const gameId = ensureGame(db);
    const client = autoClient();
    await runTicks(db, gameId, client, 8);

    const result = advance(db, gameId, client);
    expect(result).toEqual({ ok: false, reason: 'evening_over' });
  });

  it('refuses with beat_pending while a beat is awaiting input', async () => {
    const db = openDb(join(tmpDir, 'a.db'));
    runMigrations(db);
    const gameId = ensureGame(db);
    const client = autoClient();

    let sawBeatPending = false;
    for (let i = 0; i < 8 && !sawBeatPending; i++) {
      const result = await advanceAndSettle(db, gameId, client);
      if (result.ok && result.beatPending) {
        sawBeatPending = true;
        const blocked = advance(db, gameId, client);
        expect(blocked).toEqual({ ok: false, reason: 'beat_pending' });
      }
    }
    expect(sawBeatPending).toBe(true);
  });
});

describe('advance — quit/reopen', () => {
  it('resumes an interrupted 8-tick evening identically to an uninterrupted run', async () => {
    // Uninterrupted reference run, entirely in memory. Any beat that fires is auto-passed.
    const referenceDb = openDb(':memory:');
    runMigrations(referenceDb);
    const referenceGameId = ensureGame(referenceDb);
    await runTicks(referenceDb, referenceGameId, autoClient(), 8);
    const referenceJournal = listJournal(referenceDb, referenceGameId);

    // Interrupted run: 3 ticks, close the connection, reopen fresh, 5 more ticks.
    const dbPath = join(tmpDir, 'game.db');
    let db = openDb(dbPath);
    runMigrations(db);
    const gameId = ensureGame(db);
    const client = autoClient();
    await runTicks(db, gameId, client, 3);
    db.close();

    db = openDb(dbPath);
    runMigrations(db);
    await runTicks(db, gameId, client, 5);

    const resumedJournal = listJournal(db, gameId);
    expect(resumedJournal).toEqual(referenceJournal);
  });
});

describe('closeDay / openDay', () => {
  it('refuses closeDay before the evening is over', async () => {
    const db = openDb(join(tmpDir, 'a.db'));
    runMigrations(db);
    const gameId = ensureGame(db);
    const result = await closeDay(db, gameId, autoClient());
    expect(result).toEqual({ ok: false, reason: 'evening not over yet' });
  });

  it('atomically closes one ledger and gives its facts to the daily summary', async () => {
    const db = openDb(join(tmpDir, 'a.db'));
    runMigrations(db);
    const gameId = ensureGame(db);
    let summaryPrompt = '';
    const client = createFixtureAiClient({
      narrate_beat: () => JSON.stringify({ narration: 'Something happens.', effects: [] }),
      resolve_player_action: () =>
        JSON.stringify({ narration: 'The moment passes.', stance: 'played', effects: [] }),
      daily_summary: (request) => {
        summaryPrompt = request.user;
        return JSON.stringify({ narration: 'A day at the Outpost Tavern.' });
      },
    });
    await runTicks(db, gameId, client, 8);

    const beforeClose = loadGame(db, gameId)!;

    const result = await closeDay(db, gameId, client);
    expect(result).toEqual({ ok: true });

    const journal = listJournal(db, gameId);
    const summary = journal.find((e) => e.type === 'day_summary');
    expect(summary).toBeDefined();
    expect((summary?.payload as { text: string }).text).toContain('Outpost Tavern');
    expect(journal.filter((e) => e.type === 'day_ledger_closed')).toHaveLength(1);

    const ledger = getDailyLedger(db, gameId, 1);
    expect(ledger).toEqual({
      gameId,
      day: 1,
      openingCash: 200,
      salesRevenue: beforeClose.tavern.revenueToday,
      drinksSold: beforeClose.tavern.drinksToday,
      costOfGoods: beforeClose.tavern.costOfGoodsToday,
      restockSpend: 0,
      upkeep: 18,
      otherIncome: 0,
      otherExpense: 0,
      closingCash: beforeClose.tavern.cash - 18,
      wageIndex: 1,
      supplyCostIndex: 1,
      paydayTotal: 0,
    });
    expect(summaryPrompt).toContain(
      `Day 1 ledger: opening cash 200; sales ${beforeClose.tavern.revenueToday}`,
    );

    expect(loadGame(db, gameId)?.tavern).toEqual(
      expect.objectContaining({
        openingCash: beforeClose.tavern.cash - 18,
        revenueToday: 0,
        drinksToday: 0,
        costOfGoodsToday: 0,
        restockSpendToday: 0,
        otherIncomeToday: 0,
        otherExpenseToday: 0,
      }),
    );

    expect(await closeDay(db, gameId, client)).toEqual({ ok: true });
    expect(listDailyLedgers(db, gameId)).toHaveLength(1);
    expect(listJournal(db, gameId).filter((e) => e.type === 'day_summary')).toHaveLength(1);
  });

  it('refuses to advance while the day is closed, and openDay reopens it', async () => {
    const db = openDb(join(tmpDir, 'a.db'));
    runMigrations(db);
    const gameId = ensureGame(db);
    const client = autoClient();
    await runTicks(db, gameId, client, 8);
    await closeDay(db, gameId, client);

    expect(advance(db, gameId, client)).toEqual({ ok: false, reason: 'evening_over' });

    const opened = openDay(db, gameId);
    expect(opened).toEqual({ ok: true });
    expect(journalHasType(db, gameId, 'day_opened')).toBe(true);

    const result = advance(db, gameId, client);
    expect(result.ok).toBe(true);
  });

  it('schedules a beat for the new day when closing', async () => {
    const db = openDb(join(tmpDir, 'a.db'));
    runMigrations(db);
    const gameId = ensureGame(db);
    const client = autoClient();
    await runTicks(db, gameId, client, 8);
    await closeDay(db, gameId, client);
    openDay(db, gameId);

    // A beat should fire again within day 2's ticks (same auto-pass loop proves scheduling works).
    let sawBeatOnDayTwo = false;
    for (let i = 0; i < 8; i++) {
      const result = await advanceAndSettle(db, gameId, client);
      if (result.ok && result.beatPending) sawBeatOnDayTwo = true;
      if (!result.ok && result.reason === 'beat_pending') {
        await letItPassAndSettle(db, gameId, client);
      }
    }
    expect(sawBeatOnDayTwo).toBe(true);
  });
});

function journalHasType(db: ReturnType<typeof openDb>, gameId: number, type: string): boolean {
  return listJournal(db, gameId).some((e) => e.type === type);
}

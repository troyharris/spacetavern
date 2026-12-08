import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFixtureAiClient } from '../ai/index.js';
import type { AiClient } from '../ai/client.js';
import { getDailyLedger, listDailyLedgers } from '../store/dailyLedgerRepo.js';
import { listJournal, loadGame, saveSnapshot } from '../store/gameRepo.js';
import { openDb } from '../store/db.js';
import { runMigrations } from '../store/migrations/index.js';
import { advance, closeDay, ensureGame, openDay, setManagementPlan } from './orchestrator.js';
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

function managementPlan() {
  return [
    { itemKey: 'swill', price: 5, restockQuantity: 4 },
    { itemKey: 'lager', price: 7, restockQuantity: 2 },
    { itemKey: 'imported_spirit', price: 12, restockQuantity: 1 },
  ];
}

describe('between-days management', () => {
  async function readyForManagement() {
    const db = openDb(join(tmpDir, 'management.db'));
    runMigrations(db);
    const gameId = ensureGame(db);
    const client = autoClient();
    await runTicks(db, gameId, client, 8);
    await closeDay(db, gameId, client);
    return { db, gameId };
  }

  it('persists a complete replacement plan and makes repeated identical writes no-ops', async () => {
    const { db, gameId } = await readyForManagement();
    const snapshot = loadGame(db, gameId)!;
    saveSnapshot(db, {
      ...snapshot,
      economy: { ...snapshot.economy, supplyCostIndex: 1.25 },
    });

    expect(setManagementPlan(db, gameId, managementPlan())).toEqual({ ok: true });
    expect(
      loadGame(db, gameId)?.menu.map(({ key, price, pendingRestock }) => ({
        key,
        price,
        pendingRestock,
      })),
    ).toEqual([
      { key: 'swill', price: 5, pendingRestock: 4 },
      { key: 'lager', price: 7, pendingRestock: 2 },
      { key: 'imported_spirit', price: 12, pendingRestock: 1 },
    ]);
    const afterFirst = listJournal(db, gameId);
    expect(afterFirst.filter((row) => row.type === 'menu_prices_set')).toHaveLength(1);
    expect(afterFirst.filter((row) => row.type === 'restock_order_set')).toHaveLength(1);
    expect(setManagementPlan(db, gameId, managementPlan())).toEqual({ ok: true });
    expect(listJournal(db, gameId)).toEqual(afterFirst);

    const cashBefore = loadGame(db, gameId)!.tavern.cash;
    expect(openDay(db, gameId)).toEqual({ ok: true });
    const opened = loadGame(db, gameId)!;
    expect(opened.tavern.cash).toBe(cashBefore - 28);
    expect(opened.tavern.restockSpendToday).toBe(28);
    expect(opened.menu.map(({ stock, pendingRestock }) => ({ stock, pendingRestock }))).toEqual([
      { stock: snapshot.menu[0]!.stock! + 4, pendingRestock: 0 },
      { stock: snapshot.menu[1]!.stock! + 2, pendingRestock: 0 },
      { stock: snapshot.menu[2]!.stock! + 1, pendingRestock: 0 },
    ]);
    expect(listJournal(db, gameId).filter((row) => row.type === 'restock_arrived')).toHaveLength(1);

    expect(openDay(db, gameId)).toEqual({ ok: false, reason: 'day is not closed' });
    expect(loadGame(db, gameId)?.tavern.cash).toBe(cashBefore - 28);
    expect(listJournal(db, gameId).filter((row) => row.type === 'restock_arrived')).toHaveLength(1);
  });

  it('reconciles a two-day history with a restock between the days', async () => {
    const { db, gameId } = await readyForManagement();
    expect(setManagementPlan(db, gameId, managementPlan())).toEqual({ ok: true });
    expect(openDay(db, gameId)).toEqual({ ok: true });
    const arrival = listJournal(db, gameId).find((row) => row.type === 'restock_arrived')!;
    const client = autoClient();
    await runTicks(db, gameId, client, 8);
    await closeDay(db, gameId, client);

    const [day1, day2] = listDailyLedgers(db, gameId);
    expect(listDailyLedgers(db, gameId)).toHaveLength(2);
    expect(day1!.restockSpend).toBe(0);
    expect(day2!.openingCash).toBe(day1!.closingCash);
    expect(day2!.restockSpend).toBe((arrival.payload as { total: number }).total);
    expect(day2!.upkeep).toBe(18);
    for (const l of [day1!, day2!]) {
      expect(l.closingCash).toBe(
        l.openingCash + l.salesRevenue + l.otherIncome - l.restockSpend - l.upkeep - l.otherExpense,
      );
    }
    expect(loadGame(db, gameId)!.tavern.cash).toBe(day2!.closingCash);
  });

  it('rejects invalid keys, the wrong phase, pending summary work, and finished games', async () => {
    const db = openDb(join(tmpDir, 'management-rejections.db'));
    runMigrations(db);
    const gameId = ensureGame(db);
    expect(setManagementPlan(db, gameId, managementPlan())).toEqual({
      ok: false,
      reason: 'day is not closed',
    });

    const client = autoClient();
    await runTicks(db, gameId, client, 8);
    await expect(
      closeDay(db, gameId, client, {
        afterPreparedCommit: () => {
          throw new Error('leave summary pending');
        },
      }),
    ).rejects.toThrow('leave summary pending');
    expect(setManagementPlan(db, gameId, managementPlan())).toEqual({
      ok: false,
      reason: 'daily summary is still awaiting AI',
    });
    expect(openDay(db, gameId)).toEqual({
      ok: false,
      reason: 'daily summary is still awaiting AI',
    });

    await closeDay(db, gameId, client);
    expect(
      setManagementPlan(db, gameId, [
        ...managementPlan().slice(0, 2),
        { itemKey: 'water', price: 1, restockQuantity: 0 },
      ]),
    ).toEqual({ ok: false, reason: 'invalid management plan' });

    db.prepare("UPDATE games SET status = 'finished' WHERE id = ?").run(gameId);
    expect(setManagementPlan(db, gameId, managementPlan())).toEqual({
      ok: false,
      reason: 'game is finished',
    });
    expect(openDay(db, gameId)).toEqual({ ok: false, reason: 'game is finished' });
  });
});

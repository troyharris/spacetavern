import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AiClient } from '../ai/client.js';
import { createFixtureAiClient } from '../ai/index.js';
import { MENU_ITEMS } from '../content/tuning.js';
import { listDailyLedgers } from '../store/dailyLedgerRepo.js';
import { openDb } from '../store/db.js';
import { listJournal, loadGame } from '../store/gameRepo.js';
import { runMigrations } from '../store/migrations/index.js';
import { getInFlightSummaryWork } from './inFlight.js';
import { advance, closeDay, ensureGame, openDay, setManagementPlan } from './orchestrator.js';
import { runTicks } from './testHelpers.js';

// Step 12 integration gate (docs/PHASE_2_IMPLEMENTATION_PLAN.md): a deliberate slumlord run —
// 2.5x prices, no restocking, never corrected — played through the real orchestrator with no
// forced cash goes bankrupt in fiction after every warning, and the finished game stays readable
// and unplayable across a restart.

let tmpDir: string;
beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), 'space-tavern-slumlord-test-'));
});
afterEach(() => {
  rmSync(tmpDir, { recursive: true, force: true });
});

function client(): AiClient {
  return createFixtureAiClient({
    narrate_beat: () => JSON.stringify({ narration: 'Something happens.', effects: [] }),
    resolve_player_action: () =>
      JSON.stringify({ narration: 'The moment passes.', stance: 'played', effects: [] }),
    daily_summary: () => JSON.stringify({ narration: 'A day at the Outpost Tavern.' }),
  });
}

describe('Step 12 demo: slumlord run to bankruptcy', () => {
  it('warns first, ends in fiction between Days 8 and 24, and stays browsable after restart', async () => {
    const dbPath = join(tmpDir, 'slumlord.db');
    const ai = client();
    let db = openDb(dbPath);
    runMigrations(db);
    const gameId = ensureGame(db);

    let day = 1;
    for (; day <= 40; day++) {
      if (loadGame(db, gameId)!.status === 'finished') break;
      if (day > 1) {
        const plan = MENU_ITEMS.map((m) => ({
          itemKey: m.key,
          price: Math.min(99, Math.round(m.referencePrice * 2.5)),
          restockQuantity: 0,
        }));
        expect(setManagementPlan(db, gameId, plan)).toEqual({ ok: true });
        expect(openDay(db, gameId).ok).toBe(true);
      }
      await runTicks(db, gameId, ai, 8);
      expect((await closeDay(db, gameId, ai)).ok).toBe(true);
      const work = getInFlightSummaryWork(db, gameId);
      if (work) await work;
      if (day === 10) {
        db.close(); // mid-run restart
        db = openDb(dbPath);
        runMigrations(db);
      }
    }

    const finished = loadGame(db, gameId)!;
    expect(finished.status).toBe('finished');
    expect(finished.finishedReason).toBe('bankruptcy');
    expect(finished.finishedDay).toBeGreaterThanOrEqual(8);
    expect(finished.finishedDay).toBeLessThanOrEqual(24);
    expect(finished.phase).toBe('closed');

    const journal = listJournal(db, gameId);
    const types = journal.map((r) => r.type);
    const started = types.indexOf('insolvency_started');
    const bankrupt = types.indexOf('bankruptcy_declared');
    expect(started).toBeGreaterThanOrEqual(0);
    expect(bankrupt).toBeGreaterThan(started);
    expect(types.filter((t) => t === 'insolvency_warning')).toHaveLength(2);
    expect(types.filter((t) => t === 'bankruptcy_declared')).toHaveLength(1);
    expect(listDailyLedgers(db, gameId)).toHaveLength(finished.finishedDay!);
    expect(types.filter((t) => t === 'day_summary')).toHaveLength(finished.finishedDay!);

    // Restart: the finished game is readable and unchanged, and every mutation is refused.
    db.close();
    db = openDb(dbPath);
    runMigrations(db);
    const reopened = loadGame(db, gameId)!;
    expect(reopened.status).toBe('finished');
    expect(listJournal(db, gameId)).toEqual(journal);
    expect(advance(db, gameId, ai).ok).toBe(false);
    expect(openDay(db, gameId).ok).toBe(false);
    expect(setManagementPlan(db, gameId, [])).toMatchObject({ ok: false });
    expect(listJournal(db, gameId)).toEqual(journal);
    db.close();
  }, 120_000);
});

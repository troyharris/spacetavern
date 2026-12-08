import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AiClient } from '../ai/client.js';
import { createFixtureAiClient } from '../ai/index.js';
import { applyEconomyShove } from '../sim/economy.js';
import { listDailyLedgers } from '../store/dailyLedgerRepo.js';
import { openDb } from '../store/db.js';
import { listJournal, loadGame, saveSnapshot } from '../store/gameRepo.js';
import { runMigrations } from '../store/migrations/index.js';
import { getInFlightSummaryWork } from './inFlight.js';
import { closeDay, ensureGame, openDay } from './orchestrator.js';
import { mergeStateIntoSnapshot, snapshotToSimState } from './stateMapping.js';
import { runTicks } from './testHelpers.js';

// Step 7 demo gate (docs/PHASE_2_IMPLEMENTATION_PLAN.md): a deterministic 15-day script with
// wages on Days 7 and 14, an adverse shove on Day 9, linear recovery, and a mid-shove restart.

let tmpDir: string;
beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), 'space-tavern-payday-test-'));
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

function applyShove(db: ReturnType<typeof openDb>, gameId: number): void {
  const snapshot = loadGame(db, gameId)!;
  const result = applyEconomyShove(snapshotToSimState(snapshot), {
    id: 'harness-1',
    index: 'supply_cost',
    amount: 0.3,
    startDay: snapshot.day,
    decayDays: 10,
  });
  if (!result.ok) throw new Error(result.reason);
  saveSnapshot(db, mergeStateIntoSnapshot(snapshot, result.state, snapshot.rngPositions));
}

async function playDay(db: ReturnType<typeof openDb>, gameId: number, ai: AiClient) {
  await runTicks(db, gameId, ai, 8);
  const closed = await closeDay(db, gameId, ai);
  expect(closed.ok).toBe(true);
  const work = getInFlightSummaryWork(db, gameId);
  if (work) await work;
}

async function playScript(
  dbPath: string,
  restartAfterDay: number | null,
): Promise<{ journal: ReturnType<typeof listJournal>; indices: number[] }> {
  const ai = client();
  let db = openDb(dbPath);
  runMigrations(db);
  const gameId = ensureGame(db);
  const indices: number[] = [];
  for (let day = 1; day <= 15; day++) {
    if (day === 9) applyShove(db, gameId); // Day 9 is still closed (before opening).
    await playDay(db, gameId, ai);
    indices.push(loadGame(db, gameId)!.economy.supplyCostIndex);
    if (restartAfterDay === day) {
      db.close();
      db = openDb(dbPath);
      runMigrations(db);
    }
    if (day < 15) openDay(db, gameId);
  }
  const journal = listJournal(db, gameId);
  db.close();
  return { journal, indices };
}

describe('Step 7 demo: 15-day payday and shove script', () => {
  it('pays wages on Days 7 and 14 only, recovers linearly, and survives a mid-shove restart', async () => {
    const reference = await playScript(join(tmpDir, 'ref.db'), null);
    const restarted = await playScript(join(tmpDir, 'restart.db'), 11);

    expect(restarted.indices).toEqual(reference.indices);
    expect(restarted.journal).toEqual(reference.journal);

    const db = openDb(join(tmpDir, 'restart.db'));
    const ledgers = listDailyLedgers(db, 1);
    expect(ledgers.map((l) => l.paydayTotal > 0)).toEqual(
      ledgers.map((l) => l.day === 7 || l.day === 14),
    );
    const day9Ledger = ledgers.find((l) => l.day === 9)!;
    expect(day9Ledger.supplyCostIndex).toBe(1.3); // adverse shove bites immediately on Day 9
    expect(ledgers.find((l) => l.day === 10)!.supplyCostIndex).toBe(1.27);
    expect(ledgers.find((l) => l.day === 14)!.supplyCostIndex).toBe(1.15);
    expect(restarted.indices.slice(8)).toEqual([1.27, 1.24, 1.21, 1.18, 1.15, 1.12, 1.09]);
    db.close();
  }, 60_000);
});

import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AiClient } from '../ai/client.js';
import { createFixtureAiClient } from '../ai/index.js';
import { TICKS_PER_EVENING } from '../content/tuning.js';
import { listDailyLedgers } from '../store/dailyLedgerRepo.js';
import { openDb } from '../store/db.js';
import { listJournal, loadGame, saveSnapshot } from '../store/gameRepo.js';
import { CURRENT_SCHEMA_VERSION, runMigrations } from '../store/migrations/index.js';
import { findPendingSummary } from '../store/pendingSummaryRepo.js';
import { getInFlightSummaryWork } from './inFlight.js';
import {
  advance,
  closeDay,
  openDay,
  runStartupIntegrityCheck,
  setManagementPlan,
} from './orchestrator.js';
import { runTicks } from './testHelpers.js';

// Step 10 (extended at Phase 3 Step 11 with the schema-10 Phase 2 fixture): every prior-phase fixture database must migrate to the current schema without losing
// history, RNG positions, or pending AI work, and then play, close, manage, reopen, and finish.

let tmpDir: string;
beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), 'space-tavern-compat-'));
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

const PLAN = [
  { itemKey: 'swill', price: 5, restockQuantity: 2 },
  { itemKey: 'lager', price: 7, restockQuantity: 1 },
  { itemKey: 'imported_spirit', price: 12, restockQuantity: 1 },
];

function copyFixture(name: string): string {
  const target = join(tmpDir, `${name}.db`);
  copyFileSync(fileURLToPath(new URL(`../store/fixtures/${name}.db`, import.meta.url)), target);
  return target;
}

function rawHistory(db: Database.Database, gameId: number) {
  return {
    rng: (
      db.prepare('SELECT rng_positions_json AS j FROM games WHERE id = ?').get(gameId) as {
        j: string;
      }
    ).j,
    journal: db
      .prepare(
        'SELECT id, day, tick, type, payload_json FROM journal WHERE game_id = ? ORDER BY id',
      )
      .all(gameId),
  };
}

function rawRows(db: Database.Database, table: string, gameId: number): unknown[] {
  const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table);
  if (!exists) return [];
  return db.prepare(`SELECT * FROM ${table} WHERE game_id = ? ORDER BY 1, 2`).all(gameId);
}

// Migration 014 adds these beat columns; everything else on a beat row must survive untouched.
const PHASE_4_BEAT_COLUMNS = ['mode', 'class', 'followup_id'];

function withoutPhase4BeatColumns(rows: unknown[]): unknown[] {
  return rows.map((row) => {
    const copy = { ...(row as Record<string, unknown>) };
    for (const column of PHASE_4_BEAT_COLUMNS) delete copy[column];
    return copy;
  });
}

/** Schema 14 defaults for a pre-Phase-4 game (docs/10): nothing Phase 4 has been written yet. */
function expectDramaDefaults(db: Database.Database, gameId: number): void {
  for (const beat of rawRows(db, 'beats', gameId) as Record<string, unknown>[]) {
    expect([beat['mode'], beat['class'], beat['followup_id']]).toEqual(['decision', null, null]);
  }
  for (const followup of rawRows(db, 'followups', gameId) as Record<string, unknown>[]) {
    expect(followup['expires_day']).not.toBeNull();
    expect([
      followup['created_day'],
      followup['source_beat_id'],
      followup['consumed_beat_id'],
    ]).toEqual([0, null, null]);
  }
  const snap = loadGame(db, gameId)!;
  expect(snap.relationships.every((r) => r.kindSinceDay === 0)).toBe(true);
  expect(snap.tavern.beatBudgetToday).toBe(3);
  expect(snap.economy.colonyEventHistory).toEqual([]);
}

async function settleSummary(db: Database.Database, gameId: number): Promise<void> {
  const work = getInFlightSummaryWork(db, gameId);
  if (work) await work;
}

/** Finishes the current day (or resumes a pending summary), manages, then plays one more full day. */
async function playFullDay(db: Database.Database, gameId: number): Promise<void> {
  const ai = client();
  const snap = loadGame(db, gameId)!;
  if (snap.phase === 'evening') {
    await runTicks(db, gameId, ai, TICKS_PER_EVENING - snap.tick);
    expect((await closeDay(db, gameId, ai)).ok).toBe(true);
  } else {
    runStartupIntegrityCheck(db, gameId, ai);
  }
  await settleSummary(db, gameId);
  expect(setManagementPlan(db, gameId, PLAN)).toEqual({ ok: true });
  expect(openDay(db, gameId)).toEqual({ ok: true });
  await runTicks(db, gameId, ai, TICKS_PER_EVENING);
  expect((await closeDay(db, gameId, ai)).ok).toBe(true);
  await settleSummary(db, gameId);
}

describe('Phase 0 fixture (schema 1) → current', () => {
  it('migrates, preserves history/RNG, plays and closes a day, reopens, and can be finished', async () => {
    const path = copyFixture('phase0');
    let db = openDb(path);
    const rawBefore = rawHistory(db, 7);
    runMigrations(db);
    expect(rawHistory(db, 7)).toEqual(rawBefore);
    expect(loadGame(db, 7)!.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);

    await playFullDay(db, 7);
    const played = loadGame(db, 7)!;
    expect(listDailyLedgers(db, 7)).toHaveLength(2);
    expect(listJournal(db, 7).filter((r) => r.type === 'day_summary')).toHaveLength(2);

    const journal = listJournal(db, 7);
    db.close();
    db = openDb(path);
    runMigrations(db);
    expect(loadGame(db, 7)).toEqual(played);
    expect(listJournal(db, 7)).toEqual(journal);
    // The two seeded Phase 0 rows are still the first rows, unchanged and in order.
    expect(
      listJournal(db, 7)
        .slice(0, 2)
        .map((r) => r.id),
    ).toEqual([11, 12]);

    // Forced bankruptcy finishes it exactly once, without touching history.
    const ai = client();
    for (let i = 0; i < 6 && loadGame(db, 7)!.status !== 'finished'; i++) {
      if (loadGame(db, 7)!.phase === 'closed') expect(openDay(db, 7)).toEqual({ ok: true });
      const e = loadGame(db, 7)!;
      saveSnapshot(db, { ...e, tick: TICKS_PER_EVENING, tavern: { ...e.tavern, cash: -500 } });
      expect((await closeDay(db, 7, ai)).ok).toBe(true);
      await settleSummary(db, 7);
    }
    expect(loadGame(db, 7)!.status).toBe('finished');
    expect(listJournal(db, 7).filter((r) => r.type === 'bankruptcy_declared')).toHaveLength(1);
    expect(listJournal(db, 7).slice(0, journal.length)).toEqual(journal);
    db.close();
  });
});

describe('Phase 1 fixture (schema 6: mid-evening game + closed/pending-summary game)', () => {
  it('migrates preserving rows, RNG positions, beats, and the pending summary', () => {
    const db = openDb(copyFixture('phase1'));
    const snapshotOf = (id: number) => ({
      history: rawHistory(db, id),
      beats: withoutPhase4BeatColumns(rawRows(db, 'beats', id)),
      pending: rawRows(db, 'pending_day_summaries', id),
      aiLog: rawRows(db, 'ai_log', id),
    });
    const before = [snapshotOf(1), snapshotOf(2)];
    expect((db.prepare('SELECT MAX(version) AS v FROM migrations').get() as { v: number }).v).toBe(
      6,
    );
    expect(before[1]!.pending).toHaveLength(1);
    expect(before[0]!.beats.length).toBeGreaterThan(0);

    runMigrations(db);
    expect([snapshotOf(1), snapshotOf(2)]).toEqual(before);
    for (const id of [1, 2]) {
      const snap = loadGame(db, id)!;
      expect(snap.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
      expect(snap.status).toBe('active');
      expect(snap.finishedReason).toBeNull();
      expect(snap.menu.map((m) => m.key)).toEqual(['swill', 'lager', 'imported_spirit']);
      // Schema 11 defaults: nothing Phase 3 has been written yet.
      expect(snap.colonists.every((c) => c.status === 'active')).toBe(true);
      expect(snap.colonists.every((c) => c.presentTicksToday.length === 0)).toBe(true);
      expect(snap.relationships.every((r) => r.kind === 'neutral')).toBe(true);
      expect(snap.tavern.unpromptedActionsToday).toBe(0);
      expect(db.prepare('SELECT COUNT(*) AS n FROM diaries WHERE game_id = ?').get(id)).toEqual({
        n: 0,
      });
      expectDramaDefaults(db, id);
    }
    expect(loadGame(db, 1)!.phase).toBe('evening');
    expect(loadGame(db, 1)!.tick).toBe(5);
    expect(loadGame(db, 2)!.phase).toBe('closed');
    db.close();
  });

  it('plays the mid-evening game through close, management, open, reopen, and a second day', async () => {
    const path = copyFixture('phase1');
    let db = openDb(path);
    runMigrations(db);
    const historyBefore = listJournal(db, 1);
    await playFullDay(db, 1);
    expect(listDailyLedgers(db, 1)).toHaveLength(2);
    const played = loadGame(db, 1)!;
    const journal = listJournal(db, 1);
    expect(journal.slice(0, historyBefore.length)).toEqual(historyBefore);
    expect(journal.filter((r) => r.type === 'day_summary')).toHaveLength(2);
    expect(journal.filter((r) => r.type === 'restock_arrived')).toHaveLength(1);

    db.close();
    db = openDb(path);
    runMigrations(db);
    expect(loadGame(db, 1)).toEqual(played);
    expect(listJournal(db, 1)).toEqual(journal);
    db.close();
  });

  it('resumes the pending summary exactly once, then manages and plays on', async () => {
    const path = copyFixture('phase1');
    let db = openDb(path);
    runMigrations(db);
    expect(findPendingSummary(db, 2)?.day).toBe(1);
    expect(listDailyLedgers(db, 2)).toEqual([]); // closed before ledgers existed
    const historyBefore = listJournal(db, 2);

    await playFullDay(db, 2); // startup recovery → manage → open → play → close
    expect(findPendingSummary(db, 2)).toBeUndefined();
    const journal = listJournal(db, 2);
    expect(journal.slice(0, historyBefore.length)).toEqual(historyBefore);
    expect(journal.filter((r) => r.type === 'day_summary').map((r) => r.day)).toEqual([1, 2]);

    db.close();
    db = openDb(path);
    runMigrations(db);
    runStartupIntegrityCheck(db, 2, client());
    expect(listJournal(db, 2)).toEqual(journal);
    db.close();
  });
});

describe('Phase 2 fixture (schema 10: mid-evening, pending-summary, and finished games)', () => {
  it('migrates to the current schema preserving rows, RNG positions, beats, ledgers, and the pending summary', () => {
    const db = openDb(copyFixture('phase2'));
    const snapshotOf = (id: number) => ({
      history: rawHistory(db, id),
      beats: withoutPhase4BeatColumns(rawRows(db, 'beats', id)),
      pending: rawRows(db, 'pending_day_summaries', id),
      ledgers: rawRows(db, 'daily_ledgers', id),
      menu: rawRows(db, 'menu_items', id),
      aiLog: rawRows(db, 'ai_log', id),
    });
    const before = [snapshotOf(1), snapshotOf(2), snapshotOf(3)];
    expect((db.prepare('SELECT MAX(version) AS v FROM migrations').get() as { v: number }).v).toBe(
      10,
    );
    expect(before[1]!.pending.some((p) => (p as { status: string }).status === 'pending')).toBe(
      true,
    );

    runMigrations(db);
    expect([snapshotOf(1), snapshotOf(2), snapshotOf(3)]).toEqual(before);
    for (const id of [1, 2, 3]) {
      const snap = loadGame(db, id)!;
      expect(snap.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
      expect(snap.colonists).toHaveLength(5); // legacy starter casts keep working
      // Schema 11 defaults: nothing Phase 3 has been written yet.
      expect(snap.colonists.every((c) => c.status === 'active')).toBe(true);
      expect(snap.colonists.every((c) => c.presentTicksToday.length === 0)).toBe(true);
      expect(
        snap.relationships.every((r) => ['neutral', 'friends', 'rivals'].includes(r.kind)),
      ).toBe(true);
      expect(snap.tavern.unpromptedActionsToday).toBe(0);
      expectDramaDefaults(db, id);
      expect(db.prepare('SELECT COUNT(*) AS n FROM diaries WHERE game_id = ?').get(id)).toEqual({
        n: 0,
      });
      expect(
        db.prepare('SELECT COUNT(*) AS n FROM cast_generation_batches WHERE game_id = ?').get(id),
      ).toEqual({ n: 0 });
      expect(
        db
          .prepare('SELECT COUNT(*) AS n FROM pending_diary_compressions WHERE game_id = ?')
          .get(id),
      ).toEqual({ n: 0 });
    }
    expect([loadGame(db, 1)!.phase, loadGame(db, 1)!.tick]).toEqual(['evening', 5]);
    expect(loadGame(db, 2)!.phase).toBe('closed');
    expect(loadGame(db, 3)!.status).toBe('finished');
    db.close();
  });

  it('plays the mid-evening game through close, management, open, reopen, and another day', async () => {
    const path = copyFixture('phase2');
    let db = openDb(path);
    runMigrations(db);
    const historyBefore = listJournal(db, 1);
    const ledgersBefore = listDailyLedgers(db, 1).length;
    await playFullDay(db, 1);
    expect(listDailyLedgers(db, 1)).toHaveLength(ledgersBefore + 2);
    const played = loadGame(db, 1)!;
    const journal = listJournal(db, 1);
    expect(journal.slice(0, historyBefore.length)).toEqual(historyBefore);
    // The off-screen step runs for legacy casts too, once per close, and the new journal types
    // are readable alongside Phase 2 history.
    expect(journal.filter((r) => r.type === 'offscreen_day_simulated')).toHaveLength(2);

    db.close();
    db = openDb(path);
    runMigrations(db);
    expect(loadGame(db, 1)).toEqual(played);
    expect(listJournal(db, 1)).toEqual(journal);
    db.close();
  });

  it('resumes the pending summary exactly once, then manages and plays on', async () => {
    const path = copyFixture('phase2');
    let db = openDb(path);
    runMigrations(db);
    expect(findPendingSummary(db, 2)?.day).toBe(2);
    const historyBefore = listJournal(db, 2);
    const ledgersBefore = listDailyLedgers(db, 2).length;

    await playFullDay(db, 2); // startup recovery → manage → open → play → close
    expect(findPendingSummary(db, 2)).toBeUndefined();
    const journal = listJournal(db, 2);
    expect(journal.slice(0, historyBefore.length)).toEqual(historyBefore);
    expect(journal.filter((r) => r.type === 'day_summary').map((r) => r.day)).toEqual([1, 2, 3]);
    expect(listDailyLedgers(db, 2)).toHaveLength(ledgersBefore + 1);

    db.close();
    db = openDb(path);
    runMigrations(db);
    runStartupIntegrityCheck(db, 2, client());
    expect(listJournal(db, 2)).toEqual(journal);
    db.close();
  });

  it('keeps the finished game readable and unplayable across the upgrade and a reopen', () => {
    const path = copyFixture('phase2');
    let db = openDb(path);
    runMigrations(db);
    const finished = loadGame(db, 3)!;
    const journal = listJournal(db, 3);
    expect(finished.status).toBe('finished');
    expect(finished.finishedReason).toBe('bankruptcy');
    expect(journal.filter((r) => r.type === 'bankruptcy_declared')).toHaveLength(1);
    const ai = client();
    expect(advance(db, 3, ai).ok).toBe(false);
    expect(openDay(db, 3).ok).toBe(false);
    expect(setManagementPlan(db, 3, PLAN)).toMatchObject({ ok: false });

    db.close();
    db = openDb(path);
    runMigrations(db);
    expect(loadGame(db, 3)).toEqual(finished);
    expect(listJournal(db, 3)).toEqual(journal);
    db.close();
  });
});

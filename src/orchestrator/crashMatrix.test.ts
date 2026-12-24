import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AiClient } from '../ai/client.js';
import { createFixtureAiClient } from '../ai/index.js';
import { TICKS_PER_EVENING } from '../content/tuning.js';
import { applyEconomyShove } from '../sim/economy.js';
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
import { mergeStateIntoSnapshot, snapshotToSimState } from './stateMapping.js';
import { letItPassAndSettle, settleBeatWork } from './testHelpers.js';

// Step 10 crash matrix (docs/PHASE_2_IMPLEMENTATION_PLAN.md, docs/13): a state-driven script plays
// whole economic days. For every transaction seam we inject one failure, "kill" the process by
// reopening the file DB, resume the same script, and require the final world to be byte-for-byte
// the world an uninterrupted run produces — with every once-only effect counted exactly once.

type Db = ReturnType<typeof openDb>;
type Kind = 'advance' | 'close' | 'plan' | 'open';

interface Fault {
  kind: Kind;
  hook: string;
  /** `snap.day` when the faulted call is made. */
  day: number;
  /** advance only: the tick the call would produce. */
  tick?: number;
  /** Failures before the hook's own commit must leave nothing behind. */
  rollback: boolean;
}

interface Script {
  days: number;
  /** When set, each evening is skipped to its end with this much cash (deterministic bad run). */
  forceCash?: number;
  plan: boolean;
  shoveDay?: number;
}

interface DriveContext {
  fault?: Fault;
  fired: boolean;
  shoved: boolean;
  /** Digest captured immediately before the faulted call. */
  before?: Digest;
}

const PLAN = [
  { itemKey: 'swill', price: 5, restockQuantity: 4 },
  { itemKey: 'lager', price: 7, restockQuantity: 2 },
  { itemKey: 'imported_spirit', price: 12, restockQuantity: 1 },
];

let tmpDir: string;
beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), 'space-tavern-matrix-'));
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

function digest(db: Db, gameId: number) {
  return {
    snapshot: loadGame(db, gameId),
    journal: listJournal(db, gameId),
    ledgers: listDailyLedgers(db, gameId),
    pending: findPendingSummary(db, gameId) ?? null,
  };
}
type Digest = ReturnType<typeof digest>;

function hooksFor(ctx: DriveContext, db: Db, gameId: number, kind: Kind, day: number, tick = 0) {
  const f = ctx.fault;
  if (!f || ctx.fired || f.kind !== kind || f.day !== day) return {};
  if (kind === 'advance' && f.tick !== tick) return {};
  ctx.before = digest(db, gameId);
  return {
    [f.hook]: () => {
      ctx.fired = true;
      throw new Error(`injected ${f.hook}`);
    },
  };
}

function applyShove(db: Db, gameId: number): void {
  const snapshot = loadGame(db, gameId)!;
  const result = applyEconomyShove(snapshotToSimState(snapshot), {
    id: 'matrix-1',
    index: 'supply_cost',
    amount: 0.3,
    startDay: snapshot.day,
    decayDays: 10,
  });
  if (!result.ok) throw new Error(result.reason);
  saveSnapshot(db, mergeStateIntoSnapshot(snapshot, result.state, snapshot.rngPositions));
}

/** Plays `script` from whatever state the DB is in. Idempotent: re-running resumes where it stopped. */
async function drive(db: Db, gameId: number, script: Script, ctx: DriveContext): Promise<void> {
  const ai = client();
  for (let guard = 0; guard < 400; guard++) {
    const snap = loadGame(db, gameId)!;
    if (snap.phase === 'closed') {
      if (getSummaryWork(db, gameId, snap.day - 1)?.status !== 'complete') {
        const r = await closeDay(db, gameId, ai, hooksFor(ctx, db, gameId, 'close', snap.day - 1));
        if (!r.ok) throw new Error(`close: ${r.reason}`);
        const work = getInFlightSummaryWork(db, gameId);
        if (work) await work;
        continue;
      }
      if (snap.status === 'finished' || snap.day > script.days) return;
      if (script.shoveDay === snap.day && !ctx.shoved) {
        applyShove(db, gameId);
        ctx.shoved = true;
      }
      if (script.plan) {
        const p = setManagementPlan(db, gameId, PLAN, hooksFor(ctx, db, gameId, 'plan', snap.day));
        if (!p.ok) throw new Error(`plan: ${p.reason}`);
      }
      const o = openDay(db, gameId, hooksFor(ctx, db, gameId, 'open', snap.day));
      if (!o.ok) throw new Error(`open: ${o.reason}`);
      continue;
    }
    if (snap.tick < TICKS_PER_EVENING) {
      if (getPendingBeat(db, gameId)) {
        await settleBeatWork(db, gameId);
        await letItPassAndSettle(db, gameId, ai);
        continue;
      }
      if (script.forceCash !== undefined) {
        saveSnapshot(db, {
          ...snap,
          tick: TICKS_PER_EVENING,
          tavern: { ...snap.tavern, cash: script.forceCash },
        });
        continue;
      }
      const r = advance(
        db,
        gameId,
        ai,
        hooksFor(ctx, db, gameId, 'advance', snap.day, snap.tick + 1),
      );
      if (r.ok && r.beatPending) await settleBeatWork(db, gameId);
      else if (!r.ok && r.reason !== 'beat_pending') throw new Error(`advance: ${r.reason}`);
      continue;
    }
    const r = await closeDay(db, gameId, ai, hooksFor(ctx, db, gameId, 'close', snap.day));
    if (!r.ok) throw new Error(`close: ${r.reason}`);
    const work = getInFlightSummaryWork(db, gameId);
    if (work) await work;
  }
  throw new Error('drive: did not converge');
}

async function reference(script: Script, name: string) {
  const db = openDb(join(tmpDir, `${name}-ref.db`));
  runMigrations(db);
  const gameId = ensureGame(db);
  await drive(db, gameId, script, { fired: false, shoved: false });
  const result = digest(db, gameId);
  db.close();
  return result;
}

async function runWithFault(script: Script, fault: Fault, name: string) {
  const path = join(tmpDir, `${name}.db`);
  let db = openDb(path);
  runMigrations(db);
  const gameId = ensureGame(db);
  const ctx: DriveContext = { fault, fired: false, shoved: false };
  await expect(drive(db, gameId, script, ctx)).rejects.toThrow(`injected ${fault.hook}`);
  expect(ctx.fired).toBe(true);
  if (fault.rollback) expect(digest(db, gameId)).toEqual(ctx.before);
  // Append-only: whatever the failure, previously committed journal rows are untouched.
  const prefix = ctx.before!.journal;
  expect(listJournal(db, gameId).slice(0, prefix.length)).toEqual(prefix);

  db.close(); // the process dies; reopen as the next launch would
  db = openDb(path);
  runMigrations(db);
  runStartupIntegrityCheck(db, gameId, client());
  const work = getInFlightSummaryWork(db, gameId);
  if (work) await work;
  await drive(db, gameId, script, { fired: true, shoved: ctx.shoved });
  const result = digest(db, gameId);
  db.close();
  return result;
}

function count(journal: Digest['journal'], type: string, day?: number): number {
  return journal.filter(
    (r) => r.type === type && (day === undefined || (r.payload as { day?: number }).day === day),
  ).length;
}

/** Once-only invariants (docs/10, docs/11): nothing happened twice or was torn. */
function expectOnceOnly(d: Digest, closedDays: number) {
  const ids = d.journal.map((r) => r.id);
  expect(ids).toEqual([...ids].sort((a, b) => a - b));
  expect(new Set(ids).size).toBe(ids.length);
  expect(d.ledgers).toHaveLength(closedDays);
  expect(count(d.journal, 'day_ledger_closed')).toBe(closedDays);
  expect(count(d.journal, 'day_summary')).toBe(closedDays);
  expect(count(d.journal, 'upkeep_paid')).toBeLessThanOrEqual(closedDays);
  expect(count(d.journal, 'bankruptcy_declared')).toBeLessThanOrEqual(1);
  expect(d.pending).toBeNull();
  for (let day = 1; day <= closedDays + 1; day++) {
    expect(count(d.journal, 'restock_arrived', day)).toBeLessThanOrEqual(1);
    expect(count(d.journal, 'wages_paid', day)).toBeLessThanOrEqual(1);
    expect(count(d.journal, 'upkeep_paid', day)).toBeLessThanOrEqual(1);
  }
}

const CLOSE_HOOKS = [
  ['beforeLedgerPersistence', true],
  ['afterLedgerPersistence', true],
  ['afterPreparedCommit', false],
  ['beforeFinalize', false],
] as const;

describe('crash matrix: a healthy seven-day run (plans, restocks, payday, shove decay)', () => {
  const script: Script = { days: 7, plan: true, shoveDay: 3 };

  it('the reference run exercises the seams the matrix targets', async () => {
    const ref = await reference(script, 'healthy');
    expect(ref.snapshot?.day).toBe(8);
    expectOnceOnly(ref, 7);
    expect(count(ref.journal, 'wages_paid', 7)).toBe(1); // payday
    expect(count(ref.journal, 'restock_arrived')).toBe(6);
    expect(count(ref.journal, 'economy_indices_updated')).toBeGreaterThan(0);
    expect(count(ref.journal, 'drink_ordered')).toBeGreaterThan(0);
    // Off-screen step (Phase 3 contract 3): one bookkeeping entry per close, stream persisted.
    expect(count(ref.journal, 'offscreen_day_simulated')).toBe(7);
    expect(ref.snapshot?.rngPositions['offscreen']).toBeGreaterThanOrEqual(7 * 5);
  });

  const faults: Fault[] = [
    ...[1, 7].flatMap((day) =>
      CLOSE_HOOKS.map(([hook, rollback]) => ({ kind: 'close' as const, hook, day, rollback })),
    ),
    ...(['beforeSnapshotPersistence', 'afterSnapshotPersistence'] as const).flatMap((hook) => [
      { kind: 'plan' as const, hook, day: 2, rollback: true },
      { kind: 'open' as const, hook, day: 2, rollback: true },
    ]),
  ];

  it.each(faults.map((f) => [`${f.kind}:${f.hook}@day${f.day}`, f] as const))(
    'resumes identically after %s',
    async (name, fault) => {
      const expected = await reference(script, name.replace(/\W/g, '_'));
      const actual = await runWithFault(script, fault, name.replace(/\W/g, '_'));
      expect(actual).toEqual(expected);
      expectOnceOnly(actual, 7);
    },
  );

  it.each([
    ['afterTickPersistence', true],
    ['afterCommitBeforeAi', false],
  ] as const)('resumes identically after a mid-tick sale fails at %s', async (hook, rollback) => {
    const ref = await reference(script, `sale-${hook}-ref`);
    const sale = ref.journal.find((r) => r.type === 'drink_ordered' && r.day === 3);
    expect(sale).toBeDefined(); // the faulted tick contains a real sale
    const fault: Fault = { kind: 'advance', hook, day: 3, tick: sale!.tick, rollback };
    const actual = await runWithFault(script, fault, `sale-${hook}`);
    expect(actual).toEqual(ref);
    expectOnceOnly(actual, 7);
  });
});

describe('crash matrix: a bad run through insolvency to bankruptcy', () => {
  const script: Script = { days: 6, plan: false, forceCash: -100 };

  it('the reference run ends exactly once on day 4', async () => {
    const ref = await reference(script, 'bad');
    expect(ref.snapshot?.status).toBe('finished');
    expect(ref.snapshot?.finishedDay).toBe(4);
    expectOnceOnly(ref, 4);
    expect(count(ref.journal, 'bankruptcy_declared')).toBe(1);
    expect(count(ref.journal, 'insolvency_started')).toBe(1);
  });

  const faults: Fault[] = [1, 4].flatMap((day) =>
    CLOSE_HOOKS.map(([hook, rollback]) => ({ kind: 'close' as const, hook, day, rollback })),
  );

  it.each(faults.map((f) => [`${f.kind}:${f.hook}@day${f.day}`, f] as const))(
    'resumes identically after %s',
    async (name, fault) => {
      const key = `bad-${name.replace(/\W/g, '_')}`;
      const expected = await reference(script, key);
      const actual = await runWithFault(script, fault, key);
      expect(actual).toEqual(expected);
      expectOnceOnly(actual, 4);
      expect(actual.snapshot?.status).toBe('finished');
    },
  );
});

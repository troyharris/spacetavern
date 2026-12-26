import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AiClient } from '../ai/client.js';
import { createFixtureAiClient } from '../ai/index.js';
import { TICKS_PER_EVENING } from '../content/tuning.js';
import { applyEconomyShove } from '../sim/economy.js';
import { listCastBatches } from '../store/castGenerationRepo.js';
import { listCompressions } from '../store/compressionRepo.js';
import { listDailyLedgers } from '../store/dailyLedgerRepo.js';
import { openDb } from '../store/db.js';
import { getDiaries, saveDiary } from '../store/diaryRepo.js';
import { getGameStatus, listJournal, loadGame, saveSnapshot } from '../store/gameRepo.js';
import { runMigrations } from '../store/migrations/index.js';
import { findPendingSummary, getSummaryWork } from '../store/pendingSummaryRepo.js';
import {
  createGeneratingGame,
  startCastGeneration,
  type CastGenerationHooks,
} from './castGeneration.js';
import { createColonyAi } from './colonyHarness.js';
import {
  getInFlightCastWork,
  getInFlightCompressionWork,
  getInFlightSummaryWork,
  forgetInFlightBeatWorkForTests,
} from './inFlight.js';
import {
  actUnprompted,
  advance,
  resolveBeat,
  withdrawUnprompted,
  type CloseDayHooks,
  closeDay,
  ensureGame,
  getPendingBeat,
  openDay,
  runStartupIntegrityCheck,
  setManagementPlan,
} from './orchestrator.js';
import { mergeStateIntoSnapshot, snapshotToSimState } from './stateMapping.js';
import { runBeatResolution } from './beats.js';
import { actUnpromptedAndSettle, letItPassAndSettle, settleBeatWork } from './testHelpers.js';
import { UNPROMPTED_ACTIONS_PER_EVENING } from '../sim/tuning.js';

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
    // The scheduler can fire at the last tick, so a pending beat is answered at any tick; an
    // open window does not block and closes on the next advance.
    const pendingBeat = getPendingBeat(db, gameId);
    if (pendingBeat && pendingBeat.status !== 'window_open') {
      await settleBeatWork(db, gameId);
      await letItPassAndSettle(db, gameId, ai);
      continue;
    }
    if (snap.tick < TICKS_PER_EVENING) {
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

// ---------------------------------------------------------------------------------------------
// Phase 3 additions (docs/PHASE_3_IMPLEMENTATION_PLAN.md Step 11, docs/13): the cast-generation
// batch/finalize seams, the summary-with-diaries commit, compression apply, and the unprompted
// create/resolve/withdraw seams. Same discipline as above: inject one failure, "kill" the process
// by reopening the file DB, resume, and require the world an uninterrupted run produces — with
// every once-only artifact (batches, diary entries, compressions, fatigue lines) counted once.
// ---------------------------------------------------------------------------------------------

const P3_SEED = 7;
const P3_DAYS = 3;
const P3_OVERFLOW_WORDS = 760; // one nightly line (~45 words) tips a diary over DIARY_MAX_WORDS

function p3Client(): AiClient {
  return createColonyAi().ai;
}

function p3Open(path: string): Db {
  const db = openDb(path);
  runMigrations(db);
  return db;
}

function p3Digest(db: Db, gameId: number) {
  const status = getGameStatus(db, gameId);
  const colonistIds = Array.from({ length: 25 }, (_, i) => i + 1);
  return {
    status,
    snapshot: status === 'generating' ? null : loadGame(db, gameId),
    journal: listJournal(db, gameId),
    batches: listCastBatches(db, gameId).map((b) => ({
      batch: b.batch,
      status: b.status,
      result: b.result,
    })),
    diaries: getDiaries(db, gameId, colonistIds),
    compressions: listCompressions(db, gameId).map((c) => ({
      colonistId: c.colonistId,
      requestedDay: c.requestedDay,
      throughDay: c.throughDay,
      status: c.status,
    })),
    pending: findPendingSummary(db, gameId) ?? null,
    beats: db
      .prepare(
        'SELECT id, day, tick, seed_id, status, participants_json, player_input FROM beats WHERE game_id = ? ORDER BY id',
      )
      .all(gameId),
    memories: db.prepare('SELECT * FROM memories WHERE game_id = ? ORDER BY id').all(gameId),
  };
}
type P3Digest = ReturnType<typeof p3Digest>;

function p3Count(d: P3Digest, type: string): number {
  return d.journal.filter((r) => r.type === type).length;
}

/** Once-only invariants for generated games: nothing happened twice or was torn. */
function expectP3OnceOnly(d: P3Digest) {
  const ids = d.journal.map((r) => r.id);
  expect(ids).toEqual([...ids].sort((a, b) => a - b));
  expect(new Set(ids).size).toBe(ids.length);
  const keyed = (type: string, key: (p: Record<string, unknown>) => string) =>
    d.journal
      .filter((r) => r.type === type)
      .map((r) => key(r.payload as unknown as Record<string, unknown>));
  const unique = (xs: string[]) => expect(new Set(xs).size).toBe(xs.length);
  unique(keyed('cast_batch_generated', (p) => String(p['batch'])));
  unique(keyed('diary_entry_added', (p) => `${p['colonistId']}:${p['day']}`));
  unique(keyed('diary_compressed', (p) => `${p['colonistId']}:${p['throughDay']}`));
  expect(p3Count(d, 'cast_generated')).toBeLessThanOrEqual(1);
  expect(p3Count(d, 'cast_batch_generated')).toBeLessThanOrEqual(5);
  for (const diary of Object.values(d.diaries)) {
    const days = diary.entries.map((e) => e.day);
    expect(new Set(days).size).toBe(days.length); // one entry per colonist per day
  }
  expect(d.compressions.filter((c) => c.status === 'pending')).toEqual([]);
}

describe('crash matrix (Phase 3): cast generation seams', () => {
  async function generate(
    name: string,
    hooks: (ctx: {
      before?: P3Digest;
      fired: boolean;
      db: Db;
      gameId: number;
    }) => CastGenerationHooks,
    fire: boolean,
  ) {
    const path = join(tmpDir, `${name}.db`);
    let db = p3Open(path);
    const ai = p3Client();
    const gameId = createGeneratingGame(
      db,
      { playerName: 'Riley', backstory: '' },
      { seed: P3_SEED },
    );
    const ctx = { fired: false, db, gameId } as {
      before?: P3Digest;
      fired: boolean;
      db: Db;
      gameId: number;
    };
    const work = startCastGeneration(db, gameId, ai, fire ? hooks(ctx) : {});
    if (work) await work;
    if (fire) {
      expect(ctx.fired).toBe(true);
      const crashed = p3Digest(db, gameId);
      if (ctx.before) expect(crashed).toEqual(ctx.before); // rollback seams leave nothing behind
      db.close(); // the process dies; the next launch resumes from durable rows
      db = p3Open(path);
      runStartupIntegrityCheck(db, gameId, ai);
      const resumed = getInFlightCastWork(db, gameId);
      if (resumed) await resumed;
    }
    const result = p3Digest(db, gameId);
    db.close();
    return result;
  }

  it('the reference run generates 25 colonists exactly once', async () => {
    const ref = await generate('gen-ref', () => ({}), false);
    expect(ref.status).toBe('active');
    expect(ref.snapshot?.colonists).toHaveLength(25);
    expect(p3Count(ref, 'cast_batch_generated')).toBe(5);
    expect(p3Count(ref, 'cast_generated')).toBe(1);
    expectP3OnceOnly(ref);
  });

  const faults: [
    string,
    (c: { before?: P3Digest; fired: boolean; db: Db; gameId: number }) => CastGenerationHooks,
  ][] = [
    [
      'beforeBatchCommit@2',
      (c) => ({
        beforeBatchCommit: (batch) => {
          if (c.fired || batch !== 2) return;
          c.before = p3Digest(c.db, c.gameId);
          c.fired = true;
          throw new Error('injected beforeBatchCommit');
        },
      }),
    ],
    [
      'afterBatchCommit@3',
      (c) => ({
        afterBatchCommit: (batch) => {
          if (c.fired || batch !== 3) return;
          c.fired = true;
          throw new Error('injected afterBatchCommit');
        },
      }),
    ],
    [
      'duringFinalize',
      (c) => ({
        afterBatchCommit: (batch) => {
          if (batch === 5) c.before = p3Digest(c.db, c.gameId); // the state finalize must roll back to
        },
        duringFinalize: () => {
          c.fired = true;
          throw new Error('injected duringFinalize');
        },
      }),
    ],
    [
      'afterFinalize',
      (c) => ({
        afterFinalize: () => {
          c.fired = true;
          throw new Error('injected afterFinalize');
        },
      }),
    ],
  ];

  it.each(faults)('resumes identically after %s', async (name, hooks) => {
    const key = name.replace(/\W/g, '_');
    const expected = await generate(`gen-${key}-ref`, () => ({}), false);
    const actual = await generate(`gen-${key}`, hooks, true);
    expect(actual).toEqual(expected);
    expectP3OnceOnly(actual);
  });
});

describe('crash matrix (Phase 3): summary-with-diaries and compression apply', () => {
  interface P3Fault {
    name: string;
    day: number;
    close: (ctx: { fired: boolean; before?: P3Digest }, db: Db, gameId: number) => CloseDayHooks;
  }

  async function activeGame(name: string): Promise<{ db: Db; path: string; gameId: number }> {
    const path = join(tmpDir, `${name}.db`);
    const db = p3Open(path);
    const gameId = createGeneratingGame(
      db,
      { playerName: 'Riley', backstory: '' },
      { seed: P3_SEED },
    );
    const work = startCastGeneration(db, gameId, p3Client());
    if (work) await work;
    expect(getGameStatus(db, gameId)).toBe('active');
    return { db, path, gameId };
  }

  async function settle(db: Db, gameId: number) {
    const summary = getInFlightSummaryWork(db, gameId);
    if (summary) await summary;
    for (let i = 0; i < 50; i++) {
      const work = getInFlightCompressionWork(db, gameId);
      if (!work) return;
      await work;
    }
  }

  /** Idempotent: re-running resumes where the DB stopped. Seeds overflowing diaries on day 2. */
  async function drive(
    db: Db,
    gameId: number,
    ctx: { fired: boolean; before?: P3Digest },
    fault?: P3Fault,
  ): Promise<void> {
    const ai = p3Client();
    // A background seam (compression) swallows its own injected failure; the process must still
    // die there, so the faulted run stops as soon as its fault fires.
    const dieIfFaulted = () => {
      if (fault && ctx.fired) throw new Error('injected: process died');
    };
    for (let guard = 0; guard < 200; guard++) {
      const snap = loadGame(db, gameId)!;
      const hooksFor = (day: number): CloseDayHooks =>
        fault && !ctx.fired && fault.day === day ? fault.close(ctx, db, gameId) : {};
      if (snap.phase === 'closed') {
        if (getSummaryWork(db, gameId, snap.day - 1)?.status !== 'complete') {
          const r = await closeDay(db, gameId, ai, hooksFor(snap.day - 1));
          if (!r.ok) throw new Error(`close: ${r.reason}`);
          await settle(db, gameId);
          dieIfFaulted();
          continue;
        }
        await settle(db, gameId);
        if (snap.day > P3_DAYS) return;
        expect(setManagementPlan(db, gameId, PLAN)).toEqual({ ok: true });
        expect(openDay(db, gameId)).toEqual({ ok: true });
        continue;
      }
      if (snap.day === 2 && snap.tick === 0) {
        // Seed once: day 1's entry becomes a near-overflow diary (the plan's seedDiary pattern), so
        // tonight's line tips every colonist over 800 words. `tick: 1` below marks it seeded.
        for (const c of snap.colonists) {
          saveDiary(db, gameId, {
            colonistId: c.id,
            opening: '',
            entries: [
              { day: 1, text: Array.from({ length: P3_OVERFLOW_WORDS }, () => 'ab').join(' ') },
            ],
            compressedThroughDay: 0,
            updatedDay: 1,
          });
        }
        saveSnapshot(db, { ...snap, tick: 1 }); // seeded: never seed twice
        continue;
      }
      // The scheduler can fire at the last tick, so a pending beat is answered at any tick; an
      // open window does not block and closes on the next advance.
      const pendingBeat = getPendingBeat(db, gameId);
      if (pendingBeat && pendingBeat.status !== 'window_open') {
        await settleBeatWork(db, gameId);
        await letItPassAndSettle(db, gameId, ai);
        continue;
      }
      if (snap.tick < TICKS_PER_EVENING) {
        const r = advance(db, gameId, ai);
        if (r.ok && r.beatPending) await settleBeatWork(db, gameId);
        else if (!r.ok && r.reason !== 'beat_pending') throw new Error(`advance: ${r.reason}`);
        continue;
      }
      const r = await closeDay(db, gameId, ai, hooksFor(snap.day));
      if (!r.ok) throw new Error(`close: ${r.reason}`);
      await settle(db, gameId);
      dieIfFaulted();
    }
    throw new Error('drive: did not converge');
  }

  async function reference(name: string): Promise<P3Digest> {
    const { db, gameId } = await activeGame(`${name}-ref`);
    await drive(db, gameId, { fired: false });
    const result = p3Digest(db, gameId);
    db.close();
    return result;
  }

  it('the reference run queues and applies compressions and journals diary entries once', async () => {
    const ref = await reference('p3-healthy');
    expect(ref.snapshot?.day).toBe(P3_DAYS + 1);
    expectP3OnceOnly(ref);
    expect(p3Count(ref, 'day_summary')).toBe(P3_DAYS);
    expect(p3Count(ref, 'diary_entry_added')).toBeGreaterThan(0);
    expect(p3Count(ref, 'diary_compressed')).toBeGreaterThan(0);
    expect(ref.compressions.every((c) => c.status === 'complete')).toBe(true);
    expect(p3Count(ref, 'offscreen_day_simulated')).toBe(P3_DAYS);
  });

  const faults: P3Fault[] = [
    {
      name: 'close:afterPreparedCommit@day2',
      day: 2,
      close: (ctx) => ({
        afterPreparedCommit: () => {
          ctx.fired = true;
          throw new Error('injected afterPreparedCommit');
        },
      }),
    },
    {
      name: 'close:beforeFinalize@day2 (summary with diaries)',
      day: 2,
      close: (ctx) => ({
        beforeFinalize: () => {
          ctx.fired = true;
          throw new Error('injected beforeFinalize');
        },
      }),
    },
    {
      name: 'compression:beforeApply@day2',
      day: 2,
      close: (ctx) => ({
        diaryCompression: {
          beforeApply: () => {
            if (ctx.fired) return;
            ctx.fired = true;
            throw new Error('injected beforeApply');
          },
        },
      }),
    },
    {
      name: 'compression:afterApply@day2',
      day: 2,
      close: (ctx) => ({
        diaryCompression: {
          afterApply: () => {
            if (ctx.fired) return;
            ctx.fired = true;
            throw new Error('injected afterApply');
          },
        },
      }),
    },
  ];

  it.each(faults.map((f) => [f.name, f] as const))(
    'resumes identically after %s',
    async (name, fault) => {
      const key = `p3-${name.replace(/\W/g, '_')}`;
      const expected = await reference(key);

      const { db: first, path, gameId } = await activeGame(key);
      let db = first;
      const ctx: { fired: boolean; before?: P3Digest } = { fired: false };
      // closeDay rethrows an injected summary failure; the compression runner swallows its own.
      await drive(db, gameId, ctx, fault).catch((error: unknown) => {
        if (!(error instanceof Error) || !error.message.startsWith('injected')) throw error;
      });
      expect(ctx.fired).toBe(true);
      const crashed = p3Digest(db, gameId);
      expect(listJournal(db, gameId).length).toBeGreaterThan(0);
      // Whatever the failure, committed journal rows are never rewritten.
      const prefix = crashed.journal;

      db.close(); // the process dies; reopen as the next launch would
      db = p3Open(path);
      runStartupIntegrityCheck(db, gameId, p3Client());
      await settle(db, gameId);
      await drive(db, gameId, { fired: true });
      const actual = p3Digest(db, gameId);
      db.close();

      expect(actual.journal.slice(0, prefix.length)).toEqual(prefix);
      expect(actual).toEqual(expected);
      expectP3OnceOnly(actual);
    },
  );

  it('a failed summary-success transaction rolls back diary lines, compression rows, and the summary', async () => {
    const { db, path, gameId } = await activeGame('p3-summary-rollback');
    const ai = p3Client();
    const ctx = { fired: false };
    // Play day 1 fully, then seed day 2 and stop at its close.
    await drive(db, gameId, ctx, {
      name: 'stop',
      day: 2,
      close: () => ({
        afterPreparedCommit: () => {
          throw new Error('injected stop');
        },
      }),
    }).catch(() => undefined);
    const before = p3Digest(db, gameId);
    expect(before.pending?.day).toBe(2);

    // Make the summary-success transaction fail after the AI result: it inserts day_summary.
    db.exec(
      `CREATE TRIGGER fail_summary BEFORE INSERT ON journal WHEN NEW.type = 'day_summary'
       BEGIN SELECT RAISE(ABORT, 'injected summary-success failure'); END;`,
    );
    runStartupIntegrityCheck(db, gameId, ai);
    await getInFlightSummaryWork(db, gameId);
    await settle(db, gameId);
    const rolledBack = p3Digest(db, gameId);
    expect(rolledBack.journal).toEqual(before.journal);
    expect(rolledBack.diaries).toEqual(before.diaries);
    expect(rolledBack.compressions).toEqual([]);
    expect(rolledBack.pending?.day).toBe(2);

    db.exec('DROP TRIGGER fail_summary');
    db.close();
    const reopened = p3Open(path);
    runStartupIntegrityCheck(reopened, gameId, ai);
    await settle(reopened, gameId);
    await drive(reopened, gameId, { fired: true });
    const actual = p3Digest(reopened, gameId);
    reopened.close();
    expect(actual).toEqual(await reference('p3-summary-rollback'));
    expectP3OnceOnly(actual);
  });
});

describe('crash matrix (Phase 3): unprompted create, fatigue, resolve, and withdraw', () => {
  async function openGame(name: string) {
    const path = join(tmpDir, `${name}.db`);
    let db = p3Open(path);
    const gameId = createGeneratingGame(
      db,
      { playerName: 'Riley', backstory: '' },
      { seed: P3_SEED },
    );
    const work = startCastGeneration(db, gameId, p3Client());
    if (work) await work;
    // Tick 1, before any scheduled beat (ticks 3-6), so an unprompted action is allowed.
    const advanced = advance(db, gameId, p3Client());
    expect(advanced.ok).toBe(true);
    const restart = () => {
      db.close();
      db = p3Open(path);
      return db;
    };
    return {
      get db() {
        return db;
      },
      gameId,
      restart,
    };
  }

  const failOn = (db: Db, name: string, type: string) =>
    db.exec(
      `CREATE TRIGGER ${name} BEFORE INSERT ON journal WHEN NEW.type = '${type}'
       BEGIN SELECT RAISE(ABORT, 'injected ${type} failure'); END;`,
    );

  const countersOf = (db: Db, gameId: number) =>
    (
      db
        .prepare('SELECT unprompted_actions_today AS n FROM tavern WHERE game_id = ?')
        .get(gameId) as {
        n: number;
      }
    ).n;

  it('a failed create transaction leaves no beat, journal row, or counter behind; retrying succeeds once', async () => {
    const game = await openGame('p3-act-create');
    const ai = p3Client();
    const before = p3Digest(game.db, game.gameId);
    failOn(game.db, 'fail_act', 'player_acted');
    expect(() => actUnprompted(game.db, game.gameId, 'I wipe the bar.', ai)).toThrow(/injected/);
    expect(p3Digest(game.db, game.gameId)).toEqual(before);
    expect(countersOf(game.db, game.gameId)).toBe(0);

    game.db.exec('DROP TRIGGER fail_act');
    const out = await actUnpromptedAndSettle(game.db, game.gameId, 'I wipe the bar.', ai);
    expect(out).toMatchObject({ ok: true, outcome: 'resolving' });
    const after = p3Digest(game.db, game.gameId);
    expect(p3Count(after, 'player_acted')).toBe(1);
    expect(p3Count(after, 'beat_resolved')).toBe(1);
    expect(countersOf(game.db, game.gameId)).toBe(1);
    game.db.close();
  });

  it('a crash after create but before resolution resumes the same question without refunding the counter', async () => {
    const game = await openGame('p3-act-resolve');
    const never: AiClient = {
      completeTask: () => new Promise(() => undefined), // the process dies mid-call
    };
    const out = actUnprompted(game.db, game.gameId, 'I wipe the bar.', never);
    expect(out).toMatchObject({ ok: true, outcome: 'resolving' });
    expect(getPendingBeat(game.db, game.gameId)?.status).toBe('resolving');

    const db = game.restart();
    forgetInFlightBeatWorkForTests(); // a real restart has no in-process work
    const ai = p3Client();
    runStartupIntegrityCheck(db, game.gameId, ai);
    const beat = getPendingBeat(db, game.gameId)!;
    expect(beat.status).toBe('awaiting_input');
    expect(beat.seedId).toBe('unprompted');
    expect(countersOf(db, game.gameId)).toBe(1); // consequences stick: not refunded
    expect(p3Count(p3Digest(db, game.gameId), 'player_acted')).toBe(1);

    // The player re-asks; effects land exactly once.
    expect(resolveBeat(db, game.gameId, 'I wipe the bar.', ai)).toMatchObject({ ok: true });
    await settleBeatWork(db, game.gameId);
    const done = p3Digest(db, game.gameId);
    expect(p3Count(done, 'beat_resolved')).toBe(1);
    expect(
      done.beats.filter((b) => (b as { seed_id: string }).seed_id === 'unprompted'),
    ).toHaveLength(1);
    db.close();
  });

  it('a failed resolve-apply transaction applies no effects; withdraw expires it once with no AI call', async () => {
    const game = await openGame('p3-act-withdraw');
    const colony = createColonyAi();
    // Create the beat while the model never answers, then run the resolution directly with the
    // apply transaction sabotaged (the tracked background promise would surface as unhandled).
    const hung: AiClient = { completeTask: () => new Promise(() => undefined) };
    const out = actUnprompted(game.db, game.gameId, 'I wipe the bar.', hung);
    expect(out).toMatchObject({ ok: true, outcome: 'resolving' });
    const beatId = out.ok && out.outcome === 'resolving' ? out.beatId : -1;
    const beforeResolve = p3Digest(game.db, game.gameId);
    failOn(game.db, 'fail_resolve', 'beat_resolved');
    await expect(
      runBeatResolution(game.db, game.gameId, beatId, 'I wipe the bar.', colony.ai),
    ).rejects.toThrow(/injected/);
    const stuck = p3Digest(game.db, game.gameId);
    expect(stuck).toEqual(beforeResolve); // no effects, memories, audit rows, or resolution landed
    expect(p3Count(stuck, 'beat_resolved')).toBe(0);
    expect(stuck.beats.find((b) => (b as { id: number }).id === beatId)).toMatchObject({
      status: 'resolving',
    });
    game.db.exec('DROP TRIGGER fail_resolve');

    const db = game.restart();
    forgetInFlightBeatWorkForTests();
    runStartupIntegrityCheck(db, game.gameId, colony.ai);
    expect(getPendingBeat(db, game.gameId)?.status).toBe('awaiting_input');
    const calls = colony.callCount();

    failOn(db, 'fail_withdraw', 'unprompted_action_withdrawn');
    const before = p3Digest(db, game.gameId);
    expect(() => withdrawUnprompted(db, game.gameId)).toThrow(/injected/);
    expect(p3Digest(db, game.gameId)).toEqual(before); // rolled back: still awaiting input
    db.exec('DROP TRIGGER fail_withdraw');

    expect(withdrawUnprompted(db, game.gameId)).toMatchObject({ ok: true });
    expect(withdrawUnprompted(db, game.gameId)).toMatchObject({ ok: false }); // at most once
    const after = p3Digest(db, game.gameId);
    expect(p3Count(after, 'unprompted_action_withdrawn')).toBe(1);
    expect(getPendingBeat(db, game.gameId)).toBeUndefined();
    expect(colony.callCount()).toBe(calls); // no AI call
    expect(countersOf(db, game.gameId)).toBe(1); // not refunded
    db.close();
  });

  it('a failed fatigue-line transaction leaves the counter alone; each over-cap action is declined once with no AI call', async () => {
    const game = await openGame('p3-act-fatigue');
    const colony = createColonyAi();
    for (let n = 1; n <= UNPROMPTED_ACTIONS_PER_EVENING; n++) {
      await actUnpromptedAndSettle(game.db, game.gameId, `Action ${n}.`, colony.ai);
    }
    expect(countersOf(game.db, game.gameId)).toBe(UNPROMPTED_ACTIONS_PER_EVENING);
    const calls = colony.callCount();

    failOn(game.db, 'fail_fatigue', 'unprompted_action_declined');
    const before = p3Digest(game.db, game.gameId);
    expect(() => actUnprompted(game.db, game.gameId, 'One more.', colony.ai)).toThrow(/injected/);
    expect(p3Digest(game.db, game.gameId)).toEqual(before);
    game.db.exec('DROP TRIGGER fail_fatigue');

    const db = game.restart();
    const declined = actUnprompted(db, game.gameId, 'One more.', colony.ai);
    expect(declined).toMatchObject({ ok: true, outcome: 'declined' });
    const after = p3Digest(db, game.gameId);
    expect(p3Count(after, 'unprompted_action_declined')).toBe(1);
    expect(colony.callCount()).toBe(calls);
    expect(countersOf(db, game.gameId)).toBe(UNPROMPTED_ACTIONS_PER_EVENING + 1);
    db.close();
  });
});

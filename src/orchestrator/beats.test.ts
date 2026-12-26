import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AiClient } from '../ai/client.js';
import { createFixtureAiClient } from '../ai/index.js';
import { createRng } from '../sim/rng.js';
import * as beatRepo from '../store/beatRepo.js';
import { listAiLogs } from '../store/aiLog.js';
import { openDb } from '../store/db.js';
import { listJournal, loadGame } from '../store/gameRepo.js';
import { runMigrations } from '../store/migrations/index.js';
import { findPendingSummary } from '../store/pendingSummaryRepo.js';
import { insertFollowup, listFollowups } from '../store/followupRepo.js';
import { expireUnfiredBeat, persistPlannedBeat, planBeatForTick, planEvening } from './beats.js';
import {
  closeDay,
  createNewGame,
  ensureGame,
  getPendingBeat,
  letItPass,
  runStartupIntegrityCheck,
} from './orchestrator.js';
import { snapshotToSimState } from './stateMapping.js';
import {
  advanceAndSettle,
  letItPassAndSettle,
  resolveBeatAndSettle,
  runTicks,
  settleBeatWork,
} from './testHelpers.js';

function autoClient(): AiClient {
  return createFixtureAiClient({
    narrate_beat: () => JSON.stringify({ narration: 'Something happens.', effects: [] }),
    resolve_player_action: () =>
      JSON.stringify({ narration: 'The moment passes.', stance: 'played', effects: [] }),
    daily_summary: () => JSON.stringify({ narration: 'A day at the Outpost Tavern.' }),
  });
}

function failingClient(overrides: Record<string, string> = {}): AiClient {
  return createFixtureAiClient({
    narrate_beat: 'invalid response',
    resolve_player_action: 'invalid response',
    daily_summary: 'invalid response',
    ...overrides,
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

describe('AI failure workflow — committed work waits for explicit retry', () => {
  it('preserves a beat opening without substitute narration after AI failure', async () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const gameId = ensureGame(db);

    const beatId = await runUntilBeatPending(db, gameId, failingClient());
    const beat = beatRepo.getBeat(db, beatId)!;
    expect(beat.status).toBe('opening_failed');
    expect(beat.openingSource).toBeNull();
    expect(beat.openingNarration).toBeNull();
    const log = listAiLogs(db, gameId).find((row) => row.task === 'narrate_beat');
    expect(log?.outcome).toBe('validate_failed');
    expect(log?.journalId).not.toBeNull();
  });

  it('reverts a failed resolution to awaiting_input with the attempted text retained', async () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const gameId = ensureGame(db);
    const client = failingClient({
      narrate_beat: JSON.stringify({ narration: 'A question hangs in the air.', effects: [] }),
    });

    const beatId = await runUntilBeatPending(db, gameId, client);
    const openingBefore = beatRepo.getBeat(db, beatId)?.openingNarration;

    await resolveBeatAndSettle(db, gameId, 'I do something.', client);

    const beat = beatRepo.getBeat(db, beatId)!;
    expect(beat.status).toBe('awaiting_input');
    expect(beat.openingNarration).toBe(openingBefore);
    expect(beat.playerInput).toBe('I do something.');
    expect(getPendingBeat(db, gameId)?.id).toBe(beatId);

    // The error is journaled as error handling, not story narration or a simulated outcome.
    const failedEntry = listJournal(db, gameId).find((e) => e.type === 'beat_resolution_failed');
    expect(failedEntry).toBeDefined();
  });

  it('does not turn let-it-pass into deterministic story prose after AI failure', async () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const gameId = ensureGame(db);
    const client = failingClient({
      narrate_beat: JSON.stringify({ narration: 'A question hangs in the air.', effects: [] }),
    });

    const beatId = await runUntilBeatPending(db, gameId, client);
    const outcome = letItPass(db, gameId, client);
    expect(outcome.ok).toBe(true);
    await settleBeatWork(db, gameId);

    const beat = beatRepo.getBeat(db, beatId)!;
    expect(beat.status).toBe('awaiting_input');
    expect(beat.resolutionSource).toBeNull();
    expect(beat.playerInput).toBe('(The keeper lets the moment pass.)');
  });

  it('keeps a closed day pending when AI cannot produce its summary', async () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const gameId = ensureGame(db);
    const client = failingClient({
      narrate_beat: JSON.stringify({ narration: 'A question hangs in the air.', effects: [] }),
      resolve_player_action: JSON.stringify({
        narration: 'The keeper lets the silence stand.',
        stance: 'played',
        effects: [],
      }),
    });

    await runTicks(db, gameId, client, 8);
    const closeResult = await closeDay(db, gameId, client);
    expect(closeResult).toEqual({ ok: false, reason: 'ai_unavailable' });

    const summary = listJournal(db, gameId).find((e) => e.type === 'day_summary');
    expect(summary).toBeUndefined();
    expect(findPendingSummary(db, gameId)?.status).toBe('failed');
  });
});

describe('scheduler', () => {
  function newGame() {
    const db = openDb(':memory:');
    runMigrations(db);
    const gameId = ensureGame(db);
    return { db, gameId };
  }

  it('plans the evening at game creation: a budget of 2-4 and no beat row', () => {
    const { db, gameId } = newGame();
    const budget = loadGame(db, gameId)!.tavern.beatBudgetToday;
    expect([2, 3, 4]).toContain(budget);
    expect(beatRepo.findScheduledBeatForDay(db, gameId, 1)).toBeUndefined();
    expect(beatRepo.listFiredSchedulerBeats(db, gameId, 1)).toEqual([]);
  });

  it('planEvening stores the budget and takes exactly one scheduler draw', () => {
    const { db, gameId } = newGame();
    const snapshot = loadGame(db, gameId)!;
    const rng = createRng(snapshot.seed, snapshot.rngPositions);
    const before = rng.positions().scheduler ?? 0;
    const budget = planEvening(db, gameId, 2, rng);
    expect((rng.positions().scheduler ?? 0) - before).toBe(1);
    expect(loadGame(db, gameId)!.tavern.beatBudgetToday).toBe(budget);
    expect(loadGame(db, gameId)!.rngPositions.scheduler).toBe(rng.positions().scheduler);
  });

  it('fires at most the budget each evening, and never on the tick before FIRST_BEAT_TICK', async () => {
    const { db, gameId } = newGame();
    const client = autoClient();
    const budget = loadGame(db, gameId)!.tavern.beatBudgetToday;
    for (let i = 0; i < 8; i++) {
      const result = await advanceAndSettle(db, gameId, client);
      if (!result.ok && result.reason === 'beat_pending')
        await letItPassAndSettle(db, gameId, client);
      else if (result.ok && result.beatPending) {
        const open = getPendingBeat(db, gameId);
        if (open?.status === 'awaiting_input') await letItPassAndSettle(db, gameId, client);
      }
    }
    const fired = beatRepo.listFiredSchedulerBeats(db, gameId, 1);
    expect(fired.length).toBeLessThanOrEqual(budget);
    expect(fired.length).toBeGreaterThanOrEqual(1);
    for (const b of fired) expect(b.tick).toBeGreaterThanOrEqual(2);
  });

  it('records class and mode on the beat and in beat_created', async () => {
    const { db, gameId } = newGame();
    const beatId = await runUntilBeatPending(db, gameId, autoClient());
    const beat = beatRepo.getBeat(db, beatId)!;
    expect(beat.class).not.toBeNull();
    const created = listJournal(db, gameId).find(
      (e) => e.type === 'beat_created' && (e.payload as { beatId: number }).beatId === beatId,
    );
    expect(created?.payload).toMatchObject({ class: beat.class, mode: beat.mode });
  });

  it('ignores a legacy scheduled row for firing and expires it at close', async () => {
    const { db, gameId } = newGame();
    const legacy = beatRepo.createScheduledBeat(db, {
      gameId,
      day: 1,
      tick: 3,
      seedId: 'price-complaint',
    });
    const client = autoClient();
    await runTicks(db, gameId, client, 8);
    expect(beatRepo.getBeat(db, legacy)!.status).toBe('scheduled');
    expect(beatRepo.listFiredSchedulerBeats(db, gameId, 1).map((b) => b.id)).not.toContain(legacy);
    await closeDay(db, gameId, client);
    expect(beatRepo.getBeat(db, legacy)!.status).toBe('expired');
    expect(beatRepo.findScheduledBeatForDay(db, gameId, 1)).toBeUndefined();
  });

  it('expireUnfiredBeat marks a still-scheduled beat expired and journals it', () => {
    const { db, gameId } = newGame();
    const legacy = beatRepo.createScheduledBeat(db, {
      gameId,
      day: 1,
      tick: 3,
      seedId: 'price-complaint',
    });
    expireUnfiredBeat(db, gameId, 1, 8);
    expect(beatRepo.getBeat(db, legacy)!.status).toBe('expired');
    expect(listJournal(db, gameId).some((e) => e.type === 'beat_expired')).toBe(true);
  });

  it('closeDay plans the next evening: a fresh budget and still no scheduled rows', async () => {
    const { db, gameId } = newGame();
    const client = autoClient();
    await runTicks(db, gameId, client, 8);
    await closeDay(db, gameId, client);
    expect([2, 3, 4]).toContain(loadGame(db, gameId)!.tavern.beatBudgetToday);
    expect(beatRepo.findScheduledBeatForDay(db, gameId, 2)).toBeUndefined();
  });

  describe('planBeatForTick draw counts', () => {
    function stateAt(db: ReturnType<typeof openDb>, gameId: number, tick: number) {
      const snapshot = loadGame(db, gameId)!;
      const base = snapshotToSimState(snapshot);
      const state = {
        ...base,
        day: 1,
        tick,
        colonists: base.colonists.map((c) => ({ ...c, present: true })),
      };
      const rng = createRng(snapshot.seed, snapshot.rngPositions);
      return { state, rng, drawn: () => rng.positions().scheduler ?? 0 };
    }

    it('takes no draw before FIRST_BEAT_TICK or when the budget is spent', () => {
      const { db, gameId } = newGame();
      const early = stateAt(db, gameId, 1);
      expect(planBeatForTick(db, gameId, early.state, early.rng, 'Riley').kind).toBe('none');
      expect(early.drawn()).toBe(loadGame(db, gameId)!.rngPositions.scheduler ?? 0);

      const spent = stateAt(db, gameId, 5);
      const before = spent.drawn();
      spent.state.tavern.beatBudgetToday = 0;
      expect(planBeatForTick(db, gameId, spent.state, spent.rng, 'Riley').kind).toBe('none');
      expect(spent.drawn()).toBe(before);
    });

    it('takes no draw while a window is closing', () => {
      const { db, gameId } = newGame();
      const at = stateAt(db, gameId, 5);
      const before = at.drawn();
      expect(planBeatForTick(db, gameId, at.state, at.rng, 'Riley', true).kind).toBe('none');
      expect(at.drawn()).toBe(before);
    });

    it('always fires at tick 8 while budget remains (fire draw + candidate draw + casting)', () => {
      const { db, gameId } = newGame();
      const at = stateAt(db, gameId, 8);
      const before = at.drawn();
      const planned = planBeatForTick(db, gameId, at.state, at.rng, 'Riley');
      expect(planned.kind).toBe('fire');
      // fireRoll + candidateRoll, plus one casting roll for any cast other than `none`.
      expect(at.drawn() - before).toBeGreaterThanOrEqual(2);
      expect(at.drawn() - before).toBeLessThanOrEqual(3);
    });

    it('persists the same beat for the same RNG position (determinism across a restart)', () => {
      const a = newGame();
      const b = newGame();
      const planA = stateAt(a.db, a.gameId, 6);
      const planB = stateAt(b.db, b.gameId, 6);
      const pa = planBeatForTick(a.db, a.gameId, planA.state, planA.rng, 'Riley');
      const pb = planBeatForTick(b.db, b.gameId, planB.state, planB.rng, 'Riley');
      expect(pa.kind === 'fire' ? pa.plan : null).toEqual(pb.kind === 'fire' ? pb.plan : null);
      expect(planA.rng.positions()).toEqual(planB.rng.positions());
    });
  });

  it('consumes a follow-up atomically with its beat: a rolled-back tick leaves it live', () => {
    const { db, gameId } = newGame();
    const id = insertFollowup(db, gameId, {
      hint: 'A thread.',
      participants: [2],
      earliestDay: 1,
      expiresDay: 3,
      createdDay: 1,
      sourceBeatId: null,
    });
    const snapshot = loadGame(db, gameId)!;
    const base = snapshotToSimState(snapshot);
    const state = {
      ...base,
      tick: 8,
      colonists: base.colonists.map((c) => ({ ...c, present: c.id === 2 })),
    };
    const planned = planBeatForTick(db, gameId, state, createRng(snapshot.seed), 'Riley');
    expect(planned.kind).toBe('fire');
    if (planned.kind !== 'fire') return;
    expect(planned.plan.seedId).toBe('continuing-thread');

    const journalBefore = listJournal(db, gameId).length;
    expect(() =>
      db.transaction(() => {
        persistPlannedBeat(db, gameId, state, planned);
        throw new Error('tick failed after the beat insert');
      })(),
    ).toThrow('tick failed');
    expect(listFollowups(db, gameId)[0]).toMatchObject({
      id,
      status: 'live',
      consumedBeatId: null,
    });
    expect(beatRepo.listFiredSchedulerBeats(db, gameId, 1)).toEqual([]);
    expect(listJournal(db, gameId)).toHaveLength(journalBefore);

    const beatId = db.transaction(() => persistPlannedBeat(db, gameId, state, planned))()!;
    expect(listFollowups(db, gameId)[0]).toMatchObject({
      status: 'consumed',
      consumedBeatId: beatId,
    });
    expect(beatRepo.getBeat(db, beatId)).toMatchObject({ followupId: id, class: 'followup' });
  });

  it('a mid-evening restart changes nothing: same journal as an uninterrupted evening', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tavern-restart-'));
    try {
      const evening = async (restartEveryTick: boolean) => {
        const path = join(dir, restartEveryTick ? 'restart.db' : 'straight.db');
        let db = openDb(path);
        runMigrations(db);
        const gameId = createNewGame(db, { playerName: 'Riley', backstory: '' }, { seed: 3 });
        const client = autoClient();
        for (let i = 0; i < 8; i++) {
          if (restartEveryTick) {
            db.close();
            db = openDb(path);
            runMigrations(db);
            runStartupIntegrityCheck(db, gameId, client);
          }
          await runTicks(db, gameId, client, 1);
        }
        const out = {
          journal: listJournal(db, gameId).map((e) => ({ type: e.type, payload: e.payload })),
          rng: loadGame(db, gameId)!.rngPositions,
        };
        db.close();
        return out;
      };
      const straight = await evening(false);
      const restarted = await evening(true);
      expect(restarted.rng).toEqual(straight.rng);
      expect(restarted.journal).toEqual(straight.journal);
      expect(straight.journal.some((e) => e.type === 'beat_created')).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

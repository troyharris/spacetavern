import { describe, expect, it } from 'vitest';
import type { AiClient } from '../ai/client.js';
import { createFixtureAiClient } from '../ai/index.js';
import { createRng } from '../sim/rng.js';
import * as beatRepo from '../store/beatRepo.js';
import { listAiLogs } from '../store/aiLog.js';
import { openDb } from '../store/db.js';
import { listJournal, loadGame, saveSnapshot } from '../store/gameRepo.js';
import { runMigrations } from '../store/migrations/index.js';
import { findPendingSummary } from '../store/pendingSummaryRepo.js';
import { expireUnfiredBeat, persistPreparedBeat, prepareBeatFiring } from './beats.js';
import { closeDay, ensureGame, getPendingBeat, letItPass } from './orchestrator.js';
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
  it('schedules the first evening beat within ticks 3-6 at game creation (docs/07 assumption)', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const gameId = ensureGame(db);
    const scheduled = beatRepo.findScheduledBeatForDay(db, gameId, 1);
    expect(scheduled).toBeDefined();
    expect(scheduled!.tick).toBeGreaterThanOrEqual(3);
    expect(scheduled!.tick).toBeLessThanOrEqual(6);
  });

  it('fires exactly one beat per evening', async () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const gameId = ensureGame(db);
    const client = autoClient();

    let firedCount = 0;
    for (let i = 0; i < 8; i++) {
      const result = await advanceAndSettle(db, gameId, client);
      if (result.ok && result.beatPending) firedCount++;
      if (!result.ok && result.reason === 'beat_pending')
        await letItPassAndSettle(db, gameId, client);
    }
    expect(firedCount).toBe(1);
  });

  it('pushes the beat to the next tick when the room is empty at its scheduled tick', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const gameId = ensureGame(db);
    const scheduled = beatRepo.findScheduledBeatForDay(db, gameId, 1)!;
    const originalTick = scheduled.tick!;

    const snapshot = loadGame(db, gameId)!;
    const baseState = snapshotToSimState(snapshot);
    const emptyState = {
      ...baseState,
      day: 1,
      tick: originalTick,
      colonists: baseState.colonists.map((c) => ({ ...c, present: false })),
    };
    const rng = createRng(snapshot.seed, snapshot.rngPositions);

    const prepared = prepareBeatFiring(db, gameId, emptyState, rng, 'Riley');
    db.transaction(() => persistPreparedBeat(db, gameId, emptyState, prepared))();

    expect(prepared.kind).toBe('reschedule');
    const after = beatRepo.getBeat(db, scheduled.id)!;
    expect(after.tick).toBe(originalTick + 1);
    expect(after.status).toBe('scheduled');
  });

  it('expireUnfiredBeat marks a still-scheduled beat expired and journals it', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const gameId = ensureGame(db);
    const scheduled = beatRepo.findScheduledBeatForDay(db, gameId, 1)!;

    expireUnfiredBeat(db, gameId, 1, 8);

    const after = beatRepo.getBeat(db, scheduled.id)!;
    expect(after.status).toBe('expired');
    expect(listJournal(db, gameId).some((e) => e.type === 'beat_expired')).toBe(true);
  });

  it('closeDay never leaves a beat in scheduled status behind', async () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const gameId = ensureGame(db);
    const client = autoClient();

    await runTicks(db, gameId, client, 8);
    await closeDay(db, gameId, client);

    expect(beatRepo.findScheduledBeatForDay(db, gameId, 1)).toBeUndefined();
  });

  it('does not fire a beat scheduled for a different tick than the one just simulated', () => {
    const db = openDb(':memory:');
    runMigrations(db);
    const gameId = ensureGame(db);
    const scheduled = beatRepo.findScheduledBeatForDay(db, gameId, 1)!;

    const snapshot = loadGame(db, gameId)!;
    saveSnapshot(db, snapshot); // no-op, just establishing a baseline
    const baseState = snapshotToSimState(snapshot);
    const wrongTickState = { ...baseState, day: 1, tick: scheduled.tick! + 100 };
    const rng = createRng(snapshot.seed, snapshot.rngPositions);

    const prepared = prepareBeatFiring(db, gameId, wrongTickState, rng, 'Riley');
    expect(prepared.kind).toBe('none');
    expect(beatRepo.getBeat(db, scheduled.id)?.status).toBe('scheduled');
  });

  it('casting history never changes RNG positions: exactly one scheduler draw', () => {
    const run = (withHistory: boolean) => {
      const db = openDb(':memory:');
      runMigrations(db);
      const gameId = ensureGame(db);
      const scheduled = beatRepo.findScheduledBeatForDay(db, gameId, 1)!;
      if (withHistory) {
        db.prepare(
          `INSERT INTO beats (game_id, day, tick, seed_id, participants_json, status) VALUES (?, 0, 1, 'x', '[1,2,3]', 'resolved')`,
        ).run(gameId);
      }
      const snapshot = loadGame(db, gameId)!;
      const base = snapshotToSimState(snapshot);
      const state = {
        ...base,
        day: 1,
        tick: scheduled.tick!,
        colonists: base.colonists.map((c) => ({ ...c, present: true })),
      };
      const rng = createRng(snapshot.seed, snapshot.rngPositions);
      const before = rng.positions().scheduler ?? 0;
      const prepared = prepareBeatFiring(db, gameId, state, rng, 'Riley');
      return { prepared, drawn: (rng.positions().scheduler ?? 0) - before };
    };
    expect(run(false).drawn).toBe(1);
    expect(run(true).drawn).toBe(1);
  });
});

import type Database from 'better-sqlite3';
import type { AiClient } from '../ai/client.js';
import { buildBeatBrief } from '../narrator/brief.js';
import { availableRelationshipSteps } from '../sim/relationships.js';
import {
  createBeat,
  findLiveBeat,
  type BeatClass,
  type BeatMode,
  type BeatStatus,
} from '../store/beatRepo.js';
import { loadGame, saveSnapshot } from '../store/gameRepo.js';
import { loadHotMemories } from './beats.js';
import { snapshotToSimState } from './stateMapping.js';
import { getInFlightWork } from './inFlight.js';
import {
  actUnprompted,
  advance,
  getPendingBeat,
  letItPass,
  resolveBeat,
  type AdvanceOutcome,
} from './orchestrator.js';

// Test-only helpers (not a *.test.ts file — not picked up as its own suite) for deterministically
// awaiting the async beat work that `advance`/`resolveBeat`/`letItPass` kick off in the
// background (docs/11 tick protocol), instead of racing real timers in tests.

export async function settleBeatWork(db: Database.Database, gameId: number): Promise<void> {
  const beat = getPendingBeat(db, gameId);
  if (!beat) return;
  const work = getInFlightWork(beat.id);
  if (work) await work;
}

export async function advanceAndSettle(
  db: Database.Database,
  gameId: number,
  aiClient: AiClient,
): Promise<AdvanceOutcome> {
  const result = advance(db, gameId, aiClient);
  if (result.ok && result.beatPending) {
    await settleBeatWork(db, gameId);
  }
  return result;
}

export async function actUnpromptedAndSettle(
  db: Database.Database,
  gameId: number,
  text: string,
  aiClient: AiClient,
): Promise<ReturnType<typeof actUnprompted>> {
  const outcome = actUnprompted(db, gameId, text, aiClient);
  if (outcome.ok && outcome.outcome === 'resolving') {
    const work = getInFlightWork(outcome.beatId);
    if (work) await work;
  }
  return outcome;
}

export async function letItPassAndSettle(
  db: Database.Database,
  gameId: number,
  aiClient: AiClient,
): Promise<void> {
  const outcome = letItPass(db, gameId, aiClient);
  if (outcome.ok) await settleBeatWork(db, gameId);
}

export async function resolveBeatAndSettle(
  db: Database.Database,
  gameId: number,
  text: string,
  aiClient: AiClient,
): Promise<void> {
  const outcome = resolveBeat(db, gameId, text, aiClient);
  if (outcome.ok) await settleBeatWork(db, gameId);
}

/** Runs ticks until `targetTicks` successful `advance()` calls complete, auto-passing any beat
 * that fires along the way — for tests that don't care what the beat says. */
export async function runTicks(
  db: Database.Database,
  gameId: number,
  aiClient: AiClient,
  targetTicks: number,
): Promise<void> {
  let ticksRun = 0;
  while (ticksRun < targetTicks) {
    const result = await advanceAndSettle(db, gameId, aiClient);
    if (result.ok) {
      ticksRun++;
      continue;
    }
    if (result.reason === 'beat_pending') {
      await letItPassAndSettle(db, gameId, aiClient);
      continue;
    }
    throw new Error(`runTicks: unexpected advance failure: ${result.reason}`);
  }
  // The scheduler is guaranteed to fire at the last tick while budget remains, so the evening can
  // end with a beat awaiting the keeper; settle it so the day can close.
  if (findLiveBeat(db, gameId)?.status === 'awaiting_input') {
    await letItPassAndSettle(db, gameId, aiClient);
  }
}

/** A test-only seed for injected beats; the real seeds arrive with the seed library (Step 4). */
export const TEST_BEAT_SEED = {
  id: 'test-beat',
  class: 'colonist_colonist',
  situation:
    'Two regulars are at the end of the bar and something old between them has come up again.',
} as const;

/**
 * Test-only: inserts a cast beat of any mode as the scheduler will (Step 5), already `narrating`
 * so the caller can run (or crash) the opening. Participants are made present first.
 */
export function injectBeat(
  db: Database.Database,
  gameId: number,
  input: {
    mode: BeatMode;
    participants: number[];
    class?: BeatClass;
    status?: BeatStatus;
    tick?: number;
  },
): number {
  const before = loadGame(db, gameId)!;
  const snapshot = {
    ...before,
    tick: input.tick ?? before.tick,
    colonists: before.colonists.map((c) =>
      input.participants.includes(c.id) ? { ...c, present: true, departsAfterTick: 99 } : c,
    ),
  };
  saveSnapshot(db, snapshot);
  const state = snapshotToSimState(snapshot);
  return createBeat(db, {
    gameId,
    day: snapshot.day,
    tick: snapshot.tick,
    seedId: TEST_BEAT_SEED.id,
    class: input.class ?? 'colonist_colonist',
    mode: input.mode,
    participants: input.participants,
    ...(input.status !== undefined ? { status: input.status } : {}),
    brief: (beatId) =>
      buildBeatBrief({
        beatId,
        seed: TEST_BEAT_SEED,
        state,
        participantIds: input.participants,
        memoriesByColonist: loadHotMemories(db, gameId, input.participants, snapshot.day),
        playerName: snapshot.player.name,
        availableSteps: (a, b) => availableRelationshipSteps(state, a, b),
      }),
  });
}

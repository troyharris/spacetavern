import type Database from 'better-sqlite3';
import type { AiClient } from '../ai/client.js';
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
}

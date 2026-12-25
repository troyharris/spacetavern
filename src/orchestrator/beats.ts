import type { AiClient } from '../ai/client.js';
import { BEAT_SEEDS } from '../content/beat-seeds.js';
import { PLAYER_INPUT_MAX_CHARS } from '../content/tuning.js';
import {
  buildBeatBrief,
  type BeatBrief,
  type DiaryContext,
  type HotMemory,
} from '../narrator/brief.js';
import { castParticipant, pickSeed } from '../narrator/casting.js';
import { narrateBeat, resolvePlayerAction } from '../narrator/tasks.js';
import { isBeatWorkInFlight, trackBeatWork } from './inFlight.js';
import { mergeStateIntoSnapshot, snapshotToSimState } from './stateMapping.js';
import type Database from 'better-sqlite3';
import { applyEffects } from '../sim/effects.js';
import { rankHotMemories } from '../sim/memory.js';
import type { Rng } from '../sim/rng.js';
import type { SimJournalEntry, SimState } from '../sim/types.js';
import { journalPayload, type JournalPayload } from '../shared/journal.js';
import * as beatRepo from '../store/beatRepo.js';
import type { BeatRow } from '../store/beatRepo.js';
import { insertFollowup } from '../store/followupRepo.js';
import {
  appendJournal,
  getGameStatus,
  loadGame,
  saveSnapshot,
  type GameSnapshot,
} from '../store/gameRepo.js';
import { getDiaries } from '../store/diaryRepo.js';
import { insertMemory, memoryCandidatesByColonist } from '../store/memoryRepo.js';
import { appendAttemptLogs, appendValidationAudit } from './aiLogging.js';

// The beat lifecycle (docs/02/07/09, docs/11 tick protocol): scheduler stub -> casting -> async
// opening narration -> player resolution (or pass) -> resolved. AI calls happen OUTSIDE
// transactions (docs/10); every state-changing step still commits atomically.

const LET_IT_PASS_INPUT = '(The keeper lets the moment pass.)';
const AI_RETRY_MESSAGE =
  'AI did not return a valid response. Nothing was applied; this moment is preserved for retry.';

/** Draws the next evening's beat tick (3-6) and seed (docs/07 assumption). Caller persists the
 * RNG draws (via saveSnapshot/updateRngPositions) as part of its own transaction. */
export function scheduleNextBeat(
  db: Database.Database,
  gameId: number,
  day: number,
  rng: Rng,
): void {
  const tickRoll = rng.next('scheduler');
  const seedRoll = rng.next('scheduler');
  const beatTick = 3 + Math.floor(tickRoll * 4);
  const seed = pickSeed(BEAT_SEEDS, seedRoll);
  beatRepo.createScheduledBeat(db, { gameId, day, tick: beatTick, seedId: seed.id });
}

/** A scheduled beat's day ended without firing (docs/07: "evening ends without firing => expired"). */
export function expireUnfiredBeat(
  db: Database.Database,
  gameId: number,
  day: number,
  tick: number,
): void {
  const scheduled = beatRepo.findScheduledBeatForDay(db, gameId, day);
  if (!scheduled) return;
  beatRepo.expireBeat(db, scheduled.id);
  appendJournal(db, gameId, [
    { day, tick, type: 'beat_expired', payload: { type: 'beat_expired', beatId: scheduled.id } },
  ]);
}

function persistAppliedEffects(
  db: Database.Database,
  gameId: number,
  snapshotBefore: GameSnapshot,
  applyResult: { state: SimState; entries: SimJournalEntry[] },
  beatId: number,
): void {
  const newSnapshot = mergeStateIntoSnapshot(
    snapshotBefore,
    applyResult.state,
    snapshotBefore.rngPositions,
  );
  saveSnapshot(db, newSnapshot);

  for (const entry of applyResult.entries) {
    if (entry.type === 'memory_added') {
      insertMemory(db, gameId, {
        colonistId: entry.colonistId,
        day: entry.day,
        text: entry.text,
        importance: entry.importance,
        tags: entry.tags,
      });
    } else if (entry.type === 'followup_scheduled') {
      insertFollowup(db, gameId, {
        hint: entry.hint,
        participants: entry.participants,
        earliestDay: entry.earliestDay,
        expiresDay: entry.expiresDay,
      });
    }
  }

  const validatedPayloads: JournalPayload[] = applyResult.entries.map((entry) =>
    entry.type === 'effect_applied'
      ? journalPayload.parse({ ...entry, beatId })
      : journalPayload.parse(entry),
  );
  appendJournal(
    db,
    gameId,
    validatedPayloads.map((payload) => ({
      day: newSnapshot.day,
      tick: newSnapshot.tick,
      type: payload.type,
      payload,
    })),
  );
}

/**
 * Hot-tier memories per colonist (docs/05): the store returns a bounded candidate set, the sim
 * ranks it by decayed importance, and fully decayed memories drop out. `importance` is the
 * effective (decayed) value, which is what prompts show.
 */
export function loadHotMemories(
  db: Database.Database,
  gameId: number,
  colonistIds: number[],
  currentDay: number,
): Record<number, HotMemory[]> {
  const candidates = memoryCandidatesByColonist(db, gameId, colonistIds, currentDay);
  const result: Record<number, HotMemory[]> = {};
  for (const id of colonistIds) {
    result[id] = rankHotMemories(candidates[id] ?? [], currentDay).map((m) => ({
      text: m.text,
      importance: m.effectiveImportance,
      day: m.day,
    }));
  }
  return result;
}

/** Private diary context for beat participants (docs/09); rows with no content are omitted. */
export function loadDiaryContexts(
  db: Database.Database,
  gameId: number,
  colonistIds: number[],
): Record<number, DiaryContext> {
  const rows = getDiaries(db, gameId, colonistIds);
  const result: Record<number, DiaryContext> = {};
  for (const [id, row] of Object.entries(rows)) {
    if (row.opening !== '' || row.entries.length > 0) {
      result[Number(id)] = { opening: row.opening, entries: row.entries };
    }
  }
  return result;
}

export type PreparedBeatFiring =
  | { kind: 'none' }
  | { kind: 'reschedule'; beatId: number; nextTick: number }
  | { kind: 'fire'; beatId: number; seedId: string; participantId: number; brief: BeatBrief };

/** Stage 1 of beat firing: take deterministic casting/RNG decisions without writing. */
export function prepareBeatFiring(
  db: Database.Database,
  gameId: number,
  state: SimState,
  rng: Rng,
  playerName: string,
): PreparedBeatFiring {
  const scheduled = beatRepo.findScheduledBeatForDayTick(db, gameId, state.day, state.tick);
  if (!scheduled) return { kind: 'none' };

  const presentColonists = state.colonists.filter((c) => c.present);
  if (presentColonists.length === 0) {
    return { kind: 'reschedule', beatId: scheduled.id, nextTick: state.tick + 1 };
  }

  const seed = BEAT_SEEDS.find((s) => s.id === scheduled.seedId);
  if (!seed) {
    throw new Error(
      `prepareBeatFiring: unknown beat seed id "${scheduled.seedId}" (authored content out of sync)`,
    );
  }

  const castRoll = rng.next('scheduler');
  const participant = castParticipant(seed, presentColonists, castRoll, {
    day: state.day,
    featured: beatRepo.featuredHistory(db, gameId, state.day - 7, state.day),
  });
  if (!participant) {
    return { kind: 'reschedule', beatId: scheduled.id, nextTick: state.tick + 1 };
  }

  const memoriesByColonist = loadHotMemories(db, gameId, [participant.id], state.day);
  const brief = buildBeatBrief({
    beatId: scheduled.id,
    seed,
    state,
    participantIds: [participant.id],
    memoriesByColonist,
    diariesByColonist: loadDiaryContexts(db, gameId, [participant.id]),
    playerName,
  });

  return {
    kind: 'fire',
    beatId: scheduled.id,
    seedId: seed.id,
    participantId: participant.id,
    brief,
  };
}

/** Stage 2: persist the prepared beat decision inside the caller's tick transaction. */
export function persistPreparedBeat(
  db: Database.Database,
  gameId: number,
  state: SimState,
  prepared: PreparedBeatFiring,
): number | null {
  if (prepared.kind === 'none') return null;
  if (prepared.kind === 'reschedule') {
    beatRepo.updateBeatTick(db, prepared.beatId, prepared.nextTick);
    return null;
  }

  beatRepo.setBeatCast(db, prepared.beatId, [prepared.participantId], prepared.brief);
  appendJournal(db, gameId, [
    {
      day: state.day,
      tick: state.tick,
      type: 'beat_created',
      payload: {
        type: 'beat_created',
        beatId: prepared.beatId,
        seedId: prepared.seedId,
        participants: [prepared.participantId],
      },
    },
  ]);
  return prepared.beatId;
}

/** Stage 3: only after the tick transaction commits, start network-backed narration. */
export function startPreparedBeatNarration(
  db: Database.Database,
  gameId: number,
  prepared: PreparedBeatFiring,
  aiClient: AiClient,
): void {
  if (prepared.kind !== 'fire') return;
  const work = runBeatOpening(db, gameId, prepared.beatId, aiClient);
  trackBeatWork(prepared.beatId, work);
}

/** The async opening-narration work (docs/10: AI calls happen outside transactions). */
export async function runBeatOpening(
  db: Database.Database,
  gameId: number,
  beatId: number,
  aiClient: AiClient,
): Promise<void> {
  const beat = beatRepo.getBeat(db, beatId);
  if (!beat || !beat.brief) return;
  const brief = beat.brief as BeatBrief;

  const snapshot = loadGame(db, gameId);
  if (!snapshot) return;
  const presentIds = snapshot.colonists.filter((c) => c.present).map((c) => c.id);
  const allIds = snapshot.colonists.map((c) => c.id);
  const menuKeys = snapshot.menu.map((m) => m.key);

  const result = await narrateBeat(aiClient, brief, presentIds, allIds, menuKeys);

  // Re-read fresh state after the AI call returns (docs/10 discipline), then apply/journal
  // atomically in a follow-up transaction.
  const freshSnapshot = loadGame(db, gameId);
  if (!freshSnapshot) return;
  const freshState = snapshotToSimState(freshSnapshot);

  if (result.outcome === 'failed') {
    const commitFailure = db.transaction(() => {
      beatRepo.setBeatOpeningFailed(db, beatId);
      const [journalId] = appendJournal(db, gameId, [
        {
          day: freshState.day,
          tick: freshState.tick,
          type: 'ai_task_failed',
          payload: {
            type: 'ai_task_failed',
            task: 'narrate_beat',
            beatId,
            message: AI_RETRY_MESSAGE,
          },
        },
      ]);
      if (journalId === undefined)
        throw new Error('runBeatOpening: failure journal insert returned no id');
      appendAttemptLogs(db, {
        gameId,
        journalId,
        task: 'narrate_beat',
        attempts: result.attempts,
      });
    });
    commitFailure();
    return;
  }

  const applyResult = applyEffects(freshState, result.effects);

  const commit = db.transaction(() => {
    persistAppliedEffects(db, gameId, freshSnapshot, applyResult, beatId);
    beatRepo.setBeatOpening(db, beatId, result.narration, 'ai');
    appendValidationAudit(db, {
      gameId,
      day: freshState.day,
      tick: freshState.tick,
      beatId,
      report: result.report,
      attempts: result.attempts,
    });
    const [journalId] = appendJournal(db, gameId, [
      {
        day: freshState.day,
        tick: freshState.tick,
        type: 'beat_opened',
        payload: {
          type: 'beat_opened',
          beatId,
          narration: result.narration,
          source: 'ai',
        },
      },
    ]);
    if (journalId === undefined) throw new Error('runBeatOpening: journal insert returned no id');
    appendAttemptLogs(db, {
      gameId,
      journalId,
      task: 'narrate_beat',
      attempts: result.attempts,
    });
  });
  commit();
}

/** Explicitly retry an opening that exhausted its bounded automatic attempts. */
export function retryBeatNarration(
  db: Database.Database,
  gameId: number,
  aiClient: AiClient,
): ResolveRequestOutcome {
  if (getGameStatus(db, gameId) !== 'active') return { ok: false, reason: 'game is finished' };
  const beat = beatRepo.findLiveBeat(db, gameId);
  if (!beat || beat.status !== 'opening_failed') {
    return { ok: false, reason: 'no beat narration is awaiting retry' };
  }
  beatRepo.retryBeatOpening(db, beat.id);
  const work = runBeatOpening(db, gameId, beat.id, aiClient);
  trackBeatWork(beat.id, work);
  return { ok: true, beatId: beat.id };
}

export type ResolveRequestOutcome = { ok: true; beatId: number } | { ok: false; reason: string };

function beginResolution(
  db: Database.Database,
  gameId: number,
  playerText: string,
): ResolveRequestOutcome {
  if (getGameStatus(db, gameId) !== 'active') return { ok: false, reason: 'game is finished' };
  const beat = beatRepo.findLiveBeat(db, gameId);
  if (!beat || beat.status !== 'awaiting_input') {
    return { ok: false, reason: 'no beat is awaiting input' };
  }
  const snapshot = loadGame(db, gameId);
  if (!snapshot) return { ok: false, reason: 'game not found' };

  const commit = db.transaction(() => {
    beatRepo.setBeatResolving(db, beat.id, playerText);
    appendJournal(db, gameId, [
      {
        day: snapshot.day,
        tick: snapshot.tick,
        type: 'player_acted',
        payload: { type: 'player_acted', beatId: beat.id, text: playerText },
      },
    ]);
  });
  commit();

  return { ok: true, beatId: beat.id };
}

/** Player free-text resolution (docs/08 pipeline). Validates preconditions synchronously, then
 * kicks off the AI resolution asynchronously (tracked so a poll doesn't double-fire it). */
export function resolveBeat(
  db: Database.Database,
  gameId: number,
  playerText: string,
  aiClient: AiClient,
): ResolveRequestOutcome {
  const trimmed = playerText.trim();
  if (trimmed.length === 0) return { ok: false, reason: 'input is empty' };
  if (trimmed.length > PLAYER_INPUT_MAX_CHARS) {
    return { ok: false, reason: `input exceeds ${PLAYER_INPUT_MAX_CHARS} characters` };
  }

  const begun = beginResolution(db, gameId, trimmed);
  if (!begun.ok) return begun;

  const work = runBeatResolution(db, gameId, begun.beatId, trimmed, aiClient);
  trackBeatWork(begun.beatId, work);
  return begun;
}

/** Docs/07: the player may explicitly let a beat pass. It still requires AI-authored resolution. */
export function letItPass(
  db: Database.Database,
  gameId: number,
  aiClient: AiClient,
): ResolveRequestOutcome {
  const begun = beginResolution(db, gameId, LET_IT_PASS_INPUT);
  if (!begun.ok) return begun;

  const work = runBeatResolution(db, gameId, begun.beatId, LET_IT_PASS_INPUT, aiClient);
  trackBeatWork(begun.beatId, work);
  return begun;
}

/** The async resolution work, shared by resolveBeat and letItPass (docs/10 discipline). */
export async function runBeatResolution(
  db: Database.Database,
  gameId: number,
  beatId: number,
  playerText: string,
  aiClient: AiClient,
): Promise<void> {
  const beat = beatRepo.getBeat(db, beatId);
  if (!beat || !beat.brief) return;
  const brief = beat.brief as BeatBrief;

  const snapshot = loadGame(db, gameId);
  if (!snapshot) return;
  const presentIds = snapshot.colonists.filter((c) => c.present).map((c) => c.id);
  const allIds = snapshot.colonists.map((c) => c.id);
  const menuKeys = snapshot.menu.map((m) => m.key);

  const result = await resolvePlayerAction(
    aiClient,
    brief,
    playerText,
    presentIds,
    allIds,
    menuKeys,
  );

  const freshSnapshot = loadGame(db, gameId);
  if (!freshSnapshot) return;
  const freshState = snapshotToSimState(freshSnapshot);

  // A failed AI task reverts to awaiting_input with the attempted text retained. No effects or
  // substitute narration apply; the player decides when to retry.
  if (result.outcome === 'failed') {
    const commit = db.transaction(() => {
      beatRepo.revertBeatToAwaitingInput(db, beatId);
      const [journalId] = appendJournal(db, gameId, [
        {
          day: freshState.day,
          tick: freshState.tick,
          type: 'beat_resolution_failed',
          payload: { type: 'beat_resolution_failed', beatId, narration: AI_RETRY_MESSAGE },
        },
      ]);
      if (journalId === undefined)
        throw new Error('runBeatResolution: failure journal insert returned no id');
      appendAttemptLogs(db, {
        gameId,
        journalId,
        task: 'resolve_player_action',
        attempts: result.attempts,
      });
    });
    commit();
    return;
  }

  const applyResult = applyEffects(freshState, result.effects);

  const commit = db.transaction(() => {
    persistAppliedEffects(db, gameId, freshSnapshot, applyResult, beatId);
    beatRepo.setBeatResolved(db, beatId, {
      narration: result.narration,
      stance: result.stance ?? null,
      source: 'ai',
    });
    appendValidationAudit(db, {
      gameId,
      day: freshState.day,
      tick: freshState.tick,
      beatId,
      report: result.report,
      attempts: result.attempts,
    });
    const [journalId] = appendJournal(db, gameId, [
      {
        day: freshState.day,
        tick: freshState.tick,
        type: 'beat_resolved',
        payload: {
          type: 'beat_resolved',
          beatId,
          narration: result.narration,
          stance: result.stance ?? null,
          source: 'ai',
        },
      },
    ]);
    if (journalId === undefined)
      throw new Error('runBeatResolution: journal insert returned no id');
    appendAttemptLogs(db, {
      gameId,
      journalId,
      task: 'resolve_player_action',
      attempts: result.attempts,
    });
  });
  commit();
}

export function getPendingBeat(db: Database.Database, gameId: number): BeatRow | undefined {
  return beatRepo.findLiveBeat(db, gameId);
}

/**
 * Crash recovery (docs/11 startup integrity check): a beat stuck in `narrating` with nothing
 * tracked in this process retries lazily; one stuck in `resolving` reverts to `awaiting_input`.
 * An explicit `opening_failed` state never auto-retries and waits for player action.
 */
export function resumeStuckBeatIfNeeded(
  db: Database.Database,
  gameId: number,
  aiClient: AiClient,
): void {
  const beat = beatRepo.findLiveBeat(db, gameId);
  if (!beat) return;
  if (isBeatWorkInFlight(beat.id)) return;

  if (beat.status === 'narrating') {
    const work = runBeatOpening(db, gameId, beat.id, aiClient);
    trackBeatWork(beat.id, work);
  } else if (beat.status === 'resolving') {
    beatRepo.revertBeatToAwaitingInput(db, beat.id);
  }
}

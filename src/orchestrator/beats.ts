import type { AiClient } from '../ai/client.js';
import { cyclePick } from '../content/ambient.js';
import { UNPROMPTED_SEED, UNPROMPTED_SEED_ID } from '../content/beat-seeds.js';
import { FATIGUE_LINES } from '../content/fatigue.js';
import { SEED_RECENT_DAYS } from '../content/pacing.js';
import { PLAYER_INPUT_MAX_CHARS, TICKS_PER_EVENING } from '../content/tuning.js';
import {
  buildBeatBrief,
  type BeatBrief,
  type DiaryContext,
  type HotMemory,
} from '../narrator/brief.js';
import { matchNamedParticipants } from '../narrator/casting.js';
import {
  budgetForRoll,
  planTickBeat,
  type ScheduledBeatPlan,
  type SchedulerBeatClass,
} from '../narrator/scheduler.js';
import { narrateBeat, resolvePlayerAction } from '../narrator/tasks.js';
import { isBeatWorkInFlight, trackBeatWork } from './inFlight.js';
import { mergeStateIntoSnapshot, snapshotToSimState } from './stateMapping.js';
import type Database from 'better-sqlite3';
import { applyEffects } from '../sim/effects.js';
import { availableRelationshipSteps } from '../sim/relationships.js';
import { isPayday } from '../sim/economy.js';
import { rankHotMemories } from '../sim/memory.js';
import { UNPROMPTED_ACTIONS_PER_EVENING } from '../sim/tuning.js';
import { beginUnpromptedAction } from '../sim/unprompted.js';
import type { Rng } from '../sim/rng.js';
import type { SimJournalEntry, SimState } from '../sim/types.js';
import { journalPayload, type JournalPayload } from '../shared/journal.js';
import * as beatRepo from '../store/beatRepo.js';
import type { BeatRow } from '../store/beatRepo.js';
import { consumeFollowup, countLive, insertFollowup, listLive } from '../store/followupRepo.js';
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

// The beat lifecycle (docs/02/07/09, docs/11 tick protocol): scheduler -> casting -> async
// opening narration -> player resolution (or pass) -> resolved. AI calls happen OUTSIDE
// transactions (docs/10); every state-changing step still commits atomically.

const LET_IT_PASS_INPUT = '(The keeper lets the moment pass.)';
const AI_RETRY_MESSAGE =
  'AI did not return a valid response. Nothing was applied; this moment is preserved for retry.';

/**
 * Plans an evening (docs/07 Contract 3): one `'scheduler'` draw sets the beat budget, stored in
 * `tavern.beat_budget_today`. It creates no beat row. The caller owns the transaction and
 * persists the RNG position afterwards (this saves the snapshot with the post-draw position too,
 * so a lone call is still resumable).
 */
export function planEvening(db: Database.Database, gameId: number, _day: number, rng: Rng): number {
  const budget = budgetForRoll(rng.next('scheduler'));
  const snapshot = loadGame(db, gameId);
  if (!snapshot) throw new Error(`planEvening: no such game ${gameId}`);
  saveSnapshot(db, {
    ...snapshot,
    tavern: { ...snapshot.tavern, beatBudgetToday: budget },
    rngPositions: rng.positions(),
  });
  return budget;
}

/**
 * A `window` seed cast at the evening's last tick is downgraded to `autonomous`: no later tick
 * exists to close it (docs/07 Contract 1). Other modes pass through.
 */
export function effectiveBeatMode(mode: beatRepo.BeatMode, tick: number): beatRepo.BeatMode {
  return mode === 'window' && tick >= TICKS_PER_EVENING ? 'autonomous' : mode;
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
        createdDay: newSnapshot.day,
        sourceBeatId: beatId,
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

export type PlannedBeat =
  | { kind: 'none' }
  | {
      kind: 'fire';
      plan: ScheduledBeatPlan;
      /** Builds the stored brief once the beat row (and so its id) exists. */
      brief: (beatId: number) => BeatBrief;
    };

/**
 * Stage 1 of beat firing (docs/07 Contract 3): decide, with draws from the persisted `'scheduler'`
 * stream, whether this tick fires a beat. Reads only; `persistPlannedBeat` writes inside the
 * caller's tick transaction.
 */
export function planBeatForTick(
  db: Database.Database,
  gameId: number,
  state: SimState,
  rng: Rng,
  playerName: string,
  windowClosing = false,
): PlannedBeat {
  const fired = beatRepo.listFiredSchedulerBeats(db, gameId, state.day);
  const decision = planTickBeat(
    {
      day: state.day,
      tick: state.tick,
      windowClosing,
      budget: state.tavern.beatBudgetToday,
      firedToday: fired.map((b) => ({
        seedId: b.seedId,
        class: (b.class ?? 'colonist_player') as SchedulerBeatClass,
        mode: b.mode,
        tick: b.tick ?? 0,
      })),
      recentSeedIds: new Set(
        beatRepo.seedIdsFiredBetween(db, gameId, state.day - SEED_RECENT_DAYS, state.day - 1),
      ),
      followups: listLive(db, gameId),
      colonyEvent: null, // wired in Step 7, when the close rolls the day's event
      presentColonists: state.colonists.filter((c) => c.present),
      relationships: state.relationships,
      isPayday: isPayday(state.day),
      featured: beatRepo.featuredHistory(db, gameId, state.day - 7, state.day),
    },
    () => rng.next('scheduler'),
  );
  if (decision.kind === 'none') return decision;

  const memoriesByColonist = loadHotMemories(db, gameId, decision.participants, state.day);
  const diariesByColonist = loadDiaryContexts(db, gameId, decision.participants);
  return {
    kind: 'fire',
    plan: decision,
    brief: (beatId) =>
      buildBeatBrief({
        beatId,
        seed: { id: decision.seedId, class: decision.class, situation: decision.situation },
        state,
        participantIds: decision.participants,
        memoriesByColonist,
        diariesByColonist,
        playerName,
        availableSteps: (a, b) => availableRelationshipSteps(state, a, b),
      }),
  };
}

/**
 * Stage 2: inside the caller's tick transaction, insert the beat (`narrating`), journal
 * `beat_created`, and for a follow-up beat consume the follow-up and journal `followup_consumed`.
 * Returns the new beat id, or null when nothing fired.
 */
export function persistPlannedBeat(
  db: Database.Database,
  gameId: number,
  state: SimState,
  planned: PlannedBeat,
): number | null {
  if (planned.kind === 'none') return null;
  const { plan } = planned;
  const beatId = beatRepo.createBeat(db, {
    gameId,
    day: state.day,
    tick: state.tick,
    seedId: plan.seedId,
    class: plan.class,
    mode: plan.mode,
    participants: plan.participants,
    brief: planned.brief,
    followupId: plan.followupId,
  });
  const at = { day: state.day, tick: state.tick };
  const entries: { day: number; tick: number; type: string; payload: JournalPayload }[] = [
    {
      ...at,
      type: 'beat_created',
      payload: journalPayload.parse({
        type: 'beat_created',
        beatId,
        seedId: plan.seedId,
        participants: plan.participants,
        class: plan.class,
        mode: plan.mode,
      }),
    },
  ];
  if (plan.followupId !== null) {
    consumeFollowup(db, plan.followupId, beatId);
    entries.push({
      ...at,
      type: 'followup_consumed',
      payload: journalPayload.parse({
        type: 'followup_consumed',
        followupId: plan.followupId,
        beatId,
      }),
    });
  }
  appendJournal(db, gameId, entries);
  return beatId;
}

/** Stage 3: only after the tick transaction commits, start network-backed narration. */
export function startBeatNarration(
  db: Database.Database,
  gameId: number,
  beatId: number | null,
  aiClient: AiClient,
): void {
  if (beatId === null) return;
  trackBeatWork(beatId, runBeatOpening(db, gameId, beatId, aiClient));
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

  const result = await narrateBeat(
    aiClient,
    brief,
    presentIds,
    allIds,
    { currentDay: snapshot.day, liveFollowupCount: countLive(db, gameId) },
    menuKeys,
    { mode: beat.mode, phase: 'opening' },
  );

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
    // The mode decides where the beat goes next (docs/07): a decision waits for the keeper, a
    // window opens, an autonomous beat is already whole.
    if (beat.mode === 'autonomous') {
      beatRepo.setBeatAutonomousResolved(db, beatId, result.narration, 'ai');
    } else if (beat.mode === 'window') {
      beatRepo.setBeatWindowOpen(db, beatId, result.narration, 'ai');
    } else {
      beatRepo.setBeatOpening(db, beatId, result.narration, 'ai');
    }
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

/**
 * The async closing narration for a window the keeper let pass (docs/09 Contract 1): runs after
 * the advance tick committed, outside any transaction. Success resolves the beat with its effects
 * and a `beat_resolved` line (no stance); failure parks it in `closing_failed` for explicit retry.
 */
export async function runBeatClosing(
  db: Database.Database,
  gameId: number,
  beatId: number,
  aiClient: AiClient,
): Promise<void> {
  const beat = beatRepo.getBeat(db, beatId);
  if (!beat || !beat.brief || beat.status !== 'closing') return;
  const brief = beat.brief as BeatBrief;

  const snapshot = loadGame(db, gameId);
  if (!snapshot) return;
  const presentIds = snapshot.colonists.filter((c) => c.present).map((c) => c.id);
  const allIds = snapshot.colonists.map((c) => c.id);
  const menuKeys = snapshot.menu.map((m) => m.key);

  const result = await narrateBeat(
    aiClient,
    brief,
    presentIds,
    allIds,
    { currentDay: snapshot.day, liveFollowupCount: countLive(db, gameId) },
    menuKeys,
    { mode: 'window', phase: 'closing', openingNarration: beat.openingNarration },
  );

  const freshSnapshot = loadGame(db, gameId);
  if (!freshSnapshot) return;
  const freshState = snapshotToSimState(freshSnapshot);

  if (result.outcome === 'failed') {
    db.transaction(() => {
      beatRepo.setBeatClosingFailed(db, beatId);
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
        throw new Error('runBeatClosing: failure journal insert returned no id');
      appendAttemptLogs(db, {
        gameId,
        journalId,
        task: 'narrate_beat',
        attempts: result.attempts,
      });
    })();
    return;
  }

  const applyResult = applyEffects(freshState, result.effects);

  db.transaction(() => {
    persistAppliedEffects(db, gameId, freshSnapshot, applyResult, beatId);
    beatRepo.setBeatResolved(db, beatId, {
      narration: result.narration,
      stance: null,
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
          stance: null,
          source: 'ai',
        },
      },
    ]);
    if (journalId === undefined) throw new Error('runBeatClosing: journal insert returned no id');
    appendAttemptLogs(db, {
      gameId,
      journalId,
      task: 'narrate_beat',
      attempts: result.attempts,
    });
  })();
}

/** Explicitly retry an opening that exhausted its bounded automatic attempts. */
export function retryBeatNarration(
  db: Database.Database,
  gameId: number,
  aiClient: AiClient,
): ResolveRequestOutcome {
  if (getGameStatus(db, gameId) !== 'active') return { ok: false, reason: 'game is finished' };
  const beat = beatRepo.findLiveBeat(db, gameId);
  if (!beat || (beat.status !== 'opening_failed' && beat.status !== 'closing_failed')) {
    return { ok: false, reason: 'no beat narration is awaiting retry' };
  }
  let work: Promise<void>;
  if (beat.status === 'closing_failed') {
    beatRepo.retryBeatClosing(db, beat.id);
    work = runBeatClosing(db, gameId, beat.id, aiClient);
  } else {
    beatRepo.retryBeatOpening(db, beat.id);
    work = runBeatOpening(db, gameId, beat.id, aiClient);
  }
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
  // An unprompted action has no moment to let pass; the keeper withdraws it instead (docs/08).
  if (beatRepo.findLiveBeat(db, gameId)?.seedId === UNPROMPTED_SEED_ID) {
    return { ok: false, reason: 'use_withdraw' };
  }
  const begun = beginResolution(db, gameId, LET_IT_PASS_INPUT);
  if (!begun.ok) return begun;

  const work = runBeatResolution(db, gameId, begun.beatId, LET_IT_PASS_INPUT, aiClient);
  trackBeatWork(begun.beatId, work);
  return begun;
}

export type ActOutcome =
  | { ok: false; reason: 'game_finished' | 'evening_over' | 'beat_pending' }
  | {
      ok: true;
      outcome: 'resolving';
      beatId: number;
      entries: { id: number; day: number; tick: number; payload: JournalPayload }[];
    }
  | {
      ok: true;
      outcome: 'declined';
      entries: { id: number; day: number; tick: number; payload: JournalPayload }[];
    };

/**
 * An unprompted player action (docs/08, Phase 3 Contract 10). Allowed only in an active game's
 * evening before the last tick with no live beat. Within the soft cap it creates a beat and reuses
 * `runBeatResolution`; past it, it journals an authored fatigue line and makes no AI call. The
 * counter always advances and is persisted in the same transaction. `text` must already be
 * trimmed and validated (1..PLAYER_INPUT_MAX_CHARS) by the route's schema.
 */
export function actUnprompted(
  db: Database.Database,
  gameId: number,
  text: string,
  aiClient: AiClient,
): ActOutcome {
  const snapshot = loadGame(db, gameId);
  if (!snapshot || snapshot.status !== 'active') return { ok: false, reason: 'game_finished' };
  // An open window turns /act into an intervention, ahead of the unprompted path (docs/08).
  const openWindow = beatRepo.findOpenWindow(db, gameId);
  if (openWindow) return intervene(db, gameId, snapshot, openWindow, text, aiClient);
  if (snapshot.phase !== 'evening' || snapshot.tick >= TICKS_PER_EVENING) {
    return { ok: false, reason: 'evening_over' };
  }
  if (beatRepo.findLiveBeat(db, gameId)) return { ok: false, reason: 'beat_pending' };

  const begun = beginUnpromptedAction(snapshotToSimState(snapshot));
  const state = begun.state;
  const at = { day: snapshot.day, tick: snapshot.tick };

  const commit = db.transaction(() => {
    saveSnapshot(db, mergeStateIntoSnapshot(snapshot, state, snapshot.rngPositions));

    if (!begun.withinCap) {
      const line = cyclePick(
        FATIGUE_LINES,
        snapshot.seed,
        'fatigue',
        snapshot.day,
        state.tavern.unpromptedActionsToday - UNPROMPTED_ACTIONS_PER_EVENING - 1,
      );
      const payload = journalPayload.parse({
        type: 'unprompted_action_declined',
        text,
        line,
      });
      const [id] = appendJournal(db, gameId, [{ ...at, type: payload.type, payload }]);
      if (id === undefined) throw new Error('actUnprompted: journal insert returned no id');
      return { outcome: 'declined' as const, entries: [{ id, ...at, payload }] };
    }

    const participants = matchNamedParticipants(
      text,
      state.colonists.filter((c) => c.present),
    );
    const participantIds = participants.map((c) => c.id);
    const memoriesByColonist = loadHotMemories(db, gameId, participantIds, state.day);
    const diariesByColonist = loadDiaryContexts(db, gameId, participantIds);
    const beatId = beatRepo.createUnpromptedBeat(db, {
      gameId,
      ...at,
      participants: participantIds,
      playerInput: text,
      brief: (id) =>
        buildBeatBrief({
          beatId: id,
          seed: UNPROMPTED_SEED,
          state,
          participantIds,
          memoriesByColonist,
          diariesByColonist,
          playerName: snapshot.player.name,
          availableSteps: (a, b) => availableRelationshipSteps(state, a, b),
        }),
    });
    const payload = journalPayload.parse({ type: 'player_acted', beatId, text });
    const [id] = appendJournal(db, gameId, [{ ...at, type: payload.type, payload }]);
    if (id === undefined) throw new Error('actUnprompted: journal insert returned no id');
    return { outcome: 'resolving' as const, beatId, entries: [{ id, ...at, payload }] };
  });
  const result = commit();

  if (result.outcome === 'declined') return { ok: true, ...result };
  const work = runBeatResolution(db, gameId, result.beatId, text, aiClient);
  trackBeatWork(result.beatId, work);
  return { ok: true, ...result };
}

/**
 * The keeper steps into an open window (docs/08, docs/09 Contract 1). One transaction moves the
 * beat to `resolving`, stores the input, and journals `player_acted`; the ordinary resolution
 * then runs with the window beat's brief. It never touches `unprompted_actions_today`, so it is
 * never declined by the soft cap: it answers a scheduled beat the pacing budget already bounds.
 */
function intervene(
  db: Database.Database,
  gameId: number,
  snapshot: GameSnapshot,
  window: BeatRow,
  text: string,
  aiClient: AiClient,
): ActOutcome {
  const at = { day: snapshot.day, tick: snapshot.tick };
  const entries = db.transaction(() => {
    if (!beatRepo.setWindowBeatResolving(db, window.id, text)) return null;
    const payload = journalPayload.parse({ type: 'player_acted', beatId: window.id, text });
    const [id] = appendJournal(db, gameId, [{ ...at, type: payload.type, payload }]);
    if (id === undefined) throw new Error('intervene: journal insert returned no id');
    return [{ id, ...at, payload }];
  })();
  if (!entries) return { ok: false, reason: 'beat_pending' };
  const work = runBeatResolution(db, gameId, window.id, text, aiClient);
  trackBeatWork(window.id, work);
  return { ok: true, outcome: 'resolving', beatId: window.id, entries };
}

/** Withdraw a failed unprompted action (docs/08): no AI call, the counter is not refunded. */
export function withdrawUnprompted(db: Database.Database, gameId: number): ResolveRequestOutcome {
  if (getGameStatus(db, gameId) !== 'active') return { ok: false, reason: 'game is finished' };
  const beat = beatRepo.findLiveBeat(db, gameId);
  if (!beat || beat.seedId !== UNPROMPTED_SEED_ID || beat.status !== 'awaiting_input') {
    return { ok: false, reason: 'no unprompted action is awaiting a retry' };
  }
  const snapshot = loadGame(db, gameId);
  if (!snapshot) return { ok: false, reason: 'game not found' };
  db.transaction(() => {
    beatRepo.expireBeat(db, beat.id);
    appendJournal(db, gameId, [
      {
        day: snapshot.day,
        tick: snapshot.tick,
        type: 'unprompted_action_withdrawn',
        payload: { type: 'unprompted_action_withdrawn', beatId: beat.id },
      },
    ]);
  })();
  return { ok: true, beatId: beat.id };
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
    { currentDay: snapshot.day, liveFollowupCount: countLive(db, gameId) },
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

/**
 * The beat the player should see: the live (blocking) beat if there is one, otherwise the open
 * window. Callers that need "does something block advance?" use `beatRepo.findLiveBeat`.
 */
export function getPendingBeat(db: Database.Database, gameId: number): BeatRow | undefined {
  return beatRepo.findLiveBeat(db, gameId) ?? beatRepo.findOpenWindow(db, gameId);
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
  } else if (beat.status === 'closing') {
    const work = runBeatClosing(db, gameId, beat.id, aiClient);
    trackBeatWork(beat.id, work);
  } else if (beat.status === 'resolving') {
    beatRepo.revertBeatToAwaitingInput(db, beat.id);
  }
}

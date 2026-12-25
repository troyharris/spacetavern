import type { AiClient, AttemptRecord } from '../ai/client.js';
import { WORLD_BIBLE } from '../content/world-bible.js';
import type { SimEffect } from '../sim/effects.js';
import {
  COMPRESS_DIARY_JSON_SCHEMA,
  DAILY_SUMMARY_JSON_SCHEMA,
  GENERATE_COLONIST_JSON_SCHEMA,
  NARRATE_BEAT_JSON_SCHEMA,
  RESOLVE_PLAYER_ACTION_JSON_SCHEMA,
  type Stance,
} from '../shared/effects.js';
import { renderBeatPrompt, type BeatBrief } from './brief.js';
import {
  castBatchSystemPrompt,
  castBatchUserPrompt,
  validateCastBatch,
  type CastBatchRequest,
  type ValidatedBatchColonist,
} from './castBatch.js';
import {
  compressDiarySystemPrompt,
  compressDiaryUserPrompt,
  dailySummarySystemPrompt,
  dailySummaryUserPrompt,
  validateCompressDiary,
  validateDailySummary,
  type AcceptedDiaryLine,
  type CompressDiaryRequest,
  type DiaryColonistRef,
  type OpenThread,
  type RejectedDiaryLine,
} from './diary.js';
import {
  validateAiResponse,
  type FollowupContext,
  type ValidationContext,
  type ValidationReport,
} from './validate.js';

// The three slice AI tasks (docs/09 task table): narrate_beat, resolve_player_action,
// daily_summary. Each builds {system, user, jsonSchema}, wraps Chunk 2's validator as the ai
// client's `validate` callback, and returns either a validated AI result or an explicit failure.
// Callers persist failures for a bounded, player-triggered retry; narrator never invents substitute
// prose when the model is unavailable.

export type TaskResult =
  | {
      outcome: 'ok';
      narration: string;
      stance?: Stance;
      effects: SimEffect[];
      report: ValidationReport;
      model: string;
      latencyMs: number;
      requestSystem: string;
      requestUser: string;
      /** Raw attempt records (docs/13 layer 4: first-pass vs after-retry validity). */
      attempts: AttemptRecord[];
    }
  | {
      outcome: 'failed';
      requestSystem: string;
      requestUser: string;
      attempts: AttemptRecord[];
    };

type ValidatedOutcome =
  | {
      outcome: 'ok';
      narration: string;
      stance?: Stance;
      effects: SimEffect[];
      report: ValidationReport;
      model: string;
      latencyMs: number;
      attempts: AttemptRecord[];
    }
  | { outcome: 'failed'; attempts: AttemptRecord[] };

async function runValidatedTask(
  client: AiClient,
  task: string,
  system: string,
  user: string,
  jsonSchema: object,
  ctx: ValidationContext,
): Promise<ValidatedOutcome> {
  const result = await client.completeTask({
    task,
    system,
    user,
    jsonSchema,
    validate: (text) => {
      const v = validateAiResponse(text, ctx);
      return v.outcome === 'ok'
        ? { ok: true, validationReport: v.report }
        : {
            ok: false,
            errorReport: v.report.failReason ?? 'validation failed',
            validationReport: v.report,
          };
    },
  });
  if (result.outcome !== 'ok') return { outcome: result.outcome, attempts: result.attempts };

  // Re-parse to recover the structured data — the client's `validate` callback only reports a
  // boolean + error text (docs/11: ai/ knows nothing about the game's effect shapes).
  const v = validateAiResponse(result.text, ctx);
  if (v.outcome !== 'ok') return { outcome: 'failed', attempts: result.attempts }; // defensive; validate() already confirmed this parses
  return {
    outcome: 'ok',
    narration: v.narration,
    stance: v.stance,
    effects: v.effects,
    report: v.report,
    model: result.model,
    latencyMs: result.latencyMs,
    attempts: result.attempts,
  };
}

const beatBriefText = renderBeatPrompt;

export async function narrateBeat(
  client: AiClient,
  brief: BeatBrief,
  presentColonistIds: number[],
  allColonistIds: number[],
  followups: FollowupContext,
  menuItemKeys?: string[],
): Promise<TaskResult> {
  const system = `${WORLD_BIBLE}\n\nTask: narrate_beat — write the opening of a beat. Address the keeper directly, present tense, and end mid-moment, awaiting their response. Do not resolve it.`;
  const user = beatBriefText(brief);
  const ctx: ValidationContext = {
    task: 'narrate_beat',
    presentColonistIds,
    allColonistIds,
    participants: brief.participants,
    currentDay: followups.currentDay,
    liveFollowupCount: followups.liveFollowupCount,
    ...(menuItemKeys !== undefined ? { menuItemKeys } : {}),
  };

  const validated = await runValidatedTask(
    client,
    'narrate_beat',
    system,
    user,
    NARRATE_BEAT_JSON_SCHEMA,
    ctx,
  );
  if (validated.outcome === 'ok') {
    return {
      outcome: 'ok',
      narration: validated.narration,
      effects: validated.effects,
      report: validated.report,
      model: validated.model,
      latencyMs: validated.latencyMs,
      requestSystem: system,
      requestUser: user,
      attempts: validated.attempts,
    };
  }
  return {
    outcome: 'failed',
    requestSystem: system,
    requestUser: user,
    attempts: validated.attempts,
  };
}

export async function resolvePlayerAction(
  client: AiClient,
  brief: BeatBrief,
  playerText: string,
  presentColonistIds: number[],
  allColonistIds: number[],
  followups: FollowupContext,
  menuItemKeys?: string[],
): Promise<TaskResult> {
  const system = `${WORLD_BIBLE}\n\nTask: resolve_player_action — the keeper has responded to the beat below. Interpret their input, narrate what happens, and classify your narration with a "stance" (played/reframed/deflected per the deflection policy above). This is the keeper's only response turn for this beat. End on a settled reaction or consequence and return control to the passage of time. Never ask what the keeper does next, say that anyone awaits their response, offer another choice, or otherwise invite a second response. Resolve the beat completely.`;
  const user = `${beatBriefText(brief)}\n\nThe keeper says/does: "${playerText}"`;
  const ctx: ValidationContext = {
    task: 'resolve_player_action',
    presentColonistIds,
    allColonistIds,
    participants: brief.participants,
    currentDay: followups.currentDay,
    liveFollowupCount: followups.liveFollowupCount,
    ...(menuItemKeys !== undefined ? { menuItemKeys } : {}),
  };

  const validated = await runValidatedTask(
    client,
    'resolve_player_action',
    system,
    user,
    RESOLVE_PLAYER_ACTION_JSON_SCHEMA,
    ctx,
  );
  if (validated.outcome === 'ok') {
    return {
      outcome: 'ok',
      narration: validated.narration,
      stance: validated.stance,
      effects: validated.effects,
      report: validated.report,
      model: validated.model,
      latencyMs: validated.latencyMs,
      requestSystem: system,
      requestUser: user,
      attempts: validated.attempts,
    };
  }
  return {
    outcome: 'failed',
    requestSystem: system,
    requestUser: user,
    attempts: validated.attempts,
  };
}

export type DailySummaryTaskResult =
  | {
      outcome: 'ok';
      narration: string;
      effects: [];
      diaryLines: AcceptedDiaryLine[];
      rejectedDiaryLines: RejectedDiaryLine[];
      model: string;
      latencyMs: number;
      requestSystem: string;
      requestUser: string;
      attempts: AttemptRecord[];
    }
  | { outcome: 'failed'; requestSystem: string; requestUser: string; attempts: AttemptRecord[] };

/** daily_summary (docs/09 Contract 6): narration plus validated private diary lines. */
export async function dailySummary(
  client: AiClient,
  daySlice: string,
  diaryColonists: readonly DiaryColonistRef[] = [],
  liveFollowups: readonly OpenThread[] = [],
): Promise<DailySummaryTaskResult> {
  const system = dailySummarySystemPrompt();
  const user = dailySummaryUserPrompt(daySlice, diaryColonists, liveFollowups);

  const result = await client.completeTask({
    task: 'daily_summary',
    system,
    user,
    jsonSchema: DAILY_SUMMARY_JSON_SCHEMA,
    validate: (text) => {
      const v = validateDailySummary(text, diaryColonists);
      return v.outcome === 'ok'
        ? { ok: true }
        : { ok: false, errorReport: v.reason, validationReport: { failReason: v.reason } };
    },
  });
  const validated =
    result.outcome === 'ok' ? validateDailySummary(result.text, diaryColonists) : null;
  if (result.outcome !== 'ok' || validated?.outcome !== 'ok') {
    return {
      outcome: 'failed',
      requestSystem: system,
      requestUser: user,
      attempts: result.attempts,
    };
  }
  return {
    outcome: 'ok',
    narration: validated.narration,
    effects: [],
    diaryLines: validated.lines,
    rejectedDiaryLines: validated.rejected,
    model: result.model,
    latencyMs: result.latencyMs,
    requestSystem: system,
    requestUser: user,
    attempts: result.attempts,
  };
}

export type CompressDiaryTaskResult =
  | {
      outcome: 'ok';
      opening: string;
      model: string;
      latencyMs: number;
      attempts: AttemptRecord[];
    }
  | { outcome: 'failed'; attempts: AttemptRecord[] };

/** compress_diary (docs/09 Contract 6): background maintenance; failure never touches the story. */
export async function compressDiary(
  client: AiClient,
  request: CompressDiaryRequest,
): Promise<CompressDiaryTaskResult> {
  const result = await client.completeTask({
    task: 'compress_diary',
    system: compressDiarySystemPrompt(),
    user: compressDiaryUserPrompt(request),
    jsonSchema: COMPRESS_DIARY_JSON_SCHEMA,
    validate: (text) => {
      const v = validateCompressDiary(text);
      return v.outcome === 'ok'
        ? { ok: true }
        : { ok: false, errorReport: v.reason, validationReport: { failReason: v.reason } };
    },
  });
  const validated = result.outcome === 'ok' ? validateCompressDiary(result.text) : null;
  if (result.outcome !== 'ok' || validated?.outcome !== 'ok') {
    return { outcome: 'failed', attempts: result.attempts };
  }
  return {
    outcome: 'ok',
    opening: validated.opening,
    model: result.model,
    latencyMs: result.latencyMs,
    attempts: result.attempts,
  };
}

export type CastBatchTaskResult =
  | {
      outcome: 'ok';
      colonists: ValidatedBatchColonist[];
      model: string;
      latencyMs: number;
      requestSystem: string;
      requestUser: string;
      attempts: AttemptRecord[];
    }
  | { outcome: 'failed'; requestSystem: string; requestUser: string; attempts: AttemptRecord[] };

/** generate_colonist (docs/09 Contract 8): one batch of 5. The ordinary retry ladder applies;
 * after it the caller marks the batch failed and waits for an explicit retry. */
export async function generateColonistBatch(
  client: AiClient,
  request: CastBatchRequest,
): Promise<CastBatchTaskResult> {
  const system = castBatchSystemPrompt();
  const user = castBatchUserPrompt(request);
  const ctx = { playerName: request.playerName, takenNames: request.takenNames };

  const result = await client.completeTask({
    task: 'generate_colonist',
    system,
    user,
    jsonSchema: GENERATE_COLONIST_JSON_SCHEMA,
    validate: (text) => {
      const v = validateCastBatch(text, ctx);
      return v.outcome === 'ok'
        ? { ok: true }
        : { ok: false, errorReport: v.reason, validationReport: { failReason: v.reason } };
    },
  });
  if (result.outcome !== 'ok') {
    return {
      outcome: 'failed',
      requestSystem: system,
      requestUser: user,
      attempts: result.attempts,
    };
  }
  const validated = validateCastBatch(result.text, ctx);
  if (validated.outcome !== 'ok') {
    return {
      outcome: 'failed',
      requestSystem: system,
      requestUser: user,
      attempts: result.attempts,
    };
  }
  return {
    outcome: 'ok',
    colonists: validated.colonists,
    model: result.model,
    latencyMs: result.latencyMs,
    requestSystem: system,
    requestUser: user,
    attempts: result.attempts,
  };
}

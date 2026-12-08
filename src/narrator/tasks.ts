import type { AiClient, AttemptRecord } from '../ai/client.js';
import { CURRENCY_NAME } from '../content/tuning.js';
import { WORLD_BIBLE } from '../content/world-bible.js';
import type { SimEffect } from '../sim/effects.js';
import {
  DAILY_SUMMARY_JSON_SCHEMA,
  NARRATE_BEAT_JSON_SCHEMA,
  RESOLVE_PLAYER_ACTION_JSON_SCHEMA,
  type Stance,
} from '../shared/effects.js';
import type { BeatBrief } from './brief.js';
import { validateAiResponse, type ValidationContext, type ValidationReport } from './validate.js';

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

function beatBriefText(brief: BeatBrief): string {
  const occupants = brief.roomOccupants.length
    ? brief.roomOccupants
        .map(
          (occupant) =>
            `- id ${occupant.id}: ${occupant.name} (${occupant.job}), mood ${occupant.mood}, intoxication ${occupant.intoxication}`,
        )
        .join('\n')
    : '- (the room is empty)';
  return [
    `Situation: ${brief.situation}`,
    `Sim facts:\n${brief.simFacts.map((f) => `- ${f}`).join('\n')}`,
    `Room occupants and valid witness IDs:\n${occupants}`,
    `Hot context:\n${brief.hotContext}`,
    `Effect budget: at most ${brief.effectBudget.maxTotal} total effects and at most ${brief.effectBudget.maxMemoriesPerColonist} add_memory effects per colonist. Deflected actions must have zero effects.`,
    `Currency is "${CURRENCY_NAME}".`,
  ].join('\n\n');
}

export async function narrateBeat(
  client: AiClient,
  brief: BeatBrief,
  presentColonistIds: number[],
  allColonistIds: number[],
  menuItemKeys?: string[],
): Promise<TaskResult> {
  const system = `${WORLD_BIBLE}\n\nTask: narrate_beat — write the opening of a beat. Address the keeper directly, present tense, and end mid-moment, awaiting their response. Do not resolve it.`;
  const user = beatBriefText(brief);
  const ctx: ValidationContext = {
    task: 'narrate_beat',
    presentColonistIds,
    allColonistIds,
    participants: brief.participants,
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
  menuItemKeys?: string[],
): Promise<TaskResult> {
  const system = `${WORLD_BIBLE}\n\nTask: resolve_player_action — the keeper has responded to the beat below. Interpret their input, narrate what happens, and classify your narration with a "stance" (played/reframed/deflected per the deflection policy above). This is the keeper's only response turn for this beat. End on a settled reaction or consequence and return control to the passage of time. Never ask what the keeper does next, say that anyone awaits their response, offer another choice, or otherwise invite a second response. Resolve the beat completely.`;
  const user = `${beatBriefText(brief)}\n\nThe keeper says/does: "${playerText}"`;
  const ctx: ValidationContext = {
    task: 'resolve_player_action',
    presentColonistIds,
    allColonistIds,
    participants: brief.participants,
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

export async function dailySummary(client: AiClient, daySlice: string): Promise<TaskResult> {
  const system = `${WORLD_BIBLE}\n\nTask: daily_summary — write a short in-fiction recap of the day below, styled as a page from the tavern-keeper's log. No effects; this task never changes state, only tells what already happened.`;
  const user = `Today's journal:\n${daySlice}`;
  const ctx: ValidationContext = {
    task: 'daily_summary',
    presentColonistIds: [],
    allColonistIds: [],
    participants: [],
  };

  const validated = await runValidatedTask(
    client,
    'daily_summary',
    system,
    user,
    DAILY_SUMMARY_JSON_SCHEMA,
    ctx,
  );
  if (validated.outcome === 'ok') {
    return {
      outcome: 'ok',
      narration: validated.narration,
      effects: [],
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

import type { SimEffect } from '../sim/effects.js';
import { PLAYER_ID } from '../shared/constants.js';
import {
  aiResponseEnvelopeShape,
  effectSchema,
  EFFECTS_VERSION,
  INVENTORY_DELTA_CAP,
  MAX_EFFECTS_PER_RESPONSE,
  MAX_MEMORIES_PER_COLONIST_PER_RESPONSE,
  MONEY_DELTA_COLONIST_CAP,
  MONEY_DELTA_TAVERN_CAP,
  MOOD_DELTA_CAP,
  RELATIONSHIP_DELTA_CAP,
  REPUTATION_DELTA_CAP,
  type Effect,
  type Stance,
} from '../shared/effects.js';

// The validation ladder (docs/09 steps 1-4): parse -> schema -> rules -> clamp/reject. Converts
// a raw AI response string into either a validated result ready for the sim reducer, or a
// structured failure report. narrator/ is the only module that both imports shared/ (for the
// effect vocabulary) and sim/ *types* (docs/11) — this file is where the two boundaries meet.

export { EFFECTS_VERSION };

export interface ValidationContext {
  task: string;
  presentColonistIds: number[];
  allColonistIds: number[];
  /** Beat participants (docs/09 rule: referenced colonists must be present *or* a participant). */
  participants: number[];
  /** Menu item keys; when supplied, inventory_delta on any other item is dropped. */
  menuItemKeys?: string[];
  /** The current game day; `schedule_followup` days clamp relative to it (docs/09). */
  currentDay: number;
  /** Follow-ups currently `live`, before this response (cap `FOLLOWUP_LIVE_CAP`). */
  liveFollowupCount: number;
  /** Beat mode (docs/07); omitted means `decision`. */
  mode?: 'decision' | 'autonomous' | 'window';
  /** Which narration this is; omitted means `opening` for narrate_beat. */
  phase?: 'opening' | 'closing' | 'resolution';
}

export type FollowupContext = Pick<ValidationContext, 'currentDay' | 'liveFollowupCount'>;

export const FOLLOWUP_LIVE_CAP = 5;
const FOLLOWUP_MAX_PARTICIPANTS = 3;
const FOLLOWUP_EARLIEST_MAX_AHEAD = 14;
const FOLLOWUP_DEFAULT_WINDOW = 7;
const FOLLOWUP_MAX_WINDOW = 14;

export interface ClampRecord {
  effectIndex: number;
  field: string;
  from: number;
  to: number;
}

export interface DropRecord {
  effectIndex: number;
  reason: string;
}

export interface ValidationReport {
  clamps: ClampRecord[];
  drops: DropRecord[];
  failReason?: string;
}

export type ValidationResult =
  | {
      outcome: 'ok';
      narration: string;
      stance?: Stance;
      effects: SimEffect[];
      report: ValidationReport;
    }
  | { outcome: 'failed'; report: ValidationReport };

function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenceMatch = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(trimmed);
  return fenceMatch ? fenceMatch[1]!.trim() : trimmed;
}

// One-shot beat resolutions must give control back to the tick loop, not counterfeit a second
// response turn that the UI cannot accept (docs/08). This intentionally catches only explicit
// invitations; questions inside colonist dialogue are not rejected wholesale.
const OPEN_RESOLUTION_PATTERNS = [
  /\bawaits? (?:your|the keeper(?:'s)?) (?:answer|reply|response)\b/i,
  /\bwaits? (?:for|on) (?:your|the keeper(?:'s)?) (?:answer|reply|response)\b/i,
  /\bwaits? to see what you (?:do|say)\b/i,
  /\bwhat do you (?:do|say)\b/i,
  /\bhow do you respond\b/i,
  /\bthe choice is yours\b/i,
];

export function resolutionNarrationLeavesBeatOpen(narration: string): boolean {
  return OPEN_RESOLUTION_PATTERNS.some((pattern) => pattern.test(narration));
}

/** Colonist ids that must exist (docs/09 rule: "referenced colonists exist"). PLAYER_ID always passes. */
function mustExistRefs(effect: Effect): number[] {
  switch (effect.type) {
    case 'relationship_delta':
    case 'relationship_step':
    case 'update_relationship_note':
      return [effect.source, effect.target];
    case 'mood_delta':
    case 'add_memory':
    case 'update_bio_fact':
    case 'colonist_leaves_tavern':
      return [effect.colonistId];
    case 'money_delta':
      return effect.colonistId !== null ? [effect.colonistId] : [];
    case 'schedule_followup':
      return effect.participants;
    case 'inventory_delta':
    case 'reputation_delta':
      return [];
  }
}

/**
 * Colonist ids that must additionally be present or a beat participant — narrower than
 * `mustExistRefs`: only the effect types that directly touch a colonist mid-beat (docs/09 rule).
 */
function mustBePresentRefs(effect: Effect): number[] {
  switch (effect.type) {
    case 'relationship_delta':
      return [effect.source, effect.target];
    case 'mood_delta':
    case 'add_memory':
    case 'colonist_leaves_tavern':
      return [effect.colonistId];
    default:
      return [];
  }
}

function amountCap(effect: Effect): number | null {
  switch (effect.type) {
    case 'relationship_delta':
      return RELATIONSHIP_DELTA_CAP;
    case 'mood_delta':
      return MOOD_DELTA_CAP;
    case 'money_delta':
      return effect.entity === 'tavern' ? MONEY_DELTA_TAVERN_CAP : MONEY_DELTA_COLONIST_CAP;
    case 'inventory_delta':
      return INVENTORY_DELTA_CAP;
    case 'reputation_delta':
      return REPUTATION_DELTA_CAP;
    default:
      return null;
  }
}

/** docs/09 step 4: numeric overruns clamp, they never reject the effect. */
function clampEffectAmount(effect: Effect, effectIndex: number, clamps: ClampRecord[]): Effect {
  const cap = amountCap(effect);
  if (cap === null) return effect;
  // Every effect type with a cap has a numeric `amount` field — narrowed by `cap !== null`.
  const amount = (effect as Extract<Effect, { amount: number }>).amount;
  const clamped = Math.min(cap, Math.max(-cap, amount));
  if (clamped !== amount) {
    clamps.push({ effectIndex, field: 'amount', from: amount, to: clamped });
  }
  return { ...effect, amount: clamped } as Effect;
}

/**
 * docs/09: `earliestDay` clamps to [today+1, today+14]; a null `expiresDay` becomes
 * earliestDay+7, then clamps to [earliestDay, earliestDay+14]. Only real clamps are recorded.
 */
function clampFollowupDays(
  effect: Extract<Effect, { type: 'schedule_followup' }>,
  effectIndex: number,
  currentDay: number,
  clamps: ClampRecord[],
): Effect {
  const earliestDay = Math.min(
    currentDay + FOLLOWUP_EARLIEST_MAX_AHEAD,
    Math.max(currentDay + 1, effect.earliestDay),
  );
  if (earliestDay !== effect.earliestDay) {
    clamps.push({ effectIndex, field: 'earliestDay', from: effect.earliestDay, to: earliestDay });
  }
  const requested = effect.expiresDay ?? earliestDay + FOLLOWUP_DEFAULT_WINDOW;
  const expiresDay = Math.min(earliestDay + FOLLOWUP_MAX_WINDOW, Math.max(earliestDay, requested));
  if (effect.expiresDay !== null && expiresDay !== effect.expiresDay) {
    clamps.push({ effectIndex, field: 'expiresDay', from: effect.expiresDay, to: expiresDay });
  }
  return { ...effect, earliestDay, expiresDay };
}

/** Field-for-field translation to the sim-owned mirror type (docs/11: narrator imports sim types only). */
function toSimEffect(effect: Effect): SimEffect {
  switch (effect.type) {
    case 'relationship_delta':
      return {
        type: 'relationship_delta',
        source: effect.source,
        target: effect.target,
        dimension: effect.dimension,
        amount: effect.amount,
      };
    case 'mood_delta':
      return { type: 'mood_delta', colonistId: effect.colonistId, amount: effect.amount };
    case 'add_memory':
      return {
        type: 'add_memory',
        colonistId: effect.colonistId,
        text: effect.text,
        importance: effect.importance,
        tags: effect.tags,
      };
    case 'update_bio_fact':
      return {
        type: 'update_bio_fact',
        colonistId: effect.colonistId,
        op: effect.op,
        text: effect.text,
      };
    case 'update_relationship_note':
      return {
        type: 'update_relationship_note',
        source: effect.source,
        target: effect.target,
        text: effect.text,
      };
    case 'colonist_leaves_tavern':
      return { type: 'colonist_leaves_tavern', colonistId: effect.colonistId };
    case 'money_delta':
      return {
        type: 'money_delta',
        entity: effect.entity,
        colonistId: effect.colonistId,
        amount: effect.amount,
      };
    case 'inventory_delta':
      return { type: 'inventory_delta', itemKey: effect.itemKey, amount: effect.amount };
    case 'reputation_delta':
      return { type: 'reputation_delta', amount: effect.amount };
    case 'relationship_step':
      return {
        type: 'relationship_step',
        source: effect.source,
        target: effect.target,
        step: effect.step,
      };
    case 'schedule_followup':
      return {
        type: 'schedule_followup',
        hint: effect.hint,
        participants: effect.participants,
        earliestDay: effect.earliestDay,
        expiresDay: effect.expiresDay,
      };
  }
}

export function validateAiResponse(raw: string, ctx: ValidationContext): ValidationResult {
  const clamps: ClampRecord[] = [];
  const drops: DropRecord[] = [];

  // Step 1: Parse.
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(stripCodeFences(raw));
  } catch {
    return {
      outcome: 'failed',
      report: { clamps, drops, failReason: 'response was not valid JSON' },
    };
  }

  // Step 2: Schema (envelope shape — narration/stance/followupHint). A malformed envelope
  // can't be salvaged effect-by-effect, so it fails the whole response.
  const envelopeParsed = aiResponseEnvelopeShape.safeParse(parsedJson);
  if (!envelopeParsed.success) {
    const failReason = envelopeParsed.error.issues.map((issue) => issue.message).join('; ');
    return { outcome: 'failed', report: { clamps, drops, failReason } };
  }
  const envelope = envelopeParsed.data;
  const rawEffects = envelope.effects;

  if (ctx.task === 'resolve_player_action' && envelope.stance === undefined) {
    return {
      outcome: 'failed',
      report: { clamps, drops, failReason: 'stance is required for resolve_player_action' },
    };
  }

  if (
    ctx.task === 'resolve_player_action' &&
    resolutionNarrationLeavesBeatOpen(envelope.narration)
  ) {
    return {
      outcome: 'failed',
      report: {
        clamps,
        drops,
        failReason:
          'resolution narration invites another player response; close the beat and return control to the tick loop',
      },
    };
  }

  // Every narrate_beat variant except a decision opening must settle: it may not invite the keeper
  // to respond (docs/09 Contract 1).
  if (
    ctx.task === 'narrate_beat' &&
    !((ctx.mode ?? 'decision') === 'decision' && (ctx.phase ?? 'opening') === 'opening') &&
    resolutionNarrationLeavesBeatOpen(envelope.narration)
  ) {
    return {
      outcome: 'failed',
      report: {
        clamps,
        drops,
        failReason:
          'narration invites a response from the keeper; settle the moment instead of leaving it open',
      },
    };
  }

  const deflected = ctx.task === 'resolve_player_action' && envelope.stance === 'deflected';
  if (deflected) {
    rawEffects.forEach((_, index) =>
      drops.push({ effectIndex: index, reason: 'deflected responses cannot apply effects' }),
    );
  }

  // daily_summary must never propose effects (docs/09 task table); drop them all rather than
  // failing the response — the narration is still usable.
  if (ctx.task === 'daily_summary') {
    rawEffects.forEach((_, index) =>
      drops.push({ effectIndex: index, reason: 'daily_summary must not propose effects' }),
    );
  }

  // Step 2 (per-effect) + Step 3 (rules): parse each proposed effect individually so one bad
  // effect drops alone, not the whole array; then check colonist references.
  const afterRules: { index: number; effect: Effect }[] = [];
  if (ctx.task !== 'daily_summary' && !deflected) {
    rawEffects.forEach((rawEffect, index) => {
      const parsed = effectSchema.safeParse(rawEffect);
      if (!parsed.success) {
        drops.push({
          effectIndex: index,
          reason: `schema: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
        });
        return;
      }
      const effect = parsed.data;

      if (effect.type === 'schedule_followup') {
        const ids = effect.participants;
        const unique = new Set(ids).size === ids.length;
        if (
          ids.length < 1 ||
          ids.length > FOLLOWUP_MAX_PARTICIPANTS ||
          !unique ||
          !ids.some((id) => id !== PLAYER_ID)
        ) {
          drops.push({
            effectIndex: index,
            reason:
              'schedule_followup participants must be 1-3 unique ids with at least one colonist',
          });
          return;
        }
      }

      if (effect.type === 'relationship_step') {
        if (effect.source === effect.target) {
          drops.push({
            effectIndex: index,
            reason: 'relationship_step source and target must differ',
          });
          return;
        }
        if (effect.source === PLAYER_ID && effect.target === PLAYER_ID) {
          drops.push({
            effectIndex: index,
            reason: 'relationship_step needs at least one colonist',
          });
          return;
        }
        if (
          (effect.source === PLAYER_ID || effect.target === PLAYER_ID) &&
          ctx.task !== 'resolve_player_action'
        ) {
          drops.push({ effectIndex: index, reason: 'step_requires_keeper_action' });
          return;
        }
      }

      for (const id of mustExistRefs(effect)) {
        if (id === PLAYER_ID) continue;
        if (!ctx.allColonistIds.includes(id)) {
          drops.push({ effectIndex: index, reason: `unknown colonist id ${id}` });
          return;
        }
      }

      if (
        effect.type === 'money_delta' &&
        effect.entity === 'colonist' &&
        effect.colonistId === null
      ) {
        drops.push({ effectIndex: index, reason: 'money_delta on a colonist requires colonistId' });
        return;
      }

      if (
        effect.type === 'inventory_delta' &&
        ctx.menuItemKeys !== undefined &&
        !ctx.menuItemKeys.includes(effect.itemKey)
      ) {
        drops.push({ effectIndex: index, reason: `unknown item "${effect.itemKey}"` });
        return;
      }

      if (effect.type === 'relationship_step') {
        const outsider = [effect.source, effect.target].find(
          (id) => id !== PLAYER_ID && !ctx.participants.includes(id),
        );
        if (outsider !== undefined) {
          drops.push({
            effectIndex: index,
            reason: `relationship_step colonist ${outsider} is not a beat participant`,
          });
          return;
        }
      }

      for (const id of mustBePresentRefs(effect)) {
        if (id === PLAYER_ID) continue;
        if (!ctx.presentColonistIds.includes(id) && !ctx.participants.includes(id)) {
          drops.push({
            effectIndex: index,
            reason: `colonist ${id} is not present or a beat participant`,
          });
          return;
        }
      }

      afterRules.push({ index, effect });
    });
  }

  // Rules: one schedule_followup per response, and the live cap (docs/09, docs/07).
  let followupKept = false;
  const afterFollowupRules: { index: number; effect: Effect }[] = [];
  for (const item of afterRules) {
    if (item.effect.type === 'schedule_followup') {
      if (followupKept) {
        drops.push({ effectIndex: item.index, reason: 'followup_per_response_cap' });
        continue;
      }
      if (ctx.liveFollowupCount >= FOLLOWUP_LIVE_CAP) {
        drops.push({ effectIndex: item.index, reason: 'followup_live_cap' });
        continue;
      }
      followupKept = true;
    }
    afterFollowupRules.push(item);
  }

  // Rule: at most one relationship_step per response (docs/05).
  let stepKept = false;
  const afterStepRules: { index: number; effect: Effect }[] = [];
  for (const item of afterFollowupRules) {
    if (item.effect.type === 'relationship_step') {
      if (stepKept) {
        drops.push({ effectIndex: item.index, reason: 'relationship_step_per_response_cap' });
        continue;
      }
      stepKept = true;
    }
    afterStepRules.push(item);
  }

  // Rule: at most MAX_MEMORIES_PER_COLONIST_PER_RESPONSE add_memory effects per colonist.
  const memoryCountByColonist = new Map<number, number>();
  const afterMemoryCap: { index: number; effect: Effect }[] = [];
  for (const item of afterStepRules) {
    if (item.effect.type === 'add_memory') {
      const count = memoryCountByColonist.get(item.effect.colonistId) ?? 0;
      if (count >= MAX_MEMORIES_PER_COLONIST_PER_RESPONSE) {
        drops.push({
          effectIndex: item.index,
          reason: `memory cap exceeded for colonist ${item.effect.colonistId}`,
        });
        continue;
      }
      memoryCountByColonist.set(item.effect.colonistId, count + 1);
    }
    afterMemoryCap.push(item);
  }

  // Rule: at most MAX_EFFECTS_PER_RESPONSE effects total; excess dropped, order preserved.
  const afterTotalCap = afterMemoryCap.slice(0, MAX_EFFECTS_PER_RESPONSE);
  for (const dropped of afterMemoryCap.slice(MAX_EFFECTS_PER_RESPONSE)) {
    drops.push({ effectIndex: dropped.index, reason: 'effect cap exceeded (max 12 per response)' });
  }

  // Step 4: Clamp — numeric overruns clamp in place, they don't drop the effect.
  const clampedEffects = afterTotalCap.map((item) =>
    item.effect.type === 'schedule_followup'
      ? clampFollowupDays(item.effect, item.index, ctx.currentDay, clamps)
      : clampEffectAmount(item.effect, item.index, clamps),
  );

  // Step 4 continued: a response that is mostly illegal fails outright (docs/09). Requires
  // more than one proposed effect — a single dropped effect is the "drop just that one" path,
  // not "mostly illegal" (with one effect, any single drop is a 100% ratio, which would
  // otherwise discard a perfectly good narration over one bad effect).
  const totalProposed = rawEffects.length;
  if (
    !deflected &&
    ctx.task !== 'daily_summary' &&
    totalProposed > 1 &&
    drops.length / totalProposed > 0.5
  ) {
    return {
      outcome: 'failed',
      report: {
        clamps,
        drops,
        failReason: 'mostly illegal: more than half the proposed effects were dropped',
      },
    };
  }

  return {
    outcome: 'ok',
    narration: envelope.narration,
    stance: envelope.stance,
    effects: clampedEffects.map(toSimEffect),
    report: { clamps, drops },
  };
}

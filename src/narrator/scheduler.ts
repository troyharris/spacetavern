import type { BeatSeed } from '../content/beat-seeds.js';
import { BEAT_SEEDS } from '../content/beat-seeds.js';
import {
  BEAT_BUDGET_WEIGHTS,
  CLASS_REPEAT_FACTOR,
  COLONY_EVENT_BEAT_WEIGHT,
  FIRST_BEAT_TICK,
  FOLLOWUP_CANDIDATE_WEIGHT,
  SEED_RECENT_FACTOR,
} from '../content/pacing.js';
import { PLAYER_ID, TICKS_PER_EVENING } from '../shared/constants.js';
import type { SimColonist, SimRelationship } from '../sim/types.js';
import {
  castPair,
  castParticipant,
  isSeedEligible,
  weightedPick,
  type FeaturedStats,
} from './casting.js';

// The scheduler (docs/07, Phase 4 Contract 3): pure decision logic. Every roll comes in through
// `draw`, which the caller binds to the persisted `'scheduler'` stream, so the draw count of each
// path is observable and the orchestrator owns all randomness and I/O (like `casting.ts`).

export type SchedulerBeatClass =
  'colonist_player' | 'tavern_decision' | 'colonist_colonist' | 'colony_event' | 'followup';
export type SchedulerBeatMode = 'decision' | 'autonomous' | 'window';

export const COLONY_NEWS_SEED_ID = 'colony-news';
export const CONTINUING_THREAD_SEED_ID = 'continuing-thread';

/** The budget for an evening from its single `'scheduler'` draw. */
export function budgetForRoll(roll: number): 2 | 3 | 4 {
  if (roll < BEAT_BUDGET_WEIGHTS[2]) return 2;
  if (roll < BEAT_BUDGET_WEIGHTS[2] + BEAT_BUDGET_WEIGHTS[3]) return 3;
  return 4;
}

/** `min(1, remaining / (TICKS_PER_EVENING - tick + 1))`: always 1 at the last tick. */
export function fireProbability(remaining: number, tick: number): number {
  return Math.min(1, remaining / (TICKS_PER_EVENING - tick + 1));
}

/** Authored wrapper around a follow-up's hint (Contract 2 system seed `continuing-thread`). */
export function continuingThreadSituation(hint: string, mode: 'decision' | 'autonomous'): string {
  return mode === 'decision'
    ? `A thread from an earlier night comes back around: "${hint}". Write the moment it returns and pause there, addressed to the keeper, awaiting their response.`
    : `A thread from an earlier night comes back around between them: "${hint}". Write how it plays out and settles.`;
}

export interface SchedulerFollowup {
  id: number;
  hint: string;
  participants: number[];
  earliestDay: number;
  expiresDay: number | null;
}

/** Follow-up eligibility: live (the caller passes live rows), inside its window, and at least one
 * colonist participant present. Returned in id order. */
export function eligibleFollowups(
  followups: readonly SchedulerFollowup[],
  day: number,
  presentColonistIds: ReadonlySet<number>,
): SchedulerFollowup[] {
  return followups
    .filter(
      (f) =>
        f.earliestDay <= day &&
        (f.expiresDay === null || day <= f.expiresDay) &&
        f.participants.some((id) => id !== PLAYER_ID && presentColonistIds.has(id)),
    )
    .sort((a, b) => a.id - b.id);
}

export interface FiredBeatInfo {
  seedId: string;
  class: SchedulerBeatClass;
  mode: SchedulerBeatMode;
  tick: number;
}

export interface SchedulerInput {
  day: number;
  tick: number;
  /** An open window is closing on this tick, so the tick's one beat slot is taken. */
  windowClosing: boolean;
  /** `tavern.beat_budget_today`. */
  budget: number;
  /** Today's fired scheduler beats, in creation order. */
  firedToday: readonly FiredBeatInfo[];
  /** Seed ids fired on any of the previous `SEED_RECENT_DAYS` days. */
  recentSeedIds: ReadonlySet<string>;
  /** Live follow-ups (any eligibility; filtered here). */
  followups: readonly SchedulerFollowup[];
  /** Today's colony event, once Step 7 rolls one. */
  colonyEvent: { id: string; eveningSituation: string } | null;
  presentColonists: SimColonist[];
  relationships: readonly SimRelationship[];
  isPayday: boolean;
  featured: ReadonlyMap<number, FeaturedStats>;
}

export interface ScheduledBeatPlan {
  kind: 'fire';
  seedId: string;
  class: SchedulerBeatClass;
  mode: SchedulerBeatMode;
  participants: number[];
  situation: string;
  followupId: number | null;
}
export type SchedulerDecision = { kind: 'none' } | ScheduledBeatPlan;

type Candidate =
  | { kind: 'colony-news'; weight: number }
  | { kind: 'followup'; followup: SchedulerFollowup; weight: number }
  | { kind: 'seed'; seed: BeatSeed; weight: number };

/** A window seed cast at the evening's last tick plays out whole: no later tick can close it. */
function resolveSeedMode(seed: BeatSeed, tick: number): SchedulerBeatMode {
  return seed.mode === 'window' && tick >= TICKS_PER_EVENING ? 'autonomous' : seed.mode;
}

/**
 * One tick's beat decision, in the contract's exact order. Draws happen only where the contract
 * lists them: `fireRoll`, `candidateRoll`, then at most one casting roll.
 */
export function planTickBeat(input: SchedulerInput, draw: () => number): SchedulerDecision {
  const { day, tick } = input;
  if (input.windowClosing) return { kind: 'none' };
  if (tick < FIRST_BEAT_TICK) return { kind: 'none' };
  const remaining = input.budget - input.firedToday.length;
  if (remaining <= 0) return { kind: 'none' };
  if (input.firedToday.some((b) => b.mode === 'decision' && b.tick === tick - 1)) {
    return { kind: 'none' };
  }

  const lastClass = input.firedToday[input.firedToday.length - 1]?.class ?? null;
  const repeat = (cls: SchedulerBeatClass) => (cls === lastClass ? CLASS_REPEAT_FACTOR : 1);
  const present = input.presentColonists;
  const presentIds = new Set(present.map((c) => c.id));
  const firedSeedIds = new Set(input.firedToday.map((b) => b.seedId));

  const candidates: Candidate[] = [];
  if (input.colonyEvent && !firedSeedIds.has(COLONY_NEWS_SEED_ID) && present.length > 0) {
    candidates.push({ kind: 'colony-news', weight: COLONY_EVENT_BEAT_WEIGHT });
  }
  for (const followup of eligibleFollowups(input.followups, day, presentIds)) {
    candidates.push({
      kind: 'followup',
      followup,
      weight: FOLLOWUP_CANDIDATE_WEIGHT * repeat('followup'),
    });
  }
  for (const seed of BEAT_SEEDS) {
    if (firedSeedIds.has(seed.id)) continue;
    if (
      !isSeedEligible(seed, {
        day,
        isPayday: input.isPayday,
        presentColonists: present,
        relationships: input.relationships,
      })
    ) {
      continue;
    }
    const boost =
      seed.colonyEventBoost && input.colonyEvent?.id === seed.colonyEventBoost.eventId
        ? seed.colonyEventBoost.factor
        : 1;
    candidates.push({
      kind: 'seed',
      seed,
      weight:
        seed.weight *
        repeat(seed.class) *
        (input.recentSeedIds.has(seed.id) ? SEED_RECENT_FACTOR : 1) *
        boost,
    });
  }
  if (candidates.length === 0) return { kind: 'none' };

  const fireRoll = draw();
  if (!(fireRoll < fireProbability(remaining, tick))) return { kind: 'none' };
  const candidateRoll = draw();
  const chosen =
    candidates[
      weightedPick(
        candidates.map((c) => c.weight),
        candidateRoll,
      )
    ]!;
  const spotlight = { day, featured: input.featured };

  if (chosen.kind === 'followup') {
    const f = chosen.followup;
    const participants = f.participants.filter((id) => id !== PLAYER_ID && presentIds.has(id));
    const mode =
      f.participants.includes(PLAYER_ID) || participants.length === 1 ? 'decision' : 'autonomous';
    return {
      kind: 'fire',
      seedId: CONTINUING_THREAD_SEED_ID,
      class: 'followup',
      mode,
      participants,
      situation: continuingThreadSituation(f.hint, mode),
      followupId: f.id,
    };
  }

  if (chosen.kind === 'colony-news') {
    const cast = castParticipant(
      { castingHints: {}, strict: false },
      present,
      draw(),
      spotlight,
      input.relationships,
    );
    return {
      kind: 'fire',
      seedId: COLONY_NEWS_SEED_ID,
      class: 'colony_event',
      mode: 'autonomous',
      participants: cast ? [cast.id] : [],
      situation: input.colonyEvent!.eveningSituation,
      followupId: null,
    };
  }

  const seed = chosen.seed;
  let participants: number[] = [];
  if (seed.cast === 'single') {
    const cast = castParticipant(seed, present, draw(), spotlight, input.relationships);
    if (!cast) return { kind: 'none' }; // unreachable: eligibility guaranteed a candidate
    participants = [cast.id];
  } else if (seed.cast === 'pair') {
    const pair = castPair(seed, present, draw(), spotlight, input.relationships);
    if (!pair) return { kind: 'none' };
    participants = [pair[0].id, pair[1].id];
  }
  return {
    kind: 'fire',
    seedId: seed.id,
    class: seed.class,
    mode: resolveSeedMode(seed, tick),
    participants,
    situation: seed.situation,
    followupId: null,
  };
}

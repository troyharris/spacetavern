// Scheduler pacing data (docs/07 "The scheduler", Phase 4 Contract 3). Tuning lives here, not in
// the scheduler, so pacing changes are data changes.

/** Evening beat budget by one `'scheduler'` draw `r`: 2 if r < 0.25, 3 if r < 0.75, else 4. */
export const BEAT_BUDGET_WEIGHTS: Readonly<Record<2 | 3 | 4, number>> = {
  2: 0.25,
  3: 0.5,
  4: 0.25,
};

/** No scheduler beat fires before this tick. */
export const FIRST_BEAT_TICK = 2;

/** Candidate weight multiplier when its class equals the class of the last beat fired today. */
export const CLASS_REPEAT_FACTOR = 0.25;

/** A seed fired on any of this many previous days is down-weighted. */
export const SEED_RECENT_DAYS = 3;
export const SEED_RECENT_FACTOR = 0.5;

/** A live, eligible follow-up competes with this base weight. */
export const FOLLOWUP_CANDIDATE_WEIGHT = 3;

/** Today's `colony-news` reaction beat competes with this weight. */
export const COLONY_EVENT_BEAT_WEIGHT = 4;

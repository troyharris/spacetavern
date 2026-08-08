// Pure gameplay-formula constants for the tick pipeline (docs/03, docs/06). sim/ may only
// import within src/sim/ (docs/11 module boundaries; ESLint enforces this), so these live
// here rather than in src/content/tuning.ts, which holds orchestrator/content-level constants
// (ticks-per-evening, prices-as-data, currency name) that the sim never needs to import.

export const STAY_MIN_TICKS = 1;
export const STAY_MAX_TICKS = 4; // docs/03 assumption: stay duration 1-4 ticks, drawn at arrival

export const ARRIVAL_MOOD_DIVISOR = 400; // docs/03: mood can push arrival probability either way
export const ARRIVAL_MIN_P = 0.02;
export const ARRIVAL_MAX_P = 0.95;

export const EARLY_LEAVE_CHANCE_BROKE = 0.2;
export const EARLY_LEAVE_CHANCE_LOW_MOOD = 0.15;
export const LOW_MOOD_THRESHOLD = -50;

export const PURCHASE_BASE_P = 0.35;
export const PURCHASE_MOOD_DIVISOR = 500;
export const PURCHASE_INTOX_TERM = 0.05;
export const PURCHASE_MAX_P = 0.8;
export const PURCHASE_MOOD_BONUS = 3;

export const MAX_INTOXICATION = 5;

export const MOOD_MIN = -100;
export const MOOD_MAX = 100;
export const MOOD_JITTER_RANGE = 2; // jitter drawn uniformly from [-2, 2]
export const MOOD_COMPANY_BONUS_THRESHOLD = 2; // >=2 other present colonists
export const MOOD_COMPANY_BONUS = 2;
export const MOOD_ALONE_PENALTY = -1;
export const MOOD_ABSENT_DRIFT = 1; // per tick, toward zero, for absent colonists

export const END_OF_DAY_MOOD_RELAX = 0.25; // fraction of mood drifted back toward zero overnight

// Relationship/reputation bounds the reducer (Chunk 2) clamps to — declared here since they're
// pure sim-authoritative bounds, not AI-facing contract caps (those live in src/shared/effects.ts).
export const AFFINITY_MIN = -100;
export const AFFINITY_MAX = 100;
export const ROMANCE_MIN = 0;
export const ROMANCE_MAX = 100;
export const REPUTATION_MIN = -100;
export const REPUTATION_MAX = 100;
export const BIO_FACTS_CAP = 8;

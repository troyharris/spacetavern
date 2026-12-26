// Pure gameplay-formula constants for the tick pipeline (docs/03, docs/06). sim/ may only
// import within src/sim/ (docs/11 module boundaries; ESLint enforces this), so these live
// here rather than in src/content/tuning.ts, which holds orchestrator/content-level constants
// (ticks-per-evening, prices-as-data, currency name) that the sim never needs to import.

export const STAY_MIN_TICKS = 1;
export const STAY_MAX_TICKS = 4; // docs/03 assumption: stay duration 1-4 ticks, drawn at arrival

export const ARRIVAL_MOOD_DIVISOR = 400; // docs/03: mood can push arrival probability either way
export const ARRIVAL_MIN_P = 0.02;
export const ARRIVAL_MAX_P = 0.95;

// Step 11 (2026-12-08) balance tuning, evidence in src/headless/reports/economy-balance.json and
// docs/06: the visit price curve is steeper (was 1.4 / 0.4 / 0.40 / 1.20) so 1.5x pricing visibly
// thins the room, and the gouging floors are lower (PURCHASE_PRICE_MIN was 0.15) so 2.5x pricing
// fails within three weeks instead of trickling along.
export const ARRIVAL_PRICE_BASE = 1.6;
export const ARRIVAL_PRICE_RATIO_TERM = 0.6;
export const ARRIVAL_PRICE_MIN = 0.2;
export const ARRIVAL_PRICE_MAX = 1.3;
export const ARRIVAL_REPUTATION_DIVISOR = 200;
export const ARRIVAL_REPUTATION_MIN = 0.5;
export const ARRIVAL_REPUTATION_MAX = 1.5;
export const ARRIVAL_UNAFFORDABLE_MULTIPLIER = 0.35;

export const EARLY_LEAVE_CHANCE_BROKE = 0.2;
export const EARLY_LEAVE_CHANCE_LOW_MOOD = 0.15;
export const LOW_MOOD_THRESHOLD = -50;

export const PURCHASE_BASE_P = 0.34;
export const PURCHASE_MOOD_DIVISOR = 500;
export const PURCHASE_INTOX_TERM = 0.04;
export const PURCHASE_MIN_P = 0.08;
export const PURCHASE_BASE_MAX_P = 0.75;
export const PURCHASE_MAX_P = 0.9;
export const PURCHASE_PRICE_BASE = 1.8;
export const PURCHASE_PRICE_RATIO_TERM = 0.8;
export const PURCHASE_PRICE_MIN = 0.02;
export const PURCHASE_PRICE_MAX = 1.4;
export const PURCHASE_AFFORDABILITY_DIVISOR = 4;
export const PURCHASE_AFFORDABILITY_MIN = 0.25;
export const PURCHASE_AFFORDABILITY_MAX = 1;
export const PURCHASE_MOOD_BONUS = 3;

export const PURCHASE_TRAIT_TERMS: Readonly<Record<string, number>> = {
  gregarious: 0.08,
  generous: 0.03,
  hot_headed: 0.04,
  private: -0.07,
  stoic: -0.03,
};
export const PURCHASE_MELANCHOLY_LOW_MOOD_TERM = 0.05;

export const MENU_BASE_WEIGHTS = [3, 2, 1] as const;
export const MENU_JOB_WEIGHT_BONUS = 2;

/** Soft cap on unprompted player actions per evening (docs/08, Phase 3 Contract 10). */
export const UNPROMPTED_ACTIONS_PER_EVENING = 6;

/** Seats in the tavern (Phase 3 Contract 2); arrivals past the free seats are turned away. */
export const TAVERN_SEATS = 12;

/**
 * Per-job drink preference (Phase 3 Contract 1): the menu `displayOrder` that receives
 * `MENU_JOB_WEIGHT_BONUS` (0 cheap, 1 standard, 2 premium). Unlisted jobs get no bonus.
 */
export const JOB_ITEM_BONUS: Readonly<Record<string, number>> = {
  hauler: 0,
  welder: 0,
  driller: 0,
  mechanic: 0,
  admin: 2,
  'med-tech': 2,
  geologist: 2,
  botanist: 1,
  comms: 1,
};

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

// Between-days management bounds (docs/06). Mirrored at the shared HTTP boundary so malformed
// requests fail early; these remain the sim-authoritative limits for pure reducer callers.
export const MENU_PRICE_MIN = 1;
export const MENU_PRICE_MAX = 99;
export const PENDING_RESTOCK_MIN = 0;
export const PENDING_RESTOCK_MAX = 99;

// Stock status (docs/06, docs/12 — decided 2026-12-07): out at 0, low at or below this count.
export const LOW_STOCK_THRESHOLD = 5;

// Economy indices, paydays, and the harness-only shove seam (docs/06). Index bounds are the
// effective-index clamp; shove bounds validate applyEconomyShove input.
export const PAYDAY_INTERVAL_DAYS = 7;
export const WAGE_INDEX_MIN = 0.5;
export const WAGE_INDEX_MAX = 1.5;
export const SUPPLY_COST_INDEX_MIN = 0.5;
export const SUPPLY_COST_INDEX_MAX = 2.0;
export const SHOVE_MAX_MAGNITUDE = 0.3;
export const SHOVE_MIN_DECAY_DAYS = 1;
export const SHOVE_MAX_DECAY_DAYS = 30;
// Insolvency (docs/06): full recovery days after the triggering negative close.
export const INSOLVENCY_GRACE_DAYS = 3;
export const INDEX_DECIMALS = 1000; // effective indices round to three decimal places

// Phase 3 Step 2 (docs/05): relationship kinds derive at ±40 affinity and hold until affinity
// falls inside ±30 (hysteresis); hot memories decay by importance tier (days per lost point).
// Off-screen daily step (docs/03, Phase 3 contract 3).
export const OFFSCREEN_MOOD_SWING = 4; // mood += round((r * 2 - 1) * swing)
export const OFFSCREEN_PAYDAY_MOOD_BONUS = 3;
export const OFFSCREEN_TRAIT_MOOD_BIAS: Readonly<Record<string, number>> = {
  melancholy: -2,
  homesick: -1,
  gregarious: 1,
};
export const COPRESENCE_MIN_SHARED_TICKS = 2;
export const COPRESENCE_AFFINITY_GAIN = 1;
export const COWORK_CHANCE = 0.1;
export const COWORK_AFFINITY_GAIN = 1;
export const OFFSCREEN_DECAY_BAND = 15; // edges with 0 < |affinity| <= band drift toward 0
export const OFFSCREEN_DRIFT_CEILING = 30; // drift never lifts an edge above this

export const KIND_ENTER_THRESHOLD = 40;
export const KIND_KEEP_THRESHOLD = 30;
export const HOT_MEMORY_COUNT = 5;
export const MEMORY_DECAY_DAYS: Readonly<Record<number, number>> = { 4: 60, 3: 30, 2: 14, 1: 7 };

// Phase 4 Step 6 (docs/05, Phase 4 Contract 5): romance arcs. A `relationship_step` is applied only
// when every governing edge meets its gate; `lovers`/`partners` hold while every governing edge
// keeps affinity >= the keep floor and romance >= the keep floor, else they become `estranged`.
export const LOVERS_MIN_ROMANCE = 50;
export const LOVERS_MIN_AFFINITY = 30;
export const PARTNERS_MIN_DAYS_AS_LOVERS = 7;
export const PARTNERS_MIN_ROMANCE = 70;
export const PARTNERS_MIN_AFFINITY = 50;
export const COMMITTED_KEEP_MIN_AFFINITY = 0;
export const COMMITTED_KEEP_MIN_ROMANCE = 30;

// Authored gameplay data (docs/02, docs/06) — orchestrator/content-level constants. Sim-internal
// formula constants live in src/sim/tuning.ts (sim/ may not import outside src/sim/, docs/11).

// Canonical source for both: shared/constants.ts (ui/ needs them and may only import shared/).
export { PLAYER_INPUT_MAX_CHARS, TICKS_PER_EVENING } from '../shared/constants.js';

export const CURRENCY_NAME = 'scrip'; // resolved docs/OPEN_QUESTIONS 2026-07-19

export const STARTING_TAVERN_CASH = 200; // scrip
export const STARTING_TAVERN_REPUTATION = 0;
export const DAILY_UPKEEP = 18; // scrip, charged at each close (docs/06)
/**
 * Daily upkeep for games started from a generated 25-colonist cast (Phase 3 Step 5, docs/06).
 * A 12-seat room full of paid colonists out-earns 18 scrip so heavily that the deliberate-failure
 * gate stops failing; 30 restores it (bankruptcy Days 15-21) with competent play still safe. The
 * starter cast and legacy games keep `DAILY_UPKEEP`; the generation path (Step 6) persists this.
 */
export const GENERATED_CAST_DAILY_UPKEEP = 30;

export interface MenuItemTuning {
  key: string;
  name: string;
  displayOrder: number;
  unitCost: number;
  referencePrice: number;
  startingPrice: number;
  startingStock: number;
}

export const MENU_ITEMS: readonly MenuItemTuning[] = [
  {
    key: 'swill',
    name: 'cheap swill',
    displayOrder: 0,
    unitCost: 2,
    referencePrice: 4,
    startingPrice: 4,
    startingStock: 24,
  },
  {
    key: 'lager',
    name: 'standard lager',
    displayOrder: 1,
    unitCost: 3,
    referencePrice: 6,
    startingPrice: 6,
    startingStock: 16,
  },
  {
    key: 'imported_spirit',
    name: 'imported spirit',
    displayOrder: 2,
    unitCost: 6,
    referencePrice: 10,
    startingPrice: 10,
    startingStock: 8,
  },
];

// Diaries (docs/05, docs/09 Contract 6). A diary (opening + entries) over DIARY_MAX_WORDS queues a
// background compression that keeps the newest DIARY_KEEP_RECENT_WORDS verbatim.
export const DIARY_MAX_WORDS = 800;
export const DIARY_KEEP_RECENT_WORDS = 400;

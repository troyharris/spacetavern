// Slice tuning data (docs/02, docs/06) — orchestrator/content-level constants. Sim-internal
// formula constants live in src/sim/tuning.ts (sim/ may not import outside src/sim/, docs/11).

// Canonical source for both: shared/constants.ts (ui/ needs them and may only import shared/).
export { PLAYER_INPUT_MAX_CHARS, TICKS_PER_EVENING } from '../shared/constants.js';

export const CURRENCY_NAME = 'scrip'; // resolved docs/OPEN_QUESTIONS 2026-07-19

export const DRINK_ITEM_KEY = 'swill';
export const DRINK_ITEM_NAME = 'cheap swill';
export const DRINK_PRICE = 4; // scrip; slice: one drink type, fixed price, infinite stock (docs/06)

export const STARTING_TAVERN_CASH = 200; // scrip
export const STARTING_TAVERN_REPUTATION = 0;

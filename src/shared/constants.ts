// The player is represented as a pseudo-colonist id in relationship edges, to reuse the edge
// machinery (docs/10). Effects and relationship rows may reference this id as source/target.
export const PLAYER_ID = 0;

// A wire-boundary constant (docs/08: "~500-char input cap"), validated in shared/api.ts and
// re-exported from content/tuning.ts for domain code that needs it without importing shared/api.
export const PLAYER_INPUT_MAX_CHARS = 500;

// docs/02 assumption: 8 ticks, 16:00-24:00 colony time. The UI needs this to know when to swap
// the "Advance Hour" control for "Close the tavern" (ui/ may only import shared/, docs/11) —
// re-exported from content/tuning.ts as the canonical name domain code imports.
export const TICKS_PER_EVENING = 8;

// HTTP/UI mirrors of the authoritative sim management bounds (docs/06). The sim revalidates all
// callers independently; these prevent malformed wire input from crossing the server boundary.
export const MENU_PRICE_MIN = 1;
export const MENU_PRICE_MAX = 99;
export const PENDING_RESTOCK_MIN = 0;
export const PENDING_RESTOCK_MAX = 99;

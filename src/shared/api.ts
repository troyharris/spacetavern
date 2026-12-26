import { z } from 'zod';
import {
  MENU_PRICE_MAX,
  MENU_PRICE_MIN,
  PENDING_RESTOCK_MAX,
  PENDING_RESTOCK_MIN,
  PLAYER_INPUT_MAX_CHARS,
} from './constants.js';

// The slice API surface (docs/11: server has no game logic, translates + validates). Every
// route's response is parsed against these schemas before it's sent, on both server and client
// (docs/11: "server validates everything at the boundary regardless of client").

export const gamePhaseView = z.enum(['evening', 'closed']);
export const aiStatusView = z.enum(['ok', 'error']);
export const beatStatusView = z.enum([
  'narrating',
  'opening_failed',
  'awaiting_input',
  'resolving',
  'window_open',
  'closing',
  'closing_failed',
]);

export const beatModeView = z.enum(['decision', 'autonomous', 'window']);

export const gameStatusView = z.enum(['generating', 'active', 'finished']);
export const finishedReasonView = z.enum(['bankruptcy']);

export const gameListItemView = z.object({
  id: z.number().int(),
  name: z.string(),
  day: z.number().int(),
  phase: gamePhaseView,
  status: gameStatusView,
  playerName: z.string(),
});

export const listGamesResponse = z.object({ games: z.array(gameListItemView) });

export const newGameRequest = z.object({
  gameName: z.string().trim().min(1).max(80).optional(),
  playerName: z.string().trim().min(1).max(60),
  backstory: z.string().trim().max(2000).default(''),
});

export const newGameResponse = z.object({ id: z.number().int() });

export const colonistView = z.object({
  id: z.number().int(),
  name: z.string(),
  present: z.boolean(),
  glimpse: z.string(),
});

export const journalLineView = z.object({
  id: z.number().int(),
  day: z.number().int(),
  tick: z.number().int(),
  type: z.string(),
  text: z.string(),
});

export const pendingBeatView = z.object({
  beatId: z.number().int(),
  status: beatStatusView,
  mode: beatModeView,
  /** The opening narration once it's ready; null while still narrating. */
  prompt: z.string().nullable(),
  /** The first cast participant's name, for the input bar's "X IS WAITING" prompt (docs/12). */
  colonistName: z.string().nullable(),
  /** Retained after a failed resolution so the player can retry without retyping it. */
  playerInput: z.string().nullable(),
  /** True for a beat born of an unprompted action: no opening, and "Let it pass" is Withdraw. */
  unprompted: z.boolean(),
});

export const daySummaryView = z.object({ day: z.number().int(), text: z.string() });

export const gameView = z.object({
  id: z.number().int(),
  name: z.string(),
  playerName: z.string(),
  day: z.number().int(),
  tick: z.number().int(),
  phase: gamePhaseView,
  status: gameStatusView,
  finishedReason: finishedReasonView.nullable(),
  finishedDay: z.number().int().nullable(),
  tavernCash: z.number(),
  aiStatus: aiStatusView,
});

export const stockStatusView = z.enum(['ok', 'low', 'out']);

export const menuItemView = z.object({
  key: z.string(),
  name: z.string(),
  displayOrder: z.number().int(),
  unitCost: z.number().int(),
  referencePrice: z.number().int(),
  price: z.number().int(),
  stock: z.number().int(),
  pendingRestock: z.number().int(),
  restockUnitCost: z.number().int(),
  stockStatus: stockStatusView,
});

export const economyView = z.object({
  wageIndex: z.number(),
  supplyCostIndex: z.number(),
  nextPaydayDay: z.number().int().positive(),
});

export const ledgerView = z.object({
  day: z.number().int(),
  openingCash: z.number().int(),
  salesRevenue: z.number().int(),
  drinksSold: z.number().int(),
  costOfGoods: z.number().int(),
  restockSpend: z.number().int(),
  upkeep: z.number().int(),
  otherIncome: z.number().int(),
  otherExpense: z.number().int(),
  closingCash: z.number().int(),
  wageIndex: z.number(),
  supplyCostIndex: z.number(),
  paydayTotal: z.number().int(),
  /** Derived: salesRevenue - costOfGoods. Informational; COGS was paid as restock. */
  grossMargin: z.number().int(),
  /** Derived: closingCash - openingCash. */
  cashMovement: z.number().int(),
});

export const insolvencyView = z.object({
  sinceDay: z.number().int().positive(),
  /** Full recovery days left after the most recent close. */
  recoveryDaysRemaining: z.number().int().nonnegative(),
});

export const endingView = z.object({
  reason: finishedReasonView,
  day: z.number().int().positive(),
  /** Authored in-fiction text; never AI-generated. */
  text: z.string(),
});

export const getGameResponse = z.object({
  game: gameView,
  colonists: z.array(colonistView),
  journal: z.array(journalLineView),
  pendingBeat: pendingBeatView.nullable(),
  summary: daySummaryView.nullable(),
  menu: z.array(menuItemView),
  economy: economyView,
  /** The just-closed day's ledger while closed; null during the evening. */
  ledger: ledgerView.nullable(),
  /** Active insolvency notice; null when solvent or finished. */
  insolvency: insolvencyView.nullable(),
  /** Authored ending for a finished game; null while active (or a legacy finished row). */
  ending: endingView.nullable(),
});

export const advanceResponse = z.object({
  game: gameView,
  menu: z.array(menuItemView),
  colonists: z.array(colonistView),
  journal: z.array(journalLineView),
  pendingBeat: pendingBeatView.nullable(),
});

export const actRequest = z.object({
  text: z.string().trim().min(1).max(PLAYER_INPUT_MAX_CHARS),
});

/** `resolving`: a beat was created and the AI resolution runs in the background (poll /beat).
 * `declined`: past the soft cap; an authored fatigue line was journaled and no AI call was made. */
export const actResponse = z.object({
  outcome: z.enum(['resolving', 'declined']),
  game: gameView,
  journal: z.array(journalLineView),
  pendingBeat: pendingBeatView.nullable(),
});

export const relationshipKindView = z.enum([
  'neutral',
  'friends',
  'rivals',
  'lovers',
  'partners',
  'estranged',
]);

/** One personnel file (docs/12, Phase 3 Contract 11). Words only: never cash, mood or affinity
 * numbers, memories, or diary text. */
export const personnelColonistView = z
  .object({
    id: z.number().int(),
    name: z.string(),
    age: z.number().int(),
    pronouns: z.string(),
    job: z.string(),
    traits: z.array(z.string()),
    status: z.string(),
    present: z.boolean(),
    moodWord: z.string(),
    bioFacts: z.array(z.string()),
    backstory: z.string(),
    relationshipToKeeper: z.object({ kind: relationshipKindView, word: z.string() }).strict(),
    /** The game day the colonist was last in the tavern (today if present); null if never. */
    lastSeenDay: z.number().int().nullable(),
    portraitRef: z.null(),
  })
  .strict();

export const personnelResponse = z.object({ colonists: z.array(personnelColonistView) }).strict();

/** `GET /journal?day=N` — one day's player-facing lines (Contract 12). */
export const journalDayQuery = z.object({ day: z.coerce.number().int().min(1) });

export const journalDayResponse = z.object({
  day: z.number().int(),
  journal: z.array(journalLineView),
});

export const beatPollResponse = z.object({ pendingBeat: pendingBeatView.nullable() });

export const respondRequest = z.object({
  text: z.string().trim().min(1).max(PLAYER_INPUT_MAX_CHARS),
});

export const managementRequest = z
  .object({
    items: z
      .array(
        z
          .object({
            itemKey: z.string().trim().min(1),
            price: z.number().int().min(MENU_PRICE_MIN).max(MENU_PRICE_MAX),
            restockQuantity: z.number().int().min(PENDING_RESTOCK_MIN).max(PENDING_RESTOCK_MAX),
          })
          .strict(),
      )
      .length(3),
  })
  .strict();

export const CAST_TOTAL_BATCHES = 5;

export const setupResponse = z.object({
  status: gameStatusView,
  completedBatches: z.number().int().min(0).max(CAST_TOTAL_BATCHES),
  totalBatches: z.literal(CAST_TOTAL_BATCHES),
  /** True when a batch exhausted its retry ladder and waits for an explicit retry. */
  failed: z.boolean(),
});

export const okResponse = z.object({ ok: z.literal(true) });

export const errorResponse = z.object({ error: z.string() });

export type GamePhaseView = z.infer<typeof gamePhaseView>;
export type AiStatusView = z.infer<typeof aiStatusView>;
export type BeatModeView = z.infer<typeof beatModeView>;
export type BeatStatusView = z.infer<typeof beatStatusView>;
export type GameListItemView = z.infer<typeof gameListItemView>;
export type ListGamesResponse = z.infer<typeof listGamesResponse>;
export type NewGameRequest = z.infer<typeof newGameRequest>;
export type NewGameResponse = z.infer<typeof newGameResponse>;
export type ColonistView = z.infer<typeof colonistView>;
export type JournalLineView = z.infer<typeof journalLineView>;
export type PendingBeatView = z.infer<typeof pendingBeatView>;
export type DaySummaryView = z.infer<typeof daySummaryView>;
export type StockStatusView = z.infer<typeof stockStatusView>;
export type MenuItemView = z.infer<typeof menuItemView>;
export type EconomyView = z.infer<typeof economyView>;
export type LedgerView = z.infer<typeof ledgerView>;
export type GameStatusView = z.infer<typeof gameStatusView>;
export type InsolvencyView = z.infer<typeof insolvencyView>;
export type EndingView = z.infer<typeof endingView>;
export type GameView = z.infer<typeof gameView>;
export type GetGameResponse = z.infer<typeof getGameResponse>;
export type AdvanceResponse = z.infer<typeof advanceResponse>;
export type PersonnelColonistView = z.infer<typeof personnelColonistView>;
export type PersonnelResponse = z.infer<typeof personnelResponse>;
export type JournalDayResponse = z.infer<typeof journalDayResponse>;
export type BeatPollResponse = z.infer<typeof beatPollResponse>;
export type ActRequest = z.infer<typeof actRequest>;
export type ActResponse = z.infer<typeof actResponse>;
export type RespondRequest = z.infer<typeof respondRequest>;
export type ManagementRequest = z.infer<typeof managementRequest>;
export type SetupResponse = z.infer<typeof setupResponse>;
export type OkResponse = z.infer<typeof okResponse>;
export type ErrorResponse = z.infer<typeof errorResponse>;

import { z } from 'zod';
import { effectSchema } from './effects.js';

export const gameCreatedPayload = z.object({
  type: z.literal('game_created'),
  seed: z.number().int(),
  name: z.string(),
  playerName: z.string().optional(),
});

export const tickAdvancedPayload = z.object({
  type: z.literal('tick_advanced'),
  day: z.number().int().positive(),
  tick: z.number().int().nonnegative(),
  // Phase 0 rows predate this field (the journal is append-only and never rewritten), so legacy
  // rows read back as an empty record. New rows always carry the real positions.
  rngPositions: z.record(z.string(), z.number().int().nonnegative()).default({}),
});

export const colonistArrivedPayload = z.object({
  type: z.literal('colonist_arrived'),
  colonistId: z.number().int(),
  name: z.string(),
});

export const colonistDepartedPayload = z.object({
  type: z.literal('colonist_departed'),
  colonistId: z.number().int(),
  name: z.string(),
});

export const colonistTurnedAwayPayload = z.object({
  type: z.literal('colonist_turned_away'),
  colonistId: z.number().int(),
  name: z.string(),
});

export const drinkOrderedPayload = z.object({
  type: z.literal('drink_ordered'),
  colonistId: z.number().int(),
  name: z.string(),
  item: z.string(),
  price: z.number(),
  itemName: z.string().optional(),
  unitCost: z.number().int().nonnegative().optional(),
});

export const stockOutPayload = z.object({
  type: z.literal('stock_out'),
  colonistId: z.number().int(),
  name: z.string(),
  item: z.string(),
  itemName: z.string(),
});

export const menuPricesSetPayload = z.object({
  type: z.literal('menu_prices_set'),
  day: z.number().int().positive(),
  changes: z.array(
    z.object({
      itemKey: z.string(),
      from: z.number().int(),
      to: z.number().int(),
    }),
  ),
});

const restockLinePayload = z.object({
  itemKey: z.string(),
  quantity: z.number().int().nonnegative(),
  unitCost: z.number().int().positive(),
  total: z.number().int().nonnegative(),
});

export const restockOrderSetPayload = z.object({
  type: z.literal('restock_order_set'),
  day: z.number().int().positive(),
  lines: z.array(restockLinePayload),
});

export const restockArrivedPayload = z.object({
  type: z.literal('restock_arrived'),
  day: z.number().int().positive(),
  lines: z.array(restockLinePayload),
  total: z.number().int().nonnegative(),
});

export const dayCompletedPayload = z.object({
  type: z.literal('day_completed'),
  day: z.number().int().positive(),
  drinksSold: z.number().int().nonnegative(),
  revenue: z.number(),
});

export const upkeepPaidPayload = z.object({
  type: z.literal('upkeep_paid'),
  day: z.number().int().positive(),
  amount: z.number().int().nonnegative(),
});

export const insolvencyStartedPayload = z.object({
  type: z.literal('insolvency_started'),
  day: z.number().int().positive(),
  cash: z.number().int(),
  recoveryDays: z.number().int().nonnegative(),
});

export const insolvencyWarningPayload = z.object({
  type: z.literal('insolvency_warning'),
  day: z.number().int().positive(),
  cash: z.number().int(),
  recoveryDays: z.number().int().nonnegative(),
});

export const solvencyRestoredPayload = z.object({
  type: z.literal('solvency_restored'),
  day: z.number().int().positive(),
  cash: z.number().int(),
});

export const bankruptcyDeclaredPayload = z.object({
  type: z.literal('bankruptcy_declared'),
  day: z.number().int().positive(),
  cash: z.number().int(),
  insolvencySinceDay: z.number().int().positive(),
});

export const dayLedgerClosedPayload = z.object({
  type: z.literal('day_ledger_closed'),
  day: z.number().int().positive(),
  openingCash: z.number().int(),
  salesRevenue: z.number().int(),
  drinksSold: z.number().int().nonnegative(),
  costOfGoods: z.number().int().nonnegative(),
  restockSpend: z.number().int().nonnegative(),
  upkeep: z.number().int().nonnegative(),
  otherIncome: z.number().int().nonnegative(),
  otherExpense: z.number().int().nonnegative(),
  closingCash: z.number().int(),
  wageIndex: z.number(),
  supplyCostIndex: z.number(),
  paydayTotal: z.number().int().nonnegative(),
});

export const inventoryAdjustedPayload = z.object({
  type: z.literal('inventory_adjusted'),
  itemKey: z.string().min(1),
  requested: z.number().int(),
  applied: z.number().int(),
  unitCost: z.number().int().nonnegative(),
  costOfGoods: z.number().int().nonnegative(),
  source: effectSchema,
});

export const wagesPaidPayload = z.object({
  type: z.literal('wages_paid'),
  day: z.number().int().positive(),
  wageIndex: z.number(),
  payments: z.array(
    z.object({ colonistId: z.number().int(), amount: z.number().int().nonnegative() }),
  ),
  total: z.number().int().nonnegative(),
});

export const economyShoveAppliedPayload = z.object({
  type: z.literal('economy_shove_applied'),
  id: z.string().min(1),
  index: z.enum(['wage', 'supply_cost']),
  amount: z.number(),
  startDay: z.number().int().positive(),
  decayDays: z.number().int().positive(),
});

export const economyIndicesUpdatedPayload = z.object({
  type: z.literal('economy_indices_updated'),
  day: z.number().int().positive(),
  wageIndex: z.number(),
  supplyCostIndex: z.number(),
  expiredShoveIds: z.array(z.string()),
});

// Effect-contract journal entries (docs/09 validation ladder, Chunk 2). `beatId` is nullable/
// optional because unprompted actions (post-slice) and future call sites may apply effects
// outside a beat; the slice only ever populates it for beat resolutions.
export const effectAppliedPayload = z.object({
  type: z.literal('effect_applied'),
  beatId: z.number().int().nullable().optional(),
  effect: effectSchema,
  effectsVersion: z.string(),
});

export const effectRejectedPayload = z.object({
  type: z.literal('effect_rejected'),
  beatId: z.number().int().nullable().optional(),
  raw: z.unknown(),
  reason: z.string(),
});

export const validationClampedPayload = z.object({
  type: z.literal('validation_clamped'),
  beatId: z.number().int().nullable().optional(),
  clamps: z.array(
    z.object({
      effectIndex: z.number().int(),
      field: z.string(),
      from: z.number(),
      to: z.number(),
    }),
  ),
});

export const memoryAddedPayload = z.object({
  type: z.literal('memory_added'),
  colonistId: z.number().int(),
  day: z.number().int().positive(),
  text: z.string(),
  importance: z.number().int(),
  tags: z.array(z.string()),
});

// Bookkeeping (never player-facing): a derived relationship kind changed (docs/05, Phase 3).
const relationshipKind = z.enum([
  'neutral',
  'friends',
  'rivals',
  'lovers',
  'partners',
  'estranged',
]);
// `cause` is absent on rows journaled before Phase 4 Step 6.
export const relationshipKindChangedPayload = z.object({
  type: z.literal('relationship_kind_changed'),
  source: z.number().int(),
  target: z.number().int(),
  from: relationshipKind,
  to: relationshipKind,
  cause: z.enum(['derived', 'step']).optional(),
});

// Bookkeeping (never player-facing): the sim refused a proposed `relationship_step` (docs/05).
export const relationshipStepRefusedPayload = z.object({
  type: z.literal('relationship_step_refused'),
  source: z.number().int(),
  target: z.number().int(),
  step: z.enum(['become_lovers', 'become_partners', 'separate']),
  reason: z.enum(['wrong_kind', 'thresholds', 'too_soon', 'already_committed']),
});

// Bookkeeping (never player-facing): the coarse off-screen daily step (docs/03, Phase 3).
export const offscreenDaySimulatedPayload = z.object({
  type: z.literal('offscreen_day_simulated'),
  day: z.number().int().positive(),
  moodShifts: z.array(
    z.object({ colonistId: z.number().int(), from: z.number().int(), to: z.number().int() }),
  ),
  relationshipShifts: z.array(
    z.object({
      source: z.number().int(),
      target: z.number().int(),
      from: z.number().int(),
      to: z.number().int(),
      reason: z.enum(['copresence', 'cowork', 'decay']),
    }),
  ),
});

export const followupScheduledPayload = z.object({
  type: z.literal('followup_scheduled'),
  hint: z.string(),
  participants: z.array(z.number().int()),
  earliestDay: z.number().int().positive(),
  expiresDay: z.number().int().positive().nullable(),
});

// Bookkeeping (not player-facing): a live follow-up passed its window unconsumed (docs/07).
export const followupExpiredPayload = z.object({
  type: z.literal('followup_expired'),
  followupId: z.number().int(),
});

// Bookkeeping (not player-facing): the scheduler fired a live follow-up as a beat (docs/07).
export const followupConsumedPayload = z.object({
  type: z.literal('followup_consumed'),
  followupId: z.number().int(),
  beatId: z.number().int(),
});

// Beat lifecycle + day cycle journal entries (docs/07/08/09, Chunk 5 orchestrator). `class` and
// `mode` are absent on rows journaled before Phase 4.
export const beatCreatedPayload = z.object({
  type: z.literal('beat_created'),
  beatId: z.number().int(),
  seedId: z.string(),
  participants: z.array(z.number().int()),
  class: z
    .enum(['colonist_player', 'tavern_decision', 'colonist_colonist', 'colony_event', 'followup'])
    .optional(),
  mode: z.enum(['decision', 'autonomous', 'window']).optional(),
});

export const beatOpenedPayload = z.object({
  type: z.literal('beat_opened'),
  beatId: z.number().int(),
  narration: z.string(),
  source: z.enum(['ai', 'fallback']),
});

// Cast generation (docs/09 Contract 8). `cast_batch_generated` is bookkeeping; `cast_generated`
// is the one player-facing line announcing the registered colonists.
export const castBatchGeneratedPayload = z.object({
  type: z.literal('cast_batch_generated'),
  batch: z.number().int().min(1),
  names: z.array(z.string()),
});

export const castGeneratedPayload = z.object({
  type: z.literal('cast_generated'),
  colonists: z.array(z.object({ id: z.number().int(), name: z.string(), job: z.string() })),
});

// Diaries (docs/09 Contract 6): all bookkeeping, never player-facing (keeper decision 1).
export const diaryEntryAddedPayload = z.object({
  type: z.literal('diary_entry_added'),
  colonistId: z.number().int(),
  day: z.number().int().positive(),
  text: z.string(),
});

export const diaryLineRejectedPayload = z.object({
  type: z.literal('diary_line_rejected'),
  colonistId: z.number().int().nullable(),
  reason: z.string(),
});

export const diaryCompressedPayload = z.object({
  type: z.literal('diary_compressed'),
  colonistId: z.number().int(),
  throughDay: z.number().int().positive(),
  wordsBefore: z.number().int().nonnegative(),
  wordsAfter: z.number().int().nonnegative(),
});

export const aiTaskFailedPayload = z.object({
  type: z.literal('ai_task_failed'),
  task: z.enum([
    'narrate_beat',
    'resolve_player_action',
    'daily_summary',
    'generate_colonist',
    'compress_diary',
  ]),
  beatId: z.number().int().nullable().optional(),
  message: z.string(),
});

export const playerActedPayload = z.object({
  type: z.literal('player_acted'),
  beatId: z.number().int(),
  text: z.string(),
});

// Unprompted actions (docs/08, Phase 3 Contract 10), both player-facing. A declined action makes
// no beat and no AI call; `line` is the authored fatigue line shown to the player.
export const unpromptedActionDeclinedPayload = z.object({
  type: z.literal('unprompted_action_declined'),
  text: z.string(),
  line: z.string(),
});

export const unpromptedActionWithdrawnPayload = z.object({
  type: z.literal('unprompted_action_withdrawn'),
  beatId: z.number().int(),
});

export const beatResolvedPayload = z.object({
  type: z.literal('beat_resolved'),
  beatId: z.number().int(),
  narration: z.string(),
  stance: z.string().nullable(),
  source: z.enum(['ai', 'fallback']),
});

export const beatExpiredPayload = z.object({
  type: z.literal('beat_expired'),
  beatId: z.number().int(),
});

// A failed resolution applies nothing and returns the beat to awaiting_input for explicit retry.
export const beatResolutionFailedPayload = z.object({
  type: z.literal('beat_resolution_failed'),
  beatId: z.number().int(),
  narration: z.string(),
});

export const daySummaryPayload = z.object({
  type: z.literal('day_summary'),
  day: z.number().int().positive(),
  text: z.string(),
  source: z.enum(['ai', 'fallback']),
});

export const dayOpenedPayload = z.object({
  type: z.literal('day_opened'),
  day: z.number().int().positive(),
});

export const journalPayload = z.discriminatedUnion('type', [
  gameCreatedPayload,
  tickAdvancedPayload,
  colonistArrivedPayload,
  colonistDepartedPayload,
  colonistTurnedAwayPayload,
  drinkOrderedPayload,
  stockOutPayload,
  menuPricesSetPayload,
  restockOrderSetPayload,
  restockArrivedPayload,
  dayCompletedPayload,
  upkeepPaidPayload,
  dayLedgerClosedPayload,
  insolvencyStartedPayload,
  insolvencyWarningPayload,
  solvencyRestoredPayload,
  bankruptcyDeclaredPayload,
  inventoryAdjustedPayload,
  wagesPaidPayload,
  economyShoveAppliedPayload,
  economyIndicesUpdatedPayload,
  effectAppliedPayload,
  effectRejectedPayload,
  validationClampedPayload,
  memoryAddedPayload,
  followupScheduledPayload,
  followupExpiredPayload,
  followupConsumedPayload,
  relationshipKindChangedPayload,
  relationshipStepRefusedPayload,
  offscreenDaySimulatedPayload,
  beatCreatedPayload,
  beatOpenedPayload,
  castBatchGeneratedPayload,
  castGeneratedPayload,
  diaryEntryAddedPayload,
  diaryLineRejectedPayload,
  diaryCompressedPayload,
  aiTaskFailedPayload,
  playerActedPayload,
  unpromptedActionDeclinedPayload,
  unpromptedActionWithdrawnPayload,
  beatResolvedPayload,
  beatExpiredPayload,
  beatResolutionFailedPayload,
  daySummaryPayload,
  dayOpenedPayload,
]);

export type JournalPayload = z.infer<typeof journalPayload>;
export type GameCreatedPayload = z.infer<typeof gameCreatedPayload>;
export type TickAdvancedPayload = z.infer<typeof tickAdvancedPayload>;
export type ColonistArrivedPayload = z.infer<typeof colonistArrivedPayload>;
export type ColonistDepartedPayload = z.infer<typeof colonistDepartedPayload>;
export type DrinkOrderedPayload = z.infer<typeof drinkOrderedPayload>;
export type StockOutPayload = z.infer<typeof stockOutPayload>;
export type MenuPricesSetPayload = z.infer<typeof menuPricesSetPayload>;
export type RestockOrderSetPayload = z.infer<typeof restockOrderSetPayload>;
export type RestockArrivedPayload = z.infer<typeof restockArrivedPayload>;
export type DayCompletedPayload = z.infer<typeof dayCompletedPayload>;
export type InventoryAdjustedPayload = z.infer<typeof inventoryAdjustedPayload>;
export type WagesPaidPayload = z.infer<typeof wagesPaidPayload>;
export type EconomyShoveAppliedPayload = z.infer<typeof economyShoveAppliedPayload>;
export type EconomyIndicesUpdatedPayload = z.infer<typeof economyIndicesUpdatedPayload>;
export type UpkeepPaidPayload = z.infer<typeof upkeepPaidPayload>;
export type InsolvencyStartedPayload = z.infer<typeof insolvencyStartedPayload>;
export type InsolvencyWarningPayload = z.infer<typeof insolvencyWarningPayload>;
export type SolvencyRestoredPayload = z.infer<typeof solvencyRestoredPayload>;
export type BankruptcyDeclaredPayload = z.infer<typeof bankruptcyDeclaredPayload>;
export type DayLedgerClosedPayload = z.infer<typeof dayLedgerClosedPayload>;
export type EffectAppliedPayload = z.infer<typeof effectAppliedPayload>;
export type EffectRejectedPayload = z.infer<typeof effectRejectedPayload>;
export type ValidationClampedPayload = z.infer<typeof validationClampedPayload>;
export type MemoryAddedPayload = z.infer<typeof memoryAddedPayload>;
export type OffscreenDaySimulatedPayload = z.infer<typeof offscreenDaySimulatedPayload>;
export type RelationshipKindChangedPayload = z.infer<typeof relationshipKindChangedPayload>;
export type RelationshipStepRefusedPayload = z.infer<typeof relationshipStepRefusedPayload>;
export type FollowupScheduledPayload = z.infer<typeof followupScheduledPayload>;
export type FollowupExpiredPayload = z.infer<typeof followupExpiredPayload>;
export type FollowupConsumedPayload = z.infer<typeof followupConsumedPayload>;
export type BeatCreatedPayload = z.infer<typeof beatCreatedPayload>;
export type BeatOpenedPayload = z.infer<typeof beatOpenedPayload>;
export type CastBatchGeneratedPayload = z.infer<typeof castBatchGeneratedPayload>;
export type CastGeneratedPayload = z.infer<typeof castGeneratedPayload>;
export type DiaryEntryAddedPayload = z.infer<typeof diaryEntryAddedPayload>;
export type DiaryLineRejectedPayload = z.infer<typeof diaryLineRejectedPayload>;
export type DiaryCompressedPayload = z.infer<typeof diaryCompressedPayload>;
export type AiTaskFailedPayload = z.infer<typeof aiTaskFailedPayload>;
export type PlayerActedPayload = z.infer<typeof playerActedPayload>;
export type BeatResolvedPayload = z.infer<typeof beatResolvedPayload>;
export type BeatExpiredPayload = z.infer<typeof beatExpiredPayload>;
export type BeatResolutionFailedPayload = z.infer<typeof beatResolutionFailedPayload>;
export type DaySummaryPayload = z.infer<typeof daySummaryPayload>;
export type DayOpenedPayload = z.infer<typeof dayOpenedPayload>;
